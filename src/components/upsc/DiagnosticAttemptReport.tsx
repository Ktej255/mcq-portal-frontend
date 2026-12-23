"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, ChevronDown, ChevronUp, Printer, RefreshCw, Search, TrendingDown, TrendingUp, XCircle } from "lucide-react";
import { BilingualText } from "@/components/shared/BilingualText";
import { dashboardService, type PerformanceReport } from "@/services/api/dashboardService";

type ReviewFilter = "ALL" | "WRONG" | "SKIPPED" | "CORRECT";
type ReviewLang = "EN" | "HI" | "BOTH";

interface OptionDiagnostic {
  error_tags?: string[];
  reason?: string;
  fix?: string;
  diagnosis_en?: string;
  diagnosis_hi?: string;
}

interface QuestionDiagnostic {
  capability_tested?: string;
  core_trap?: string;
  options?: Record<string, OptionDiagnostic>;
}

interface ReviewItem {
  id: number;
  question_number?: number | null;
  text_en?: string | null;
  text_hi?: string | null;
  options_en?: Record<string, string> | string[] | null;
  options_hi?: Record<string, string> | string[] | null;
  correct_option?: string | null;
  explanation_en?: string | null;
  explanation_hi?: string | null;
  diagnostic?: QuestionDiagnostic | null;
  selected_option_diagnostic?: OptionDiagnostic | null;
  topic?: string;
  subject?: string;
  difficulty?: string;
  selected_option?: string | null;
  is_correct?: boolean;
  time_taken_seconds?: number;
  confidence_level?: string;
  marked_for_review?: boolean;
  interaction_type?: string;
}

const CONFIDENCE_LABELS: Record<string, string> = {
  HUNDRED_PERCENT: "Sure Shot",
  FIFTY_FIFTY: "50/50",
  EDUCATED_GUESS: "Only 1 Option Known",
  BLIND_GUESS: "Blind Guess",
  FAIRLY_SURE: "Sure Shot",
  UNKNOWN: "Unmarked",
};

function confidenceLabel(raw?: string | null): string {
  if (!raw) return "Unmarked";
  const key = raw.toUpperCase();
  return CONFIDENCE_LABELS[key] ?? raw;
}

function getOptionEntries(
  optsEn: ReviewItem["options_en"],
  optsHi: ReviewItem["options_hi"]
): { key: string; textEn?: string; textHi?: string }[] {
  const keys = ["A", "B", "C", "D"];
  if (optsEn && typeof optsEn === "object" && !Array.isArray(optsEn)) {
    return Object.entries(optsEn).map(([k, v]) => {
      const upper = k.toUpperCase();
      const hiVal =
        optsHi && typeof optsHi === "object" && !Array.isArray(optsHi)
          ? (optsHi as Record<string, string>)[k] ?? (optsHi as Record<string, string>)[upper]
          : undefined;
      return { key: upper, textEn: String(v ?? ""), textHi: hiVal ? String(hiVal) : undefined };
    });
  }
  if (Array.isArray(optsEn)) {
    return optsEn.map((v, idx) => ({
      key: keys[idx] ?? String(idx + 1),
      textEn: String(v ?? ""),
      textHi: Array.isArray(optsHi) && optsHi[idx] !== undefined ? String(optsHi[idx]) : undefined,
    }));
  }
  return [];
}

function formatDelta(val: number | null | undefined, suffix = ""): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  const sign = val > 0 ? "+" : "";
  return `${sign}${val}${suffix}`;
}

export function DiagnosticAttemptReport({
  attemptId,
  report,
  reviewItemsOverride,
}: {
  attemptId: string;
  report: PerformanceReport;
  reviewItemsOverride?: Record<string, unknown>[];
}) {
  const [reviewItems, setReviewItems] = useState<ReviewItem[]>([]);
  const [reviewLoading, setReviewLoading] = useState(true);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ReviewFilter>("ALL");
  const [reviewSearch, setReviewSearch] = useState("");
  const [jumpQ, setJumpQ] = useState("");
  const [reviewLang, setReviewLang] = useState<ReviewLang>("BOTH");
  const [expandedAllOptions, setExpandedAllOptions] = useState<Record<number, boolean>>({});

  const loadReview = useCallback(() => {
    if (reviewItemsOverride) {
      const list = (reviewItemsOverride as unknown as ReviewItem[]).slice().sort((a, b) => {
        const na = a.question_number ?? a.id;
        const nb = b.question_number ?? b.id;
        return na - nb;
      });
      setReviewItems(list);
      setReviewError(null);
      setReviewLoading(false);
      return;
    }
    setReviewLoading(true);
    setReviewError(null);
    dashboardService
      .getReportReview(attemptId)
      .then((rows) => {
        const list = (rows as unknown as ReviewItem[]).slice().sort((a, b) => {
          const na = a.question_number ?? a.id;
          const nb = b.question_number ?? b.id;
          return na - nb;
        });
        setReviewItems(list);
      })
      .catch(() => {
        setReviewItems([]);
        setReviewError("Question-by-question diagnostic review could not be loaded. Please retry.");
      })
      .finally(() => {
        setReviewLoading(false);
      });
  }, [attemptId, reviewItemsOverride]);

  useEffect(() => {
    loadReview();
  }, [loadReview]);

  const topicRows = useMemo(() => {
    const raw = report.topicWiseAnalysis ?? {};
    return Object.entries(raw)
      .map(([topic, val]) => {
        const obj = (val ?? {}) as Record<string, number>;
        const total = Number(obj.total) || 0;
        const correct = Number(obj.correct) || 0;
        const incorrect = Number(obj.incorrect) || 0;
        const skipped = Number(obj.skipped) || 0;
        const attempted = correct + incorrect;
        const accuracy = attempted > 0 ? Math.round((correct / attempted) * 100) : 0;
        return { topic, total, attempted, correct, incorrect, skipped, accuracy };
      })
      .sort((a, b) => a.accuracy - b.accuracy || b.total - a.total);
  }, [report.topicWiseAnalysis]);

  const confidenceRows = useMemo(() => {
    const raw = (report.confidenceAnalytics ?? []) as { level: string; count: number; accuracy: number }[];
    return raw.map((row) => ({
      level: row.level,
      label: confidenceLabel(row.level),
      count: Number(row.count) || 0,
      accuracy: Math.round(Number(row.accuracy) || 0),
    }));
  }, [report.confidenceAnalytics]);

  const errorTags = useMemo(() => {
    return Array.isArray(report.errorTagSummary) ? report.errorTagSummary : [];
  }, [report.errorTagSummary]);

  const revision = report.revisionComparison;

  const counts = useMemo(() => {
    let correct = 0;
    let wrong = 0;
    let skipped = 0;
    for (const item of reviewItems) {
      if (!item.selected_option) skipped += 1;
      else if (item.is_correct) correct += 1;
      else wrong += 1;
    }
    return { all: reviewItems.length, correct, wrong, skipped };
  }, [reviewItems]);

  const filteredItems = useMemo(() => {
    let base = reviewItems;
    if (filter === "WRONG") base = base.filter((i) => Boolean(i.selected_option) && !i.is_correct);
    else if (filter === "SKIPPED") base = base.filter((i) => !i.selected_option);
    else if (filter === "CORRECT") base = base.filter((i) => Boolean(i.is_correct));

    const qNumTarget = Number(jumpQ.trim());
    if (jumpQ.trim() && Number.isInteger(qNumTarget) && qNumTarget > 0) {
      base = base.filter((i, idx) => (i.question_number ?? idx + 1) === qNumTarget);
    }

    const q = reviewSearch.trim().toLowerCase();
    if (q) {
      base = base.filter((i) => {
        const hay = `${i.text_en ?? ""} ${i.text_hi ?? ""} ${i.topic ?? ""} ${i.explanation_en ?? ""}`.toLowerCase();
        return hay.includes(q);
      });
    }
    return base;
  }, [reviewItems, filter, reviewSearch, jumpQ]);

  const toggleAllOptions = (id: number) => {
    setExpandedAllOptions((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderLangText = (en?: string | null, hi?: string | null) => {
    if (reviewLang === "EN") return <BilingualText textEn={en || hi} singleLanguage="EN" />;
    if (reviewLang === "HI") return <BilingualText textHi={hi || en} singleLanguage="HI" />;
    return <BilingualText textEn={en} textHi={hi} />;
  };

  return (
    <div className="mt-5 space-y-5 border-t border-[#e2ddd1] pt-5 font-sans text-[#13251d]">
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-[#b9d9cd] bg-[#eef5f1] p-4">
          <p className="text-[10px] font-bold uppercase tracking-widest text-[#1d9e75]">Final Score</p>
          <p className="mt-1 text-3xl font-black text-[#1a3a2a]">{report.totalScore}</p>
        </div>
        <div className="rounded-xl border border-[#e2ddd1] bg-[#f8f6f1] p-4">
          <p className="text-[10px] font-bold uppercase tracking-widest text-[#5b665f]">Accuracy</p>
          <p className="mt-1 text-3xl font-black text-[#13251d]">{Math.round(Number(report.accuracy) || 0)}%</p>
        </div>
        <div className="rounded-xl border border-[#e2ddd1] bg-[#f8f6f1] p-4">
          <p className="text-[10px] font-bold uppercase tracking-widest text-[#5b665f]">Breakdown</p>
          <p className="mt-2 text-sm font-bold">
            <span className="text-emerald-700">{report.correctCount ?? 0} right</span> ·{" "}
            <span className="text-rose-700">{report.incorrectCount ?? 0} wrong</span> ·{" "}
            <span className="text-[#5b665f]">{report.unattemptedCount ?? 0} skip</span>
          </p>
        </div>
        <div className="rounded-xl border border-[#e2ddd1] bg-[#f8f6f1] p-4">
          <p className="text-[10px] font-bold uppercase tracking-widest text-[#5b665f]">Avg Time / Q</p>
          <p className="mt-1 text-3xl font-black text-[#13251d]">
            {report.averageTimePerQuestion ? `${Math.round(report.averageTimePerQuestion)}s` : "—"}
          </p>
        </div>
      </section>

      {report.subjectScores && report.subjectScores.length > 0 && (
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {report.subjectScores.map((sub, idx) => (
            <div key={`${sub.subject}-${idx}`} className="rounded-xl border border-[#e2ddd1] bg-white px-4 py-3 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#4a564f] truncate">{sub.subject}</span>
              <span className="text-sm font-black text-[#1a3a2a] shrink-0">{Math.round(sub.score)}%</span>
            </div>
          ))}
        </section>
      )}

      {revision && revision.totalAttempts > 0 && (
        <section className="rounded-xl border border-[#e2ddd1] bg-[#f8f6f1] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-[#1d9e75]">Revision Progress</p>
              <h3 className="mt-1 text-base font-bold text-[#13251d]">
                Attempt {revision.attemptNumber} of {revision.totalAttempts}
              </h3>
            </div>
            {revision.previousAttemptId && (
              <div className="flex flex-wrap gap-3 text-xs font-bold">
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 ${
                    (revision.scoreDelta ?? 0) >= 0
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-rose-200 bg-rose-50 text-rose-800"
                  }`}
                >
                  {(revision.scoreDelta ?? 0) >= 0 ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />}
                  Score {formatDelta(revision.scoreDelta)}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 ${
                    (revision.accuracyDelta ?? 0) >= 0
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-rose-200 bg-rose-50 text-rose-800"
                  }`}
                >
                  Accuracy {formatDelta(revision.accuracyDelta, "%")}
                </span>
              </div>
            )}
          </div>
          {Array.isArray(revision.history) && revision.history.length > 1 && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#d6d0c2] text-[10px] font-bold uppercase tracking-wider text-[#5b665f]">
                  <tr>
                    <th className="py-2 pr-3">Attempt</th>
                    <th className="py-2 pr-3">Score</th>
                    <th className="py-2 pr-3">Accuracy</th>
                    <th className="py-2 pr-3">Correct / Wrong</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e2ddd1]">
                  {revision.history.map((h) => (
                    <tr key={h.attemptId} className={h.attemptId === attemptId ? "bg-white font-bold" : ""}>
                      <td className="py-2 pr-3">#{h.attemptNumber}</td>
                      <td className="py-2 pr-3">{h.totalScore}</td>
                      <td className="py-2 pr-3">{Math.round(h.accuracy)}%</td>
                      <td className="py-2 pr-3">{h.correctCount} / {h.incorrectCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {(() => {
        const CONCEPT_TAGS = new Set(["CONCEPT-GAP", "APPLIED-LOGIC-GAP", "CAUSAL-BREAK", "DIRECTION-REVERSAL", "WEIGHT-FORMULA"]);
        const FACT_TAGS = new Set(["FACT-SWAP", "STATUTORY-CONFUSION", "EXTREME-TRAP"]);
        const TECH_TAGS = new Set(["NEG-STEM-MISS", "ELIMINATION-FAIL"]);
        let c = 0; let f = 0; let t = 0;
        for (const b of errorTags) {
          const up = String(b.tag || "").toUpperCase();
          const n = Number(b.count) || 0;
          if (CONCEPT_TAGS.has(up)) c += n;
          else if (FACT_TAGS.has(up)) f += n;
          else if (TECH_TAGS.has(up)) t += n;
        }
        const tot = c + f + t;
        if (tot === 0) return null;
        const cPct = Math.round((c / tot) * 100);
        const fPct = Math.round((f / tot) * 100);
        const tPct = Math.round((t / tot) * 100);
        const verdict =
          c > f + 1 || (c >= 2 && f === 0)
            ? "Lagging mainly in Concepts & Application"
            : f > c + 1 || (f >= 2 && c === 0)
            ? "Lagging mainly in Facts & Recall"
            : t > Math.max(c, f) && t >= 2
            ? "Losing marks mainly to Elimination / Question-Reading Errors"
            : "Mixed Concept & Fact gaps";
        return (
          <section className="rounded-xl border border-[#e2ddd1] bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-[#1d9e75]">Concept vs. Fact Diagnosis</p>
                <h3 className="mt-1 text-base font-black text-[#13251d]">{verdict}</h3>
              </div>
              <div className="flex flex-wrap gap-2 text-xs font-bold">
                <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-indigo-800">Concept: {c} ({cPct}%)</span>
                <span className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-amber-900">Facts: {f} ({fPct}%)</span>
                <span className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-800">Reading / Elim: {t} ({tPct}%)</span>
              </div>
            </div>
            <div className="flex h-3 w-full overflow-hidden rounded-full border border-[#e2ddd1] bg-[#f4efe4]">
              {cPct > 0 && <div className="h-full bg-indigo-600" style={{ width: `${cPct}%` }} />}
              {fPct > 0 && <div className="h-full bg-amber-500" style={{ width: `${fPct}%` }} />}
              {tPct > 0 && <div className="h-full bg-rose-600" style={{ width: `${tPct}%` }} />}
            </div>
          </section>
        );
      })()}

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="rounded-xl border border-[#e2ddd1] bg-white p-5">
          <p className="text-[10px] font-bold uppercase tracking-widest text-[#1d9e75]">Topic-Wise Coverage &amp; Accuracy</p>
          {topicRows.length === 0 ? (
            <p className="mt-3 text-sm text-[#5b665f]">No topic breakdown available for this attempt.</p>
          ) : (
            <div className="mt-4 space-y-3">
              {topicRows.map((row) => (
                <div key={row.topic} className="space-y-1.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                    <span className="font-semibold text-[#13251d]">{row.topic}</span>
                    <span className="text-xs text-[#5b665f]">
                      {row.correct}✓ · {row.incorrect}✗ · {row.skipped} skip ({row.attempted}/{row.total}) —{" "}
                      <strong className={row.accuracy >= 60 ? "text-emerald-700" : row.accuracy >= 35 ? "text-amber-700" : "text-rose-700"}>
                        {row.accuracy}%
                      </strong>
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#efeae0]">
                    <div
                      className={`h-full ${row.accuracy >= 60 ? "bg-[#1a3a2a]" : row.accuracy >= 35 ? "bg-amber-500" : "bg-rose-500"}`}
                      style={{ width: `${row.accuracy}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-[#e2ddd1] bg-white p-5">
          <p className="text-[10px] font-bold uppercase tracking-widest text-[#1d9e75]">Confidence Calibration</p>
          {confidenceRows.length === 0 ? (
            <p className="mt-3 text-sm text-[#5b665f]">No confidence tags were recorded for this attempt.</p>
          ) : (
            <div className="mt-4 space-y-3">
              {confidenceRows.map((row) => (
                <div key={row.level} className="flex items-center justify-between gap-3 rounded-lg border border-[#ece7dc] bg-[#f8f6f1] px-4 py-3">
                  <div>
                    <p className="text-sm font-semibold text-[#13251d]">{row.label}</p>
                    <p className="text-xs text-[#5b665f]">{row.count} questions</p>
                  </div>
                  <span
                    className={`rounded-md px-2.5 py-1 text-sm font-bold ${
                      row.accuracy >= 65
                        ? "bg-emerald-100 text-emerald-800"
                        : row.accuracy >= 40
                        ? "bg-amber-100 text-amber-800"
                        : "bg-rose-100 text-rose-800"
                    }`}
                  >
                    {row.accuracy}%
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="rounded-xl border border-[#e2ddd1] bg-white p-5">
        <p className="text-[10px] font-bold uppercase tracking-widest text-[#1d9e75]">Error-Tag Diagnosis (Wrong Answers)</p>
        {errorTags.length === 0 ? (
          <p className="mt-3 text-sm text-[#5b665f]">No tagged error traps triggered in this attempt.</p>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {errorTags.map((bucket) => (
              <div key={bucket.tag} className="rounded-lg border border-rose-200 bg-rose-50/70 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold tracking-wide text-rose-900">{bucket.tag}</span>
                  <span className="rounded-full bg-rose-700 px-2 py-0.5 text-[11px] font-bold text-white">
                    {bucket.count}
                  </span>
                </div>
                {Array.isArray(bucket.questions) && bucket.questions.length > 0 && (
                  <p className="mt-2 text-xs text-rose-800">
                    Questions: {bucket.questions.map((n) => `Q${n}`).join(", ")}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-[#e2ddd1] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#ece7dc] pb-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-[#1d9e75]">Detailed Review</p>
            <h3 className="mt-1 text-lg font-bold text-[#13251d]">
              Question-by-Question Logic ({reviewItems.length} Questions)
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <div className="inline-flex rounded-lg border border-[#d6d0c2] bg-white p-0.5 text-[11px] font-bold">
              {(["EN", "HI", "BOTH"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setReviewLang(m)}
                  className={`rounded-md px-2.5 py-1 ${
                    reviewLang === m ? "bg-[#1a3a2a] text-white" : "text-[#4a564f]"
                  }`}
                >
                  {m === "EN" ? "EN" : m === "HI" ? "हि" : "Both"}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#d6d0c2] bg-white px-3 text-xs font-bold text-[#13251d] hover:bg-[#f4f1ea]"
            >
              <Printer className="h-3.5 w-3.5" />
              Print / PDF
            </button>
          </div>
        </div>

        {/* Filter + Search + Q# Jump Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["ALL", `All (${counts.all})`],
                ["WRONG", `Wrong (${counts.wrong})`],
                ["SKIPPED", `Skipped (${counts.skipped})`],
                ["CORRECT", `Correct (${counts.correct})`],
              ] as [ReviewFilter, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`min-h-9 rounded-lg border px-3 text-xs font-bold transition-colors ${
                  filter === key
                    ? "border-[#1a3a2a] bg-[#1a3a2a] text-white"
                    : "border-[#d6d0c2] bg-white text-[#13251d] hover:bg-[#f4f1ea]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-[#788079]" />
              <input
                type="text"
                value={reviewSearch}
                onChange={(e) => setReviewSearch(e.target.value)}
                placeholder="Search keyword…"
                className="h-8 w-44 rounded-lg border border-[#d6d0c2] bg-[#fdfcf9] pl-8 pr-2.5 text-xs"
              />
            </div>
            <input
              type="number"
              min={1}
              value={jumpQ}
              onChange={(e) => setJumpQ(e.target.value)}
              placeholder="Jump Q#"
              className="h-8 w-24 rounded-lg border border-[#d6d0c2] bg-[#fdfcf9] px-2.5 text-xs font-bold"
            />
          </div>
        </div>

        {reviewLoading ? (
          <div className="flex items-center gap-2 py-8 text-sm font-semibold text-[#5b665f]">
            <RefreshCw className="h-4 w-4 animate-spin" /> Loading full question diagnostics…
          </div>
        ) : reviewError ? (
          <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-800">
            <span className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4" /> {reviewError}
            </span>
            <button
              type="button"
              onClick={loadReview}
              className="min-h-10 rounded-md border border-rose-300 bg-white px-3 text-xs font-bold text-rose-800 hover:bg-rose-100"
            >
              Retry
            </button>
          </div>
        ) : filteredItems.length === 0 ? (
          <p className="py-6 text-sm text-[#5b665f]">No questions match the selected filter/search.</p>
        ) : (
          <div className="mt-2 space-y-5">
            {filteredItems.map((item, idx) => {
              const qNum = item.question_number ?? idx + 1;
              const selectedKey = item.selected_option ? item.selected_option.trim().toUpperCase() : null;
              const correctKey = item.correct_option ? item.correct_option.trim().toUpperCase() : null;
              const status: "CORRECT" | "WRONG" | "SKIPPED" = !selectedKey
                ? "SKIPPED"
                : item.is_correct
                ? "CORRECT"
                : "WRONG";
              const optionEntries = getOptionEntries(item.options_en, item.options_hi);
              const diag = item.diagnostic;
              const diagOptions = diag?.options ?? {};
              const selectedDiag =
                item.selected_option_diagnostic ??
                (selectedKey ? diagOptions[selectedKey.toLowerCase()] : undefined);
              const isAllOpen = Boolean(expandedAllOptions[item.id]);

              return (
                <article
                  key={item.id}
                  className={`rounded-xl border p-5 break-inside-avoid ${
                    status === "CORRECT"
                      ? "border-emerald-200 bg-emerald-50/25"
                      : status === "WRONG"
                      ? "border-rose-200 bg-rose-50/25"
                      : "border-[#e2ddd1] bg-[#f8f6f1]/60"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ece7dc] pb-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex h-7 items-center rounded-md bg-[#1a3a2a] px-2.5 text-xs font-bold text-white">
                        Q{qNum}
                      </span>
                      <span className="text-xs font-semibold text-[#4a564f]">
                        {item.subject} · {item.topic}
                      </span>
                      <span className="rounded-md border border-[#d6d0c2] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#4a564f]">
                        {confidenceLabel(item.confidence_level)}
                      </span>
                      {typeof item.time_taken_seconds === "number" && (
                        <span className="text-[11px] text-[#5b665f]">{item.time_taken_seconds}s</span>
                      )}
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        status === "CORRECT"
                          ? "bg-emerald-100 text-emerald-800"
                          : status === "WRONG"
                          ? "bg-rose-100 text-rose-800"
                          : "bg-zinc-200 text-zinc-700"
                      }`}
                    >
                      {status === "CORRECT" ? <CheckCircle2 className="h-3.5 w-3.5" /> : status === "WRONG" ? <XCircle className="h-3.5 w-3.5" /> : null}
                      {status === "CORRECT" ? "Correct" : status === "WRONG" ? `Wrong (Picked ${selectedKey}, Ans ${correctKey})` : `Skipped (Ans ${correctKey})`}
                    </span>
                  </div>

                  <div className="mt-4 text-[15px] md:text-[16px] font-medium leading-[1.65] text-[#13251d]">
                    {renderLangText(item.text_en, item.text_hi)}
                  </div>

                  <div className="mt-4 grid gap-2 sm:grid-cols-2">
                    {optionEntries.map((opt) => {
                      const isCorrectOpt = correctKey === opt.key;
                      const isSelectedOpt = selectedKey === opt.key;
                      let cls = "border-[#e2ddd1] bg-white text-[#13251d]";
                      if (isCorrectOpt) cls = "border-emerald-500 bg-emerald-50 text-emerald-950";
                      else if (isSelectedOpt && !isCorrectOpt) cls = "border-rose-400 bg-rose-50 text-rose-950";
                      return (
                        <div key={opt.key} className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-[14px] leading-[1.5] ${cls}`}>
                          <span
                            className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-xs font-bold ${
                              isCorrectOpt
                                ? "bg-emerald-600 text-white"
                                : isSelectedOpt
                                ? "bg-rose-600 text-white"
                                : "bg-[#f1ede4] text-[#4a564f]"
                            }`}
                          >
                            {opt.key}
                          </span>
                          <div className="min-w-0 flex-1">
                            {renderLangText(opt.textEn, opt.textHi)}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {(diag?.capability_tested || diag?.core_trap || selectedDiag) && (
                    <div className="mt-4 space-y-2.5 rounded-lg border border-[#d6d0c2] bg-white p-4 text-sm">
                      {diag?.capability_tested && (
                        <p>
                          <span className="font-bold text-[#1a3a2a]">Capability Tested: </span>
                          <span className="text-[#2f3b34]">{diag.capability_tested}</span>
                        </p>
                      )}
                      {diag?.core_trap && (
                        <p>
                          <span className="font-bold text-amber-800">Core Trap: </span>
                          <span className="text-[#2f3b34]">{diag.core_trap}</span>
                        </p>
                      )}
                      {status === "WRONG" && selectedDiag && (
                        <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 p-3 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold text-rose-900">Why Option {selectedKey} was wrong:</span>
                            {(selectedDiag.error_tags ?? []).map((tag) => (
                              <span key={tag} className="rounded bg-rose-700 px-1.5 py-0.5 text-[10px] font-bold text-white">
                                {tag}
                              </span>
                            ))}
                          </div>
                          {(selectedDiag.reason || selectedDiag.diagnosis_en || selectedDiag.diagnosis_hi) && (
                            <div className="text-sm text-rose-950">
                              {renderLangText(selectedDiag.reason || selectedDiag.diagnosis_en, selectedDiag.diagnosis_hi)}
                            </div>
                          )}
                          {selectedDiag.fix && (
                            <p className="text-sm text-[#1a3a2a]">
                              <span className="font-bold">How to fix: </span>
                              {selectedDiag.fix}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {(item.explanation_en || item.explanation_hi) && (
                    <div className="mt-3 rounded-lg border border-[#b9d9cd] bg-[#eef5f1] p-4 text-sm leading-relaxed text-[#13251d]">
                      <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-[#1a3a2a]">Explanation</p>
                      {renderLangText(item.explanation_en, item.explanation_hi)}
                    </div>
                  )}

                  {Object.keys(diagOptions).length > 0 && (
                    <div className="mt-3 print:hidden">
                      <button
                        type="button"
                        onClick={() => toggleAllOptions(item.id)}
                        className="inline-flex min-h-9 items-center gap-1.5 text-xs font-bold text-[#1a3a2a] hover:underline"
                      >
                        {isAllOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                        {isAllOpen ? "Hide" : "Inspect"} logic for all options (A / B / C / D)
                      </button>
                      {isAllOpen && (
                        <div className="mt-2 grid gap-2 sm:grid-cols-2">
                          {["a", "b", "c", "d"].map((k) => {
                            const entry = diagOptions[k];
                            if (!entry) return null;
                            return (
                              <div key={k} className="rounded-lg border border-[#e2ddd1] bg-[#f8f6f1] p-3 text-xs space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-bold text-[#13251d]">Option {k.toUpperCase()}</span>
                                  {(entry.error_tags ?? []).map((tag) => (
                                    <span key={tag} className="rounded bg-[#1a3a2a] px-1.5 py-0.5 text-[10px] font-bold text-white">
                                      {tag}
                                    </span>
                                  ))}
                                </div>
                                {(entry.reason || entry.diagnosis_en || entry.diagnosis_hi) && (
                                  <div className="text-[#2f3b34]">
                                    {renderLangText(entry.reason || entry.diagnosis_en, entry.diagnosis_hi)}
                                  </div>
                                )}
                                {entry.fix && (
                                  <p className="text-[#1a3a2a]">
                                    <span className="font-bold">Fix: </span>
                                    {entry.fix}
                                  </p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
