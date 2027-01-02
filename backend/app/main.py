from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
import logging
import time

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

from app.core.config import settings


@asynccontextmanager
async def lifespan(app: FastAPI):
    if (
        settings.APP_ENVIRONMENT == "production"
        and not settings.GS_LMS_ENFORCE_ACCESS
    ):
        raise RuntimeError(
            "GS LMS cohort access enforcement must be enabled in production. "
            "Set GS_LMS_ENFORCE_ACCESS=true before starting the API."
        )

    if (
        settings.APP_ENVIRONMENT == "production"
        and not settings.GS_LMS_BETA_SCOPE
    ):
        raise RuntimeError(
            "GS LMS paid-beta topic scope must be enforced in production. "
            "Set GS_LMS_BETA_SCOPE=true before starting the API."
        )

    from app.core.gs_lms.gemini_discussion_provider import register_discussion_provider
    register_discussion_provider()

    from app.core.payments.config import cashfree_config
    if cashfree_config.is_configured:
        try:
            from app.core.payments.service import CashfreePaymentService
            app.state.payment_service = CashfreePaymentService(cashfree_config)
            logger.info("Cashfree payment service initialized successfully")
        except Exception as e:
            logger.critical(
                "Failed to initialize Cashfree payment service: %s. "
                "Payment endpoints will return HTTP 503.",
                str(e),
            )
            app.state.payment_service = None
    else:
        logger.critical(
            "Cashfree credentials not configured. "
            "All payment endpoints will return HTTP 503."
        )
        app.state.payment_service = None

    yield
    app.state.payment_service = None


app = FastAPI(
    title="MCQ Intelligence Portal",
    description="Institutional MCQ OS for high-stakes examinations.",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.BACKEND_CORS_ORIGINS,
    allow_origin_regex=r"https://[a-z0-9-]+-ktej255-gmailcoms-projects\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

from app.api.v1 import (
    auth,
    admin_legacy,
    admin_monitor,
    admin_completion,
    admin_generator,
    journey,
    tests,
    reports,
    dashboard,
    revision,
    attempts,
    simulation,
    mains_upload,
    mains_v2,
    insights_v2,
    study_partner,
    drive_backup,
    content_ingest,
)
from app.api.v1 import optional
from app.api.v1 import gs_lms
from app.api.v1.gs_lms import access_admin as gs_lms_access_admin
from app.api.v1.gs_lms import content_coverage_admin as gs_lms_content_coverage
from app.api.v1.gs_lms import content_load_admin as gs_lms_content_load
from app.api.v1 import profile
from app.api.v1 import payments
from app.api.v1 import engagement
from app.api.v1 import entitlements
from app.api.v1 import leads
from app.api.dependencies import require_access

app.include_router(auth.router, prefix="/api/v1/auth", tags=["auth"])
app.include_router(admin_legacy.router, prefix="/api/v1/admin", tags=["admin"])
app.include_router(admin_monitor.router, prefix="/api/v1/admin", tags=["admin-monitor"])
app.include_router(admin_completion.router, prefix="/api/v1/admin", tags=["admin-completion"])
app.include_router(admin_generator.router, prefix="/api/v1/admin/generator", tags=["admin-generator"])
app.include_router(mains_v2.router, prefix="/api/v1/mains", tags=["mains-v2"])
app.include_router(mains_v2.admin_router, prefix="/api/v1/admin/mains", tags=["admin-mains-v2"])
app.include_router(insights_v2.router, prefix="/api/v1/insights", tags=["insights-v2"])
app.include_router(insights_v2.admin_router, prefix="/api/v1/admin/insights", tags=["admin-insights-v2"])
app.include_router(study_partner.router, prefix="/api/v1/partner", tags=["study-partner"])
app.include_router(study_partner.admin_router, prefix="/api/v1/admin/partner", tags=["admin-study-partner"])
app.include_router(drive_backup.router, prefix="/api/v1/drive", tags=["student-drive-backup"])
app.include_router(content_ingest.admin_router, prefix="/api/v1/admin/content-ingest", tags=["admin-content-ingest"])
app.include_router(journey.router, prefix="/api/v1/journey", tags=["journey"])
app.include_router(journey.admin_router, prefix="/api/v1/admin/journey", tags=["admin-journey"])
app.include_router(tests.router, prefix="/api/v1/tests", tags=["tests"], dependencies=[Depends(require_access())])
app.include_router(reports.router, prefix="/api/v1/reports", tags=["reports"])
app.include_router(dashboard.router, prefix="/api/v1/dashboard", tags=["dashboard"])
app.include_router(revision.router, prefix="/api/v1/revision", tags=["revision"], dependencies=[Depends(require_access())])
app.include_router(attempts.router, prefix="/api/v1/attempts", tags=["attempts"], dependencies=[Depends(require_access())])
app.include_router(simulation.router, prefix="/api/v1/simulation", tags=["simulation"], dependencies=[Depends(require_access())])
app.include_router(mains_upload.router, prefix="/api/v1/mains-upload", tags=["mains-upload"], dependencies=[Depends(require_access("mains_upload"))])
app.include_router(optional.router, prefix="/api/v1/optional", tags=["optional"], dependencies=[Depends(require_access("optional_subjects"))])
app.include_router(gs_lms.router, prefix="/api/v1/gs-lms", tags=["gs-lms"], dependencies=[Depends(require_access())])

app.include_router(
    gs_lms_access_admin.router,
    prefix="/api/v1/admin/gs-lms/beta-access",
    tags=["gs-lms-admin"],
)
app.include_router(
    gs_lms_content_coverage.router,
    prefix="/api/v1/admin/gs-lms/content-coverage",
    tags=["gs-lms-admin"],
)
app.include_router(
    gs_lms_content_load.router,
    prefix="/api/v1/admin/gs-lms/content-load",
    tags=["gs-lms-admin"],
)

if (
    settings.APP_ENVIRONMENT in {"development", "test", "local"}
    and settings.ENABLE_DEV_PREVIEW_ROUTES
):
    from app.api.dependencies import get_current_admin
    from app.api.v1.gs_lms.preview import router as gs_lms_preview_router

    app.include_router(
        gs_lms_preview_router,
        prefix="/api/v1/gs-lms",
        tags=["gs-lms-preview"],
        dependencies=[Depends(get_current_admin)],
    )
app.include_router(profile.router, prefix="/api/v1/student", tags=["student-profile"])
app.include_router(payments.router, prefix="/api/v1/payments", tags=["payments"])
app.include_router(engagement.router, prefix="/api/v1/engagement", tags=["engagement"])
app.include_router(entitlements.router, prefix="/api/v1/entitlements", tags=["entitlements"])
app.include_router(leads.router, prefix="/api/v1/leads", tags=["leads"])

from app.api.v1.current_affairs import router as ca_router
from app.api.v1.admin import router as ca_admin_router

app.include_router(ca_router, prefix="/api/v1/current-affairs", tags=["current-affairs"], dependencies=[Depends(require_access())])
app.include_router(ca_admin_router, prefix="/api/v1/admin", tags=["admin-cms"])


@app.get("/")
def read_root():
    return {
        "status": "online",
        "service": "MCQ Intelligence Portal API",
        "timestamp": time.time(),
        "version": "2.0.0"
    }


@app.get("/health")
def health_check():
    return {"status": "healthy", "clock": time.time()}
