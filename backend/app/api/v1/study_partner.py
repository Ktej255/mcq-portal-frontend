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

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, text
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_admin, get_current_user, resolve_access
from app.core.mains_v2.models import MainsAssignment, MainsEvaluation
from app.db.session import get_db
from app.models.domain import Attempt, AttemptAnswer, AttemptStatusEnum, Question, RoleEnum, Test, User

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

    today = date.today()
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


def _build_student_context(db: Session, user: User) -> dict[str, Any]:
    tests = (
        db.query(Test.id, Test.title, Test.medium, Test.test_type, Test.duration_minutes)
        .filter(Test.is_active == True)
        .order_by(Test.id.asc())
        .all()
    )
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
        "liveWebSocketReady": False,  # Honest flag: browser continuous voice is active; paid Gemini Live WS not yet enabled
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
    opt = (body.optionalSubject or "").strip()[:120] or None
    current_user.preferred_medium = med
    if opt is not None:
        current_user.optional_subject = opt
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

ALLOWED ROUTES for navigate:
/simulation/lobby, /mistakes, /mains-writing, /journey, /history, /monthly-report

{lang_instr}
{style_instr}

STUDENT SAID:
{body.message.strip()}

Return STRICT JSON ONLY (no markdown):
{{
  "reply": "Short helpful response",
  "feature_key": "assigned_mcqs | mistakes | mains_writing | journey | reports | monthly_report | preferences | productivity | feature_gap",
  "action": {{
    "type": "none | navigate | start_test | open_mains | update_preferences | add_weekly_topic | log_feature_gap",
    "route": null,
    "testId": null,
    "assignmentId": null,
    "preferredMedium": null,
    "optionalSubject": null,
    "topicQuery": null,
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
    elif atype == "update_preferences":
        pm = raw_action.get("preferredMedium")
        opt = raw_action.get("optionalSubject")
        changed = False
        if isinstance(pm, str) and pm.strip().upper() in ("EN", "HI"):
            current_user.preferred_medium = pm.strip().upper()
            changed = True
        if isinstance(opt, str) and opt.strip():
            current_user.optional_subject = opt.strip()[:120]
            changed = True
        if changed:
            db.commit()
            safe_action = {
                "type": "update_preferences",
                "preferredMedium": current_user.preferred_medium,
                "optionalSubject": current_user.optional_subject,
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
    feature_gaps: list[dict[str, Any]] = []
    onboarding_profiles: list[dict[str, Any]] = []

    for r in rows:
        uid = int(r.user_id)
        td = int(r.tenure_days or 0)
        cohort = _cohort_label(td)
        cohort_events[cohort] += 1
        cohort_users.setdefault(cohort, set()).add(uid)

        feat_counts[r.feature_key] += 1
        feat_users.setdefault(r.feature_key, set()).add(uid)

        if r.event_type == "feature_gap_request" and r.input_text:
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
        "featureGapRequests": feature_gaps[:30],
        "recentOnboarding": onboarding_profiles[:20],
    }
