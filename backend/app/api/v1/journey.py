from __future__ import annotations

import re
import time
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from app.api.dependencies import get_current_admin, get_current_user
from app.db.session import get_db
from app.models.domain import (
    Attempt,
    AttemptAnswer,
    AttemptStatusEnum,
    Question,
    Report,
    RoleEnum,
    Test,
    TestAssignment,
    User,
    WorkflowStatusEnum,
)
from app.models.journey import (
    JourneySyllabusTopic,
    WeeklyStudyPlan,
    WeeklyStudyPlanTopic,
)
from app.schemas.common import StandardResponse
from app.services.auto_close import auto_close_expired_attempts

router = APIRouter()
admin_router = APIRouter(dependencies=[Depends(get_current_admin)])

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

ESTIMATED_PRELIMS_2027_DATE = date(2027, 5, 23)


def _iso_utc(dt: Optional[datetime]) -> Optional[str]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    return dt.isoformat()


def _dominant_gap_label(concept: int, fact: int, technique: int) -> Optional[str]:
    total = concept + fact + technique
    if total == 0:
        return None
    if concept > fact + 1 or (concept >= 2 and fact == 0):
        return "Concept Gap"
    if fact > concept + 1 or (fact >= 2 and concept == 0):
        return "Fact Recall"
    if technique > max(concept, fact) and technique >= 2:
        return "Reading / Elimination"
    return "Mixed"


def _status_for_topic(attempted: int, accuracy_pct: Optional[int], in_plan: bool) -> str:
    if attempted > 0 and accuracy_pct is not None:
        if accuracy_pct >= 70:
            return "STRONG"
        if accuracy_pct >= 40:
            return "NEEDS_REVISION"
        return "WEAK_GAP"
    if in_plan:
        return "PLANNED"
    return "REMAINING"


def _compute_pace(week_start: Optional[date], total_planned: int, completed_or_studied: int) -> Dict[str, Any]:
    if total_planned <= 0 or not week_start:
        return {
            "status": "NO_PLAN",
            "label": "No topics set yet",
            "studyDayOfFive": 0,
            "expectedByToday": 0.0,
            "completedCount": completed_or_studied,
            "delta": 0.0,
        }
    today = date.today()
    elapsed_days = (today - week_start).days + 1
    if elapsed_days < 1:
        return {
            "status": "UPCOMING",
            "label": "Upcoming week",
            "studyDayOfFive": 0,
            "expectedByToday": 0.0,
            "completedCount": completed_or_studied,
            "delta": 0.0,
        }
    study_day = min(5, max(1, elapsed_days))
    expected = round((total_planned / 5.0) * study_day, 1)
    delta = round(completed_or_studied - expected, 1)
    if completed_or_studied >= total_planned or delta >= 0.75:
        status, label = "AHEAD", "Ahead of Schedule"
    elif delta >= -0.75:
        status, label = "ON_TRACK", "On Track"
    else:
        status, label = "BEHIND", "Behind Schedule"
    return {
        "status": status,
        "label": label,
        "studyDayOfFive": study_day,
        "expectedByToday": expected,
        "completedCount": completed_or_studied,
        "delta": delta,
    }


def _visible_scopes_for_user(user: User) -> set[str]:
    scopes = {"ALL", f"user:{user.id}"}
    opt = (getattr(user, "optional_subject", None) or "").strip().lower()
    if opt:
        scopes.add(f"optional:{opt}")
    if getattr(user, "role", None) == RoleEnum.ADMIN:
        scopes.add("optional:anthropology")
    return scopes


def _compute_student_journey(db: Session, user: User) -> Dict[str, Any]:
    auto_close_expired_attempts(db, user_id=user.id)
    email_key = (user.email or "").strip().lower()
    allowed_scopes = _visible_scopes_for_user(user)

    syllabus_rows = (
        db.query(JourneySyllabusTopic)
        .filter(
            JourneySyllabusTopic.is_active.is_(True),
            JourneySyllabusTopic.owner_scope.in_(list(allowed_scopes)),
        )
        .order_by(JourneySyllabusTopic.subject_order.asc(), JourneySyllabusTopic.sort_order.asc(), JourneySyllabusTopic.id.asc())
        .all()
    )
    syllabus_by_id: Dict[int, JourneySyllabusTopic] = {s.id: s for s in syllabus_rows}

    legacy_map: Dict[str, int] = {}
    for row in syllabus_rows:
        for nm in (row.legacy_topic_names or []):
            if nm:
                legacy_map[str(nm).strip().lower()] = row.id
        legacy_map[row.title_en.strip().lower()] = row.id
        legacy_map[row.title_hi.strip().lower()] = row.id

    plans = (
        db.query(WeeklyStudyPlan)
        .options(joinedload(WeeklyStudyPlan.topics))
        .filter(
            (WeeklyStudyPlan.user_id == user.id)
            | (func.lower(WeeklyStudyPlan.student_email) == email_key)
        )
        .order_by(WeeklyStudyPlan.week_number.desc())
        .all()
    )
    dirty_link = False
    for p in plans:
        if p.user_id is None:
            p.user_id = user.id
            dirty_link = True
    if dirty_link:
        db.commit()

    planned_topic_ids: set[int] = set()
    studied_topic_ids: set[int] = set()
    weeks_by_topic: Dict[int, List[int]] = defaultdict(list)
    linked_test_ids: set[int] = set()
    for p in plans:
        if p.linked_test_id:
            linked_test_ids.add(p.linked_test_id)
        for pt in p.topics:
            planned_topic_ids.add(pt.syllabus_topic_id)
            weeks_by_topic[pt.syllabus_topic_id].append(p.week_number)
            if pt.student_marked_studied:
                studied_topic_ids.add(pt.syllabus_topic_id)

    submitted_attempts = (
        db.query(Attempt)
        .filter(
            Attempt.user_id == user.id,
            Attempt.status == AttemptStatusEnum.SUBMITTED,
            Attempt.is_deleted.is_(False),
        )
        .order_by(Attempt.start_time.asc(), Attempt.id.asc())
        .all()
    )
    attempt_ids = [a.id for a in submitted_attempts]
    test_ids_needed = sorted(linked_test_ids | {a.test_id for a in submitted_attempts})

    tests_by_id: Dict[int, Test] = {}
    q_count_by_test: Dict[int, int] = {}
    if test_ids_needed:
        for t in db.query(Test).filter(Test.id.in_(test_ids_needed)).all():
            tests_by_id[t.id] = t
        for tid, cnt in (
            db.query(Question.test_id, func.count(Question.id))
            .filter(
                Question.test_id.in_(test_ids_needed),
                Question.is_deleted.is_(False),
                Question.status == WorkflowStatusEnum.PUBLISHED,
            )
            .group_by(Question.test_id)
            .all()
        ):
            q_count_by_test[tid] = int(cnt)

    reports_by_attempt: Dict[int, Report] = {}
    answers_by_attempt: Dict[int, List[AttemptAnswer]] = defaultdict(list)
    q_map: Dict[int, Question] = {}

    if attempt_ids:
        for r in (
            db.query(Report)
            .filter(Report.attempt_id.in_(attempt_ids), Report.is_deleted.is_(False))
            .all()
        ):
            reports_by_attempt[r.attempt_id] = r
        all_answers = db.query(AttemptAnswer).filter(AttemptAnswer.attempt_id.in_(attempt_ids)).all()
        q_ids = sorted({a.question_id for a in all_answers if a.question_id is not None})
        if q_ids:
            for q in db.query(Question).options(joinedload(Question.topic)).filter(Question.id.in_(q_ids)).all():
                q_map[q.id] = q
        for ans in all_answers:
            answers_by_attempt[ans.attempt_id].append(ans)

    topic_stats: Dict[int, Dict[str, Any]] = defaultdict(
        lambda: {
            "total": 0, "attempted": 0, "correct": 0, "incorrect": 0,
            "conceptErrors": 0, "factErrors": 0, "techniqueErrors": 0, "lastTestedAt": None,
        }
    )
    overall_attempted = 0
    overall_correct = 0

    for att in submitted_attempts:
        att_ts = _iso_utc(att.end_time or att.start_time)
        for ans in answers_by_attempt.get(att.id, []):
            q = q_map.get(ans.question_id)
            if not q or not q.topic:
                continue
            sid = legacy_map.get((q.topic.name or "").strip().lower())
            if sid is None:
                continue
            st = topic_stats[sid]
            st["total"] += 1
            st["lastTestedAt"] = att_ts
            if ans.is_skipped or not ans.selected_option:
                continue
            st["attempted"] += 1
            overall_attempted += 1
            if ans.is_correct:
                st["correct"] += 1
                overall_correct += 1
            else:
                st["incorrect"] += 1
                diag = q.diagnostic_json if isinstance(q.diagnostic_json, dict) else {}
                opt_diag = (diag.get("options") or {}).get(ans.selected_option.strip().lower()) or {}
                for tag in opt_diag.get("error_tags") or []:
                    up = str(tag).upper()
                    if up in CONCEPT_TAGS:
                        st["conceptErrors"] += 1
                    elif up in FACT_TAGS:
                        st["factErrors"] += 1
                    elif up in TECHNIQUE_TAGS:
                        st["techniqueErrors"] += 1

    subject_groups: Dict[str, Dict[str, Any]] = {}
    mastered_total = 0
    needs_rev_total = 0
    weak_gap_total = 0
    planned_only_total = 0
    remaining_total = 0
    weak_areas: List[Dict[str, Any]] = []
    active_subject_slugs = {
        syllabus_by_id[tid].subject_slug for tid in planned_topic_ids if tid in syllabus_by_id
    }
    suggested_remaining: List[Dict[str, Any]] = []

    for row in syllabus_rows:
        grp = subject_groups.setdefault(
            row.subject_slug,
            {
                "subjectSlug": row.subject_slug,
                "titleEn": row.subject_title_en,
                "titleHi": row.subject_title_hi,
                "paperTag": getattr(row, "paper_tag", "Prelims + Mains") or "Prelims + Mains",
                "officialNote": getattr(row, "official_note", None),
                "totalTopics": 0, "masteredCount": 0, "needsRevisionCount": 0, "weakGapCount": 0,
                "plannedOnlyCount": 0, "remainingCount": 0, "selfStudiedCount": 0,
                "attemptedQuestions": 0, "correctQuestions": 0,
                "conceptErrors": 0, "factErrors": 0, "techniqueErrors": 0,
                "topics": [], "_units": {},
            },
        )
        st = topic_stats.get(row.id)
        attempted = st["attempted"] if st else 0
        correct = st["correct"] if st else 0
        incorrect = st["incorrect"] if st else 0
        acc_pct = round((correct / attempted) * 100) if attempted > 0 else None
        in_plan = row.id in planned_topic_ids
        is_studied = row.id in studied_topic_ids
        status = _status_for_topic(attempted, acc_pct, in_plan)
        dominant_gap = _dominant_gap_label(
            st["conceptErrors"] if st else 0,
            st["factErrors"] if st else 0,
            st["techniqueErrors"] if st else 0,
        )
        u_en = getattr(row, "unit_title_en", "") or "Core Topics"
        u_hi = getattr(row, "unit_title_hi", "") or "प्रमुख विषय"

        grp["totalTopics"] += 1
        grp["attemptedQuestions"] += attempted
        grp["correctQuestions"] += correct
        if st:
            grp["conceptErrors"] += st["conceptErrors"]
            grp["factErrors"] += st["factErrors"]
            grp["techniqueErrors"] += st["techniqueErrors"]
        if is_studied:
            grp["selfStudiedCount"] += 1

        if status == "STRONG":
            grp["masteredCount"] += 1; mastered_total += 1
        elif status == "NEEDS_REVISION":
            grp["needsRevisionCount"] += 1; needs_rev_total += 1
        elif status == "WEAK_GAP":
            grp["weakGapCount"] += 1; weak_gap_total += 1
        elif status == "PLANNED":
            grp["plannedOnlyCount"] += 1; planned_only_total += 1
        else:
            grp["remainingCount"] += 1; remaining_total += 1

        topic_item = {
            "syllabusTopicId": row.id,
            "topicSlug": row.topic_slug,
            "unitTitleEn": u_en,
            "unitTitleHi": u_hi,
            "titleEn": row.title_en,
            "titleHi": row.title_hi,
            "status": status,
            "attemptedCount": attempted,
            "correctCount": correct,
            "incorrectCount": incorrect,
            "accuracyPct": acc_pct,
            "dominantGap": dominant_gap,
            "studentMarkedStudied": is_studied,
            "inWeeklyPlan": in_plan,
            "isCustom": bool(getattr(row, "is_custom", False)),
            "isDynamic": bool(getattr(row, "is_dynamic", False)),
            "weekNumbers": sorted(set(weeks_by_topic.get(row.id, []))),
            "lastTestedAt": st["lastTestedAt"] if st else None,
        }
        grp["topics"].append(topic_item)
        ub = grp["_units"].setdefault(
            u_en, {"unitTitleEn": u_en, "unitTitleHi": u_hi, "topics": [], "coveredCount": 0, "plannedCount": 0}
        )
        ub["topics"].append(topic_item)
        if status in ("STRONG", "NEEDS_REVISION", "WEAK_GAP"):
            ub["coveredCount"] += 1
        if in_plan:
            ub["plannedCount"] += 1

        if status in ("WEAK_GAP", "NEEDS_REVISION"):
            weak_areas.append(
                {
                    "syllabusTopicId": row.id,
                    "subjectSlug": row.subject_slug,
                    "subjectTitleEn": row.subject_title_en,
                    "subjectTitleHi": row.subject_title_hi,
                    "titleEn": row.title_en,
                    "titleHi": row.title_hi,
                    "status": status,
                    "accuracyPct": acc_pct,
                    "attemptedCount": attempted,
                    "correctCount": correct,
                    "incorrectCount": incorrect,
                    "dominantGap": dominant_gap,
                    "isCarryForward": (acc_pct is not None and acc_pct < 50),
                }
            )
        elif status == "REMAINING" and row.subject_slug in active_subject_slugs and len(suggested_remaining) < 12:
            suggested_remaining.append(
                {
                    "syllabusTopicId": row.id,
                    "subjectSlug": row.subject_slug,
                    "subjectTitleEn": row.subject_title_en,
                    "subjectTitleHi": row.subject_title_hi,
                    "unitTitleEn": u_en,
                    "unitTitleHi": u_hi,
                    "titleEn": row.title_en,
                    "titleHi": row.title_hi,
                    "reason": "NEXT_REMAINING",
                }
            )

    subjects_out: List[Dict[str, Any]] = []
    for grp in subject_groups.values():
        total_t = grp["totalTopics"]
        covered_t = grp["masteredCount"] + grp["needsRevisionCount"] + grp["weakGapCount"]
        grp["coveredCount"] = covered_t
        grp["coveragePct"] = round((covered_t / total_t) * 100) if total_t else 0
        grp["masteryPct"] = round((grp["masteredCount"] / total_t) * 100) if total_t else 0
        grp["plannedPct"] = round((grp["plannedOnlyCount"] / total_t) * 100) if total_t else 0
        grp["accuracyPct"] = (
            round((grp["correctQuestions"] / grp["attemptedQuestions"]) * 100)
            if grp["attemptedQuestions"] > 0 else None
        )
        grp["dominantGap"] = _dominant_gap_label(
            grp["conceptErrors"], grp["factErrors"], grp["techniqueErrors"]
        )
        grp["units"] = list(grp.pop("_units").values())
        subjects_out.append(grp)

    weak_areas.sort(key=lambda x: (x["accuracyPct"] if x["accuracyPct"] is not None else 999, -x["incorrectCount"]))

    total_syllabus = len(syllabus_rows)
    covered_total = mastered_total + needs_rev_total + weak_gap_total
    weeks_elapsed = max(1, len(plans))
    weekly_pace = round((covered_total or len(planned_topic_ids)) / weeks_elapsed, 1)
    est_weeks_to_finish = round(max(0, total_syllabus - covered_total) / weekly_pace) if weekly_pace > 0 else None
    weeks_to_prelims = max(0, (ESTIMATED_PRELIMS_2027_DATE - date.today()).days // 7)

    attempts_by_test: Dict[int, List[Attempt]] = defaultdict(list)
    for att in submitted_attempts:
        attempts_by_test[att.test_id].append(att)

    weeks_out: List[Dict[str, Any]] = []
    for p in plans:
        linked_test = tests_by_id.get(p.linked_test_id) if p.linked_test_id else None
        planned_items: List[Dict[str, Any]] = []
        w_strong = w_rev = w_weak = w_not_tested = w_studied = 0

        for pt in sorted(p.topics, key=lambda x: x.id):
            st_row = syllabus_by_id.get(pt.syllabus_topic_id)
            if not st_row:
                continue
            stat = topic_stats.get(st_row.id)
            attempted = stat["attempted"] if stat else 0
            correct = stat["correct"] if stat else 0
            acc_pct = round((correct / attempted) * 100) if attempted > 0 else None
            status = _status_for_topic(attempted, acc_pct, True)
            if status == "STRONG": w_strong += 1
            elif status == "NEEDS_REVISION": w_rev += 1
            elif status == "WEAK_GAP": w_weak += 1
            else: w_not_tested += 1
            if pt.student_marked_studied: w_studied += 1

            planned_items.append(
                {
                    "planTopicId": pt.id,
                    "syllabusTopicId": st_row.id,
                    "subjectSlug": st_row.subject_slug,
                    "subjectTitleEn": st_row.subject_title_en,
                    "subjectTitleHi": st_row.subject_title_hi,
                    "titleEn": st_row.title_en,
                    "titleHi": st_row.title_hi,
                    "isCarryForward": bool(pt.is_carry_forward),
                    "studentMarkedStudied": bool(pt.student_marked_studied),
                    "studentMarkedAt": _iso_utc(pt.student_marked_at),
                    "status": status,
                    "attemptedCount": attempted,
                    "correctCount": correct,
                    "accuracyPct": acc_pct,
                    "dominantGap": _dominant_gap_label(
                        stat["conceptErrors"] if stat else 0,
                        stat["factErrors"] if stat else 0,
                        stat["techniqueErrors"] if stat else 0,
                    ),
                }
            )

        linked_attempts = attempts_by_test.get(p.linked_test_id, []) if p.linked_test_id else []
        mcq_outcome: Dict[str, Any] = {
            "submitted": bool(linked_attempts), "attemptCount": len(linked_attempts),
            "latestAttemptId": None, "latestScore": None, "maxScore": None,
            "latestAccuracy": None, "latestSubmittedAt": None,
        }
        if linked_attempts and linked_test:
            latest = linked_attempts[-1]
            rep = reports_by_attempt.get(latest.id)
            total_q = q_count_by_test.get(linked_test.id, 0)
            mcq_outcome = {
                "submitted": True,
                "attemptCount": len(linked_attempts),
                "latestAttemptId": latest.id,
                "latestScore": round(float(rep.total_score), 2) if rep and rep.total_score is not None else None,
                "maxScore": round(total_q * float(linked_test.correct_marks), 2),
                "latestAccuracy": round(float(rep.accuracy), 1) if rep and rep.accuracy is not None else None,
                "latestSubmittedAt": _iso_utc(latest.end_time or latest.start_time),
            }

        pace_progress = max(w_studied, w_strong + w_rev + w_weak)
        pace = _compute_pace(p.week_start_date, len(planned_items), pace_progress)

        weeks_out.append(
            {
                "planId": p.id,
                "weekNumber": p.week_number,
                "weekStartDate": p.week_start_date.isoformat() if p.week_start_date else None,
                "weekEndDate": p.week_end_date.isoformat() if p.week_end_date else None,
                "mentorNote": p.mentor_note,
                "linkedTestId": p.linked_test_id,
                "linkedTestTitle": linked_test.title if linked_test else None,
                "linkedTestMedium": getattr(linked_test, "medium", "EN") if linked_test else None,
                "plannedTopics": planned_items,
                "pace": pace,
                "weekSummary": {
                    "totalPlanned": len(planned_items),
                    "strongCount": w_strong,
                    "needsRevisionCount": w_rev,
                    "weakGapCount": w_weak,
                    "notTestedCount": w_not_tested,
                    "selfStudiedCount": w_studied,
                    "achievedTestedCount": w_strong + w_rev + w_weak,
                },
                "mcqOutcome": mcq_outcome,
                "mainsOutcome": {"status": "PHASE_2", "label": "Mains evaluation opens in Phase 2"},
            }
        )

    preferred_medium = getattr(user, "preferred_medium", None) or (
        weeks_out[0]["linkedTestMedium"] if weeks_out and weeks_out[0]["linkedTestMedium"] else "EN"
    )

    return {
        "student": {
            "userId": user.id,
            "fullName": user.full_name or (user.email or "").split("@")[0],
            "email": user.email,
            "preferredMedium": preferred_medium,
            "optionalSubject": getattr(user, "optional_subject", None),
        },
        "overall": {
            "totalTopics": total_syllabus,
            "masteredCount": mastered_total,
            "needsRevisionCount": needs_rev_total,
            "weakGapCount": weak_gap_total,
            "coveredCount": covered_total,
            "plannedOnlyCount": planned_only_total,
            "remainingCount": remaining_total,
            "selfStudiedCount": len(studied_topic_ids),
            "coveragePct": round((covered_total / total_syllabus) * 100) if total_syllabus else 0,
            "masteryPct": round((mastered_total / total_syllabus) * 100) if total_syllabus else 0,
            "plannedPct": round((planned_only_total / total_syllabus) * 100) if total_syllabus else 0,
            "overallAccuracy": round((overall_correct / overall_attempted) * 100) if overall_attempted > 0 else None,
            "attemptedQuestions": overall_attempted,
            "correctQuestions": overall_correct,
            "submittedAttemptsCount": len(submitted_attempts),
            "prelimsTargetDate": ESTIMATED_PRELIMS_2027_DATE.isoformat(),
            "weeksToPrelims": weeks_to_prelims,
            "currentWeeklyPace": weekly_pace,
            "estimatedWeeksToFinish": est_weeks_to_finish,
        },
        "subjects": subjects_out,
        "weakAreas": weak_areas,
        "suggestedNextTopics": suggested_remaining,
        "weeks": weeks_out,
    }


@router.get("/me")
def get_my_journey(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Any:
    data = _compute_student_journey(db, current_user)
    return StandardResponse(success=True, message="Journey retrieved", data=data)


class StudentCustomTopicRequest(BaseModel):
    subjectSlug: str = Field(..., min_length=2, max_length=80)
    unitTitle: Optional[str] = Field(None, max_length=160)
    title: str = Field(..., min_length=2, max_length=220)


@router.post("/custom-topics")
def add_student_custom_topic(
    payload: StudentCustomTopicRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Any:
    """Add-ONLY endpoint: students may add personal topics to a subject, NEVER remove existing ones."""
    ref = (
        db.query(JourneySyllabusTopic)
        .filter(
            JourneySyllabusTopic.subject_slug == payload.subjectSlug.strip().lower(),
            JourneySyllabusTopic.is_active.is_(True),
        )
        .first()
    )
    if not ref:
        raise HTTPException(status_code=404, detail="Subject not found in syllabus")

    clean_title = payload.title.strip()
    slug_base = re.sub(r"[^a-z0-9]+", "-", clean_title.lower()).strip("-")[:48] or "topic"
    unique_slug = f"u{current_user.id}-{slug_base}-{int(time.time())}"
    unit_name = (payload.unitTitle or "").strip() or "Custom Added Topics"

    topic = JourneySyllabusTopic(
        subject_slug=ref.subject_slug,
        subject_title_en=ref.subject_title_en,
        subject_title_hi=ref.subject_title_hi,
        unit_title_en=unit_name,
        unit_title_hi=unit_name,
        paper_tag=ref.paper_tag,
        official_note=ref.official_note,
        topic_slug=unique_slug,
        title_en=clean_title,
        title_hi=clean_title,
        legacy_topic_names=[],
        subject_order=ref.subject_order,
        sort_order=900,
        is_active=True,
        is_custom=True,
        created_by_user_id=current_user.id,
        owner_scope=f"user:{current_user.id}",
        is_dynamic=False,
    )
    db.add(topic)
    db.commit()
    db.refresh(topic)
    return StandardResponse(
        success=True,
        message="Custom topic added to your syllabus",
        data={
            "syllabusTopicId": topic.id,
            "subjectSlug": topic.subject_slug,
            "titleEn": topic.title_en,
            "unitTitleEn": topic.unit_title_en,
            "isCustom": True,
        },
    )


class StudentWeeklyPlanRequest(BaseModel):
    weekNumber: int = Field(..., ge=1, le=200)
    weekStartDate: Optional[date] = None
    syllabusTopicIds: List[int] = Field(default_factory=list)


@router.post("/my-plan")
def save_my_weekly_plan(
    payload: StudentWeeklyPlanRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Any:
    ek = (current_user.email or "").strip().lower()
    if not ek:
        raise HTTPException(status_code=400, detail="Account email required")
    today = date.today()
    monday = payload.weekStartDate or (today - timedelta(days=today.weekday()))
    sunday = monday + timedelta(days=6)
    allowed_scopes = list(_visible_scopes_for_user(current_user))

    valid_topic_ids = (
        {
            tid
            for (tid,) in db.query(JourneySyllabusTopic.id)
            .filter(
                JourneySyllabusTopic.id.in_(payload.syllabusTopicIds),
                JourneySyllabusTopic.is_active.is_(True),
                JourneySyllabusTopic.owner_scope.in_(allowed_scopes),
            )
            .all()
        }
        if payload.syllabusTopicIds else set()
    )

    plan = (
        db.query(WeeklyStudyPlan)
        .filter(
            (WeeklyStudyPlan.user_id == current_user.id)
            | (func.lower(WeeklyStudyPlan.student_email) == ek),
            WeeklyStudyPlan.week_number == payload.weekNumber,
        )
        .first()
    )
    if not plan:
        plan = WeeklyStudyPlan(
            user_id=current_user.id,
            student_email=ek,
            week_number=payload.weekNumber,
            week_start_date=monday,
            week_end_date=sunday,
            created_by_user_id=current_user.id,
        )
        db.add(plan)
        db.flush()
    else:
        if plan.user_id is None:
            plan.user_id = current_user.id
        plan.updated_at = datetime.now(timezone.utc)

    existing_ids = {pt.syllabus_topic_id for pt in plan.topics}
    added = 0
    for sid in sorted(valid_topic_ids - existing_ids):
        db.add(WeeklyStudyPlanTopic(plan_id=plan.id, syllabus_topic_id=sid))
        added += 1

    db.commit()
    return StandardResponse(
        success=True,
        message=f"Added {added} topic(s) to Week {payload.weekNumber} (existing topics preserved).",
        data={"planId": plan.id, "addedCount": added, "totalCount": len(existing_ids) + added},
    )


@router.post("/plan-topics/{plan_topic_id}/toggle-studied")
def toggle_plan_topic_studied(
    plan_topic_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Any:
    pt = (
        db.query(WeeklyStudyPlanTopic)
        .options(joinedload(WeeklyStudyPlanTopic.plan))
        .filter(WeeklyStudyPlanTopic.id == plan_topic_id)
        .first()
    )
    if not pt or not pt.plan:
        raise HTTPException(status_code=404, detail="Planned topic not found")
    email_key = (current_user.email or "").strip().lower()
    if pt.plan.user_id != current_user.id and (pt.plan.student_email or "").strip().lower() != email_key:
        raise HTTPException(status_code=403, detail="Not authorized for this plan topic")
    pt.student_marked_studied = not bool(pt.student_marked_studied)
    pt.student_marked_at = datetime.now(timezone.utc) if pt.student_marked_studied else None
    db.commit()
    db.refresh(pt)
    return StandardResponse(
        success=True,
        message="Topic status updated",
        data={
            "planTopicId": pt.id,
            "studentMarkedStudied": bool(pt.student_marked_studied),
            "studentMarkedAt": _iso_utc(pt.student_marked_at),
        },
    )


class UpsertWeeklyPlanRequest(BaseModel):
    studentEmails: List[str] = Field(..., min_length=1)
    weekNumber: int = Field(..., ge=1, le=200)
    weekStartDate: date
    weekEndDate: Optional[date] = None
    linkedTestId: Optional[int] = None
    mentorNote: Optional[str] = None
    syllabusTopicIds: List[int] = Field(default_factory=list)
    carryForwardTopicIds: List[int] = Field(default_factory=list)


@admin_router.get("/meta")
def get_admin_journey_meta(db: Session = Depends(get_db), current_admin: User = Depends(get_current_admin)) -> Any:
    rows = (
        db.query(JourneySyllabusTopic)
        .filter(JourneySyllabusTopic.is_active.is_(True))
        .order_by(JourneySyllabusTopic.subject_order.asc(), JourneySyllabusTopic.sort_order.asc())
        .all()
    )
    subjects_map: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        grp = subjects_map.setdefault(
            r.subject_slug,
            {
                "subjectSlug": r.subject_slug,
                "titleEn": r.subject_title_en,
                "titleHi": r.subject_title_hi,
                "paperTag": getattr(r, "paper_tag", "Prelims + Mains") or "Prelims + Mains",
                "officialNote": getattr(r, "official_note", None),
                "ownerScope": getattr(r, "owner_scope", "ALL"),
                "topics": [],
            },
        )
        grp["topics"].append(
            {
                "id": r.id,
                "topicSlug": r.topic_slug,
                "unitTitleEn": getattr(r, "unit_title_en", "") or "Core Topics",
                "unitTitleHi": getattr(r, "unit_title_hi", "") or "प्रमुख विषय",
                "titleEn": r.title_en,
                "titleHi": r.title_hi,
                "isCustom": bool(getattr(r, "is_custom", False)),
                "isDynamic": bool(getattr(r, "is_dynamic", False)),
            }
        )

    students_map: Dict[str, Dict[str, Any]] = {}
    admin_emails = {
        (e or "").strip().lower()
        for (e,) in db.query(User.email).filter(User.role != RoleEnum.STUDENT).all()
        if e
    }
    for u in db.query(User).filter(User.role == RoleEnum.STUDENT).all():
        ek = (u.email or "").strip().lower()
        if ek:
            students_map[ek] = {
                "userId": u.id, "email": u.email, "fullName": u.full_name or ek.split("@")[0].title(),
                "mediums": [getattr(u, "preferred_medium", "EN") or "EN"],
                "optionalSubject": getattr(u, "optional_subject", None),
            }
    for asn in db.query(TestAssignment).filter(TestAssignment.is_active.is_(True)).all():
        ek = (asn.student_email or "").strip().lower()
        if not ek or ek in admin_emails:
            continue
        entry = students_map.setdefault(
            ek, {"userId": asn.user_id, "email": ek, "fullName": ek.split("@")[0].replace(".", " ").title(), "mediums": []}
        )
        if asn.medium and asn.medium not in entry["mediums"]:
            entry["mediums"].append(asn.medium)

    tests = [
        {"id": t.id, "title": t.title, "medium": getattr(t, "medium", "EN"), "testType": getattr(t, "test_type", "SATURDAY")}
        for t in db.query(Test).filter(Test.is_active.is_(True)).order_by(Test.id.asc()).all()
    ]
    return StandardResponse(
        success=True,
        message="Journey metadata retrieved",
        data={"subjects": list(subjects_map.values()), "students": sorted(students_map.values(), key=lambda x: x["fullName"].lower()), "tests": tests},
    )


@admin_router.get("/plans")
def list_admin_weekly_plans(db: Session = Depends(get_db), current_admin: User = Depends(get_current_admin)) -> Any:
    plans = (
        db.query(WeeklyStudyPlan)
        .options(joinedload(WeeklyStudyPlan.topics).joinedload(WeeklyStudyPlanTopic.syllabus_topic))
        .order_by(WeeklyStudyPlan.week_number.desc(), WeeklyStudyPlan.student_email.asc())
        .all()
    )
    users_by_email = {(u.email or "").strip().lower(): u for u in db.query(User).all() if u.email}
    tests_by_id = {t.id: t for t in db.query(Test).all()}
    out = []
    for p in plans:
        ek = (p.student_email or "").strip().lower()
        u = users_by_email.get(ek)
        t = tests_by_id.get(p.linked_test_id) if p.linked_test_id else None
        out.append(
            {
                "id": p.id,
                "studentEmail": p.student_email,
                "studentName": (u.full_name if u and u.full_name else None) or ek.split("@")[0].replace(".", " ").title(),
                "weekNumber": p.week_number,
                "weekStartDate": p.week_start_date.isoformat() if p.week_start_date else None,
                "weekEndDate": p.week_end_date.isoformat() if p.week_end_date else None,
                "linkedTestId": p.linked_test_id,
                "linkedTestTitle": t.title if t else None,
                "linkedTestMedium": getattr(t, "medium", "EN") if t else None,
                "mentorNote": p.mentor_note,
                "topics": [
                    {
                        "syllabusTopicId": pt.syllabus_topic_id,
                        "subjectTitleEn": pt.syllabus_topic.subject_title_en if pt.syllabus_topic else "",
                        "titleEn": pt.syllabus_topic.title_en if pt.syllabus_topic else "",
                        "titleHi": pt.syllabus_topic.title_hi if pt.syllabus_topic else "",
                        "isCarryForward": bool(pt.is_carry_forward),
                        "studentMarkedStudied": bool(pt.student_marked_studied),
                    }
                    for pt in sorted(p.topics, key=lambda x: x.id)
                ],
            }
        )
    return StandardResponse(success=True, message="Weekly plans retrieved", data=out)


@admin_router.post("/plans")
def upsert_admin_weekly_plans(payload: UpsertWeeklyPlanRequest, db: Session = Depends(get_db), current_admin: User = Depends(get_current_admin)) -> Any:
    week_end = payload.weekEndDate or (payload.weekStartDate + timedelta(days=6))
    valid_topic_ids = (
        {
            tid
            for (tid,) in db.query(JourneySyllabusTopic.id)
            .filter(JourneySyllabusTopic.id.in_(payload.syllabusTopicIds + payload.carryForwardTopicIds))
            .all()
        }
        if (payload.syllabusTopicIds or payload.carryForwardTopicIds) else set()
    )
    carry_set = set(payload.carryForwardTopicIds) & valid_topic_ids
    selected_ids = sorted((set(payload.syllabusTopicIds) & valid_topic_ids) | carry_set)
    saved_plan_ids: List[int] = []
    for raw_email in payload.studentEmails:
        ek = raw_email.strip().lower()
        if not ek:
            continue
        u = db.query(User).filter(func.lower(User.email) == ek).first()
        plan = (
            db.query(WeeklyStudyPlan)
            .filter(func.lower(WeeklyStudyPlan.student_email) == ek, WeeklyStudyPlan.week_number == payload.weekNumber)
            .first()
        )
        if not plan:
            plan = WeeklyStudyPlan(
                user_id=u.id if u else None, student_email=ek, week_number=payload.weekNumber,
                week_start_date=payload.weekStartDate, week_end_date=week_end,
                linked_test_id=payload.linkedTestId, mentor_note=payload.mentorNote, created_by_user_id=current_admin.id,
            )
            db.add(plan)
            db.flush()
        else:
            if u and not plan.user_id:
                plan.user_id = u.id
            plan.week_start_date = payload.weekStartDate
            plan.week_end_date = week_end
            plan.linked_test_id = payload.linkedTestId
            plan.mentor_note = payload.mentorNote
            plan.updated_at = datetime.now(timezone.utc)
        existing_map = {pt.syllabus_topic_id: pt for pt in plan.topics}
        desired_set = set(selected_ids)
        for sid, pt in list(existing_map.items()):
            if sid not in desired_set:
                db.delete(pt)
            else:
                pt.is_carry_forward = sid in carry_set
        for sid in selected_ids:
            if sid not in existing_map:
                db.add(WeeklyStudyPlanTopic(plan_id=plan.id, syllabus_topic_id=sid, is_carry_forward=sid in carry_set))
        saved_plan_ids.append(plan.id)
    db.commit()
    return StandardResponse(
        success=True,
        message=f"Saved Week {payload.weekNumber} plan for {len(saved_plan_ids)} student(s)",
        data={"planIds": saved_plan_ids, "topicCount": len(selected_ids)},
    )


@admin_router.delete("/plans/{plan_id}")
def delete_admin_weekly_plan(plan_id: int, db: Session = Depends(get_db), current_admin: User = Depends(get_current_admin)) -> Any:
    plan = db.query(WeeklyStudyPlan).filter(WeeklyStudyPlan.id == plan_id).first()
    if not plan:
        raise HTTPException(status_code=404, detail="Weekly plan not found")
    db.delete(plan)
    db.commit()
    return StandardResponse(success=True, message="Weekly plan deleted", data={"deletedId": plan_id})
