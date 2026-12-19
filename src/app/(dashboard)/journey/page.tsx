"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BookOpenCheck,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Compass,
  Loader2,
  RefreshCw,
  Search,
  Target,
  TrendingUp,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ProtectedRoute } from "@/components/shared/ProtectedRoute";
import {
  journeyService,
  type JourneyTopicStatus,
  type JourneyUnitGroup,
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
          Planned (Mon)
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
  const [expandedSubject, setExpandedSubject] = useState<string | null>("polity-governance");
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [showHindi, setShowHindi] = useState(false);

  // Student Monday Plan modal
  const [plannerOpen, setPlannerOpen] = useState(false);
  const [planWeekNum, setPlanWeekNum] = useState(1);
  const [planTopicIds, setPlanTopicIds] = useState<number[]>([]);
  const [planSearch, setPlanSearch] = useState("");
  const [planOpenSubject, setPlanOpenSubject] = useState<string | null>("polity-governance");
  const [savingPlan, setSavingPlan] = useState(false);

  const loadJourney = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await journeyService.getMyJourney();
      setData(res);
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

  const openMondayPlanner = () => {
    if (!data) return;
    const latest = data.weeks[0];
    if (latest) {
      setPlanWeekNum(latest.weekNumber);
      setPlanTopicIds(latest.plannedTopics.map((t) => t.syllabusTopicId));
    } else {
      setPlanWeekNum(1);
      setPlanTopicIds([]);
    }
    setPlanSearch("");
    setPlannerOpen(true);
  };

  const togglePlanTopic = (id: number) => {
    setPlanTopicIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleSaveMyPlan = async () => {
    setSavingPlan(true);
    try {
      const res = await journeyService.saveMyPlan({
        weekNumber: planWeekNum,
        syllabusTopicIds: planTopicIds,
      });
      toast.success(`Week ${planWeekNum} plan saved (${res.topicCount} topics ticked).`);
      setPlannerOpen(false);
      await loadJourney();
    } catch {
      toast.error("Could not save your weekly plan. Please retry.");
    } finally {
      setSavingPlan(false);
    }
  };

  const plannerSubjects = useMemo(() => {
    if (!data) return [];
    const q = planSearch.trim().toLowerCase();
    if (!q) return data.subjects;
    return data.subjects
      .map((s) => ({
        ...s,
        topics: s.topics.filter(
          (t) =>
            t.titleEn.toLowerCase().includes(q) ||
            t.titleHi.toLowerCase().includes(q) ||
            (t.unitTitleEn ?? "").toLowerCase().includes(q) ||
            s.titleEn.toLowerCase().includes(q),
        ),
      }))
      .filter((s) => s.topics.length > 0);
  }, [data, planSearch]);

  if (loading) {
    return (
      <main className="mx-auto max-w-6xl p-6">
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#e2ddd1] bg-white p-12 text-sm font-semibold text-[#5d675f]">
          <Loader2 className="h-4 w-4 animate-spin text-[#1a3a2a]" />
          Loading your official UPSC syllabus &amp; journey progress...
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
            Official UPSC Scope + Detailed Coaching Micro-Syllabus
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-black tracking-tight text-[#13251d]">
            My Weekly Plan &amp; Syllabus Journey
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-[#5d675f]">
            Tick the topics decided on Monday inside the full bilingual syllabus ({overall.totalTopics} micro-topics across 8 GS subjects). On Saturday, your submitted MCQs automatically evaluate what was decided vs. achieved.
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
          <Button
            type="button"
            variant="outline"
            onClick={openMondayPlanner}
            className="min-h-10 border-[#1a3a2a] bg-white text-[#1a3a2a] hover:bg-[#eef5f1] font-bold"
          >
            <CalendarPlus className="mr-1.5 h-4 w-4" />
            Set / Edit Monday Plan
          </Button>
          <Link href="/simulation/lobby">
            <Button className="min-h-10 bg-[#1a3a2a] text-white hover:bg-[#10291d] font-bold">
              Take Assigned MCQ
              <ArrowRight className="ml-1.5 h-4 w-4" />
            </Button>
          </Link>
        </div>
      </header>

      {/* 1. Overall UPSC Journey Bar */}
      <section className="rounded-2xl border border-[#e2ddd1] bg-white p-5 sm:p-6 shadow-sm space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[#1d9e75]">
              Overall Core GS Micro-Syllabus (8 Subjects)
            </p>
            <h2 className="mt-1 text-xl font-black text-[#13251d]">
              {overall.coveredCount} of {overall.totalTopics} Topics Tested{" "}
              <span className="text-[#1d9e75]">({overall.coveragePct}%)</span>
            </h2>
            <p className="mt-0.5 text-xs text-[#5d675f]">
              Polity (47), Economy (34), and Geography (35) are expanded to full coaching micro-syllabus depth. Topics turn Strong only after Saturday&apos;s test proves ≥70% accuracy.
            </p>
          </div>
          <div className="text-right text-xs">
            <p className="font-bold text-[#5d675f]">Estimated Prelims 2027</p>
            <p className="text-lg font-black text-[#1a3a2a]">{overall.weeksToPrelims} weeks left</p>
            {overall.estimatedWeeksToFinish !== null && (
              <p className="text-[11px] text-[#5d675f]">
                Pace: {overall.currentWeeklyPace} topics/wk (~{overall.estimatedWeeksToFinish} wks remaining)
              </p>
            )}
          </div>
        </div>

        {/* 4-state progress bar */}
        <div className="space-y-2">
          <div className="flex h-4 w-full overflow-hidden rounded-full border border-[#e2ddd1] bg-[#f4efe4]">
            {strongW > 0 && <div className="h-full bg-[#1a3a2a]" style={{ width: `${strongW}%` }} />}
            {revW > 0 && <div className="h-full bg-amber-500" style={{ width: `${revW}%` }} />}
            {plannedW > 0 && <div className="h-full bg-sky-500" style={{ width: `${plannedW}%` }} />}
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
              Planned (Mon): <strong className="text-[#13251d]">{overall.plannedOnlyCount}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#e2ddd1]" />
              Remaining: <strong className="text-[#13251d]">{overall.remainingCount}</strong>
            </span>
          </div>
        </div>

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

      {/* 2. Current Week Card (Decided on Monday vs Achieved on Saturday) */}
      {currentWeek ? (
        <section className="rounded-2xl border-2 border-[#1a3a2a]/20 bg-white p-5 sm:p-6 shadow-sm space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#ece7dc] pb-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-[#1a3a2a] px-2.5 py-0.5 text-[11px] font-black uppercase tracking-wider text-white">
                  Week {currentWeek.weekNumber}
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#5d675f]">
                  <CalendarDays className="h-3.5 w-3.5" />
                  {formatDateRange(currentWeek.weekStartDate, currentWeek.weekEndDate)}
                </span>
              </div>
              <h2 className="text-xl font-black text-[#13251d]">
                Decided (Monday) vs. Achieved (Saturday)
              </h2>
              {/* Comparison strip */}
              <div className="flex flex-wrap gap-2 text-xs font-bold">
                <span className="rounded-md border border-sky-200 bg-sky-50 px-2.5 py-1 text-sky-900">
                  Decided: {currentWeek.weekSummary.totalPlanned} topics
                </span>
                <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-emerald-800">
                  Strong: {currentWeek.weekSummary.strongCount}
                </span>
                <span className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-amber-900">
                  Needs Rev: {currentWeek.weekSummary.needsRevisionCount}
                </span>
                <span className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-rose-800">
                  Weak Gap: {currentWeek.weekSummary.weakGapCount}
                </span>
                <span className="rounded-md border border-[#d8d1c2] bg-[#f8f6f1] px-2.5 py-1 text-[#4f5952]">
                  Pending Test: {currentWeek.weekSummary.notTestedCount}
                </span>
              </div>
              {currentWeek.mentorNote && (
                <p className="rounded-lg border border-[#b9d9cd] bg-[#eef5f1] px-3.5 py-2 text-sm text-[#13251d]">
                  <strong className="text-[#1a3a2a]">Mentor Note: </strong>
                  {currentWeek.mentorNote}
                </p>
              )}
            </div>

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

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-black uppercase tracking-wider text-[#5d675f]">
                Planned Topics ({currentWeek.weekSummary.totalPlanned})
              </h3>
              <button
                type="button"
                onClick={openMondayPlanner}
                className="text-xs font-bold text-[#1a3a2a] underline"
              >
                + Add / Edit Monday topics
              </button>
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
        <section className="rounded-2xl border border-[#e2ddd1] bg-white p-6 flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm text-[#5d675f]">
            No weekly study plan added yet. Pick your Monday topics from the official UPSC syllabus to start tracking.
          </p>
          <Button type="button" onClick={openMondayPlanner} className="bg-[#1a3a2a] text-white font-bold">
            <CalendarPlus className="mr-1.5 h-4 w-4" />
            Set Week 1 Plan
          </Button>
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

      {/* 4. Official UPSC Syllabus + Coaching Micro-Topics Tree (Subject -> Unit -> Micro-Topic) */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Compass className="h-5 w-5 text-[#1a3a2a]" />
            <h2 className="text-lg font-black text-[#13251d]">
              Full UPSC Syllabus (Subject → Unit → Micro-Topic)
            </h2>
          </div>
          <span className="text-xs font-semibold text-[#5d675f]">
            Click any subject to inspect every official unit &amp; planned topic
          </span>
        </div>

        <div className="space-y-3">
          {subjects.map((sub) => {
            const isOpen = expandedSubject === sub.subjectSlug;
            const sTotal = Math.max(1, sub.totalTopics);
            const sStrong = (sub.masteredCount / sTotal) * 100;
            const sRev = ((sub.needsRevisionCount + sub.weakGapCount) / sTotal) * 100;
            const sPlan = (sub.plannedOnlyCount / sTotal) * 100;

            const units: JourneyUnitGroup[] =
              sub.units && sub.units.length > 0
                ? sub.units
                : [
                    {
                      unitTitleEn: "Core Topics",
                      unitTitleHi: "प्रमुख विषय",
                      coveredCount: sub.coveredCount,
                      plannedCount: sub.plannedOnlyCount,
                      topics: sub.topics,
                    },
                  ];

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
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-black text-[#13251d]">
                          {showHindi ? sub.titleHi : sub.titleEn}
                        </h3>
                        {sub.paperTag && (
                          <span className="rounded border border-[#1a3a2a]/20 bg-[#eef5f1] px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-[#1a3a2a]">
                            {sub.paperTag}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-[#5d675f]">
                        {units.length} units · {sub.totalTopics} micro-topics · {sub.coveredCount} tested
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
                  <div className="border-t border-[#ece7dc] bg-[#faf8f3] p-4 space-y-4">
                    {sub.officialNote && (
                      <div className="rounded-lg border border-[#b9d9cd] bg-[#eef5f1] px-3.5 py-2.5 text-xs text-[#13251d]">
                        <strong className="uppercase tracking-wider text-[10px] text-[#1a3a2a] mr-1.5">
                          Official Scope:
                        </strong>
                        {sub.officialNote}
                      </div>
                    )}

                    <div className="space-y-3">
                      {units.map((u) => (
                        <div key={u.unitTitleEn} className="overflow-hidden rounded-lg border border-[#e2ddd1] bg-white">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ece7dc] bg-[#f8f6f1] px-3.5 py-2 text-xs">
                            <span className="font-black text-[#1a3a2a]">
                              {showHindi ? u.unitTitleHi : u.unitTitleEn}
                            </span>
                            <span className="text-[11px] font-semibold text-[#5d675f]">
                              {u.topics.length} topics
                              {u.plannedCount > 0 ? ` · ${u.plannedCount} planned` : ""}
                              {u.coveredCount > 0 ? ` · ${u.coveredCount} tested` : ""}
                            </span>
                          </div>
                          <div className="divide-y divide-[#f0ece3]">
                            {u.topics.map((t) => (
                              <div
                                key={t.syllabusTopicId}
                                className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                              >
                                <div className="flex items-start gap-2 min-w-0 flex-1">
                                  {t.inWeeklyPlan || t.status !== "REMAINING" ? (
                                    <CheckCircle2
                                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                                        t.status === "STRONG"
                                          ? "text-emerald-700"
                                          : t.status === "WEAK_GAP"
                                          ? "text-rose-600"
                                          : t.status === "NEEDS_REVISION"
                                          ? "text-amber-600"
                                          : "text-sky-600"
                                      }`}
                                    />
                                  ) : (
                                    <Circle className="mt-0.5 h-4 w-4 shrink-0 text-[#c7c0b2]" />
                                  )}
                                  <div className="min-w-0">
                                    <p className="font-semibold text-[#13251d]">
                                      {showHindi ? t.titleHi : t.titleEn}
                                    </p>
                                    <p className="text-[10px] text-[#6f7770]">
                                      {t.attemptedCount > 0
                                        ? `${t.correctCount}/${t.attemptedCount} Qs right`
                                        : t.studentMarkedStudied
                                        ? "Self-studied (awaiting Saturday test)"
                                        : t.inWeeklyPlan
                                        ? "Auto-ticked from Monday plan"
                                        : "Not started yet"}
                                      {t.weekNumbers.length > 0 ? ` · W${t.weekNumbers.join(", W")}` : ""}
                                      {t.dominantGap ? ` · ${t.dominantGap}` : ""}
                                    </p>
                                  </div>
                                </div>
                                {topicStatusBadge(t.status, t.accuracyPct)}
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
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
                      · {wk.weekSummary.totalPlanned} decided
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

      {/* Quick link to Results */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e2ddd1] bg-white px-5 py-4 text-sm">
        <span className="inline-flex items-center gap-2 text-[#4f5952]">
          <Target className="h-4 w-4 text-[#1d9e75]" />
          Looking for your past test scorecards and question-by-question explanations?
        </span>
        <Link href="/history" className="font-black text-[#1a3a2a] underline">
          Open My Results →
        </Link>
      </div>

      {/* Student Monday Plan Modal */}
      {plannerOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex flex-col bg-[#fcf9f2]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#d8d1c2] bg-white px-5 py-3.5 shadow-sm shrink-0">
            <div>
              <h2 className="text-lg font-black text-[#13251d]">
                Set Week {planWeekNum} Plan (Monday Target)
              </h2>
              <p className="text-xs text-[#5d675f]">
                Tick the syllabus micro-topics you plan to cover this week ({planTopicIds.length} selected). On Saturday, your MCQ test will evaluate them automatically.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPlannerOpen(false)}
                className="border-[#d8d1c2] font-bold"
              >
                <X className="mr-1 h-4 w-4" />
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={savingPlan}
                onClick={() => void handleSaveMyPlan()}
                className="bg-[#1a3a2a] text-white hover:bg-[#10291d] font-bold"
              >
                {savingPlan ? "Saving..." : `Save Plan (${planTopicIds.length})`}
              </Button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-5">
            <div className="mx-auto max-w-5xl space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-xs font-bold text-[#4f5952]">
                  Week #
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={planWeekNum}
                    onChange={(e) => setPlanWeekNum(Number(e.target.value) || 1)}
                    className="w-20 rounded-lg border border-[#d8d1c2] bg-white px-2.5 py-1.5 text-sm font-black text-[#13251d]"
                  />
                </label>
                <div className="relative w-full sm:w-80">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#788079]" />
                  <input
                    type="text"
                    value={planSearch}
                    onChange={(e) => setPlanSearch(e.target.value)}
                    placeholder="Search any topic (EN or HI)..."
                    className="w-full rounded-lg border border-[#d8d1c2] bg-white py-2 pl-9 pr-3 text-xs text-[#13251d]"
                  />
                </div>
              </div>

              {plannerSubjects.map((sub) => {
                const isOpen = Boolean(planSearch.trim()) || planOpenSubject === sub.subjectSlug;
                const pickedCount = sub.topics.filter((t) => planTopicIds.includes(t.syllabusTopicId)).length;
                return (
                  <div key={sub.subjectSlug} className="overflow-hidden rounded-xl border border-[#e2ddd1] bg-white">
                    <button
                      type="button"
                      onClick={() => setPlanOpenSubject(isOpen && !planSearch.trim() ? null : sub.subjectSlug)}
                      className="flex w-full items-center justify-between bg-[#faf8f3] px-4 py-3 text-left text-sm font-black text-[#13251d]"
                    >
                      <span>
                        {showHindi ? sub.titleHi : sub.titleEn}
                        {sub.paperTag ? (
                          <span className="ml-2 text-[10px] font-bold text-[#1d9e75] uppercase">
                            {sub.paperTag}
                          </span>
                        ) : null}
                      </span>
                      <span className="flex items-center gap-2 text-xs">
                        {pickedCount > 0 && (
                          <span className="rounded bg-[#1a3a2a] px-2 py-0.5 text-[10px] font-bold text-white">
                            {pickedCount} ticked
                          </span>
                        )}
                        {isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </span>
                    </button>
                    {isOpen && (
                      <div className="grid gap-2 p-3 sm:grid-cols-2">
                        {sub.topics.map((t) => {
                          const checked = planTopicIds.includes(t.syllabusTopicId);
                          return (
                            <label
                              key={t.syllabusTopicId}
                              className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                                checked
                                  ? "border-[#1a3a2a] bg-[#eef5f1]"
                                  : "border-[#ece7dc] hover:bg-[#fcfaf5]"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => togglePlanTopic(t.syllabusTopicId)}
                                className="mt-0.5 h-3.5 w-3.5 accent-[#1a3a2a]"
                              />
                              <span>
                                <strong className="text-[#13251d]">
                                  {showHindi ? t.titleHi : t.titleEn}
                                </strong>
                                <span className="block text-[10px] text-[#6f7770]">
                                  {showHindi ? t.unitTitleHi : t.unitTitleEn}
                                </span>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
