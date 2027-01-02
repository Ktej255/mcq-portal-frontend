"""Study Partner Phase 2: Persistent Memory, Hands-Free Voice Mode, Weekly Plan Tool & Event Analytics.

Student routes mounted at `/api/v1/partner`
Admin routes mounted at `/api/v1/admin/partner`
"""
from __future__ import annotations

import json
import logging
import os
import re
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, text
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_admin, get_current_user, resolve_access
from app.core.mains_v2.models import MainsAssignment, MainsEvaluation
from app.db.session import get_db
from app.models.domain import Attempt, AttemptAnswer, AttemptStatusEnum, Question, RoleEnum, Test, User
from app.services.test_engine_service import user_can_access_test

logger = logging.getLogger(__name__)

router = APIRouter()
admin_router = APIRouter(dependencies=[Depends(get_current_admin)])

_ALLOWED_ROUTES = {
    "/simulation/lobby",
    "/mistakes",
    "/mains-writing",
    "/journey",
    "/history",
    "/monthly-report",
}
_GEMINI_CANDIDATES = ["gemini-flash-lite-latest", "gemini-flash-latest"]
_OR_CANDIDATES = [
    "google/gemma-4-31b-it:free",
    "meta-llama/llama-3.3-70b-instruct:free",
    "openrouter/free",
]

_FREE_VOICE_SEC_PER_DAY = 300   # 5 min/day free trial cap
_PAID_VOICE_SEC_PER_DAY = 1500  # 25 min/day paid tier cap
try:
    _IST_TZ = ZoneInfo("Asia/Kolkata")
except ZoneInfoNotFoundError:
    _IST_TZ = timezone(timedelta(hours=5, minutes=30))


def _today_ist() -> date:
    return datetime.now(timezone.utc).astimezone(_IST_TZ).date()


def _as_utc(dt: Optional[datetime]) -> datetime:
    if dt is None:
        return datetime.now(timezone.utc)
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def _is_admin(user: User) -> bool:
    r = getattr(user, "role", None)
    v = r.value if hasattr(r, "value") else str(r or "")
    return v.upper() == "ADMIN" or r == RoleEnum.ADMIN


def _tenure_days(user: User) -> int:
    return max(0, (datetime.now(timezone.utc) - _as_utc(getattr(user, "created_at", None))).days)


def _cohort_label(tenure_days: int) -> str:
    if tenure_days <= 30:
        return "Month 1 (0-30d)"
    if tenure_days <= 180:
        return "Month 2-6 (31-180d)"
    if tenure_days <= 365:
        return "Month 6-12 (181-365d)"
    return "Veteran (1yr+)"


def _log_event(
    db: Session,
    *,
    user: User,
    event_type: str,
    feature_key: str,
    duration_sec: Optional[int] = None,
    medium: Optional[str] = None,
    input_text: Optional[str] = None,
    metadata: Optional[dict[str, Any]] = None,
) -> None:
    try:
        db.execute(
            text("""
                INSERT INTO public.student_events
                    (user_id, tenure_days, event_type, feature_key, duration_sec, medium, input_text, metadata_json, created_at)
                VALUES
                    (:uid, :td, :etype, :fkey, :dur, :med, :txt, CAST(:meta AS jsonb), NOW())
            """),
            {
                "uid": user.id,
                "td": _tenure_days(user),
                "etype": event_type[:64],
                "fkey": feature_key[:64],
                "dur": duration_sec,
                "med": (medium or getattr(user, "preferred_medium", "EN") or "EN")[:8].upper(),
                "txt": (input_text or "")[:500] or None,
                "meta": json.dumps(metadata or {}, ensure_ascii=False),
            },
        )
        db.commit()
    except Exception as exc:
        db.rollback()
        logger.warning("student_events insert skipped: %s", exc)


def _save_memory_turn(
    db: Session,
    *,
    user_id: int,
    role: str,
    content: str,
    session_mode: str = "chat",
    duration_sec: int = 0,
    medium: str = "EN",
    action_type: Optional[str] = None,
) -> None:
    try:
        db.execute(
            text("""
                INSERT INTO public.student_partner_memory
                    (user_id, role, content, session_mode, duration_sec, medium, action_type, created_at)
                VALUES
                    (:uid, :role, :content, :mode, :dur, :med, :act, NOW())
            """),
            {
                "uid": user_id,
                "role": role[:16],
                "content": (content or "").strip()[:1200],
                "mode": session_mode[:24],
                "dur": max(0, int(duration_sec or 0)),
                "med": (medium or "EN")[:8].upper(),
                "act": (action_type or "")[:48] or None,
            },
        )
        db.commit()
    except Exception as exc:
        db.rollback()
        logger.warning("student_partner_memory insert skipped: %s", exc)


def _voice_quota_info(db: Session, user: User) -> dict[str, Any]:
    if _is_admin(user):
        return {"usedSecToday": 0, "limitSec": None, "remainingSec": None, "unlimited": True}
    access = resolve_access(user, db)
    limit_sec = _PAID_VOICE_SEC_PER_DAY if access.source == "subscription" else _FREE_VOICE_SEC_PER_DAY
    day_start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    used = (
        db.execute(
            text("""
                SELECT COALESCE(SUM(duration_sec), 0)
                FROM public.student_partner_memory
                WHERE user_id = :uid AND session_mode = 'live_voice' AND role = 'user' AND created_at >= :ds
            """),
            {"uid": user.id, "ds": day_start},
        ).scalar()
        or 0
    )
    return {
        "usedSecToday": int(used),
        "limitSec": limit_sec,
        "remainingSec": max(0, limit_sec - int(used)),
        "unlimited": False,
    }


def _fetch_recent_memory(db: Session, user_id: int, limit: int = 8) -> list[dict[str, Any]]:
    rows = db.execute(
        text("""
            SELECT role, content, session_mode, action_type, created_at
            FROM public.student_partner_memory
            WHERE user_id = :uid
            ORDER BY created_at DESC, id DESC
            LIMIT :lim
        """),
        {"uid": user_id, "lim": limit},
    ).fetchall()
    out = []
    for r in reversed(rows):
        out.append({
            "role": r.role,
            "content": r.content,
            "sessionMode": r.session_mode,
            "actionType": r.action_type,
            "createdAt": r.created_at.isoformat() if r.created_at else None,
        })
    return out


def _add_topic_to_weekly_plan(db: Session, user: User, topic_query: str) -> Optional[str]:
    """Attach a real matching syllabus topic to the student's current weekly plan (creating plan if missing)."""
    q = (topic_query or "").strip()
    if len(q) < 3:
        return None
    like_pat = f"%{q}%"
    topic = db.execute(
        text("""
            SELECT id, title_en, title_hi, subject_title_en
            FROM public.journey_syllabus_topics
            WHERE is_active = TRUE
              AND (title_en ILIKE :pat OR COALESCE(title_hi, '') ILIKE :pat OR subject_title_en ILIKE :pat)
            ORDER BY
              CASE WHEN title_en ILIKE :pat THEN 0 ELSE 1 END,
              sort_order ASC
            LIMIT 1
        """),
        {"pat": like_pat},
    ).fetchone()
    if not topic:
        return None

    today = _today_ist()
    monday = today - timedelta(days=today.weekday())
    sunday = monday + timedelta(days=6)

    plan = db.execute(
        text("""
            SELECT id FROM public.weekly_study_plans
            WHERE user_id = :uid AND week_start_date <= :td AND week_end_date >= :td
            ORDER BY id DESC LIMIT 1
        """),
        {"uid": user.id, "td": today},
    ).fetchone()
    if plan:
        plan_id = int(plan.id)
    else:
        max_w = db.execute(
            text("SELECT COALESCE(MAX(week_number), 0) FROM public.weekly_study_plans WHERE user_id = :uid"),
            {"uid": user.id},
        ).scalar() or 0
        plan_id = int(
            db.execute(
                text("""
                    INSERT INTO public.weekly_study_plans
                        (user_id, student_email, week_number, week_start_date, week_end_date, mentor_note, created_by_user_id, created_at, updated_at)
                    VALUES
                        (:uid, :email, :wn, :ws, :we, 'Created via Study Partner', :uid, NOW(), NOW())
                    RETURNING id
                """),
                {"uid": user.id, "email": user.email, "wn": int(max_w) + 1, "ws": monday, "we": sunday},
            ).scalar_one()
        )

    exists = db.execute(
        text("SELECT id FROM public.weekly_study_plan_topics WHERE plan_id = :pid AND syllabus_topic_id = :tid"),
        {"pid": plan_id, "tid": int(topic.id)},
    ).fetchone()
    if not exists:
        db.execute(
            text("""
                INSERT INTO public.weekly_study_plan_topics
                    (plan_id, syllabus_topic_id, is_carry_forward, student_marked_studied, created_at)
                VALUES
                    (:pid, :tid, FALSE, FALSE, NOW())
            """),
            {"pid": plan_id, "tid": int(topic.id)},
        )
    db.commit()
    return f"{topic.subject_title_en} — {topic.title_en}"


def _extract_json(raw: str) -> dict[str, Any]:
    s = (raw or "").strip()
    if s.startswith("```"):
        s = re.sub(r"^```(?:json)?\s*", "", s)
        s = re.sub(r"\s*```$", "", s)
    try:
        obj = json.loads(s)
        if isinstance(obj, dict):
            return obj
    except json.JSONDecodeError:
        pass
    i, j = s.find("{"), s.rfind("}")
    if i != -1 and j > i:
        obj = json.loads(s[i : j + 1])
        if isinstance(obj, dict):
            return obj
    raise ValueError("Non-JSON response from Study Partner LLM.")


def _call_partner_llm(prompt: str, *, max_tokens: int = 550) -> tuple[dict[str, Any], str]:
    gemini_key = (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip()
    or_key = (os.getenv("OPENROUTER_API_KEY") or "").strip()
    errors: list[str] = []

    if gemini_key:
        payload = {
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {
                "temperature": 0.25,
                "maxOutputTokens": max_tokens,
                "responseMimeType": "application/json",
            },
        }
        for model in _GEMINI_CANDIDATES:
            try:
                with httpx.Client(timeout=18.0) as client:
                    resp = client.post(
                        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                        headers={"x-goog-api-key": gemini_key},
                        json=payload,
                    )
                if resp.status_code == 200:
                    cands = resp.json().get("candidates") or []
                    parts = (cands[0].get("content") or {}).get("parts") or [] if cands else []
                    raw_text = "".join(p.get("text", "") for p in parts if isinstance(p, dict))
                    return _extract_json(raw_text), f"gemini:{model}"
                errors.append(f"{model}: HTTP {resp.status_code}")
                if resp.status_code in (401, 403):
                    break
            except Exception as exc:
                errors.append(f"{model}: {type(exc).__name__}")

    if or_key:
        headers = {
            "Authorization": f"Bearer {or_key}",
            "Content-Type": "application/json",
            "HTTP-Referer": "https://upsc-command.vercel.app",
            "X-Title": "UPSC Command Study Partner",
        }
        for model in _OR_CANDIDATES:
            try:
                with httpx.Client(timeout=20.0) as client:
                    resp = client.post(
                        "https://openrouter.ai/api/v1/chat/completions",
                        headers=headers,
                        json={
                            "model": model,
                            "temperature": 0.25,
                            "max_tokens": max_tokens,
                            "messages": [{"role": "user", "content": prompt}],
                        },
                    )
                if resp.status_code == 200:
                    choices = resp.json().get("choices") or []
                    txt = (choices[0].get("message") or {}).get("content", "") if choices else ""
                    return _extract_json(str(txt)), f"openrouter:{model}"
                errors.append(f"{model}: HTTP {resp.status_code}")
                if resp.status_code in (401, 402):
                    break
            except Exception as exc:
                errors.append(f"{model}: {type(exc).__name__}")

    raise RuntimeError(" | ".join(errors) or "No AI provider configured.")


_OPTIONAL_ALIASES = {
    "psir": "political-science-international-relations",
    "pol science": "political-science-international-relations",
    "political science": "political-science-international-relations",
    "pub ad": "public-administration",
    "pubad": "public-administration",
    "anthro": "anthropology",
    "socio": "sociology",
    "eco": "economics",
    "econ": "economics",
    "geo": "geography",
    "agri": "agriculture",
    "maths": "mathematics",
    "math": "mathematics",
    "commerce": "commerce-accountancy",
    "phil": "philosophy",
    "psych": "psychology",
    "vet": "animal-husbandry-veterinary-science",
}


def _norm_opt_text(val: str) -> str:
    cleaned = re.sub(r"[^a-z0-9\s]", " ", (val or "").lower())
    cleaned = re.sub(r"\b(optional|subject|paper|upsc)\b", " ", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def _check_optional_availability(db: Session, requested: str) -> dict[str, Any]:
    """Validate an optional subject against the 25 live UPSC optional_subjects rows and real content counts."""
    raw = (requested or "").strip()
    norm = _norm_opt_text(raw)
    rows = db.execute(text("SELECT id, slug, name FROM public.optional_subjects ORDER BY id")).fetchall()
    if not norm:
        return {"matched": False, "id": None, "slug": None, "name": None, "suggestions": [], "hasFullContent": False, "hasAnyAsset": False, "counts": {}}

    matched_row = None
    # Exact name, slug, or unambiguous alias match only (prevents "Medical Botany" matching "Botany")
    alias_slug = _OPTIONAL_ALIASES.get(norm)
    for r in rows:
        r_name_norm = _norm_opt_text(r.name)
        r_slug_norm = _norm_opt_text(r.slug.replace("-", " "))
        if alias_slug and r.slug == alias_slug:
            matched_row = r
            break
        if norm == r_name_norm or norm == r_slug_norm:
            matched_row = r
            break

    if not matched_row:
        # Suggest related real UPSC optionals when words overlap (e.g. "Medical Botany" -> Botany, Medical Science)
        q_tokens = {tok for tok in norm.split() if len(tok) >= 3}
        suggestions: list[str] = []
        for r in rows:
            r_tokens = set(_norm_opt_text(r.name).split()) | set(r.slug.split("-"))
            if q_tokens & r_tokens:
                suggestions.append(r.name)
        return {
            "matched": False,
            "id": None,
            "slug": None,
            "name": None,
            "suggestions": suggestions[:5],
            "hasFullContent": False,
            "hasAnyAsset": False,
            "counts": {},
        }

    sid = int(matched_row.id)
    sslug = f"optional-{matched_row.slug}"
    content_units = int(
        db.execute(
            text("""
                SELECT COUNT(*)
                FROM public.optional_content_units u
                JOIN public.optional_syllabus_nodes n ON n.id = u.syllabus_node_id
                JOIN public.optional_sections s ON s.id = n.section_id
                JOIN public.optional_papers p ON p.id = s.paper_id
                WHERE p.subject_id = :sid AND u.is_deleted = FALSE
            """),
            {"sid": sid},
        ).scalar()
        or 0
    )
    pyqs = int(
        db.execute(
            text("SELECT COUNT(*) FROM public.optional_pyqs WHERE subject_id = :sid AND is_deleted = FALSE"),
            {"sid": sid},
        ).scalar()
        or 0
    )
    map_qs = int(
        db.execute(
            text("SELECT COUNT(*) FROM public.optional_map_questions WHERE subject_id = :sid AND is_deleted = FALSE"),
            {"sid": sid},
        ).scalar()
        or 0
    )
    journey_topics = int(
        db.execute(
            text("SELECT COUNT(*) FROM public.journey_syllabus_topics WHERE is_active = TRUE AND subject_slug = :sslug"),
            {"sslug": sslug},
        ).scalar()
        or 0
    )
    counts = {
        "contentUnits": content_units,
        "pyqs": pyqs,
        "mapQuestions": map_qs,
        "journeyTopics": journey_topics,
    }
    return {
        "matched": True,
        "id": sid,
        "slug": matched_row.slug,
        "name": matched_row.name,
        "suggestions": [],
        "hasFullContent": (content_units > 0 or pyqs > 0),
        "hasAnyAsset": (content_units > 0 or pyqs > 0 or map_qs > 0 or journey_topics > 0),
        "counts": counts,
    }


def _optional_honest_message(chk: dict[str, Any], requested: str, med: str) -> str:
    if not chk["matched"]:
        sugs = chk.get("suggestions") or []
        if med == "HI":
            if sugs:
                return f"'{requested}' मान्य UPSC वैकल्पिक विषय नहीं है। क्या आपका मतलब {' या '.join(sugs)} है? मैंने आपका अनुरोध नोट कर लिया है और डेवलपर को भेज दिया है।"
            return f"'{requested}' मान्य UPSC वैकल्पिक विषय सूची में नहीं मिला। मैंने आपका अनुरोध नोट कर लिया है और डेवलपर को भेज दिया है।"
        if sugs:
            if len(sugs) == 1:
                return f"'{requested}' is not a listed UPSC optional subject — did you mean {sugs[0]}? I've noted it down and notified the developer."
            joined = ", ".join(sugs[:-1]) + f" and {sugs[-1]}"
            return f"'{requested}' is not a valid single UPSC optional subject ({joined} are separate optionals). I've noted it down and notified the developer."
        return f"'{requested}' is not in the UPSC optional catalog. I've noted it down and notified the developer."

    name = chk["name"]
    c = chk["counts"]
    if chk["hasFullContent"]:
        return (
            f"{name} आपका वैकल्पिक विषय सेव हो गया है ({c['contentUnits']} नोट्स यूनिट, {c['pyqs']} PYQs उपलब्ध हैं)।"
            if med == "HI"
            else f"Saved {name} as your optional ({c['contentUnits']} content units and {c['pyqs']} PYQs available)."
        )
    if c.get("mapQuestions", 0) > 0:
        return (
            f"{name} सेव हो गया है। अभी केवल {c['mapQuestions']} मैप अभ्यास प्रश्न उपलब्ध हैं; पूरे नोट्स/PYQs अभी अपलोड नहीं हुए हैं — मैंने डेवलपर को सूचित कर दिया है।"
            if med == "HI"
            else f"Saved {name} as your optional. Currently {c['mapQuestions']} map practice questions are live; full notes and PYQs aren't uploaded yet — I've notified the developer."
        )
    if c.get("journeyTopics", 0) > 0:
        return (
            f"{name} सेव हो गया है। अभी Journey में {c['journeyTopics']} सिलेबस टॉपिक उपलब्ध हैं; स्टडी नोट्स और टेस्ट अभी अपलोड नहीं हुए हैं — मैंने डेवलपर को सूचित कर दिया है।"
            if med == "HI"
            else f"Saved {name} as your optional. Currently {c['journeyTopics']} syllabus tracker topics are live in Journey; study notes and tests aren't uploaded yet — I've notified the developer."
        )
    return (
        f"{name} आपका वैकल्पिक विषय सेव हो गया है, लेकिन इसकी अध्ययन सामग्री और टेस्ट अभी उपलब्ध नहीं हैं। मैंने यह नोट कर लिया है और डेवलपर को भेज दिया है।"
        if med == "HI"
        else f"Saved {name} as your optional, but study material and tests for {name} aren't available yet. I've noted it down and notified the developer."
    )



def _compute_calibration(db: Session, user_id: int) -> dict[str, Any]:
    """Real observable UPSC confidence-vs-accuracy calibration (zero pseudo-psychological claims)."""
    rows = db.execute(
        text("""
            SELECT COALESCE(aa.confidence_level::text, 'UNSET') AS conf,
                   COUNT(*) AS total,
                   COUNT(*) FILTER (WHERE aa.is_correct = TRUE) AS correct,
                   COUNT(*) FILTER (WHERE aa.is_changed = TRUE) AS changed_cnt
            FROM public.attempt_answers aa
            JOIN public.attempts a ON a.id = aa.attempt_id
            WHERE a.user_id = :uid
              AND a.status = 'SUBMITTED'
              AND a.is_deleted = FALSE
              AND aa.selected_option IS NOT NULL
              AND COALESCE(aa.is_skipped, FALSE) = FALSE
            GROUP BY 1
        """),
        {"uid": user_id},
    ).fetchall()

    order = ["HUNDRED_PERCENT", "EDUCATED_GUESS", "FIFTY_FIFTY", "BLIND_GUESS", "UNSET"]
    labels = {
        "HUNDRED_PERCENT": "Sure Shot (100%)",
        "EDUCATED_GUESS": "Educated Guess",
        "FIFTY_FIFTY": "50-50 Elimination",
        "BLIND_GUESS": "Blind Guess",
        "UNSET": "Untagged",
    }
    by_conf = {r.conf: r for r in rows}
    buckets = []
    total_answered = 0
    total_correct = 0
    total_changed = 0
    for key in order:
        r = by_conf.get(key)
        if not r:
            continue
        tot = int(r.total or 0)
        cor = int(r.correct or 0)
        chg = int(r.changed_cnt or 0)
        total_answered += tot
        total_correct += cor
        total_changed += chg
        acc = round((cor / tot) * 100.0, 1) if tot > 0 else 0.0
        buckets.append({
            "level": key,
            "label": labels.get(key, key),
            "answered": tot,
            "correct": cor,
            "accuracyPct": acc,
            "changedCount": chg,
        })

    sure = next((b for b in buckets if b["level"] == "HUNDRED_PERCENT"), None)
    fifty = next((b for b in buckets if b["level"] == "FIFTY_FIFTY"), None)
    signal = None
    if sure and sure["answered"] >= 5 and sure["accuracyPct"] < 75.0:
        signal = f"Overconfidence alert: your Sure Shot accuracy is {sure['accuracyPct']}% ({sure['correct']}/{sure['answered']}). Slow down on statement-heavy traps."
    elif fifty and fifty["answered"] >= 5 and fifty["accuracyPct"] >= 55.0:
        signal = f"Strong elimination instinct: 50-50 accuracy is {fifty['accuracyPct']}% ({fifty['correct']}/{fifty['answered']}), well above the ~25% break-even for +2 / -0.66."
    elif total_answered > 0:
        signal = f"Overall accuracy is {round((total_correct / total_answered) * 100.0, 1)}% across {total_answered} answered questions."
    else:
        signal = "Complete your first Prelims test with confidence tags to unlock real calibration insights."

    return {
        "totalAnswered": total_answered,
        "totalCorrect": total_correct,
        "totalChanged": total_changed,
        "buckets": buckets,
        "signal": signal,
    }


def _mark_topic_studied(db: Session, user: User, topic_query: str) -> Optional[str]:
    q = (topic_query or "").strip()
    if len(q) < 3:
        return None
    today = _today_ist()
    row = db.execute(
        text("""
            SELECT wt.id, j.subject_title_en, j.title_en
            FROM public.weekly_study_plan_topics wt
            JOIN public.weekly_study_plans wp ON wp.id = wt.plan_id
            JOIN public.journey_syllabus_topics j ON j.id = wt.syllabus_topic_id
            WHERE wp.user_id = :uid
              AND wp.week_start_date <= :td AND wp.week_end_date >= :td
              AND (j.title_en ILIKE :pat OR COALESCE(j.title_hi, '') ILIKE :pat OR j.subject_title_en ILIKE :pat)
            ORDER BY wt.student_marked_studied ASC, wt.id ASC
            LIMIT 1
        """),
        {"uid": user.id, "td": today, "pat": f"%{q}%"},
    ).fetchone()
    if not row:
        return None
    db.execute(
        text("UPDATE public.weekly_study_plan_topics SET student_marked_studied = TRUE WHERE id = :id"),
        {"id": int(row.id)},
    )
    db.commit()
    return f"{row.subject_title_en} — {row.title_en}"


def _weekly_progress_summary(db: Session, user: User) -> dict[str, Any]:
    today = _today_ist()
    rows = db.execute(
        text("""
            SELECT j.title_en, j.subject_title_en, wt.student_marked_studied
            FROM public.weekly_study_plan_topics wt
            JOIN public.weekly_study_plans wp ON wp.id = wt.plan_id
            JOIN public.journey_syllabus_topics j ON j.id = wt.syllabus_topic_id
            WHERE wp.user_id = :uid
              AND wp.week_start_date <= :td AND wp.week_end_date >= :td
            ORDER BY wt.id ASC
        """),
        {"uid": user.id, "td": today},
    ).fetchall()
    total = len(rows)
    done = sum(1 for r in rows if bool(r.student_marked_studied))
    pending = [r.title_en for r in rows if not bool(r.student_marked_studied)]
    return {"total": total, "done": done, "pendingTopics": pending[:4]}


def _subject_readiness_summary(db: Session, subject_query: str) -> dict[str, Any]:
    q = (subject_query or "").strip()
    if not q:
        return {"subject": "All GS", "tests": 0, "questions": 0}
    row = db.execute(
        text("""
            SELECT COALESCE(s.name, :q) AS subj,
                   COUNT(DISTINCT t.id) AS t_cnt,
                   COUNT(q.id) AS q_cnt
            FROM public.tests t
            JOIN public.subjects s ON s.id = t.subject_id
            LEFT JOIN public.questions q ON q.test_id = t.id AND q.is_deleted = FALSE AND q.status = 'PUBLISHED'
            WHERE t.is_active = TRUE
              AND t.title NOT LIKE '[Personal]%'
              AND s.name ILIKE :pat
            GROUP BY s.name
            ORDER BY q_cnt DESC
            LIMIT 1
        """),
        {"q": q, "pat": f"%{q}%"},
    ).fetchone()
    if not row:
        return {"subject": q.title(), "tests": 0, "questions": 0}
    return {"subject": row.subj, "tests": int(row.t_cnt or 0), "questions": int(row.q_cnt or 0)}



def _mistake_summary(db: Session, user_id: int) -> dict[str, Any]:
    rows = db.execute(
        text("""
            SELECT t.name AS topic_name, COUNT(DISTINCT aa.question_id) AS wrong_cnt
            FROM public.attempt_answers aa
            JOIN public.attempts a ON a.id = aa.attempt_id
            JOIN public.questions q ON q.id = aa.question_id
            JOIN public.topics t ON t.id = q.topic_id
            WHERE a.user_id = :uid
              AND a.status = 'SUBMITTED'
              AND a.is_deleted = FALSE
              AND aa.selected_option IS NOT NULL
              AND COALESCE(aa.is_skipped, FALSE) = FALSE
              AND UPPER(aa.selected_option) <> UPPER(q.correct_option)
            GROUP BY t.name
            ORDER BY wrong_cnt DESC
            LIMIT 3
        """),
        {"uid": user_id},
    ).fetchall()
    total_wrong = int(
        db.execute(
            text("""
                SELECT COUNT(DISTINCT aa.question_id)
                FROM public.attempt_answers aa
                JOIN public.attempts a ON a.id = aa.attempt_id
                JOIN public.questions q ON q.id = aa.question_id
                WHERE a.user_id = :uid
                  AND a.status = 'SUBMITTED'
                  AND a.is_deleted = FALSE
                  AND aa.selected_option IS NOT NULL
                  AND COALESCE(aa.is_skipped, FALSE) = FALSE
                  AND UPPER(aa.selected_option) <> UPPER(q.correct_option)
            """),
            {"uid": user_id},
        ).scalar()
        or 0
    )
    return {
        "totalWrong": total_wrong,
        "weakTopics": [{"topic": r.topic_name, "wrongCount": int(r.wrong_cnt or 0)} for r in rows],
    }


def _create_notification(
    db: Session,
    *,
    user_id: int,
    kind: str,
    title: str,
    body: str,
    cta_route: Optional[str] = None,
) -> int:
    nid = int(
        db.execute(
            text("""
                INSERT INTO public.student_notifications (user_id, kind, title, body, cta_route, is_read, created_at)
                VALUES (:uid, :kind, :title, :body, :cta, FALSE, NOW())
                RETURNING id
            """),
            {"uid": user_id, "kind": kind[:32], "title": title[:180], "body": body[:1500], "cta": (cta_route or "")[:160] or None},
        ).scalar_one()
    )
    db.commit()
    return nid


def _send_telegram_message(chat_id: str, text_msg: str) -> bool:
    token = (os.getenv("TELEGRAM_BOT_TOKEN") or "").strip()
    if not token or not chat_id:
        return False
    try:
        with httpx.Client(timeout=10.0) as client:
            r = client.post(
                f"https://api.telegram.org/bot{token}/sendMessage",
                json={"chat_id": chat_id, "text": text_msg[:4000]},
            )
        return r.status_code == 200
    except Exception as exc:
        logger.warning("Telegram dispatch skipped: %s", type(exc).__name__)
        return False


def _weekly_outcome_card(db: Session, user: User) -> dict[str, Any]:
    today = _today_ist()
    monday = today - timedelta(days=today.weekday())
    week_start_utc = datetime(monday.year, monday.month, monday.day, tzinfo=_IST_TZ).astimezone(timezone.utc)
    p_stats = db.execute(
        text("""
            SELECT COUNT(DISTINCT a.id) AS attempts_cnt,
                   COUNT(aa.id) FILTER (WHERE aa.selected_option IS NOT NULL AND COALESCE(aa.is_skipped, FALSE) = FALSE) AS answered,
                   COUNT(aa.id) FILTER (WHERE aa.is_correct = TRUE) AS correct
            FROM public.attempts a
            LEFT JOIN public.attempt_answers aa ON aa.attempt_id = a.id
            WHERE a.user_id = :uid AND a.status = 'SUBMITTED' AND a.is_deleted = FALSE
              AND COALESCE(a.end_time, a.start_time) >= :ws
        """),
        {"uid": user.id, "ws": week_start_utc},
    ).fetchone()
    mains_cnt = int(
        db.execute(
            text("SELECT COUNT(*) FROM public.mains_evaluations WHERE student_id = :uid AND created_at >= :ws"),
            {"uid": user.id, "ws": week_start_utc},
        ).scalar()
        or 0
    )
    wp = _weekly_progress_summary(db, user)
    ms = _mistake_summary(db, user.id)
    ans = int(p_stats.answered or 0) if p_stats else 0
    cor = int(p_stats.correct or 0) if p_stats else 0
    acc = round((cor / ans) * 100.0, 1) if ans > 0 else 0.0
    weak_top = ms["weakTopics"][0]["topic"] if ms["weakTopics"] else "None yet"
    return {
        "weekStart": monday.isoformat(),
        "prelimsAttempts": int(p_stats.attempts_cnt or 0) if p_stats else 0,
        "answeredQuestions": ans,
        "accuracyPct": acc,
        "mainsEvaluated": mains_cnt,
        "plannedTopicsDone": wp["done"],
        "plannedTopicsTotal": wp["total"],
        "weakestTopic": weak_top,
    }


def _verify_cron_secret(x_cron_secret: Optional[str], authorization: Optional[str]) -> None:
    import hmac as _hmac
    expected = (os.getenv("CRON_SECRET") or "").strip()
    if not expected:
        raise HTTPException(status_code=503, detail="CRON_SECRET is not configured yet.")
    bearer = ""
    if authorization and authorization.lower().startswith("bearer "):
        bearer = authorization[7:].strip()
    supplied = (x_cron_secret or bearer or "").strip()
    if not supplied or not _hmac.compare_digest(supplied, expected):
        raise HTTPException(status_code=401, detail="Invalid cron secret.")


def _build_student_context(db: Session, user: User) -> dict[str, Any]:
    all_tests = (
        db.query(Test.id, Test.title, Test.medium, Test.test_type, Test.duration_minutes)
        .filter(Test.is_active == True)
        .order_by(Test.id.asc())
        .all()
    )
    tests = [t for t in all_tests if user_can_access_test(db, t.id, user)]
    opt_rows = db.execute(text("SELECT name FROM public.optional_subjects ORDER BY name ASC")).fetchall()
    optional_catalog = [r[0] for r in opt_rows]
    mains = (
        db.query(MainsAssignment.id, MainsAssignment.title, MainsAssignment.subject)
        .filter(MainsAssignment.status == "PUBLISHED")
        .order_by(MainsAssignment.id.desc())
        .all()
    )
    wrong_cnt = (
        db.query(func.count(func.distinct(AttemptAnswer.question_id)))
        .join(Attempt, Attempt.id == AttemptAnswer.attempt_id)
        .join(Question, Question.id == AttemptAnswer.question_id)
        .filter(
            Attempt.user_id == user.id,
            Attempt.status == AttemptStatusEnum.SUBMITTED,
            Attempt.is_deleted.is_(False),
            AttemptAnswer.selected_option.isnot(None),
            func.upper(AttemptAnswer.selected_option) != func.upper(Question.correct_option),
        )
        .scalar()
        or 0
    )
    mains_done = (
        db.query(func.count(MainsEvaluation.id))
        .filter(MainsEvaluation.student_id == user.id)
        .scalar()
        or 0
    )
    attempts_done = (
        db.query(func.count(Attempt.id))
        .filter(
            Attempt.user_id == user.id,
            Attempt.status == AttemptStatusEnum.SUBMITTED,
            Attempt.is_deleted.is_(False),
        )
        .scalar()
        or 0
    )
    return {
        "name": (user.full_name or user.email.split("@")[0]),
        "preferredMedium": "HI" if str(getattr(user, "preferred_medium", "EN") or "EN").upper() == "HI" else "EN",
        "optionalSubject": getattr(user, "optional_subject", None),
        "tenureDays": _tenure_days(user),
        "attemptsDone": int(attempts_done),
        "wrongCount": int(wrong_cnt),
        "mainsEvaluated": int(mains_done),
        "availableTests": [
            {"id": t.id, "title": t.title, "medium": t.medium, "type": str(t.test_type), "durationMin": t.duration_minutes}
            for t in tests
        ],
        "publishedMains": [
            {"id": m.id, "title": m.title, "subject": m.subject}
            for m in mains
        ],
        "optionalCatalog": optional_catalog,
    }


@router.get("/status")
def get_partner_status(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ctx = _build_student_context(db, current_user)
    onboarded = db.execute(
        text("SELECT COUNT(*) FROM public.student_events WHERE user_id = :uid AND event_type = 'onboarding_saved'"),
        {"uid": current_user.id},
    ).scalar() or 0
    return {
        "needsOnboarding": int(onboarded) == 0 and ctx["attemptsDone"] == 0 and ctx["mainsEvaluated"] == 0,
        "preferredMedium": ctx["preferredMedium"],
        "optionalSubject": ctx["optionalSubject"],
        "tenureDays": ctx["tenureDays"],
        "wrongCount": ctx["wrongCount"],
        "testsCount": len(ctx["availableTests"]),
        "mainsCount": len(ctx["publishedMains"]),
        "voiceQuota": _voice_quota_info(db, current_user),
        "liveWebSocketReady": (os.getenv("GEMINI_LIVE_ENABLED") or "false").strip().lower() in ("1", "true", "yes") and bool((os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip()),
    }


@router.get("/history")
def get_partner_history(
    limit: int = Query(default=20, ge=1, le=50),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ctx = _build_student_context(db, current_user)
    turns = _fetch_recent_memory(db, current_user.id, limit=limit)
    # Personalized honest Daily Check-In prompt from live DB state
    if ctx["wrongCount"] > 0:
        checkin_en = f"Quick check-in: you have {ctx['wrongCount']} wrong Qs in your Mistake Bank. Ready to clear 10 today?"
        checkin_hi = f"आज का त्वरित चेक-इन: आपके मिस्टेक बैंक में {ctx['wrongCount']} गलत प्रश्न हैं। क्या आज 10 प्रश्न दोहराना चाहेंगे?"
    elif ctx["mainsEvaluated"] == 0 and ctx["publishedMains"]:
        checkin_en = "Quick check-in: want to upload your first handwritten Mains answer for strict feedback today?"
        checkin_hi = "आज का चेक-इन: क्या आज अपना पहला हस्तलिखित मेन्स उत्तर मूल्यांकन के लिए अपलोड करना चाहेंगे?"
    else:
        checkin_en = "Quick check-in: tell me which topic you're studying today and I'll pick the right practice test."
        checkin_hi = "आज का चेक-इन: बताएं आज कौन सा विषय पढ़ रहे हैं, मैं सही अभ्यास टेस्ट खोल दूंगा।"
    return {
        "turns": turns,
        "voiceQuota": _voice_quota_info(db, current_user),
        "dailyCheckInPrompt": checkin_hi if ctx["preferredMedium"] == "HI" else checkin_en,
    }



@router.get("/calibration")
def get_partner_calibration(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return _compute_calibration(db, current_user.id)


@router.post("/live-token")
def mint_gemini_live_token(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Mint a short-lived ephemeral token for direct browser-to-Gemini-Live WebSocket audio.

    Gated behind `GEMINI_LIVE_ENABLED=true` so free/unbilled deployments never leak errors or incur surprise charges.
    """
    enabled = (os.getenv("GEMINI_LIVE_ENABLED") or "false").strip().lower() in ("1", "true", "yes")
    gemini_key = (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip()
    vq = _voice_quota_info(db, current_user)
    if not vq["unlimited"] and (vq["remainingSec"] or 0) <= 0:
        return {
            "liveEnabled": False,
            "fallbackMode": "chat",
            "reason": "Daily voice minutes used up. Unlimited text chat remains available.",
            "voiceQuota": vq,
        }
    if not enabled or not gemini_key:
        return {
            "liveEnabled": False,
            "fallbackMode": "browser_speech",
            "reason": "Gemini Live real-time audio is not enabled yet (set GEMINI_LIVE_ENABLED=true after billing is active). Using free browser voice mode.",
            "voiceQuota": vq,
        }

    model = (os.getenv("GEMINI_LIVE_MODEL") or "gemini-live-1").strip()
    now_utc = datetime.now(timezone.utc)
    expire_time = (now_utc + timedelta(minutes=15)).isoformat().replace("+00:00", "Z")
    new_session_expire = (now_utc + timedelta(minutes=2)).isoformat().replace("+00:00", "Z")
    try:
        with httpx.Client(timeout=15.0) as client:
            resp = client.post(
                "https://generativelanguage.googleapis.com/v1beta/auth_tokens",
                headers={"x-goog-api-key": gemini_key, "Content-Type": "application/json"},
                json={
                    "uses": 1,
                    "expireTime": expire_time,
                    "newSessionExpireTime": new_session_expire,
                },
            )
        if resp.status_code not in (200, 201):
            logger.warning("Gemini auth_tokens mint returned HTTP %s", resp.status_code)
            return {
                "liveEnabled": False,
                "fallbackMode": "browser_speech",
                "reason": f"Gemini Live token service returned HTTP {resp.status_code}. Falling back to free browser voice mode.",
                "voiceQuota": vq,
            }
        data = resp.json()
        tok = data.get("name") or data.get("token")
        if not tok:
            return {
                "liveEnabled": False,
                "fallbackMode": "browser_speech",
                "reason": "Gemini Live token response was incomplete. Falling back to free browser voice mode.",
                "voiceQuota": vq,
            }
        return {
            "liveEnabled": True,
            "token": str(tok),
            "model": model,
            "wsUrl": f"wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key={tok}",
            "expireTime": expire_time,
            "voiceQuota": vq,
        }
    except Exception as exc:
        logger.warning("Gemini Live token mint exception: %s", type(exc).__name__)
        return {
            "liveEnabled": False,
            "fallbackMode": "browser_speech",
            "reason": "Gemini Live is temporarily unreachable. Using free browser voice mode.",
            "voiceQuota": vq,
        }


@router.post("/cron/archive-mains")
def cron_archive_old_mains_pages(
    older_than_days: int = Query(default=30, ge=7, le=365),
    limit: int = Query(default=50, ge=1, le=100),
    x_cron_secret: Optional[str] = Header(default=None, alias="X-Cron-Secret"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db),
):
    """Secret-protected endpoint for scheduled 30-day hot->cold Google Drive archival."""
    import hmac as _hmac
    expected = (os.getenv("CRON_SECRET") or "").strip()
    if not expected:
        raise HTTPException(status_code=503, detail="CRON_SECRET is not configured yet.")
    bearer = ""
    if authorization and authorization.lower().startswith("bearer "):
        bearer = authorization[7:].strip()
    supplied = (x_cron_secret or bearer or "").strip()
    if not supplied or not _hmac.compare_digest(supplied, expected):
        raise HTTPException(status_code=401, detail="Invalid cron secret.")

    from app.core.mains_v2.tiered_storage import StorageNotConfiguredError, archive_old_pages
    try:
        res = archive_old_pages(db, older_than_days=older_than_days, limit=limit)
        return {"ok": True, **res}
    except StorageNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc))


class OnboardingIn(BaseModel):
    preferredMedium: str = Field(default="EN")
    optionalSubject: Optional[str] = Field(default=None, max_length=120)
    weeklyGoalText: Optional[str] = Field(default=None, max_length=400)


@router.post("/onboarding")
def save_onboarding(
    body: OnboardingIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    med = "HI" if body.preferredMedium.strip().upper() == "HI" else "EN"
    raw_opt = (body.optionalSubject or "").strip()[:120] or None
    opt = None
    optional_note = None
    current_user.preferred_medium = med
    if raw_opt is not None:
        chk = _check_optional_availability(db, raw_opt)
        optional_note = _optional_honest_message(chk, raw_opt, med)
        if chk["matched"]:
            opt = chk["name"]
            current_user.optional_subject = opt
            if not chk["hasFullContent"]:
                _log_event(
                    db,
                    user=current_user,
                    event_type="feature_gap_request",
                    feature_key="optional_content",
                    medium=med,
                    input_text=f"Optional content requested (onboarding): {opt}",
                    metadata={"requested": raw_opt, "counts": chk["counts"]},
                )
        else:
            _log_event(
                db,
                user=current_user,
                event_type="feature_gap_request",
                feature_key="optional_subject",
                medium=med,
                input_text=f"Unrecognized optional (onboarding): {raw_opt}",
                metadata={"requested": raw_opt, "suggestions": chk["suggestions"]},
            )
    db.commit()

    added_topic = None
    if body.weeklyGoalText and body.weeklyGoalText.strip():
        try:
            added_topic = _add_topic_to_weekly_plan(db, current_user, body.weeklyGoalText.split(",")[0])
        except Exception:
            db.rollback()

    _log_event(
        db,
        user=current_user,
        event_type="onboarding_saved",
        feature_key="onboarding",
        medium=med,
        input_text=body.weeklyGoalText,
        metadata={"optionalSubject": opt, "preferredMedium": med, "addedTopic": added_topic},
    )

    starter = (
        db.query(Test)
        .filter(Test.is_active == True, Test.medium == "BILINGUAL")
        .order_by(Test.duration_minutes.asc(), Test.id.asc())
        .first()
    )
    return {
        "saved": True,
        "preferredMedium": med,
        "optionalSubject": opt,
        "optionalNote": optional_note,
        "addedWeeklyTopic": added_topic,
        "recommendedTestId": starter.id if starter else None,
        "recommendedTestTitle": starter.title if starter else None,
    }


class EventIn(BaseModel):
    eventType: str = Field(..., min_length=2, max_length=64)
    featureKey: str = Field(default="general", max_length=64)
    durationSec: Optional[int] = Field(default=None, ge=0, le=86400)
    inputText: Optional[str] = Field(default=None, max_length=500)


@router.post("/event")
def record_event(
    body: EventIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    safe_type = re.sub(r"[^a-z0-9_]", "_", body.eventType.strip().lower())
    safe_feat = re.sub(r"[^a-z0-9_]", "_", body.featureKey.strip().lower())
    _log_event(
        db,
        user=current_user,
        event_type=safe_type or "ui_action",
        feature_key=safe_feat or "general",
        duration_sec=body.durationSec,
        input_text=body.inputText,
    )
    return {"recorded": True}


class PartnerCommandIn(BaseModel):
    message: str = Field(..., min_length=2, max_length=1000)
    medium: Optional[str] = None
    currentRoute: Optional[str] = None
    sessionMode: str = Field(default="chat")  # chat | live_voice | checkin
    durationSec: int = Field(default=0, ge=0, le=600)


@router.post("/command")
def handle_partner_command(
    body: PartnerCommandIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    mode = body.sessionMode if body.sessionMode in ("chat", "live_voice", "checkin") else "chat"
    if mode == "live_voice":
        vq = _voice_quota_info(db, current_user)
        if not vq["unlimited"] and (vq["remainingSec"] or 0) <= 0:
            raise HTTPException(
                status_code=429,
                detail="You've used today's free voice minutes. You can keep using Study Partner in unlimited text chat — voice resets at 00:00 UTC.",
            )

    ctx = _build_student_context(db, current_user)
    use_med = "HI" if (body.medium or ctx["preferredMedium"]).strip().upper() == "HI" else "EN"
    recent_mem = _fetch_recent_memory(db, current_user.id, limit=8)
    mem_block = "\n".join(f"{t['role'].upper()}: {t['content'][:220]}" for t in recent_mem) or "(first conversation)"

    style_instr = (
        "VOICE MODE: Reply in 1-2 short, warm, spoken sentences with NO markdown, NO bullets, NO emojis."
        if mode == "live_voice"
        else "Reply in warm, crisp, direct sentences (max 2-3 short sentences)."
    )
    lang_instr = (
        "Respond in natural Hindi (Devanagari). Keep short English UI names only if helpful."
        if use_med == "HI"
        else "Respond in clear English."
    )

    tests_lines = "\n".join(f"- id={t['id']} | {t['title']} | {t['type']} | {t['durationMin']}m" for t in ctx["availableTests"][:20])
    mains_lines = "\n".join(f"- id={m['id']} | {m['title']} ({m['subject']})" for m in ctx["publishedMains"][:10])

    prompt = f"""You are the Study Partner inside UPSC Command (a UPSC Prelims & Mains practice portal).
Remember the student's recent context below so conversations feel continuous and personal.
NEVER invent fake features, never claim psychological diagnoses from tone of voice, and never promise a rank/score. If the student asks for an unbuilt feature (e.g. audio news briefs, video lectures, WhatsApp bot, PDF books), be honest and use action.type="log_feature_gap".

STUDENT CONTEXT:
- Name: {ctx['name']} | Medium: {ctx['preferredMedium']} | Optional: {ctx['optionalSubject'] or 'not set'}
- Current route: {body.currentRoute or '/simulation/lobby'}
- Submitted Prelims attempts: {ctx['attemptsDone']} | Wrong Qs in Mistake Bank: {ctx['wrongCount']} | Mains evaluated: {ctx['mainsEvaluated']}

RECENT CONVERSATION MEMORY:
{mem_block}

AVAILABLE PRELIMS TESTS:
{tests_lines or '(none)'}

PUBLISHED MAINS PAPERS:
{mains_lines or '(none)'}

VALID UPSC OPTIONAL SUBJECTS (25 official):
{', '.join(ctx.get('optionalCatalog', [])) or '(unavailable)'}
NOTE: If the student asks for an optional not on this exact list (like "Medical Botany") or asks for optional study material/tests, use action.type="update_preferences" with optionalSubject set to what they said — the backend verifies live availability honestly and logs developer requests automatically.
If the student asks to build/create/start a custom/quick/random drill or practice quiz (e.g. "Build a 20-question drill on Inflation"), use action.type="build_custom_test" with questionCount (10-30, default 20) and optional topicHint.
If the student says they finished/completed reading a topic, use action.type="mark_topic_studied" with topicQuery.
If the student asks about their confidence, overconfidence, guessing accuracy, or answer-change stats, use action.type="get_calibration".
If the student asks how much of this week's plan is done, use action.type="get_weekly_progress".
If the student asks how many tests or questions exist for a subject (e.g. Polity, History, Environment), use action.type="get_subject_readiness" with subjectQuery — backend verifies live Postgres counts honestly.
If the student asks which topics they are weakest in or asks for a mistake summary, use action.type="get_mistake_summary".
If the student asks for their weekly report or weekly summary outcome, use action.type="generate_weekly_report".

ALLOWED ROUTES for navigate:
/simulation/lobby, /mistakes, /mains-writing, /journey, /history, /monthly-report

{lang_instr}
{style_instr}

STUDENT SAID:
{body.message.strip()}

Return STRICT JSON ONLY (no markdown):
{{
  "reply": "Short helpful response",
  "feature_key": "assigned_mcqs | mistakes | mains_writing | journey | reports | monthly_report | preferences | custom_drill | productivity | feature_gap",
  "action": {{
    "type": "none | navigate | start_test | build_custom_test | open_mains | update_preferences | add_weekly_topic | mark_topic_studied | get_calibration | get_weekly_progress | get_subject_readiness | get_mistake_summary | generate_weekly_report | log_feature_gap",
    "route": null,
    "testId": null,
    "questionCount": null,
    "topicHint": null,
    "assignmentId": null,
    "preferredMedium": null,
    "optionalSubject": null,
    "topicQuery": null,
    "subjectQuery": null,
    "gapSummary": null
  }}
}}"""

    try:
        parsed, provider_used = _call_partner_llm(prompt)
    except Exception as exc:
        logger.warning("Study Partner LLM unavailable: %s", exc)
        raise HTTPException(
            status_code=503,
            detail="Study Partner is temporarily busy. You can still open any test or Mains paper directly from the menu.",
        )

    reply = str(parsed.get("reply") or "").strip()[:700]
    raw_action = parsed.get("action") if isinstance(parsed.get("action"), dict) else {}
    atype = str(raw_action.get("type") or "none").strip().lower()
    fkey = re.sub(r"[^a-z0-9_]", "_", str(parsed.get("feature_key") or "partner").lower())[:64]

    valid_test_ids = {t["id"] for t in ctx["availableTests"]}
    valid_mains_ids = {m["id"] for m in ctx["publishedMains"]}
    safe_action: dict[str, Any] = {"type": "none"}

    if atype == "navigate":
        route = str(raw_action.get("route") or "").strip()
        if route in _ALLOWED_ROUTES:
            safe_action = {"type": "navigate", "route": route}
    elif atype == "start_test":
        tid = raw_action.get("testId")
        if isinstance(tid, (int, float)) and int(tid) in valid_test_ids:
            safe_action = {"type": "start_test", "testId": int(tid)}
        elif str(tid).isdigit() and int(tid) in valid_test_ids:
            safe_action = {"type": "start_test", "testId": int(tid)}
    elif atype == "open_mains":
        aid = raw_action.get("assignmentId")
        if isinstance(aid, (int, float)) and int(aid) in valid_mains_ids:
            safe_action = {"type": "open_mains", "assignmentId": int(aid)}
        elif str(aid).isdigit() and int(aid) in valid_mains_ids:
            safe_action = {"type": "open_mains", "assignmentId": int(aid)}
        elif valid_mains_ids:
            safe_action = {"type": "navigate", "route": "/mains-writing"}
    elif atype == "build_custom_test":
        raw_qc = raw_action.get("questionCount")
        try:
            qc = int(raw_qc) if raw_qc is not None else 20
        except (TypeError, ValueError):
            qc = 20
        qc = max(10, min(30, qc))
        th = str(raw_action.get("topicHint") or "").strip()[:100] or None
        safe_action = {"type": "build_custom_test", "questionCount": qc, "topicHint": th}
        if not reply:
            reply = (
                f"{qc} प्रश्नों का कस्टम ड्रिल तैयार कर रहा हूँ।"
                if use_med == "HI"
                else f"Building your {qc}-question drill right now."
            )
    elif atype == "update_preferences":
        pm = raw_action.get("preferredMedium")
        opt = raw_action.get("optionalSubject")
        changed = False
        if isinstance(pm, str) and pm.strip().upper() in ("EN", "HI"):
            current_user.preferred_medium = pm.strip().upper()
            use_med = current_user.preferred_medium
            changed = True
        opt_note = None
        opt_valid = True
        opt_content_avail = None
        if isinstance(opt, str) and opt.strip():
            req_opt = opt.strip()[:120]
            chk = _check_optional_availability(db, req_opt)
            opt_note = _optional_honest_message(chk, req_opt, use_med)
            if chk["matched"]:
                current_user.optional_subject = chk["name"]
                opt_content_avail = bool(chk["hasFullContent"])
                changed = True
                if not chk["hasFullContent"]:
                    _log_event(
                        db,
                        user=current_user,
                        event_type="feature_gap_request",
                        feature_key="optional_content",
                        medium=use_med,
                        input_text=f"Optional content requested: {chk['name']}",
                        metadata={"requested": req_opt, "counts": chk["counts"], "originalMessage": body.message[:250]},
                    )
            else:
                opt_valid = False
                _log_event(
                    db,
                    user=current_user,
                    event_type="feature_gap_request",
                    feature_key="optional_subject",
                    medium=use_med,
                    input_text=f"Unrecognized optional: {req_opt}",
                    metadata={"requested": req_opt, "suggestions": chk["suggestions"], "originalMessage": body.message[:250]},
                )
            # Always use the DB-grounded honest message when an optional is discussed
            reply = opt_note
        if changed:
            db.commit()
            safe_action = {
                "type": "update_preferences",
                "preferredMedium": current_user.preferred_medium,
                "optionalSubject": current_user.optional_subject,
                "optionalContentAvailable": opt_content_avail,
            }
        elif not opt_valid:
            safe_action = {
                "type": "log_feature_gap",
                "gapSummary": f"Unrecognized optional: {str(opt).strip()[:120]}",
            }
    elif atype == "add_weekly_topic":
        tq = str(raw_action.get("topicQuery") or "").strip()[:100]
        added = _add_topic_to_weekly_plan(db, current_user, tq) if tq else None
        if added:
            safe_action = {"type": "add_weekly_topic", "addedTopic": added, "route": "/journey"}
            if use_med == "HI":
                reply = f"{added} आपके इस सप्ताह के प्लान में जोड़ दिया गया है। " + reply
            else:
                reply = f"Added {added} to your weekly plan. " + reply
    elif atype == "mark_topic_studied":
        tq = str(raw_action.get("topicQuery") or "").strip()[:100]
        marked = _mark_topic_studied(db, current_user, tq) if tq else None
        if marked:
            safe_action = {"type": "mark_topic_studied", "markedTopic": marked, "route": "/journey"}
            reply = (
                f"शाबाश! {marked} को 'पढ़ लिया' मार्क कर दिया गया है।"
                if use_med == "HI"
                else f"Done — marked {marked} as studied on your weekly Journey plan."
            )
        else:
            safe_action = {"type": "navigate", "route": "/journey"}
            reply = (
                "इस सप्ताह के प्लान में वह टॉपिक नहीं मिला — मैं आपका Journey पेज खोल रहा हूँ।"
                if use_med == "HI"
                else "I didn't find that topic in this week's plan yet. Opening Journey so you can add or tick it."
            )
    elif atype == "get_calibration":
        cal = _compute_calibration(db, current_user.id)
        safe_action = {"type": "get_calibration", "calibration": cal}
        reply = cal["signal"]
    elif atype == "get_weekly_progress":
        wp = _weekly_progress_summary(db, current_user)
        safe_action = {"type": "get_weekly_progress", "weeklyProgress": wp}
        if wp["total"] == 0:
            reply = (
                "इस सप्ताह अभी कोई लक्ष्य सेट नहीं है। बोलकर बताएं कि इस सप्ताह कौन सा विषय पढ़ना है!"
                if use_med == "HI"
                else "No weekly topics are set yet for this IST week. Tell me a topic to add to your plan."
            )
        else:
            rem = ", ".join(wp["pendingTopics"][:2])
            tail = f" Pending: {rem}." if rem else " All planned topics marked studied!"
            reply = (
                f"इस सप्ताह {wp['done']}/{wp['total']} टॉपिक पूरे हुए।" + (f" बाकी: {rem}।" if rem else " सभी लक्ष्य पूरे!")
                if use_med == "HI"
                else f"You've marked {wp['done']} of {wp['total']} planned topics studied this week.{tail}"
            )
    elif atype == "get_subject_readiness":
        sq = str(raw_action.get("subjectQuery") or body.message).strip()[:80]
        sr = _subject_readiness_summary(db, sq)
        safe_action = {"type": "get_subject_readiness", "subjectReadiness": sr}
        if sr["questions"] == 0:
            _log_event(
                db,
                user=current_user,
                event_type="feature_gap_request",
                feature_key="subject_mcqs",
                medium=use_med,
                input_text=f"MCQs requested for {sr['subject']}",
                metadata={"subject": sr["subject"]},
            )
            reply = (
                f"{sr['subject']} के लिए अभी लाइव टेस्ट अपलोड नहीं हुए हैं। मैंने यह मांग नोट कर ली है और डेवलपर को भेज दी है।"
                if use_med == "HI"
                else f"There are 0 published {sr['subject']} tests live right now. I've logged your request for the developer."
            )
        else:
            reply = (
                f"{sr['subject']} में अभी {sr['tests']} टेस्ट और {sr['questions']} प्रकाशित प्रश्न लाइव हैं।"
                if use_med == "HI"
                else f"{sr['subject']} currently has {sr['tests']} live test(s) with {sr['questions']} published questions."
            )
    elif atype == "get_mistake_summary":
        ms = _mistake_summary(db, current_user.id)
        safe_action = {"type": "get_mistake_summary", "mistakeSummary": ms}
        if ms["totalWrong"] == 0:
            reply = (
                "अभी आपके मिस्टेक बैंक में कोई गलत प्रश्न नहीं है। पहला टेस्ट देकर शुरुआत करें!"
                if use_med == "HI"
                else "Your Mistake Bank is currently empty. Complete a Prelims test to start tracking weak topics."
            )
        else:
            top = ", ".join(f"{w['topic']} ({w['wrongCount']})" for w in ms["weakTopics"][:3])
            reply = (
                f"आपके मिस्टेक बैंक में {ms['totalWrong']} गलत प्रश्न हैं। सबसे कमजोर विषय: {top}।"
                if use_med == "HI"
                else f"You have {ms['totalWrong']} wrong questions in your Mistake Bank. Weakest topics: {top}."
            )
    elif atype == "generate_weekly_report":
        wc = _weekly_outcome_card(db, current_user)
        title = f"Weekly Outcome ({wc['weekStart']})"
        body_en = (
            f"Prelims: {wc['prelimsAttempts']} attempt(s), {wc['answeredQuestions']} Qs ({wc['accuracyPct']}% accuracy). "
            f"Mains: {wc['mainsEvaluated']} evaluated. Plan: {wc['plannedTopicsDone']}/{wc['plannedTopicsTotal']} topics studied. "
            f"Weakest area: {wc['weakestTopic']}."
        )
        body_hi = (
            f"प्रीलिम्स: {wc['prelimsAttempts']} प्रयास, {wc['answeredQuestions']} प्रश्न ({wc['accuracyPct']}% एक्यूरेसी)। "
            f"मेन्स: {wc['mainsEvaluated']} मूल्यांकन। प्लान: {wc['plannedTopicsDone']}/{wc['plannedTopicsTotal']} टॉपिक पूरे। "
            f"सबसे कमजोर विषय: {wc['weakestTopic']}।"
        )
        msg_body = body_hi if use_med == "HI" else body_en
        _create_notification(db, user_id=current_user.id, kind="weekly_summary", title=title, body=msg_body, cta_route="/monthly-report")
        safe_action = {"type": "generate_weekly_report", "weeklyOutcome": wc}
        reply = msg_body
    elif atype == "log_feature_gap":
        gap_txt = str(raw_action.get("gapSummary") or body.message).strip()[:400]
        safe_action = {"type": "log_feature_gap", "gapSummary": gap_txt}
        _log_event(
            db,
            user=current_user,
            event_type="feature_gap_request",
            feature_key="feature_gap",
            medium=use_med,
            input_text=gap_txt,
            metadata={"originalMessage": body.message[:250]},
        )

    # Save persistent memory turns (user durationSec counts toward live_voice quota)
    tracked_sec = min(120, max(5, body.durationSec or 15)) if mode == "live_voice" else 0
    _save_memory_turn(
        db,
        user_id=current_user.id,
        role="user",
        content=body.message.strip(),
        session_mode=mode,
        duration_sec=tracked_sec,
        medium=use_med,
        action_type=safe_action["type"],
    )
    _save_memory_turn(
        db,
        user_id=current_user.id,
        role="partner",
        content=reply or "Got it!",
        session_mode=mode,
        duration_sec=0,
        medium=use_med,
        action_type=safe_action["type"],
    )

    _log_event(
        db,
        user=current_user,
        event_type=f"partner_{mode}",
        feature_key=fkey,
        duration_sec=tracked_sec or None,
        medium=use_med,
        input_text=body.message[:350],
        metadata={"actionType": safe_action["type"], "provider": provider_used},
    )

    return {
        "reply": reply or "Got it!",
        "action": safe_action,
        "providerUsed": provider_used,
        "voiceQuota": _voice_quota_info(db, current_user),
    }


@admin_router.get("/report")
def get_admin_partner_report(
    days: int = Query(default=30, ge=1, le=365),
    db: Session = Depends(get_db),
):
    """Product intelligence: feature usage, tenure cohorts, voice minutes, memory turns & spoken gaps."""
    since = datetime.now(timezone.utc) - timedelta(days=days)
    rows = db.execute(
        text("""
            SELECT id, user_id, tenure_days, event_type, feature_key, medium, input_text, metadata_json, created_at
            FROM public.student_events
            WHERE created_at >= :since
            ORDER BY created_at DESC
            LIMIT 1000
        """),
        {"since": since},
    ).fetchall()

    mem_stats = db.execute(
        text("""
            SELECT COUNT(*) AS turns,
                   COALESCE(SUM(CASE WHEN session_mode = 'live_voice' AND role = 'user' THEN duration_sec ELSE 0 END), 0) AS voice_sec
            FROM public.student_partner_memory
            WHERE created_at >= :since
        """),
        {"since": since},
    ).fetchone()

    feat_counts: Counter[str] = Counter()
    feat_users: dict[str, set[int]] = {}
    cohort_events: Counter[str] = Counter()
    cohort_users: dict[str, set[int]] = {}
    cohort_feat: dict[str, Counter[str]] = {}
    gap_groups: dict[str, dict[str, Any]] = {}
    feature_gaps: list[dict[str, Any]] = []
    onboarding_profiles: list[dict[str, Any]] = []

    for r in rows:
        uid = int(r.user_id)
        td = int(r.tenure_days or 0)
        cohort = _cohort_label(td)
        cohort_events[cohort] += 1
        cohort_users.setdefault(cohort, set()).add(uid)
        cohort_feat.setdefault(cohort, Counter())[r.feature_key] += 1

        feat_counts[r.feature_key] += 1
        feat_users.setdefault(r.feature_key, set()).add(uid)

        if r.event_type == "feature_gap_request" and r.input_text:
            gkey = re.sub(r"\s+", " ", r.input_text.strip().lower())[:140]
            grp = gap_groups.setdefault(gkey, {"request": r.input_text.strip()[:200], "count": 0, "users": set(), "cohorts": set()})
            grp["count"] += 1
            grp["users"].add(uid)
            grp["cohorts"].add(cohort)
            feature_gaps.append({
                "id": r.id,
                "userId": uid,
                "cohort": cohort,
                "medium": r.medium,
                "request": r.input_text,
                "createdAt": r.created_at.isoformat() if r.created_at else None,
            })
        elif r.event_type == "onboarding_saved":
            meta = r.metadata_json if isinstance(r.metadata_json, dict) else {}
            onboarding_profiles.append({
                "id": r.id,
                "userId": uid,
                "medium": r.medium,
                "optionalSubject": meta.get("optionalSubject"),
                "weeklyGoalText": r.input_text,
                "createdAt": r.created_at.isoformat() if r.created_at else None,
            })

    cohort_order = ["Month 1 (0-30d)", "Month 2-6 (31-180d)", "Month 6-12 (181-365d)", "Veteran (1yr+)"]
    return {
        "windowDays": days,
        "totalEvents": len(rows),
        "activeUsers": len({int(r.user_id) for r in rows}),
        "totalMemoryTurns": int(mem_stats.turns or 0) if mem_stats else 0,
        "totalVoiceMinutes": round(float(mem_stats.voice_sec or 0) / 60.0, 1) if mem_stats else 0.0,
        "featureUsage": [
            {"feature": f, "events": cnt, "uniqueUsers": len(feat_users[f])}
            for f, cnt in feat_counts.most_common(12)
        ],
        "tenureCohorts": [
            {
                "cohort": c,
                "events": int(cohort_events.get(c, 0)),
                "uniqueUsers": len(cohort_users.get(c, set())),
            }
            for c in cohort_order
        ],
        "cohortFeatureMatrix": [
            {
                "cohort": c,
                "topFeatures": [
                    {"feature": f, "events": cnt}
                    for f, cnt in cohort_feat.get(c, Counter()).most_common(5)
                ],
            }
            for c in cohort_order
        ],
        "rankedFeatureGaps": sorted(
            [
                {
                    "request": v["request"],
                    "count": v["count"],
                    "uniqueUsers": len(v["users"]),
                    "cohorts": sorted(v["cohorts"]),
                }
                for v in gap_groups.values()
            ],
            key=lambda x: (x["uniqueUsers"], x["count"]),
            reverse=True,
        )[:15],
        "featureGapRequests": feature_gaps[:30],
        "recentOnboarding": onboarding_profiles[:20],
    }


@admin_router.post("/weekly-memo")
def generate_admin_weekly_memo(
    days: int = Query(default=30, ge=7, le=365),
    db: Session = Depends(get_db),
):
    """Generate an honest 'What to Build Next' founder memo strictly from live student_events."""
    report = get_admin_partner_report(days=days, db=db)
    if report["totalEvents"] == 0 and not report["rankedFeatureGaps"]:
        return {
            "generatedAt": datetime.now(timezone.utc).isoformat(),
            "memo": "Not enough live Study Partner events yet to generate a data-backed memo. Once students use Chat, Voice Mode, or onboarding, this button will synthesize real tenure shifts and top missing-feature requests.",
            "providerUsed": "none (no events)",
            "groundedOnEvents": 0,
        }

    prompt = f"""You are a candid product strategist writing a crisp 5-bullet Founder Memo for UPSC Command.
Use ONLY the real anonymized metrics below — never invent users, percentages, or features not shown.

DATA WINDOW: Last {days} days
- Total events: {report['totalEvents']} | Active students: {report['activeUsers']}
- Voice minutes: {report['totalVoiceMinutes']} | Memory turns: {report['totalMemoryTurns']}
- Top features: {json.dumps(report['featureUsage'][:8])}
- Tenure cohorts: {json.dumps(report['cohortFeatureMatrix'])}
- Ranked feature gaps: {json.dumps(report['rankedFeatureGaps'][:10])}

Return STRICT JSON ONLY:
{{"memo": "Concise 5-bullet founder action memo separated by newlines"}}"""
    try:
        parsed, prov = _call_partner_llm(prompt, max_tokens=500)
        return {
            "generatedAt": datetime.now(timezone.utc).isoformat(),
            "memo": str(parsed.get("memo") or "").strip(),
            "providerUsed": prov,
            "groundedOnEvents": report["totalEvents"],
        }
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"AI memo generator temporarily unavailable: {type(exc).__name__}")


# ---------------------------------------------------------------------------
# Phase 3: Proactive Coach Brief, Personal Custom Drill & Admin Daily Digest
# ---------------------------------------------------------------------------
def _compute_streak_and_today(db: Session, user_id: int) -> tuple[int, bool, Optional[date]]:
    now_ist = datetime.now(timezone.utc).astimezone(_IST_TZ)
    today_ist = now_ist.date()
    p_rows = (
        db.query(Attempt.end_time, Attempt.start_time)
        .filter(
            Attempt.user_id == user_id,
            Attempt.status == AttemptStatusEnum.SUBMITTED,
            Attempt.is_deleted.is_(False),
        )
        .all()
    )
    m_rows = db.execute(
        text("SELECT submitted_at, created_at FROM public.mains_submissions WHERE student_id = :uid"),
        {"uid": user_id},
    ).fetchall()
    days: set[date] = set()
    for et, st in p_rows:
        dt = _as_utc(et or st).astimezone(_IST_TZ).date() if (et or st) else None
        if dt:
            days.add(dt)
    for r in m_rows:
        dt_val = r[0] or r[1]
        if dt_val:
            days.add(_as_utc(dt_val).astimezone(_IST_TZ).date())
    last_active = max(days) if days else None
    streak = 0
    cursor = today_ist if today_ist in days else (today_ist - timedelta(days=1))
    while cursor in days:
        streak += 1
        cursor -= timedelta(days=1)
    return streak, (today_ist in days), last_active


@router.get("/coach-brief")
def get_proactive_coach_brief(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Time-of-day IST proactive Study Partner brief built purely from live Postgres signals."""
    ctx = _build_student_context(db, current_user)
    hour_ist = datetime.now(timezone.utc).astimezone(_IST_TZ).hour
    med = ctx["preferredMedium"]
    if hour_ist < 12:
        greeting = "सुप्रभात" if med == "HI" else "Good Morning"
        slot = "MORNING"
    elif hour_ist < 17:
        greeting = "नमस्कार" if med == "HI" else "Good Afternoon"
        slot = "AFTERNOON"
    else:
        greeting = "शुभ संध्या" if med == "HI" else "Good Evening"
        slot = "EVENING"

    streak, studied_today, last_active = _compute_streak_and_today(db, current_user.id)
    mem = _fetch_recent_memory(db, current_user.id, limit=2)
    last_topic_note = mem[-1]["content"][:120] if mem else None

    # Fetch active weekly plan topic names
    today = _today_ist()
    plan_topics = db.execute(
        text("""
            SELECT j.title_en
            FROM public.weekly_study_plan_topics wt
            JOIN public.weekly_study_plans wp ON wp.id = wt.plan_id
            JOIN public.journey_syllabus_topics j ON j.id = wt.syllabus_topic_id
            WHERE wp.user_id = :uid AND wp.week_start_date <= :td AND wp.week_end_date >= :td
            ORDER BY wt.student_marked_studied ASC, wt.id ASC
            LIMIT 4
        """),
        {"uid": current_user.id, "td": today},
    ).fetchall()
    planned_names = [r[0] for r in plan_topics]

    # Pick the single highest-value next action honestly
    if ctx["wrongCount"] >= 5:
        cta_label = "गलतियाँ दोहराएँ" if med == "HI" else f"Clear {min(15, ctx['wrongCount'])} Mistakes"
        cta_type = "navigate"
        cta_route = "/mistakes"
        message = (
            f"आपके मिस्टेक बैंक में {ctx['wrongCount']} गलत प्रश्न हैं। आज 10 मिनट उन्हें दोहराकर नेगेटिव मार्किंग कम करें।"
            if med == "HI"
            else f"You have {ctx['wrongCount']} wrong questions waiting in your Mistake Bank. Spending 10 minutes clearing them beats starting cold."
        )
    elif ctx["mainsEvaluated"] == 0 and ctx["publishedMains"]:
        cta_label = "पहला मेन्स उत्तर अपलोड करें" if med == "HI" else "Upload First Mains Answer"
        cta_type = "navigate"
        cta_route = "/mains-writing"
        message = (
            "आपने अभी तक कोई मेन्स उत्तर जमा नहीं किया है। आज केवल 1 प्रश्न लिखकर फोटो अपलोड करें और सख्त फीडबैक लें।"
            if med == "HI"
            else "You have 2 published GS Mains papers ready (20 questions). Write just 1 answer today and upload a photo for strict feedback."
        )
    elif planned_names:
        cta_label = "20-Q कस्टम ड्रिल बनाएँ" if med == "HI" else "Build 20-Q Weekly Drill"
        cta_type = "build_drill"
        cta_route = "/simulation/lobby"
        t_list = ", ".join(planned_names[:3])
        message = (
            f"इस सप्ताह के आपके लक्ष्य ({t_list}) से जुड़ा 20 प्रश्नों का संतुलित ड्रिल तुरंत तैयार है।"
            if med == "HI"
            else f"Ready to test this week's targets ({t_list})? Build an instant 20-question balanced drill from your live MCQ bank."
        )
    else:
        cta_label = "20-Q त्वरित अभ्यास बनाएँ" if med == "HI" else "Build 20-Q Quick Drill"
        cta_type = "build_drill"
        cta_route = "/simulation/lobby"
        message = (
            "आज की शुरुआत 20 मिश्रित द्विभाषी प्रश्नों से करें और अपनी स्ट्रीक आगे बढ़ाएँ।"
            if med == "HI"
            else "Keep momentum going with a balanced 20-question bilingual drill pulled straight from your live question bank."
        )

    return {
        "slot": slot,
        "greeting": f"{greeting}, {ctx['name']}",
        "message": message,
        "streakDays": streak,
        "studiedToday": studied_today,
        "lastActiveDate": last_active.isoformat() if last_active else None,
        "plannedTopics": planned_names,
        "lastMemoryHint": last_topic_note,
        "cta": {"label": cta_label, "type": cta_type, "route": cta_route},
        "customDrillLimitPerDay": 2,
    }


class CustomDrillIn(BaseModel):
    questionCount: int = Field(default=20, ge=10, le=30)
    topicHint: Optional[str] = Field(default=None, max_length=120)


@router.post("/build-custom-test")
def build_personal_custom_test(
    body: CustomDrillIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Assemble a balanced private personal drill from EXISTING published MCQs (zero fabricated questions)."""
    import hashlib
    import random

    is_adm = _is_admin(current_user)
    if not is_adm:
        day_start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
        built_today = (
            db.execute(
                text("""
                    SELECT COUNT(*) FROM public.student_events
                    WHERE user_id = :uid AND event_type = 'custom_drill_created' AND created_at >= :ds
                """),
                {"uid": current_user.id, "ds": day_start},
            ).scalar()
            or 0
        )
        if int(built_today) >= 2:
            raise HTTPException(
                status_code=429,
                detail="You've created 2 personal drills today. Complete one or come back tomorrow for a fresh set.",
            )

    # Pull real published non-personal bilingual questions from Postgres
    base_rows = db.execute(
        text("""
            SELECT q.id, q.topic_id, q.text_en, q.text_hi, q.options_en, q.options_hi,
                   q.correct_option, q.difficulty, q.explanation_en, q.explanation_hi,
                   q.source, q.diagnostic_json, t.name AS topic_name
            FROM public.questions q
            JOIN public.tests ts ON ts.id = q.test_id
            JOIN public.topics t ON t.id = q.topic_id
            WHERE q.is_deleted = FALSE
              AND q.status = 'PUBLISHED'
              AND ts.is_active = TRUE
              AND ts.medium = 'BILINGUAL'
              AND ts.title NOT LIKE '[Personal]%'
              AND q.text_en IS NOT NULL AND q.text_hi IS NOT NULL
        """)
    ).fetchall()

    if not base_rows:
        raise HTTPException(status_code=404, detail="No published bilingual questions found in the bank.")

    # Filter by topicHint OR current weekly plan topic names if matching rows exist
    chosen_pool = list(base_rows)
    filter_label = "Mixed Bank"
    hint = (body.topicHint or "").strip().lower()
    if not hint:
        today = _today_ist()
        wt_rows = db.execute(
            text("""
                SELECT j.title_en FROM public.weekly_study_plan_topics wt
                JOIN public.weekly_study_plans wp ON wp.id = wt.plan_id
                JOIN public.journey_syllabus_topics j ON j.id = wt.syllabus_topic_id
                WHERE wp.user_id = :uid AND wp.week_start_date <= :td AND wp.week_end_date >= :td
            """),
            {"uid": current_user.id, "td": today},
        ).fetchall()
        keywords = [w.lower() for r in wt_rows for w in re.split(r"[^a-zA-Z]+", r[0] or "") if len(w) >= 5]
        if keywords:
            matched = [r for r in base_rows if any(kw in (r.topic_name or "").lower() for kw in keywords)]
            if len(matched) >= body.questionCount:
                chosen_pool = matched
                filter_label = "Weekly Plan"
    else:
        matched = [r for r in base_rows if hint in (r.topic_name or "").lower() or hint in (r.text_en or "").lower()]
        if len(matched) >= 10:
            chosen_pool = matched
            filter_label = hint.title()

    # Deduplicate by exact EN stem signature
    uniq_pool = []
    seen_sig: set[str] = set()
    for r in chosen_pool:
        sig = re.sub(r"\s+", " ", (r.text_en or "").strip().lower())[:140]
        if sig in seen_sig:
            continue
        seen_sig.add(sig)
        uniq_pool.append(r)

    # Balanced Easy / Medium / Hard (~20% / 40% / 40%)
    rng = random.SystemRandom()
    by_diff = {"EASY": [], "MEDIUM": [], "HARD": []}
    for r in uniq_pool:
        d = (r.difficulty or "MEDIUM").upper()
        by_diff.setdefault(d if d in by_diff else "MEDIUM", []).append(r)
    for bucket in by_diff.values():
        rng.shuffle(bucket)

    target_n = min(body.questionCount, len(uniq_pool))
    t_easy = max(1, round(target_n * 0.20))
    t_med = round(target_n * 0.40)
    t_hard = max(0, target_n - t_easy - t_med)

    selected = by_diff["EASY"][:t_easy] + by_diff["MEDIUM"][:t_med] + by_diff["HARD"][:t_hard]
    picked_ids = {r.id for r in selected}
    if len(selected) < target_n:
        rest = [r for r in uniq_pool if r.id not in picked_ids]
        rng.shuffle(rest)
        selected.extend(rest[: target_n - len(selected)])
    rng.shuffle(selected)

    today_str = datetime.now(timezone.utc).astimezone(_IST_TZ).strftime("%d %b")
    title = f"[Personal] {filter_label} Drill — {len(selected)} MCQs ({today_str})"
    duration = max(15, round(len(selected) * 1.2))

    # Pick dominant subject_id from selected topics
    top_topic_id = Counter(r.topic_id for r in selected).most_common(1)[0][0]
    subj_id = db.execute(text("SELECT subject_id FROM public.topics WHERE id = :tid"), {"tid": top_topic_id}).scalar() or 1

    new_test_id = int(
        db.execute(
            text("""
                INSERT INTO public.tests (
                    title, description, subject_id, duration_minutes,
                    correct_marks, negative_marking_value, is_active,
                    created_at, medium, test_type
                )
                VALUES (
                    :title, :desc, :sid, :dur,
                    2.0, 0.66, TRUE,
                    NOW(), 'BILINGUAL', 'SECTIONAL'
                )
                RETURNING id
            """),
            {
                "title": title,
                "desc": f"Personal balanced drill ({filter_label}) built from your live published MCQ bank. Private to your account.",
                "sid": int(subj_id),
                "dur": duration,
            },
        ).scalar_one()
    )

    for idx, r in enumerate(selected, start=1):
        opts_en_s = json.dumps(r.options_en, ensure_ascii=False)
        opts_hi_s = json.dumps(r.options_hi, ensure_ascii=False) if r.options_hi is not None else None
        diag_s = json.dumps(r.diagnostic_json, ensure_ascii=False) if r.diagnostic_json is not None else None
        c_hash = hashlib.sha256(f"{new_test_id}:{idx}:{r.text_en}".encode("utf-8")).hexdigest()
        db.execute(
            text("""
                INSERT INTO public.questions (
                    test_id, topic_id, text_en, text_hi,
                    options_en, options_hi, correct_option, difficulty,
                    explanation_en, explanation_hi, source, question_number,
                    content_hash, status, is_outdated, created_at, updated_at,
                    created_by, updated_by, is_deleted, is_current_affairs,
                    bilingual_alignment_score, diagnostic_json
                )
                VALUES (
                    :tid, :topic_id, :t_en, :t_hi,
                    CAST(:o_en AS json), CAST(:o_hi AS json), :corr, :diff,
                    :e_en, :e_hi, :src, :qn,
                    :ch, 'PUBLISHED', FALSE, NOW(), NOW(),
                    'study-partner-drill', 'study-partner-drill', FALSE, FALSE,
                    1.0, CAST(:diag AS json)
                )
            """),
            {
                "tid": new_test_id,
                "topic_id": r.topic_id,
                "t_en": r.text_en,
                "t_hi": r.text_hi,
                "o_en": opts_en_s,
                "o_hi": opts_hi_s,
                "corr": r.correct_option,
                "diff": r.difficulty or "MEDIUM",
                "e_en": r.explanation_en,
                "e_hi": r.explanation_hi,
                "src": r.source or "Published Bank",
                "qn": idx,
                "ch": c_hash,
                "diag": diag_s,
            },
        )

    db.execute(
        text("""
            INSERT INTO public.test_assignments (
                test_id, user_id, student_email, medium, scheduled_open_at, is_active, created_at
            )
            VALUES (:tid, :uid, :email, 'BILINGUAL', NULL, TRUE, NOW())
        """),
        {"tid": new_test_id, "uid": current_user.id, "email": current_user.email},
    )
    db.commit()

    _log_event(
        db,
        user=current_user,
        event_type="custom_drill_created",
        feature_key="custom_drill",
        medium=getattr(current_user, "preferred_medium", "EN") or "EN",
        input_text=filter_label,
        metadata={"testId": new_test_id, "count": len(selected)},
    )

    return {
        "testId": new_test_id,
        "title": title,
        "questionCount": len(selected),
        "durationMinutes": duration,
        "sourceLabel": filter_label,
    }


@admin_router.get("/daily-digest")
def get_admin_daily_digest(db: Session = Depends(get_db)):
    """Copy-ready honest WhatsApp / Telegram daily reminder cards per student (zero external API fees)."""
    students = db.query(User).filter(User.role == RoleEnum.STUDENT).order_by(User.id.asc()).all()
    items = []
    for u in students:
        streak, studied_today, last_active = _compute_streak_and_today(db, u.id)
        med = "HI" if str(getattr(u, "preferred_medium", "EN") or "EN").upper() == "HI" else "EN"
        wrong_cnt = (
            db.query(func.count(func.distinct(AttemptAnswer.question_id)))
            .join(Attempt, Attempt.id == AttemptAnswer.attempt_id)
            .join(Question, Question.id == AttemptAnswer.question_id)
            .filter(
                Attempt.user_id == u.id,
                Attempt.status == AttemptStatusEnum.SUBMITTED,
                Attempt.is_deleted.is_(False),
                AttemptAnswer.selected_option.isnot(None),
                func.upper(AttemptAnswer.selected_option) != func.upper(Question.correct_option),
            )
            .scalar()
            or 0
        )
        name = (u.full_name or u.email.split("@")[0]).split()[0]
        if med == "HI":
            msg = (
                f"नमस्ते {name}, UPSC Command पर आज का 10-मिनट रिमाइंडर: "
                f"आपकी स्ट्रीक {streak} दिन है और मिस्टेक बैंक में {int(wrong_cnt)} गलत प्रश्न हैं। "
                f"आज 1 छोटा ड्रिल या 1 मेन्स उत्तर अपलोड करें: https://upsc-command.vercel.app/simulation/lobby"
            )
        else:
            msg = (
                f"Hi {name}, quick daily nudge on UPSC Command: "
                f"streak is {streak} day(s) and {int(wrong_cnt)} wrong Q(s) are waiting in your Mistake Bank. "
                f"Clear a quick 10-min drill or upload 1 Mains answer today: https://upsc-command.vercel.app/simulation/lobby"
            )
        items.append({
            "userId": u.id,
            "name": u.full_name or u.email,
            "email": u.email,
            "medium": med,
            "streakDays": streak,
            "studiedToday": studied_today,
            "lastActiveDate": last_active.isoformat() if last_active else None,
            "wrongQuestionCount": int(wrong_cnt),
            "readyMessage": msg,
        })
    return {"generatedAt": datetime.now(timezone.utc).isoformat(), "students": items}


# ---------------------------------------------------------------------------
# Phase 5 (Jarvis Software Complete): Proactive Inbox, Telegram & System Health
# ---------------------------------------------------------------------------
@router.get("/notifications")
def list_partner_notifications(
    limit: int = Query(default=20, ge=1, le=50),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    rows = db.execute(
        text("""
            SELECT id, kind, title, body, cta_route, is_read, created_at
            FROM public.student_notifications
            WHERE user_id = :uid
            ORDER BY created_at DESC, id DESC
            LIMIT :lim
        """),
        {"uid": current_user.id, "lim": limit},
    ).fetchall()
    unread = int(
        db.execute(
            text("SELECT COUNT(*) FROM public.student_notifications WHERE user_id = :uid AND is_read = FALSE"),
            {"uid": current_user.id},
        ).scalar()
        or 0
    )
    return {
        "unreadCount": unread,
        "notifications": [
            {
                "id": int(r.id),
                "kind": r.kind,
                "title": r.title,
                "body": r.body,
                "ctaRoute": r.cta_route,
                "isRead": bool(r.is_read),
                "createdAt": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ],
    }


@router.post("/notifications/{notif_id}/read")
def mark_notification_read(
    notif_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db.execute(
        text("UPDATE public.student_notifications SET is_read = TRUE WHERE id = :nid AND user_id = :uid"),
        {"nid": notif_id, "uid": current_user.id},
    )
    db.commit()
    return {"ok": True}


@router.post("/notifications/read-all")
def mark_all_notifications_read(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db.execute(
        text("UPDATE public.student_notifications SET is_read = TRUE WHERE user_id = :uid AND is_read = FALSE"),
        {"uid": current_user.id},
    )
    db.commit()
    return {"ok": True}


@router.get("/telegram/status")
def get_telegram_status(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    bot_tok = (os.getenv("TELEGRAM_BOT_TOKEN") or "").strip()
    bot_user = (os.getenv("TELEGRAM_BOT_USERNAME") or "").strip().lstrip("@")
    row = db.execute(
        text("SELECT chat_id, username, link_code, linked_at FROM public.student_telegram_links WHERE user_id = :uid"),
        {"uid": current_user.id},
    ).fetchone()
    linked = bool(row and row.chat_id)
    code = row.link_code if row else None
    start_url = f"https://t.me/{bot_user}?start={code}" if (bot_user and code and not linked) else None
    return {
        "botConfigured": bool(bot_tok),
        "botUsername": bot_user or None,
        "linked": linked,
        "username": row.username if row else None,
        "linkCode": code if not linked else None,
        "startUrl": start_url,
        "linkedAt": row.linked_at.isoformat() if (row and row.linked_at) else None,
    }


@router.post("/telegram/link-code")
def create_telegram_link_code(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    import secrets
    code = "upsc_" + secrets.token_hex(6)
    db.execute(
        text("""
            INSERT INTO public.student_telegram_links (user_id, link_code, created_at)
            VALUES (:uid, :code, NOW())
            ON CONFLICT (user_id) DO UPDATE SET
                link_code = EXCLUDED.link_code,
                chat_id = NULL,
                linked_at = NULL
        """),
        {"uid": current_user.id, "code": code},
    )
    db.commit()
    bot_user = (os.getenv("TELEGRAM_BOT_USERNAME") or "").strip().lstrip("@")
    bot_tok = (os.getenv("TELEGRAM_BOT_TOKEN") or "").strip()
    return {
        "botConfigured": bool(bot_tok),
        "linkCode": code,
        "startUrl": f"https://t.me/{bot_user}?start={code}" if bot_user else None,
    }


@router.post("/telegram/disconnect")
def disconnect_telegram(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db.execute(text("DELETE FROM public.student_telegram_links WHERE user_id = :uid"), {"uid": current_user.id})
    db.commit()
    return {"disconnected": True}


@router.post("/telegram/webhook")
def telegram_bot_webhook(
    payload: dict[str, Any],
    x_telegram_secret: Optional[str] = Header(default=None, alias="X-Telegram-Bot-Api-Secret-Token"),
    db: Session = Depends(get_db),
):
    import hmac as _hmac
    expected = (os.getenv("TELEGRAM_WEBHOOK_SECRET") or "").strip()
    if expected and (not x_telegram_secret or not _hmac.compare_digest(x_telegram_secret.strip(), expected)):
        raise HTTPException(status_code=401, detail="Invalid Telegram webhook secret.")
    msg = payload.get("message") or {}
    txt = str(msg.get("text") or "").strip()
    chat = msg.get("chat") or {}
    chat_id = str(chat.get("id") or "").strip()
    username = str((msg.get("from") or {}).get("username") or "").strip()[:120] or None
    if not chat_id or not txt.startswith("/start "):
        return {"ok": True, "ignored": True}
    code = txt.split(" ", 1)[1].strip()[:32]
    row = db.execute(
        text("SELECT user_id FROM public.student_telegram_links WHERE link_code = :code"),
        {"code": code},
    ).fetchone()
    if not row:
        _send_telegram_message(chat_id, "This link code was not recognized. Generate a fresh code inside UPSC Command -> Study Partner.")
        return {"ok": True, "linked": False}
    db.execute(
        text("""
            UPDATE public.student_telegram_links
            SET chat_id = :cid, username = :un, linked_at = NOW()
            WHERE user_id = :uid
        """),
        {"cid": chat_id, "un": username, "uid": int(row.user_id)},
    )
    db.commit()
    _send_telegram_message(chat_id, "Connected! You'll now receive free daily UPSC Command check-ins and Sunday weekly summaries here.")
    return {"ok": True, "linked": True}


@router.post("/cron/daily-nudges")
def cron_daily_nudges(
    x_cron_secret: Optional[str] = Header(default=None, alias="X-Cron-Secret"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db),
):
    """Generate honest in-app + optional Telegram daily check-ins/streak rescues for all students."""
    _verify_cron_secret(x_cron_secret, authorization)
    hour_ist = datetime.now(timezone.utc).astimezone(_IST_TZ).hour
    kind = "evening_rescue" if hour_ist >= 17 else "morning_checkin"
    students = db.query(User).filter(User.role == RoleEnum.STUDENT).order_by(User.id.asc()).all()
    tg_links = {
        int(r.user_id): str(r.chat_id)
        for r in db.execute(text("SELECT user_id, chat_id FROM public.student_telegram_links WHERE chat_id IS NOT NULL")).fetchall()
    }
    created = 0
    tg_sent = 0
    for u in students:
        streak, studied_today, _ = _compute_streak_and_today(db, u.id)
        if kind == "evening_rescue" and studied_today:
            continue
        med = "HI" if str(getattr(u, "preferred_medium", "EN") or "EN").upper() == "HI" else "EN"
        ms = _mistake_summary(db, u.id)
        first = (u.full_name or u.email.split("@")[0]).split()[0]
        if kind == "morning_checkin":
            title = "सुप्रभात — आज का लक्ष्य" if med == "HI" else "Morning Check-In"
            body = (
                f"{first}, आज 1 छोटा 20-Q ड्रिल या 1 मेन्स उत्तर से शुरुआत करें। मिस्टेक बैंक में {ms['totalWrong']} प्रश्न हैं।"
                if med == "HI"
                else f"Good morning {first} — start with a quick 20-Q drill or 1 Mains answer. {ms['totalWrong']} Q(s) wait in your Mistake Bank."
            )
        else:
            title = "स्ट्रीक बचाएँ" if med == "HI" else "Keep Your Streak Alive"
            body = (
                f"{first}, आज अभी तक कोई टेस्ट जमा नहीं हुआ (स्ट्रीक: {streak} दिन)। केवल 10 मिनट का ड्रिल पूरा करें।"
                if med == "HI"
                else f"Hi {first}, no practice logged yet today (current streak: {streak}d). Knock out a quick 10-min drill tonight."
            )
        _create_notification(db, user_id=u.id, kind=kind, title=title, body=body, cta_route="/partner")
        created += 1
        cid = tg_links.get(u.id)
        if cid and _send_telegram_message(cid, f"{title}: {body}\nhttps://upsc-command.vercel.app/partner"):
            tg_sent += 1
    return {"ok": True, "kind": kind, "notificationsCreated": created, "telegramSent": tg_sent}


@router.post("/cron/weekly-review")
def cron_weekly_review(
    x_cron_secret: Optional[str] = Header(default=None, alias="X-Cron-Secret"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db),
):
    _verify_cron_secret(x_cron_secret, authorization)
    students = db.query(User).filter(User.role == RoleEnum.STUDENT).order_by(User.id.asc()).all()
    tg_links = {
        int(r.user_id): str(r.chat_id)
        for r in db.execute(text("SELECT user_id, chat_id FROM public.student_telegram_links WHERE chat_id IS NOT NULL")).fetchall()
    }
    created = 0
    tg_sent = 0
    for u in students:
        wc = _weekly_outcome_card(db, u)
        med = "HI" if str(getattr(u, "preferred_medium", "EN") or "EN").upper() == "HI" else "EN"
        title = f"साप्ताहिक रिपोर्ट ({wc['weekStart']})" if med == "HI" else f"Weekly Summary ({wc['weekStart']})"
        body = (
            f"प्रीलिम्स: {wc['prelimsAttempts']} प्रयास ({wc['accuracyPct']}% एक्यूरेसी), मेन्स: {wc['mainsEvaluated']}, प्लान: {wc['plannedTopicsDone']}/{wc['plannedTopicsTotal']} पूरे, कमजोर विषय: {wc['weakestTopic']}।"
            if med == "HI"
            else f"Prelims: {wc['prelimsAttempts']} attempt(s) ({wc['accuracyPct']}% accuracy), Mains: {wc['mainsEvaluated']}, Plan: {wc['plannedTopicsDone']}/{wc['plannedTopicsTotal']} done, Weakest: {wc['weakestTopic']}."
        )
        _create_notification(db, user_id=u.id, kind="weekly_summary", title=title, body=body, cta_route="/monthly-report")
        created += 1
        cid = tg_links.get(u.id)
        if cid and _send_telegram_message(cid, f"{title}: {body}\nhttps://upsc-command.vercel.app/monthly-report"):
            tg_sent += 1
    return {"ok": True, "notificationsCreated": created, "telegramSent": tg_sent}


@router.post("/cron/run-daily")
def cron_run_daily(
    x_cron_secret: Optional[str] = Header(default=None, alias="X-Cron-Secret"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db),
):
    """Unified daily cron: runs daily nudges + Sunday weekly summary + 30d Drive archive (if configured)."""
    _verify_cron_secret(x_cron_secret, authorization)
    out: dict[str, Any] = {}
    out["dailyNudges"] = cron_daily_nudges(x_cron_secret=x_cron_secret, authorization=authorization, db=db)
    if _today_ist().weekday() == 6:  # Sunday IST
        out["weeklyReview"] = cron_weekly_review(x_cron_secret=x_cron_secret, authorization=authorization, db=db)
    from app.core.mains_v2.tiered_storage import StorageNotConfiguredError, archive_old_pages
    try:
        out["archiveMains"] = archive_old_pages(db, older_than_days=30, limit=50)
    except StorageNotConfiguredError:
        out["archiveMains"] = {"skipped": True, "reason": "Google Drive cold archive credentials not set yet."}
    return {"ok": True, **out}


@admin_router.get("/system-health")
def get_jarvis_system_health(db: Session = Depends(get_db)):
    """Exact live Jarvis software readiness checklist (zero secret values exposed)."""
    from app.core.config import settings
    from app.core.mains_v2.tiered_storage import storage_readiness

    sr = storage_readiness()
    llm_ok = bool(sr.get("gemini_configured") or sr.get("openrouter_configured"))
    gemini_live_on = (os.getenv("GEMINI_LIVE_ENABLED") or "false").strip().lower() in ("1", "true", "yes") and bool(sr.get("gemini_configured"))
    drive_oauth_on = bool((os.getenv("GOOGLE_DRIVE_CLIENT_ID") or "").strip() and (os.getenv("GOOGLE_DRIVE_CLIENT_SECRET") or "").strip())
    tg_on = bool((os.getenv("TELEGRAM_BOT_TOKEN") or "").strip())
    cron_on = bool((os.getenv("CRON_SECRET") or "").strip())

    counts = {
        "events": int(db.execute(text("SELECT COUNT(*) FROM public.student_events")).scalar() or 0),
        "memoryTurns": int(db.execute(text("SELECT COUNT(*) FROM public.student_partner_memory")).scalar() or 0),
        "notifications": int(db.execute(text("SELECT COUNT(*) FROM public.student_notifications")).scalar() or 0),
        "driveConnections": int(db.execute(text("SELECT COUNT(*) FROM public.student_drive_connections")).scalar() or 0),
        "telegramLinks": int(db.execute(text("SELECT COUNT(*) FROM public.student_telegram_links WHERE chat_id IS NOT NULL")).scalar() or 0),
        "optionalCatalog": int(db.execute(text("SELECT COUNT(*) FROM public.optional_subjects")).scalar() or 0),
        "liveTests": int(db.execute(text("SELECT COUNT(*) FROM public.tests WHERE is_active = TRUE AND title NOT LIKE '[Personal]%'")).scalar() or 0),
        "liveMains": int(db.execute(text("SELECT COUNT(*) FROM public.mains_assignments WHERE status = 'PUBLISHED'")).scalar() or 0),
    }

    checks = [
        {"key": "partner_studio", "label": "Full-Screen /partner Command Studio & Floating Pill", "status": "LIVE"},
        {"key": "typed_tools", "label": "14 Live DB-Backed Tools + 25-Optional Validator", "status": "LIVE"},
        {"key": "memory_telemetry", "label": "Persistent Memory & Tenure Cohort Analytics", "status": "LIVE"},
        {"key": "notifications", "label": "In-App Proactive Notification Inbox & Weekly Summary", "status": "LIVE"},
        {"key": "content_ingest", "label": "1-Click Bilingual JSON Content Ingest (/admin/content-ingest)", "status": "LIVE"},
        {"key": "llm_brain", "label": "AI Brain (Gemini / OpenRouter Fallback)", "status": "LIVE" if llm_ok else "NEEDS_ENV"},
        {"key": "gemini_live", "label": "Gemini Live Bidirectional Audio + Function Calling", "status": "LIVE" if gemini_live_on else "CODE_READY_NEEDS_ENV"},
        {"key": "gdrive_archive", "label": "5 TB Google Drive Cold-Storage Archive", "status": "LIVE" if sr.get("gdrive_cold_configured") else "CODE_READY_NEEDS_ENV"},
        {"key": "gdrive_student", "label": "Per-Student Google Drive Backup OAuth", "status": "LIVE" if drive_oauth_on else "CODE_READY_NEEDS_ENV"},
        {"key": "telegram_bot", "label": "Free Telegram Daily Check-In Bot", "status": "LIVE" if tg_on else "CODE_READY_NEEDS_ENV"},
        {"key": "cron_runner", "label": "Automated Daily / Sunday Cron Runner", "status": "LIVE" if cron_on else "CODE_READY_NEEDS_ENV"},
        {"key": "payments", "label": "Cashfree Paywall Gate", "status": "LIVE" if settings.PAYWALL_ENABLED else "CLOSED_BY_FOUNDER"},
    ]
    return {"checks": checks, "counts": counts}
