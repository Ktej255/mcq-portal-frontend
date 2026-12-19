"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BookOpenCheck,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Compass,
  Loader2,
  RefreshCw,
  Target,
  TrendingUp,
} from "lucide-react";
import { ProtectedRoute } from "@/components/shared/ProtectedRoute";
import {
  journeyService,
  type JourneyTopicStatus,
  type StudentJourneyResponse,
} from "@/services/api/journeyService";
import { Button } from "@/components/ui/button";

export default function MyJourneyPage() {
  return (
    <ProtectedRoute>
      <MyJourneyContent />
    </ProtectedRoute>
  );
}

function formatDateRange(start: string | null, end: string | null): string {
  if (!start) return "Date pending";
  const s = new Date(start);
  const fmt = (d: Date) =>
    d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
  if (!end) return `${fmt(s)}`;
  const e = new Date(end);
  return `${fmt(s)} – ${fmt(e)}, ${e.getFullYear()}`;
}

function topicStatusBadge(status: JourneyTopicStatus, accuracyPct: number | null) {
  switch (status) {
    case "STRONG":
      return (
        <span className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-black text-emerald-800 whitespace-nowrap">
          <CheckCircle2 className="h-3 w-3" />
          Strong {accuracyPct !== null ? `${accuracyPct}%` : ""}
        </span>
      );
    case "NEEDS_REVISION":
      return (
        <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-black text-amber-900 whitespace-nowrap">
          <AlertTriangle className="h-3 w-3" />
          Needs Revision {accuracyPct !== null ? `${accuracyPct}%` : ""}
        </span>
      );
    case "WEAK_GAP":
      return (
        <span className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-2 py-0.5 text-[11px] font-black text-rose-800 whitespace-nowrap">
          <AlertTriangle className="h-3 w-3" />
          Weak Gap {accuracyPct !== null ? `${accuracyPct}%` : ""}
        </span>
      );
    case "PLANNED":
      return (
        <span className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-bold text-sky-800 whitespace-nowrap">
          Planned · Not Tested Yet
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center rounded border border-[#e2ddd1] bg-[#f8f6f1] px-2 py-0.5 text-[11px] font-semibold text-[#6f7770] whitespace-nowrap">
          Not Started
        </span>
      );
  }
}

function MyJourneyContent() {
  const [data, setData] = useState<StudentJourneyResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedSubject, setExpandedSubject] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [showHindi, setShowHindi] = useState(false);

  const loadJourney = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await journeyService.getMyJourney();
      setData(res);
      // Auto-detect Hindi preference if their latest linked test is HI
      const latestMedium = res.weeks[0]?.linkedTestMedium;
      if (latestMedium === "HI") setShowHindi(true);
    } catch {
      setError("Could not load your UPSC journey right now. Please retry.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadJourney();
  }, [loadJourney]);

  const handleToggleStudied = async (planTopicId: number) => {
    setTogglingId(planTopicId);
    try {
      await journeyService.toggleTopicStudied(planTopicId);
      const fresh = await journeyService.getMyJourney();
      setData(fresh);
    } catch {
      setError("Could not update your self-study checkmark. Please retry.");
    } finally {
      setTogglingId(null);
    }
  };

  if (loading) {
    return (
      <main className="mx-auto max-w-6xl p-6">
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#e2ddd1] bg-white p-12 text-sm font-semibold text-[#5d675f]">
          <Loader2 className="h-4 w-4 animate-spin text-[#1a3a2a]" />
          Loading your UPSC journey &amp; syllabus progress...
        </div>
      </main>
    );
  }

  if (error || !data) {
    return (
      <main className="mx-auto max-w-6xl p-6">
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 p-5 text-sm font-bold text-rose-900"
        >
          <span>{error ?? "Journey data unavailable."}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadJourney()}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            Retry
          </Button>
        </div>
      </main>
    );
  }

  const { overall, subjects, weakAreas, weeks } = data;
  const totalT = Math.max(1, overall.totalTopics);
  const strongW = (overall.masteredCount / totalT) * 100;
  const revW = ((overall.needsRevisionCount + overall.weakGapCount) / totalT) * 100;
  const plannedW = (overall.plannedOnlyCount / totalT) * 100;
  const currentWeek = weeks[0] ?? null;

  return (
    <main className="mx-auto max-w-6xl space-y-6 bg-[#fcf9f2] p-4 sm:p-6 text-[#13251d]">
      {/* Page Header */}
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[#e2ddd1] pb-5">
        <div>
          <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[#1d9e75]">
            UPSC 2027 Preparation Journey
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-black tracking-tight text-[#13251d]">
            My Weekly Plan &amp; Syllabus Journey
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-[#5d675f]">
            Every Monday your weekly target is updated here. After Saturday&apos;s test, your real syllabus progress bars, accuracy, and weak areas update automatically.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-[#d8d1c2] bg-white p-0.5 text-xs font-bold">
            <button
              type="button"
              onClick={() => setShowHindi(false)}
              className={`rounded-md px-3 py-1.5 transition ${
                !showHindi ? "bg-[#1a3a2a] text-white" : "text-[#4f5952] hover:bg-[#f4efe4]"
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => setShowHindi(true)}
              className={`rounded-md px-3 py-1.5 transition ${
                showHindi ? "bg-[#1a3a2a] text-white" : "text-[#4f5952] hover:bg-[#f4efe4]"
              }`}
            >
              हिन्दी
            </button>
          </div>
          <Link href="/simulation/lobby">
            <Button className="min-h-10 bg-[#1a3a2a] text-white hover:bg-[#10291d] font-bold">
              Take Assigned MCQ
              <ArrowRight className="ml-1.5 h-4 w-4" />
            </Button>
          </Link>
        </div>
      </header>

      {/* 1. Overall UPSC Journey Bar (Honest 4-State Split) */}
      <section className="rounded-2xl border border-[#e2ddd1] bg-white p-5 sm:p-6 shadow-sm space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[#1d9e75]">
              Overall Core GS Syllabus (8 Subjects)
            </p>
            <h2 className="mt-1 text-xl font-black text-[#13251d]">
              {overall.coveredCount} of {overall.totalTopics} Topics Tested{" "}
              <span className="text-[#1d9e75]">({overall.coveragePct}%)</span>
            </h2>
            <p className="mt-0.5 text-xs text-[#5d675f]">
              Self-study checkmarks track your reading during the week — a topic only turns Strong or Needs Revision once Saturday&apos;s test proves it.
            </p>
          </div>
          <div className="text-right text-xs">
            <p className="font-bold text-[#5d675f]">Estimated Prelims 2027</p>
            <p className="text-lg font-black text-[#1a3a2a]">{overall.weeksToPrelims} weeks left</p>
            {overall.estimatedWeeksToFinish !== null && (
              <p className="text-[11px] text-[#5d675f]">
                Pace: {overall.currentWeeklyPace} topics/wk (~{overall.estimatedWeeksToFinish} wks to finish)
              </p>
            )}
          </div>
        </div>

        {/* 4-state progress bar */}
        <div className="space-y-2">
          <div className="flex h-4 w-full overflow-hidden rounded-full border border-[#e2ddd1] bg-[#f4efe4]">
            {strongW > 0 && (
              <div
                className="h-full bg-[#1a3a2a] transition-all"
                style={{ width: `${strongW}%` }}
                title={`Strong (≥70%): ${overall.masteredCount}`}
              />
            )}
            {revW > 0 && (
              <div
                className="h-full bg-amber-500 transition-all"
                style={{ width: `${revW}%` }}
                title={`Needs Revision / Weak (<70%): ${overall.needsRevisionCount + overall.weakGapCount}`}
              />
            )}
            {plannedW > 0 && (
              <div
                className="h-full bg-sky-500 transition-all"
                style={{ width: `${plannedW}%` }}
                title={`Planned (Not Tested Yet): ${overall.plannedOnlyCount}`}
              />
            )}
          </div>
          <div className="flex flex-wrap gap-4 text-xs font-semibold text-[#4f5952]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#1a3a2a]" />
              Strong (≥70%): <strong className="text-[#13251d]">{overall.masteredCount}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
              Needs Revision / Weak: <strong className="text-[#13251d]">{overall.needsRevisionCount + overall.weakGapCount}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-sky-500" />
              Planned This Week: <strong className="text-[#13251d]">{overall.plannedOnlyCount}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#e2ddd1]" />
              Remaining: <strong className="text-[#13251d]">{overall.remainingCount}</strong>
            </span>
          </div>
        </div>

        {/* 4 compact KPIs */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 pt-1">
          <div className="rounded-xl border border-[#b9d9cd] bg-[#eef5f1] p-3.5">
            <p className="text-[10px] font-black uppercase tracking-wider text-[#1d9e75]">Mastered (≥70%)</p>
            <p className="mt-1 text-2xl font-black text-[#1a3a2a] tabular-nums">{overall.masteredCount}</p>
            <p className="text-[11px] text-[#4f5952]">{overall.masteryPct}% of syllabus</p>
          </div>
          <div className="rounded-xl border border-[#e2ddd1] bg-[#f8f6f1] p-3.5">
            <p className="text-[10px] font-black uppercase tracking-wider text-[#5d675f]">Overall Accuracy</p>
            <p className="mt-1 text-2xl font-black text-[#13251d] tabular-nums">
              {overall.overallAccuracy !== null ? `${overall.overallAccuracy}%` : "—"}
            </p>
            <p className="text-[11px] text-[#5d675f]">
              {overall.attemptedQuestions > 0
                ? `${overall.correctQuestions} / ${overall.attemptedQuestions} Qs right`
                : "Submit Week 1 to see"}
            </p>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5">
            <p className="text-[10px] font-black uppercase tracking-wider text-amber-800">Weak / Revision Topics</p>
            <p className="mt-1 text-2xl font-black text-amber-900 tabular-nums">
              {overall.needsRevisionCount + overall.weakGapCount}
            </p>
            <p className="text-[11px] text-amber-800">Flagged below</p>
          </div>
          <div className="rounded-xl border border-[#e2ddd1] bg-[#f8f6f1] p-3.5">
            <p className="text-[10px] font-black uppercase tracking-wider text-[#5d675f]">Self-Studied Marked</p>
            <p className="mt-1 text-2xl font-black text-[#13251d] tabular-nums">{overall.selfStudiedCount}</p>
            <p className="text-[11px] text-[#5d675f]">Reading tracker (unverified)</p>
          </div>
        </div>
      </section>

      {/* 2. Current Week Card (Monday Plan -> Saturday Outcome) */}
      {currentWeek ? (
        <section className="rounded-2xl border-2 border-[#1a3a2a]/20 bg-white p-5 sm:p-6 shadow-sm space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#ece7dc] pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-[#1a3a2a] px-2.5 py-0.5 text-[11px] font-black uppercase tracking-wider text-white">
                  Week {currentWeek.weekNumber}
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#5d675f]">
                  <CalendarDays className="h-3.5 w-3.5" />
                  {formatDateRange(currentWeek.weekStartDate, currentWeek.weekEndDate)}
                </span>
              </div>
              <h2 className="mt-2 text-xl font-black text-[#13251d]">
                This Week&apos;s Plan → Saturday Outcome
              </h2>
              {currentWeek.mentorNote && (
                <p className="mt-2 rounded-lg border border-[#b9d9cd] bg-[#eef5f1] px-3.5 py-2 text-sm text-[#13251d]">
                  <strong className="text-[#1a3a2a]">Mentor Note: </strong>
                  {currentWeek.mentorNote}
                </p>
              )}
            </div>

            {/* Outcome Summary Box */}
            <div className="flex flex-wrap gap-3">
              <div className="rounded-xl border border-[#e2ddd1] bg-[#faf8f3] px-4 py-3 text-center min-w-[150px]">
                <p className="text-[10px] font-black uppercase tracking-wider text-[#1d9e75]">Saturday MCQs</p>
                {currentWeek.mcqOutcome.submitted ? (
                  <>
                    <p className="mt-1 text-xl font-black text-[#1a3a2a]">
                      {currentWeek.mcqOutcome.latestScore} / {currentWeek.mcqOutcome.maxScore}
                    </p>
                    <p className="text-[11px] font-bold text-[#1d9e75]">
                      {currentWeek.mcqOutcome.latestAccuracy}% accuracy
                    </p>
                    {currentWeek.mcqOutcome.latestAttemptId && (
                      <Link
                        href={`/reports?attemptId=${currentWeek.mcqOutcome.latestAttemptId}`}
                        className="mt-1 inline-block text-[11px] font-bold text-[#1a3a2a] underline"
                      >
                        Open Report
                      </Link>
                    )}
                  </>
                ) : (
                  <>
                    <p className="mt-1 text-sm font-bold text-[#5d675f]">Pending Test</p>
                    <Link href="/simulation/lobby" className="mt-1 inline-block text-[11px] font-bold text-[#1a3a2a] underline">
                      Start Test →
                    </Link>
                  </>
                )}
              </div>
              <div className="rounded-xl border border-[#e2ddd1] bg-[#f8f6f1] px-4 py-3 text-center min-w-[140px]">
                <p className="text-[10px] font-black uppercase tracking-wider text-[#6f7770]">Mains Answers</p>
                <p className="mt-1 text-xs font-bold text-[#5d675f]">Phase 2</p>
                <p className="text-[10px] text-[#788079]">Opening soon</p>
              </div>
            </div>
          </div>

          {/* Planned Topics List with Self-Study Checkboxes */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-black uppercase tracking-wider text-[#5d675f]">
                Planned Topics ({currentWeek.weekSummary.totalPlanned})
              </h3>
              <span className="text-[11px] text-[#5d675f]">
                Tick a topic once you finish studying/revising it
              </span>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              {currentWeek.plannedTopics.map((item) => {
                const isBusy = togglingId === item.planTopicId;
                return (
                  <div
                    key={item.planTopicId}
                    className={`flex items-start justify-between gap-3 rounded-xl border p-3.5 transition ${
                      item.studentMarkedStudied
                        ? "border-[#1d9e75]/40 bg-[#eef5f1]/60"
                        : "border-[#e2ddd1] bg-[#fdfcf9]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void handleToggleStudied(item.planTopicId)}
                      disabled={isBusy}
                      className="flex items-start gap-2.5 text-left min-w-0 flex-1"
                    >
                      {item.studentMarkedStudied ? (
                        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#1d9e75]" />
                      ) : (
                        <Circle className="mt-0.5 h-5 w-5 shrink-0 text-[#b8b1a3]" />
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#13251d]">
                          {showHindi ? item.titleHi : item.titleEn}
                        </p>
                        <p className="text-[11px] text-[#5d675f]">
                          {showHindi ? item.subjectTitleHi : item.subjectTitleEn}
                          {item.isCarryForward && (
                            <span className="ml-2 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
                              Carry Forward
                            </span>
                          )}
                          {item.studentMarkedStudied && (
                            <span className="ml-2 text-[#1d9e75] font-semibold">· Self-studied</span>
                          )}
                        </p>
                      </div>
                    </button>
                    <div className="shrink-0">
                      {topicStatusBadge(item.status, item.accuracyPct)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      ) : (
        <section className="rounded-2xl border border-[#e2ddd1] bg-white p-6 text-sm text-[#5d675f]">
          No weekly study plan has been assigned yet. Once your Monday plan is updated, it will appear here automatically.
        </section>
      )}

      {/* 3. Weak Areas & Gap Radar */}
      {weakAreas.length > 0 && (
        <section className="rounded-2xl border border-amber-300 bg-white p-5 sm:p-6 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-rose-700">
                Priority Gap Areas
              </p>
              <h2 className="mt-1 text-lg font-black text-[#13251d]">
                Topics Needing Attention ({weakAreas.length})
              </h2>
            </div>
            <Link href="/history" className="text-xs font-bold text-[#1a3a2a] underline">
              Inspect past reports →
            </Link>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {weakAreas.map((w) => (
              <div
                key={w.syllabusTopicId}
                className={`rounded-xl border p-3.5 space-y-2 ${
                  w.status === "WEAK_GAP"
                    ? "border-rose-200 bg-rose-50/70"
                    : "border-amber-200 bg-amber-50/60"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-[#5d675f]">
                      {showHindi ? w.subjectTitleHi : w.subjectTitleEn}
                    </p>
                    <p className="text-sm font-black text-[#13251d]">
                      {showHindi ? w.titleHi : w.titleEn}
                    </p>
                  </div>
                  <span
                    className={`rounded px-2 py-0.5 text-xs font-black ${
                      w.status === "WEAK_GAP"
                        ? "bg-rose-700 text-white"
                        : "bg-amber-200 text-amber-950"
                    }`}
                  >
                    {w.accuracyPct}%
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                  <span className="text-[#4f5952]">
                    {w.correctCount}/{w.attemptedCount} right
                  </span>
                  {w.dominantGap && (
                    <span className="rounded bg-white border border-[#e2ddd1] px-1.5 py-0.5 text-[#1a3a2a]">
                      {w.dominantGap}
                    </span>
                  )}
                  {w.isCarryForward && (
                    <span className="rounded bg-rose-100 px-1.5 py-0.5 text-rose-800">
                      Carry Forward
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 4. Subject-Wise Progress Bars (Expandable Topic Checklists) */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Compass className="h-5 w-5 text-[#1a3a2a]" />
          <h2 className="text-lg font-black text-[#13251d]">Subject-Wise Syllabus Progress</h2>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {subjects.map((sub) => {
            const isOpen = expandedSubject === sub.subjectSlug;
            const sTotal = Math.max(1, sub.totalTopics);
            const sStrong = (sub.masteredCount / sTotal) * 100;
            const sRev = ((sub.needsRevisionCount + sub.weakGapCount) / sTotal) * 100;
            const sPlan = (sub.plannedOnlyCount / sTotal) * 100;
            return (
              <div
                key={sub.subjectSlug}
                className="overflow-hidden rounded-xl border border-[#e2ddd1] bg-white shadow-sm"
              >
                <button
                  type="button"
                  onClick={() => setExpandedSubject(isOpen ? null : sub.subjectSlug)}
                  className="w-full p-4 text-left hover:bg-[#fcfaf5] transition"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-black text-[#13251d]">
                        {showHindi ? sub.titleHi : sub.titleEn}
                      </h3>
                      <p className="mt-0.5 text-xs text-[#5d675f]">
                        {sub.coveredCount} / {sub.totalTopics} tested
                        {sub.plannedOnlyCount > 0 ? ` · ${sub.plannedOnlyCount} planned` : ""}
                        {sub.accuracyPct !== null ? ` · ${sub.accuracyPct}% acc` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {sub.dominantGap && (
                        <span className="rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-800 whitespace-nowrap">
                          {sub.dominantGap}
                        </span>
                      )}
                      <span className="text-sm font-black text-[#1a3a2a] tabular-nums">
                        {sub.coveragePct}%
                      </span>
                      {isOpen ? (
                        <ChevronUp className="h-4 w-4 text-[#5d675f]" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-[#5d675f]" />
                      )}
                    </div>
                  </div>
                  <div className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-[#efeae0]">
                    {sStrong > 0 && <div className="h-full bg-[#1a3a2a]" style={{ width: `${sStrong}%` }} />}
                    {sRev > 0 && <div className="h-full bg-amber-500" style={{ width: `${sRev}%` }} />}
                    {sPlan > 0 && <div className="h-full bg-sky-500" style={{ width: `${sPlan}%` }} />}
                  </div>
                </button>

                {isOpen && (
                  <div className="border-t border-[#ece7dc] bg-[#faf8f3] divide-y divide-[#ece7dc] px-4 py-1 max-h-80 overflow-y-auto">
                    {sub.topics.map((t) => (
                      <div key={t.syllabusTopicId} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                        <div className="min-w-0">
                          <p className="font-semibold text-[#13251d]">
                            {showHindi ? t.titleHi : t.titleEn}
                          </p>
                          <p className="text-[10px] text-[#6f7770]">
                            {t.attemptedCount > 0
                              ? `${t.correctCount}/${t.attemptedCount} Qs right`
                              : t.studentMarkedStudied
                              ? "Self-studied (awaiting test)"
                              : "Not tested yet"}
                            {t.dominantGap ? ` · ${t.dominantGap}` : ""}
                          </p>
                        </div>
                        {topicStatusBadge(t.status, t.accuracyPct)}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 5. Week-by-Week Visual Timeline */}
      {weeks.length > 0 && (
        <section className="rounded-2xl border border-[#e2ddd1] bg-white p-5 sm:p-6 shadow-sm space-y-4">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-[#1a3a2a]" />
            <h2 className="text-lg font-black text-[#13251d]">Week-by-Week Journey Timeline</h2>
          </div>

          <div className="space-y-3">
            {weeks.map((wk) => (
              <div
                key={wk.planId}
                className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#e2ddd1] bg-[#faf8f3] p-4"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-[#1a3a2a] px-2 py-0.5 text-[11px] font-black text-white">
                      Week {wk.weekNumber}
                    </span>
                    <span className="text-xs font-semibold text-[#5d675f]">
                      {formatDateRange(wk.weekStartDate, wk.weekEndDate)}
                    </span>
                    <span className="text-xs font-bold text-[#13251d]">
                      · {wk.weekSummary.totalPlanned} topics planned
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-3 text-[11px] font-semibold">
                    <span className="text-emerald-700">{wk.weekSummary.strongCount} Strong</span>
                    <span className="text-amber-700">{wk.weekSummary.needsRevisionCount} Needs Rev</span>
                    <span className="text-rose-700">{wk.weekSummary.weakGapCount} Weak</span>
                    <span className="text-[#5d675f]">{wk.weekSummary.notTestedCount} Pending</span>
                  </div>
                </div>

                <div className="flex items-center gap-3 text-right">
                  {wk.mcqOutcome.submitted ? (
                    <div>
                      <p className="text-sm font-black text-[#1a3a2a]">
                        {wk.mcqOutcome.latestScore} / {wk.mcqOutcome.maxScore}
                      </p>
                      <p className="text-[11px] font-bold text-[#1d9e75]">
                        {wk.mcqOutcome.latestAccuracy}% accuracy
                      </p>
                    </div>
                  ) : (
                    <span className="rounded border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-800">
                      Test Pending
                    </span>
                  )}
                  <BookOpenCheck className="h-4 w-4 text-[#1d9e75]" />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Quick link to separate Results page */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e2ddd1] bg-white px-5 py-4 text-sm">
        <span className="inline-flex items-center gap-2 text-[#4f5952]">
          <Target className="h-4 w-4 text-[#1d9e75]" />
          Looking for your past test scorecards and question-by-question explanations?
        </span>
        <Link href="/history" className="font-black text-[#1a3a2a] underline">
          Open My Results →
        </Link>
      </div>
    </main>
  );
}
