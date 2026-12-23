"""Auto-close expired IN_PROGRESS attempts and guarantee a usable, scored Report.

Called opportunistically on read paths (attempt history, attempt state, journey,
admin student monitor, and start_attempt) so no student's expired paper stays
stuck IN_PROGRESS even if their browser closed or timed out before clicking Submit.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Iterable, List, Optional

from sqlalchemy.orm import Session, joinedload

from app.models.domain import (
    Attempt,
    AttemptAnswer,
    AttemptStatusEnum,
    Question,
    Report,
    Test,
    Topic,
    WorkflowStatusEnum,
)
from app.services.narrative_service import generate_rule_based_narrative
from app.services.scoring_engine import ScoringEngine

logger = logging.getLogger(__name__)


def _as_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def finalize_single_attempt(db: Session, attempt: Attempt, end_time_utc: datetime) -> Optional[Report]:
    """Close an expired attempt and create/complete its Report inside the current transaction."""
    test = attempt.test or db.query(Test).filter(Test.id == attempt.test_id).first()
    if not test:
        return None

    attempt.status = AttemptStatusEnum.SUBMITTED
    attempt.end_time = end_time_utc.replace(tzinfo=None)
    db.flush()

    questions = (
        db.query(Question)
        .options(joinedload(Question.topic).joinedload(Topic.subject))
        .filter(
            Question.test_id == attempt.test_id,
            Question.is_deleted.is_(False),
            Question.status == WorkflowStatusEnum.PUBLISHED,
        )
        .order_by(Question.question_number.asc())
        .all()
    )
    answers = db.query(AttemptAnswer).filter(AttemptAnswer.attempt_id == attempt.id).all()
    score_res = ScoringEngine.calculate_score(test, questions, answers)

    # Persist per-answer correctness so downstream Journey / Pattern queries stay fast & exact
    q_map = {q.id: q for q in questions}
    for ans in answers:
        q = q_map.get(ans.question_id)
        if q and ans.selected_option and not ans.is_skipped:
            ans.is_correct = ans.selected_option.strip().upper() == q.correct_option.strip().upper()

    report = (
        db.query(Report)
        .filter(Report.attempt_id == attempt.id, Report.is_deleted.is_(False))
        .first()
    )
    narrative = generate_rule_based_narrative(
        {"accuracy": score_res["accuracy"]},
        {"guessing_rate": 0, "hesitation_index": 0, "overconfidence_rate": 0},
    )

    if not report:
        report = Report(
            attempt_id=attempt.id,
            total_score=score_res["total_score"],
            accuracy=score_res["accuracy"],
            mastery_percentage=score_res.get("mastery_percentage"),
            score_percentage=score_res.get("score_percentage"),
            correct_count=score_res["correct_count"],
            incorrect_count=score_res["incorrect_count"],
            unattempted_count=score_res["unattempted_count"],
            negative_marks=score_res.get("negative_marks"),
            topic_wise_analysis=score_res.get("topic_wise_analysis"),
            subject_wise_performance=score_res.get("subject_wise_performance"),
            confidence_analysis=score_res.get("confidence_analysis"),
            average_time_per_question=score_res.get("average_time_per_question"),
            narrative=narrative,
            behavioral_analysis={"strengths": [], "weaknesses": [], "auto_submitted": True},
            telemetry_summary={"status": "AUTO_SUBMITTED", "total_time_seconds": int(test.duration_minutes * 60)},
            processing_status="COMPLETED",
            truth_status="VERIFIED",
            reliability_score=75.0,
        )
        db.add(report)
    else:
        report.total_score = score_res["total_score"]
        report.accuracy = score_res["accuracy"]
        report.correct_count = score_res["correct_count"]
        report.incorrect_count = score_res["incorrect_count"]
        report.unattempted_count = score_res["unattempted_count"]
        report.negative_marks = score_res.get("negative_marks")
        report.topic_wise_analysis = score_res.get("topic_wise_analysis")
        report.subject_wise_performance = score_res.get("subject_wise_performance")
        report.confidence_analysis = score_res.get("confidence_analysis")
        report.average_time_per_question = score_res.get("average_time_per_question")
        if not report.narrative:
            report.narrative = narrative
        if not report.behavioral_analysis:
            report.behavioral_analysis = {"strengths": [], "weaknesses": [], "auto_submitted": True}
        if not report.telemetry_summary:
            report.telemetry_summary = {"status": "AUTO_SUBMITTED", "total_time_seconds": int(test.duration_minutes * 60)}
        report.processing_status = "COMPLETED"
        report.truth_status = "VERIFIED"
        if not report.reliability_score or report.reliability_score <= 0:
            report.reliability_score = 75.0

    return report


def auto_close_expired_attempts(
    db: Session,
    *,
    user_id: Optional[int] = None,
    attempt_ids: Optional[Iterable[int]] = None,
    grace_seconds: int = 30,
) -> List[int]:
    """Find and auto-submit any expired IN_PROGRESS attempts. Returns closed attempt IDs."""
    now = datetime.now(timezone.utc)
    q = (
        db.query(Attempt)
        .options(joinedload(Attempt.test))
        .filter(
            Attempt.status == AttemptStatusEnum.IN_PROGRESS,
            Attempt.is_deleted.is_(False),
        )
    )
    if user_id is not None:
        q = q.filter(Attempt.user_id == user_id)
    if attempt_ids is not None:
        ids = list(attempt_ids)
        if not ids:
            return []
        q = q.filter(Attempt.id.in_(ids))

    closed: List[int] = []
    for att in q.all():
        start_utc = _as_utc(att.start_time)
        if not start_utc or not att.test:
            continue
        duration_min = int(att.test.duration_minutes or 0)
        if duration_min <= 0:
            continue
        deadline = start_utc + timedelta(minutes=duration_min, seconds=grace_seconds)
        if now >= deadline:
            try:
                finalize_single_attempt(db, att, start_utc + timedelta(minutes=duration_min))
                closed.append(att.id)
            except Exception as exc:
                db.rollback()
                logger.warning("Auto-close failed for attempt %s: %s", att.id, exc)
    if closed:
        try:
            db.commit()
            logger.info("Auto-closed %d expired attempt(s): %s", len(closed), closed)
        except Exception as exc:
            db.rollback()
            logger.warning("Auto-close commit failed: %s", exc)
            return []
    return closed
