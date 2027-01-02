"""Multimodal Vision Evaluator & Bulk Page Sorter for Mains Phase 2 (v2).

Free-tier friendly design:
- Sends ALL pages of ONE answer together in a single multimodal API call
  (10 answers = 10 calls total instead of 30+).
- Primary: Gemini Flash (auto-discovers live `generateContent` flash models
  via `/v1beta/models`, falling back through a ranked list so deprecated slugs
  never cause a permanent 404).
- Fallback: OpenRouter Free Vision (cycles through live verified free vision
  models — Gemma 4 31B, Nemotron 3.5 Super VL, Gemma 4 26B, Particle-1, etc. —
  with automatic JPEG resize fallback if a free endpoint rejects payload size).
- Never fabricates fake scores: raises `EvaluatorUnavailableError` when no
  provider succeeds so the API safely keeps the student's pages queued.
- Recursive Feedback Memory: injects recent confirmed admin/student feedback
  events (calibration anchors, OCR misreads, sort traps) into future prompts.

Uses `httpx` + `Pillow` — zero new pip dependencies required.
"""
from __future__ import annotations

import base64
import io
import json
import logging
import os
import re
import time
from typing import Any, Optional

import httpx
from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)

EVAL_PROMPT_VERSION = "v1.3"
_DEFAULT_GEMINI_CANDIDATES = [
    "gemini-flash-lite-latest",
    "gemini-flash-latest",
    "gemini-3.5-flash",
    "gemini-3.0-flash",
    "gemini-3.8-flash",
]
_DEFAULT_OPENROUTER_VISION_MODELS = [
    "google/gemma-4-31b-it:free",
    "nvidia/nemotron-3.5-super-vl:free",
    "google/gemma-4-26b-a4b-it:free",
    "particle-ai/particle-1:free",
    "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
    "openrouter/free",
]

# Simple process-local caches so we don't list models or retry slow ones on every call
_GEMINI_MODELS_CACHE: tuple[float, list[str]] = (0.0, [])
_OR_MODELS_CACHE: tuple[float, list[str]] = (0.0, [])
_LAST_GOOD_GEMINI_MODEL: Optional[str] = None


class EvaluatorUnavailableError(RuntimeError):
    """Raised when both Gemini and OpenRouter fail or are unconfigured."""


def _gemini_key() -> str:
    return (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip()


def _openrouter_key() -> str:
    return (os.getenv("OPENROUTER_API_KEY") or "").strip()


def _extract_json(raw: str) -> dict[str, Any]:
    text = (raw or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        parsed = json.loads(text[start : end + 1])
        if isinstance(parsed, dict):
            return parsed
    raise ValueError("Model response did not contain valid JSON object.")


def _downscale_images(images: list[tuple[bytes, str]], *, max_dim: int = 1024, quality: int = 72) -> list[tuple[bytes, str]]:
    """Shrink images safely if a free-tier endpoint rejects a large multi-page payload."""
    try:
        from PIL import Image
    except Exception:
        return images

    out: list[tuple[bytes, str]] = []
    for raw, mime in images:
        try:
            im = Image.open(io.BytesIO(raw)).convert("RGB")
            w, h = im.size
            if w > max_dim or h > max_dim:
                if w >= h:
                    nh = max(1, int(round((h * max_dim) / w)))
                    nw = max_dim
                else:
                    nw = max(1, int(round((w * max_dim) / h)))
                    nh = max_dim
                im = im.resize((nw, nh))
            buf = io.BytesIO()
            im.save(buf, format="JPEG", quality=quality, optimize=True)
            out.append((buf.getvalue(), "image/jpeg"))
        except Exception:
            out.append((raw, mime))
    return out


def _safe_err_detail(resp: httpx.Response) -> str:
    """Extract concise non-secret error message from API response."""
    try:
        body = resp.json()
        err = body.get("error")
        if isinstance(err, dict):
            msg = str(err.get("message") or err.get("code") or "").strip()
        elif isinstance(err, str):
            msg = err.strip()
        else:
            msg = ""
        if msg:
            return f"HTTP {resp.status_code}: {msg[:110]}"
    except Exception:
        pass
    return f"HTTP {resp.status_code}"


def _discover_gemini_models(key: str) -> list[str]:
    """Query `/v1beta/models` once/hour to find active flash models for this key."""
    global _GEMINI_MODELS_CACHE
    explicit = (os.getenv("GEMINI_MAINS_MODEL") or "").strip()
    now = time.time()
    cached_at, cached = _GEMINI_MODELS_CACHE
    if now - cached_at < 3600 and cached:
        return ([explicit] + [m for m in cached if m != explicit]) if explicit else cached

    discovered: list[str] = []
    try:
        with httpx.Client(timeout=10.0) as client:
            resp = client.get(
                "https://generativelanguage.googleapis.com/v1beta/models",
                headers={"x-goog-api-key": key},
            )
        if resp.status_code == 200:
            models = resp.json().get("models") or []
            for m in models:
                if not isinstance(m, dict):
                    continue
                methods = m.get("supportedGenerationMethods") or []
                if "generateContent" not in methods:
                    continue
                name = str(m.get("name") or "").replace("models/", "").strip()
                if not name:
                    continue
                low = name.lower()
                if "flash" in low and not any(x in low for x in ("tts", "audio", "image", "embedding", "live", "thinking-exp")):
                    discovered.append(name)
            # Put proven fast alias first (4/4 live evals succeeded on gemini-flash-lite-latest;
            # gemini-flash-latest frequently stalled past 30-60s).
            preferred = [n for n in ("gemini-flash-lite-latest", "gemini-flash-latest") if n in discovered]
            skip_legacy = {"gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash", "gemini-2.0-flash-lite"}
            others = sorted(
                [n for n in discovered if n not in preferred and n not in skip_legacy],
                key=lambda n: (
                    1 if "preview" in n else 0,
                    -int(float(m.group(1)) * 10) if (m := re.search(r"gemini-(\d+(?:\.\d+)?)", n)) else 0,
                    n,
                ),
            )
            combined = preferred + others
            if combined:
                _GEMINI_MODELS_CACHE = (now, combined[:8])
                discovered = combined[:8]
        else:
            logger.warning("Gemini model discovery failed: %s", _safe_err_detail(resp))
    except Exception as exc:
        logger.warning("Gemini model discovery exception: %s", exc)

    pool = discovered[:6] if discovered else list(_DEFAULT_GEMINI_CANDIDATES)
    if explicit:
        return [explicit] + [m for m in pool if m != explicit]
    return pool


def _discover_openrouter_vision_models() -> list[str]:
    """Refresh live free vision models from OpenRouter once/hour."""
    global _OR_MODELS_CACHE
    explicit = (os.getenv("OPENROUTER_VISION_MODEL") or "").strip()
    now = time.time()
    cached_at, cached = _OR_MODELS_CACHE
    if now - cached_at < 3600 and cached:
        return ([explicit] + [m for m in cached if m != explicit]) if explicit else cached

    found: list[str] = []
    try:
        with httpx.Client(timeout=12.0) as client:
            resp = client.get("https://openrouter.ai/api/v1/models")
        if resp.status_code == 200:
            for m in resp.json().get("data") or []:
                mid = str(m.get("id") or "")
                if not mid.endswith(":free"):
                    continue
                inp = (m.get("architecture") or {}).get("input_modalities") or []
                if "image" in inp:
                    found.append(mid)
            # Prioritize Google Gemma 4 & Nemotron VL first (strongest OCR + reasoning)
            priority = [x for x in _DEFAULT_OPENROUTER_VISION_MODELS if x in found]
            extras = [x for x in found if x not in priority]
            combined = priority + extras
            if combined:
                _OR_MODELS_CACHE = (now, combined[:6])
                found = combined[:6]
    except Exception as exc:
        logger.warning("OpenRouter model discovery exception: %s", exc)

    pool = found if found else list(_DEFAULT_OPENROUTER_VISION_MODELS)
    if explicit:
        return [explicit] + [m for m in pool if m != explicit]
    return pool


def _fetch_feedback_memory(db: Session, *, medium: str, category_filter: list[str], limit: int = 6) -> str:
    """Pull recent confirmed founder/student feedback lessons into prompt memory."""
    from app.core.mains_v2.models import MainsFeedbackEvent

    rows = (
        db.query(MainsFeedbackEvent)
        .filter(MainsFeedbackEvent.category.in_(category_filter))
        .order_by(MainsFeedbackEvent.created_at.desc())
        .limit(limit * 2)
        .all()
    )
    relevant = [
        r for r in rows
        if (r.role == "ADMIN" or (r.medium is None or r.medium == medium))
        and (r.corrected_value or r.note)
    ][:limit]
    if not relevant:
        return "None recorded yet."
    lines = []
    for r in relevant:
        snippet = (r.ai_output_snippet or "").strip()[:120]
        corr = (r.corrected_value or "").strip()[:160]
        note = (r.note or "").strip()[:160]
        lines.append(f"- [{r.category} | {r.role}] AI said: {snippet or 'n/a'} | Correction: {corr} | Note: {note}")
    return "\n".join(lines)


def _call_gemini_vision(
    prompt: str,
    images: list[tuple[bytes, str]],
    *,
    max_tokens: int = 4096,
    deadline: Optional[float] = None,
) -> tuple[dict[str, Any], str]:
    key = _gemini_key()
    if not key:
        raise EvaluatorUnavailableError("Gemini API key not configured.")

    compact_imgs = _downscale_images(images, max_dim=1050, quality=72) if len(images) >= 2 else images
    candidates = _discover_gemini_models(key)
    global _LAST_GOOD_GEMINI_MODEL
    if _LAST_GOOD_GEMINI_MODEL and _LAST_GOOD_GEMINI_MODEL in candidates:
        candidates = [_LAST_GOOD_GEMINI_MODEL] + [m for m in candidates if m != _LAST_GOOD_GEMINI_MODEL]
    elif _LAST_GOOD_GEMINI_MODEL:
        candidates = [_LAST_GOOD_GEMINI_MODEL] + candidates
    parts: list[dict[str, Any]] = [{"text": prompt}]
    for data, mime in compact_imgs:
        parts.append({
            "inline_data": {
                "mime_type": mime or "image/jpeg",
                "data": base64.b64encode(data).decode("ascii"),
            }
        })

    payload = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {
            "temperature": 0.2,
            "maxOutputTokens": max_tokens,
            "responseMimeType": "application/json",
        },
    }

    last_err = "no candidate succeeded"
    for model in candidates[:5]:
        remaining = (deadline - time.time()) if deadline else 28.0
        if remaining < 6.0:
            last_err = f"{last_err}; deadline reached"
            break
        per_timeout = min(28.0 if "lite" in model else 24.0, remaining)
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        try:
            with httpx.Client(timeout=per_timeout) as client:
                resp = client.post(
                    url,
                    headers={"x-goog-api-key": key},
                    json=payload,
                )
        except Exception as exc:
            last_err = f"{model}: {type(exc).__name__}"
            logger.warning("Gemini model timeout/error: %s", last_err)
            continue

        if resp.status_code == 200:
            body = resp.json()
            cands = body.get("candidates") or []
            if not cands:
                last_err = f"{model}: empty candidates"
                continue
            text_parts = (cands[0].get("content") or {}).get("parts") or []
            raw_text = "".join(p.get("text", "") for p in text_parts if isinstance(p, dict))
            _LAST_GOOD_GEMINI_MODEL = model
            return _extract_json(raw_text), f"gemini:{model}"

        last_err = f"{model} {_safe_err_detail(resp)}"
        logger.warning("Gemini model failed: %s", last_err)
        if resp.status_code in (401, 403):
            break
        if resp.status_code == 400 and "key" in last_err.lower():
            break

    raise EvaluatorUnavailableError(f"Gemini ({last_err})")


def _call_openrouter_vision(
    prompt: str,
    images: list[tuple[bytes, str]],
    *,
    max_tokens: int = 4096,
    deadline: Optional[float] = None,
) -> tuple[dict[str, Any], str]:
    key = _openrouter_key()
    if not key:
        raise EvaluatorUnavailableError("OpenRouter API key not configured.")

    compact_imgs = _downscale_images(images, max_dim=1050, quality=70) if len(images) >= 3 else images

    candidates = _discover_openrouter_vision_models()
    content: list[dict[str, Any]] = [{"type": "text", "text": prompt}]
    for data, mime in compact_imgs:
        b64 = base64.b64encode(data).decode("ascii")
        content.append({
            "type": "image_url",
            "image_url": {"url": f"data:{mime or 'image/jpeg'};base64,{b64}"},
        })

    headers = {
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
        "HTTP-Referer": "https://upsc-command.vercel.app",
        "X-Title": "UPSC Command Mains Evaluator",
    }

    last_err = "no model succeeded"
    for model in candidates[:6]:
        remaining = (deadline - time.time()) if deadline else 25.0
        if remaining < 6.0:
            last_err = f"{last_err}; deadline reached"
            break
        per_timeout = min(25.0, remaining)
        payload = {
            "model": model,
            "temperature": 0.2,
            "max_tokens": max_tokens,
            "messages": [{"role": "user", "content": content}],
        }
        try:
            with httpx.Client(timeout=per_timeout) as client:
                resp = client.post(
                    "https://openrouter.ai/api/v1/chat/completions",
                    headers=headers,
                    json=payload,
                )
        except Exception as exc:
            last_err = f"{model}: {type(exc).__name__}"
            continue

        if resp.status_code == 200:
            try:
                body = resp.json()
                choices = body.get("choices") or []
                if not choices:
                    last_err = f"{model}: empty choices"
                    continue
                msg_content = (choices[0].get("message") or {}).get("content") or ""
                if isinstance(msg_content, list):
                    raw_text = "".join(
                        str(p.get("text", "")) for p in msg_content if isinstance(p, dict)
                    )
                else:
                    raw_text = str(msg_content)
                parsed = _extract_json(raw_text)
                used_model = body.get("model") or model
                return parsed, f"openrouter:{used_model}"
            except Exception as exc:
                last_err = f"{model}: invalid JSON ({type(exc).__name__})"
                continue

        last_err = f"{model} {_safe_err_detail(resp)}"
        logger.warning("OpenRouter vision failed: %s", last_err)
        if resp.status_code in (401, 402):
            break

    raise EvaluatorUnavailableError(f"OpenRouter ({last_err})")


def _run_vision_with_fallback(prompt: str, images: list[tuple[bytes, str]], *, max_tokens: int = 4096) -> tuple[dict[str, Any], str]:
    deadline = time.time() + 120.0
    errors: list[str] = []
    if _gemini_key():
        try:
            return _call_gemini_vision(prompt, images, max_tokens=max_tokens, deadline=time.time() + 70.0)
        except Exception as exc:
            errors.append(str(exc))
            logger.warning("Gemini failed, trying OpenRouter fallback: %s", exc)
    else:
        errors.append("Gemini key not set")

    if _openrouter_key():
        try:
            return _call_openrouter_vision(prompt, images, max_tokens=max_tokens, deadline=deadline)
        except Exception as exc:
            errors.append(str(exc))
            logger.warning("OpenRouter fallback failed: %s", exc)
    else:
        errors.append("OpenRouter key not set")

    raise EvaluatorUnavailableError(" | ".join(errors) or "No AI vision provider configured.")


def _build_eval_prompt(
    *,
    question_text: str,
    directive: Optional[str],
    gs_paper: str,
    subject: str,
    max_marks: int,
    word_limit: int,
    medium: str,
    model_answer: Optional[str],
    rubric_hint: Optional[str],
    ocr_override_text: Optional[str],
    memory_block: str,
    page_count: int,
) -> str:
    is_optional = (gs_paper or "").upper() == "OPTIONAL"
    demand_max = round(max_marks * 0.20, 1)
    structure_max = round(max_marks * 0.20, 1)
    content_max = round(max_marks * 0.40, 1)
    conclusion_max = round(max_marks - demand_max - structure_max - content_max, 1)

    lang_rule = (
        "Respond in clear, natural Hindi (Devanagari) matching Drishti IAS clarity standards, keeping short technical English terms in brackets only if helpful."
        if medium.upper() == "HI"
        else "Respond in crisp, direct English matching Vision IAS / ForumIAS evaluator notes."
    )
    optional_note = (
        "This is a UPSC Anthropology Optional answer. Strongly evaluate presence of anthropological thinkers/scholars, ethnographic examples, tribal case studies, definitions, and neatly labeled diagrams."
        if is_optional
        else f"Evaluate as a STRICT UPSC Mains {gs_paper} ({subject}) examiner using realistic real-exam bands — NEVER inflate scores for neat bullets or effort alone. For 10-markers: average decent = 3.5-4.5/10, good substantiated = 4.5-5.5/10, rare topper-grade = 6.0-6.5+/10. For 15-markers: average decent = 5.5-6.5/15, good = 7.0-8.5/15, rare topper-grade = 9.0-10.0+/15. Missing the directive or leaving a sub-part blank caps score at <=40%. Prioritize exact exam-hall additions (Articles, committees, data, diagrams) over heavy literary rewrites."
    )
    model_block = (
        f"FOUNDER MODEL ANSWER REFERENCE:\n{model_answer.strip()}\n(Compare the student's coverage directly against this reference.)"
        if model_answer and model_answer.strip()
        else "NO MODEL ANSWER ATTACHED: Clearly state in model_answer_gap that no model answer was provided and evaluate against standard UPSC benchmark depth."
    )
    override_block = (
        f"\nSTUDENT-VERIFIED TRANSCRIPT (prefer this where handwriting is ambiguous):\n{ocr_override_text.strip()}\n"
        if ocr_override_text and ocr_override_text.strip()
        else ""
    )
    hint_block = f"\nCUSTOM RUBRIC HINT:\n{rubric_hint.strip()}\n" if rubric_hint and rubric_hint.strip() else ""

    return f"""You are a senior UPSC Mains evaluator. Examine all {page_count} attached handwritten page image(s) directly — including any diagrams, flowcharts, maps, headings, underlining, and Devanagari/English handwriting.

{optional_note}
{lang_rule}

QUESTION ({max_marks} marks, {word_limit} words, Directive: {directive or 'Read from question'}):
{question_text}

{model_block}{hint_block}{override_block}

RECURSIVE CALIBRATION MEMORY (learn from past verified corrections):
{memory_block}

SCORING PILLARS (total = {max_marks}):
- Demand & Directive Adherence: max {demand_max}
- Structure & Presentation (Intro/Body/Conclusion, subheadings, readability): max {structure_max}
- Content Quality & Substantiation (concepts, facts, committees, articles, data, examples): max {content_max}
- Conclusion & Value Addition (way forward, constitutional/SDG link, diagrams/flowcharts): max {conclusion_max}

Return STRICT JSON ONLY with this exact schema (no markdown, no extra keys):
{{
  "marks_awarded": 5.5,
  "max_marks": {max_marks},
  "demand_met_pct": 65,
  "est_word_count": 145,
  "ocr_text": "Concise key-point transcription of the student's handwritten answer (max ~350 words)",
  "ocr_confidence": "HIGH | MEDIUM | LOW",
  "diagram_status": "PRESENT_STRONG | PRESENT_BASIC | PRESENT_ERROR | MISSING_RECOMMENDED | NOT_REQUIRED",
  "pillar_scores": {{
    "demand": {{"score": 1.0, "max": {demand_max}, "note": "1 crisp sentence"}},
    "structure": {{"score": 1.2, "max": {structure_max}, "note": "1 crisp sentence"}},
    "content": {{"score": 2.3, "max": {content_max}, "note": "1 crisp sentence"}},
    "conclusion": {{"score": 1.0, "max": {conclusion_max}, "note": "1 crisp sentence"}}
  }},
  "demand_vs_delivered": [
    {{"part": "Sub-part asked in question", "addressed": "YES | PARTIAL | NO", "note": "Brief exact verdict"}}
  ],
  "basic_check": {{
    "intro_body_conclusion": "Short assessment of flow and structure",
    "word_limit_note": "On target / Too short / Exceeded limit",
    "grammar_spelling_errors": ["Up to 5 specific errors spotted"],
    "readability_note": "Handwriting clarity, underlining, margins"
  }},
  "advanced_check": {{
    "conceptual_gaps": ["Specific missing or flawed concepts"],
    "factual_gaps": ["Missing/wrong articles, committees, data, examples"],
    "missing_dimensions": ["Unaddressed PESTLE/policy dimensions"],
    "model_answer_gap": "Exact comparison vs model answer (or note if no model answer attached)"
  }},
  "diagram_verdict": {{
    "status": "PRESENT_STRONG | PRESENT_BASIC | PRESENT_ERROR | MISSING_RECOMMENDED | NOT_REQUIRED",
    "observation": "Describe any diagram/flowchart seen and exact errors if any",
    "suggested_visual": "One specific diagram/flowchart that would add +0.5 to +1 mark"
  }},
  "top_fixes": [
    "Fix 1 (highest mark impact)",
    "Fix 2",
    "Fix 3"
  ],
  "upgraded_intro": "Model 2-3 line crisp introduction",
  "upgraded_conclusion": "Model 2-3 line balanced way-forward conclusion",
  "annotations": [
    {{
      "page_order": 1,
      "zone": "TOP | UPPER_MID | LOWER_MID | BOTTOM",
      "code": "KT | AD | F | D | OK",
      "short_note": "Concise red-pen style margin note (max 14 words)",
      "phrase_hint": "2-5 words from that spot on the page"
    }}
  ]
}}"""


def evaluate_submission_pages(
    db: Session,
    *,
    images: list[tuple[bytes, str]],
    question_text: str,
    directive: Optional[str],
    gs_paper: str,
    subject: str,
    max_marks: int,
    word_limit: int,
    medium: str,
    model_answer: Optional[str] = None,
    rubric_hint: Optional[str] = None,
    ocr_override_text: Optional[str] = None,
) -> tuple[dict[str, Any], str]:
    """Evaluate all pages of ONE Mains answer in a single multimodal call."""
    if not images:
        raise ValueError("No page images supplied for evaluation.")

    memory_block = _fetch_feedback_memory(
        db,
        medium=medium,
        category_filter=["SCORE_CALIBRATION", "OCR_MISREAD", "DIAGRAM_MISREAD", "RUBRIC_OR_FACT_ERROR"],
        limit=6,
    )
    prompt = _build_eval_prompt(
        question_text=question_text,
        directive=directive,
        gs_paper=gs_paper,
        subject=subject,
        max_marks=max_marks,
        word_limit=word_limit,
        medium=medium,
        model_answer=model_answer,
        rubric_hint=rubric_hint,
        ocr_override_text=ocr_override_text,
        memory_block=memory_block,
        page_count=len(images),
    )

    result, provider_used = _run_vision_with_fallback(prompt, images, max_tokens=4096)

    result["max_marks"] = int(max_marks)
    raw_marks = result.get("marks_awarded")
    if isinstance(raw_marks, (int, float)):
        result["marks_awarded"] = round(max(0.0, min(float(max_marks), float(raw_marks))), 2)
    else:
        result["marks_awarded"] = None

    raw_pct = result.get("demand_met_pct")
    if isinstance(raw_pct, (int, float)):
        result["demand_met_pct"] = int(max(0, min(100, round(raw_pct))))

    conf = str(result.get("ocr_confidence") or "MEDIUM").upper()
    if conf not in ("HIGH", "MEDIUM", "LOW"):
        conf = "MEDIUM"
    result["ocr_confidence"] = conf

    valid_diag = {"PRESENT_STRONG", "PRESENT_BASIC", "PRESENT_ERROR", "MISSING_RECOMMENDED", "NOT_REQUIRED"}
    dstat = str(result.get("diagram_status") or "NOT_REQUIRED").upper()
    if dstat not in valid_diag:
        dstat = "NOT_REQUIRED"
    result["diagram_status"] = dstat

    return result, provider_used


def triage_bulk_pages(
    db: Session,
    *,
    images_with_ids: list[tuple[int, bytes, str]],
    questions: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], str]:
    """Low-res content-first sorter matching bulk uploaded pages to Q1..QN."""
    if not images_with_ids or not questions:
        return [], "none"

    memory_block = _fetch_feedback_memory(
        db,
        medium="BILINGUAL",
        category_filter=["WRONG_Q_SORT", "Q_NUMBER_TYPO"],
        limit=6,
    )
    q_list = "\n".join(
        f"Q{q['q_number']}: {q['question_text_en']} "
        f"{(' / HI: ' + q['question_text_hi']) if q.get('question_text_hi') else ''}"
        for q in questions
    )
    all_matches: list[dict[str, Any]] = []
    last_provider = "none"

    chunk_size = 5
    for i in range(0, len(images_with_ids), chunk_size):
        chunk = images_with_ids[i : i + chunk_size]
        page_labels = ", ".join(f"Image {idx+1} (page_id={pid})" for idx, (pid, _, _) in enumerate(chunk))
        prompt = f"""You are sorting scanned UPSC Mains answer pages into the right question number.
Match EACH page by its ACTUAL ANSWER CONTENT first, NOT blindly by handwritten Q number (students sometimes write the wrong question number or forget the header on page 2!).

QUESTIONS ON THIS PAPER:
{q_list}

IMAGES IN THIS BATCH: {page_labels}

KNOWN PAST SORTING MISTAKES TO AVOID:
{memory_block}

Return STRICT JSON ONLY:
{{
  "pages": [
    {{
      "page_id": 123,
      "suggested_q_number": 1,
      "written_q_label": "Q1 or blank",
      "confidence": "HIGH | MEDIUM | LOW",
      "mismatch_warning": "Null if clean, else explain e.g. 'Label says Q5 but content discusses Q6'"
    }}
  ]
}}"""
        payload_imgs = _downscale_images([(data, mime) for _, data, mime in chunk], max_dim=900, quality=68)
        parsed, used = _run_vision_with_fallback(prompt, payload_imgs, max_tokens=1500)
        last_provider = used
        for item in parsed.get("pages") or []:
            if isinstance(item, dict) and item.get("page_id") is not None:
                all_matches.append(item)

    return all_matches, last_provider
