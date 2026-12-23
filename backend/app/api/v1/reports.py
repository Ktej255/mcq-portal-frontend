from collections import defaultdict
from datetime import timezone
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from app.api.dependencies import get_current_user
from app.db.session import get_db
from app.models.domain import (
    Attempt,
    AttemptAnswer,
    AttemptStatusEnum,
    Question,
    Report,
    Test,
    Topic,
    User,
    WorkflowStatusEnum,
)
from app.schemas.common import StandardResponse
from app.services import recommendation_service, report_service, student_longitudinal_profile
from app.services.auto_close import auto_close_expired_attempts

router = APIRouter()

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


def _get_submitted_attempt(db: Session, attempt_id: int, user_id: int) -> Attempt:
    attempt = db.query(Attempt).filter(
        Attempt.id == attempt_id,
        Attempt.user_id == user_id,
        Attempt.is_deleted.is_(False),
    ).first()
    if not attempt:
        raise HTTPException(status_code=404, detail="Attempt not found")
    if attempt.status == AttemptStatusEnum.IN_PROGRESS:
        auto_close_expired_attempts(db, user_id=user_id, attempt_ids=[attempt_id])
        db.refresh(attempt)
    if attempt.status != AttemptStatusEnum.SUBMITTED:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "ATTEMPT_NOT_SUBMITTED",
                "message": "Submit the attempt before opening its report.",
                "retryable": False,
            },
        )
    return attempt


def _tag_category(tag: str) -> str:
    up = tag.upper()
    if up in CONCEPT_TAGS:
        return "CONCEPT"
    if up in FACT_TAGS:
        return "FACT"
    if up in TECHNIQUE_TAGS:
        return "TECHNIQUE"
    return "OTHER"


@router.get("/evolution")
def get_evolution_profile(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)) -> Any:
    profile = student_longitudinal_profile.build_student_longitudinal_profile(db, current_user.id)
    return StandardResponse(success=True, message="Evolution profile retrieved", data=profile)


@router.get("/recommendations")
def get_report_recommendations(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)) -> Any:
    recommendations = recommendation_service.get_personalized_recommendations(db, current_user.id)
    return StandardResponse(success=True, message="Recommendations retrieved", data=recommendations)


@router.get("/mistake-bank")
def get_unified_mistake_bank(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Any:
    """Single source of truth for ALL mistakes & lucky guesses across every submitted paper.

    Reads directly from live attempt_answers (zero drift from revision_queues).
    """
    auto_close_expired_attempts(db, user_id=current_user.id)
    pref_medium = (getattr(current_user, "preferred_medium", None) or "EN").strip().upper()

    submitted = (
        db.query(Attempt)
        .options(joinedload(Attempt.test))
        .filter(
            Attempt.user_id == current_user.id,
            Attempt.is_deleted.is_(False),
            Attempt.status == AttemptStatusEnum.SUBMITTED,
        )
        .order_by(Attempt.start_time.asc(), Attempt.id.asc())
        .all()
    )
    if not submitted:
        return StandardResponse(
            success=True,
            message="No submitted attempts yet",
            data={
                "preferredMedium": "HI" if pref_medium == "HI" else "EN",
                "summary": {
                    "unresolvedWrongCount": 0,
                    "resolvedCount": 0,
                    "sureShotMistakes": 0,
                    "luckyGuessesCount": 0,
                    "subjects": [],
                    "tests": [],
                },
                "wrongItems": [],
                "resolvedItems": [],
                "luckyGuessItems": [],
            },
        )

    att_ids = [a.id for a in submitted]
    att_map = {a.id: a for a in submitted}

    answers = (
        db.query(AttemptAnswer)
        .filter(
            AttemptAnswer.attempt_id.in_(att_ids),
            AttemptAnswer.is_skipped.is_(False),
            AttemptAnswer.selected_option.isnot(None),
        )
        .order_by(AttemptAnswer.id.asc())
        .all()
    )
    q_ids = sorted({a.question_id for a in answers if a.question_id is not None})
    q_map: Dict[int, Question] = {}
    if q_ids:
        for q in (
            db.query(Question)
            .options(joinedload(Question.topic).joinedload(Topic.subject), joinedload(Question.test))
            .filter(Question.id.in_(q_ids), Question.is_deleted.is_(False))
            .all()
        ):
            q_map[q.id] = q

    # Track full attempt history per question_id
    history_by_q: Dict[int, List[AttemptAnswer]] = defaultdict(list)
    for ans in answers:
        if ans.question_id in q_map:
            history_by_q[ans.question_id].append(ans)

    wrong_items: List[Dict[str, Any]] = []
    resolved_items: List[Dict[str, Any]] = []
    lucky_items: List[Dict[str, Any]] = []
    subjects_set: set[str] = set()
    tests_map: Dict[int, str] = {}
    sure_shot_mistakes = 0

    for qid, hist in history_by_q.items():
        q = q_map[qid]
        hist_sorted = sorted(
            hist,
            key=lambda a: (
                att_map[a.attempt_id].start_time.replace(tzinfo=timezone.utc)
                if att_map[a.attempt_id].start_time and att_map[a.attempt_id].start_time.tzinfo is None
                else att_map[a.attempt_id].start_time,
                a.attempt_id,
            ),
        )
        wrong_tries = [a for a in hist_sorted if a.is_correct is False]
        latest = hist_sorted[-1]
        latest_att = att_map[latest.attempt_id]
        latest_dt = latest_att.end_time or latest_att.start_time
        if latest_dt and latest_dt.tzinfo is None:
            latest_dt = latest_dt.replace(tzinfo=timezone.utc)

        subj_name = q.topic.subject.name if q.topic and q.topic.subject else "General"
        topic_name = q.topic.name if q.topic else "General"
        test_obj = q.test or latest_att.test
        test_title = test_obj.title if test_obj else f"Test #{q.test_id}"

        sel_opt = (latest.selected_option or "").strip().upper()
        conf_val = latest.confidence_level.value if latest.confidence_level else None
        diag = q.diagnostic_json if isinstance(q.diagnostic_json, dict) else {}
        sel_diag = (diag.get("options") or {}).get(sel_opt.lower()) if sel_opt else None
        err_tags = list((sel_diag or {}).get("error_tags") or [])

        item = {
            "questionId": q.id,
            "questionNumber": q.question_number,
            "testId": q.test_id,
            "testTitle": test_title,
            "subject": subj_name,
            "topic": topic_name,
            "difficulty": (q.difficulty or "MEDIUM").upper(),
            "textEn": q.text_en,
            "textHi": q.text_hi,
            "optionsEn": q.options_en,
            "optionsHi": q.options_hi,
            "correctOption": (q.correct_option or "").strip().upper(),
            "selectedOption": sel_opt,
            "confidenceLevel": conf_val,
            "timeTakenSeconds": int(latest.time_taken_seconds or 0),
            "explanationEn": q.explanation_en,
            "explanationHi": q.explanation_hi,
            "selectedOptionDiagnosisEn": (sel_diag or {}).get("reason") or (sel_diag or {}).get("diagnosis_en"),
            "selectedOptionDiagnosisHi": (sel_diag or {}).get("diagnosis_hi"),
            "fix": (sel_diag or {}).get("fix"),
            "errorTags": err_tags,
            "timesMissed": len(wrong_tries),
            "latestAttemptId": str(latest.attempt_id),
            "latestDate": latest_dt.isoformat() if latest_dt else "",
        }

        if wrong_tries:
            subjects_set.add(subj_name)
            tests_map[q.test_id] = test_title
            if latest.is_correct is False:
                if conf_val in ("HUNDRED_PERCENT", "FAIRLY_SURE"):
                    sure_shot_mistakes += 1
                wrong_items.append(item)
            else:
                resolved_items.append(item)
        elif latest.is_correct is True and conf_val in ("FIFTY_FIFTY", "BLIND_GUESS"):
            subjects_set.add(subj_name)
            tests_map[q.test_id] = test_title
            lucky_items.append(item)

    # Sort sure-shot mistakes first, then most missed, then newest
    def wrong_sort_key(x):
        is_sure = 0 if x["confidenceLevel"] in ("HUNDRED_PERCENT", "FAIRLY_SURE") else 1
        return (is_sure, -x["timesMissed"], x["testId"], x["questionNumber"] or 0)

    wrong_items.sort(key=wrong_sort_key)
    resolved_items.sort(key=lambda x: (x["testId"], x["questionNumber"] or 0))
    lucky_items.sort(key=lambda x: (x["testId"], x["questionNumber"] or 0))

    return StandardResponse(
        success=True,
        message="Mistake bank retrieved",
        data={
            "preferredMedium": "HI" if pref_medium == "HI" else "EN",
            "summary": {
                "unresolvedWrongCount": len(wrong_items),
                "resolvedCount": len(resolved_items),
                "sureShotMistakes": sure_shot_mistakes,
                "luckyGuessesCount": len(lucky_items),
                "subjects": sorted(subjects_set),
                "tests": [{"id": tid, "title": ttl} for tid, ttl in sorted(tests_map.items())],
            },
            "wrongItems": wrong_items,
            "resolvedItems": resolved_items,
            "luckyGuessItems": lucky_items,
        },
    )


@router.get("/patterns")
def get_multi_paper_patterns(
    limit: int = Query(10, ge=1, le=100, description="Number of most recent papers to analyze (e.g. 5, 10, 20)"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Any:
    """Honest, deterministic multi-paper mistake pattern & trend analysis."""
    auto_close_expired_attempts(db, user_id=current_user.id)

    all_submitted = (
        db.query(Attempt)
        .options(joinedload(Attempt.test))
        .filter(
            Attempt.user_id == current_user.id,
            Attempt.is_deleted.is_(False),
            Attempt.status == AttemptStatusEnum.SUBMITTED,
        )
        .order_by(Attempt.start_time.asc(), Attempt.id.asc())
        .all()
    )

    if not all_submitted:
        return StandardResponse(
            success=True,
            message="No submitted papers yet",
            data={
                "paperCount": 0,
                "totalSubmittedCount": 0,
                "limit": limit,
                "overallAvgScore": None,
                "overallAvgAccuracy": None,
                "scoreTrend": [],
                "conceptVsFactOverall": {"conceptCount": 0, "factCount": 0, "techniqueCount": 0, "conceptPct": 0, "factPct": 0, "techniquePct": 0},
                "conceptVsFactShift": None,
                "recurringMistakes": [],
                "overcomeMistakes": [],
                "persistentWeaknesses": [],
                "confidenceTrend": None,
                "boundaryNote": "Patterns are computed strictly from your submitted attempts and tagged wrong answers. No exam score, rank, or selection prediction is made.",
            },
        )

    window = all_submitted[-limit:]
    attempt_ids = [a.id for a in window]
    test_ids = sorted({a.test_id for a in window if a.test_id is not None})

    reports_by_att = {
        r.attempt_id: r
        for r in db.query(Report).filter(
            Report.attempt_id.in_(attempt_ids),
            Report.is_deleted.is_(False),
        ).all()
    }
    q_count_by_test = {
        tid: int(cnt)
        for tid, cnt in (
            db.query(Question.test_id, func.count(Question.id))
            .filter(
                Question.test_id.in_(test_ids),
                Question.is_deleted.is_(False),
                Question.status == WorkflowStatusEnum.PUBLISHED,
            )
            .group_by(Question.test_id)
            .all()
        )
    } if test_ids else {}

    answers = db.query(AttemptAnswer).filter(AttemptAnswer.attempt_id.in_(attempt_ids)).all()
    q_ids = sorted({a.question_id for a in answers if a.question_id is not None})
    q_map: Dict[int, Question] = {}
    if q_ids:
        for q in db.query(Question).options(joinedload(Question.topic)).filter(Question.id.in_(q_ids)).all():
            q_map[q.id] = q

    ans_by_att: Dict[int, List[AttemptAnswer]] = defaultdict(list)
    for a in answers:
        ans_by_att[a.attempt_id].append(a)

    n = len(window)
    split_idx = n // 2 if n >= 2 else 0

    total_concept = 0
    total_fact = 0
    total_tech = 0
    early_counts = {"concept": 0, "fact": 0, "tech": 0, "sureShotTotal": 0, "sureShotWrong": 0}
    recent_counts = {"concept": 0, "fact": 0, "tech": 0, "sureShotTotal": 0, "sureShotWrong": 0}
    conf_totals: Dict[str, Dict[str, int]] = defaultdict(lambda: {"total": 0, "correct": 0})

    tag_stats: Dict[str, Dict[str, Any]] = defaultdict(
        lambda: {"tag": "", "category": "", "total": 0, "early": 0, "recent": 0, "papers": set()}
    )
    topic_early: Dict[str, Dict[str, int]] = defaultdict(lambda: {"att": 0, "cor": 0})
    topic_recent: Dict[str, Dict[str, int]] = defaultdict(lambda: {"att": 0, "cor": 0})

    score_trend: List[Dict[str, Any]] = []
    scores_list: List[float] = []
    acc_list: List[float] = []

    for idx, att in enumerate(window):
        paper_num = idx + 1
        is_recent = idx >= split_idx if n >= 2 else True
        bucket_half = recent_counts if is_recent else early_counts
        rep = reports_by_att.get(att.id)
        test = att.test
        max_q = q_count_by_test.get(att.test_id, 0)
        max_score = round(max_q * float(test.correct_marks if test else 2.0), 2)

        p_concept = 0
        p_fact = 0
        p_tech = 0
        p_sure_wrong = 0
        p_tags: Dict[str, int] = defaultdict(int)

        for ans in ans_by_att.get(att.id, []):
            if ans.is_skipped or not ans.selected_option:
                continue
            q = q_map.get(ans.question_id)
            conf_key = ans.confidence_level.value if ans.confidence_level else "UNKNOWN"
            conf_totals[conf_key]["total"] += 1
            if ans.is_correct:
                conf_totals[conf_key]["correct"] += 1

            is_sure = conf_key in ("HUNDRED_PERCENT", "FAIRLY_SURE")
            if is_sure:
                bucket_half["sureShotTotal"] += 1
                if not ans.is_correct:
                    bucket_half["sureShotWrong"] += 1
                    p_sure_wrong += 1

            if q and q.topic and q.topic.name:
                t_bucket = topic_recent[q.topic.name] if is_recent else topic_early[q.topic.name]
                t_bucket["att"] += 1
                if ans.is_correct:
                    t_bucket["cor"] += 1

            if not ans.is_correct and q and isinstance(q.diagnostic_json, dict):
                opt_diag = (q.diagnostic_json.get("options") or {}).get(ans.selected_option.strip().lower()) or {}
                for tag in opt_diag.get("error_tags") or []:
                    up = str(tag).upper()
                    cat = _tag_category(up)
                    if cat == "CONCEPT":
                        p_concept += 1
                        total_concept += 1
                        bucket_half["concept"] += 1
                    elif cat == "FACT":
                        p_fact += 1
                        total_fact += 1
                        bucket_half["fact"] += 1
                    elif cat == "TECHNIQUE":
                        p_tech += 1
                        total_tech += 1
                        bucket_half["tech"] += 1
                    p_tags[up] += 1
                    ts = tag_stats[up]
                    ts["tag"] = up
                    ts["category"] = cat
                    ts["total"] += 1
                    ts["papers"].add(paper_num)
                    if is_recent:
                        ts["recent"] += 1
                    else:
                        ts["early"] += 1

        sc = round(float(rep.total_score), 2) if rep and rep.total_score is not None else 0.0
        ac = round(float(rep.accuracy), 1) if rep and rep.accuracy is not None else 0.0
        scores_list.append(sc)
        acc_list.append(ac)
        dt = att.start_time
        if dt and dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)

        top_paper_tag = max(p_tags.items(), key=lambda x: x[1])[0] if p_tags else None
        score_trend.append(
            {
                "paperNumber": paper_num,
                "attemptId": str(att.id),
                "testTitle": test.title if test else f"Test #{att.test_id}",
                "date": dt.isoformat() if dt else "",
                "score": sc,
                "maxScore": max_score,
                "accuracy": ac,
                "conceptErrors": p_concept,
                "factErrors": p_fact,
                "techniqueErrors": p_tech,
                "sureShotWrong": p_sure_wrong,
                "topMistakeTag": top_paper_tag,
            }
        )

    tot_err = total_concept + total_fact + total_tech
    concept_vs_fact_overall = {
        "conceptCount": total_concept,
        "factCount": total_fact,
        "techniqueCount": total_tech,
        "conceptPct": round((total_concept / tot_err) * 100) if tot_err else 0,
        "factPct": round((total_fact / tot_err) * 100) if tot_err else 0,
        "techniquePct": round((total_tech / tot_err) * 100) if tot_err else 0,
    }

    early_count_papers = max(1, split_idx) if n >= 2 else 1
    recent_count_papers = max(1, n - split_idx) if n >= 2 else 1

    recurring_mistakes = []
    overcome_mistakes = []
    persistent_weaknesses = []

    for up, ts in sorted(tag_stats.items(), key=lambda kv: (-kv[1]["total"], kv[0])):
        early_rate = round(ts["early"] / early_count_papers, 2) if n >= 2 else 0.0
        recent_rate = round(ts["recent"] / recent_count_papers, 2)
        papers_sorted = sorted(ts["papers"])
        item = {
            "tag": up,
            "category": ts["category"],
            "totalCount": ts["total"],
            "papersAffected": papers_sorted,
            "earlyPerPaper": early_rate,
            "recentPerPaper": recent_rate,
        }
        if len(papers_sorted) >= 2 or ts["total"] >= 3:
            recurring_mistakes.append(item)
        if n >= 2 and early_rate >= 1.0 and recent_rate <= early_rate * 0.5:
            overcome_mistakes.append({**item, "status": "REDUCED"})
        elif recent_rate >= 1.0:
            persistent_weaknesses.append({**item, "status": "PERSISTENT"})

    topic_improvements = []
    if n >= 2:
        for t_name, e_stat in topic_early.items():
            r_stat = topic_recent.get(t_name)
            if not r_stat or e_stat["att"] < 2 or r_stat["att"] < 2:
                continue
            e_acc = round((e_stat["cor"] / e_stat["att"]) * 100)
            r_acc = round((r_stat["cor"] / r_stat["att"]) * 100)
            if e_acc < 60 and r_acc >= e_acc + 15:
                topic_improvements.append(
                    {"topic": t_name, "earlyAccuracy": e_acc, "recentAccuracy": r_acc}
                )

    concept_vs_fact_shift = None
    if n >= 2:
        e_tot = early_counts["concept"] + early_counts["fact"] + early_counts["tech"]
        r_tot = recent_counts["concept"] + recent_counts["fact"] + recent_counts["tech"]
        concept_vs_fact_shift = {
            "earlyPapersCount": split_idx,
            "recentPapersCount": n - split_idx,
            "early": {
                "conceptPct": round((early_counts["concept"] / e_tot) * 100) if e_tot else 0,
                "factPct": round((early_counts["fact"] / e_tot) * 100) if e_tot else 0,
                "techniquePct": round((early_counts["tech"] / e_tot) * 100) if e_tot else 0,
            },
            "recent": {
                "conceptPct": round((recent_counts["concept"] / r_tot) * 100) if r_tot else 0,
                "factPct": round((recent_counts["fact"] / r_tot) * 100) if r_tot else 0,
                "techniquePct": round((recent_counts["tech"] / r_tot) * 100) if r_tot else 0,
            },
        }
        e_ss_err = round((early_counts["sureShotWrong"] / early_counts["sureShotTotal"]) * 100) if early_counts["sureShotTotal"] else None
        r_ss_err = round((recent_counts["sureShotWrong"] / recent_counts["sureShotTotal"]) * 100) if recent_counts["sureShotTotal"] else None
    else:
        e_ss_err = None
        r_ss_err = None

    confidence_trend = {
        "earlySureShotWrongPct": e_ss_err,
        "recentSureShotWrongPct": r_ss_err,
        "byLevel": [
            {
                "level": lvl,
                "count": vals["total"],
                "accuracy": round((vals["correct"] / vals["total"]) * 100) if vals["total"] else 0,
            }
            for lvl, vals in conf_totals.items()
            if vals["total"] > 0
        ],
    }

    return StandardResponse(
        success=True,
        message="Multi-paper patterns retrieved",
        data={
            "paperCount": n,
            "totalSubmittedCount": len(all_submitted),
            "limit": limit,
            "overallAvgScore": round(sum(scores_list) / len(scores_list), 2),
            "overallAvgAccuracy": round(sum(acc_list) / len(acc_list), 1),
            "scoreTrend": score_trend,
            "conceptVsFactOverall": concept_vs_fact_overall,
            "conceptVsFactShift": concept_vs_fact_shift,
            "recurringMistakes": recurring_mistakes[:10],
            "overcomeMistakes": overcome_mistakes[:8],
            "topicImprovements": topic_improvements[:8],
            "persistentWeaknesses": persistent_weaknesses[:8],
            "confidenceTrend": confidence_trend,
            "boundaryNote": "Patterns are computed strictly from your saved attempts and tagged wrong answers. No exam score, rank, or selection prediction is made.",
        },
    )


@router.get("/aggregate")
def get_aggregate_report(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)) -> Any:
    auto_close_expired_attempts(db, user_id=current_user.id)
    reports = db.query(Report).join(Attempt).filter(
        Attempt.user_id == current_user.id,
        Attempt.is_deleted.is_(False),
        Attempt.status == AttemptStatusEnum.SUBMITTED,
        Report.is_deleted.is_(False),
    ).order_by(Report.generated_at.asc()).all()

    if not reports:
        return StandardResponse(success=True, message="No reports found", data={"scoreTrends": []})

    score_trends = [
        {
            "attemptId": str(report.attempt_id),
            "score": report.total_score,
            "accuracy": report.accuracy,
            "generatedAt": report.generated_at.isoformat(),
        }
        for report in reports
    ]
    profile = student_longitudinal_profile.build_student_longitudinal_profile(db, current_user.id)
    data = {
        "totalScore": reports[-1].total_score,
        "accuracy": reports[-1].accuracy,
        "correctCount": reports[-1].correct_count,
        "incorrectCount": reports[-1].incorrect_count,
        "unattemptedCount": reports[-1].unattempted_count,
        "subjectScores": [],
        "confidenceAnalytics": [],
        "scoreTrends": score_trends,
        "longitudinalProfile": profile,
        "topicMastery": current_user.topic_mastery,
    }
    return StandardResponse(success=True, message="Aggregate report retrieved", data=data)


@router.get("/{attempt_id}")
def get_attempt_report(attempt_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)) -> Any:
    attempt = _get_submitted_attempt(db, attempt_id, current_user.id)
    report = report_service.generate_report(db=db, attempt_id=attempt_id, user_id=current_user.id)
    if report.is_deleted:
        raise HTTPException(status_code=404, detail="Report not found")
    error_tag_summary, revision_comparison = report_service.build_diagnostic_and_revision_insights(
        db=db, attempt=attempt, report=report
    )
    data = {
        "attemptId": str(attempt_id),
        "totalScore": report.total_score,
        "total_score": report.total_score,
        "accuracy": report.accuracy,
        "correctCount": report.correct_count,
        "correct_count": report.correct_count,
        "incorrectCount": report.incorrect_count,
        "incorrect_count": report.incorrect_count,
        "unattemptedCount": report.unattempted_count,
        "unattempted_count": report.unattempted_count,
        "topicWiseAnalysis": report.topic_wise_analysis,
        "topic_wise_analysis": report.topic_wise_analysis,
        "confidenceAnalytics": [
            {"level": k, "accuracy": (v["correct"] / v["total"] * 100) if v["total"] > 0 else 0, "count": v["total"]}
            for k, v in (report.confidence_analysis or {}).items()
        ],
        "confidence_analysis": report.confidence_analysis,
        "subjectWisePerformance": report.subject_wise_performance,
        "subject_wise_performance": report.subject_wise_performance,
        "subjectScores": [
            {"subject": k, "score": (v["correct"] / v["total"] * 100) if v["total"] > 0 else 0}
            for k, v in (report.subject_wise_performance or {}).items()
        ],
        "averageTimePerQuestion": report.average_time_per_question or 0,
        "average_time_per_question": report.average_time_per_question or 0,
        "narrative": report.narrative,
        "behavioral_analysis": report.behavioral_analysis,
        "telemetry_summary": report.telemetry_summary,
        "processingStatus": report.processing_status,
        "processing_status": report.processing_status,
        "reliability_score": report.reliability_score,
        "forensic_audit_log": report.forensic_audit_log,
        "truth_status": report.truth_status,
        "strengths": report.behavioral_analysis.get("strengths", []) if report.behavioral_analysis else [],
        "totalTime": report.telemetry_summary.get("total_time_seconds", 0) if report.telemetry_summary else 0,
        "generatedAt": report.generated_at.isoformat(),
        "errorTagSummary": error_tag_summary,
        "revisionComparison": revision_comparison,
        "report_version": report.report_version,
        "rendering_version": report.rendering_version,
        "evaluation_version": report.evaluation_version,
        "telemetry_version": report.telemetry_version,
    }
    return StandardResponse(success=True, message="Report retrieved", data=data)


@router.get("/{attempt_id}/review")
def get_report_review(attempt_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)) -> Any:
    _get_submitted_attempt(db, attempt_id, current_user.id)
    review_data = report_service.get_detailed_review(db=db, attempt_id=attempt_id, user_id=current_user.id)
    return StandardResponse(success=True, message="Detailed review retrieved", data=review_data)


@router.get("/{attempt_id}/behavior")
def get_behavioral_analysis(attempt_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)) -> Any:
    _get_submitted_attempt(db, attempt_id, current_user.id)
    analysis = report_service.get_behavioral_analysis(db=db, attempt_id=attempt_id, user_id=current_user.id)
    return StandardResponse(success=True, message="Behavioral analysis retrieved", data=analysis)
