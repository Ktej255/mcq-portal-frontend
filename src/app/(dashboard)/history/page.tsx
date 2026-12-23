"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowRight, CalendarDays, CheckCircle2, Clock, RefreshCw, Target } from "lucide-react";
import { ProtectedRoute } from "@/components/shared/ProtectedRoute";
import { MultiPaperPatternPanel } from "@/components/upsc/MultiPaperPatternPanel";
import { dashboardService, type HistoryItem } from "@/services/api/dashboardService";
import { Button } from "@/components/ui/button";

export default function HistoryPage() {
  return (
    <ProtectedRoute>
      <HistoryContent />
    </ProtectedRoute>
  );
}

function HistoryContent() {
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await dashboardService.getHistory();
      setItems(data);
    } catch {
      setError("Could not load your previous results. Please retry.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadHistory();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadHistory]);

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#dcd5c7] pb-4">
        <div>
          <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[#1d9e75]">UPSC 2027 Prelims</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-[#13251d]">My Results &amp; Mistake Patterns</h1>
          <p className="mt-1 text-sm text-[#5d675f]">
            Compare your last 5, 10, or 20 papers to spot recurring mistakes and improvement trends, or open any saved paper for its full question-by-question report.
          </p>
        </div>
        <Link href="/simulation/lobby">
          <Button className="min-h-11 bg-[#1a3a2a] text-white hover:bg-[#13251d]">
            Take / Retake MCQ Test
            <ArrowRight className="ml-2 h-4 w-4" />
          </Button>
        </Link>
      </div>

      <MultiPaperPatternPanel />

      <h2 className="text-lg font-black text-[#13251d] pt-2">All Saved Attempts</h2>

      {loading && (
        <div className="rounded-lg border border-[#dcd5c7] bg-[#fffdf8] p-8 text-center text-sm font-medium text-[#5d675f]">
          Loading your saved test attempts...
        </div>
      )}

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm font-medium text-rose-800">
          <span>{error}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadHistory()}>
            <RefreshCw className="mr-2 h-4 w-4" />
            Retry
          </Button>
        </div>
      )}

      {!loading && !error && items.length === 0 && (
        <div className="rounded-lg border border-[#dcd5c7] bg-[#fffdf8] p-8 text-center space-y-3">
          <p className="text-base font-bold text-[#13251d]">No saved attempts yet</p>
          <p className="text-sm text-[#5d675f]">Start your assigned MCQ tests to generate your first diagnostic report.</p>
          <Link href="/simulation/lobby" className="inline-block">
            <Button className="mt-2 bg-[#1a3a2a] text-white hover:bg-[#13251d]">Go to Assigned MCQs</Button>
          </Link>
        </div>
      )}

      {!loading && !error && items.length > 0 && (
        <div className="space-y-3">
          {items.map((item, idx) => {
            const isCompleted = item.status === "COMPLETED";
            const displayAttemptNum = item.attemptNumber ?? items.length - idx;
            return (
              <div
                key={item.attemptId}
                className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[#dcd5c7] bg-[#fffdf8] p-4 shadow-sm"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {isCompleted ? (
                      <CheckCircle2 className="h-4 w-4 text-[#1d9e75]" />
                    ) : (
                      <Clock className="h-4 w-4 text-amber-600" />
                    )}
                    <span className="rounded border border-[#1d9e75]/30 bg-[#eef5f1] px-2 py-0.5 text-[11px] font-black uppercase tracking-wide text-[#1a3a2a]">
                      Attempt #{displayAttemptNum}
                    </span>
                    <h2 className="text-base font-bold text-[#13251d]">{item.title}</h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs text-[#5d675f]">
                    <span className="inline-flex items-center gap-1">
                      <CalendarDays className="h-3.5 w-3.5" />
                      {new Date(item.date).toLocaleString("en-IN", {
                        timeZone: "Asia/Kolkata",
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}{" "}
                      IST
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Target className="h-3.5 w-3.5" />
                      Status: <strong className="text-[#13251d]">{item.status}</strong>
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4">
                  <div className="text-right">
                    <div className="text-lg font-black text-[#1a3a2a]">
                      {item.score !== null ? `${item.score} / ${item.maxScore}` : "In Progress"}
                    </div>
                    <div className="text-xs font-semibold text-[#1d9e75]">
                      Accuracy: {item.accuracy}
                    </div>
                  </div>
                  {isCompleted ? (
                    <Link href={`/reports?attemptId=${encodeURIComponent(item.attemptId)}`}>
                      <Button variant="outline" className="min-h-10 border-[#1a3a2a] text-[#1a3a2a] hover:bg-[#eef9f3]">
                        View In-Depth Report
                        <ArrowRight className="ml-1.5 h-4 w-4" />
                      </Button>
                    </Link>
                  ) : (
                    <Link href="/simulation/lobby">
                      <Button variant="outline" className="min-h-10">
                        Resume
                      </Button>
                    </Link>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </main>
  );
}
