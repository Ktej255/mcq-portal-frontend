"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import {
  dashboardService,
  type MultiPaperPatternsReport,
} from "@/services/api/dashboardService";
import { Button } from "@/components/ui/button";

const WINDOW_OPTIONS = [
  { label: "Last 5", value: 5 },
  { label: "Last 10", value: 10 },
  { label: "Last 20", value: 20 },
  { label: "All Papers", value: 100 },
];

export function MultiPaperPatternPanel() {
  const [limit, setLimit] = useState<number>(10);
  const [data, setData] = useState<MultiPaperPatternsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPatterns = useCallback(async (win: number) => {
    setLoading(true);
    setError(null);
    try {
      const res = await dashboardService.getPatterns(win);
      setData(res);
    } catch {
      setError("Could not load multi-paper mistake patterns. Please retry.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPatterns(limit);
  }, [limit, loadPatterns]);

  return (
    <section className="rounded-2xl border border-[#e2ddd1] bg-white p-5 sm:p-6 shadow-sm space-y-5 font-sans text-[#13251d]">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#ece7dc] pb-4">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[#1d9e75]">
            Multi-Paper Performance &amp; Mistake Patterns
          </p>
          <h2 className="mt-1 text-xl font-black text-[#13251d]">
            Across Your Recent Papers
          </h2>
          <p className="mt-0.5 text-xs text-[#5d675f]">
            Spots recurring mistakes, topics you improved on, and whether Concept or Fact errors are dropping over time.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {WINDOW_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setLimit(opt.value)}
              className={`min-h-9 rounded-lg border px-3 text-xs font-bold transition ${
                limit === opt.value
                  ? "border-[#1a3a2a] bg-[#1a3a2a] text-white"
                  : "border-[#d8d1c2] bg-[#faf8f3] text-[#4f5952] hover:bg-[#efeae0]"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {loading && (
        <div className="flex items-center justify-center gap-2 py-8 text-sm font-semibold text-[#5d675f]">
          <Loader2 className="h-4 w-4 animate-spin text-[#1a3a2a]" />
          Analyzing your submitted papers...
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-800"
        >
          <span>{error}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadPatterns(limit)}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            Retry
          </Button>
        </div>
      )}

      {!loading && !error && data && data.paperCount === 0 && (
        <p className="text-sm text-[#5d675f]">
          Submit your first MCQ paper to start tracking recurring mistakes and improvement trends.
        </p>
      )}

      {!loading && !error && data && data.paperCount > 0 && (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-[#b9d9cd] bg-[#eef5f1] p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#1d9e75]">Papers Analyzed</p>
              <p className="mt-1 text-2xl font-black text-[#1a3a2a]">{data.paperCount}</p>
              <p className="text-[11px] text-[#4f5952]">of {data.totalSubmittedCount} total submitted</p>
            </div>
            <div className="rounded-xl border border-[#e2ddd1] bg-[#f8f6f1] p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#5d675f]">Average Score</p>
              <p className="mt-1 text-2xl font-black text-[#13251d]">
                {data.overallAvgScore !== null ? data.overallAvgScore : "—"}
              </p>
            </div>
            <div className="rounded-xl border border-[#e2ddd1] bg-[#f8f6f1] p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#5d675f]">Average Accuracy</p>
              <p className="mt-1 text-2xl font-black text-[#13251d]">
                {data.overallAvgAccuracy !== null ? `${data.overallAvgAccuracy}%` : "—"}
              </p>
            </div>
            <div className="rounded-xl border border-[#e2ddd1] bg-[#f8f6f1] p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#5d675f]">Error Mix</p>
              <p className="mt-2 text-xs font-bold text-[#13251d]">
                <span className="text-indigo-700">{data.conceptVsFactOverall.conceptPct}% Concept</span> ·{" "}
                <span className="text-amber-700">{data.conceptVsFactOverall.factPct}% Fact</span> ·{" "}
                <span className="text-rose-700">{data.conceptVsFactOverall.techniquePct}% Elim</span>
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-[#e2ddd1] bg-[#faf8f3] p-4 space-y-3">
            <p className="text-xs font-black uppercase tracking-wider text-[#5d675f]">
              Paper-by-Paper Accuracy Trend
            </p>
            <div className="flex items-end gap-2 overflow-x-auto pb-2 min-h-[120px]">
              {data.scoreTrend.map((p) => (
                <div key={p.attemptId} className="flex flex-col items-center gap-1 min-w-[44px]">
                  <span className="text-[10px] font-black text-[#1a3a2a]">{Math.round(p.accuracy)}%</span>
                  <div className="w-7 h-20 rounded-t bg-[#e7e1d5] flex items-end overflow-hidden">
                    <div
                      className={`w-full rounded-t ${
                        p.accuracy >= 70
                          ? "bg-[#1a3a2a]"
                          : p.accuracy >= 45
                          ? "bg-amber-500"
                          : "bg-rose-500"
                      }`}
                      style={{ height: `${Math.max(6, Math.min(100, Math.round(p.accuracy)))}%` }}
                      title={`Paper ${p.paperNumber}: ${p.score}/${p.maxScore} (${p.accuracy}%) — Top mistake: ${p.topMistakeTag ?? "None"}`}
                    />
                  </div>
                  <span className="text-[10px] font-bold text-[#5d675f]">P{p.paperNumber}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-emerald-900">
                <TrendingUp className="h-4 w-4" />
                Mistakes You Reduced / Improved
              </div>
              {data.overcomeMistakes.length === 0 && (data.topicImprovements?.length ?? 0) === 0 ? (
                <p className="text-xs text-[#4f5952]">
                  {data.paperCount < 2
                    ? "Submit at least 2 papers to compare earlier vs. recent mistakes."
                    : "No mistake category dropped by 50%+ yet. Keep revising the persistent gaps below."}
                </p>
              ) : (
                <div className="space-y-2">
                  {data.overcomeMistakes.map((m) => (
                    <div key={m.tag} className="flex items-center justify-between rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-black text-emerald-900">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        {m.tag}
                      </span>
                      <span className="text-[#4f5952]">
                        {m.earlyPerPaper}/paper → <strong className="text-emerald-700">{m.recentPerPaper}/paper</strong>
                      </span>
                    </div>
                  ))}
                  {data.topicImprovements?.map((t) => (
                    <div key={t.topic} className="flex items-center justify-between rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs">
                      <span className="font-bold text-emerald-900">{t.topic}</span>
                      <span className="text-[#4f5952]">
                        {t.earlyAccuracy}% → <strong className="text-emerald-700">{t.recentAccuracy}%</strong>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-rose-900">
                <TrendingDown className="h-4 w-4" />
                Recurring / Persistent Mistakes
              </div>
              {data.persistentWeaknesses.length === 0 && data.recurringMistakes.length === 0 ? (
                <p className="text-xs text-[#4f5952]">No recurring tagged mistakes detected in this window.</p>
              ) : (
                <div className="space-y-2">
                  {(data.persistentWeaknesses.length > 0 ? data.persistentWeaknesses : data.recurringMistakes).map((m) => (
                    <div key={m.tag} className="flex items-center justify-between rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-black text-rose-900">
                        <AlertTriangle className="h-3.5 w-3.5 text-rose-600" />
                        {m.tag}
                      </span>
                      <span className="text-[#4f5952]">
                        ×{m.totalCount} across P{m.papersAffected.join(", P")}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {(data.conceptVsFactShift || data.confidenceTrend?.earlySureShotWrongPct !== null) && (
            <div className="grid gap-4 md:grid-cols-2">
              {data.conceptVsFactShift && (
                <div className="rounded-xl border border-[#e2ddd1] bg-[#faf8f3] p-4 space-y-2 text-xs">
                  <p className="font-black uppercase tracking-wider text-[#5d675f]">
                    Concept vs. Fact Shift (Early vs. Recent)
                  </p>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#4f5952]">
                      Earlier ({data.conceptVsFactShift.earlyPapersCount} papers):
                    </span>
                    <span className="font-bold text-[#13251d]">
                      {data.conceptVsFactShift.early.conceptPct}% C · {data.conceptVsFactShift.early.factPct}% F ·{" "}
                      {data.conceptVsFactShift.early.techniquePct}% E
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#4f5952]">
                      Recent ({data.conceptVsFactShift.recentPapersCount} papers):
                    </span>
                    <span className="font-bold text-[#1a3a2a]">
                      {data.conceptVsFactShift.recent.conceptPct}% C · {data.conceptVsFactShift.recent.factPct}% F ·{" "}
                      {data.conceptVsFactShift.recent.techniquePct}% E
                    </span>
                  </div>
                </div>
              )}

              {data.confidenceTrend && data.confidenceTrend.earlySureShotWrongPct !== null && (
                <div className="rounded-xl border border-[#e2ddd1] bg-[#faf8f3] p-4 space-y-2 text-xs">
                  <p className="font-black uppercase tracking-wider text-[#5d675f]">
                    Sure-Shot Error Rate (Overconfidence Check)
                  </p>
                  <p className="text-sm font-bold text-[#13251d]">
                    Earlier: <span className="text-rose-700">{data.confidenceTrend.earlySureShotWrongPct}% wrong</span>{" "}
                    → Recent: <span className="text-[#1a3a2a]">{data.confidenceTrend.recentSureShotWrongPct ?? 0}% wrong</span>
                  </p>
                </div>
              )}
            </div>
          )}

          <p className="text-[11px] text-[#6f7770] italic">{data.boundaryNote}</p>
        </div>
      )}
    </section>
  );
}
