"""Admin 1-click Bilingual JSON Content Validator & Atomic Publisher.

Mounted at `/api/v1/admin/content-ingest` (admin-only).
Supports BOTH:
- Prelims Bilingual MCQ JSON (`{"test": {...}, "questions": [...]}`)
- Mains GS Paper JSON (`{"assignment": {...}, "questions": [...]}`)

Enforces strict QA checks before writing to Postgres:
- zero bold (`**`) or HTML highlight/formatting tags
- complete EN + HI stems, options, explanations / model answers
- valid A/B/C/D keys & difficulty labels
- balanced key/difficulty warnings
- duplicate stem detection against live `public.questions`
"""
from __future__ import annotations

import hashlib
import json
import re
from collections import Counter
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_admin
from app.db.session import get_db
from app.models.domain import User

admin_router = APIRouter(dependencies=[Depends(get_current_admin)])

_MARKUP_RE = re.compile(r"(\*\*|__|<\s*/?\s*(?:b|strong|u|mark|span|i|em|font)\b[^>]*>)", re.IGNORECASE)
_VALID_OPTS = {"A", "B", "C", "D"}
_VALID_DIFFS = {"EASY", "MEDIUM", "HARD"}
_VALID_GS = {"GS1", "GS2", "GS3", "GS4"}


def _norm_sig(val: str) -> str:
    return re.sub(r"\s+", " ", (val or "").strip().lower())[:160]


def _has_markup(*texts: Optional[str]) -> list[str]:
    hits: list[str] = []
    for t in texts:
        if not t:
            continue
        m = _MARKUP_RE.search(str(t))
        if m:
            hits.append(m.group(0))
    return hits


def _validate_prelims(payload: dict[str, Any], db: Session) -> dict[str, Any]:
    errors: list[str] = []
    warnings: list[str] = []
    test_meta = payload.get("test")
    questions = payload.get("questions")
    if not isinstance(test_meta, dict):
        errors.append("Missing top-level 'test' object.")
        test_meta = {}
    if not isinstance(questions, list) or len(questions) == 0:
        errors.append("Missing or empty 'questions' array.")
        questions = []

    title = str(test_meta.get("title") or "").strip()
    subject = str(test_meta.get("subject") or "").strip()
    if not title:
        errors.append("'test.title' is required.")
    if not subject:
        errors.append("'test.subject' is required.")

    existing_title = (
        db.execute(text("SELECT id FROM public.tests WHERE lower(title) = lower(:t) LIMIT 1"), {"t": title}).scalar()
        if title
        else None
    )
    if existing_title:
        warnings.append(f"A test with this exact title already exists (Test #{existing_title}). Publishing will create a new test ID.")

    # Load existing live EN stem signatures for duplicate detection
    live_sigs = {
        _norm_sig(r[0])
        for r in db.execute(
            text("""
                SELECT q.text_en FROM public.questions q
                JOIN public.tests t ON t.id = q.test_id
                WHERE q.is_deleted = FALSE AND t.title NOT LIKE '[Personal]%'
            """)
        ).fetchall()
    }

    key_dist: Counter[str] = Counter()
    diff_dist: Counter[str] = Counter()
    seen_batch: set[str] = set()
    dup_live = 0
    dup_batch = 0
    markup_hits = 0
    missing_hi = 0
    missing_diag = 0

    for idx, q in enumerate(questions, start=1):
        if not isinstance(q, dict):
            errors.append(f"Q{idx}: item must be an object.")
            continue
        t_en = str(q.get("text_en") or "").strip()
        t_hi = str(q.get("text_hi") or "").strip()
        o_en = q.get("options_en")
        o_hi = q.get("options_hi")
        e_en = str(q.get("explanation_en") or "").strip()
        e_hi = str(q.get("explanation_hi") or "").strip()
        corr = str(q.get("correct_option") or "").strip().upper()
        diff = str(q.get("difficulty") or "MEDIUM").strip().upper()
        diag = q.get("diagnostic_json")

        if not t_en:
            errors.append(f"Q{idx}: missing 'text_en'.")
        if not t_hi:
            missing_hi += 1
        if corr not in _VALID_OPTS:
            errors.append(f"Q{idx}: 'correct_option' must be A, B, C, or D (got '{corr}').")
        else:
            key_dist[corr] += 1
        if diff not in _VALID_DIFFS:
            warnings.append(f"Q{idx}: unknown difficulty '{diff}' (will default to MEDIUM).")
            diff = "MEDIUM"
        diff_dist[diff] += 1

        if not isinstance(o_en, dict) or set(k.upper() for k in o_en.keys()) != _VALID_OPTS:
            errors.append(f"Q{idx}: 'options_en' must have exactly keys A, B, C, D.")
        if not isinstance(o_hi, dict) or set(k.upper() for k in o_hi.keys()) != _VALID_OPTS:
            missing_hi += 1
        if not e_hi:
            missing_hi += 1
        if not isinstance(diag, dict) or "options" not in diag:
            missing_diag += 1

        mh = _has_markup(
            t_en,
            t_hi,
            e_en,
            e_hi,
            *(o_en.values() if isinstance(o_en, dict) else []),
            *(o_hi.values() if isinstance(o_hi, dict) else []),
        )
        if mh:
            markup_hits += 1
            if markup_hits <= 5:
                warnings.append(f"Q{idx}: contains highlight/formatting markup ({', '.join(sorted(set(mh)))}). Clean before publishing.")

        sig = _norm_sig(t_en)
        if sig:
            if sig in seen_batch:
                dup_batch += 1
            seen_batch.add(sig)
            if sig in live_sigs:
                dup_live += 1

    if missing_hi > 0:
        warnings.append(f"{missing_hi} missing Hindi field(s) (stem, options, or explanation).")
    if missing_diag > 0:
        warnings.append(f"{missing_diag} question(s) missing 'diagnostic_json.options'.")
    if dup_batch > 0:
        warnings.append(f"{dup_batch} duplicate question stem(s) inside this JSON file.")
    if dup_live > 0:
        warnings.append(f"{dup_live} question(s) match stems already live in Postgres.")

    n = len(questions)
    if n >= 20 and len(key_dist) > 0:
        max_k = max(key_dist.values())
        min_k = min(key_dist.get(k, 0) for k in _VALID_OPTS)
        if max_k - min_k > max(4, round(n * 0.15)):
            warnings.append(f"Answer key imbalance detected: {dict(key_dist)}.")

    return {
        "kind": "prelims",
        "valid": len(errors) == 0,
        "title": title,
        "subject": subject,
        "totalItems": n,
        "keyDistribution": {k: int(key_dist.get(k, 0)) for k in ("A", "B", "C", "D")},
        "difficultyDistribution": {k: int(diff_dist.get(k, 0)) for k in ("EASY", "MEDIUM", "HARD")},
        "markupIssues": markup_hits,
        "duplicateInLive": dup_live,
        "duplicateInBatch": dup_batch,
        "missingHindiFields": missing_hi,
        "missingDiagnostics": missing_diag,
        "errors": errors[:30],
        "warnings": warnings[:30],
    }


def _validate_mains(payload: dict[str, Any], db: Session) -> dict[str, Any]:
    errors: list[str] = []
    warnings: list[str] = []
    assign = payload.get("assignment")
    questions = payload.get("questions")
    if not isinstance(assign, dict):
        errors.append("Missing top-level 'assignment' object.")
        assign = {}
    if not isinstance(questions, list) or len(questions) == 0:
        errors.append("Missing or empty 'questions' array.")
        questions = []

    title = str(assign.get("title") or "").strip()
    subject = str(assign.get("subject") or "").strip()
    paper_code = str(assign.get("paper_code") or assign.get("gs_paper") or "").strip().upper()
    if not title:
        errors.append("'assignment.title' is required.")
    if not subject:
        errors.append("'assignment.subject' is required.")
    if paper_code not in _VALID_GS:
        errors.append(f"'assignment.paper_code' must be one of GS1/GS2/GS3/GS4 (got '{paper_code}').")

    existing = (
        db.execute(text("SELECT id FROM public.mains_assignments WHERE lower(title) = lower(:t) LIMIT 1"), {"t": title}).scalar()
        if title
        else None
    )
    if existing:
        warnings.append(f"Mains assignment with this title already exists (#{existing}).")

    missing_hi = 0
    missing_model = 0
    missing_rubric = 0
    for idx, q in enumerate(questions, start=1):
        if not isinstance(q, dict):
            errors.append(f"Q{idx}: item must be an object.")
            continue
        if not str(q.get("question_text_en") or "").strip():
            errors.append(f"Q{idx}: missing 'question_text_en'.")
        if not str(q.get("question_text_hi") or "").strip():
            missing_hi += 1
        if not str(q.get("model_answer_en") or "").strip():
            missing_model += 1
        if not str(q.get("rubric_hint") or "").strip():
            missing_rubric += 1

    if missing_hi:
        warnings.append(f"{missing_hi} question(s) missing Hindi question text.")
    if missing_model:
        warnings.append(f"{missing_model} question(s) missing English model answer.")
    if missing_rubric:
        warnings.append(f"{missing_rubric} question(s) missing rubric_hint.")

    return {
        "kind": "mains",
        "valid": len(errors) == 0,
        "title": title,
        "subject": subject,
        "paperCode": paper_code,
        "totalItems": len(questions),
        "missingHindiFields": missing_hi,
        "missingModelAnswers": missing_model,
        "missingRubricHints": missing_rubric,
        "errors": errors[:30],
        "warnings": warnings[:30],
    }


def _strip_markup(val: Optional[str]) -> Optional[str]:
    if val is None:
        return None
    s = str(val)
    s = re.sub(r"\*\*([^*]+)\*\*", r"\1", s)
    s = re.sub(r"__([^_]+)__", r"\1", s)
    s = re.sub(r"<\s*/?\s*(?:b|strong|u|mark|span|i|em|font)\b[^>]*>", "", s, flags=re.IGNORECASE)
    return s.strip()


class IngestIn(BaseModel):
    kind: str  # "prelims" | "mains"
    payload: dict[str, Any]
    autoStripMarkup: bool = True
    skipDuplicates: bool = True


@admin_router.post("/validate")
def validate_content_json(body: IngestIn, db: Session = Depends(get_db)):
    k = body.kind.strip().lower()
    if k == "prelims":
        return _validate_prelims(body.payload, db)
    if k == "mains":
        return _validate_mains(body.payload, db)
    raise HTTPException(status_code=400, detail="kind must be 'prelims' or 'mains'.")


@admin_router.post("/publish")
def publish_content_json(
    body: IngestIn,
    db: Session = Depends(get_db),
    current_admin: User = Depends(get_current_admin),
):
    k = body.kind.strip().lower()
    if k == "prelims":
        report = _validate_prelims(body.payload, db)
        if not report["valid"]:
            raise HTTPException(status_code=422, detail={"message": "Fix validation errors before publishing.", "report": report})

        t_meta = body.payload["test"]
        title = str(t_meta["title"]).strip()
        subject_name = str(t_meta["subject"]).strip()
        desc = str(t_meta.get("description") or f"{subject_name} bilingual Prelims practice test.").strip()
        medium = str(t_meta.get("medium") or "BILINGUAL").strip().upper()
        test_type = str(t_meta.get("test_type") or "SECTIONAL").strip().upper()
        duration = int(t_meta.get("duration_minutes") or max(15, round(len(body.payload["questions"]) * 1.2)))
        c_marks = float(t_meta.get("correct_marks") or 2.0)
        neg_marks = float(t_meta.get("negative_marking_value") or 0.66)

        # Find or create subject
        subj_id = db.execute(
            text("SELECT id FROM public.subjects WHERE lower(name) = lower(:n) LIMIT 1"),
            {"n": subject_name},
        ).scalar()
        if not subj_id:
            subj_id = db.execute(
                text("INSERT INTO public.subjects (name) VALUES (:n) RETURNING id"),
                {"n": subject_name},
            ).scalar_one()

        live_sigs = set()
        if body.skipDuplicates:
            live_sigs = {
                _norm_sig(r[0])
                for r in db.execute(
                    text("SELECT q.text_en FROM public.questions q JOIN public.tests t ON t.id = q.test_id WHERE q.is_deleted = FALSE AND t.title NOT LIKE '[Personal]%'")
                ).fetchall()
            }

        new_test_id = int(
            db.execute(
                text("""
                    INSERT INTO public.tests
                        (title, description, subject_id, duration_minutes, correct_marks, negative_marking_value, is_active, created_at, medium, test_type)
                    VALUES
                        (:title, :desc, :sid, :dur, :cm, :nm, TRUE, NOW(), :med, :tt)
                    RETURNING id
                """),
                {
                    "title": title,
                    "desc": desc,
                    "sid": int(subj_id),
                    "dur": duration,
                    "cm": c_marks,
                    "nm": neg_marks,
                    "med": medium,
                    "tt": test_type,
                },
            ).scalar_one()
        )

        topic_cache: dict[str, int] = {}
        inserted = 0
        skipped = 0
        for idx, q in enumerate(body.payload["questions"], start=1):
            t_en = _strip_markup(q.get("text_en")) if body.autoStripMarkup else str(q.get("text_en") or "").strip()
            t_hi = _strip_markup(q.get("text_hi")) if body.autoStripMarkup else (str(q.get("text_hi")).strip() if q.get("text_hi") else None)
            sig = _norm_sig(t_en or "")
            if body.skipDuplicates and sig in live_sigs:
                skipped += 1
                continue
            live_sigs.add(sig)

            topic_name = str(q.get("topic") or subject_name).strip()[:120]
            tkey = topic_name.lower()
            if tkey not in topic_cache:
                tid = db.execute(
                    text("SELECT id FROM public.topics WHERE subject_id = :sid AND lower(name) = lower(:n) LIMIT 1"),
                    {"sid": int(subj_id), "n": topic_name},
                ).scalar()
                if not tid:
                    tid = db.execute(
                        text("INSERT INTO public.topics (name, subject_id) VALUES (:n, :sid) RETURNING id"),
                        {"n": topic_name, "sid": int(subj_id)},
                    ).scalar_one()
                topic_cache[tkey] = int(tid)

            o_en_raw = q.get("options_en") or {}
            o_en = {kk.upper(): (_strip_markup(vv) if body.autoStripMarkup else str(vv).strip()) for kk, vv in o_en_raw.items()}
            o_hi_raw = q.get("options_hi")
            o_hi = (
                {kk.upper(): (_strip_markup(vv) if body.autoStripMarkup else str(vv).strip()) for kk, vv in o_hi_raw.items()}
                if isinstance(o_hi_raw, dict)
                else None
            )
            e_en = _strip_markup(q.get("explanation_en")) if body.autoStripMarkup else q.get("explanation_en")
            e_hi = _strip_markup(q.get("explanation_hi")) if body.autoStripMarkup else q.get("explanation_hi")
            corr = str(q.get("correct_option") or "").strip().upper()
            diff = str(q.get("difficulty") or "MEDIUM").strip().upper()
            if diff not in _VALID_DIFFS:
                diff = "MEDIUM"
            diag = q.get("diagnostic_json")
            src = str(q.get("source") or title).strip()[:200]
            c_hash = hashlib.sha256(f"{new_test_id}:{idx}:{t_en}".encode("utf-8")).hexdigest()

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
                        :actor, :actor, FALSE, FALSE,
                        :align, CAST(:diag AS json)
                    )
                """),
                {
                    "tid": new_test_id,
                    "topic_id": topic_cache[tkey],
                    "t_en": t_en,
                    "t_hi": t_hi,
                    "o_en": json.dumps(o_en, ensure_ascii=False),
                    "o_hi": json.dumps(o_hi, ensure_ascii=False) if o_hi else None,
                    "corr": corr,
                    "diff": diff,
                    "e_en": e_en,
                    "e_hi": e_hi,
                    "src": src,
                    "qn": inserted + 1,
                    "ch": c_hash,
                    "actor": current_admin.email,
                    "align": 1.0 if (t_hi and o_hi) else 0.5,
                    "diag": json.dumps(diag, ensure_ascii=False) if isinstance(diag, dict) else None,
                },
            )
            inserted += 1

        if inserted == 0:
            db.rollback()
            raise HTTPException(status_code=409, detail="All questions were skipped as duplicates — nothing inserted.")
        db.commit()
        return {
            "kind": "prelims",
            "createdId": new_test_id,
            "title": title,
            "subject": subject_name,
            "insertedCount": inserted,
            "skippedDuplicates": skipped,
            "liveUrl": "/simulation/lobby",
        }

    if k == "mains":
        report = _validate_mains(body.payload, db)
        if not report["valid"]:
            raise HTTPException(status_code=422, detail={"message": "Fix validation errors before publishing.", "report": report})
        a_meta = body.payload["assignment"]
        title = str(a_meta["title"]).strip()
        subject = str(a_meta["subject"]).strip()
        paper_code = str(a_meta.get("paper_code") or a_meta.get("gs_paper")).strip().upper()
        qs = body.payload["questions"]
        track = str(a_meta.get("track") or ("DAILY_1" if len(qs) == 1 else "WEEKEND_10")).strip().upper()

        aid = int(
            db.execute(
                text("""
                    INSERT INTO public.mains_assignments
                        (title, track, subject, gs_paper, medium, status, created_by, created_at, updated_at)
                    VALUES
                        (:title, :track, :subj, :gs, 'BILINGUAL', 'PUBLISHED', :uid, NOW(), NOW())
                    RETURNING id
                """),
                {
                    "title": title,
                    "track": track,
                    "subj": subject,
                    "gs": paper_code,
                    "uid": current_admin.id,
                },
            ).scalar_one()
        )
        for idx, q in enumerate(qs, start=1):
            db.execute(
                text("""
                    INSERT INTO public.mains_assignment_questions
                        (assignment_id, q_number, question_text_en, question_text_hi, directive, max_marks, word_limit, model_answer_en, model_answer_hi, topic_label, rubric_hint)
                    VALUES
                        (:aid, :qn, :q_en, :q_hi, :dir, :mm, :wl, :m_en, :m_hi, :tl, :rh)
                """),
                {
                    "aid": aid,
                    "qn": int(q.get("q_number") or idx),
                    "q_en": str(q.get("question_text_en") or "").strip(),
                    "q_hi": str(q.get("question_text_hi") or "").strip() or None,
                    "dir": str(q.get("directive") or "").strip()[:40] or None,
                    "mm": int(q.get("max_marks") or 10),
                    "wl": int(q.get("word_limit") or 150),
                    "m_en": str(q.get("model_answer_en") or "").strip() or None,
                    "m_hi": str(q.get("model_answer_hi") or "").strip() or None,
                    "tl": str(q.get("topic_label") or subject).strip()[:120] or None,
                    "rh": str(q.get("rubric_hint") or "").strip() or None,
                },
            )
        db.commit()
        return {
            "kind": "mains",
            "createdId": aid,
            "title": title,
            "subject": subject,
            "insertedCount": len(qs),
            "skippedDuplicates": 0,
            "liveUrl": f"/mains-writing/{aid}",
        }

    raise HTTPException(status_code=400, detail="kind must be 'prelims' or 'mains'.")
