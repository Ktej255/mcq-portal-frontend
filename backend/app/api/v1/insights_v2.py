"""Combined Monthly Prelims + Mains Report & Prelims Mark-Leak Calculator API.

Student routes mounted at `/api/v1/insights`
Admin routes mounted at `/api/v1/admin/insights`
"""
from __future__ import annotations

from collections import Counter
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_admin, get_current_user
from app.core.mains_v2.models import MainsEvaluation, MainsFeedbackEvent, MainsSubmission
from app.db.session import get_db
from app.models.domain import Attempt, AttemptAnswer, AttemptStatusEnum, Question, Report, RoleEnum, Test, User

router = APIRouter()
admin_router = APIRouter(dependencies=[Depends(get_current_admin)])

_CONF_LABELS = {
    "HUNDRED_PERCENT": "Sure Shot",
    "FIFTY_FIFTY": "50 / 50",
    "EDUCATED_GUESS": "Only 1 Option Known",
    "BLIND_GUESS": "Blind Guess",
}
_CONF_ORDER = ["HUNDRED_PERCENT", "FIFTY_FIFTY", "EDUCATED_GUESS", "BLIND_GUESS"]


def _is_admin(user: User) -> bool:
    r = getattr(user, "role", None)
    v = r.value if hasattr(r, "value") else str(r or "")
    return v.upper() == "ADMIN"


def _month_bounds(month_str: Optional[str]) -> tuple[str, datetime, datetime]:
    now = datetime.now(timezone.utc)
    if month_str:
        try:
            year_s, mon_s = month_str.strip().split("-", 1)
            y, m = int(year_s), int(mon_s)
            if not (2020 <= y <= 2100 and 1 <= m <= 12):
                raise ValueError("out of range")
        except Exception:
            raise HTTPException(status_code=422, detail="month must be formatted YYYY-MM")
    else:
        y, m = now.year, now.month
    start = datetime(y, m, 1, tzinfo=timezone.utc)
    end = datetime(y + 1, 1, 1, tzinfo=timezone.utc) if m == 12 else datetime(y, m + 1, 1, tzinfo=timezone.utc)
    return f"{y:04d}-{m:02d}", start, end


def _as_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def _compute_student_monthly(
    db: Session,
    *,
    user: User,
    month_label: str,
    start: datetime,
    end: datetime,
) -> dict[str, Any]:
    # --- Prelims ---
    all_atts = (
        db.query(Attempt, Report, Test)
        .join(Report, Report.attempt_id == Attempt.id)
        .join(Test, Test.id == Attempt.test_id)
        .filter(
            Attempt.user_id == user.id,
            Attempt.status == AttemptStatusEnum.SUBMITTED,
            Attempt.is_deleted.is_(False),
            Report.is_deleted.is_(False),
        )
        .order_by(Attempt.start_time.asc())
        .all()
    )

    month_atts = []
    for att, rep, tst in all_atts:
        ts = _as_utc(att.end_time) or _as_utc(att.start_time) or _as_utc(rep.generated_at)
        if ts and start <= ts < end:
            month_atts.append((att, rep, tst))

    # Aggregate Mark-Leak Calculator across month (falling back to zero if none)
    conf_agg: dict[str, dict[str, float]] = {
        k: {"correct": 0, "incorrect": 0, "total": 0, "gained": 0.0, "lost": 0.0}
        for k in _CONF_ORDER
    }
    topic_agg: dict[str, dict[str, int]] = {}
    scores: list[float] = []
    accuracies: list[float] = []
    total_correct = 0
    total_incorrect = 0
    total_unattempted = 0
    papers_detail: list[dict[str, Any]] = []

    for att, rep, tst in month_atts:
        pos = float(getattr(tst, "correct_marks", None) or 2.0)
        neg = abs(float(getattr(tst, "negative_marking_value", None) or 0.66))
        if rep.total_score is not None:
            scores.append(float(rep.total_score))
        if rep.accuracy is not None:
            accuracies.append(float(rep.accuracy))
        total_correct += int(rep.correct_count or 0)
        total_incorrect += int(rep.incorrect_count or 0)
        total_unattempted += int(rep.unattempted_count or 0)

        ca = rep.confidence_analysis if isinstance(rep.confidence_analysis, dict) else {}
        for ck, stats in ca.items():
            if not isinstance(stats, dict):
                continue
            bucket = conf_agg.setdefault(
                ck, {"correct": 0, "incorrect": 0, "total": 0, "gained": 0.0, "lost": 0.0}
            )
            c_cnt = int(stats.get("correct") or 0)
            w_cnt = int(stats.get("incorrect") or 0)
            t_cnt = int(stats.get("total") or (c_cnt + w_cnt))
            bucket["correct"] += c_cnt
            bucket["incorrect"] += w_cnt
            bucket["total"] += t_cnt
            bucket["gained"] += c_cnt * pos
            bucket["lost"] += w_cnt * neg

        tw = rep.topic_wise_analysis if isinstance(rep.topic_wise_analysis, dict) else {}
        for topic_name, tstats in tw.items():
            if not isinstance(tstats, dict):
                continue
            tb = topic_agg.setdefault(str(topic_name), {"correct": 0, "incorrect": 0, "total": 0})
            tc = int(tstats.get("correct") or 0)
            ti = int(tstats.get("incorrect") or 0)
            tb["correct"] += tc
            tb["incorrect"] += ti
            tb["total"] += int(tstats.get("total") or (tc + ti))

        papers_detail.append({
            "attemptId": att.id,
            "testId": tst.id,
            "title": tst.title,
            "score": round(float(rep.total_score), 2) if rep.total_score is not None else None,
            "accuracy": round(float(rep.accuracy), 1) if rep.accuracy is not None else None,
            "correct": int(rep.correct_count or 0),
            "incorrect": int(rep.incorrect_count or 0),
            "unattempted": int(rep.unattempted_count or 0),
            "date": (_as_utc(att.end_time) or _as_utc(att.start_time)).isoformat() if (att.end_time or att.start_time) else None,
        })

    mark_leaks = []
    for k in _CONF_ORDER + [x for x in conf_agg.keys() if x not in _CONF_ORDER]:
        b = conf_agg[k]
        tot = int(b["total"])
        c_cnt = int(b["correct"])
        w_cnt = int(b["incorrect"])
        net = round(b["gained"] - b["lost"], 2)
        acc = round((c_cnt / tot) * 100, 1) if tot > 0 else None
        if tot == 0 and k not in _CONF_ORDER:
            continue
        mark_leaks.append({
            "key": k,
            "label": _CONF_LABELS.get(k, k.replace("_", " ").title()),
            "total": tot,
            "correct": c_cnt,
            "incorrect": w_cnt,
            "accuracyPct": acc,
            "marksGained": round(b["gained"], 2),
            "marksLost": round(b["lost"], 2),
            "netMarks": net,
        })

    weak_topics = []
    for tname, tb in topic_agg.items():
        if tb["total"] < 2:
            continue
        acc = round((tb["correct"] / tb["total"]) * 100, 1)
        weak_topics.append({
            "topic": tname,
            "correct": tb["correct"],
            "incorrect": tb["incorrect"],
            "total": tb["total"],
            "accuracyPct": acc,
        })
    weak_topics.sort(key=lambda x: (x["accuracyPct"], -x["incorrect"]))

    # --- Mains ---
    mains_evals = (
        db.query(MainsEvaluation, MainsSubmission)
        .join(MainsSubmission, MainsSubmission.id == MainsEvaluation.submission_id)
        .filter(
            MainsEvaluation.student_id == user.id,
            MainsEvaluation.created_at >= start,
            MainsEvaluation.created_at < end,
        )
        .order_by(MainsEvaluation.created_at.asc())
        .all()
    )

    m_pcts: list[float] = []
    m_demands: list[int] = []
    m_diag_used = 0
    fix_counter: Counter[str] = Counter()
    pillar_totals = {k: [] for k in ("demand", "structure", "content", "conclusion")}

    for ev, _sub in mains_evals:
        if ev.marks_awarded is not None and ev.max_marks:
            m_pcts.append((ev.marks_awarded / ev.max_marks) * 100.0)
        if ev.demand_met_pct is not None:
            m_demands.append(int(ev.demand_met_pct))
        if (ev.diagram_status or "").startswith("PRESENT_"):
            m_diag_used += 1
        rep_j = ev.report_json if isinstance(ev.report_json, dict) else {}
        ps = rep_j.get("pillar_scores") or {}
        for k in pillar_totals:
            p = ps.get(k)
            if isinstance(p, dict) and p.get("max"):
                pillar_totals[k].append((float(p.get("score") or 0) / float(p["max"])) * 100.0)
        for fix in rep_j.get("top_fixes") or []:
            fstr = str(fix).strip()
            if fstr:
                fix_counter[fstr[:120]] += 1

    feedback_count = (
        db.query(MainsFeedbackEvent)
        .filter(
            MainsFeedbackEvent.reported_by == user.id,
            MainsFeedbackEvent.created_at >= start,
            MainsFeedbackEvent.created_at < end,
        )
        .count()
    )

    # Leak verdict
    blind = next((x for x in mark_leaks if x["key"] == "BLIND_GUESS"), None)
    fifty = next((x for x in mark_leaks if x["key"] == "FIFTY_FIFTY"), None)
    leak_advice: list[str] = []
    if blind and blind["total"] >= 3:
        if blind["netMarks"] < 0:
            leak_advice.append(
                f"Blind Guesses cost net {abs(blind['netMarks']):.2f} marks ({blind['correct']}C / {blind['incorrect']}W). Skip blind guesses unless you can eliminate at least 2 options."
            )
        else:
            leak_advice.append(
                f"Blind Guesses netted +{blind['netMarks']:.2f} marks across {blind['total']} questions — still keep them selective as sample size grows."
            )
    if fifty and fifty["total"] >= 3:
        if fifty["netMarks"] > 0:
            leak_advice.append(
                f"Your 50/50 eliminations are profitable (+{fifty['netMarks']:.2f} net marks, {fifty['accuracyPct']}% accuracy). Keep taking calculated 50/50s."
            )
        else:
            leak_advice.append(
                f"Your 50/50 guesses lost net {abs(fifty['netMarks']):.2f} marks ({fifty['accuracyPct']}% accuracy). Tighten option-elimination logic before marking."
            )

    return {
        "month": month_label,
        "student": {
            "id": user.id,
            "name": user.full_name or user.email,
            "email": user.email,
            "medium": getattr(user, "preferred_medium", "EN") or "EN",
        },
        "prelims": {
            "testsTaken": len(month_atts),
            "totalAttempted": total_correct + total_incorrect,
            "totalCorrect": total_correct,
            "totalIncorrect": total_incorrect,
            "totalUnattempted": total_unattempted,
            "avgScore": round(sum(scores) / len(scores), 2) if scores else None,
            "avgAccuracyPct": round(sum(accuracies) / len(accuracies), 1) if accuracies else None,
            "markLeaks": mark_leaks,
            "leakAdvice": leak_advice,
            "weakTopics": weak_topics[:6],
            "papers": papers_detail,
        },
        "mains": {
            "evaluatedCount": len(mains_evals),
            "avgScorePct": round(sum(m_pcts) / len(m_pcts), 1) if m_pcts else None,
            "avgDemandMetPct": round(sum(m_demands) / len(m_demands), 1) if m_demands else None,
            "diagramUsagePct": round((m_diag_used / len(mains_evals)) * 100, 1) if mains_evals else None,
            "diagramUsedCount": m_diag_used,
            "pillarAvgPct": {
                k: round(sum(v) / len(v), 1) if v else None
                for k, v in pillar_totals.items()
            },
            "topRecurringFixes": [txt for txt, _ in fix_counter.most_common(5)],
            "feedbackSubmittedCount": feedback_count,
        },
        "disclaimer": "AI-assisted practice synthesis computed from your saved Prelims & Mains attempts — not an official UPSC mark or rank prediction.",
    }


@router.get("/monthly-report")
def get_monthly_report(
    month: Optional[str] = Query(default=None, description="YYYY-MM"),
    user_id: Optional[int] = Query(default=None, description="Admin only"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    month_label, start, end = _month_bounds(month)
    target_user = current_user
    if user_id is not None and user_id != current_user.id:
        if not _is_admin(current_user):
            raise HTTPException(status_code=403, detail="Admin access required to view another student's report.")
        found = db.query(User).filter(User.id == user_id).first()
        if not found:
            raise HTTPException(status_code=404, detail="Student not found")
        target_user = found

    return _compute_student_monthly(db, user=target_user, month_label=month_label, start=start, end=end)


@admin_router.get("/monthly-overview")
def admin_monthly_overview(
    month: Optional[str] = Query(default=None, description="YYYY-MM"),
    db: Session = Depends(get_db),
):
    month_label, start, end = _month_bounds(month)
    students = db.query(User).filter(User.role == RoleEnum.STUDENT).order_by(User.id.asc()).all()
    summaries = [
        _compute_student_monthly(db, user=u, month_label=month_label, start=start, end=end)
        for u in students
    ]
    return {"month": month_label, "students": summaries}


_IST = ZoneInfo("Asia/Kolkata")
_PRELIMS_2027_EXPECTED = date(2027, 5, 23)


def _to_ist_date(dt: Optional[datetime]) -> Optional[date]:
    u = _as_utc(dt)
    return u.astimezone(_IST).date() if u else None


@router.get("/pulse")
def get_student_pulse(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Real-time study streak, expected Prelims 2027 countdown, mistake count & Mains quota."""
    from app.api.dependencies import resolve_access
    from app.core.config import settings
    from sqlalchemy import func

    now_utc = datetime.now(timezone.utc)
    today_ist = now_utc.astimezone(_IST).date()

    # Activity timestamps from submitted Prelims attempts & Mains submissions
    prelims_rows = (
        db.query(Attempt.end_time, Attempt.start_time)
        .filter(
            Attempt.user_id == current_user.id,
            Attempt.status == AttemptStatusEnum.SUBMITTED,
            Attempt.is_deleted.is_(False),
        )
        .all()
    )
    mains_rows = (
        db.query(MainsSubmission.submitted_at, MainsSubmission.created_at)
        .filter(MainsSubmission.student_id == current_user.id)
        .all()
    )

    prelims_by_day: Counter[date] = Counter()
    for end_t, start_t in prelims_rows:
        d = _to_ist_date(end_t or start_t)
        if d:
            prelims_by_day[d] += 1

    mains_by_day: Counter[date] = Counter()
    for sub_t, cr_t in mains_rows:
        d = _to_ist_date(sub_t or cr_t)
        if d:
            mains_by_day[d] += 1

    active_days = set(prelims_by_day.keys()) | set(mains_by_day.keys())

    # Streak counts consecutive IST days ending today (or yesterday if not studied yet today)
    streak_days = 0
    cursor = today_ist if today_ist in active_days else (today_ist - timedelta(days=1))
    while cursor in active_days:
        streak_days += 1
        cursor -= timedelta(days=1)

    last_7 = []
    active_last_7 = 0
    for offset in range(6, -1, -1):
        d = today_ist - timedelta(days=offset)
        pc = int(prelims_by_day.get(d, 0))
        mc = int(mains_by_day.get(d, 0))
        is_act = (pc + mc) > 0
        if is_act:
            active_last_7 += 1
        last_7.append({
            "date": d.isoformat(),
            "dayLabel": d.strftime("%a")[0],
            "active": is_act,
            "prelimsCount": pc,
            "mainsCount": mc,
            "isToday": offset == 0,
        })

    # Distinct wrong questions across all submitted Prelims attempts
    wrong_q_count = (
        db.query(func.count(func.distinct(AttemptAnswer.question_id)))
        .join(Attempt, Attempt.id == AttemptAnswer.attempt_id)
        .join(Question, Question.id == AttemptAnswer.question_id)
        .filter(
            Attempt.user_id == current_user.id,
            Attempt.status == AttemptStatusEnum.SUBMITTED,
            Attempt.is_deleted.is_(False),
            AttemptAnswer.selected_option.isnot(None),
            func.upper(AttemptAnswer.selected_option) != func.upper(Question.correct_option),
        )
        .scalar()
        or 0
    )

    mains_eval_count = (
        db.query(func.count(MainsEvaluation.id))
        .filter(MainsEvaluation.student_id == current_user.id)
        .scalar()
        or 0
    )

    # Free-trial daily Mains eval quota (UTC day, mirrors mains_v2.py)
    is_admin = _is_admin(current_user)
    access = resolve_access(current_user, db)
    unlimited = is_admin or access.source == "subscription"
    day_start_utc = now_utc.replace(hour=0, minute=0, second=0, microsecond=0)
    used_today = (
        db.query(func.count(MainsEvaluation.id))
        .filter(
            MainsEvaluation.student_id == current_user.id,
            MainsEvaluation.created_at >= day_start_utc,
        )
        .scalar()
        or 0
    )
    cap = None if unlimited else max(1, int(getattr(settings, "FREE_TRIAL_DAILY_MAINS_CAP", 2) or 2))
    remaining_today = None if unlimited else max(0, int(cap) - int(used_today))

    days_to_prelims = max(0, (_PRELIMS_2027_EXPECTED - today_ist).days)

    return {
        "prelimsTargetDate": _PRELIMS_2027_EXPECTED.isoformat(),
        "prelimsTargetLabel": "Expected Prelims 2027 (23 May)",
        "daysToPrelims": days_to_prelims,
        "streakDays": streak_days,
        "activeDaysLast7": active_last_7,
        "last7Days": last_7,
        "wrongQuestionCount": int(wrong_q_count),
        "mainsEvaluatedCount": int(mains_eval_count),
        "mainsDailyQuota": {
            "usedToday": int(used_today),
            "dailyLimit": cap,
            "remainingToday": remaining_today,
            "unlimited": unlimited,
        },
    }
