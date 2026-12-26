from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from app.api.dependencies import get_current_admin
from app.db.session import get_db
from app.models.domain import (
    Attempt,
    AttemptAnswer,
    AttemptStatusEnum,
    ExamEvent,
    Question,
    Report,
    RoleEnum,
    Test,
    TestAssignment,
    Topic,
    User,
    WorkflowStatusEnum,
)
from app.schemas.common import StandardResponse
from app.services import report_service
from app.services.auto_close import auto_close_expired_attempts

router = APIRouter(dependencies=[Depends(get_current_admin)])

# Error-tag taxonomy used in diagnostic_json across Week 1 EN & HI papers.
CONCEPT_TAGS = {
    "CONCEPT-GAP",
    "APPLIED-LOGIC-GAP",
    "CAUSAL-BREAK",
    "DIRECTION-REVERSAL",
    "WEIGHT-FORMULA",
}
FACT_TAGS = {
    "FACT-SWAP",
    "STATUTORY-CONFUSION",
    "EXTREME-TRAP",
}
TECHNIQUE_TAGS = {
    "NEG-STEM-MISS",
    "ELIMINATION-FAIL",
}

LIVE_HEARTBEAT_WINDOW_SECONDS = 180


def _iso_utc(dt: Optional[datetime]) -> Optional[str]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    return dt.isoformat()


def _as_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _compute_attempt_numbers(attempts: List[Attempt]) -> Dict[int, int]:
    """Assign 1-based attempt numbers independently per (user_id, test_id)."""
    buckets: Dict[Tuple[int, int], List[Attempt]] = defaultdict(list)
    for att in attempts:
        buckets[(att.user_id, att.test_id)].append(att)

    numbers: Dict[int, int] = {}
    for group in buckets.values():
        group.sort(key=lambda a: (_as_utc(a.start_time) or datetime.min.replace(tzinfo=timezone.utc), a.id))
        for idx, att in enumerate(group, start=1):
            numbers[att.id] = idx
    return numbers


def _classify_concept_vs_fact(error_tag_summary: List[Dict[str, Any]]) -> Dict[str, Any]:
    concept_count = 0
    fact_count = 0
    technique_count = 0
    other_count = 0
    breakdown: List[Dict[str, Any]] = []

    for item in error_tag_summary:
        tag = str(item.get("tag") or "").upper()
        count = int(item.get("count") or 0)
        if not tag or count <= 0:
            continue
        if tag in CONCEPT_TAGS:
            category = "CONCEPT"
            concept_count += count
        elif tag in FACT_TAGS:
            category = "FACT"
            fact_count += count
        elif tag in TECHNIQUE_TAGS:
            category = "TECHNIQUE"
            technique_count += count
        else:
            category = "OTHER"
            other_count += count
        breakdown.append(
            {
                "tag": tag,
                "category": category,
                "count": count,
                "questions": item.get("questions") or [],
            }
        )

    total = concept_count + fact_count + technique_count + other_count
    if total == 0:
        return {
            "primaryGap": "NO_DATA",
            "verdict": "No tagged wrong-answer errors yet",
            "conceptCount": 0,
            "factCount": 0,
            "techniqueCount": 0,
            "otherCount": 0,
            "totalErrors": 0,
            "conceptPct": 0,
            "factPct": 0,
            "techniquePct": 0,
            "breakdown": [],
        }

    if concept_count > fact_count + 1 or (concept_count >= 2 and fact_count == 0):
        primary_gap = "CONCEPT_HEAVY"
        verdict = "Lagging mainly in Concepts & Application"
    elif fact_count > concept_count + 1 or (fact_count >= 2 and concept_count == 0):
        primary_gap = "FACT_HEAVY"
        verdict = "Lagging mainly in Facts & Recall"
    elif technique_count > max(concept_count, fact_count) and technique_count >= 2:
        primary_gap = "TECHNIQUE_HEAVY"
        verdict = "Losing marks to Elimination / Question-Reading Errors"
    else:
        primary_gap = "BALANCED_MIX"
        verdict = "Mixed Concept & Fact gaps"

    return {
        "primaryGap": primary_gap,
        "verdict": verdict,
        "conceptCount": concept_count,
        "factCount": fact_count,
        "techniqueCount": technique_count,
        "otherCount": other_count,
        "totalErrors": total,
        "conceptPct": round((concept_count / total) * 100),
        "factPct": round((fact_count / total) * 100),
        "techniquePct": round((technique_count / total) * 100),
        "breakdown": breakdown,
    }


def _tag_summary_from_wrong_answers(
    wrong_answers: List[Tuple[int, int, str]],
    question_meta: Dict[int, Tuple[Optional[int], Any]],
) -> Dict[int, List[Dict[str, Any]]]:
    """Build per-attempt error_tag_summary in memory from batched wrong answers."""
    per_attempt: Dict[int, Dict[str, Dict[str, Any]]] = defaultdict(dict)
    for attempt_id, question_id, selected_option in wrong_answers:
        meta = question_meta.get(question_id)
        if not meta or not selected_option:
            continue
        q_num, diag = meta
        if not isinstance(diag, dict):
            continue
        opt_diag = (diag.get("options") or {}).get(selected_option.strip().lower()) or {}
        for tag in opt_diag.get("error_tags") or []:
            bucket = per_attempt[attempt_id].setdefault(
                tag, {"tag": tag, "count": 0, "questions": []}
            )
            bucket["count"] += 1
            if q_num is not None:
                bucket["questions"].append(q_num)

    result: Dict[int, List[Dict[str, Any]]] = {}
    for att_id, tag_map in per_attempt.items():
        result[att_id] = sorted(tag_map.values(), key=lambda x: (-x["count"], x["tag"]))
    return result


@router.get("/student-monitor")
def get_student_monitor(
    include_admins: bool = Query(False, description="Include ADMIN/Master QA test attempts"),
    db: Session = Depends(get_db),
    current_admin: User = Depends(get_current_admin),
) -> Any:
    """Live per-student exam monitoring & results feed for the Master/Admin portal.

    Uses per-(student, test) attempt numbering (1, 2, 3...) and excludes ADMIN
    test runs by default so real student attempts always start at Attempt #1.
    """
    now_utc = datetime.now(timezone.utc)

    # Auto-close any expired IN_PROGRESS attempts across all students before reading monitor state.
    try:
        auto_close_expired_attempts(db)
    except Exception:
        pass

    # 1. Active tests & published question counts
    tests = db.query(Test).filter(Test.is_active.is_(True)).all()
    test_map: Dict[int, Test] = {t.id: t for t in tests}

    q_counts_rows = (
        db.query(Question.test_id, func.count(Question.id))
        .filter(
            Question.is_deleted.is_(False),
            Question.status == WorkflowStatusEnum.PUBLISHED,
        )
        .group_by(Question.test_id)
        .all()
    )
    published_q_counts: Dict[int, int] = {tid: int(cnt) for tid, cnt in q_counts_rows}

    # 2. Active assignments
    assignments = (
        db.query(TestAssignment)
        .filter(TestAssignment.is_active.is_(True))
        .all()
    )

    # 3. Users (students always; admins only when requested)
    role_filter = [RoleEnum.STUDENT]
    if include_admins:
        role_filter.extend([RoleEnum.ADMIN, RoleEnum.EDUCATOR])

    users = db.query(User).filter(User.role.in_(role_filter)).all()
    user_by_id: Dict[int, User] = {u.id: u for u in users}
    user_by_email: Dict[str, User] = {(u.email or "").strip().lower(): u for u in users if u.email}

    # Check if an assignment email belongs to an excluded ADMIN account so we don't list them as NOT_LOGGED_IN.
    excluded_admin_emails: set[str] = set()
    if not include_admins:
        admin_rows = db.query(User.email).filter(User.role != RoleEnum.STUDENT).all()
        excluded_admin_emails = {(e or "").strip().lower() for (e,) in admin_rows if e}

    # Group assigned tests by lowercased email (or linked user_id)
    assigned_by_email: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    seen_assign_key: set[Tuple[str, int]] = set()
    for asn in assignments:
        email_key = ""
        if asn.user_id and asn.user_id in user_by_id:
            email_key = (user_by_id[asn.user_id].email or "").strip().lower()
        elif asn.student_email:
            email_key = asn.student_email.strip().lower()
        if not email_key:
            continue
        if not include_admins and email_key in excluded_admin_emails:
            continue
        test = test_map.get(asn.test_id)
        if not test:
            continue
        dedupe = (email_key, test.id)
        if dedupe in seen_assign_key:
            continue
        seen_assign_key.add(dedupe)
        assigned_by_email[email_key].append(
            {
                "testId": test.id,
                "title": test.title,
                "medium": getattr(test, "medium", None) or asn.medium or "EN",
                "totalQuestions": published_q_counts.get(test.id, 0),
            }
        )

    # 4. Attempts for selected users (batched)
    user_ids = list(user_by_id.keys())
    attempts: List[Attempt] = []
    if user_ids:
        attempts = (
            db.query(Attempt)
            .filter(
                Attempt.user_id.in_(user_ids),
                Attempt.is_deleted.is_(False),
            )
            .order_by(Attempt.start_time.asc(), Attempt.id.asc())
            .all()
        )
    attempt_numbers = _compute_attempt_numbers(attempts)
    attempt_ids = [a.id for a in attempts]
    submitted_attempt_ids = [a.id for a in attempts if a.status == AttemptStatusEnum.SUBMITTED]

    # 5. Reports (batched)
    reports_by_attempt: Dict[int, Report] = {}
    if attempt_ids:
        reports_by_attempt = {
            r.attempt_id: r
            for r in db.query(Report)
            .filter(
                Report.attempt_id.in_(attempt_ids),
                Report.is_deleted.is_(False),
            )
            .all()
        }

    # 6. Answered counts (batched)
    answered_counts: Dict[int, int] = {}
    if attempt_ids:
        rows = (
            db.query(AttemptAnswer.attempt_id, func.count(AttemptAnswer.id))
            .filter(
                AttemptAnswer.attempt_id.in_(attempt_ids),
                AttemptAnswer.selected_option.isnot(None),
                AttemptAnswer.is_skipped.is_(False),
            )
            .group_by(AttemptAnswer.attempt_id)
            .all()
        )
        answered_counts = {att_id: int(cnt) for att_id, cnt in rows}

    # 7. Event counts & latest timestamp (batched)
    event_counts: Dict[int, Dict[str, int]] = defaultdict(dict)
    last_event_by_attempt: Dict[int, datetime] = {}
    last_heartbeat_by_attempt: Dict[int, datetime] = {}
    if attempt_ids:
        ev_rows = (
            db.query(
                ExamEvent.attempt_id,
                ExamEvent.event_type,
                func.count(ExamEvent.id),
                func.max(ExamEvent.timestamp),
            )
            .filter(ExamEvent.attempt_id.in_(attempt_ids))
            .group_by(ExamEvent.attempt_id, ExamEvent.event_type)
            .all()
        )
        for att_id, ev_type, cnt, max_ts in ev_rows:
            event_counts[att_id][ev_type] = int(cnt)
            ts_utc = _as_utc(max_ts)
            if ts_utc:
                prev = last_event_by_attempt.get(att_id)
                if prev is None or ts_utc > prev:
                    last_event_by_attempt[att_id] = ts_utc
                if ev_type == "HEARTBEAT":
                    prev_hb = last_heartbeat_by_attempt.get(att_id)
                    if prev_hb is None or ts_utc > prev_hb:
                        last_heartbeat_by_attempt[att_id] = ts_utc

    # 8. Batched concept vs fact diagnosis for submitted attempts
    concept_vs_fact_by_attempt: Dict[int, Dict[str, Any]] = {}
    if submitted_attempt_ids:
        wrong_rows = (
            db.query(
                AttemptAnswer.attempt_id,
                AttemptAnswer.question_id,
                AttemptAnswer.selected_option,
            )
            .filter(
                AttemptAnswer.attempt_id.in_(submitted_attempt_ids),
                AttemptAnswer.is_skipped.is_(False),
                AttemptAnswer.selected_option.isnot(None),
                AttemptAnswer.is_correct.is_(False),
            )
            .all()
        )
        wrong_q_ids = sorted({q_id for _, q_id, _ in wrong_rows if q_id is not None})
        q_meta: Dict[int, Tuple[Optional[int], Any]] = {}
        if wrong_q_ids:
            q_rows = (
                db.query(Question.id, Question.question_number, Question.diagnostic_json)
                .filter(Question.id.in_(wrong_q_ids))
                .all()
            )
            q_meta = {qid: (qnum, diag) for qid, qnum, diag in q_rows}
        summaries = _tag_summary_from_wrong_answers(wrong_rows, q_meta)
        for att_id in submitted_attempt_ids:
            concept_vs_fact_by_attempt[att_id] = _classify_concept_vs_fact(
                summaries.get(att_id, [])
            )

    # 9. Also count blur events accurately (FOCUS_STATE_CHANGED with state=BLURRED)
    blur_counts: Dict[int, int] = {}
    if attempt_ids:
        focus_events = (
            db.query(ExamEvent.attempt_id, ExamEvent.payload)
            .filter(
                ExamEvent.attempt_id.in_(attempt_ids),
                ExamEvent.event_type == "FOCUS_STATE_CHANGED",
            )
            .all()
        )
        for att_id, payload in focus_events:
            if isinstance(payload, dict) and payload.get("state") == "BLURRED":
                blur_counts[att_id] = blur_counts.get(att_id, 0) + 1

    # Assemble per-student records (merging logged-in users + pending assigned emails)
    all_emails = set(user_by_email.keys()) | set(assigned_by_email.keys())
    attempts_by_user: Dict[int, List[Attempt]] = defaultdict(list)
    for att in attempts:
        attempts_by_user[att.user_id].append(att)

    students_out: List[Dict[str, Any]] = []
    active_now = 0
    submitted_total = 0
    in_progress_total = 0
    not_logged_in_total = 0
    total_tab_switches = 0
    total_fullscreen_exits = 0

    for email_key in sorted(all_emails):
        user = user_by_email.get(email_key)
        assigned_tests = assigned_by_email.get(email_key, [])
        user_attempts = attempts_by_user.get(user.id, []) if user else []

        # Newest first for UI display
        user_attempts_sorted = sorted(
            user_attempts,
            key=lambda a: (_as_utc(a.start_time) or datetime.min.replace(tzinfo=timezone.utc), a.id),
            reverse=True,
        )

        attempts_out: List[Dict[str, Any]] = []
        student_last_active: Optional[datetime] = _as_utc(user.created_at) if user else None
        student_is_live = False
        student_tab_switches = 0
        student_fullscreen_exits = 0

        for att in user_attempts_sorted:
            test = test_map.get(att.test_id)
            report = reports_by_attempt.get(att.id)
            ev_map = event_counts.get(att.id, {})
            tab_sw = ev_map.get("TAB_SWITCH", 0)
            fs_ex = ev_map.get("FULLSCREEN_EXIT", 0)
            blurs = blur_counts.get(att.id, 0)
            idle_ev = ev_map.get("IDLE_STATE_CHANGED", 0)
            last_ev = last_event_by_attempt.get(att.id) or _as_utc(att.start_time)
            last_hb = last_heartbeat_by_attempt.get(att.id) or last_ev

            is_in_progress = att.status == AttemptStatusEnum.IN_PROGRESS
            is_live = bool(
                is_in_progress
                and last_hb is not None
                and (now_utc - last_hb).total_seconds() <= LIVE_HEARTBEAT_WINDOW_SECONDS
            )

            if is_live:
                student_is_live = True
            if is_in_progress:
                in_progress_total += 1
            elif att.status == AttemptStatusEnum.SUBMITTED:
                submitted_total += 1

            total_tab_switches += tab_sw
            total_fullscreen_exits += fs_ex
            student_tab_switches += tab_sw
            student_fullscreen_exits += fs_ex

            if last_ev and (student_last_active is None or last_ev > student_last_active):
                student_last_active = last_ev

            total_q = published_q_counts.get(att.test_id, 0)
            correct_marks = float(test.correct_marks) if test else 2.0
            max_score = round(total_q * correct_marks, 2)
            tel_sum = (report.telemetry_summary or {}) if report else {}
            total_time_sec = tel_sum.get("total_duration") or tel_sum.get("total_time_seconds") or 0
            if not total_time_sec and att.start_time and att.end_time:
                st = _as_utc(att.start_time)
                et = _as_utc(att.end_time)
                if st and et:
                    total_time_sec = max(0, (et - st).total_seconds())

            attempts_out.append(
                {
                    "attemptId": att.id,
                    "attemptNumber": attempt_numbers.get(att.id, 1),
                    "testId": att.test_id,
                    "testTitle": test.title if test else f"Test #{att.test_id}",
                    "medium": getattr(test, "medium", "EN") if test else "EN",
                    "status": att.status.value,
                    "isLive": is_live,
                    "startTime": _iso_utc(att.start_time),
                    "endTime": _iso_utc(att.end_time),
                    "lastEventAt": _iso_utc(last_ev),
                    "answeredCount": answered_counts.get(att.id, 0),
                    "totalQuestions": total_q,
                    "score": round(float(report.total_score), 2) if report and report.total_score is not None else None,
                    "maxScore": max_score,
                    "accuracy": round(float(report.accuracy), 1) if report and report.accuracy is not None else None,
                    "correctCount": report.correct_count if report else None,
                    "incorrectCount": report.incorrect_count if report else None,
                    "unattemptedCount": report.unattempted_count if report else None,
                    "avgTimePerQuestion": round(float(report.average_time_per_question), 1)
                    if report and report.average_time_per_question is not None
                    else None,
                    "totalTimeSeconds": round(float(total_time_sec)) if total_time_sec else 0,
                    "tabSwitches": tab_sw,
                    "fullscreenExits": fs_ex,
                    "focusBlurs": blurs,
                    "idleEvents": idle_ev,
                    "integrityFlags": tab_sw + fs_ex,
                    "processingStatus": report.processing_status if report else None,
                    "conceptVsFact": concept_vs_fact_by_attempt.get(att.id),
                }
            )

        if not user:
            student_status = "NOT_LOGGED_IN"
            not_logged_in_total += 1
        elif student_is_live:
            student_status = "LIVE"
            active_now += 1
        elif any(a["status"] == "IN_PROGRESS" for a in attempts_out):
            student_status = "IN_PROGRESS"
        elif any(a["status"] == "SUBMITTED" for a in attempts_out):
            student_status = "SUBMITTED"
        else:
            student_status = "LOGGED_IN"

        display_name = (
            (user.full_name if user and user.full_name else None)
            or email_key.split("@")[0].replace(".", " ").title()
        )
        students_out.append(
            {
                "userId": user.id if user else None,
                "fullName": display_name,
                "email": user.email if user else email_key,
                "role": user.role.value if user else "STUDENT",
                "hasLoggedIn": bool(user),
                "firstSeenAt": _iso_utc(user.created_at) if user else None,
                "lastActiveAt": _iso_utc(student_last_active),
                "status": student_status,
                "isLive": student_is_live,
                "assignedTests": assigned_tests,
                "totalTabSwitches": student_tab_switches,
                "totalFullscreenExits": student_fullscreen_exits,
                "totalIntegrityFlags": student_tab_switches + student_fullscreen_exits,
                "attempts": attempts_out,
            }
        )

    status_rank = {
        "LIVE": 0,
        "IN_PROGRESS": 1,
        "SUBMITTED": 2,
        "LOGGED_IN": 3,
        "NOT_LOGGED_IN": 4,
    }
    students_out.sort(
        key=lambda s: (
            status_rank.get(s["status"], 9),
            -int(s["totalIntegrityFlags"]),
            (s["fullName"] or "").lower(),
        )
    )

    return StandardResponse(
        success=True,
        message="Student monitor retrieved",
        data={
            "serverTime": _iso_utc(now_utc),
            "includeAdmins": include_admins,
            "summary": {
                "totalStudents": len(students_out),
                "activeNow": active_now,
                "inProgressAttempts": in_progress_total,
                "submittedAttempts": submitted_total,
                "notLoggedIn": not_logged_in_total,
                "totalTabSwitches": total_tab_switches,
                "totalFullscreenExits": total_fullscreen_exits,
                "totalIntegrityFlags": total_tab_switches + total_fullscreen_exits,
            },
            "students": students_out,
        },
    )


@router.get("/attempts/{attempt_id}/detail")
def get_admin_attempt_detail(
    attempt_id: int,
    db: Session = Depends(get_db),
    current_admin: User = Depends(get_current_admin),
) -> Any:
    """Admin view of any student's full attempt: integrity timeline, pacing, and diagnostic report."""
    attempt = (
        db.query(Attempt)
        .filter(Attempt.id == attempt_id, Attempt.is_deleted.is_(False))
        .first()
    )
    if not attempt:
        raise HTTPException(status_code=404, detail="Attempt not found")

    user = db.query(User).filter(User.id == attempt.user_id).first()
    test = db.query(Test).filter(Test.id == attempt.test_id).first()

    # Compute this student's 1-based attempt number for this test
    sibling_attempts = (
        db.query(Attempt.id, Attempt.start_time)
        .filter(
            Attempt.user_id == attempt.user_id,
            Attempt.test_id == attempt.test_id,
            Attempt.is_deleted.is_(False),
        )
        .order_by(Attempt.start_time.asc(), Attempt.id.asc())
        .all()
    )
    attempt_number = 1
    for idx, (sid, _) in enumerate(sibling_attempts, start=1):
        if sid == attempt.id:
            attempt_number = idx
            break
    total_attempts_for_test = len(sibling_attempts)

    # Published questions + taxonomy for mapping question_number and pacing
    questions = (
        db.query(Question)
        .options(joinedload(Question.topic).joinedload(Topic.subject))
        .filter(
            Question.test_id == attempt.test_id,
            Question.is_deleted.is_(False),
            Question.status == WorkflowStatusEnum.PUBLISHED,
        )
        .order_by(Question.question_number.asc(), Question.id.asc())
        .all()
    )
    q_num_map: Dict[int, Optional[int]] = {q.id: q.question_number for q in questions}

    answers = (
        db.query(AttemptAnswer)
        .filter(AttemptAnswer.attempt_id == attempt.id)
        .all()
    )
    ans_map: Dict[int, AttemptAnswer] = {a.question_id: a for a in answers}

    events = (
        db.query(ExamEvent)
        .filter(ExamEvent.attempt_id == attempt.id)
        .order_by(ExamEvent.timestamp.asc(), ExamEvent.id.asc())
        .all()
    )

    # Build chronological integrity timeline + compute focus/idle durations
    tab_switches = 0
    fullscreen_exits = 0
    focus_blurs = 0
    idle_events = 0
    last_question_num: Optional[int] = None
    open_blur_at: Optional[datetime] = None
    open_idle_at: Optional[datetime] = None
    integrity_timeline: List[Dict[str, Any]] = []

    for ev in events:
        ts_utc = _as_utc(ev.timestamp)
        payload = ev.payload if isinstance(ev.payload, dict) else {}

        if ev.event_type == "QUESTION_VIEWED" and ev.question_id is not None:
            last_question_num = q_num_map.get(ev.question_id)
            continue

        if ev.event_type == "TAB_SWITCH":
            tab_switches += 1
            integrity_timeline.append(
                {
                    "timestamp": _iso_utc(ts_utc),
                    "eventType": "TAB_SWITCH",
                    "severity": "HIGH",
                    "questionNumber": q_num_map.get(ev.question_id) if ev.question_id else last_question_num,
                    "detail": payload.get("violation") or "Switched tab / left exam window",
                    "durationSeconds": None,
                }
            )
        elif ev.event_type == "FULLSCREEN_EXIT":
            fullscreen_exits += 1
            integrity_timeline.append(
                {
                    "timestamp": _iso_utc(ts_utc),
                    "eventType": "FULLSCREEN_EXIT",
                    "severity": "HIGH",
                    "questionNumber": q_num_map.get(ev.question_id) if ev.question_id else last_question_num,
                    "detail": payload.get("violation") or "Exited fullscreen mode",
                    "durationSeconds": None,
                }
            )
        elif ev.event_type == "FOCUS_STATE_CHANGED":
            state = payload.get("state")
            source = payload.get("source") or ""
            if state == "BLURRED":
                focus_blurs += 1
                open_blur_at = ts_utc
                integrity_timeline.append(
                    {
                        "timestamp": _iso_utc(ts_utc),
                        "eventType": "FOCUS_LOST",
                        "severity": "MEDIUM",
                        "questionNumber": last_question_num,
                        "detail": f"Window focus lost ({source or 'blur'})",
                        "durationSeconds": None,
                    }
                )
            elif state == "FOCUSED":
                dur = None
                if open_blur_at and ts_utc:
                    dur = round(max(0.0, (ts_utc - open_blur_at).total_seconds()), 1)
                open_blur_at = None
                integrity_timeline.append(
                    {
                        "timestamp": _iso_utc(ts_utc),
                        "eventType": "FOCUS_RESTORED",
                        "severity": "INFO",
                        "questionNumber": last_question_num,
                        "detail": f"Returned to exam window ({source or 'focus'})",
                        "durationSeconds": dur,
                    }
                )
        elif ev.event_type == "IDLE_STATE_CHANGED":
            idle_events += 1
            state = payload.get("state")
            if state == "IDLE":
                open_idle_at = ts_utc
                integrity_timeline.append(
                    {
                        "timestamp": _iso_utc(ts_utc),
                        "eventType": "IDLE_START",
                        "severity": "LOW",
                        "questionNumber": last_question_num,
                        "detail": "No keyboard/mouse activity detected",
                        "durationSeconds": None,
                    }
                )
            elif state == "ACTIVE":
                dur = None
                if open_idle_at and ts_utc:
                    dur = round(max(0.0, (ts_utc - open_idle_at).total_seconds()), 1)
                open_idle_at = None
                integrity_timeline.append(
                    {
                        "timestamp": _iso_utc(ts_utc),
                        "eventType": "IDLE_END",
                        "severity": "INFO",
                        "questionNumber": last_question_num,
                        "detail": "Resumed activity",
                        "durationSeconds": dur,
                    }
                )
        elif ev.event_type == "SIMULATION_START":
            integrity_timeline.append(
                {
                    "timestamp": _iso_utc(ts_utc),
                    "eventType": "EXAM_STARTED",
                    "severity": "INFO",
                    "questionNumber": None,
                    "detail": "Started exam session",
                    "durationSeconds": None,
                }
            )
        elif ev.event_type == "SUBMIT_CLICKED":
            integrity_timeline.append(
                {
                    "timestamp": _iso_utc(ts_utc),
                    "eventType": "SUBMIT_CLICKED",
                    "severity": "INFO",
                    "questionNumber": last_question_num,
                    "detail": "Clicked Submit Attempt",
                    "durationSeconds": None,
                }
            )

    last_event_ts = _as_utc(events[-1].timestamp) if events else _as_utc(attempt.start_time)

    # Question pacing (works for both IN_PROGRESS and SUBMITTED)
    is_submitted = attempt.status == AttemptStatusEnum.SUBMITTED
    question_pacing: List[Dict[str, Any]] = []
    time_samples: List[float] = []
    for q in questions:
        ans = ans_map.get(q.id)
        t_sec = int(ans.time_taken_seconds or 0) if ans else 0
        if t_sec > 0:
            time_samples.append(float(t_sec))
        question_pacing.append(
            {
                "questionId": q.id,
                "questionNumber": q.question_number,
                "subject": q.topic.subject.name if q.topic and q.topic.subject else "General",
                "topic": q.topic.name if q.topic else "General",
                "difficulty": q.difficulty,
                "selectedOption": ans.selected_option if ans and not ans.is_skipped else None,
                "isCorrect": ans.is_correct if (is_submitted and ans and not ans.is_skipped) else None,
                "confidenceLevel": ans.confidence_level.value if ans and ans.confidence_level else None,
                "markedForReview": bool(ans.marked_for_review) if ans else False,
                "timeTakenSeconds": t_sec,
            }
        )

    avg_time_live = round(sum(time_samples) / len(time_samples), 1) if time_samples else 0.0
    answered_count = sum(1 for a in answers if a.selected_option and not a.is_skipped)

    report_payload = None
    review_items: List[Dict[str, Any]] = []
    concept_vs_fact = _classify_concept_vs_fact([])

    if is_submitted:
        report = report_service.generate_report(db=db, attempt_id=attempt.id, user_id=attempt.user_id)
        if report and not report.is_deleted:
            error_tag_summary, revision_comparison = report_service.build_diagnostic_and_revision_insights(
                db=db, attempt=attempt, report=report
            )
            concept_vs_fact = _classify_concept_vs_fact(error_tag_summary)
            review_items = report_service.get_detailed_review(
                db=db, attempt_id=attempt.id, user_id=attempt.user_id
            )
            total_q = len(questions)
            report_payload = {
                "attemptId": str(attempt.id),
                "totalScore": report.total_score,
                "accuracy": report.accuracy,
                "correctCount": report.correct_count,
                "incorrectCount": report.incorrect_count,
                "unattemptedCount": report.unattempted_count,
                "totalQuestions": total_q,
                "topicWiseAnalysis": report.topic_wise_analysis,
                "confidenceAnalytics": [
                    {
                        "level": k,
                        "accuracy": (v["correct"] / v["total"] * 100) if v["total"] > 0 else 0,
                        "count": v["total"],
                    }
                    for k, v in (report.confidence_analysis or {}).items()
                ],
                "subjectScores": [
                    {
                        "subject": k,
                        "score": (v["correct"] / v["total"] * 100) if v["total"] > 0 else 0,
                        "total": v["total"],
                    }
                    for k, v in (report.subject_wise_performance or {}).items()
                ],
                "averageTimePerQuestion": report.average_time_per_question or avg_time_live,
                "totalTime": (report.telemetry_summary or {}).get("total_duration")
                or (report.telemetry_summary or {}).get("total_time_seconds")
                or 0,
                "narrative": report.narrative,
                "processingStatus": report.processing_status,
                "truth_status": report.truth_status,
                "reliability_score": report.reliability_score,
                "generatedAt": _iso_utc(report.generated_at),
                "errorTagSummary": error_tag_summary,
                "revisionComparison": revision_comparison,
            }

    return StandardResponse(
        success=True,
        message="Attempt detail retrieved",
        data={
            "student": {
                "userId": user.id if user else attempt.user_id,
                "fullName": (user.full_name if user and user.full_name else None)
                or ((user.email or "").split("@")[0] if user else "Student"),
                "email": user.email if user else None,
                "firstSeenAt": _iso_utc(user.created_at) if user else None,
            },
            "attempt": {
                "attemptId": attempt.id,
                "attemptNumber": attempt_number,
                "totalAttemptsForTest": total_attempts_for_test,
                "testId": attempt.test_id,
                "testTitle": test.title if test else f"Test #{attempt.test_id}",
                "medium": getattr(test, "medium", "EN") if test else "EN",
                "status": attempt.status.value,
                "startTime": _iso_utc(attempt.start_time),
                "endTime": _iso_utc(attempt.end_time),
                "lastEventAt": _iso_utc(last_event_ts),
                "answeredCount": answered_count,
                "totalQuestions": len(questions),
                "avgTimePerQuestion": report_payload["averageTimePerQuestion"]
                if report_payload
                else avg_time_live,
            },
            "integritySummary": {
                "tabSwitches": tab_switches,
                "fullscreenExits": fullscreen_exits,
                "focusBlurs": focus_blurs,
                "idleEvents": idle_events,
                "totalIntegrityFlags": tab_switches + fullscreen_exits,
                "totalEventsRecorded": len(events),
            },
            "integrityTimeline": integrity_timeline,
            "questionPacing": question_pacing,
            "conceptVsFact": concept_vs_fact,
            "report": report_payload,
            "review": review_items,
        },
    )

