from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_admin
from app.db.session import get_db
from app.models.domain import (
    Attempt,
    AttemptStatusEnum,
    Question,
    Report,
    RoleEnum,
    Test,
    TestAssignment,
    User,
    WorkflowStatusEnum,
)
from app.schemas.common import StandardResponse
from app.services.auto_close import auto_close_expired_attempts

router = APIRouter(dependencies=[Depends(get_current_admin)])


def _as_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


@router.get("/completion-matrix")
def get_admin_completion_matrix(
    include_admins: bool = Query(False, description="Include ADMIN/Master QA rows"),
    db: Session = Depends(get_db),
    current_admin: User = Depends(get_current_admin),
) -> Any:
    """Admin matrix showing who has/hasn't attempted every assigned test + score/accuracy."""
    try:
        auto_close_expired_attempts(db)
    except Exception:
        pass

    now = datetime.now(timezone.utc)

    # Students
    user_q = db.query(User)
    if not include_admins:
        user_q = user_q.filter(User.role == RoleEnum.STUDENT)
    users = sorted(user_q.all(), key=lambda u: (u.full_name or u.email or "").lower())
    user_ids = [u.id for u in users]

    # Active tests
    tests = sorted(
        db.query(Test).filter(Test.is_active.is_(True)).all(),
        key=lambda t: t.id,
    )
    q_counts: Dict[int, int] = {
        tid: int(cnt)
        for tid, cnt in (
            db.query(Question.test_id, func.count(Question.id))
            .filter(
                Question.is_deleted.is_(False),
                Question.status == WorkflowStatusEnum.PUBLISHED,
            )
            .group_by(Question.test_id)
            .all()
        )
    }

    # Assignments
    assignments = db.query(TestAssignment).filter(TestAssignment.is_active.is_(True)).all()
    asn_by_test_user: Dict[int, Dict[int, TestAssignment]] = defaultdict(dict)
    asn_by_test_email: Dict[int, Dict[str, TestAssignment]] = defaultdict(dict)
    for a in assignments:
        if a.user_id is not None:
            asn_by_test_user[a.test_id][a.user_id] = a
        if a.student_email:
            asn_by_test_email[a.test_id][a.student_email.strip().lower()] = a

    # Attempts & Reports
    atts_by_pair: Dict[tuple[int, int], List[Attempt]] = defaultdict(list)
    reports_by_att: Dict[int, Report] = {}
    if user_ids:
        attempts = (
            db.query(Attempt)
            .filter(Attempt.user_id.in_(user_ids), Attempt.is_deleted.is_(False))
            .order_by(Attempt.start_time.asc(), Attempt.id.asc())
            .all()
        )
        att_ids = [a.id for a in attempts]
        if att_ids:
            reports_by_att = {
                r.attempt_id: r
                for r in db.query(Report)
                .filter(Report.attempt_id.in_(att_ids), Report.is_deleted.is_(False))
                .all()
            }
        for a in attempts:
            atts_by_pair[(a.user_id, a.test_id)].append(a)

    test_columns = []
    for t in tests:
        q_cnt = q_counts.get(t.id, 0)
        max_sc = round(q_cnt * float(t.correct_marks or 2.0), 2)
        raw_type = getattr(t, "test_type", None) or (
            "SECTIONAL" if "sectional" in (t.title or "").lower() else "SATURDAY"
        )
        test_columns.append({
            "testId": t.id,
            "title": t.title,
            "testType": str(raw_type).upper(),
            "medium": getattr(t, "medium", "EN"),
            "durationMinutes": t.duration_minutes,
            "totalQuestions": q_cnt,
            "maxScore": max_sc,
        })

    rows = []
    total_pending = 0
    total_completed = 0

    for u in users:
        email_key = (u.email or "").strip().lower()
        cells: Dict[str, Any] = {}
        pending_titles: List[str] = []
        attempted_n = 0
        assigned_unlocked_n = 0

        for tc in test_columns:
            tid = tc["testId"]
            asn = asn_by_test_user.get(tid, {}).get(u.id) or asn_by_test_email.get(tid, {}).get(email_key)
            if not asn and u.role != RoleEnum.ADMIN:
                cells[str(tid)] = {"status": "UNASSIGNED"}
                continue

            open_at = _as_utc(asn.scheduled_open_at) if asn else None
            is_locked = bool(open_at and open_at > now and u.role != RoleEnum.ADMIN)
            pair_atts = atts_by_pair.get((u.id, tid), [])
            submitted = [a for a in pair_atts if a.status == AttemptStatusEnum.SUBMITTED]
            in_prog = next((a for a in reversed(pair_atts) if a.status == AttemptStatusEnum.IN_PROGRESS), None)

            if is_locked:
                cells[str(tid)] = {
                    "status": "LOCKED",
                    "scheduledOpenAt": open_at.isoformat() if open_at else None,
                }
                continue

            assigned_unlocked_n += 1
            if submitted:
                latest = submitted[-1]
                rep = reports_by_att.get(latest.id)
                scores = [
                    float(reports_by_att[a.id].total_score)
                    for a in submitted
                    if a.id in reports_by_att and reports_by_att[a.id].total_score is not None
                ]
                attempted_n += 1
                total_completed += 1
                cells[str(tid)] = {
                    "status": "ATTEMPTED",
                    "attemptsCount": len(submitted),
                    "latestAttemptId": latest.id,
                    "score": round(float(rep.total_score), 2) if rep and rep.total_score is not None else None,
                    "bestScore": round(max(scores), 2) if scores else None,
                    "maxScore": tc["maxScore"],
                    "accuracy": round(float(rep.accuracy), 1) if rep and rep.accuracy is not None else None,
                }
            elif in_prog:
                total_pending += 1
                pending_titles.append(f"{tc['title']} (In Progress)")
                cells[str(tid)] = {
                    "status": "IN_PROGRESS",
                    "latestAttemptId": in_prog.id,
                }
            else:
                total_pending += 1
                pending_titles.append(tc["title"])
                cells[str(tid)] = {"status": "NOT_ATTEMPTED"}

        first_name = (u.full_name or email_key.split("@")[0]).split(" ")[0]
        if pending_titles:
            reminder = f"Hi {first_name}, pending UPSC Prelims 2027 tests on your portal: " + ", ".join(pending_titles) + "."
        else:
            reminder = f"Hi {first_name}, you have completed all currently unlocked UPSC tests!"

        rows.append({
            "userId": u.id,
            "fullName": u.full_name or email_key.split("@")[0],
            "email": u.email,
            "role": u.role.value if hasattr(u.role, "value") else str(u.role),
            "preferredMedium": getattr(u, "preferred_medium", "EN") or "EN",
            "assignedUnlockedCount": assigned_unlocked_n,
            "attemptedCount": attempted_n,
            "pendingCount": len(pending_titles),
            "reminderText": reminder,
            "cells": cells,
        })

    return StandardResponse(
        success=True,
        message="Completion matrix retrieved",
        data={
            "serverTime": now.isoformat(),
            "summary": {
                "studentCount": len(rows),
                "totalCompletedCells": total_completed,
                "totalPendingCells": total_pending,
            },
            "tests": test_columns,
            "students": rows,
        },
    )
