from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.main import app
from app.db.session import Base, get_db
from app.models.domain import (
    Question,
    RoleEnum,
    Subject,
    Test,
    TestAssignment,
    Topic,
    User,
    WorkflowStatusEnum,
)
from app.api.dependencies import get_current_user


def _make_user(db, email: str, role: RoleEnum = RoleEnum.STUDENT) -> User:
    u = db.query(User).filter(User.email == email).first()
    if not u:
        u = User(google_uid=f"uid_{email}", email=email, full_name=email.split("@")[0], role=role)
        db.add(u)
        db.commit()
        db.refresh(u)
    return u


def test_per_student_assignment_and_diagnostic_revision_flow():
    test_engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)
    Base.metadata.create_all(bind=test_engine)

    db = TestingSessionLocal()
    try:
        app.dependency_overrides[get_db] = lambda: db
        kajal = _make_user(db, "kajal.test@example.com")
        riya = _make_user(db, "riya.test@example.com")

        subj = Subject(name="Test Econ")
        db.add(subj)
        db.flush()

        top = Topic(name="Poverty", subject_id=subj.id)
        db.add(top)
        db.flush()

        test = Test(
            title="Method1 Scoped Test",
            description="Scoped",
            subject_id=subj.id,
            duration_minutes=90,
            correct_marks=2.0,
            negative_marking_value=0.66,
            medium="EN",
            is_active=True,
        )
        db.add(test)
        db.flush()

        q = Question(
            test_id=test.id,
            topic_id=top.id,
            text_en="Sample Q1",
            options_en={"A": "Opt A", "B": "Opt B", "C": "Opt C", "D": "Opt D"},
            correct_option="B",
            explanation_en="B is right",
            diagnostic_json={
                "capability_tested": "Conceptual clarity",
                "core_trap": "Extreme qualifier",
                "options": {
                    "a": {"status": "WRONG", "error_tags": ["EXTREME-TRAP"], "reason": "Picked extreme", "fix": "Avoid only"},
                    "b": {"status": "CORRECT", "error_tags": [], "reason": "Right", "fix": None},
                },
            },
            question_number=1,
            status=WorkflowStatusEnum.PUBLISHED,
        )
        db.add(q)
        db.flush()

        db.add(TestAssignment(test_id=test.id, user_id=kajal.id, student_email=kajal.email, medium="EN"))
        db.commit()

        # 1. Riya (unassigned) cannot see or start the test
        app.dependency_overrides[get_current_user] = lambda: riya
        client = TestClient(app)
        avail_riya = client.get("/api/v1/tests/available")
        assert avail_riya.status_code == 200
        assert all(t["id"] != str(test.id) for t in avail_riya.json()["data"])
        start_riya = client.post("/api/v1/attempts/start", json={"test_id": test.id})
        assert start_riya.status_code == 403

        # 2. Kajal (assigned) can see, start, answer wrong (a), submit, and retake
        app.dependency_overrides[get_current_user] = lambda: kajal
        avail_kajal = client.get("/api/v1/tests/available")
        assert avail_kajal.status_code == 200
        assert any(t["id"] == str(test.id) for t in avail_kajal.json()["data"])

        s1 = client.post("/api/v1/attempts/start", json={"test_id": test.id}).json()["data"]
        att1 = s1["attempt_id"]
        client.put(f"/api/v1/attempts/{att1}/answers", json={
            "question_id": q.id,
            "selected_option": "a",
            "confidence_level": "FIFTY_FIFTY",
            "time_taken_seconds": 12,
            "is_skipped": False,
            "marked_for_review": False,
        })
        sub1 = client.post(f"/api/v1/attempts/{att1}/submit")
        assert sub1.status_code == 200

        rep1 = client.get(f"/api/v1/reports/{att1}").json()["data"]
        assert rep1["errorTagSummary"][0]["tag"] == "EXTREME-TRAP"
        assert rep1["revisionComparison"]["attemptNumber"] == 1

        rev1 = client.get(f"/api/v1/reports/{att1}/review").json()["data"]
        assert rev1[0]["selected_option_diagnostic"]["error_tags"] == ["EXTREME-TRAP"]

        # Retake (Attempt 2) — answer right (b)
        s2 = client.post("/api/v1/attempts/start", json={"test_id": test.id}).json()["data"]
        att2 = s2["attempt_id"]
        assert att2 != att1
        client.put(f"/api/v1/attempts/{att2}/answers", json={
            "question_id": q.id,
            "selected_option": "b",
            "confidence_level": "HUNDRED_PERCENT",
            "time_taken_seconds": 8,
            "is_skipped": False,
            "marked_for_review": False,
        })
        client.post(f"/api/v1/attempts/{att2}/submit")
        rep2 = client.get(f"/api/v1/reports/{att2}").json()["data"]
        assert rep2["revisionComparison"]["attemptNumber"] == 2
        assert rep2["revisionComparison"]["scoreDelta"] > 0
    finally:
        app.dependency_overrides.clear()
        db.close()
