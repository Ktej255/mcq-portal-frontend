"""Phase 2 Mains Answer Writing API (student + admin routers).

Student router mounted at `/api/v1/mains`
Admin router mounted at `/api/v1/admin/mains`
"""
from __future__ import annotations

import logging
import os
from datetime import date, datetime, timezone
from typing import Any, Optional

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Response,
    UploadFile,
    status,
)
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_admin, get_current_user
from app.core.mains_v2.evaluator import (
    EVAL_PROMPT_VERSION,
    EvaluatorUnavailableError,
    evaluate_submission_pages,
    triage_bulk_pages,
)
from app.core.mains_v2.models import (
    MainsAssignment,
    MainsAssignmentQuestion,
    MainsAssignmentTarget,
    MainsEvaluation,
    MainsFeedbackEvent,
    MainsSubmission,
    MainsSubmissionPage,
)
from app.core.mains_v2.tiered_storage import (
    StorageBackendError,
    StorageNotConfiguredError,
    archive_old_pages,
    delete_page_image,
    fetch_page_image,
    storage_readiness,
    store_page_image,
)
from app.db.session import get_db
from app.models.domain import User

logger = logging.getLogger(__name__)

router = APIRouter()
admin_router = APIRouter(dependencies=[Depends(get_current_admin)])

_MAX_PAGE_BYTES = int(os.getenv("MAINS_MAX_PAGE_BYTES", str(8 * 1024 * 1024)))
_MAX_PDF_BYTES = int(os.getenv("MAINS_MAX_PDF_BYTES", str(25 * 1024 * 1024)))
_ALLOWED_TYPES = {"image/jpeg", "image/jpg", "image/png", "image/webp"}
_PDF_TYPES = {"application/pdf", "application/x-pdf"}


def _expand_upload_to_images(
    data: bytes,
    content_type: str,
    filename: str = "",
    *,
    max_pages: int = 35,
    max_dim: int = 1600,
) -> list[tuple[bytes, str]]:
    """Return list of `(image_bytes, mime_type)`. Splits multi-page PDFs into JPEG pages."""
    ctype = (content_type or "").lower().strip()
    fname = (filename or "").lower().strip()
    is_pdf = ctype in _PDF_TYPES or fname.endswith(".pdf") or data[:4] == b"%PDF"

    if not is_pdf:
        if ctype not in _ALLOWED_TYPES:
            raise HTTPException(
                status_code=422,
                detail="Only JPG, PNG, WEBP images or PDF documents are supported.",
            )
        if len(data) > _MAX_PAGE_BYTES:
            raise HTTPException(
                status_code=413,
                detail="Image exceeds 8 MB limit. Please compress and retry.",
            )
        norm = "image/jpeg" if ctype == "image/jpg" else ctype
        return [(data, norm)]

    if len(data) > _MAX_PDF_BYTES:
        raise HTTPException(
            status_code=413,
            detail="PDF exceeds 25 MB limit. Please split or compress the PDF and retry.",
        )

    try:
        import io
        import pypdfium2 as pdfium

        pdf = pdfium.PdfDocument(data)
        total = len(pdf)
        if total == 0:
            raise HTTPException(status_code=422, detail="Uploaded PDF has no pages.")
        pages_out: list[tuple[bytes, str]] = []
        limit = min(total, max_pages)
        for idx in range(limit):
            page = pdf[idx]
            bitmap = page.render(scale=1.6)
            pil_img = bitmap.to_pil().convert("RGB")
            w, h = pil_img.size
            if w > max_dim or h > max_dim:
                if w >= h:
                    nh = max(1, int(round((h * max_dim) / w)))
                    nw = max_dim
                else:
                    nw = max(1, int(round((w * max_dim) / h)))
                    nh = max_dim
                pil_img = pil_img.resize((nw, nh))
            buf = io.BytesIO()
            pil_img.save(buf, format="JPEG", quality=80, optimize=True)
            pages_out.append((buf.getvalue(), "image/jpeg"))
        return pages_out
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("PDF page rendering failed: %s", exc)
        raise HTTPException(
            status_code=422,
            detail="Could not extract pages from this PDF. Please upload a non-encrypted PDF or page images.",
        )
_VALID_FEEDBACK_CATEGORIES = {
    "WRONG_Q_SORT",
    "Q_NUMBER_TYPO",
    "OCR_MISREAD",
    "DIAGRAM_MISREAD",
    "SCORE_CALIBRATION",
    "RUBRIC_OR_FACT_ERROR",
    "OTHER",
}


def _is_admin(user: User) -> bool:
    role = getattr(user, "role", None)
    val = role.value if hasattr(role, "value") else str(role or "")
    return val.upper() == "ADMIN"


def _can_access_assignment(db: Session, assignment_id: int, user: User) -> bool:
    if _is_admin(user):
        return True
    assignment = db.query(MainsAssignment.status).filter(MainsAssignment.id == assignment_id).first()
    if not assignment:
        return False
    # Any PUBLISHED Mains paper is automatically open to all signed-up students.
    if assignment[0] == "PUBLISHED":
        return True
    hit = (
        db.query(MainsAssignmentTarget.id)
        .filter(
            MainsAssignmentTarget.assignment_id == assignment_id,
            MainsAssignmentTarget.user_id == user.id,
        )
        .first()
    )
    return hit is not None


def _mains_quota_info(db: Session, user: User) -> dict[str, Any]:
    """Free-trial daily Mains eval cap (UTC day). Failed NEEDS_RETRY evals do NOT count."""
    from app.api.dependencies import resolve_access
    from app.core.config import settings

    if _is_admin(user):
        return {"usedToday": 0, "dailyLimit": None, "remainingToday": None, "unlimited": True}
    access = resolve_access(user, db)
    if access.source == "subscription":
        return {"usedToday": 0, "dailyLimit": None, "remainingToday": None, "unlimited": True}

    cap = max(1, int(getattr(settings, "FREE_TRIAL_DAILY_MAINS_CAP", 2) or 2))
    day_start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    used = (
        db.query(func.count(MainsEvaluation.id))
        .filter(
            MainsEvaluation.student_id == user.id,
            MainsEvaluation.created_at >= day_start,
        )
        .scalar()
        or 0
    )
    return {
        "usedToday": int(used),
        "dailyLimit": cap,
        "remainingToday": max(0, cap - int(used)),
        "unlimited": False,
    }


def _enforce_daily_mains_cap(db: Session, user: User) -> None:
    info = _mains_quota_info(db, user)
    if not info["unlimited"] and (info["remainingToday"] or 0) <= 0:
        cap = info["dailyLimit"]
        raise HTTPException(
            status_code=429,
            detail=(
                f"You've used your {cap} free Mains evaluations today. "
                "Your pages are safely saved — next free evaluation unlocks at 00:00 UTC."
            ),
        )


def _get_or_create_submission(
    db: Session,
    *,
    assignment_id: int,
    question_id: int,
    student_id: int,
    medium: str = "EN",
) -> MainsSubmission:
    sub = (
        db.query(MainsSubmission)
        .filter(
            MainsSubmission.question_id == question_id,
            MainsSubmission.student_id == student_id,
        )
        .first()
    )
    if sub is None:
        sub = MainsSubmission(
            assignment_id=assignment_id,
            question_id=question_id,
            student_id=student_id,
            status="DRAFT",
            medium=medium,
            eval_prompt_version=EVAL_PROMPT_VERSION,
        )
        db.add(sub)
        db.flush()
    return sub


def _serialize_page(p: MainsSubmissionPage) -> dict[str, Any]:
    return {
        "id": p.id,
        "submissionId": p.submission_id,
        "assignmentId": p.assignment_id,
        "pageOrder": p.page_order,
        "contentType": p.content_type,
        "sizeBytes": p.size_bytes,
        "storageBackend": p.storage_backend,
        "archivedAt": p.archived_at.isoformat() if p.archived_at else None,
        "aiSuggestedQNumber": p.ai_suggested_q_number,
        "aiMatchConfidence": p.ai_match_confidence,
        "aiMismatchWarning": p.ai_mismatch_warning,
        "uploadedAt": p.uploaded_at.isoformat() if p.uploaded_at else None,
        "imageUrl": f"/api/v1/mains/pages/{p.id}/image",
    }


def _serialize_eval(ev: MainsEvaluation) -> dict[str, Any]:
    return {
        "id": ev.id,
        "submissionId": ev.submission_id,
        "marksAwarded": ev.marks_awarded,
        "maxMarks": ev.max_marks,
        "demandMetPct": ev.demand_met_pct,
        "estWordCount": ev.est_word_count,
        "diagramStatus": ev.diagram_status,
        "evalPromptVersion": ev.eval_prompt_version,
        "providerUsed": ev.provider_used,
        "report": ev.report_json,
        "overridden": ev.overridden_by is not None,
        "overrideNote": ev.override_note,
        "overriddenAt": ev.overridden_at.isoformat() if ev.overridden_at else None,
        "createdAt": ev.created_at.isoformat() if ev.created_at else None,
    }


def _serialize_submission(sub: MainsSubmission) -> dict[str, Any]:
    return {
        "id": sub.id,
        "assignmentId": sub.assignment_id,
        "questionId": sub.question_id,
        "status": sub.status,
        "medium": sub.medium,
        "ocrText": sub.ocr_text,
        "ocrConfidence": sub.ocr_confidence,
        "writingSeconds": sub.writing_seconds,
        "providerUsed": sub.provider_used,
        "evalPromptVersion": sub.eval_prompt_version,
        "errorMessage": sub.error_message,
        "retryCount": sub.retry_count,
        "submittedAt": sub.submitted_at.isoformat() if sub.submitted_at else None,
        "evaluatedAt": sub.evaluated_at.isoformat() if sub.evaluated_at else None,
        "pages": [_serialize_page(p) for p in sub.pages],
        "evaluation": _serialize_eval(sub.evaluation) if sub.evaluation else None,
    }


# ---------------------------------------------------------------------------
# Student Endpoints (/api/v1/mains)
# ---------------------------------------------------------------------------
@router.get("/readiness")
def get_mains_readiness(current_user: User = Depends(get_current_user)):
    r = storage_readiness()
    return {
        "storageReady": r["supabase_hot_configured"] or r["gdrive_cold_configured"],
        "hotTierReady": r["supabase_hot_configured"],
        "coldArchiveReady": r["gdrive_cold_configured"],
        "aiReady": r["gemini_configured"] or r["openrouter_configured"],
        "geminiReady": r["gemini_configured"],
        "openrouterFallbackReady": r["openrouter_configured"],
        "freeTierPrivacyNotice": True,
        "evalPromptVersion": EVAL_PROMPT_VERSION,
    }


@router.get("/assignments")
def list_assigned_mains(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = db.query(MainsAssignment).filter(MainsAssignment.status != "ARCHIVED")
    if not _is_admin(current_user):
        # Open-signup catalog: all PUBLISHED Mains assignments appear for every student.
        q = q.filter(MainsAssignment.status == "PUBLISHED")
    assignments = q.order_by(MainsAssignment.scheduled_date.desc().nullslast(), MainsAssignment.created_at.desc()).all()

    items = []
    for a in assignments:
        total_q = len(a.questions)
        subs = (
            db.query(MainsSubmission)
            .filter(
                MainsSubmission.assignment_id == a.id,
                MainsSubmission.student_id == current_user.id,
            )
            .all()
        )
        evaluated = [s for s in subs if s.status == "EVALUATED" and s.evaluation]
        queued = [s for s in subs if s.status in ("QUEUED", "EVALUATING", "NEEDS_RETRY")]
        total_awarded = sum((s.evaluation.marks_awarded or 0.0) for s in evaluated)
        total_max = sum((s.evaluation.max_marks or 0) for s in evaluated)
        items.append({
            "id": a.id,
            "title": a.title,
            "track": a.track,
            "subject": a.subject,
            "gsPaper": a.gs_paper,
            "medium": a.medium,
            "scheduledDate": a.scheduled_date.isoformat() if a.scheduled_date else None,
            "status": a.status,
            "totalQuestions": total_q,
            "submittedCount": len([s for s in subs if s.status != "DRAFT"]),
            "evaluatedCount": len(evaluated),
            "queuedCount": len(queued),
            "totalMarksAwarded": round(total_awarded, 2) if evaluated else None,
            "totalMaxMarks": total_max if evaluated else None,
            "createdAt": a.created_at.isoformat() if a.created_at else None,
        })
    return {"assignments": items}


@router.get("/assignments/{assignment_id}")
def get_mains_assignment_detail(
    assignment_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    a = db.query(MainsAssignment).filter(MainsAssignment.id == assignment_id).first()
    if not a or not _can_access_assignment(db, assignment_id, current_user):
        raise HTTPException(status_code=404, detail="Mains assignment not found")

    subs = (
        db.query(MainsSubmission)
        .filter(
            MainsSubmission.assignment_id == assignment_id,
            MainsSubmission.student_id == current_user.id,
        )
        .all()
    )
    sub_by_q = {s.question_id: s for s in subs}

    unassigned_pages = (
        db.query(MainsSubmissionPage)
        .filter(
            MainsSubmissionPage.assignment_id == assignment_id,
            MainsSubmissionPage.student_id == current_user.id,
            MainsSubmissionPage.submission_id.is_(None),
        )
        .order_by(MainsSubmissionPage.uploaded_at.asc())
        .all()
    )

    pref_medium = "HI" if str(getattr(current_user, "preferred_medium", "EN") or "EN").strip().upper() == "HI" else "EN"
    return {
        "id": a.id,
        "title": a.title,
        "track": a.track,
        "subject": a.subject,
        "gsPaper": a.gs_paper,
        "medium": a.medium,
        "preferredMedium": pref_medium,
        "scheduledDate": a.scheduled_date.isoformat() if a.scheduled_date else None,
        "questions": [
            {
                "id": q.id,
                "qNumber": q.q_number,
                "questionTextEn": q.question_text_en,
                "questionTextHi": q.question_text_hi,
                "directive": q.directive,
                "maxMarks": q.max_marks,
                "wordLimit": q.word_limit,
                "topicLabel": q.topic_label,
                "hasModelAnswer": bool((q.model_answer_en or "").strip() or (q.model_answer_hi or "").strip()),
                "submission": _serialize_submission(sub_by_q[q.id]) if q.id in sub_by_q else None,
            }
            for q in a.questions
        ],
        "unassignedPages": [_serialize_page(p) for p in unassigned_pages],
        "dailyEvalQuota": _mains_quota_info(db, current_user),
    }


@router.post("/assignments/{assignment_id}/questions/{question_id}/pages")
async def upload_question_page(
    assignment_id: int,
    question_id: int,
    image: UploadFile = File(...),
    page_order: Optional[int] = Form(default=None),
    medium: str = Form(default="EN"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    a = db.query(MainsAssignment).filter(MainsAssignment.id == assignment_id).first()
    if not a or not _can_access_assignment(db, assignment_id, current_user):
        raise HTTPException(status_code=404, detail="Mains assignment not found")
    q = (
        db.query(MainsAssignmentQuestion)
        .filter(
            MainsAssignmentQuestion.id == question_id,
            MainsAssignmentQuestion.assignment_id == assignment_id,
        )
        .first()
    )
    if not q:
        raise HTTPException(status_code=404, detail="Question not found")

    data = await image.read()
    if not data:
        raise HTTPException(status_code=422, detail="Empty file uploaded.")
    expanded = _expand_upload_to_images(
        data,
        image.content_type or "",
        image.filename or "",
        max_pages=10,
    )

    sub = _get_or_create_submission(
        db,
        assignment_id=assignment_id,
        question_id=question_id,
        student_id=current_user.id,
        medium=medium.upper() if medium.upper() in ("EN", "HI") else "EN",
    )
    current_max = (
        db.query(func.max(MainsSubmissionPage.page_order))
        .filter(MainsSubmissionPage.submission_id == sub.id)
        .scalar()
        or 0
    )
    created_pages: list[MainsSubmissionPage] = []
    for offset, (img_bytes, norm_type) in enumerate(expanded):
        order_val = (
            page_order + offset
            if page_order and page_order > 0
            else current_max + 1 + offset
        )
        try:
            backend, key, gdrive_id = store_page_image(
                img_bytes,
                student_id=current_user.id,
                assignment_id=assignment_id,
                page_order=order_val,
                content_type=norm_type,
                student_label=(current_user.full_name or current_user.email.split("@")[0]),
                assignment_label=a.title,
            )
        except StorageNotConfiguredError as exc:
            raise HTTPException(status_code=503, detail=str(exc))
        except StorageBackendError as exc:
            raise HTTPException(status_code=502, detail=str(exc))

        page = MainsSubmissionPage(
            submission_id=sub.id,
            assignment_id=assignment_id,
            student_id=current_user.id,
            page_order=order_val,
            content_type=norm_type,
            size_bytes=len(img_bytes),
            storage_backend=backend,
            storage_key=key,
            gdrive_file_id=gdrive_id,
            ai_suggested_q_number=q.q_number,
            ai_match_confidence="MANUAL",
        )
        db.add(page)
        db.flush()
        created_pages.append(page)

    db.commit()
    return {
        "page": _serialize_page(created_pages[0]),
        "pages": [_serialize_page(p) for p in created_pages],
        "uploadedCount": len(created_pages),
        "submissionId": sub.id,
    }


@router.post("/assignments/{assignment_id}/bulk-pages")
async def upload_bulk_pages(
    assignment_id: int,
    images: list[UploadFile] = File(...),
    auto_sort: bool = Form(default=True),
    medium: str = Form(default="EN"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Mode B: upload multiple pages at once and content-match them to Q1..QN."""
    a = db.query(MainsAssignment).filter(MainsAssignment.id == assignment_id).first()
    if not a or not _can_access_assignment(db, assignment_id, current_user):
        raise HTTPException(status_code=404, detail="Mains assignment not found")
    if not images:
        raise HTTPException(status_code=422, detail="Select at least one image.")
    if len(images) > 35:
        raise HTTPException(status_code=422, detail="Maximum 35 pages per bulk upload.")

    saved_pages: list[MainsSubmissionPage] = []
    loaded_bytes: list[tuple[int, bytes, str]] = []
    q_by_num = {q.q_number: q for q in a.questions}
    use_medium = medium.upper() if medium.upper() in ("EN", "HI") else "EN"

    page_idx = 0
    for upload in images:
        if page_idx >= 35:
            break
        raw_data = await upload.read()
        if not raw_data:
            continue
        remaining = 35 - page_idx
        expanded = _expand_upload_to_images(
            raw_data,
            upload.content_type or "",
            upload.filename or "",
            max_pages=remaining,
        )
        for img_bytes, norm_type in expanded:
            page_idx += 1
            try:
                backend, key, gdrive_id = store_page_image(
                    img_bytes,
                    student_id=current_user.id,
                    assignment_id=assignment_id,
                    page_order=page_idx,
                    content_type=norm_type,
                    student_label=(current_user.full_name or current_user.email.split("@")[0]),
                    assignment_label=a.title,
                )
            except StorageNotConfiguredError as exc:
                raise HTTPException(status_code=503, detail=str(exc))
            except StorageBackendError as exc:
                raise HTTPException(status_code=502, detail=str(exc))

            page = MainsSubmissionPage(
                submission_id=None,
                assignment_id=assignment_id,
                student_id=current_user.id,
                page_order=page_idx,
                content_type=norm_type,
                size_bytes=len(img_bytes),
                storage_backend=backend,
                storage_key=key,
                gdrive_file_id=gdrive_id,
            )
            db.add(page)
            db.flush()
            saved_pages.append(page)
            loaded_bytes.append((page.id, img_bytes, norm_type))

    sort_status = "skipped"
    sort_error: Optional[str] = None
    if auto_sort and saved_pages:
        try:
            matches, provider = triage_bulk_pages(
                db,
                images_with_ids=loaded_bytes,
                questions=[
                    {
                        "q_number": q.q_number,
                        "question_text_en": q.question_text_en,
                        "question_text_hi": q.question_text_hi,
                    }
                    for q in a.questions
                ],
            )
            match_by_pid = {int(m["page_id"]): m for m in matches if str(m.get("page_id", "")).isdigit()}
            for page in saved_pages:
                m = match_by_pid.get(page.id)
                if not m:
                    continue
                qnum = m.get("suggested_q_number")
                conf = str(m.get("confidence") or "MEDIUM").upper()
                warn = m.get("mismatch_warning")
                page.ai_suggested_q_number = int(qnum) if isinstance(qnum, (int, float)) else None
                page.ai_match_confidence = conf if conf in ("HIGH", "MEDIUM", "LOW") else "MEDIUM"
                page.ai_mismatch_warning = str(warn).strip() if warn and str(warn).lower() != "null" else None
                if page.ai_suggested_q_number in q_by_num:
                    target_q = q_by_num[page.ai_suggested_q_number]
                    sub = _get_or_create_submission(
                        db,
                        assignment_id=assignment_id,
                        question_id=target_q.id,
                        student_id=current_user.id,
                        medium=use_medium,
                    )
                    next_order = (
                        db.query(func.max(MainsSubmissionPage.page_order))
                        .filter(MainsSubmissionPage.submission_id == sub.id)
                        .scalar()
                        or 0
                    ) + 1
                    page.submission_id = sub.id
                    page.page_order = next_order
            sort_status = f"sorted:{provider}"
        except EvaluatorUnavailableError as exc:
            sort_status = "unsorted_ai_unavailable"
            sort_error = str(exc)
        except Exception as exc:
            logger.exception("Bulk sort failed assignment=%s: %s", assignment_id, exc)
            sort_status = "unsorted_error"
            sort_error = "Auto-sort hit an error; pages are safely saved below for manual assignment."

    db.commit()
    return {
        "uploadedCount": len(saved_pages),
        "sortStatus": sort_status,
        "sortError": sort_error,
        "pages": [_serialize_page(p) for p in saved_pages],
    }


class ReassignPageIn(BaseModel):
    questionId: int
    pageOrder: Optional[int] = None
    reason: Optional[str] = None
    logTypo: bool = False


@router.post("/pages/{page_id}/reassign")
def reassign_page(
    page_id: int,
    payload: ReassignPageIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    page = db.query(MainsSubmissionPage).filter(MainsSubmissionPage.id == page_id).first()
    if not page or (page.student_id != current_user.id and not _is_admin(current_user)):
        raise HTTPException(status_code=404, detail="Page not found")

    target_q = (
        db.query(MainsAssignmentQuestion)
        .filter(
            MainsAssignmentQuestion.id == payload.questionId,
            MainsAssignmentQuestion.assignment_id == page.assignment_id,
        )
        .first()
    )
    if not target_q:
        raise HTTPException(status_code=404, detail="Target question not found in this paper")

    old_suggested = page.ai_suggested_q_number
    sub = _get_or_create_submission(
        db,
        assignment_id=page.assignment_id,
        question_id=target_q.id,
        student_id=page.student_id,
    )
    next_order = (
        payload.pageOrder
        if payload.pageOrder and payload.pageOrder > 0
        else (
            (
                db.query(func.max(MainsSubmissionPage.page_order))
                .filter(MainsSubmissionPage.submission_id == sub.id)
                .scalar()
                or 0
            )
            + 1
        )
    )
    page.submission_id = sub.id
    page.page_order = next_order
    page.ai_mismatch_warning = None

    # Automatically feed recursive Error-Memory when correcting AI sorting
    if old_suggested and old_suggested != target_q.q_number:
        db.add(
            MainsFeedbackEvent(
                assignment_id=page.assignment_id,
                submission_id=sub.id,
                page_id=page.id,
                reported_by=current_user.id,
                role="ADMIN" if _is_admin(current_user) else "STUDENT",
                category="Q_NUMBER_TYPO" if payload.logTypo else "WRONG_Q_SORT",
                ai_output_snippet=f"AI placed page #{page.id} into Q{old_suggested}",
                corrected_value=f"Reassigned to Q{target_q.q_number}",
                note=payload.reason or "Manual reassignment during confirmation",
            )
        )

    db.commit()
    db.refresh(page)
    return {"page": _serialize_page(page), "submissionId": sub.id}


@router.delete("/pages/{page_id}")
def remove_page(
    page_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    page = db.query(MainsSubmissionPage).filter(MainsSubmissionPage.id == page_id).first()
    if not page or (page.student_id != current_user.id and not _is_admin(current_user)):
        raise HTTPException(status_code=404, detail="Page not found")
    try:
        delete_page_image(page.storage_backend, page.storage_key, page.gdrive_file_id)
    except Exception as exc:
        logger.warning("Failed deleting remote page %s: %s", page_id, exc)
    db.delete(page)
    db.commit()
    return {"deleted": True, "pageId": page_id}


@router.get("/pages/{page_id}/image")
def stream_page_image(
    page_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    page = db.query(MainsSubmissionPage).filter(MainsSubmissionPage.id == page_id).first()
    if not page or (page.student_id != current_user.id and not _is_admin(current_user)):
        raise HTTPException(status_code=404, detail="Page not found")
    try:
        data = fetch_page_image(page.storage_backend, page.storage_key, page.gdrive_file_id)
    except StorageNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except StorageBackendError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    return Response(
        content=data,
        media_type=page.content_type or "image/jpeg",
        headers={"Cache-Control": "private, max-age=3600"},
    )


class SubmitQuestionIn(BaseModel):
    medium: str = "EN"
    writingSeconds: Optional[int] = None
    ocrOverrideText: Optional[str] = None


def _execute_evaluation(
    db: Session,
    sub: MainsSubmission,
    a: MainsAssignment,
    q: MainsAssignmentQuestion,
    *,
    ocr_override_text: Optional[str] = None,
) -> dict[str, Any]:
    pages = (
        db.query(MainsSubmissionPage)
        .filter(MainsSubmissionPage.submission_id == sub.id)
        .order_by(MainsSubmissionPage.page_order.asc())
        .all()
    )
    if not pages:
        raise HTTPException(status_code=422, detail="Upload at least one page image before submitting.")

    from concurrent.futures import ThreadPoolExecutor

    def _dl(p: MainsSubmissionPage) -> tuple[bytes, str]:
        return fetch_page_image(p.storage_backend, p.storage_key, p.gdrive_file_id), (p.content_type or "image/jpeg")

    with ThreadPoolExecutor(max_workers=min(6, len(pages))) as ex:
        images = list(ex.map(_dl, pages))

    q_text = q.question_text_hi if (sub.medium == "HI" and q.question_text_hi) else q.question_text_en
    model_ans = q.model_answer_hi if (sub.medium == "HI" and q.model_answer_hi) else q.model_answer_en

    sub.status = "EVALUATING"
    sub.error_message = None
    db.commit()

    try:
        report_data, provider_used = evaluate_submission_pages(
            db,
            images=images,
            question_text=q_text,
            directive=q.directive,
            gs_paper=a.gs_paper,
            subject=a.subject,
            max_marks=q.max_marks,
            word_limit=q.word_limit,
            medium=sub.medium,
            model_answer=model_ans,
            rubric_hint=q.rubric_hint,
            ocr_override_text=ocr_override_text,
        )
    except EvaluatorUnavailableError as exc:
        sub.status = "NEEDS_RETRY"
        sub.retry_count = (sub.retry_count or 0) + 1
        sub.error_message = (
            "Your answer pages are safely saved, but the free AI evaluator is temporarily busy or not configured yet. "
            f"Click Retry shortly. ({exc})"
        )
        db.commit()
        return _serialize_submission(sub)
    except Exception as exc:
        logger.exception("Mains evaluation failed sub=%s: %s", sub.id, exc)
        sub.status = "NEEDS_RETRY"
        sub.retry_count = (sub.retry_count or 0) + 1
        sub.error_message = "Pages are safely saved; evaluation encountered a formatting error. Click Retry."
        db.commit()
        return _serialize_submission(sub)

    existing = db.query(MainsEvaluation).filter(MainsEvaluation.submission_id == sub.id).first()
    if existing:
        existing.marks_awarded = report_data.get("marks_awarded")
        existing.max_marks = q.max_marks
        existing.demand_met_pct = report_data.get("demand_met_pct")
        existing.est_word_count = report_data.get("est_word_count")
        existing.diagram_status = report_data.get("diagram_status")
        existing.eval_prompt_version = EVAL_PROMPT_VERSION
        existing.provider_used = provider_used
        existing.report_json = report_data
    else:
        db.add(
            MainsEvaluation(
                submission_id=sub.id,
                student_id=sub.student_id,
                marks_awarded=report_data.get("marks_awarded"),
                max_marks=q.max_marks,
                demand_met_pct=report_data.get("demand_met_pct"),
                est_word_count=report_data.get("est_word_count"),
                diagram_status=report_data.get("diagram_status"),
                eval_prompt_version=EVAL_PROMPT_VERSION,
                provider_used=provider_used,
                report_json=report_data,
            )
        )

    sub.status = "EVALUATED"
    sub.ocr_text = report_data.get("ocr_text") or sub.ocr_text
    sub.ocr_confidence = report_data.get("ocr_confidence") or "MEDIUM"
    sub.provider_used = provider_used
    sub.eval_prompt_version = EVAL_PROMPT_VERSION
    sub.evaluated_at = datetime.now(timezone.utc)
    sub.error_message = None
    db.commit()
    db.refresh(sub)
    return _serialize_submission(sub)


@router.post("/assignments/{assignment_id}/questions/{question_id}/submit")
def submit_question_answer(
    assignment_id: int,
    question_id: int,
    payload: SubmitQuestionIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    a = db.query(MainsAssignment).filter(MainsAssignment.id == assignment_id).first()
    if not a or not _can_access_assignment(db, assignment_id, current_user):
        raise HTTPException(status_code=404, detail="Mains assignment not found")
    q = (
        db.query(MainsAssignmentQuestion)
        .filter(
            MainsAssignmentQuestion.id == question_id,
            MainsAssignmentQuestion.assignment_id == assignment_id,
        )
        .first()
    )
    if not q:
        raise HTTPException(status_code=404, detail="Question not found")

    sub = (
        db.query(MainsSubmission)
        .filter(
            MainsSubmission.question_id == question_id,
            MainsSubmission.student_id == current_user.id,
        )
        .first()
    )
    if not sub:
        raise HTTPException(status_code=422, detail="Upload at least one page image before submitting.")

    sub.medium = payload.medium.upper() if payload.medium.upper() in ("EN", "HI") else sub.medium
    if payload.writingSeconds is not None:
        sub.writing_seconds = max(0, payload.writingSeconds)
    if payload.ocrOverrideText and payload.ocrOverrideText.strip():
        old_ocr = sub.ocr_text
        sub.ocr_text = payload.ocrOverrideText.strip()
        if old_ocr and old_ocr != sub.ocr_text:
            db.add(
                MainsFeedbackEvent(
                    assignment_id=assignment_id,
                    submission_id=sub.id,
                    reported_by=current_user.id,
                    role="ADMIN" if _is_admin(current_user) else "STUDENT",
                    category="OCR_MISREAD",
                    medium=sub.medium,
                    eval_prompt_version=sub.eval_prompt_version,
                    ai_output_snippet=old_ocr[:300],
                    corrected_value=sub.ocr_text[:300],
                    note="Student edited transcript before re-evaluation",
                )
            )
    sub.submitted_at = datetime.now(timezone.utc)
    db.commit()
    _enforce_daily_mains_cap(db, current_user)
    override_text = payload.ocrOverrideText.strip() if payload.ocrOverrideText and payload.ocrOverrideText.strip() else None
    return {"submission": _execute_evaluation(db, sub, a, q, ocr_override_text=override_text)}


@router.post("/submissions/{submission_id}/retry")
def retry_submission_evaluation(
    submission_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    sub = db.query(MainsSubmission).filter(MainsSubmission.id == submission_id).first()
    if not sub or (sub.student_id != current_user.id and not _is_admin(current_user)):
        raise HTTPException(status_code=404, detail="Submission not found")
    a = db.query(MainsAssignment).filter(MainsAssignment.id == sub.assignment_id).first()
    q = db.query(MainsAssignmentQuestion).filter(MainsAssignmentQuestion.id == sub.question_id).first()
    if not a or not q:
        raise HTTPException(status_code=404, detail="Question context missing")
    _enforce_daily_mains_cap(db, current_user)
    return {"submission": _execute_evaluation(db, sub, a, q)}


class FeedbackIn(BaseModel):
    assignmentId: Optional[int] = None
    submissionId: Optional[int] = None
    pageId: Optional[int] = None
    category: str
    medium: Optional[str] = None
    aiOutputSnippet: Optional[str] = None
    correctedValue: Optional[str] = None
    note: str = Field(..., min_length=2, max_length=1500)


@router.post("/feedback")
def submit_mains_feedback(
    payload: FeedbackIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    cat = payload.category.strip().upper()
    if cat not in _VALID_FEEDBACK_CATEGORIES:
        cat = "OTHER"
    ev = MainsFeedbackEvent(
        assignment_id=payload.assignmentId,
        submission_id=payload.submissionId,
        page_id=payload.pageId,
        reported_by=current_user.id,
        role="ADMIN" if _is_admin(current_user) else "STUDENT",
        category=cat,
        medium=payload.medium,
        eval_prompt_version=EVAL_PROMPT_VERSION,
        ai_output_snippet=payload.aiOutputSnippet,
        corrected_value=payload.correctedValue,
        note=payload.note.strip(),
    )
    db.add(ev)
    db.commit()
    db.refresh(ev)
    return {"saved": True, "id": ev.id}


@router.get("/progress")
def get_mains_progress(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    evals = (
        db.query(MainsEvaluation)
        .filter(MainsEvaluation.student_id == current_user.id)
        .order_by(MainsEvaluation.created_at.asc())
        .all()
    )
    if not evals:
        return {
            "totalEvaluated": 0,
            "avgScorePct": None,
            "avgDemandMetPct": None,
            "diagramUsedCount": 0,
            "trend": [],
        }
    pcts = [round(((e.marks_awarded or 0) / max(e.max_marks or 10, 1)) * 100, 1) for e in evals]
    demands = [e.demand_met_pct for e in evals if e.demand_met_pct is not None]
    diagrams = sum(1 for e in evals if (e.diagram_status or "").startswith("PRESENT_"))
    return {
        "totalEvaluated": len(evals),
        "avgScorePct": round(sum(pcts) / len(pcts), 1),
        "avgDemandMetPct": round(sum(demands) / len(demands), 1) if demands else None,
        "diagramUsedCount": diagrams,
        "trend": [
            {
                "submissionId": e.submission_id,
                "marksAwarded": e.marks_awarded,
                "maxMarks": e.max_marks,
                "scorePct": pcts[i],
                "demandMetPct": e.demand_met_pct,
                "diagramStatus": e.diagram_status,
                "date": e.created_at.isoformat() if e.created_at else None,
            }
            for i, e in enumerate(evals)
        ],
    }


# ---------------------------------------------------------------------------
# Admin Endpoints (/api/v1/admin/mains)
# ---------------------------------------------------------------------------
@admin_router.get("/readiness")
def admin_mains_readiness(db: Session = Depends(get_db)):
    r = storage_readiness()
    hot_pages = db.query(func.count(MainsSubmissionPage.id)).filter(MainsSubmissionPage.storage_backend.in_(["s3", "supabase"])).scalar() or 0
    cold_pages = db.query(func.count(MainsSubmissionPage.id)).filter(MainsSubmissionPage.storage_backend == "gdrive").scalar() or 0
    open_feedback = db.query(func.count(MainsFeedbackEvent.id)).filter(MainsFeedbackEvent.resolved.is_(False)).scalar() or 0
    return {
        **r,
        "hotPagesCount": hot_pages,
        "coldPagesCount": cold_pages,
        "openFeedbackCount": open_feedback,
        "evalPromptVersion": EVAL_PROMPT_VERSION,
    }


@admin_router.get("/students")
def admin_list_students(db: Session = Depends(get_db)):
    users = db.query(User).order_by(User.role.asc(), User.id.asc()).all()
    return {
        "students": [
            {
                "id": u.id,
                "name": u.full_name or u.email,
                "email": u.email,
                "role": u.role.value if hasattr(u.role, "value") else str(u.role),
                "medium": getattr(u, "preferred_medium", "EN") or "EN",
                "optionalSubject": getattr(u, "optional_subject", None),
            }
            for u in users
        ]
    }


class QuestionInput(BaseModel):
    qNumber: int
    questionTextEn: str
    questionTextHi: Optional[str] = None
    directive: Optional[str] = None
    maxMarks: int = 10
    wordLimit: int = 150
    modelAnswerEn: Optional[str] = None
    modelAnswerHi: Optional[str] = None
    topicLabel: Optional[str] = None
    rubricHint: Optional[str] = None


class CreateAssignmentIn(BaseModel):
    title: str = Field(..., min_length=3, max_length=255)
    track: str = "DAILY_1"  # DAILY_1 | WEEKEND_10 | OPTIONAL
    subject: str = "General Studies"
    gsPaper: str = "GS3"
    medium: str = "BILINGUAL"
    scheduledDate: Optional[date] = None
    targetUserIds: list[int] = Field(default_factory=list)
    questions: list[QuestionInput] = Field(..., min_length=1)


@admin_router.post("/assignments")
def admin_create_assignment(
    payload: CreateAssignmentIn,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    a = MainsAssignment(
        title=payload.title.strip(),
        track=payload.track.upper(),
        subject=payload.subject.strip(),
        gs_paper=payload.gsPaper.upper(),
        medium=payload.medium.upper(),
        scheduled_date=payload.scheduledDate,
        status="PUBLISHED",
        created_by=admin.id,
    )
    db.add(a)
    db.flush()

    for q in payload.questions:
        db.add(
            MainsAssignmentQuestion(
                assignment_id=a.id,
                q_number=q.qNumber,
                question_text_en=q.questionTextEn.strip(),
                question_text_hi=q.questionTextHi.strip() if q.questionTextHi else None,
                directive=q.directive.strip() if q.directive else None,
                max_marks=q.maxMarks,
                word_limit=q.wordLimit,
                model_answer_en=q.modelAnswerEn.strip() if q.modelAnswerEn else None,
                model_answer_hi=q.modelAnswerHi.strip() if q.modelAnswerHi else None,
                topic_label=q.topicLabel.strip() if q.topicLabel else None,
                rubric_hint=q.rubricHint.strip() if q.rubricHint else None,
            )
        )

    for uid in set(payload.targetUserIds):
        db.add(MainsAssignmentTarget(assignment_id=a.id, user_id=uid))

    db.commit()
    db.refresh(a)
    return {"created": True, "assignmentId": a.id, "questionCount": len(payload.questions)}


@admin_router.get("/assignments")
def admin_list_assignments(db: Session = Depends(get_db)):
    items = db.query(MainsAssignment).order_by(MainsAssignment.created_at.desc()).all()
    out = []
    for a in items:
        sub_count = db.query(func.count(MainsSubmission.id)).filter(MainsSubmission.assignment_id == a.id).scalar() or 0
        eval_count = db.query(func.count(MainsSubmission.id)).filter(MainsSubmission.assignment_id == a.id, MainsSubmission.status == "EVALUATED").scalar() or 0
        out.append({
            "id": a.id,
            "title": a.title,
            "track": a.track,
            "subject": a.subject,
            "gsPaper": a.gs_paper,
            "medium": a.medium,
            "scheduledDate": a.scheduled_date.isoformat() if a.scheduled_date else None,
            "status": a.status,
            "questionCount": len(a.questions),
            "targetUserIds": [t.user_id for t in a.targets],
            "submissionsCount": sub_count,
            "evaluatedCount": eval_count,
            "createdAt": a.created_at.isoformat() if a.created_at else None,
        })
    return {"assignments": out}


@admin_router.get("/submissions")
def admin_list_submissions(
    assignment_id: Optional[int] = Query(default=None),
    db: Session = Depends(get_db),
):
    q = db.query(MainsSubmission)
    if assignment_id:
        q = q.filter(MainsSubmission.assignment_id == assignment_id)
    subs = q.order_by(MainsSubmission.updated_at.desc()).limit(100).all()
    users = {u.id: (u.full_name or u.email) for u in db.query(User).all()}
    qs = {x.id: x for x in db.query(MainsAssignmentQuestion).all()}
    out = []
    for s in subs:
        qobj = qs.get(s.question_id)
        out.append({
            **_serialize_submission(s),
            "studentName": users.get(s.student_id, f"User #{s.student_id}"),
            "qNumber": qobj.q_number if qobj else None,
            "questionTextEn": qobj.question_text_en if qobj else "",
            "questionTextHi": qobj.question_text_hi if qobj else None,
        })
    return {"submissions": out}


class OverrideEvaluationIn(BaseModel):
    marksAwarded: float
    overrideNote: str = Field(..., min_length=2, max_length=1200)


@admin_router.post("/evaluations/{evaluation_id}/override")
def admin_override_evaluation(
    evaluation_id: int,
    payload: OverrideEvaluationIn,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    ev = db.query(MainsEvaluation).filter(MainsEvaluation.id == evaluation_id).first()
    if not ev:
        raise HTTPException(status_code=404, detail="Evaluation not found")
    if ev.original_report_json is None:
        ev.original_report_json = dict(ev.report_json)
    old_marks = ev.marks_awarded
    ev.marks_awarded = round(max(0.0, min(float(ev.max_marks), payload.marksAwarded)), 2)
    updated = dict(ev.report_json)
    updated["marks_awarded"] = ev.marks_awarded
    ev.report_json = updated
    ev.overridden_by = admin.id
    ev.override_note = payload.overrideNote.strip()
    ev.overridden_at = datetime.now(timezone.utc)

    # Log founder calibration into Recursive Error-Memory
    sub = db.query(MainsSubmission).filter(MainsSubmission.id == ev.submission_id).first()
    db.add(
        MainsFeedbackEvent(
            assignment_id=sub.assignment_id if sub else None,
            submission_id=ev.submission_id,
            reported_by=admin.id,
            role="ADMIN",
            category="SCORE_CALIBRATION",
            medium=sub.medium if sub else None,
            eval_prompt_version=ev.eval_prompt_version,
            ai_output_snippet=f"AI awarded {old_marks}/{ev.max_marks}",
            corrected_value=f"Founder awarded {ev.marks_awarded}/{ev.max_marks}",
            note=payload.overrideNote.strip(),
        )
    )
    db.commit()
    return {"updated": True, "evaluation": _serialize_eval(ev)}


@admin_router.get("/feedback-diagnostics")
def admin_feedback_diagnostics(db: Session = Depends(get_db)):
    events = db.query(MainsFeedbackEvent).order_by(MainsFeedbackEvent.created_at.desc()).limit(200).all()
    by_cat: dict[str, int] = {}
    for e in events:
        by_cat[e.category] = by_cat.get(e.category, 0) + 1

    recommendations: list[str] = []
    if by_cat.get("WRONG_Q_SORT", 0) >= 2:
        recommendations.append("Auto-sorter misrouted multiple pages — tighten content-matching prompt and encourage writing Q# at top-left of every page.")
    if by_cat.get("Q_NUMBER_TYPO", 0) >= 1:
        recommendations.append("Students wrote wrong Q numbers on pages — keep content-first matching active.")
    if by_cat.get("OCR_MISREAD", 0) >= 2:
        recommendations.append("Recurring handwriting OCR misreads logged — prompt students to inspect transcript on LOW-confidence flags.")
    if by_cat.get("SCORE_CALIBRATION", 0) >= 2:
        recommendations.append("Founder overrides recorded — consider bumping prompt version to v1.1 after reviewing delta trend.")

    return {
        "totalEvents": len(events),
        "byCategory": by_cat,
        "recommendations": recommendations,
        "events": [
            {
                "id": e.id,
                "category": e.category,
                "role": e.role,
                "medium": e.medium,
                "promptVersion": e.eval_prompt_version,
                "aiOutputSnippet": e.ai_output_snippet,
                "correctedValue": e.corrected_value,
                "note": e.note,
                "resolved": e.resolved,
                "createdAt": e.created_at.isoformat() if e.created_at else None,
            }
            for e in events[:50]
        ],
    }


@admin_router.post("/feedback/{event_id}/resolve")
def admin_resolve_feedback(event_id: int, db: Session = Depends(get_db)):
    ev = db.query(MainsFeedbackEvent).filter(MainsFeedbackEvent.id == event_id).first()
    if not ev:
        raise HTTPException(status_code=404, detail="Feedback event not found")
    ev.resolved = True
    db.commit()
    return {"resolved": True, "id": ev.id}


@admin_router.post("/archive-old-pages")
def admin_archive_old_pages(
    older_than_days: int = Query(default=30, ge=1, le=365),
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
):
    try:
        stats = archive_old_pages(db, older_than_days=older_than_days, limit=limit)
    except StorageNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    return stats
