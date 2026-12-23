"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  Layers,
  Loader2,
  RefreshCw,
  Send,
  Shuffle,
  Sparkles,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { apiClient } from "@/services/api/client";
import { Button } from "@/components/ui/button";

interface DifficultySplit {
  EASY: number;
  MEDIUM: number;
  HARD: number;
}

interface PoolTopic {
  topicId: number;
  topicName: string;
  subjectId: number;
  subjectName: string;
  total: number;
  bilingual: number;
  EASY: number;
  MEDIUM: number;
  HARD: number;
}

interface PoolStudent {
  userId: number;
  fullName: string;
  email: string;
  preferredMedium: string;
  coveredTopicIds: number[];
  eligibleUniqueQuestions: number;
}

interface PoolResponse {
  defaultUnlockAtIst: string;
  overall: {
    totalUniqueQuestions: number;
    bilingualQuestions: number;
    difficulty: DifficultySplit;
  };
  topics: PoolTopic[];
  students: PoolStudent[];
}

interface SampleQuestion {
  qn: number;
  difficulty: "EASY" | "MEDIUM" | "HARD" | string;
  topic: string;
  hasHindi: boolean;
  previewEn: string;
}

interface PreviewResponse {
  matchedTopicCount: number;
  eligiblePoolSize: number;
  pickedCount: number;
  desiredSplit: DifficultySplit;
  actualSplit: DifficultySplit;
  warnings: string[];
  bySubject: Record<string, number>;
  byTopic: Record<string, number>;
  sampleQuestions: SampleQuestion[];
  targetStudents: string[];
}

interface GenerateResponse {
  testId: number;
  title: string;
  medium: string;
  pickedCount: number;
  desiredSplit: DifficultySplit;
  actualSplit: DifficultySplit;
  warnings: string[];
  assignedEmails: string[];
  scheduledOpenAtUtc: string | null;
}

function getApiErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === "object") {
    const maybeErr = err as { response?: { data?: { detail?: string; message?: string } }; message?: string };
    const detail = maybeErr.response?.data?.detail;
    if (typeof detail === "string" && detail.trim()) return detail;
    const msg = maybeErr.response?.data?.message;
    if (typeof msg === "string" && msg.trim()) return msg;
    if (typeof maybeErr.message === "string" && maybeErr.message.trim()) return maybeErr.message;
  }
  return fallback;
}

function toIstInputValue(iso: string): string {
  if (!iso) return "";
  return iso.slice(0, 16);
}

function formatUtcToIstLabel(utcIso: string | null): string {
  if (!utcIso) return "Unlocked immediately";
  const normalized = utcIso.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(utcIso) ? utcIso : `${utcIso}Z`;
  const dt = new Date(normalized);
  if (Number.isNaN(dt.getTime())) return utcIso;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(dt) + " IST";
}

function difficultyMeta(key: keyof DifficultySplit): { label: string; pct: string; bar: string; badge: string } {
  if (key === "EASY") {
    return {
      label: "Easy",
      pct: "20%",
      bar: "bg-emerald-600",
      badge: "bg-emerald-100 text-emerald-900 border-emerald-200",
    };
  }
  if (key === "MEDIUM") {
    return {
      label: "Intermediate",
      pct: "40%",
      bar: "bg-amber-500",
      badge: "bg-amber-100 text-amber-900 border-amber-200",
    };
  }
  return {
    label: "Tough",
    pct: "40%",
    bar: "bg-rose-600",
    badge: "bg-rose-100 text-rose-900 border-rose-200",
  };
}

export default function AdminPaperGeneratorPage() {
  const [pool, setPool] = useState<PoolResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [targetCount, setTargetCount] = useState<number>(75);
  const [durationMinutes, setDurationMinutes] = useState<number>(90);
  const [scheduledOpenAtIst, setScheduledOpenAtIst] = useState<string>("");
  const [scheduleEnabled, setScheduleEnabled] = useState<boolean>(true);
  const [selectedEmails, setSelectedEmails] = useState<string[]>([]);
  const [topicMode, setTopicMode] = useState<"journey" | "manual">("journey");
  const [selectedTopicIds, setSelectedTopicIds] = useState<number[]>([]);
  const [excludeCorrectHistory, setExcludeCorrectHistory] = useState<boolean>(true);
  const [seed, setSeed] = useState<number>(2027);

  const [previewLoading, setPreviewLoading] = useState(false);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [generateLoading, setGenerateLoading] = useState(false);
  const [generated, setGenerated] = useState<GenerateResponse | null>(null);

  const loadPool = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.get("admin/generator/pool");
      const data = (res.data?.data ?? res.data) as PoolResponse;
      setPool(data);
      setScheduledOpenAtIst((prev) => prev || toIstInputValue(data.defaultUnlockAtIst));
      setSelectedEmails((prev) => (prev.length > 0 ? prev : data.students.map((s) => s.email)));
    } catch (err) {
      setError(getApiErrorMessage(err, "Could not load question bank pool. Please retry."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPool();
  }, [loadPool]);

  const topicsBySubject = useMemo(() => {
    if (!pool) return [] as Array<{ subjectName: string; topics: PoolTopic[] }>;
    const map = new Map<string, PoolTopic[]>();
    for (const t of pool.topics) {
      const list = map.get(t.subjectName) ?? [];
      list.push(t);
      map.set(t.subjectName, list);
    }
    return Array.from(map.entries()).map(([subjectName, topics]) => ({ subjectName, topics }));
  }, [pool]);

  const buildPayload = useCallback(
    (overrideSeed?: number) => {
      const safeDuration = Math.max(10, Math.min(180, Number(durationMinutes) || 90));
      const safeCount = Math.max(10, Math.min(100, Number(targetCount) || 75));
      const scheduledIso =
        scheduleEnabled && scheduledOpenAtIst.trim()
          ? `${scheduledOpenAtIst.trim()}:00+05:30`
          : null;
      return {
        title: title.trim() || null,
        description: null,
        studentEmails: selectedEmails,
        targetCount: safeCount,
        durationMinutes: safeDuration,
        topicIds: topicMode === "manual" ? selectedTopicIds : [],
        useJourneyTopics: topicMode === "journey",
        excludeCorrectHistory,
        scheduledOpenAt: scheduledIso,
        seed: overrideSeed ?? seed,
      };
    },
    [
      title,
      targetCount,
      durationMinutes,
      scheduleEnabled,
      scheduledOpenAtIst,
      selectedEmails,
      topicMode,
      selectedTopicIds,
      excludeCorrectHistory,
      seed,
    ]
  );

  const runPreview = useCallback(
    async (overrideSeed?: number) => {
      setPreviewLoading(true);
      setPreviewError(null);
      setGenerated(null);
      try {
        const res = await apiClient.post("admin/generator/preview", buildPayload(overrideSeed));
        const data = (res.data?.data ?? res.data) as PreviewResponse;
        setPreview(data);
        if (overrideSeed !== undefined) {
          setSeed(overrideSeed);
        }
      } catch (err) {
        setPreviewError(getApiErrorMessage(err, "Preview failed. Please check your configuration and retry."));
      } finally {
        setPreviewLoading(false);
      }
    },
    [buildPayload]
  );

  const handlePublish = async () => {
    if (selectedEmails.length === 0) {
      toast.error("Select at least one student before publishing.");
      return;
    }
    setGenerateLoading(true);
    setPreviewError(null);
    try {
      const res = await apiClient.post("admin/generator/generate", buildPayload());
      const data = (res.data?.data ?? res.data) as GenerateResponse;
      setGenerated(data);
      toast.success(`Published "${data.title}" (${data.pickedCount} MCQs).`);
    } catch (err) {
      const msg = getApiErrorMessage(err, "Could not publish generated Saturday paper.");
      toast.error(msg);
      setPreviewError(msg);
    } finally {
      setGenerateLoading(false);
    }
  };

  const toggleStudent = (email: string) => {
    setSelectedEmails((prev) =>
      prev.includes(email) ? prev.filter((e) => e !== email) : [...prev, email]
    );
    setPreview(null);
  };

  const toggleTopic = (topicId: number) => {
    setSelectedTopicIds((prev) =>
      prev.includes(topicId) ? prev.filter((id) => id !== topicId) : [...prev, topicId]
    );
    setPreview(null);
  };

  return (
    <main className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6 font-sans text-[#13251d]">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[#e2ddd1] pb-5">
        <div>
          <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[#1d9e75]">
            Master QA · Dynamic Paper Assembly
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-black tracking-tight text-[#13251d] flex items-center gap-2">
            <Sparkles className="h-6 w-6 text-[#1d9e75]" />
            Saturday Paper Generator
          </h1>
          <p className="mt-1 text-sm text-[#5d675f] max-w-3xl">
            Assemble a deduplicated bilingual Saturday test straight from your published question bank using the 20% Easy / 40% Intermediate / 40% Tough split. Students receive it locked until the scheduled IST unlock time; your Master QA copy opens immediately.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link href="/admin/completion">
            <Button variant="outline" className="min-h-10 border-[#d8d1c2] bg-white text-[#1a3a2a] font-bold">
              <CheckCircle2 className="mr-1.5 h-4 w-4" />
              Completion Matrix
            </Button>
          </Link>
          <Link href="/simulation/lobby">
            <Button variant="outline" className="min-h-10 border-[#1a3a2a] bg-white text-[#1a3a2a] font-bold">
              <Eye className="mr-1.5 h-4 w-4" />
              Assigned MCQs
            </Button>
          </Link>
          <Button variant="outline" onClick={() => void loadPool()} className="min-h-10 bg-white font-bold">
            <RefreshCw className="mr-1.5 h-4 w-4" />
            Refresh Pool
          </Button>
        </div>
      </header>

      {loading && (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#e2ddd1] bg-white p-12 text-sm font-semibold text-[#5d675f]">
          <Loader2 className="h-4 w-4 animate-spin text-[#1a3a2a]" />
          Loading deduplicated question bank pool…
        </div>
      )}

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm font-bold text-rose-900">
          <span>{error}</span>
          <Button variant="outline" size="sm" onClick={() => void loadPool()}>
            Retry
          </Button>
        </div>
      )}

      {!loading && !error && pool && (
        <>
          {/* Section 1 — Bank Readiness Strip */}
          <section className="grid gap-3 grid-cols-2 lg:grid-cols-5">
            <div className="rounded-xl border border-[#e2ddd1] bg-white p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#5d675f]">Unique Bank Qs</p>
              <p className="mt-1 text-2xl font-black text-[#13251d] tabular-nums">{pool.overall.totalUniqueQuestions}</p>
              <p className="mt-0.5 text-[11px] text-[#5d675f]">Deduplicated by EN stem</p>
            </div>
            <div className="rounded-xl border border-[#e2ddd1] bg-white p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#5d675f]">Bilingual (EN + HI)</p>
              <p className="mt-1 text-2xl font-black text-[#1a3a2a] tabular-nums">{pool.overall.bilingualQuestions}</p>
              <p className="mt-0.5 text-[11px] text-[#5d675f]">
                {pool.overall.totalUniqueQuestions > 0
                  ? `${Math.round((pool.overall.bilingualQuestions / pool.overall.totalUniqueQuestions) * 100)}% ready`
                  : "0% ready"}
              </p>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-emerald-800">Easy (Target 20%)</p>
              <p className="mt-1 text-2xl font-black text-emerald-900 tabular-nums">{pool.overall.difficulty.EASY}</p>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-amber-800">Intermediate (40%)</p>
              <p className="mt-1 text-2xl font-black text-amber-900 tabular-nums">{pool.overall.difficulty.MEDIUM}</p>
            </div>
            <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 col-span-2 lg:col-span-1">
              <p className="text-[10px] font-black uppercase tracking-wider text-rose-800">Tough (Target 40%)</p>
              <p className="mt-1 text-2xl font-black text-rose-900 tabular-nums">{pool.overall.difficulty.HARD}</p>
            </div>
          </section>

          {/* Section 2 — Configure Paper */}
          <section className="rounded-2xl border border-[#e2ddd1] bg-white p-5 sm:p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ece7dc] pb-3">
              <h2 className="text-lg font-black text-[#1a3a2a] flex items-center gap-2">
                <Layers className="h-5 w-5 text-[#1d9e75]" />
                1. Configure Saturday Paper
              </h2>
              <span className="text-[11px] font-bold text-[#5d675f]">
                Marking fixed at +2.0 / −0.66 · Test type: SATURDAY
              </span>
            </div>

            <div className="grid gap-5 md:grid-cols-2">
              <div className="space-y-1.5 md:col-span-2">
                <label htmlFor="gen-title" className="text-xs font-black uppercase tracking-wider text-[#4f5952]">
                  Paper Title (optional)
                </label>
                <input
                  id="gen-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Leave blank to auto-name (e.g. Auto Saturday Test · 75 MCQs · 15E/30M/30H)"
                  className="w-full rounded-xl border border-[#d8d1c2] bg-[#fcf9f2] px-3.5 py-2.5 text-sm font-medium text-[#13251d] placeholder:text-[#8c8577] focus:border-[#1a3a2a] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <span className="text-xs font-black uppercase tracking-wider text-[#4f5952]">Paper Size</span>
                <div className="flex flex-wrap gap-2">
                  {[
                    { count: 75, hint: "15E / 30M / 30H" },
                    { count: 100, hint: "20E / 40M / 40H" },
                  ].map((opt) => (
                    <button
                      key={opt.count}
                      type="button"
                      onClick={() => {
                        setTargetCount(opt.count);
                        setPreview(null);
                      }}
                      className={`flex-1 min-w-[130px] rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                        targetCount === opt.count
                          ? "border-[#1a3a2a] bg-[#1a3a2a] text-white"
                          : "border-[#d8d1c2] bg-[#fcf9f2] text-[#13251d] hover:bg-[#f2ede2]"
                      }`}
                    >
                      <div className="text-sm font-black">{opt.count} Questions</div>
                      <div className={`text-[11px] font-semibold ${targetCount === opt.count ? "text-emerald-200" : "text-[#5d675f]"}`}>
                        {opt.hint}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="gen-duration" className="text-xs font-black uppercase tracking-wider text-[#4f5952] flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" /> Duration (min)
                  </label>
                  <input
                    id="gen-duration"
                    type="number"
                    min={10}
                    max={180}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#d8d1c2] bg-[#fcf9f2] px-3.5 py-2.5 text-sm font-bold text-[#13251d] tabular-nums focus:border-[#1a3a2a] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="gen-open-at" className="text-xs font-black uppercase tracking-wider text-[#4f5952] flex items-center gap-1">
                      <Calendar className="h-3.5 w-3.5" /> Unlock (IST)
                    </label>
                    <label className="inline-flex items-center gap-1 text-[11px] font-bold text-[#5d675f] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={scheduleEnabled}
                        onChange={(e) => setScheduleEnabled(e.target.checked)}
                        className="accent-[#1a3a2a]"
                      />
                      Lock
                    </label>
                  </div>
                  <input
                    id="gen-open-at"
                    type="datetime-local"
                    disabled={!scheduleEnabled}
                    value={scheduledOpenAtIst}
                    onChange={(e) => setScheduledOpenAtIst(e.target.value)}
                    className="w-full rounded-xl border border-[#d8d1c2] bg-[#fcf9f2] px-3 py-2.5 text-sm font-bold text-[#13251d] disabled:opacity-50 focus:border-[#1a3a2a] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Students */}
            <div className="space-y-2.5 pt-2 border-t border-[#ece7dc]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-black uppercase tracking-wider text-[#4f5952] flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-[#1d9e75]" />
                  Assign to Students ({selectedEmails.length}/{pool.students.length})
                </span>
                <div className="flex items-center gap-2 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedEmails(pool.students.map((s) => s.email));
                      setPreview(null);
                    }}
                    className="text-[#1a3a2a] underline underline-offset-2"
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedEmails([]);
                      setPreview(null);
                    }}
                    className="text-[#5d675f] underline underline-offset-2"
                  >
                    Clear
                  </button>
                </div>
              </div>

              {pool.students.length === 0 ? (
                <p className="rounded-xl border border-[#e2ddd1] bg-[#fcf9f2] p-3 text-xs text-[#5d675f]">
                  No student accounts found in the database.
                </p>
              ) : (
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {pool.students.map((st) => {
                    const active = selectedEmails.includes(st.email);
                    return (
                      <button
                        key={st.userId}
                        type="button"
                        onClick={() => toggleStudent(st.email)}
                        className={`rounded-xl border p-3 text-left transition-colors ${
                          active
                            ? "border-[#1a3a2a] bg-[#eef5f1]"
                            : "border-[#e2ddd1] bg-[#fcf9f2] hover:bg-[#f2ede2]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-black text-[#13251d] truncate">{st.fullName}</span>
                          <span className="shrink-0 rounded bg-white border border-[#d8d1c2] px-1.5 py-0.5 text-[10px] font-black text-[#1a3a2a]">
                            {st.preferredMedium}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#5d675f] truncate">{st.email}</div>
                        <div className="mt-1.5 text-[11px] font-bold text-[#1a3a2a]">
                          Journey matched: {st.coveredTopicIds.length} topic(s) · {st.eligibleUniqueQuestions} Qs
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Topic Mode */}
            <div className="space-y-3 pt-2 border-t border-[#ece7dc]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-black uppercase tracking-wider text-[#4f5952] flex items-center gap-1.5">
                  <BookOpen className="h-3.5 w-3.5 text-[#1d9e75]" />
                  Topic Source
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setTopicMode("journey");
                      setPreview(null);
                    }}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${
                      topicMode === "journey"
                        ? "border-[#1a3a2a] bg-[#1a3a2a] text-white"
                        : "border-[#d8d1c2] bg-white text-[#4f5952]"
                    }`}
                  >
                    Auto from Journey Plans
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTopicMode("manual");
                      setPreview(null);
                    }}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${
                      topicMode === "manual"
                        ? "border-[#1a3a2a] bg-[#1a3a2a] text-white"
                        : "border-[#d8d1c2] bg-white text-[#4f5952]"
                    }`}
                  >
                    Manual Topics ({selectedTopicIds.length})
                  </button>
                </div>
              </div>

              {topicMode === "journey" ? (
                <p className="rounded-xl border border-[#e2ddd1] bg-[#fcf9f2] px-3.5 py-2.5 text-xs text-[#4f5952]">
                  Automatically pulls questions mapped to the selected students&apos; weekly Journey syllabus topics. If no Journey topic matches yet, the backend falls back to the full published bank (and reports it in the preview).
                </p>
              ) : (
                <div className="space-y-3 rounded-xl border border-[#e2ddd1] bg-[#fcf9f2] p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold">
                    <span className="text-[#5d675f]">
                      Select topics to include (leave empty to pull from the full bank):
                    </span>
                    <div className="flex gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTopicIds(pool.topics.map((t) => t.topicId));
                          setPreview(null);
                        }}
                        className="text-[#1a3a2a] underline underline-offset-2"
                      >
                        Select all
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTopicIds([]);
                          setPreview(null);
                        }}
                        className="text-[#5d675f] underline underline-offset-2"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  {topicsBySubject.map((group) => (
                    <div key={group.subjectName} className="space-y-1.5">
                      <div className="text-[11px] font-black uppercase tracking-wider text-[#1a3a2a]">
                        {group.subjectName}
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {group.topics.map((t) => {
                          const checked = selectedTopicIds.includes(t.topicId);
                          return (
                            <label
                              key={t.topicId}
                              className={`flex items-start gap-2 rounded-lg border p-2.5 text-xs cursor-pointer ${
                                checked ? "border-[#1a3a2a] bg-white" : "border-[#e2ddd1] bg-[#faf7f0]"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleTopic(t.topicId)}
                                className="mt-0.5 accent-[#1a3a2a]"
                              />
                              <div className="min-w-0">
                                <div className="font-bold text-[#13251d] leading-snug">{t.topicName}</div>
                                <div className="mt-0.5 text-[10px] font-semibold text-[#5d675f] tabular-nums">
                                  {t.total} Qs · E{t.EASY} / M{t.MEDIUM} / H{t.HARD}
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Prioritization & Actions */}
            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-[#ece7dc]">
              <label className="inline-flex items-center gap-2 text-xs font-bold text-[#13251d] cursor-pointer">
                <input
                  type="checkbox"
                  checked={excludeCorrectHistory}
                  onChange={(e) => {
                    setExcludeCorrectHistory(e.target.checked);
                    setPreview(null);
                  }}
                  className="accent-[#1a3a2a]"
                />
                Prioritize unseen / previously missed questions
              </label>

              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  disabled={previewLoading}
                  onClick={() => void runPreview()}
                  className="min-h-10 border-[#1a3a2a] bg-white text-[#1a3a2a] font-black"
                >
                  {previewLoading ? (
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  ) : (
                    <Eye className="mr-1.5 h-4 w-4" />
                  )}
                  Preview 20/40/40 Split
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  disabled={previewLoading}
                  onClick={() => {
                    const nextSeed = Math.floor(1000 + Math.random() * 9000);
                    void runPreview(nextSeed);
                  }}
                  className="min-h-10 border-[#d8d1c2] bg-white text-[#4f5952] font-bold"
                  title="Re-shuffle the selection using a new seed"
                >
                  <Shuffle className="mr-1.5 h-4 w-4" />
                  Reshuffle ({seed})
                </Button>

                <Button
                  type="button"
                  disabled={generateLoading || selectedEmails.length === 0}
                  onClick={() => void handlePublish()}
                  className="min-h-10 bg-[#1a3a2a] hover:bg-[#13251d] text-white font-black"
                >
                  {generateLoading ? (
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="mr-1.5 h-4 w-4" />
                  )}
                  Publish &amp; Schedule Saturday Test
                </Button>
              </div>
            </div>

            {previewError && (
              <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-900">
                {previewError}
              </div>
            )}
          </section>

          {/* Published Success Banner */}
          {generated && (
            <section className="rounded-2xl border-2 border-emerald-500 bg-emerald-50 p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-white">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Published Live
                  </div>
                  <h3 className="mt-2 text-xl font-black text-emerald-950">{generated.title}</h3>
                  <p className="mt-1 text-xs font-semibold text-emerald-900">
                    Test ID #{generated.testId} · {generated.pickedCount} MCQs · Medium: {generated.medium} · Split: {generated.actualSplit.EASY}E / {generated.actualSplit.MEDIUM}M / {generated.actualSplit.HARD}H
                  </p>
                  <p className="mt-1 text-xs text-emerald-900">
                    Unlocks for students: <strong>{formatUtcToIstLabel(generated.scheduledOpenAtUtc)}</strong> (your Master QA copy is already unlocked).
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Link href="/simulation/lobby">
                    <Button className="bg-[#1a3a2a] hover:bg-[#13251d] text-white font-bold">
                      <ExternalLink className="mr-1.5 h-4 w-4" />
                      Open Assigned MCQs (QA)
                    </Button>
                  </Link>
                  <Link href="/admin/completion">
                    <Button variant="outline" className="border-emerald-700 bg-white text-emerald-900 font-bold">
                      View Completion Matrix
                    </Button>
                  </Link>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5 text-[11px] font-bold">
                <span className="text-emerald-900">Assigned to:</span>
                {generated.assignedEmails.map((em) => (
                  <span key={em} className="rounded-md border border-emerald-300 bg-white px-2 py-0.5 text-emerald-950">
                    {em}
                  </span>
                ))}
              </div>

              {generated.warnings.length > 0 && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
                  {generated.warnings.map((w, idx) => (
                    <div key={idx} className="flex items-start gap-1.5 font-semibold">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Section 3 — Preview Output */}
          {preview && (
            <section className="rounded-2xl border border-[#e2ddd1] bg-white p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ece7dc] pb-3">
                <h2 className="text-lg font-black text-[#1a3a2a]">2. Assembly Preview</h2>
                <span className="text-[11px] font-bold text-[#5d675f] tabular-nums">
                  Seed #{seed} · Target {preview.pickedCount} MCQs
                </span>
              </div>

              <div className="grid gap-3 grid-cols-2 md:grid-cols-4">
                <div className="rounded-xl border border-[#e2ddd1] bg-[#fcf9f2] p-3">
                  <div className="text-[10px] font-black uppercase tracking-wider text-[#5d675f]">Matched Topics</div>
                  <div className="mt-1 text-xl font-black text-[#13251d] tabular-nums">
                    {preview.matchedTopicCount === 0 ? "All" : preview.matchedTopicCount}
                  </div>
                </div>
                <div className="rounded-xl border border-[#e2ddd1] bg-[#fcf9f2] p-3">
                  <div className="text-[10px] font-black uppercase tracking-wider text-[#5d675f]">Eligible Unique Pool</div>
                  <div className="mt-1 text-xl font-black text-[#13251d] tabular-nums">{preview.eligiblePoolSize}</div>
                </div>
                <div className="rounded-xl border border-[#e2ddd1] bg-[#fcf9f2] p-3">
                  <div className="text-[10px] font-black uppercase tracking-wider text-[#5d675f]">Questions Picked</div>
                  <div className="mt-1 text-xl font-black text-[#1a3a2a] tabular-nums">{preview.pickedCount}</div>
                </div>
                <div className="rounded-xl border border-[#e2ddd1] bg-[#fcf9f2] p-3">
                  <div className="text-[10px] font-black uppercase tracking-wider text-[#5d675f]">Target Students</div>
                  <div className="mt-1 text-xl font-black text-[#13251d] tabular-nums">{preview.targetStudents.length}</div>
                </div>
              </div>

              {preview.warnings.length > 0 && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-1.5">
                  <div className="text-xs font-black uppercase tracking-wider text-amber-900 flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4" /> Honest Pool Notes
                  </div>
                  {preview.warnings.map((w, i) => (
                    <p key={i} className="text-xs font-semibold text-amber-950">{w}</p>
                  ))}
                </div>
              )}

              {/* Actual vs Desired 20/40/40 Bars */}
              <div className="grid gap-3 md:grid-cols-3">
                {(["EASY", "MEDIUM", "HARD"] as const).map((band) => {
                  const meta = difficultyMeta(band);
                  const desired = preview.desiredSplit[band] ?? 0;
                  const actual = preview.actualSplit[band] ?? 0;
                  const pct = desired > 0 ? Math.min(100, Math.round((actual / desired) * 100)) : 0;
                  const short = actual < desired;
                  return (
                    <div key={band} className="rounded-xl border border-[#e2ddd1] bg-[#fcf9f2] p-3.5 space-y-2">
                      <div className="flex items-center justify-between text-xs font-black">
                        <span className="text-[#13251d]">
                          {meta.label} <span className="text-[#5d675f]">({meta.pct})</span>
                        </span>
                        <span className={`tabular-nums ${short ? "text-amber-800" : "text-emerald-800"}`}>
                          {actual} / {desired}
                        </span>
                      </div>
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#e5dfd3]">
                        <div className={`h-full ${meta.bar} transition-all`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Distribution Pills */}
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <div className="text-xs font-black uppercase tracking-wider text-[#4f5952]">By Subject</div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(preview.bySubject).map(([name, count]) => (
                      <span key={name} className="rounded-lg border border-[#d8d1c2] bg-[#eef5f1] px-2.5 py-1 text-xs font-bold text-[#1a3a2a]">
                        {name}: {count}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="text-xs font-black uppercase tracking-wider text-[#4f5952]">By Topic</div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(preview.byTopic).map(([name, count]) => (
                      <span key={name} className="rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] px-2.5 py-1 text-xs font-bold text-[#13251d]">
                        {name}: {count}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {/* Sample Questions */}
              <div className="space-y-2">
                <div className="text-xs font-black uppercase tracking-wider text-[#4f5952]">
                  Sample Questions (first {preview.sampleQuestions.length} in paper order)
                </div>
                <div className="divide-y divide-[#ece7dc] rounded-xl border border-[#e2ddd1] bg-[#fcf9f2]">
                  {preview.sampleQuestions.map((sq) => {
                    const meta = difficultyMeta(
                      sq.difficulty === "EASY" || sq.difficulty === "HARD" ? sq.difficulty : "MEDIUM"
                    );
                    return (
                      <div key={sq.qn} className="flex flex-wrap sm:flex-nowrap items-start gap-3 p-3 text-xs">
                        <span className="shrink-0 rounded bg-[#1a3a2a] px-2 py-0.5 text-[11px] font-black text-white tabular-nums">
                          Q{sq.qn}
                        </span>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`rounded border px-1.5 py-0.5 text-[10px] font-black ${meta.badge}`}>
                              {meta.label}
                            </span>
                            <span className="font-bold text-[#4f5952]">{sq.topic}</span>
                            <span className="rounded bg-white border border-[#d8d1c2] px-1.5 py-0.5 text-[10px] font-bold text-[#1a3a2a]">
                              {sq.hasHindi ? "EN + HI" : "EN only"}
                            </span>
                          </div>
                          <p className="text-[#13251d] leading-relaxed">{sq.previewEn}{sq.previewEn.length >= 140 ? "…" : ""}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
          )}
        </>
      )}
    </main>
  );
}
