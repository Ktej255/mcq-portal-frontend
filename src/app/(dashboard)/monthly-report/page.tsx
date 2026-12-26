'use client';

import { useEffect, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  FileSignature,
  Loader2,
  Printer,
  TrendingUp,
} from 'lucide-react';
import { apiClient } from '@/services/api/client';

interface MarkLeakRow {
  key: string;
  label: string;
  total: number;
  correct: number;
  incorrect: number;
  accuracyPct: number | null;
  marksGained: number;
  marksLost: number;
  netMarks: number;
}

interface MonthlyReportData {
  month: string;
  student: { id: number; name: string; email: string; medium: string };
  prelims: {
    testsTaken: number;
    totalAttempted: number;
    totalCorrect: number;
    totalIncorrect: number;
    totalUnattempted: number;
    avgScore: number | null;
    avgAccuracyPct: number | null;
    markLeaks: MarkLeakRow[];
    leakAdvice: string[];
    weakTopics: { topic: string; correct: number; incorrect: number; total: number; accuracyPct: number }[];
    papers: {
      attemptId: number;
      testId: number;
      title: string;
      score: number | null;
      accuracy: number | null;
      correct: number;
      incorrect: number;
      unattempted: number;
      date: string | null;
    }[];
  };
  mains: {
    evaluatedCount: number;
    avgScorePct: number | null;
    avgDemandMetPct: number | null;
    diagramUsagePct: number | null;
    diagramUsedCount: number;
    pillarAvgPct: Record<string, number | null>;
    topRecurringFixes: string[];
    feedbackSubmittedCount: number;
  };
  disclaimer: string;
}

function currentMonthStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export default function MonthlyReportPage() {
  const [month, setMonth] = useState<string>(currentMonthStr);
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [report, setReport] = useState<MonthlyReportData | null>(null);
  const [cohort, setCohort] = useState<MonthlyReportData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const qs = new URLSearchParams({ month });
    if (selectedUserId !== null) qs.set('user_id', String(selectedUserId));

    Promise.all([
      apiClient.get(`insights/monthly-report?${qs.toString()}`),
      apiClient.get(`admin/insights/monthly-overview?month=${month}`, { skipUpgradePrompt: true }).catch(() => null),
    ])
      .then(([repRes, admRes]) => {
        if (!active) return;
        setError(null);
        setReport(repRes.data);
        if (admRes?.data?.students) {
          setCohort(admRes.data.students);
        }
      })
      .catch(() => {
        if (active) setError('Could not load monthly report. Please retry.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [month, selectedUserId]);

  const changeMonth = (m: string) => {
    setLoading(true);
    setMonth(m);
  };

  const selectStudent = (uid: number | null) => {
    setLoading(true);
    setSelectedUserId(uid);
  };

  return (
    <div className="min-h-screen bg-[#fcf9f2] px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-5xl space-y-5">
        {/* Header */}
        <div className="flex flex-col gap-3 rounded-xl border border-[#e2ddd1] bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-[#13251d]">Combined Monthly Report</h1>
            <p className="mt-0.5 text-xs text-[#5b6961]">
              Prelims accuracy, negative-marking leak calculator, and Mains answer-writing growth in one view.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <input
              type="month"
              value={month}
              onChange={(e) => changeMonth(e.target.value)}
              className="rounded-lg border border-[#dcd5c7] bg-[#f7f4ee] px-3 py-1.5 text-xs font-semibold text-[#13251d]"
            />
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1a3a2a] px-3.5 py-1.5 text-xs font-semibold text-white"
            >
              <Printer className="h-3.5 w-3.5" />
              Print / Save PDF
            </button>
          </div>
        </div>

        {/* Master ID Cohort Switcher (only shown to ADMIN) */}
        {cohort.length > 0 && (
          <div className="rounded-xl border border-[#d6e7de] bg-[#eef6f1] p-4 print:hidden">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#1a3a2a]">
              Master View — Compare Students ({month})
            </p>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {cohort.map((c) => {
                const active = selectedUserId === c.student.id;
                return (
                  <button
                    key={c.student.id}
                    type="button"
                    onClick={() => selectStudent(c.student.id)}
                    className={`rounded-lg border p-3 text-left text-xs transition-colors ${
                      active
                        ? 'border-[#1a3a2a] bg-[#1a3a2a] text-white'
                        : 'border-[#cde5d7] bg-white text-[#13251d] hover:border-[#1a3a2a]'
                    }`}
                  >
                    <p className="font-bold">
                      {c.student.name} ({c.student.medium})
                    </p>
                    <p className={`mt-1 ${active ? 'text-[#d6e7de]' : 'text-[#4c5b53]'}`}>
                      Prelims: {c.prelims.testsTaken} tests
                      {c.prelims.avgAccuracyPct !== null ? ` · ${c.prelims.avgAccuracyPct}% acc` : ''}
                    </p>
                    <p className={active ? 'text-[#d6e7de]' : 'text-[#4c5b53]'}>
                      Mains: {c.mains.evaluatedCount} graded
                      {c.mains.avgScorePct !== null ? ` · ${c.mains.avgScorePct}%` : ''}
                    </p>
                  </button>
                );
              })}
            </div>
            {selectedUserId !== null && (
              <button
                type="button"
                onClick={() => selectStudent(null)}
                className="mt-2 text-xs font-semibold text-[#1a3a2a] underline"
              >
                ← Back to My Own Report
              </button>
            )}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-[#e2ddd1] bg-white py-16 text-sm text-[#4c5b53]">
            <Loader2 className="h-5 w-5 animate-spin text-[#1a3a2a]" />
            Compiling monthly report...
          </div>
        ) : error || !report ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center text-sm text-red-800">
            {error ?? 'No report available.'}
          </div>
        ) : (
          <div className="space-y-5">
            {/* Student Title Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e2ddd1] bg-white px-5 py-3 text-sm">
              <span className="font-bold text-[#13251d]">
                {report.student.name} · {report.student.medium}
              </span>
              <span className="text-xs font-semibold text-[#5b6961]">Month: {report.month}</span>
            </div>

            {/* Prelims Overview */}
            <section className="space-y-4 rounded-xl border border-[#e2ddd1] bg-white p-5">
              <div className="flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-[#1d9e75]" />
                <h2 className="text-base font-bold text-[#13251d]">Prelims Performance</h2>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6a7770]">Tests Taken</p>
                  <p className="mt-1 text-2xl font-bold text-[#13251d]">{report.prelims.testsTaken}</p>
                </div>
                <div className="rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6a7770]">Avg Score</p>
                  <p className="mt-1 text-2xl font-bold text-[#1a3a2a]">
                    {report.prelims.avgScore !== null ? report.prelims.avgScore : '—'}
                  </p>
                </div>
                <div className="rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6a7770]">Avg Accuracy</p>
                  <p className="mt-1 text-2xl font-bold text-[#1d9e75]">
                    {report.prelims.avgAccuracyPct !== null ? `${report.prelims.avgAccuracyPct}%` : '—'}
                  </p>
                </div>
                <div className="rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6a7770]">Right / Wrong</p>
                  <p className="mt-1 text-xl font-bold text-[#13251d]">
                    {report.prelims.totalCorrect} / {report.prelims.totalIncorrect}
                  </p>
                </div>
              </div>

              {/* Negative-Marking Leak Calculator */}
              <div className="border-t border-[#f0ebe0] pt-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#1a3a2a]">
                  Negative-Marking Leak Calculator (By Confidence)
                </h3>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#e2ddd1] text-[11px] uppercase text-[#6a7770]">
                        <th className="py-2 pr-3">Confidence</th>
                        <th className="py-2 pr-3">Attempted</th>
                        <th className="py-2 pr-3">Right / Wrong</th>
                        <th className="py-2 pr-3">Accuracy</th>
                        <th className="py-2 pr-3">Gained</th>
                        <th className="py-2 pr-3">Lost</th>
                        <th className="py-2 text-right">Net Marks</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.prelims.markLeaks.map((row) => (
                        <tr key={row.key} className="border-b border-[#f0ebe0] last:border-0">
                          <td className="py-2 pr-3 font-semibold text-[#13251d]">{row.label}</td>
                          <td className="py-2 pr-3 text-[#4c5b53]">{row.total}</td>
                          <td className="py-2 pr-3 text-[#4c5b53]">
                            {row.correct} / {row.incorrect}
                          </td>
                          <td className="py-2 pr-3 font-medium text-[#13251d]">
                            {row.accuracyPct !== null ? `${row.accuracyPct}%` : '—'}
                          </td>
                          <td className="py-2 pr-3 text-[#1d9e75]">+{row.marksGained}</td>
                          <td className="py-2 pr-3 text-red-700">-{row.marksLost}</td>
                          <td
                            className={`py-2 text-right font-bold ${
                              row.netMarks >= 0 ? 'text-[#1a3a2a]' : 'text-red-700'
                            }`}
                          >
                            {row.netMarks >= 0 ? `+${row.netMarks}` : row.netMarks}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {report.prelims.leakAdvice.length > 0 && (
                  <div className="mt-3 space-y-1 rounded-lg border border-[#d6e7de] bg-[#eef6f1] p-3 text-xs text-[#1a3a2a]">
                    {report.prelims.leakAdvice.map((tip, i) => (
                      <p key={i} className="font-medium">
                        • {tip}
                      </p>
                    ))}
                  </div>
                )}
              </div>

              {/* Weak Topics */}
              {report.prelims.weakTopics.length > 0 && (
                <div className="border-t border-[#f0ebe0] pt-4">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#1a3a2a]">
                    Weakest Prelims Topics This Month
                  </h3>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {report.prelims.weakTopics.map((wt) => (
                      <div key={wt.topic} className="rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] p-2.5 text-xs">
                        <p className="font-semibold text-[#13251d]">{wt.topic}</p>
                        <p className="mt-0.5 text-[#5b6961]">
                          {wt.correct}/{wt.total} right ({wt.accuracyPct}%)
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* Mains Overview */}
            <section className="space-y-4 rounded-xl border border-[#e2ddd1] bg-white p-5">
              <div className="flex items-center gap-2">
                <FileSignature className="h-4 w-4 text-[#1d9e75]" />
                <h2 className="text-base font-bold text-[#13251d]">Mains Answer Writing</h2>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6a7770]">Answers Graded</p>
                  <p className="mt-1 text-2xl font-bold text-[#13251d]">{report.mains.evaluatedCount}</p>
                </div>
                <div className="rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6a7770]">Avg Score</p>
                  <p className="mt-1 text-2xl font-bold text-[#1a3a2a]">
                    {report.mains.avgScorePct !== null ? `${report.mains.avgScorePct}%` : '—'}
                  </p>
                </div>
                <div className="rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6a7770]">Demand Met</p>
                  <p className="mt-1 text-2xl font-bold text-[#1d9e75]">
                    {report.mains.avgDemandMetPct !== null ? `${report.mains.avgDemandMetPct}%` : '—'}
                  </p>
                </div>
                <div className="rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] p-3">
                  <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-[#6a7770]">
                    <TrendingUp className="h-3.5 w-3.5 text-[#1d9e75]" />
                    Diagrams Used
                  </p>
                  <p className="mt-1 text-2xl font-bold text-[#13251d]">
                    {report.mains.diagramUsagePct !== null ? `${report.mains.diagramUsagePct}%` : '—'}
                  </p>
                </div>
              </div>

              {report.mains.evaluatedCount > 0 && (
                <div className="grid gap-2 border-t border-[#f0ebe0] pt-4 sm:grid-cols-2 lg:grid-cols-4">
                  {(['demand', 'structure', 'content', 'conclusion'] as const).map((k) => {
                    const pct = report.mains.pillarAvgPct[k];
                    return (
                      <div key={k} className="rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] p-3 text-xs">
                        <div className="flex items-center justify-between font-semibold uppercase text-[#5b6961]">
                          <span>{k}</span>
                          <span className="text-[#1a3a2a]">{pct !== null ? `${pct}%` : '—'}</span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full rounded-full bg-[#e2ddd1]">
                          <div
                            className="h-1.5 rounded-full bg-[#1d9e75]"
                            style={{ width: `${pct !== null ? Math.min(100, pct) : 0}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {report.mains.topRecurringFixes.length > 0 && (
                <div className="border-t border-[#f0ebe0] pt-4">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#1a3a2a]">
                    Top Recurring Mains Fixes
                  </h3>
                  <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs text-[#2d3b33]">
                    {report.mains.topRecurringFixes.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ol>
                </div>
              )}
            </section>

            {/* Honest Disclaimer */}
            <div className="flex items-start gap-2 rounded-lg border border-[#e2ddd1] bg-[#f7f4ee] px-4 py-3 text-xs text-[#5b6961]">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1d9e75]" />
              <span>{report.disclaimer}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
