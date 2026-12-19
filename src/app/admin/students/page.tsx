"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  FileBarChart2,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Timer,
  Users,
  X,
} from "lucide-react";
import {
  adminMonitorService,
  type AdminAttemptDetailResponse,
  type ConceptVsFactSummary,
  type MonitorAttemptSummary,
  type MonitorStudent,
  type StudentMonitorResponse,
} from "@/services/api/adminMonitorService";
import { DiagnosticAttemptReport } from "@/components/upsc/DiagnosticAttemptReport";
import { Button } from "@/components/ui/button";

type DetailTab = "REPORT" | "INTEGRITY" | "PACING";

const POLL_INTERVAL_MS = 10000;

function formatIST(iso: string | null | undefined, withSeconds = false): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: withSeconds ? "2-digit" : undefined,
    hour12: true,
  })} IST`;
}

function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || seconds <= 0) return "—";
  const total = Math.round(seconds);
  if (total < 60) return `${total}s`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m < 60) return s > 0 ? `${m}m ${s}s` : `${m}m`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return `${h}h ${rm}m`;
}

function confidenceLabel(raw: string | null | undefined): string {
  if (!raw) return "—";
  const map: Record<string, string> = {
    HUNDRED_PERCENT: "Sure Shot",
    FAIRLY_SURE: "Sure Shot",
    FIFTY_FIFTY: "50/50",
    EDUCATED_GUESS: "1 Option Known",
    BLIND_GUESS: "Blind Guess",
  };
  return map[raw.toUpperCase()] ?? raw;
}

function statusPill(status: MonitorStudent["status"]) {
  switch (status) {
    case "LIVE":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-black uppercase tracking-wide text-emerald-800">
          <span className="h-2 w-2 rounded-full bg-emerald-600 animate-pulse" />
          Live Now
        </span>
      );
    case "IN_PROGRESS":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-black uppercase tracking-wide text-amber-800">
          <Clock className="h-3 w-3" />
          In Progress
        </span>
      );
    case "SUBMITTED":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-[#1d9e75]/40 bg-[#eef5f1] px-2.5 py-0.5 text-[11px] font-black uppercase tracking-wide text-[#1a3a2a]">
          <CheckCircle2 className="h-3 w-3 text-[#1d9e75]" />
          Submitted
        </span>
      );
    case "LOGGED_IN":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11px] font-black uppercase tracking-wide text-sky-800">
          Logged In
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-[#d8d1c2] bg-[#f4efe4] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-[#5d675f]">
          Not Logged In
        </span>
      );
  }
}

function conceptFactBadge(cvf: ConceptVsFactSummary | null | undefined) {
  if (!cvf || cvf.primaryGap === "NO_DATA") {
    return <span className="text-xs text-[#6f7770]">—</span>;
  }
  if (cvf.primaryGap === "CONCEPT_HEAVY") {
    return (
      <span className="inline-flex items-center rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-800">
        Concept Gap ({cvf.conceptPct}%)
      </span>
    );
  }
  if (cvf.primaryGap === "FACT_HEAVY") {
    return (
      <span className="inline-flex items-center rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-900">
        Fact Recall ({cvf.factPct}%)
      </span>
    );
  }
  if (cvf.primaryGap === "TECHNIQUE_HEAVY") {
    return (
      <span className="inline-flex items-center rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-800">
        Reading / Elim ({cvf.techniquePct}%)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded border border-[#d8d1c2] bg-[#f4efe4] px-2 py-0.5 text-[11px] font-bold text-[#3a453e]">
      Mixed ({cvf.conceptPct}% C / {cvf.factPct}% F)
    </span>
  );
}

function ConceptVsFactCard({ data }: { data: ConceptVsFactSummary }) {
  if (!data || data.totalErrors === 0) {
    return (
      <div className="rounded-xl border border-[#e2ddd1] bg-[#f8f6f1] p-4 text-sm text-[#5d675f]">
        No tagged wrong-answer errors yet to classify Concept vs. Fact gaps.
      </div>
    );
  }

  return (
    <section className="rounded-xl border border-[#e2ddd1] bg-white p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[#1d9e75]">
            Concept vs. Fact Diagnosis
          </p>
          <h3 className="mt-1 text-lg font-black text-[#13251d]">{data.verdict}</h3>
          <p className="mt-0.5 text-xs text-[#5d675f]">
            Derived from {data.totalErrors} tagged error signals across this student&apos;s wrong answers.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs font-bold">
          <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-indigo-800">
            Concept &amp; Logic: {data.conceptCount} ({data.conceptPct}%)
          </span>
          <span className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-amber-900">
            Facts &amp; Recall: {data.factCount} ({data.factPct}%)
          </span>
          <span className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-800">
            Reading / Elimination: {data.techniqueCount} ({data.techniquePct}%)
          </span>
        </div>
      </div>

      {/* Stacked bar */}
      <div className="flex h-3.5 w-full overflow-hidden rounded-full border border-[#e2ddd1] bg-[#f4efe4]">
        {data.conceptPct > 0 && (
          <div
            className="h-full bg-indigo-600"
            style={{ width: `${data.conceptPct}%` }}
            title={`Concept & Logic: ${data.conceptPct}%`}
          />
        )}
        {data.factPct > 0 && (
          <div
            className="h-full bg-amber-500"
            style={{ width: `${data.factPct}%` }}
            title={`Facts & Recall: ${data.factPct}%`}
          />
        )}
        {data.techniquePct > 0 && (
          <div
            className="h-full bg-rose-600"
            style={{ width: `${data.techniquePct}%` }}
            title={`Reading / Elimination: ${data.techniquePct}%`}
          />
        )}
      </div>

      {data.breakdown.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {data.breakdown.map((item) => (
            <div
              key={item.tag}
              className="rounded-lg border border-[#e2ddd1] bg-[#faf8f3] px-3 py-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-black text-[#13251d]">{item.tag}</span>
                <span className="rounded bg-[#1a3a2a] px-1.5 py-0.5 text-[10px] font-bold text-white">
                  ×{item.count}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-[#5d675f]">
                {item.category}
                {item.questions.length > 0
                  ? ` · Q${item.questions.slice().sort((a, b) => a - b).join(", Q")}`
                  : ""}
              </p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export default function AdminStudentMonitorPage() {
  const [data, setData] = useState<StudentMonitorResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [includeAdmins, setIncludeAdmins] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  // Attempt detail modal state
  const [selectedAttemptId, setSelectedAttemptId] = useState<number | null>(null);
  const [detail, setDetail] = useState<AdminAttemptDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>("REPORT");

  const fetchMonitor = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await adminMonitorService.getStudentMonitor(includeAdmins);
        setData(res);
        setLastUpdated(new Date().toISOString());
      } catch {
        setError("Could not load live student monitoring data. Check your admin session and backend connection.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [includeAdmins],
  );

  const fetchAttemptDetail = useCallback(async (attemptId: number, switchTab = false) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const res = await adminMonitorService.getAttemptDetail(attemptId);
      setDetail(res);
      if (switchTab) {
        setDetailTab(res.attempt.status === "SUBMITTED" && res.report ? "REPORT" : "INTEGRITY");
      }
    } catch {
      setDetailError("Could not load this attempt's detail. Please retry.");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchMonitor(false);
  }, [fetchMonitor]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      void fetchMonitor(true);
      if (selectedAttemptId !== null) {
        void fetchAttemptDetail(selectedAttemptId, false);
      }
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [autoRefresh, fetchMonitor, selectedAttemptId, fetchAttemptDetail]);

  const openAttempt = (attempt: MonitorAttemptSummary, preferredTab?: DetailTab) => {
    setSelectedAttemptId(attempt.attemptId);
    setDetail(null);
    if (preferredTab) {
      setDetailTab(preferredTab);
    }
    void fetchAttemptDetail(attempt.attemptId, !preferredTab);
  };

  const closeDetail = () => {
    setSelectedAttemptId(null);
    setDetail(null);
    setDetailError(null);
  };

  const flaggedStudents = useMemo(() => {
    if (!data) return [];
    return data.students.filter((s) => s.totalIntegrityFlags > 0);
  }, [data]);

  const pacingStats = useMemo(() => {
    if (!detail) {
      return {
        avg: 0,
        slowest: null as number | null,
        slowestSec: 0,
        fastest: null as number | null,
        fastestSec: 0,
        answered: 0,
      };
    }
    const answered = detail.questionPacing.filter((q) => Boolean(q.selectedOption));
    const timed = detail.questionPacing.filter((q) => q.timeTakenSeconds > 0);
    if (timed.length === 0) {
      return {
        avg: 0,
        slowest: null as number | null,
        slowestSec: 0,
        fastest: null as number | null,
        fastestSec: 0,
        answered: answered.length,
      };
    }
    const sum = timed.reduce((acc, q) => acc + q.timeTakenSeconds, 0);
    const slowest = timed.reduce((best, q) => (q.timeTakenSeconds > best.timeTakenSeconds ? q : best), timed[0]);
    const fastest = timed.reduce((best, q) => (q.timeTakenSeconds < best.timeTakenSeconds ? q : best), timed[0]);
    return {
      avg: Math.round(sum / timed.length),
      slowest: slowest.questionNumber,
      slowestSec: slowest.timeTakenSeconds,
      fastest: fastest.questionNumber,
      fastestSec: fastest.timeTakenSeconds,
      answered: answered.length,
    };
  }, [detail]);

  return (
    <div className="space-y-6 rounded-2xl bg-[#fcf9f2] p-4 sm:p-6 text-[#13251d]">
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[#e2ddd1] pb-5">
        <div>
          <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[#1d9e75]">
            Master Live Control
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-black tracking-tight text-[#13251d]">
            Student Monitor &amp; Results
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-[#5d675f]">
            Real-time view of every student&apos;s login time, active attempt, screen/tab switches, average time per question, and Concept vs. Fact diagnostic report. Attempt numbers are per-student (starting at #1).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#d8d1c2] bg-white px-3 py-2 text-xs font-bold text-[#3a453e]">
            <input
              type="checkbox"
              checked={includeAdmins}
              onChange={(e) => setIncludeAdmins(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#1a3a2a]"
            />
            Show Master QA tests
          </label>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`min-h-9 border-[#d8d1c2] font-bold ${
              autoRefresh ? "bg-[#eef5f1] text-[#1a3a2a]" : "bg-white text-[#5d675f]"
            }`}
          >
            {autoRefresh ? <Pause className="mr-1.5 h-3.5 w-3.5" /> : <Play className="mr-1.5 h-3.5 w-3.5" />}
            {autoRefresh ? "Live (10s)" : "Paused"}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void fetchMonitor(true)}
            disabled={refreshing}
            className="min-h-9 bg-[#1a3a2a] text-white hover:bg-[#10291d] font-bold"
          >
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </header>

      {lastUpdated && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-[#5d675f]">
          <span>
            Last updated: <strong className="text-[#13251d]">{formatIST(lastUpdated, true)}</strong>
          </span>
          <span>Showing {includeAdmins ? "Students + Master QA accounts" : "Assigned students only (Master QA hidden)"}</span>
        </div>
      )}

      {/* Error State (never fake empty) */}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm font-bold text-rose-900"
        >
          <span>{error}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void fetchMonitor(false)}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            Retry
          </Button>
        </div>
      )}

      {/* Red Top Alert Strip for Screen / Tab Switches */}
      {!loading && flaggedStudents.length > 0 && (
        <div
          role="status"
          className="rounded-xl border-2 border-rose-400 bg-rose-600 px-4 py-3 text-white shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
              <div className="text-sm">
                <p className="font-black uppercase tracking-wide text-[12px]">
                  Screen-Switch / Integrity Alert ({data?.summary.totalIntegrityFlags ?? 0} total flags)
                </p>
                <p className="mt-0.5 text-rose-100">
                  {flaggedStudents
                    .map(
                      (s) =>
                        `${s.fullName}: ${s.totalTabSwitches} tab switch${s.totalTabSwitches === 1 ? "" : "es"}${
                          s.totalFullscreenExits > 0
                            ? `, ${s.totalFullscreenExits} fullscreen exit${s.totalFullscreenExits === 1 ? "" : "s"}`
                            : ""
                        }`,
                    )
                    .join("  •  ")}
                </p>
              </div>
            </div>
            {flaggedStudents[0]?.attempts[0] && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => openAttempt(flaggedStudents[0].attempts[0], "INTEGRITY")}
                className="border-white bg-white text-rose-700 hover:bg-rose-50 font-black"
              >
                Inspect Log
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Summary KPIs */}
      {data && (
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-[#e2ddd1] bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-[#5d675f]">
              <span>Active Now</span>
              <Activity className="h-4 w-4 text-emerald-600" />
            </div>
            <p className="mt-2 text-3xl font-black text-[#1a3a2a] tabular-nums">{data.summary.activeNow}</p>
            <p className="mt-1 text-xs text-[#5d675f]">{data.summary.inProgressAttempts} in progress total</p>
          </div>
          <div className="rounded-xl border border-[#e2ddd1] bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-[#5d675f]">
              <span>Submitted</span>
              <FileBarChart2 className="h-4 w-4 text-[#1d9e75]" />
            </div>
            <p className="mt-2 text-3xl font-black text-[#13251d] tabular-nums">{data.summary.submittedAttempts}</p>
            <p className="mt-1 text-xs text-[#5d675f]">Full reports ready to inspect</p>
          </div>
          <div
            className={`rounded-xl border p-4 shadow-sm ${
              data.summary.totalIntegrityFlags > 0
                ? "border-rose-300 bg-rose-50"
                : "border-[#e2ddd1] bg-white"
            }`}
          >
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-[#5d675f]">
              <span>Integrity Flags</span>
              {data.summary.totalIntegrityFlags > 0 ? (
                <AlertTriangle className="h-4 w-4 text-rose-600" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
              )}
            </div>
            <p
              className={`mt-2 text-3xl font-black tabular-nums ${
                data.summary.totalIntegrityFlags > 0 ? "text-rose-700" : "text-[#13251d]"
              }`}
            >
              {data.summary.totalIntegrityFlags}
            </p>
            <p className="mt-1 text-xs text-[#5d675f]">
              {data.summary.totalTabSwitches} tab · {data.summary.totalFullscreenExits} fullscreen
            </p>
          </div>
          <div className="rounded-xl border border-[#e2ddd1] bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-[#5d675f]">
              <span>Students</span>
              <Users className="h-4 w-4 text-[#1a3a2a]" />
            </div>
            <p className="mt-2 text-3xl font-black text-[#13251d] tabular-nums">{data.summary.totalStudents}</p>
            <p className="mt-1 text-xs text-[#5d675f]">{data.summary.notLoggedIn} yet to log in</p>
          </div>
        </section>
      )}

      {/* Loading */}
      {loading && (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-[#e2ddd1] bg-white p-10 text-sm font-semibold text-[#5d675f]">
          <Loader2 className="h-4 w-4 animate-spin text-[#1a3a2a]" />
          Loading live student records...
        </div>
      )}

      {/* Student Cards */}
      {!loading && data && data.students.length === 0 && (
        <div className="rounded-xl border border-[#e2ddd1] bg-white p-10 text-center text-sm font-semibold text-[#5d675f]">
          No student accounts or assignments found.
        </div>
      )}

      {!loading && data && data.students.length > 0 && (
        <div className="space-y-4">
          {data.students.map((student) => (
            <section
              key={student.email}
              className={`overflow-hidden rounded-xl border bg-white shadow-sm ${
                student.totalIntegrityFlags > 0 ? "border-rose-300" : "border-[#e2ddd1]"
              }`}
            >
              {/* Student Header */}
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#ece7dc] bg-[#faf8f3] px-5 py-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-lg font-black text-[#13251d]">{student.fullName}</h2>
                    {statusPill(student.status)}
                    {student.role !== "STUDENT" && (
                      <span className="rounded border border-zinc-300 bg-zinc-100 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-zinc-700">
                        {student.role}
                      </span>
                    )}
                    {student.assignedTests.map((t) => (
                      <span
                        key={t.testId}
                        className="rounded border border-[#1d9e75]/30 bg-[#eef5f1] px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-[#1a3a2a]"
                      >
                        {t.medium} Medium
                      </span>
                    ))}
                  </div>
                  <p className="text-xs font-medium text-[#5d675f]">{student.email}</p>
                  <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[#4f5952]">
                    <span>
                      First Login: <strong className="text-[#13251d]">{formatIST(student.firstSeenAt)}</strong>
                    </span>
                    <span>
                      Last Active: <strong className="text-[#13251d]">{formatIST(student.lastActiveAt, true)}</strong>
                    </span>
                  </div>
                </div>

                {/* Integrity Summary Badge */}
                <div className="flex flex-wrap items-center gap-2">
                  {student.totalIntegrityFlags > 0 ? (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-600 px-3 py-1.5 text-xs font-black text-white">
                      <ShieldAlert className="h-4 w-4" />
                      {student.totalTabSwitches} Tab · {student.totalFullscreenExits} FS Exit
                    </span>
                  ) : student.hasLoggedIn ? (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800">
                      <ShieldCheck className="h-4 w-4" />
                      Clean (0 switches)
                    </span>
                  ) : null}
                </div>
              </div>

              {/* Attempts Table */}
              {student.attempts.length === 0 ? (
                <div className="px-5 py-4 text-xs font-medium text-[#5d675f]">
                  {student.hasLoggedIn
                    ? "Logged in, but has not started an attempt yet."
                    : "Assigned paper is ready — waiting for first login."}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-[#ece7dc] bg-white text-[10px] font-black uppercase tracking-wider text-[#6f7770]">
                      <tr>
                        <th className="px-4 py-2.5">Attempt</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5">Started / Submitted</th>
                        <th className="px-4 py-2.5">Progress / Score</th>
                        <th className="px-4 py-2.5">Avg Time / Q</th>
                        <th className="px-4 py-2.5">Screen Switches</th>
                        <th className="px-4 py-2.5">Concept vs. Fact</th>
                        <th className="px-4 py-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f0ece3]">
                      {student.attempts.map((att) => (
                        <tr key={att.attemptId} className="hover:bg-[#fcfaf5]">
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className="rounded border border-[#1a3a2a]/20 bg-[#eef5f1] px-2 py-0.5 text-xs font-black text-[#1a3a2a]">
                              Attempt #{att.attemptNumber}
                            </span>
                            <p className="mt-1 max-w-[200px] truncate text-[11px] text-[#5d675f]">
                              {att.medium} · {att.testTitle}
                            </p>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            {att.isLive ? (
                              <span className="inline-flex items-center gap-1 text-xs font-black text-emerald-700">
                                <span className="h-2 w-2 rounded-full bg-emerald-600 animate-pulse" />
                                Live
                              </span>
                            ) : att.status === "SUBMITTED" ? (
                              <span className="text-xs font-bold text-[#1a3a2a]">Submitted</span>
                            ) : (
                              <span className="text-xs font-bold text-amber-700">In Progress</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs text-[#4f5952] whitespace-nowrap">
                            <div>Start: {formatIST(att.startTime)}</div>
                            {att.endTime ? (
                              <div>End: {formatIST(att.endTime)}</div>
                            ) : (
                              <div className="text-[#788079]">Last ping: {formatIST(att.lastEventAt, true)}</div>
                            )}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            {att.status === "SUBMITTED" && att.score !== null ? (
                              <div>
                                <div className="font-black text-[#1a3a2a]">
                                  {att.score} / {att.maxScore}
                                </div>
                                <div className="text-[11px] font-bold text-[#1d9e75]">
                                  {att.accuracy ?? 0}% acc · {att.correctCount ?? 0}R / {att.incorrectCount ?? 0}W
                                </div>
                              </div>
                            ) : (
                              <div>
                                <div className="font-bold text-[#13251d]">
                                  {att.answeredCount} / {att.totalQuestions} answered
                                </div>
                                <div className="text-[11px] text-[#5d675f]">Pending submit</div>
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap text-xs">
                            <div className="font-bold text-[#13251d]">
                              {att.avgTimePerQuestion !== null ? `${att.avgTimePerQuestion}s` : "—"}
                            </div>
                            {att.totalTimeSeconds > 0 && (
                              <div className="text-[11px] text-[#5d675f]">Total: {formatDuration(att.totalTimeSeconds)}</div>
                            )}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openAttempt(att, "INTEGRITY")}
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-black transition ${
                                att.integrityFlags > 0
                                  ? "border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100"
                                  : "border-[#e2ddd1] bg-[#f8f6f1] text-[#4f5952] hover:bg-[#efeae0]"
                              }`}
                            >
                              {att.integrityFlags > 0 && <AlertTriangle className="h-3.5 w-3.5" />}
                              {att.tabSwitches} tab · {att.fullscreenExits} fs
                            </button>
                            <div className="mt-0.5 text-[10px] text-[#6f7770]">
                              {att.focusBlurs} blur · {att.idleEvents} idle
                            </div>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            {conceptFactBadge(att.conceptVsFact)}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => openAttempt(att)}
                              className="bg-[#1a3a2a] text-white hover:bg-[#10291d] font-bold"
                            >
                              <Eye className="mr-1.5 h-3.5 w-3.5" />
                              Inspect
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ))}
        </div>
      )}

      {/* Full Attempt Detail Modal */}
      {selectedAttemptId !== null && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex flex-col bg-[#fcf9f2] overflow-hidden"
        >
          {/* Sticky Modal Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#d8d1c2] bg-white px-5 py-3.5 shadow-sm shrink-0">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-black text-[#13251d]">
                  {detail ? detail.student.fullName : "Loading attempt..."}
                </h2>
                {detail && (
                  <span className="rounded border border-[#1a3a2a]/20 bg-[#eef5f1] px-2 py-0.5 text-xs font-black text-[#1a3a2a]">
                    Attempt #{detail.attempt.attemptNumber} of {detail.attempt.totalAttemptsForTest}
                  </span>
                )}
                {detail && detail.integritySummary.totalIntegrityFlags > 0 && (
                  <span className="inline-flex items-center gap-1 rounded bg-rose-600 px-2 py-0.5 text-xs font-black text-white">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    {detail.integritySummary.tabSwitches} Tab · {detail.integritySummary.fullscreenExits} FS Exit
                  </span>
                )}
              </div>
              {detail && (
                <p className="mt-0.5 text-xs text-[#5d675f]">
                  {detail.student.email} · {detail.attempt.medium} Medium · Started {formatIST(detail.attempt.startTime)}
                  {detail.attempt.endTime ? ` · Submitted ${formatIST(detail.attempt.endTime)}` : " · In Progress"}
                </p>
              )}
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void fetchAttemptDetail(selectedAttemptId, false)}
                disabled={detailLoading}
                className="border-[#d8d1c2] font-bold"
              >
                <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${detailLoading ? "animate-spin" : ""}`} />
                Refresh
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={closeDetail}
                className="bg-[#1a3a2a] text-white hover:bg-[#10291d] font-bold"
              >
                <X className="mr-1.5 h-4 w-4" />
                Close
              </Button>
            </div>
          </div>

          {/* Tab Bar */}
          <div className="flex items-center gap-2 border-b border-[#e2ddd1] bg-[#f8f6f1] px-5 py-2 shrink-0 overflow-x-auto">
            {(
              [
                { id: "REPORT", label: "Full Diagnostic Report", icon: FileBarChart2 },
                {
                  id: "INTEGRITY",
                  label: `Integrity & Screen-Switch Log${
                    detail ? ` (${detail.integritySummary.totalIntegrityFlags})` : ""
                  }`,
                  icon: ShieldAlert,
                },
                { id: "PACING", label: "Pacing (Time / Question)", icon: Timer },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = detailTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDetailTab(t.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-black transition whitespace-nowrap ${
                    active
                      ? "bg-[#1a3a2a] text-white"
                      : "border border-[#e2ddd1] bg-white text-[#4f5952] hover:bg-[#efeae0]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-5 py-6">
            <div className="mx-auto max-w-6xl space-y-5">
              {detailLoading && !detail && (
                <div className="flex items-center justify-center gap-2 rounded-xl border border-[#e2ddd1] bg-white p-12 text-sm font-semibold text-[#5d675f]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#1a3a2a]" />
                  Loading attempt detail...
                </div>
              )}

              {detailError && (
                <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm font-bold text-rose-800">
                  {detailError}
                </div>
              )}

              {detail && detailTab === "REPORT" && (
                <>
                  {detail.attempt.status !== "SUBMITTED" || !detail.report ? (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-6 text-sm text-amber-950 space-y-2">
                      <p className="font-black">Attempt is still In Progress</p>
                      <p>
                        {detail.student.fullName} has answered <strong>{detail.attempt.answeredCount} / {detail.attempt.totalQuestions}</strong> questions so far.
                        The full diagnostic report (score, Concept vs. Fact gaps, and Q-by-Q review) will appear automatically once they submit.
                      </p>
                      <div className="flex flex-wrap gap-2 pt-2">
                        <Button type="button" size="sm" variant="outline" onClick={() => setDetailTab("INTEGRITY")}>
                          View Live Screen-Switch Log
                        </Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => setDetailTab("PACING")}>
                          View Live Pacing
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <ConceptVsFactCard data={detail.conceptVsFact} />
                      <div className="rounded-xl border border-[#e2ddd1] bg-white p-5 shadow-sm">
                        <DiagnosticAttemptReport
                          attemptId={String(detail.attempt.attemptId)}
                          report={detail.report}
                          reviewItemsOverride={detail.review}
                        />
                      </div>
                    </>
                  )}
                </>
              )}

              {detail && detailTab === "INTEGRITY" && (
                <div className="space-y-5">
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
                      <p className="text-[10px] font-black uppercase tracking-wider text-rose-700">Tab Switches</p>
                      <p className="mt-1 text-3xl font-black text-rose-800">{detail.integritySummary.tabSwitches}</p>
                    </div>
                    <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
                      <p className="text-[10px] font-black uppercase tracking-wider text-rose-700">Fullscreen Exits</p>
                      <p className="mt-1 text-3xl font-black text-rose-800">{detail.integritySummary.fullscreenExits}</p>
                    </div>
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                      <p className="text-[10px] font-black uppercase tracking-wider text-amber-800">Focus Losses</p>
                      <p className="mt-1 text-3xl font-black text-amber-900">{detail.integritySummary.focusBlurs}</p>
                    </div>
                    <div className="rounded-xl border border-[#e2ddd1] bg-white p-4">
                      <p className="text-[10px] font-black uppercase tracking-wider text-[#5d675f]">Idle Alerts</p>
                      <p className="mt-1 text-3xl font-black text-[#13251d]">{detail.integritySummary.idleEvents}</p>
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#e2ddd1] bg-white shadow-sm overflow-hidden">
                    <div className="border-b border-[#ece7dc] bg-[#faf8f3] px-4 py-3 flex items-center justify-between">
                      <h3 className="text-sm font-black text-[#13251d]">Chronological Event Log (IST)</h3>
                      <span className="text-xs text-[#5d675f]">{detail.integrityTimeline.length} events</span>
                    </div>
                    {detail.integrityTimeline.length === 0 ? (
                      <div className="p-6 text-sm text-[#5d675f]">No integrity or focus events recorded yet.</div>
                    ) : (
                      <div className="divide-y divide-[#f0ece3]">
                        {detail.integrityTimeline.map((ev, idx) => {
                          const badgeStyle =
                            ev.severity === "HIGH"
                              ? "border-rose-300 bg-rose-600 text-white"
                              : ev.severity === "MEDIUM"
                              ? "border-amber-300 bg-amber-100 text-amber-900"
                              : ev.severity === "LOW"
                              ? "border-zinc-300 bg-zinc-100 text-zinc-800"
                              : "border-emerald-200 bg-emerald-50 text-emerald-800";
                          return (
                            <div
                              key={`${ev.timestamp}-${idx}`}
                              className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm ${
                                ev.severity === "HIGH" ? "bg-rose-50/60" : ""
                              }`}
                            >
                              <div className="flex flex-wrap items-center gap-2.5">
                                <span className={`rounded border px-2 py-0.5 text-[10px] font-black uppercase ${badgeStyle}`}>
                                  {ev.eventType.replace(/_/g, " ")}
                                </span>
                                {ev.questionNumber !== null && (
                                  <span className="rounded border border-[#e2ddd1] bg-[#f8f6f1] px-2 py-0.5 text-[11px] font-bold text-[#1a3a2a]">
                                    Q{ev.questionNumber}
                                  </span>
                                )}
                                <span className="text-[#13251d] font-medium">{ev.detail}</span>
                              </div>
                              <div className="flex items-center gap-3 text-xs text-[#5d675f] whitespace-nowrap">
                                {ev.durationSeconds !== null && (
                                  <span className="rounded bg-[#eef5f1] px-2 py-0.5 font-bold text-[#1a3a2a]">
                                    Away: {formatDuration(ev.durationSeconds)}
                                  </span>
                                )}
                                <span className="font-mono">{formatIST(ev.timestamp, true)}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {detail && detailTab === "PACING" && (
                <div className="space-y-5">
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-xl border border-[#b9d9cd] bg-[#eef5f1] p-4">
                      <p className="text-[10px] font-black uppercase tracking-wider text-[#1d9e75]">Avg Time / Q</p>
                      <p className="mt-1 text-3xl font-black text-[#1a3a2a]">
                        {pacingStats.avg > 0 ? `${pacingStats.avg}s` : "—"}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#e2ddd1] bg-white p-4">
                      <p className="text-[10px] font-black uppercase tracking-wider text-[#5d675f]">Answered</p>
                      <p className="mt-1 text-3xl font-black text-[#13251d]">
                        {pacingStats.answered} / {detail.attempt.totalQuestions}
                      </p>
                    </div>
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                      <p className="text-[10px] font-black uppercase tracking-wider text-amber-800">Slowest Q</p>
                      <p className="mt-1 text-2xl font-black text-amber-900">
                        {pacingStats.slowest ? `Q${pacingStats.slowest} (${formatDuration(pacingStats.slowestSec)})` : "—"}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#e2ddd1] bg-white p-4">
                      <p className="text-[10px] font-black uppercase tracking-wider text-[#5d675f]">Fastest Q</p>
                      <p className="mt-1 text-2xl font-black text-[#13251d]">
                        {pacingStats.fastest ? `Q${pacingStats.fastest} (${formatDuration(pacingStats.fastestSec)})` : "—"}
                      </p>
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-[#e2ddd1] bg-white shadow-sm">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#ece7dc] bg-[#faf8f3] text-[10px] font-black uppercase tracking-wider text-[#6f7770]">
                        <tr>
                          <th className="px-3 py-2.5">Q#</th>
                          <th className="px-3 py-2.5">Topic</th>
                          <th className="px-3 py-2.5">Difficulty</th>
                          <th className="px-3 py-2.5">Selected</th>
                          <th className="px-3 py-2.5">Confidence</th>
                          <th className="px-3 py-2.5">Status</th>
                          <th className="px-3 py-2.5 w-48">Time Spent</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#f0ece3]">
                        {detail.questionPacing.map((q) => {
                          const maxBar = Math.max(90, pacingStats.avg * 2 || 90);
                          const pct = Math.min(100, Math.round((q.timeTakenSeconds / maxBar) * 100));
                          const isSlow = q.timeTakenSeconds > 90;
                          const isFast = q.timeTakenSeconds > 0 && q.timeTakenSeconds < 10;
                          return (
                            <tr key={q.questionId} className="hover:bg-[#fcfaf5]">
                              <td className="px-3 py-2 font-black text-[#1a3a2a]">Q{q.questionNumber ?? q.questionId}</td>
                              <td className="px-3 py-2">
                                <div className="font-semibold text-[#13251d]">{q.topic}</div>
                                <div className="text-[10px] text-[#6f7770]">{q.subject}</div>
                              </td>
                              <td className="px-3 py-2 uppercase font-bold text-[#5d675f]">{q.difficulty}</td>
                              <td className="px-3 py-2 font-bold text-[#13251d]">{q.selectedOption ?? "—"}</td>
                              <td className="px-3 py-2 text-[#4f5952]">{confidenceLabel(q.confidenceLevel)}</td>
                              <td className="px-3 py-2">
                                {q.isCorrect === true ? (
                                  <span className="font-bold text-emerald-700">Correct</span>
                                ) : q.isCorrect === false ? (
                                  <span className="font-bold text-rose-700">Wrong</span>
                                ) : q.selectedOption ? (
                                  <span className="font-bold text-[#1a3a2a]">Answered</span>
                                ) : (
                                  <span className="text-[#788079]">Skipped</span>
                                )}
                              </td>
                              <td className="px-3 py-2">
                                <div className="flex items-center gap-2">
                                  <div className="h-2 flex-1 rounded-full bg-[#efeae0] overflow-hidden">
                                    <div
                                      className={`h-full rounded-full ${
                                        isSlow ? "bg-amber-500" : isFast ? "bg-rose-500" : "bg-[#1d9e75]"
                                      }`}
                                      style={{ width: `${pct}%` }}
                                    />
                                  </div>
                                  <span className="w-10 text-right font-mono font-bold text-[#13251d]">
                                    {q.timeTakenSeconds > 0 ? `${q.timeTakenSeconds}s` : "—"}
                                  </span>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
