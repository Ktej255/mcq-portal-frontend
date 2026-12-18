"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, BarChart3, RefreshCw, Target } from "lucide-react";
import { gsLmsService } from "@/services/api/gsLmsService";
import type { ProgressOut, ReadinessOut } from "@/services/api/gsLmsService";
import { dashboardService, type PerformanceReport } from "@/services/api/dashboardService";
import { useApiConfig } from "@/lib/hooks/useApi";
import { DiagnosticAttemptReport } from "@/components/upsc/DiagnosticAttemptReport";

/**
 * LMS Progress Card — shown at top of the Reports page.
 * When `?attemptId=...` is present in the URL, also renders the full
 * in-depth Prelims diagnostic report (Revision Progress, Topic Coverage,
 * Confidence Calibration, Error-Tag Diagnosis, and Question-by-Question
 * per-option wrong-choice logic).
 */
export function LmsProgressCard() {
  const { isLoaded, isSignedIn } = useApiConfig();
  const [progress, setProgress] = useState<ProgressOut | null>(null);
  const [readiness, setReadiness] = useState<ReadinessOut | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [activeAttemptId, setActiveAttemptId] = useState<string | null>(null);
  const [diagReport, setDiagReport] = useState<PerformanceReport | null>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [diagError, setDiagError] = useState<string | null>(null);

  // Track ?attemptId= in URL (including history.replaceState updates from the reports list)
  useEffect(() => {
    const sync = () => {
      if (typeof window === "undefined") return;
      const id = new URLSearchParams(window.location.search).get("attemptId");
      setActiveAttemptId((prev) => (prev === id ? prev : id));
    };
    sync();
    window.addEventListener("popstate", sync);
    const interval = window.setInterval(sync, 400);
    return () => {
      window.removeEventListener("popstate", sync);
      window.clearInterval(interval);
    };
  }, []);

  const fetchDiagReport = useCallback((attemptId: string) => {
    setDiagLoading(true);
    setDiagError(null);
    dashboardService
      .getReport(attemptId)
      .then((rep) => {
        setDiagReport(rep);
      })
      .catch(() => {
        setDiagReport(null);
        setDiagError("In-depth diagnostic report could not be loaded. Please retry.");
      })
      .finally(() => {
        setDiagLoading(false);
      });
  }, []);

  useEffect(() => {
    if (!activeAttemptId || !isLoaded || !isSignedIn) {
      setDiagReport(null);
      setDiagError(null);
      setDiagLoading(false);
      return;
    }
    fetchDiagReport(activeAttemptId);
  }, [activeAttemptId, isLoaded, isSignedIn, fetchDiagReport]);

  const fetchLmsData = useCallback(() => {
    if (!isLoaded || !isSignedIn) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setFetchError(null);
    Promise.all([
      gsLmsService.getProgress("geography"),
      gsLmsService.getReadiness("geography", { persist: false }),
    ])
      .then(([prog, ready]) => {
        setProgress(prog);
        setReadiness(ready);
      })
      .catch((err) => {
        setFetchError(err instanceof Error ? err.message : "Unable to reach LMS server");
      })
      .finally(() => setLoading(false));
  }, [isLoaded, isSignedIn]);

  useEffect(() => {
    const requestTimer = window.setTimeout(() => {
      fetchLmsData();
    }, 0);
    return () => window.clearTimeout(requestTimer);
  }, [fetchLmsData]);

  // When viewing a specific Prelims attempt report, show the full diagnostic breakdown first
  if (activeAttemptId) {
    return (
      <section className="mb-6 rounded-2xl border border-[#e2ddd1] bg-white p-5 sm:p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-[#1d9e75]">
              UPSC 2027 Prelims • Attempt #{activeAttemptId}
            </p>
            <h2 className="mt-1 text-2xl font-black tracking-tight text-[#13251d]">
              In-Depth Diagnostic Report
            </h2>
          </div>
          <Link
            href="/history"
            className="inline-flex min-h-10 items-center rounded-lg border border-[#d6d0c2] bg-white px-4 text-xs font-bold text-[#13251d] hover:bg-[#f4f1ea]"
          >
            ← Back to My Results
          </Link>
        </div>

        {diagLoading && (
          <div className="mt-5 flex items-center gap-2 text-sm font-semibold text-[#5b665f]">
            <RefreshCw className="h-4 w-4 animate-spin" /> Loading score, error tags, and all questions…
          </div>
        )}

        {diagError && (
          <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-800">
            <span>{diagError}</span>
            <button
              type="button"
              onClick={() => fetchDiagReport(activeAttemptId)}
              className="min-h-10 rounded-md border border-rose-300 bg-white px-3 text-xs font-bold text-rose-800 hover:bg-rose-100"
            >
              Retry
            </button>
          </div>
        )}

        {diagReport && !diagLoading && (
          <DiagnosticAttemptReport attemptId={activeAttemptId} report={diagReport} />
        )}
      </section>
    );
  }

  if (loading && !progress && !readiness) return null;

  if (fetchError && !progress && !readiness) {
    return (
      <section className="mb-6 rounded-2xl border border-[#e8b061] bg-[#fff8ed] p-4 text-[#6f4a12]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-5 w-5 text-[#9b6517]" />
            <p className="text-sm font-bold">Unable to load Geography LMS progress ({fetchError})</p>
          </div>
          <button
            type="button"
            onClick={fetchLmsData}
            className="inline-flex min-h-11 items-center rounded-md bg-[#1a3a2a] px-4 text-xs font-black text-white hover:bg-[#10291d]"
          >
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Retry LMS Progress
          </button>
        </div>
      </section>
    );
  }

  if (!progress && !readiness) return null;

  return (
    <section className="mb-6 rounded-2xl border border-[#b9d9cd] bg-[#e7f5ee] p-5 shadow-sm">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-5 w-5 text-[#1d9e75]" />
          <h2 className="text-lg font-black text-[#1a3a2a]">Geography LMS Progress</h2>
        </div>
        <Link
          href="/upsc/geography/lms/gaps"
          className="inline-flex min-h-11 items-center text-xs font-bold text-[#1d9e75] hover:underline"
        >
          Full readiness analysis →
        </Link>
      </div>

      {/* Overall Progress */}
      {progress && (
        <div className="grid gap-3 sm:grid-cols-3 mb-4">
          <div className="rounded-xl border border-[#dcd5c7] bg-white p-4">
            <p className="text-[10px] font-black uppercase tracking-wide text-[#1d9e75]">Overall</p>
            <p className="mt-1 text-2xl font-black text-[#1a3a2a]">{Math.round(progress.overall_percent)}%</p>
            <p className="text-xs text-[#536259]">{progress.completed_topics}/{progress.total_topics} topics</p>
          </div>
          <div className="rounded-xl border border-[#dcd5c7] bg-white p-4">
            <p className="text-[10px] font-black uppercase tracking-wide text-[#1d9e75]">Completed</p>
            <p className="mt-1 text-2xl font-black text-[#1a3a2a]">{progress.completed_topics}</p>
            <p className="text-xs text-[#536259]">topics finished</p>
          </div>
          <div className="rounded-xl border border-[#dcd5c7] bg-white p-4">
            <p className="text-[10px] font-black uppercase tracking-wide text-[#1d9e75]">Remaining</p>
            <p className="mt-1 text-2xl font-black text-[#1a3a2a]">{progress.total_topics - progress.completed_topics}</p>
            <p className="text-xs text-[#536259]">topics to go</p>
          </div>
        </div>
      )}

      {/* Per-Mega-Topic Progress */}
      {progress && progress.mega_topics.length > 0 && (
        <div className="mb-4">
          <p className="text-xs font-bold text-[#536259] mb-2">Per-section progress:</p>
          <div className="space-y-2">
            {progress.mega_topics.map((mt) => (
              <div key={mt.node_id} className="flex items-center gap-3">
                <span className="text-xs font-bold text-[#1a3a2a] w-40 truncate">{mt.title}</span>
                <div className="flex-1 h-2 bg-[#dcd5c7] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#1d9e75] rounded-full transition-all"
                    style={{ width: `${mt.completion_percent}%` }}
                  />
                </div>
                <span className="text-xs font-bold text-[#536259] w-10 text-right">
                  {Math.round(mt.completion_percent)}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Readiness Summary */}
      {readiness && (
        <div
          className={`rounded-xl border p-3 ${
            readiness.summary.band_suppressed
              ? "border-[#ef9f27]/30 bg-[#fff8e8]"
              : "border-[#b9d9cd] bg-[#e7f5ee]"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Target
                className={`h-4 w-4 ${
                  readiness.summary.band_suppressed
                    ? "text-[#ef9f27]"
                    : "text-[#0f6b4f]"
                }`}
              />
              <p
                className={`text-xs font-bold ${
                  readiness.summary.band_suppressed
                    ? "text-[#6f4a12]"
                    : "text-[#0f6b4f]"
                }`}
              >
                {readiness.summary.band_suppressed
                  ? "Readiness band withheld"
                  : `Readiness band: ${readiness.summary.band.replace(/_/g, " ").toLowerCase()}`}
              </p>
            </div>
            <p
              className={`text-[11px] font-semibold ${
                readiness.summary.band_suppressed
                  ? "text-[#6f4a12]/80"
                  : "text-[#0f6b4f]/80"
              }`}
            >
              {Math.round(readiness.evidence.assessed_demand_pct)}% of demand assessed
            </p>
          </div>

          {readiness.summary.band_suppressed ? (
            <p className="mt-1.5 text-[11px] leading-snug text-[#6f4a12]/80">
              Not enough tested demand for a band. Unassessed topics are not
              treated as weak; they need a diagnostic first.
            </p>
          ) : null}

          {readiness.next_actions.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {readiness.next_actions.slice(0, 3).map((action) => (
                <Link
                  key={action.node_id}
                  href={`/upsc/geography/lms/topic/${action.node_id}`}
                  className="inline-flex min-h-11 items-center rounded-md border border-[#dcd5c7] bg-white px-3 py-1 text-xs font-bold text-[#1a3a2a] hover:border-[#1d9e75]"
                >
                  {action.title} · {action.marks_at_stake.toFixed(1)} marks
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
