from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from typing import Any, Optional, Tuple
from datetime import datetime, timedelta, timezone
import re

from app.db.session import get_db
from app.models.domain import (
    Test,
    TestAssignment,
    Question,
    Topic,
    Subject,
    User,
    RoleEnum,
    Attempt,
    AttemptStatusEnum,
    Report,
    WorkflowStatusEnum,
)
from app.api.dependencies import get_current_user
from app.schemas.common import StandardResponse
from app.services.test_engine_service import count_published_questions, user_can_access_test
from app.services.auto_close import auto_close_expired_attempts

router = APIRouter()


def _assignment_visibility(
    db: Session, test_id: int, user: User, test_medium: str = "EN", test_title: str = ""
) -> Tuple[bool, bool, Optional[datetime]]:
    assignments = db.query(TestAssignment).filter(
        TestAssignment.test_id == test_id,
        TestAssignment.is_active == True,
    ).all()

    now = datetime.now(timezone.utc)
    if getattr(user, "role", None) == RoleEnum.ADMIN:
        future_opens = []
        for a in assignments:
            if a.scheduled_open_at is not None:
                oa = a.scheduled_open_at
                if oa.tzinfo is None:
                    oa = oa.replace(tzinfo=timezone.utc)
                if oa > now:
                    future_opens.append(oa)
        return True, False, min(future_opens) if future_opens else None

    if not assignments:
        return True, False, None

    user_email = (user.email or "").strip().lower()
    matched = [
        a for a in assignments
        if (a.user_id is not None and a.user_id == user.id)
        or (a.student_email and a.student_email.strip().lower() == user_email)
    ]
    if not matched:
        # Open-signup starter catalog: all active BILINGUAL papers unlock immediately.
        if not (test_title or "").startswith("[Personal]") and (test_medium or "").strip().upper() == "BILINGUAL":
            return True, False, None
        return False, False, None

    unlocked = False
    future_opens = []
    for a in matched:
        oa = a.scheduled_open_at
        if oa is None:
            unlocked = True
        else:
            if oa.tzinfo is None:
                oa = oa.replace(tzinfo=timezone.utc)
            if oa <= now:
                unlocked = True
            else:
                future_opens.append(oa)

    if unlocked:
        return True, False, None
    return True, True, min(future_opens) if future_opens else None


def _user_preferred_medium(user: User) -> str:
    raw = (getattr(user, "preferred_medium", None) or "EN").strip().upper()
    return "HI" if raw == "HI" else "EN"


@router.get("/available")
def get_available_tests(
    db: Session = Depends(get_db), current_user: User = Depends(get_current_user)
) -> Any:
    try:
        auto_close_expired_attempts(db, user_id=current_user.id)
    except Exception:
        pass

    now = datetime.now(timezone.utc)
    pref_medium = _user_preferred_medium(current_user)
    tests = db.query(Test).filter(Test.is_active == True).all()

    def natural_sort_key(s):
        return [int(text) if text.isdigit() else text.lower() for text in re.split("([0-9]+)", s or "")]

    tests.sort(key=lambda x: natural_sort_key(x.title))

    all_attempts = (
        db.query(Attempt)
        .filter(
            Attempt.user_id == current_user.id,
            Attempt.is_deleted.is_(False),
        )
        .order_by(Attempt.start_time.asc(), Attempt.id.asc())
        .all()
    )
    att_ids = [a.id for a in all_attempts]
    reports_by_att = {}
    if att_ids:
        for r in (
            db.query(Report)
            .filter(Report.attempt_id.in_(att_ids), Report.is_deleted.is_(False))
            .all()
        ):
            reports_by_att[r.attempt_id] = r

    atts_by_test = {}
    for a in all_attempts:
        atts_by_test.setdefault(a.test_id, []).append(a)

    result = []
    for test in tests:
        is_assigned, is_locked, scheduled_open_at = _assignment_visibility(db, test.id, current_user, getattr(test, "medium", "EN"), getattr(test, "title", ""))
        if not is_assigned:
            continue

        attempts = atts_by_test.get(test.id, [])
        attempt_count = len(attempts)
        last_attempt = attempts[-1] if attempts else None
        in_prog_attempt = next(
            (a for a in reversed(attempts) if a.status == AttemptStatusEnum.IN_PROGRESS),
            None,
        )
        submitted_attempts = [a for a in attempts if a.status == AttemptStatusEnum.SUBMITTED]
        latest_submitted = submitted_attempts[-1] if submitted_attempts else None
        latest_report = reports_by_att.get(latest_submitted.id) if latest_submitted else None

        submitted_scores = [
            float(reports_by_att[a.id].total_score)
            for a in submitted_attempts
            if a.id in reports_by_att and reports_by_att[a.id].total_score is not None
        ]
        best_score = round(max(submitted_scores), 2) if submitted_scores else None

        total_questions = count_published_questions(db, test.id)
        max_score = round(total_questions * float(test.correct_marks or 2.0), 2)

        remaining_seconds = None
        if in_prog_attempt and in_prog_attempt.start_time:
            st = in_prog_attempt.start_time
            if st.tzinfo is None:
                st = st.replace(tzinfo=timezone.utc)
            deadline = st + timedelta(minutes=int(test.duration_minutes or 0))
            remaining_seconds = max(0, int((deadline - now).total_seconds()))

        raw_type = getattr(test, "test_type", None) or (
            "SECTIONAL" if "sectional" in (test.title or "").lower() else "SATURDAY"
        )

        # Clean status badge for the card
        if is_locked:
            status_badge = "LOCKED"
        elif in_prog_attempt:
            status_badge = "IN_PROGRESS"
        elif latest_submitted:
            status_badge = "ATTEMPTED"
        else:
            status_badge = "NOT_ATTEMPTED"

        result.append({
            "id": str(test.id),
            "title": test.title,
            "description": test.description,
            "durationMinutes": test.duration_minutes,
            "totalQuestions": total_questions,
            "maxScore": max_score,
            "canStart": total_questions > 0 and not is_locked,
            "isLocked": is_locked,
            "scheduledOpenAt": scheduled_open_at.isoformat() if scheduled_open_at else None,
            "createdAt": (
                (test.created_at.replace(tzinfo=timezone.utc) if test.created_at.tzinfo is None else test.created_at).isoformat()
                if test.created_at else None
            ),
            "subject": test.subject.name if test.subject else "General",
            "medium": getattr(test, "medium", "EN"),
            "userPreferredMedium": pref_medium,
            "testType": str(raw_type).upper(),
            "statusBadge": status_badge,
            "attemptCount": attempt_count,
            "submittedCount": len(submitted_attempts),
            "lastAttemptId": str(last_attempt.id) if last_attempt else None,
            "lastSubmittedAttemptId": str(latest_submitted.id) if latest_submitted else None,
            "inProgressAttemptId": str(in_prog_attempt.id) if in_prog_attempt else None,
            "remainingSeconds": remaining_seconds,
            "lastAttemptStatus": (
                last_attempt.status.value
                if last_attempt and hasattr(last_attempt.status, "value")
                else (last_attempt.status if last_attempt else None)
            ),
            "lastAttemptDate": (
                (latest_submitted.end_time or latest_submitted.start_time).isoformat()
                if latest_submitted
                else (
                    last_attempt.end_time.isoformat()
                    if last_attempt and last_attempt.end_time
                    else (last_attempt.start_time.isoformat() if last_attempt else None)
                )
            ),
            "lastScore": round(float(latest_report.total_score), 2) if latest_report and latest_report.total_score is not None else None,
            "lastAccuracy": round(float(latest_report.accuracy), 1) if latest_report and latest_report.accuracy is not None else None,
            "bestScore": best_score,
            "correctCount": int(latest_report.correct_count) if latest_report and latest_report.correct_count is not None else None,
            "incorrectCount": int(latest_report.incorrect_count) if latest_report and latest_report.incorrect_count is not None else None,
            "unattemptedCount": int(latest_report.unattempted_count) if latest_report and latest_report.unattempted_count is not None else None,
        })
    return StandardResponse(success=True, message="Tests retrieved successfully", data=result)


@router.get("/{test_id}")
def get_test(
    test_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)
) -> Any:
    test = db.query(Test).filter(Test.id == test_id, Test.is_active == True).first()
    if not test:
        raise HTTPException(status_code=404, detail="Test not found")
    if not user_can_access_test(db, test.id, current_user):
        raise HTTPException(status_code=403, detail="This test is not assigned or not yet open for your account.")

    subjects = (
        db.query(Subject.name)
        .join(Topic)
        .join(Question)
        .filter(
            Question.test_id == test.id,
            Question.is_deleted == False,
            Question.status == WorkflowStatusEnum.PUBLISHED,
        )
        .distinct()
        .all()
    )
    total_questions = count_published_questions(db, test.id)
    raw_type = getattr(test, "test_type", None) or (
        "SECTIONAL" if "sectional" in (test.title or "").lower() else "SATURDAY"
    )

    data = {
        "id": str(test.id),
        "title": test.title,
        "description": test.description,
        "durationMinutes": test.duration_minutes,
        "totalQuestions": total_questions,
        "canStart": total_questions > 0,
        "medium": getattr(test, "medium", "EN"),
        "userPreferredMedium": _user_preferred_medium(current_user),
        "testType": str(raw_type).upper(),
        "subjects": [s[0] for s in subjects],
    }
    return StandardResponse(success=True, message="Test retrieved successfully", data=data)


@router.get("/{test_id}/questions")
def get_test_questions(
    test_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)
) -> Any:
    if not user_can_access_test(db, test_id, current_user):
        raise HTTPException(status_code=403, detail="This test is not assigned or not yet open for your account.")

    questions = (
        db.query(Question, Topic.name.label("topic_name"), Subject.name.label("subject_name"))
        .join(Topic, Question.topic_id == Topic.id)
        .join(Subject, Topic.subject_id == Subject.id)
        .filter(
            Question.test_id == test_id,
            Question.is_deleted == False,
            Question.status == WorkflowStatusEnum.PUBLISHED,
        )
        .order_by(Question.question_number.asc())
        .all()
    )

    result = []
    for q, topic_name, subject_name in questions:
        options = []
        options_en = q.options_en or {}
        options_hi = q.options_hi or {}
        if isinstance(options_en, dict):
            for key, opt_text in options_en.items():
                opt_id = f"{q.id}_opt_{key}"
                text_hi = options_hi.get(key) if isinstance(options_hi, dict) else None
                options.append({"id": opt_id, "textEn": opt_text, "textHi": text_hi})
        elif isinstance(options_en, list):
            for idx, opt_item in enumerate(options_en):
                if isinstance(opt_item, dict):
                    opt_key = opt_item.get("id", str(idx))
                    opt_text = opt_item.get("text", "")
                else:
                    opt_key = chr(65 + idx) if 0 <= idx < 26 else str(idx)
                    opt_text = opt_item

                opt_id = f"{q.id}_opt_{opt_key}"
                text_hi = None
                if isinstance(options_hi, list) and idx < len(options_hi):
                    hi_item = options_hi[idx]
                    text_hi = hi_item.get("text") if isinstance(hi_item, dict) else hi_item
                elif isinstance(options_hi, dict):
                    text_hi = options_hi.get(opt_key)

                options.append({"id": opt_id, "textEn": opt_text, "textHi": text_hi})

        result.append({
            "id": str(q.id),
            "textEn": q.text_en,
            "textHi": q.text_hi,
            "subject": subject_name,
            "topic": topic_name,
            "difficulty": q.difficulty.capitalize() if q.difficulty else "Medium",
            "positiveMarks": q.test.correct_marks,
            "negativeMarks": q.test.negative_marking_value,
            "options": options,
        })
    return StandardResponse(success=True, message="Questions retrieved successfully", data=result)
