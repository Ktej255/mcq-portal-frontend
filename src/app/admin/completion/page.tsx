"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  Loader2,
  Lock,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { apiClient } from "@/services/api/client";
import { Button } from "@/components/ui/button";

interface TestColumn {
  testId: number;
  title: string;
  testType: string;
  medium: string;
  durationMinutes: number;
  totalQuestions: number;
  maxScore: number;
}

interface MatrixCell {
  status: "ATTEMPTED" | "IN_PROGRESS" | "LOCKED" | "NOT_ATTEMPTED" | "UNASSIGNED";
  attemptsCount?: number;
  latestAttemptId?: number;
  score?: number | null;
  bestScore?: number | null;
  maxScore?: number;
  accuracy?: number | null;
  scheduledOpenAt?: string | null;
}

interface StudentRow {
  userId: number;
  fullName: string;
  email: string;
  role: string;
  preferredMedium: string;
  assignedUnlockedCount: number;
  attemptedCount: number;
  pendingCount: number;
  reminderText: string;
  cells: Record<string, MatrixCell>;
}

interface CompletionMatrixResponse {
  serverTime: string;
  summary: {
    studentCount: number;
    totalCompletedCells: number;
    totalPendingCells: number;
  };
  tests: TestColumn[];
  students: StudentRow[];
}

function shortTitle(title: string): string {
  return title
    .replace("Economy — Sectional Test ", "Econ S")
    .replace("Economy — Saturday Self-Evaluation Test (75 MCQs)", "Econ Sat 75")
    .replace("Week 1 UPSC 2027 Prelims — 75-MCQ Master Test (English)", "W1 EN (75)")
    .replace("Week 1 UPSC 2027 Prelims — 75-MCQ Master Test (Hindi)", "W1 HI (75)");
}

export default function AdminCompletionMatrixPage() {
  const [data, setData] = useState<CompletionMatrixResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<"ALL" | "SECTIONAL" | "SATURDAY">("ALL");
  const [includeAdmins, setIncludeAdmins] = useState(false);

  const loadMatrix = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.get("admin/completion-matrix", {
        params: { include_admins: includeAdmins },
      });
      setData((res.data?.data ?? res.data) as CompletionMatrixResponse);
    } catch {
      setError("Could not load completion matrix. Please retry.");
    } finally {
      setLoading(false);
    }
  }, [includeAdmins]);

  useEffect(() => {
    void loadMatrix();
  }, [loadMatrix]);

  const visibleTests = useMemo(() => {
    if (!data) return [];
    if (typeFilter === "ALL") return data.tests;
    return data.tests.filter((t) => t.testType === typeFilter);
  }, [data, typeFilter]);

  const copyReminder = async (text: string, name: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`Reminder copied for ${name} — paste into WhatsApp!`);
    } catch {
      toast.error("Could not copy reminder text.");
    }
  };

  return (
    <main className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6 font-sans text-[#13251d]">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[#e2ddd1] pb-5">
        <div>
          <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[#1d9e75]">
            Master QA · Cohort Accountability
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-black tracking-tight text-[#13251d]">
            Test Completion Matrix
          </h1>
          <p className="mt-1 text-sm text-[#5d675f]">
            See at a glance which student has attempted each paper, their score &amp; accuracy, and copy a ready WhatsApp reminder for pending tests.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link href="/admin/students">
            <Button variant="outline" className="min-h-10 border-[#1a3a2a] text-[#1a3a2a] font-bold">
              <Eye className="mr-1.5 h-4 w-4" />
              Live Student Monitor
            </Button>
          </Link>
          <Button variant="outline" onClick={() => void loadMatrix()} className="min-h-10 font-bold">
            <RefreshCw className="mr-1.5 h-4 w-4" />
            Refresh
          </Button>
        </div>
      </header>

      {loading && (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#e2ddd1] bg-white p-12 text-sm font-semibold text-[#5d675f]">
          <Loader2 className="h-4 w-4 animate-spin text-[#1a3a2a]" />
          Loading student completion matrix…
        </div>
      )}

      {error && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm font-bold text-rose-900">
          <span>{error}</span>
          <Button variant="outline" size="sm" onClick={() => void loadMatrix()}>Retry</Button>
        </div>
      )}

      {!loading && !error && data && (
        <>
          <section className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-[#e2ddd1] bg-white p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#5d675f]">Students</p>
              <p className="mt-1 text-2xl font-black text-[#13251d] tabular-nums">{data.summary.studentCount}</p>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-emerald-800">Completed Tests</p>
              <p className="mt-1 text-2xl font-black text-emerald-900 tabular-nums">{data.summary.totalCompletedCells}</p>
            </div>
            <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-rose-800">Pending (Unlocked)</p>
              <p className="mt-1 text-2xl font-black text-rose-900 tabular-nums">{data.summary.totalPendingCells}</p>
            </div>
          </section>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {(["ALL", "SECTIONAL", "SATURDAY"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setTypeFilter(f)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${
                    typeFilter === f
                      ? "border-[#1a3a2a] bg-[#1a3a2a] text-white"
                      : "border-[#d8d1c2] bg-white text-[#4f5952]"
                  }`}
                >
                  {f === "ALL" ? `All (${data.tests.length})` : f === "SECTIONAL" ? "Sectional" : "Saturday"}
                </button>
              ))}
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-bold text-[#4f5952] cursor-pointer">
              <input
                type="checkbox"
                checked={includeAdmins}
                onChange={(e) => setIncludeAdmins(e.target.checked)}
                className="accent-[#1a3a2a]"
              />
              Include Master QA account
            </label>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-[#e2ddd1] bg-white shadow-sm">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="bg-[#f8f6f1] border-b border-[#e2ddd1]">
                <tr>
                  <th className="sticky left-0 z-10 bg-[#f8f6f1] px-4 py-3 font-black text-[#1a3a2a] min-w-[190px] border-r border-[#e2ddd1]">
                    Student
                  </th>
                  {visibleTests.map((t) => (
                    <th key={t.testId} className="px-3 py-3 font-bold text-[#13251d] min-w-[125px] text-center border-r border-[#ece7dc] last:border-r-0" title={t.title}>
                      <div className="font-black text-[#1a3a2a]">{shortTitle(t.title)}</div>
                      <div className="text-[10px] font-semibold text-[#5d675f]">{t.totalQuestions}Q · {t.testType}</div>
                    </th>
                  ))}
                  <th className="px-3 py-3 font-black text-[#1a3a2a] min-w-[140px] text-center">
                    Reminder
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ece7dc]">
                {data.students.map((st) => (
                  <tr key={st.userId} className="hover:bg-[#fcfaf5]">
                    <td className="sticky left-0 z-10 bg-white px-4 py-3 border-r border-[#e2ddd1]">
                      <div className="font-black text-[#13251d]">{st.fullName}</div>
                      <div className="text-[10px] text-[#5d675f] truncate max-w-[175px]">{st.email}</div>
                      <div className="mt-1 flex items-center gap-1.5 text-[10px] font-bold">
                        <span className="rounded bg-[#eef5f1] px-1.5 py-0.5 text-[#1a3a2a]">{st.preferredMedium}</span>
                        <span className="text-emerald-700">{st.attemptedCount}/{st.assignedUnlockedCount} done</span>
                      </div>
                    </td>

                    {visibleTests.map((t) => {
                      const cell = st.cells[String(t.testId)] ?? { status: "UNASSIGNED" };
                      if (cell.status === "UNASSIGNED") {
                        return (
                          <td key={t.testId} className="px-2 py-2 text-center text-[#b0a899] border-r border-[#f0ece3]">
                            —
                          </td>
                        );
                      }
                      if (cell.status === "LOCKED") {
                        return (
                          <td key={t.testId} className="px-2 py-2 text-center bg-amber-50/50 border-r border-[#f0ece7]">
                            <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                              <Lock className="h-3 w-3" /> Locked
                            </span>
                          </td>
                        );
                      }
                      if (cell.status === "IN_PROGRESS") {
                        return (
                          <td key={t.testId} className="px-2 py-2 text-center bg-amber-50 border-r border-[#f0ece3]">
                            <span className="inline-flex items-center gap-1 rounded bg-amber-200 px-2 py-0.5 text-[10px] font-black text-amber-950">
                              <Clock className="h-3 w-3" /> Live/Run
                            </span>
                          </td>
                        );
                      }
                      if (cell.status === "NOT_ATTEMPTED") {
                        return (
                          <td key={t.testId} className="px-2 py-2 text-center bg-rose-50/40 border-r border-[#f0ece3]">
                            <span className="inline-flex items-center gap-1 rounded bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800">
                              <XCircle className="h-3 w-3" /> Pending
                            </span>
                          </td>
                        );
                      }
                      return (
                        <td key={t.testId} className="px-2 py-2 text-center bg-emerald-50/60 border-r border-[#f0ece3]">
                          <div className="inline-flex flex-col items-center">
                            <span className="inline-flex items-center gap-1 font-black text-emerald-900">
                              <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                              {cell.score ?? "—"}/{cell.maxScore ?? t.maxScore}
                            </span>
                            <span className="text-[10px] font-bold text-emerald-700">
                              {cell.accuracy !== null && cell.accuracy !== undefined ? `${cell.accuracy}%` : ""}
                              {(cell.attemptsCount ?? 1) > 1 ? ` · ×${cell.attemptsCount}` : ""}
                            </span>
                          </div>
                        </td>
                      );
                    })}

                    <td className="px-3 py-2 text-center">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void copyReminder(st.reminderText, st.fullName)}
                        className="h-8 text-[11px] font-bold border-[#d8d1c2]"
                      >
                        <Copy className="mr-1 h-3 w-3" />
                        Copy Msg
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </main>
  );
}
