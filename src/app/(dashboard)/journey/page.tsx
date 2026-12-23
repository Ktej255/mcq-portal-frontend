"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Calculator,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  Circle,
  Compass,
  Globe2,
  Landmark,
  Layers,
  Leaf,
  Loader2,
  Plus,
  RefreshCw,
  ScrollText,
  Search,
  Shield,
  Sparkles,
  Target,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { ProtectedRoute } from "@/components/shared/ProtectedRoute";
import {
  journeyService,
  type JourneyPaceInfo,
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

function subjectIcon(slug: string) {
  switch (slug) {
    case "economy":
      return TrendingUp;
    case "polity-governance":
      return Landmark;
    case "geography":
      return Globe2;
    case "history":
      return ScrollText;
    case "environment":
      return Leaf;
    case "science-tech":
      return Sparkles;
    case "disaster-management":
      return AlertTriangle;
    case "internal-security-society":
      return Shield;
    case "csat":
      return Calculator;
    case "optional-anthropology":
      return Users;
    default:
      return Layers;
  }
}

function formatDateRange(start: string | null, end: string | null): string {
  if (!start) return "Date pending";
  const s = new Date(start);
  const fmt = (d: Date) => d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
  if (!end) return fmt(s);
  const e = new Date(end);
  return `${fmt(s)} – ${fmt(e)}, ${e.getFullYear()}`;
}

function paceBadge(pace?: JourneyPaceInfo) {
  if (!pace || pace.status === "NO_PLAN" || pace.status === "UPCOMING") return null;
  if (pace.status === "AHEAD") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs font-black text-emerald-800">
        Ahead of Schedule ({pace.completedCount} done · expected {pace.expectedByToday} by Day {pace.studyDayOfFive})
      </span>
    );
  }
  if (pace.status === "ON_TRACK") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-sky-300 bg-sky-50 px-3 py-1 text-xs font-black text-sky-900">
        On Track ({pace.completedCount} done · expected {pace.expectedByToday} by Day {pace.studyDayOfFive})
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-rose-300 bg-rose-50 px-3 py-1 text-xs font-black text-rose-800">
      Behind Schedule ({pace.completedCount} done · expected {pace.expectedByToday} by Day {pace.studyDayOfFive})
    </span>
  );
}

function topicStatusBadge(status: JourneyTopicStatus, accuracyPct: number | null) {
  switch (status) {
    case "STRONG":
      return (
        <span className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-black text-emerald-800 whitespace-nowrap">
          <CheckCircle2 className="h-3 w-3" /> Strong {accuracyPct !== null ? `${accuracyPct}%` : ""}
        </span>
      );
    case "NEEDS_REVISION":
      return (
        <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-black text-amber-900 whitespace-nowrap">
          <AlertTriangle className="h-3 w-3" /> Needs Rev {accuracyPct !== null ? `${accuracyPct}%` : ""}
        </span>
      );
    case "WEAK_GAP":
      return (
        <span className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-2 py-0.5 text-[11px] font-black text-rose-800 whitespace-nowrap">
          <AlertTriangle className="h-3 w-3" /> Weak {accuracyPct !== null ? `${accuracyPct}%` : ""}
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
  const [activeSubjectSlug, setActiveSubjectSlug] = useState<string>("economy");
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [showHindi, setShowHindi] = useState(false);

  const [newTopicTitle, setNewTopicTitle] = useState("");
  const [newTopicUnit, setNewTopicUnit] = useState("");
  const [addingTopic, setAddingTopic] = useState(false);

  const [plannerOpen, setPlannerOpen] = useState(false);
  const [planWeekNum, setPlanWeekNum] = useState(2);
  const [planTopicIds, setPlanTopicIds] = useState<number[]>([]);
  const [planSearch, setPlanSearch] = useState("");
  const [savingPlan, setSavingPlan] = useState(false);

  const loadJourney = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await journeyService.getMyJourney();
      setData(res);
      if (res.student.preferredMedium === "HI") setShowHindi(true);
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
      toast.error("Could not update your daily check-in. Please retry.");
    } finally {
      setTogglingId(null);
    }
  };

  const handleAddCustomTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTopicTitle.trim()) return;
    setAddingTopic(true);
    try {
      await journeyService.addCustomTopic({
        subjectSlug: activeSubjectSlug,
        unitTitle: newTopicUnit.trim() || undefined,
        title: newTopicTitle.trim(),
      });
      toast.success("Custom topic added to your syllabus.");
      setNewTopicTitle("");
      setNewTopicUnit("");
      await loadJourney();
    } catch {
      toast.error("Could not add custom topic. Please retry.");
    } finally {
      setAddingTopic(false);
    }
  };

  const openMondayPlanner = () => {
    if (!data) return;
    const latest = data.weeks[0];
    setPlanWeekNum(latest ? latest.weekNumber : 1);
    setPlanTopicIds([]);
    setPlanSearch("");
    setPlannerOpen(true);
  };

  const togglePlanTopic = (id: number) => {
    setPlanTopicIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSaveMyPlan = async () => {
    if (planTopicIds.length === 0) {
      toast.error("Tick at least one topic to add.");
      return;
    }
    setSavingPlan(true);
    try {
      const res = await journeyService.saveMyPlan({
        weekNumber: planWeekNum,
        syllabusTopicIds: planTopicIds,
      });
      toast.success(`Added ${res.addedCount} topic(s) to Week ${planWeekNum}.`);
      setPlannerOpen(false);
      await loadJourney();
    } catch {
      toast.error("Could not update your weekly plan.");
    } finally {
      setSavingPlan(false);
    }
  };

  const activeSubject = useMemo(() => {
    if (!data) return null;
    return data.subjects.find((s) => s.subjectSlug === activeSubjectSlug) ?? data.subjects[0] ?? null;
  }, [data, activeSubjectSlug]);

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
            (t.unitTitleEn ?? "").toLowerCase().includes(q),
        ),
      }))
      .filter((s) => s.topics.length > 0);
  }, [data, planSearch]);

  if (loading) {
    return (
      <main className="mx-auto max-w-6xl p-6">
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#e2ddd1] bg-white p-12 text-sm font-semibold text-[#5d675f]">
          <Loader2 className="h-4 w-4 animate-spin text-[#1a3a2a]" />
          Loading your UPSC journey &amp; syllabus cards...
        </div>
      </main>
    );
  }

  if (error || !data) {
    return (
      <main className="mx-auto max-w-6xl p-6">
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 p-5 text-sm font-bold text-rose-900">
          <span>{error ?? "Journey unavailable."}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadJourney()}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Retry
          </Button>
        </div>
      </main>
    );
  }

  const { overall, subjects, weakAreas, weeks, suggestedNextTopics = [] } = data;
  const currentWeek = weeks[0] ?? null;
  const activeUnits: JourneyUnitGroup[] = activeSubject?.units ?? [];

  return (
    <main className="mx-auto max-w-6xl space-y-6 bg-[#fcf9f2] p-4 sm:p-6 text-[#13251d]">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[#e2ddd1] pb-5">
        <div>
          <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[#1d9e75]">
            UPSC 2027 · {data.student.preferredMedium === "HI" ? "Hindi Medium" : "English Medium"}
            {data.student.optionalSubject ? ` · Optional: ${data.student.optionalSubject}` : ""}
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-black tracking-tight text-[#13251d]">
            My Syllabus Journey &amp; Weekly Plan
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-[#5d675f]">
            Click any subject card to inspect its complete Prelims &amp; Mains syllabus, add custom topics if needed, mark daily study progress, and track whether you are Ahead, On Track, or Behind schedule.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-[#d8d1c2] bg-white p-0.5 text-xs font-bold">
            <button
              type="button"
              onClick={() => setShowHindi(false)}
              className={`rounded-md px-3 py-1.5 ${!showHindi ? "bg-[#1a3a2a] text-white" : "text-[#4f5952]"}`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => setShowHindi(true)}
              className={`rounded-md px-3 py-1.5 ${showHindi ? "bg-[#1a3a2a] text-white" : "text-[#4f5952]"}`}
            >
              हिन्दी
            </button>
          </div>
          <Button type="button" variant="outline" onClick={openMondayPlanner} className="min-h-10 border-[#1a3a2a] bg-white text-[#1a3a2a] font-bold">
            <CalendarPlus className="mr-1.5 h-4 w-4" /> Add Topics to Week Plan
          </Button>
          <Link href="/simulation/lobby">
            <Button className="min-h-10 bg-[#1a3a2a] text-white font-bold">
              Take Assigned MCQ <ArrowRight className="ml-1.5 h-4 w-4" />
            </Button>
          </Link>
        </div>
      </header>

      <section className="rounded-2xl border border-[#e2ddd1] bg-white p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[#1d9e75]">
              Overall Exam Coverage
            </p>
            <h2 className="text-xl font-black text-[#13251d]">
              {overall.coveredCount} / {overall.totalTopics} Topics Tested ({overall.coveragePct}%)
            </h2>
          </div>
          <div className="text-right text-xs">
            <span className="font-bold text-[#5d675f]">Est. Prelims 2027: </span>
            <strong className="text-[#1a3a2a]">{overall.weeksToPrelims} weeks left</strong>
            {overall.overallAccuracy !== null && (
              <div className="text-[#1d9e75] font-bold">Verified Accuracy: {overall.overallAccuracy}%</div>
            )}
          </div>
        </div>
        <div className="flex h-3.5 w-full overflow-hidden rounded-full border border-[#e2ddd1] bg-[#f4efe4]">
          <div className="h-full bg-[#1a3a2a]" style={{ width: `${(overall.masteredCount / Math.max(1, overall.totalTopics)) * 100}%` }} />
          <div className="h-full bg-amber-500" style={{ width: `${((overall.needsRevisionCount + overall.weakGapCount) / Math.max(1, overall.totalTopics)) * 100}%` }} />
          <div className="h-full bg-sky-500" style={{ width: `${(overall.plannedOnlyCount / Math.max(1, overall.totalTopics)) * 100}%` }} />
        </div>
      </section>

      {currentWeek && (
        <section className="rounded-2xl border-2 border-[#1a3a2a]/20 bg-white p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#ece7dc] pb-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-[#1a3a2a] px-2.5 py-0.5 text-[11px] font-black text-white uppercase">
                  Week {currentWeek.weekNumber}
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#5d675f]">
                  <CalendarDays className="h-3.5 w-3.5" />
                  {formatDateRange(currentWeek.weekStartDate, currentWeek.weekEndDate)}
                </span>
                {paceBadge(currentWeek.pace)}
              </div>
              {currentWeek.mentorNote && (
                <p className="rounded-lg border border-[#b9d9cd] bg-[#eef5f1] px-3 py-2 text-xs text-[#13251d]">
                  <strong className="text-[#1a3a2a]">Week Plan: </strong>{currentWeek.mentorNote}
                </p>
              )}
            </div>
            <div className="text-right text-xs">
              <span className="font-bold text-[#1d9e75] uppercase tracking-wider text-[10px]">Daily Progress</span>
              <p className="text-lg font-black text-[#1a3a2a]">
                {currentWeek.weekSummary.selfStudiedCount} / {currentWeek.weekSummary.totalPlanned} studied
              </p>
            </div>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            {currentWeek.plannedTopics.map((item) => (
              <div
                key={item.planTopicId}
                className={`flex items-start justify-between gap-2 rounded-xl border p-3 ${
                  item.studentMarkedStudied ? "border-[#1d9e75]/40 bg-[#eef5f1]/60" : "border-[#e2ddd1] bg-[#fdfcf9]"
                }`}
              >
                <button
                  type="button"
                  disabled={togglingId === item.planTopicId}
                  onClick={() => void handleToggleStudied(item.planTopicId)}
                  className="flex items-start gap-2 text-left min-w-0 flex-1"
                >
                  {item.studentMarkedStudied ? (
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#1d9e75]" />
                  ) : (
                    <Circle className="mt-0.5 h-5 w-5 shrink-0 text-[#b8b1a3]" />
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#13251d]">{showHindi ? item.titleHi : item.titleEn}</p>
                    <p className="text-[11px] text-[#5d675f]">{showHindi ? item.subjectTitleHi : item.subjectTitleEn}</p>
                  </div>
                </button>
                {topicStatusBadge(item.status, item.accuracyPct)}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Compass className="h-5 w-5 text-[#1a3a2a]" />
          <h2 className="text-lg font-black text-[#13251d]">Click Any Subject Card to Explore &amp; Track</h2>
        </div>

        <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-5">
          {subjects.map((sub) => {
            const Icon = subjectIcon(sub.subjectSlug);
            const active = activeSubject?.subjectSlug === sub.subjectSlug;
            return (
              <button
                key={sub.subjectSlug}
                type="button"
                onClick={() => setActiveSubjectSlug(sub.subjectSlug)}
                className={`rounded-xl border p-4 text-left transition shadow-sm ${
                  active
                    ? "border-[#1a3a2a] bg-[#1a3a2a] text-white"
                    : "border-[#e2ddd1] bg-white text-[#13251d] hover:border-[#1d9e75]"
                }`}
              >
                <div className="flex items-center justify-between">
                  <Icon className={`h-5 w-5 ${active ? "text-[#7ee2bc]" : "text-[#1d9e75]"}`} />
                  <span className={`text-xs font-black tabular-nums ${active ? "text-white" : "text-[#1a3a2a]"}`}>
                    {sub.coveragePct}%
                  </span>
                </div>
                <p className="mt-2.5 text-sm font-black leading-snug">
                  {showHindi ? sub.titleHi : sub.titleEn}
                </p>
                <p className={`mt-1 text-[11px] ${active ? "text-white/80" : "text-[#5d675f]"}`}>
                  {sub.coveredCount}/{sub.totalTopics} tested
                  {sub.plannedOnlyCount > 0 ? ` · ${sub.plannedOnlyCount} plan` : ""}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {activeSubject && (
        <section className="rounded-2xl border border-[#e2ddd1] bg-white p-5 sm:p-6 shadow-sm space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#ece7dc] pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xl font-black text-[#13251d]">
                  {showHindi ? activeSubject.titleHi : activeSubject.titleEn}
                </h3>
                {activeSubject.paperTag && (
                  <span className="rounded border border-[#1a3a2a]/20 bg-[#eef5f1] px-2 py-0.5 text-[10px] font-black uppercase text-[#1a3a2a]">
                    {activeSubject.paperTag}
                  </span>
                )}
              </div>
              {activeSubject.officialNote && (
                <p className="mt-1.5 text-xs text-[#5d675f] max-w-3xl">{activeSubject.officialNote}</p>
              )}
            </div>
            <div className="text-right text-xs font-bold">
              <div className="text-[#1a3a2a]">{activeSubject.coveredCount} / {activeSubject.totalTopics} tested ({activeSubject.coveragePct}%)</div>
              {activeSubject.accuracyPct !== null && (
                <div className="text-[#1d9e75]">Accuracy: {activeSubject.accuracyPct}%</div>
              )}
            </div>
          </div>

          <form onSubmit={handleAddCustomTopic} className="flex flex-wrap items-center gap-2 rounded-xl border border-[#e2ddd1] bg-[#faf8f3] p-3">
            <input
              type="text"
              value={newTopicTitle}
              onChange={(e) => setNewTopicTitle(e.target.value)}
              placeholder={`Add a custom topic to ${activeSubject.titleEn} (students can add, never remove)...`}
              className="flex-1 min-w-[200px] rounded-lg border border-[#d8d1c2] bg-white px-3 py-2 text-xs text-[#13251d]"
            />
            <input
              type="text"
              value={newTopicUnit}
              onChange={(e) => setNewTopicUnit(e.target.value)}
              placeholder="Unit (optional)"
              className="w-44 rounded-lg border border-[#d8d1c2] bg-white px-3 py-2 text-xs text-[#13251d]"
            />
            <Button type="submit" size="sm" disabled={addingTopic || !newTopicTitle.trim()} className="bg-[#1a3a2a] text-white font-bold">
              <Plus className="mr-1 h-3.5 w-3.5" /> Add Topic
            </Button>
          </form>

          <div className="space-y-3">
            {activeUnits.map((u) => (
              <div key={u.unitTitleEn} className="overflow-hidden rounded-xl border border-[#e2ddd1]">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[#f8f6f1] px-4 py-2.5 text-xs border-b border-[#ece7dc]">
                  <span className="font-black text-[#1a3a2a]">
                    {showHindi ? u.unitTitleHi : u.unitTitleEn}
                  </span>
                  <span className="text-[#5d675f] font-semibold">
                    {u.topics.length} topics · {u.coveredCount} tested{u.plannedCount > 0 ? ` · ${u.plannedCount} planned` : ""}
                  </span>
                </div>
                <div className="divide-y divide-[#f0ece3]">
                  {u.topics.map((t) => (
                    <div key={t.syllabusTopicId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-[#13251d]">
                          {showHindi ? t.titleHi : t.titleEn}
                          {t.isCustom && (
                            <span className="ml-2 rounded bg-purple-100 px-1.5 py-0.5 text-[10px] font-bold text-purple-800">
                              Added by you
                            </span>
                          )}
                          {t.isDynamic && (
                            <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                              Dynamic (Yearly)
                            </span>
                          )}
                        </p>
                      </div>
                      {topicStatusBadge(t.status, t.accuracyPct)}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {suggestedNextTopics.length > 0 && (
        <section className="rounded-2xl border border-[#b9d9cd] bg-[#eef5f1]/60 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-black text-[#1a3a2a]">
              Suggested Remaining Topics for Next Week
            </h2>
            <Button type="button" size="sm" variant="outline" onClick={openMondayPlanner} className="bg-white border-[#1a3a2a] text-[#1a3a2a] font-bold">
              Pick for Next Week
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {suggestedNextTopics.slice(0, 8).map((st) => (
              <span key={st.syllabusTopicId} className="rounded-lg border border-[#b9d9cd] bg-white px-3 py-1.5 text-xs font-semibold text-[#13251d]">
                {showHindi ? st.titleHi : st.titleEn}
              </span>
            ))}
          </div>
        </section>
      )}

      {weakAreas.length > 0 && (
        <section className="rounded-2xl border border-amber-300 bg-white p-5 space-y-3">
          <h2 className="text-base font-black text-[#13251d]">Weak / Revision Areas ({weakAreas.length})</h2>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {weakAreas.map((w) => (
              <div key={w.syllabusTopicId} className="rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-xs space-y-1">
                <div className="flex justify-between gap-2 font-black text-rose-900">
                  <span>{showHindi ? w.titleHi : w.titleEn}</span>
                  <span>{w.accuracyPct}%</span>
                </div>
                <p className="text-[#4f5952]">{w.correctCount}/{w.attemptedCount} right {w.dominantGap ? `· ${w.dominantGap}` : ""}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e2ddd1] bg-white px-5 py-4 text-sm">
        <span className="inline-flex items-center gap-2 text-[#4f5952]">
          <Target className="h-4 w-4 text-[#1d9e75]" />
          Want to see mistake patterns across your last 5 / 10 / 20 papers?
        </span>
        <Link href="/history" className="font-black text-[#1a3a2a] underline">
          Open My Results &amp; Patterns →
        </Link>
      </div>

      {plannerOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex flex-col bg-[#fcf9f2]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#d8d1c2] bg-white px-5 py-3.5 shadow-sm">
            <div>
              <h2 className="text-lg font-black text-[#13251d]">Add Topics to Week {planWeekNum}</h2>
              <p className="text-xs text-[#5d675f]">Existing weekly topics stay locked in place. Tick additional topics to add ({planTopicIds.length} selected).</p>
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setPlannerOpen(false)}>
                <X className="mr-1 h-4 w-4" /> Cancel
              </Button>
              <Button type="button" size="sm" disabled={savingPlan} onClick={() => void handleSaveMyPlan()} className="bg-[#1a3a2a] text-white font-bold">
                {savingPlan ? "Saving..." : `Add ${planTopicIds.length} Topic(s)`}
              </Button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto px-5 py-5">
            <div className="mx-auto max-w-5xl space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-xs font-bold">
                  Week #
                  <input type="number" min={1} max={200} value={planWeekNum} onChange={(e) => setPlanWeekNum(Number(e.target.value) || 1)} className="w-20 rounded border border-[#d8d1c2] bg-white px-2 py-1 text-sm font-black" />
                </label>
                <div className="relative w-full sm:w-80">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#788079]" />
                  <input type="text" value={planSearch} onChange={(e) => setPlanSearch(e.target.value)} placeholder="Search any topic (EN or HI)..." className="w-full rounded-lg border border-[#d8d1c2] bg-white py-2 pl-9 pr-3 text-xs" />
                </div>
              </div>
              {plannerSubjects.map((sub) => (
                <div key={sub.subjectSlug} className="rounded-xl border border-[#e2ddd1] bg-white p-4 space-y-2">
                  <h3 className="text-sm font-black text-[#1a3a2a]">{showHindi ? sub.titleHi : sub.titleEn}</h3>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {sub.topics.map((t) => {
                      const checked = planTopicIds.includes(t.syllabusTopicId);
                      return (
                        <label key={t.syllabusTopicId} className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-xs ${checked ? "border-[#1a3a2a] bg-[#eef5f1]" : "border-[#ece7dc]"}`}>
                          <input type="checkbox" checked={checked} onChange={() => togglePlanTopic(t.syllabusTopicId)} className="mt-0.5 accent-[#1a3a2a]" />
                          <span>{showHindi ? t.titleHi : t.titleEn}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
