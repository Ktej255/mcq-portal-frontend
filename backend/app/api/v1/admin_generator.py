from __future__ import annotations

import hashlib
import random
import re
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from app.api.dependencies import get_current_admin
from app.db.session import get_db
from app.models.domain import (
    Attempt,
    AttemptAnswer,
    AttemptStatusEnum,
    Question,
    RoleEnum,
    Subject,
    Test,
    TestAssignment,
    Topic,
    User,
    WorkflowStatusEnum,
)
from app.models.journey import JourneySyllabusTopic, WeeklyStudyPlan
from app.schemas.common import StandardResponse

router = APIRouter(dependencies=[Depends(get_current_admin)])

IST = timezone(timedelta(hours=5, minutes=30))


def _norm_stem_key(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").strip().lower())[:160]


def _next_saturday_9am_ist_iso() -> str:
    now_ist = datetime.now(IST)
    days_ahead = (5 - now_ist.weekday()) % 7
    if days_ahead == 0 and now_ist.hour >= 9:
        days_ahead = 7
    sat = (now_ist + timedelta(days=days_ahead)).replace(hour=9, minute=0, second=0, microsecond=0)
    return sat.isoformat()


def _parse_open_at_utc(raw: Optional[str]) -> Optional[datetime]:
    if not raw or not raw.strip():
        return None
    s = raw.strip()
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(status_code=422, detail=f"Invalid scheduledOpenAt ISO timestamp: {s}")
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=IST)
    return dt.astimezone(timezone.utc).replace(tzinfo=None)


def _norm_difficulty(raw: Optional[str]) -> str:
    up = (raw or "MEDIUM").strip().upper()
    if up in ("EASY", "E"):
        return "EASY"
    if up in ("HARD", "TOUGH", "VERY_TOUGH", "VERY TOUGH", "H"):
        return "HARD"
    return "MEDIUM"


def _target_split(total: int) -> Dict[str, int]:
    """Exact 20% Easy / 40% Intermediate (MEDIUM) / 40% Tough (HARD)."""
    easy = round(total * 0.20)
    med = round(total * 0.40)
    hard = max(0, total - easy - med)
    return {"EASY": easy, "MEDIUM": med, "HARD": hard}


def _deduped_pool(
    db: Session,
    topic_ids: Optional[List[int]] = None,
    prefer_bilingual: bool = True,
) -> List[Question]:
    q = (
        db.query(Question)
        .options(joinedload(Question.topic).joinedload(Topic.subject), joinedload(Question.test))
        .filter(
            Question.is_deleted.is_(False),
            Question.status == WorkflowStatusEnum.PUBLISHED,
        )
    )
    if topic_ids:
        q = q.filter(Question.topic_id.in_(topic_ids))
    rows = q.order_by(Question.id.asc()).all()

    # Deduplicate by normalized English stem so sectional/saturday copies never collide
    chosen: Dict[str, Question] = {}
    for row in rows:
        key = _norm_stem_key(row.text_en)
        if not key:
            continue
        is_bil = bool(row.text_hi and row.text_hi.strip())
        existing = chosen.get(key)
        if not existing:
            chosen[key] = row
        elif prefer_bilingual and is_bil and not (existing.text_hi and existing.text_hi.strip()):
            chosen[key] = row
    return list(chosen.values())


def _topic_ids_from_journey(db: Session, user_ids: List[int], emails: List[str]) -> List[int]:
    if not user_ids and not emails:
        return []
    lower_emails = [e.strip().lower() for e in emails if e.strip()]
    plan_q = db.query(WeeklyStudyPlan).options(joinedload(WeeklyStudyPlan.topics))
    conds = []
    if user_ids:
        conds.append(WeeklyStudyPlan.user_id.in_(user_ids))
    if lower_emails:
        conds.append(func.lower(WeeklyStudyPlan.student_email).in_(lower_emails))
    if not conds:
        return []
    from sqlalchemy import or_
    plans = plan_q.filter(or_(*conds)).all()

    syllabus_ids = {pt.syllabus_topic_id for p in plans for pt in p.topics}
    if not syllabus_ids:
        return []

    j_rows = db.query(JourneySyllabusTopic).filter(JourneySyllabusTopic.id.in_(list(syllabus_ids))).all()
    legacy_names: set[str] = set()
    for jr in j_rows:
        for nm in (jr.legacy_topic_names or []):
            if nm:
                legacy_names.add(str(nm).strip().lower())
        if jr.title_en:
            legacy_names.add(jr.title_en.strip().lower())
    if not legacy_names:
        return []

    t_rows = db.query(Topic).all()
    matched = [t.id for t in t_rows if (t.name or "").strip().lower() in legacy_names]
    return sorted(set(matched))


def _select_questions(
    pool: List[Question],
    target_count: int,
    prioritize_unseen_keys: set[str],
    seed: Optional[int] = None,
) -> Tuple[List[Question], Dict[str, int], Dict[str, int], List[str]]:
    rng = random.Random(seed if seed is not None else 2027)
    desired = _target_split(target_count)
    warnings: List[str] = []

    buckets: Dict[str, List[Question]] = {"EASY": [], "MEDIUM": [], "HARD": []}
    for q in pool:
        buckets[_norm_difficulty(q.difficulty)].append(q)

    # Sort each bucket: unseen/missed first, then shuffled deterministically, preferring bilingual
    for diff in ("EASY", "MEDIUM", "HARD"):
        rng.shuffle(buckets[diff])
        buckets[diff].sort(
            key=lambda x: (
                0 if (x.text_hi and x.text_hi.strip()) else 1,
                0 if _norm_stem_key(x.text_en) not in prioritize_unseen_keys else 1,
            )
        )

    picked: List[Question] = []
    picked_ids: set[int] = set()
    actual = {"EASY": 0, "MEDIUM": 0, "HARD": 0}

    # Pass 1: take up to target per bucket
    for diff in ("EASY", "MEDIUM", "HARD"):
        take_n = min(desired[diff], len(buckets[diff]))
        for q in buckets[diff][:take_n]:
            picked.append(q)
            picked_ids.add(q.id)
            actual[diff] += 1
        if take_n < desired[diff]:
            warnings.append(
                f"{diff} bucket short: requested {desired[diff]}, available {len(buckets[diff])} (backfilling from adjacent bands)."
            )

    # Pass 2: backfill any remaining shortage from adjacent difficulty bands
    deficit = target_count - len(picked)
    if deficit > 0:
        fallback_order = ["MEDIUM", "HARD", "EASY"]
        remaining = []
        for d in fallback_order:
            for q in buckets[d]:
                if q.id not in picked_ids:
                    remaining.append((d, q))
        for d, q in remaining[:deficit]:
            picked.append(q)
            picked_ids.add(q.id)
            actual[d] += 1

    if len(picked) < target_count:
        warnings.append(
            f"Only {len(picked)} unique question(s) exist across selected topics (target was {target_count})."
        )

    # Order cleanly: Easy -> Medium -> Hard (standard UPSC booklet rhythm)
    diff_rank = {"EASY": 0, "MEDIUM": 1, "HARD": 2}
    picked.sort(key=lambda x: (diff_rank[_norm_difficulty(x.difficulty)], x.topic_id, x.id))
    return picked, desired, actual, warnings


@router.get("/pool")
def get_generator_pool(
    db: Session = Depends(get_db),
    current_admin: User = Depends(get_current_admin),
) -> Any:
    pool = _deduped_pool(db)
    topic_stats: Dict[int, Dict[str, Any]] = {}
    overall_diff = {"EASY": 0, "MEDIUM": 0, "HARD": 0}
    bilingual_count = 0

    for q in pool:
        d = _norm_difficulty(q.difficulty)
        overall_diff[d] += 1
        is_bil = bool(q.text_hi and q.text_hi.strip())
        if is_bil:
            bilingual_count += 1
        tname = q.topic.name if q.topic else "General"
        sname = q.topic.subject.name if q.topic and q.topic.subject else "General"
        ts = topic_stats.setdefault(
            q.topic_id,
            {
                "topicId": q.topic_id,
                "topicName": tname,
                "subjectId": q.topic.subject_id if q.topic else 0,
                "subjectName": sname,
                "total": 0,
                "bilingual": 0,
                "EASY": 0,
                "MEDIUM": 0,
                "HARD": 0,
            },
        )
        ts["total"] += 1
        if is_bil:
            ts["bilingual"] += 1
        ts[d] += 1

    students = sorted(
        db.query(User).filter(User.role == RoleEnum.STUDENT).all(),
        key=lambda u: (u.full_name or u.email or "").lower(),
    )
    student_rows = []
    for st in students:
        matched_tids = _topic_ids_from_journey(db, [st.id], [st.email])
        matched_q_count = sum(topic_stats[tid]["total"] for tid in matched_tids if tid in topic_stats)
        student_rows.append({
            "userId": st.id,
            "fullName": st.full_name or st.email.split("@")[0],
            "email": st.email,
            "preferredMedium": getattr(st, "preferred_medium", "EN") or "EN",
            "coveredTopicIds": matched_tids,
            "eligibleUniqueQuestions": matched_q_count,
        })

    return StandardResponse(
        success=True,
        message="Generator question bank pool retrieved",
        data={
            "defaultUnlockAtIst": _next_saturday_9am_ist_iso(),
            "overall": {
                "totalUniqueQuestions": len(pool),
                "bilingualQuestions": bilingual_count,
                "difficulty": overall_diff,
            },
            "topics": sorted(topic_stats.values(), key=lambda x: (x["subjectName"], x["topicName"])),
            "students": student_rows,
        },
    )


class GeneratorRequest(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    studentEmails: List[str] = Field(default_factory=list)
    targetCount: int = Field(75, ge=10, le=100)
    durationMinutes: int = Field(90, ge=10, le=180)
    topicIds: List[int] = Field(default_factory=list)
    useJourneyTopics: bool = True
    excludeCorrectHistory: bool = False
    scheduledOpenAt: Optional[str] = None
    seed: Optional[int] = None


def _resolve_generation_inputs(db: Session, payload: GeneratorRequest):
    lower_emails = [e.strip().lower() for e in payload.studentEmails if e.strip()]
    students = (
        db.query(User).filter(func.lower(User.email).in_(lower_emails)).all()
        if lower_emails else []
    )
    user_ids = [s.id for s in students]

    if payload.topicIds:
        topic_ids = sorted(set(payload.topicIds))
    elif payload.useJourneyTopics and (user_ids or lower_emails):
        topic_ids = _topic_ids_from_journey(db, user_ids, lower_emails)
    else:
        topic_ids = []

    pool = _deduped_pool(db, topic_ids=topic_ids if topic_ids else None)

    correct_keys: set[str] = set()
    if payload.excludeCorrectHistory and user_ids:
        ans_rows = (
            db.query(Question.text_en)
            .join(AttemptAnswer, AttemptAnswer.question_id == Question.id)
            .join(Attempt, Attempt.id == AttemptAnswer.attempt_id)
            .filter(
                Attempt.user_id.in_(user_ids),
                Attempt.status == AttemptStatusEnum.SUBMITTED,
                AttemptAnswer.is_correct.is_(True),
            )
            .all()
        )
        correct_keys = {_norm_stem_key(t[0]) for t in ans_rows if t[0]}

    picked, desired, actual, warnings = _select_questions(
        pool, payload.targetCount, correct_keys, seed=payload.seed
    )
    return students, topic_ids, len(pool), picked, desired, actual, warnings


@router.post("/preview")
def preview_saturday_paper(
    payload: GeneratorRequest,
    db: Session = Depends(get_db),
    current_admin: User = Depends(get_current_admin),
) -> Any:
    students, topic_ids, pool_size, picked, desired, actual, warnings = _resolve_generation_inputs(db, payload)
    by_topic: Dict[str, int] = defaultdict(int)
    by_subject: Dict[str, int] = defaultdict(int)
    for q in picked:
        by_topic[q.topic.name if q.topic else "General"] += 1
        by_subject[q.topic.subject.name if q.topic and q.topic.subject else "General"] += 1

    sample = [
        {
            "qn": i + 1,
            "difficulty": _norm_difficulty(q.difficulty),
            "topic": q.topic.name if q.topic else "General",
            "hasHindi": bool(q.text_hi and q.text_hi.strip()),
            "previewEn": (q.text_en or "")[:140],
        }
        for i, q in enumerate(picked[:8])
    ]

    return StandardResponse(
        success=True,
        message="Preview generated",
        data={
            "matchedTopicCount": len(topic_ids),
            "eligiblePoolSize": pool_size,
            "pickedCount": len(picked),
            "desiredSplit": desired,
            "actualSplit": actual,
            "warnings": warnings,
            "bySubject": dict(sorted(by_subject.items())),
            "byTopic": dict(sorted(by_topic.items())),
            "sampleQuestions": sample,
            "targetStudents": [s.email for s in students],
        },
    )


@router.post("/generate")
def generate_saturday_paper(
    payload: GeneratorRequest,
    db: Session = Depends(get_db),
    current_admin: User = Depends(get_current_admin),
) -> Any:
    if not payload.studentEmails:
        raise HTTPException(status_code=422, detail="Select at least one student to assign the generated test.")
    students, topic_ids, pool_size, picked, desired, actual, warnings = _resolve_generation_inputs(db, payload)
    if not picked:
        raise HTTPException(status_code=409, detail="No published questions matched the selected topics.")

    open_at_utc = _parse_open_at_utc(payload.scheduledOpenAt)
    subj_id = picked[0].topic.subject_id if picked[0].topic else 1
    bilingual_all = all(bool(q.text_hi and q.text_hi.strip()) for q in picked)
    medium_label = "BILINGUAL" if bilingual_all else "EN"

    title = (payload.title or "").strip() or (
        f"Auto Saturday Test ({len(picked)} MCQs · {actual['EASY']}E/{actual['MEDIUM']}M/{actual['HARD']}H)"
    )
    desc = (payload.description or "").strip() or (
        f"Dynamically assembled {len(picked)}-MCQ Saturday test · {payload.durationMinutes} min · "
        f"Easy {actual['EASY']} / Intermediate {actual['MEDIUM']} / Tough {actual['HARD']} · +2.0 / -0.66"
    )

    now_utc = datetime.now(timezone.utc)
    new_test = Test(
        title=title,
        description=desc,
        subject_id=subj_id,
        duration_minutes=payload.durationMinutes,
        correct_marks=2.0,
        negative_marking_value=0.66,
        medium=medium_label,
        test_type="SATURDAY",
        is_active=True,
        created_at=now_utc,
    )
    db.add(new_test)
    db.flush()

    for idx, src in enumerate(picked, start=1):
        ch = hashlib.sha256(f"gen|{new_test.id}|{idx}|{src.id}|{src.text_en}".encode("utf-8")).hexdigest()
        clone = Question(
            test_id=new_test.id,
            topic_id=src.topic_id,
            text_en=src.text_en,
            text_hi=src.text_hi,
            options_en=src.options_en,
            options_hi=src.options_hi,
            correct_option=src.correct_option,
            statements_en=src.statements_en,
            statements_hi=src.statements_hi,
            explanation_en=src.explanation_en,
            explanation_hi=src.explanation_hi,
            diagnostic_json=src.diagnostic_json,
            source=f"Auto-Generated from Q#{src.id} ({src.source or 'bank'})",
            difficulty=_norm_difficulty(src.difficulty),
            question_number=idx,
            status=WorkflowStatusEnum.PUBLISHED,
            content_hash=ch,
            bilingual_alignment_score=src.bilingual_alignment_score,
            is_current_affairs=bool(src.is_current_affairs),
            quality_notes=src.quality_notes,
            created_by="dynamic_saturday_generator",
            updated_by="dynamic_saturday_generator",
        )
        db.add(clone)

    # Assign locked (scheduled_open_at) to selected students
    assigned_emails = []
    for st in students:
        db.add(TestAssignment(
            test_id=new_test.id,
            user_id=st.id,
            student_email=st.email,
            medium=medium_label,
            scheduled_open_at=open_at_utc,
            is_active=True,
            created_at=now_utc,
        ))
        assigned_emails.append(st.email)

    # Assign unlocked QA copy to founder/admin
    if current_admin.email not in assigned_emails:
        db.add(TestAssignment(
            test_id=new_test.id,
            user_id=current_admin.id,
            student_email=current_admin.email,
            medium=medium_label,
            scheduled_open_at=None,
            is_active=True,
            created_at=now_utc,
        ))

    db.commit()
    return StandardResponse(
        success=True,
        message=f"Published '{title}' ({len(picked)} MCQs) for {len(assigned_emails)} student(s).",
        data={
            "testId": new_test.id,
            "title": new_test.title,
            "medium": medium_label,
            "pickedCount": len(picked),
            "desiredSplit": desired,
            "actualSplit": actual,
            "warnings": warnings,
            "assignedEmails": assigned_emails,
            "scheduledOpenAtUtc": open_at_utc.isoformat() if open_at_utc else None,
        },
    )
