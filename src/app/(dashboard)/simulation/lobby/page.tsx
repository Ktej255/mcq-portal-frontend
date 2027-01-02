"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Folder,
  BarChart3,
  BookOpen,
  CalendarClock,
  FileSignature,
  Flame,
  CheckCircle2,
  Clock,
  Lock,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import { ProtectedRoute } from '@/components/shared/ProtectedRoute';
import { examService, TestMetadata } from '@/services/api/examService';
import { apiClient } from '@/services/api/client';

interface StudentPulse {
  prelimsTargetDate: string;
  prelimsTargetLabel: string;
  daysToPrelims: number;
  streakDays: number;
  activeDaysLast7: number;
  last7Days: { date: string; dayLabel: string; active: boolean; prelimsCount: number; mainsCount: number; isToday: boolean }[];
  wrongQuestionCount: number;
  mainsEvaluatedCount: number;
  mainsDailyQuota: { usedToday: number; dailyLimit: number | null; remainingToday: number | null; unlimited: boolean };
}

export default function SimulationLobby() {
  return (
    <ProtectedRoute>
      <SimulationLobbyContent />
    </ProtectedRoute>
  );
}

type TestLane = 'SECTIONAL' | 'SATURDAY';

const NEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const SEEN_NEW_STORAGE_KEY = 'upsc_seen_new_tests_v1';

function isFreshTest(test: TestMetadata, nowMs: number): boolean {
  if ((test.submittedCount ?? 0) > 0 || test.statusBadge === 'ATTEMPTED') return false;
  if (!test.createdAt) return false;
  const createdMs = new Date(test.createdAt).getTime();
  if (!Number.isFinite(createdMs)) return false;
  return nowMs - createdMs <= NEW_WINDOW_MS;
}

function readSeenNewIds(): string[] {
  try {
    const raw = window.localStorage.getItem(SEEN_NEW_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveSeenNewIds(ids: string[]): void {
  try {
    window.localStorage.setItem(SEEN_NEW_STORAGE_KEY, JSON.stringify(Array.from(new Set(ids))));
  } catch {
    // Ignore storage errors cleanly
  }
}

function folderLabel(subject: string): string {
  const s = (subject || 'General').trim();
  if (s === 'Indian Economy') return 'Economy';
  if (s === 'Physical Geography') return 'Geography';
  return s;
}

function formatIst(iso: string): string {
  try {
    const dt = new Date(iso);
    return (
      new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      }).format(dt) + ' IST'
    );
  } catch {
    return iso;
  }
}

function formatShortIstDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatCountdown(iso: string, nowMs: number): string {
  const diffMs = new Date(iso).getTime() - nowMs;
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 'Opening now — refresh to start';
  const totalMin = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `Opens in ${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `Opens in ${hours}h ${mins}m`;
  return `Opens in ${mins}m`;
}

function formatRemaining(seconds?: number | null): string {
  if (seconds === null || seconds === undefined || seconds <= 0) return 'Ending soon';
  const m = Math.ceil(seconds / 60);
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}h ${m % 60}m left`;
  }
  return `${m} min left`;
}

function SimulationLobbyContent() {
  const router = useRouter();
  const [tests, setTests] = useState<TestMetadata[]>([]);
  const [activeLane, setActiveLane] = useState<TestLane>('SECTIONAL');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [startingTestId, setStartingTestId] = useState<string | null>(null);
  const [lockedModalTest, setLockedModalTest] = useState<TestMetadata | null>(null);
  const [summaryModalTest, setSummaryModalTest] = useState<TestMetadata | null>(null);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [newTestsModal, setNewTestsModal] = useState<TestMetadata[]>([]);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [pulse, setPulse] = useState<StudentPulse | null>(null);
  const [coach, setCoach] = useState<{
    greeting: string;
    message: string;
    streakDays: number;
    studiedToday: boolean;
    plannedTopics: string[];
    cta: { label: string; type: string; route: string };
  } | null>(null);
  const [buildingDrill, setBuildingDrill] = useState(false);
  const requestRef = useRef(0);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const loadTests = useCallback(() => {
    const requestId = ++requestRef.current;
    examService
      .getAvailableTests()
      .then((availableTests) => {
        if (requestId !== requestRef.current) return;
        setTests(availableTests);
        setLoadError(null);
        const hasSectional = availableTests.some((t) => (t.testType ?? 'SATURDAY') === 'SECTIONAL');
        if (!hasSectional && availableTests.length > 0) {
          setActiveLane('SATURDAY');
        }

        // One-time eye-catching popup when an upcoming scheduled Saturday test exists
        const upcoming = availableTests
          .filter((t) => Boolean(t.scheduledOpenAt) && new Date(t.scheduledOpenAt as string).getTime() > Date.now())
          .sort((a, b) => new Date(a.scheduledOpenAt as string).getTime() - new Date(b.scheduledOpenAt as string).getTime())[0];

        let openedLockedPopup = false;
        if (upcoming && upcoming.scheduledOpenAt && upcoming.isLocked) {
          const seenKey = `upsc_sat_popup_${upcoming.id}_${upcoming.scheduledOpenAt}`;
          try {
            if (!window.sessionStorage.getItem(seenKey)) {
              window.sessionStorage.setItem(seenKey, '1');
              setLockedModalTest(upcoming);
              openedLockedPopup = true;
            }
          } catch {
            // sessionStorage unavailable; skip auto popup gracefully
          }
        }

        if (!openedLockedPopup) {
          const nowTs = Date.now();
          const seenIds = readSeenNewIds();
          const unseenFresh = availableTests
            .filter((t) => !t.isLocked && isFreshTest(t, nowTs) && !seenIds.includes(t.id))
            .sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime());
          if (unseenFresh.length > 0) {
            setNewTestsModal(unseenFresh);
          }
        }
      })
      .catch(() => {
        if (requestId !== requestRef.current) return;
        setTests([]);
        setLoadError('Your assigned tests are temporarily unavailable. Please try again.');
      })
      .finally(() => {
        if (requestId === requestRef.current) setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadTests();
    let active = true;
    apiClient
      .get('/insights/pulse')
      .then((res) => {
        if (active && res?.data && typeof res.data.daysToPrelims === 'number') {
          setPulse(res.data as StudentPulse);
        }
      })
      .catch(() => undefined);
    apiClient
      .get('/partner/coach-brief')
      .then((res) => {
        if (active && res?.data?.greeting) {
          setCoach(res.data);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
      requestRef.current += 1;
    };
  }, [loadTests]);

  const { sectionalTests, saturdayTests, attemptedCount, upcomingSaturday, runningTest } = useMemo(() => {
    const sectional: TestMetadata[] = [];
    const saturday: TestMetadata[] = [];
    let attempted = 0;
    let running: TestMetadata | null = null;
    const upcomingList: TestMetadata[] = [];

    for (const t of tests) {
      const kind = (t.testType ?? (t.title.toLowerCase().includes('sectional') ? 'SECTIONAL' : 'SATURDAY')).toUpperCase();
      if (kind === 'SECTIONAL') sectional.push(t);
      else saturday.push(t);

      if ((t.submittedCount ?? 0) > 0 || t.statusBadge === 'ATTEMPTED') attempted += 1;
      if (!running && (t.statusBadge === 'IN_PROGRESS' || t.inProgressAttemptId)) running = t;
      if (t.scheduledOpenAt && new Date(t.scheduledOpenAt).getTime() > nowMs) {
        upcomingList.push(t);
      }
    }
    upcomingList.sort(
      (a, b) => new Date(a.scheduledOpenAt as string).getTime() - new Date(b.scheduledOpenAt as string).getTime()
    );
    return {
      sectionalTests: sectional,
      saturdayTests: saturday,
      attemptedCount: attempted,
      upcomingSaturday: upcomingList[0] ?? null,
      runningTest: running,
    };
  }, [tests, nowMs]);

  const laneTests = activeLane === 'SECTIONAL' ? sectionalTests : saturdayTests;

  const subjectFolders = useMemo(() => {
    const map = new Map<string, { subject: string; label: string; count: number; attempted: number; newCount: number }>();
    for (const t of laneTests) {
      const key = (t.subject || 'General').trim();
      const entry = map.get(key) ?? {
        subject: key,
        label: folderLabel(key),
        count: 0,
        attempted: 0,
        newCount: 0,
      };
      entry.count += 1;
      if ((t.submittedCount ?? 0) > 0 || t.statusBadge === 'ATTEMPTED') entry.attempted += 1;
      if (isFreshTest(t, nowMs)) entry.newCount += 1;
      map.set(key, entry);
    }
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [laneTests, nowMs]);

  const activeFolder = selectedFolder && subjectFolders.some((f) => f.subject === selectedFolder) ? selectedFolder : null;
  const visibleTests = activeFolder ? laneTests.filter((t) => (t.subject || 'General').trim() === activeFolder) : laneTests;

  const dismissNewPopup = (idsToMark?: string[]) => {
    const existing = readSeenNewIds();
    const mark = idsToMark ?? newTestsModal.map((t) => t.id);
    saveSeenNewIds([...existing, ...mark]);
    setNewTestsModal([]);
  };

  const openTestFromPopup = (test: TestMetadata) => {
    const lane: TestLane = (test.testType ?? (test.title.toLowerCase().includes('sectional') ? 'SECTIONAL' : 'SATURDAY')).toUpperCase() === 'SECTIONAL'
      ? 'SECTIONAL'
      : 'SATURDAY';
    setActiveLane(lane);
    setSelectedFolder((test.subject || 'General').trim());
    dismissNewPopup();
  };

  const handleCardAction = async (test: TestMetadata) => {
    if (test.isLocked && test.scheduledOpenAt) {
      setLockedModalTest(test);
      return;
    }
    setStartingTestId(test.id);
    setStartError(null);
    try {
      const attempt = await examService.startSimulation(test.id);
      if (!attempt.attemptId) {
        throw new Error('The test did not return an attempt ID.');
      }
      router.push(`/exam/${test.id}?attemptId=${encodeURIComponent(attempt.attemptId)}`);
    } catch {
      setStartError('This test could not be started. If it is scheduled for Saturday, please wait until the unlock time.');
    } finally {
      setStartingTestId(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto py-4 sm:py-8 space-y-5 font-sans">
      {/* Resume Running Test Warning Banner */}
      {runningTest && (
        <div className="rounded-2xl border-2 border-amber-400 bg-amber-50 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <PlayCircle className="w-6 h-6 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-black uppercase tracking-wider text-amber-800">
                Test In Progress · {formatRemaining(runningTest.remainingSeconds)}
              </p>
              <p className="text-sm font-bold text-[#13251d]">{runningTest.title}</p>
            </div>
          </div>
          <Button
            type="button"
            onClick={() => void handleCardAction(runningTest)}
            className="bg-amber-700 hover:bg-amber-800 text-white font-bold h-10 px-4 rounded-xl"
          >
            Resume Now
            <ArrowRight className="w-4 h-4 ml-1.5" />
          </Button>
        </div>
      )}

      {/* Eye-Catching Upcoming Saturday Test Spotlight Banner (always visible on BOTH tabs!) */}
      {upcomingSaturday && upcomingSaturday.scheduledOpenAt && (
        <div className="rounded-2xl border-2 border-[#1a3a2a] bg-[#1a3a2a] text-white p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
          <div className="flex items-start gap-3.5">
            <div className="rounded-xl bg-[#fcf9f2] text-[#1a3a2a] px-3 py-2 text-center shrink-0 min-w-[68px]">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#1d9e75]">SAT</p>
              <p className="text-lg font-black leading-none">{formatShortIstDate(upcomingSaturday.scheduledOpenAt)}</p>
            </div>
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-300/20 border border-amber-300/50 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-widest text-amber-200">
                <Sparkles className="w-3 h-3" />
                {upcomingSaturday.isLocked ? 'Upcoming Saturday Test' : 'QA Preview · Scheduled Test'}
              </div>
              <h2 className="text-base sm:text-lg font-black leading-snug">{upcomingSaturday.title}</h2>
              <p className="text-xs text-white/85">
                {formatIst(upcomingSaturday.scheduledOpenAt)} ·{' '}
                <strong className="text-amber-200">{formatCountdown(upcomingSaturday.scheduledOpenAt, nowMs)}</strong>
              </p>
            </div>
          </div>
          <Button
            type="button"
            onClick={() => {
              setActiveLane('SATURDAY');
              if (upcomingSaturday.isLocked) setLockedModalTest(upcomingSaturday);
            }}
            className="bg-[#fcf9f2] text-[#1a3a2a] hover:bg-[#efeae0] font-black h-10 px-4 rounded-xl shrink-0"
          >
            {upcomingSaturday.isLocked ? 'View Schedule' : 'Open Saturday Tab'}
            <ArrowRight className="w-4 h-4 ml-1.5" />
          </Button>
        </div>
      )}

      {/* Header */}
      <div className="rounded-2xl border border-[#e2ddd1] bg-white p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 rounded-full bg-[#eef5f1] border border-[#cfe3d8] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#1a3a2a]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#1d9e75]" />
            UPSC Prelims 2027
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-[#13251d]">
            Assigned MCQ Tests
          </h1>
          <p className="text-sm text-[#5b665f] max-w-2xl">
            Every attempted card displays your latest score and accuracy right away. Click <strong className="text-[#13251d]">Quick Summary</strong> for a brief snapshot, or open <Link href="/mistakes" className="font-bold text-[#1a3a2a] underline">My Mistakes</Link> to revise all wrong questions in one place.
          </p>
        </div>
        <div className="grid grid-cols-3 gap-2 shrink-0 text-center">
          <div className="rounded-xl border border-[#e2ddd1] bg-[#fcf9f2] px-3 py-2">
            <p className="text-lg font-black text-[#1a3a2a] tabular-nums">{sectionalTests.length}</p>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#5b665f]">Sectional</p>
          </div>
          <div className="rounded-xl border border-[#e2ddd1] bg-[#fcf9f2] px-3 py-2">
            <p className="text-lg font-black text-[#1a3a2a] tabular-nums">{saturdayTests.length}</p>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#5b665f]">Saturday</p>
          </div>
          <div className="rounded-xl border border-[#cfe3d8] bg-[#eef5f1] px-3 py-2">
            <p className="text-lg font-black text-[#1d9e75] tabular-nums">{attemptedCount}</p>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#1a3a2a]">Attempted</p>
          </div>
        </div>
      </div>

      {/* Proactive Study Partner Coach Card */}
      {coach && (
        <div className="rounded-2xl border border-[#1a3a2a] bg-[#fffdf8] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.16em] text-[#1d9e75]">
              <Sparkles className="h-3.5 w-3.5" />
              {coach.greeting}
              {coach.studiedToday ? ' · Active Today' : ''}
            </p>
            <p className="text-sm font-bold text-[#13251d] leading-relaxed max-w-2xl">{coach.message}</p>
            {coach.plannedTopics.length > 0 && (
              <p className="text-[11px] font-semibold text-[#5b665f]">
                This week&apos;s plan: {coach.plannedTopics.slice(0, 3).join(' · ')}
              </p>
            )}
          </div>
          <Button
            type="button"
            disabled={buildingDrill}
            onClick={async () => {
              if (coach.cta.type === 'build_drill') {
                setBuildingDrill(true);
                setStartError(null);
                try {
                  const res = await apiClient.post('/partner/build-custom-test', { questionCount: 20 });
                  const tid = res?.data?.testId;
                  if (tid) {
                    const started = await examService.startSimulation(String(tid));
                    if (started.attemptId) {
                      router.push(`/exam/${tid}?attemptId=${encodeURIComponent(started.attemptId)}`);
                      return;
                    }
                  }
                  loadTests();
                } catch (err: unknown) {
                  const msg =
                    (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
                    'Could not build your personal drill right now. Please try any published paper below.';
                  setStartError(msg);
                } finally {
                  setBuildingDrill(false);
                }
              } else {
                router.push(coach.cta.route || '/mistakes');
              }
            }}
            className="h-10 shrink-0 rounded-xl bg-[#1a3a2a] px-4 text-xs font-black text-white hover:bg-[#10291d]"
          >
            {buildingDrill ? 'Building Drill...' : coach.cta.label}
            <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
          </Button>
        </div>
      )}

      {/* Study Pulse Strip — Real Countdown, Active Streak & Mains Quick Action */}
      {pulse && (
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-[#e2ddd1] bg-white p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.14em] text-[#5b665f]">
                {pulse.prelimsTargetLabel}
              </p>
              <p className="mt-1 text-2xl font-black text-[#1a3a2a] tabular-nums leading-none">
                {pulse.daysToPrelims} <span className="text-sm font-bold text-[#5b665f]">days left</span>
              </p>
              <Link href="/mistakes" className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 hover:underline">
                <AlertTriangle className="h-3 w-3" />
                {pulse.wrongQuestionCount} wrong Qs in Mistake Bank
              </Link>
            </div>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#cfe3d8] bg-[#eef5f1] text-[#1a3a2a]">
              <CalendarClock className="h-5 w-5" />
            </div>
          </div>

          <div className="rounded-2xl border border-[#e2ddd1] bg-white p-4">
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-black uppercase tracking-[0.14em] text-[#5b665f]">Study Streak</p>
              <span className="text-[11px] font-bold text-[#1d9e75]">{pulse.activeDaysLast7}/7 days</span>
            </div>
            <p className="mt-1 flex items-center gap-1.5 text-2xl font-black text-[#13251d] tabular-nums leading-none">
              <Flame className={`h-5 w-5 ${pulse.streakDays > 0 ? 'text-amber-500' : 'text-[#c9c3b6]'}`} />
              {pulse.streakDays} <span className="text-sm font-bold text-[#5b665f]">{pulse.streakDays === 1 ? 'day' : 'days'}</span>
            </p>
            <div className="mt-2.5 flex items-center gap-1.5">
              {pulse.last7Days.map((d) => (
                <div
                  key={d.date}
                  title={`${d.date}: ${d.prelimsCount} Prelims, ${d.mainsCount} Mains`}
                  className={`flex h-6 w-6 items-center justify-center rounded-md text-[10px] font-black border ${
                    d.active
                      ? 'border-[#1d9e75] bg-[#1d9e75] text-white'
                      : d.isToday
                        ? 'border-[#1a3a2a] bg-[#fcf9f2] text-[#1a3a2a]'
                        : 'border-[#e2ddd1] bg-[#f7f4ee] text-[#7b7469]'
                  }`}
                >
                  {d.dayLabel}
                </div>
              ))}
            </div>
          </div>

          <Link
            href="/mains-writing"
            className="group rounded-2xl border border-[#cfe3d8] bg-[#eef5f1] p-4 flex items-center justify-between gap-3 transition-colors hover:border-[#1a3a2a]"
          >
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.14em] text-[#1d9e75]">Mains Answer Eval</p>
              <p className="mt-1 text-2xl font-black text-[#1a3a2a] tabular-nums leading-none">
                {pulse.mainsEvaluatedCount} <span className="text-sm font-bold text-[#476258]">evaluated</span>
              </p>
              <p className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold text-[#1a3a2a] group-hover:underline">
                {pulse.mainsDailyQuota.unlimited
                  ? 'Unlimited evals · Upload now'
                  : `${pulse.mainsDailyQuota.remainingToday ?? 0}/${pulse.mainsDailyQuota.dailyLimit} free evals left today`}
                <ArrowRight className="h-3 w-3" />
              </p>
            </div>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1a3a2a] text-white">
              <FileSignature className="h-5 w-5" />
            </div>
          </Link>
        </div>
      )}

      {/* 2-Lane Switcher + My Mistakes Shortcut */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e2ddd1] pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => { setActiveLane('SECTIONAL'); setSelectedFolder(null); }}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold border transition-colors ${
              activeLane === 'SECTIONAL'
                ? 'bg-[#1a3a2a] text-white border-[#1a3a2a]'
                : 'bg-white text-[#13251d] border-[#e2ddd1] hover:bg-[#f8f6f1]'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            Sectional Tests
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] tabular-nums ${
                activeLane === 'SECTIONAL' ? 'bg-white/20 text-white' : 'bg-[#f1ede4] text-[#4a564f]'
              }`}
            >
              {sectionalTests.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => { setActiveLane('SATURDAY'); setSelectedFolder(null); }}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold border transition-colors ${
              activeLane === 'SATURDAY'
                ? 'bg-[#1a3a2a] text-white border-[#1a3a2a]'
                : 'bg-white text-[#13251d] border-[#e2ddd1] hover:bg-[#f8f6f1]'
            }`}
          >
            <CalendarClock className="w-4 h-4" />
            Saturday Tests
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] tabular-nums ${
                activeLane === 'SATURDAY' ? 'bg-white/20 text-white' : 'bg-[#f1ede4] text-[#4a564f]'
              }`}
            >
              {saturdayTests.length}
            </span>
          </button>
        </div>

        <Link href="/mistakes">
          <Button type="button" variant="outline" className="h-10 rounded-xl border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100 font-bold text-xs">
            <AlertTriangle className="w-3.5 h-3.5 mr-1.5" />
            All My Mistakes
          </Button>
        </Link>
      </div>

      {/* Subject Folder Picker (groups Sectional & Saturday tests by subject automatically) */}
      {!loading && !loadError && subjectFolders.length > 0 && !activeFolder && (
        <div className="space-y-3">
          <p className="text-[11px] font-black uppercase tracking-[0.16em] text-[#5b665f]">
            {activeLane === 'SECTIONAL' ? 'Sectional Test Folders' : 'Saturday Test Folders'} · Choose a subject
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {subjectFolders.map((folder) => (
              <button
                key={folder.subject}
                type="button"
                onClick={() => setSelectedFolder(folder.subject)}
                className="group relative flex items-center justify-between gap-3 rounded-2xl border border-[#e2ddd1] bg-white p-4 text-left transition-colors hover:border-[#1a3a2a] hover:bg-[#fcfaf5]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#eef5f1] border border-[#cfe3d8] text-[#1a3a2a]">
                    <Folder className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-base font-black text-[#13251d]">{folder.label}</span>
                      {folder.newCount > 0 && (
                        <span className="shrink-0 rounded-full bg-emerald-600 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-white">
                          {folder.newCount} New
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-semibold text-[#5b665f] tabular-nums">
                      {folder.count} {folder.count === 1 ? 'paper' : 'papers'} · {folder.attempted}/{folder.count} attempted
                    </p>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-[#5b665f] group-hover:text-[#1a3a2a]" />
              </button>
            ))}
          </div>
        </div>
      )}

      {!loading && !loadError && activeFolder && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#cfe3d8] bg-[#eef5f1] px-4 py-2.5">
          <button
            type="button"
            onClick={() => setSelectedFolder(null)}
            className="inline-flex items-center gap-1.5 text-xs font-black text-[#1a3a2a] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All {activeLane === 'SECTIONAL' ? 'Sectional' : 'Saturday'} Folders
          </button>
          <span className="text-xs font-black text-[#13251d]">
            {folderLabel(activeFolder)} ({visibleTests.length})
          </span>
        </div>
      )}

      {startError && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">
          {startError}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-[#e2ddd1] bg-white p-10 text-center text-sm font-medium text-[#5b665f]">
          Loading your assigned tests…
        </div>
      ) : loadError ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <p className="text-sm font-semibold text-rose-800">{loadError}</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setLoading(true);
              setLoadError(null);
              loadTests();
            }}
            className="min-h-10 shrink-0 border-rose-300 bg-white text-rose-800 hover:bg-rose-100 font-bold"
          >
            <RefreshCw className="w-4 h-4 mr-2" />
            Retry
          </Button>
        </div>
      ) : visibleTests.length === 0 ? (
        <div className="rounded-2xl border border-[#e2ddd1] bg-white p-10 text-center space-y-2">
          <p className="text-base font-bold text-[#13251d]">
            No {activeLane === 'SECTIONAL' ? 'Sectional' : 'Saturday'} tests assigned yet.
          </p>
          <p className="text-sm text-[#5b665f]">
            Check the other tab or revisit once your next weekly test is published.
          </p>
        </div>
      ) : !activeFolder && subjectFolders.length > 0 ? null : (
        <div className="grid gap-4 md:grid-cols-2">
          {visibleTests.map((test) => {
            const isLocked = Boolean(test.isLocked);
            const hasQuestions = Boolean(test.totalQuestions && test.totalQuestions > 0);
            const isStarting = startingTestId === test.id;
            const submittedCount = test.submittedCount ?? 0;
            const isAttempted = submittedCount > 0 || test.lastScore !== null && test.lastScore !== undefined;
            const isInProgress = test.statusBadge === 'IN_PROGRESS' || Boolean(test.inProgressAttemptId);
            const maxScore = test.maxScore ?? ((test.totalQuestions ?? 0) * 2);

            return (
              <div
                key={test.id}
                className={`rounded-2xl border p-5 flex flex-col justify-between gap-4 transition-colors ${
                  isLocked
                    ? 'border-amber-300 bg-[#fffdf7]'
                    : isInProgress
                      ? 'border-amber-400 bg-white'
                      : isAttempted
                        ? 'border-[#b9d9cd] bg-white hover:border-[#1d9e75]'
                        : 'border-[#e2ddd1] bg-white hover:border-[#8aa597]'
                }`}
              >
                <div className="space-y-3">
                  {/* Status Badge Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isLocked ? (
                        <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider border bg-amber-100 text-amber-900 border-amber-300">
                          <Lock className="w-3 h-3" /> Upcoming · Locked
                        </span>
                      ) : isInProgress ? (
                        <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider border bg-amber-100 text-amber-900 border-amber-300">
                          <PlayCircle className="w-3 h-3" /> In Progress
                        </span>
                      ) : isAttempted ? (
                        <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider border bg-emerald-100 text-emerald-900 border-emerald-300">
                          <CheckCircle2 className="w-3 h-3" /> Attempted ({submittedCount})
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider border bg-[#f4f1ea] text-[#4a564f] border-[#d8d1c2]">
                          Not Attempted Yet
                        </span>
                      )}

                      {isFreshTest(test, nowMs) && (
                        <span className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-white">
                          New
                        </span>
                      )}

                      <span className="rounded-full bg-[#f4f1ea] border border-[#e2ddd1] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#4a564f]">
                        {test.medium === 'BILINGUAL'
                          ? 'हिन्दी + EN'
                          : test.medium === 'HI'
                            ? 'Hindi'
                            : 'English'}
                      </span>
                    </div>

                    <span className="text-xs font-bold text-[#1a3a2a] flex items-center gap-1 tabular-nums">
                      <Clock className="w-3.5 h-3.5 text-[#1d9e75]" />
                      {test.durationMinutes} min
                    </span>
                  </div>

                  <div>
                    <h2 className="text-lg font-extrabold tracking-tight text-[#13251d] leading-snug">
                      {test.title}
                    </h2>
                    <p className="text-xs font-semibold text-[#1d9e75] mt-1">
                      {test.totalQuestions ?? 0} Questions · {test.subject}
                    </p>
                    {test.description && (
                      <p className="text-xs text-[#5b665f] mt-1 leading-relaxed">{test.description}</p>
                    )}
                  </div>

                  {/* Inline Brief Result Strip for Attempted Tests! */}
                  {isAttempted && test.lastScore !== null && test.lastScore !== undefined && (
                    <div className="rounded-xl border border-[#cfe3d8] bg-[#eef5f1] p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-[10px] font-black uppercase tracking-wider text-[#1d9e75]">
                            Latest Result
                          </p>
                          <p className="text-lg font-black text-[#1a3a2a] tabular-nums">
                            {test.lastScore} <span className="text-xs font-bold text-[#4a564f]">/ {maxScore}</span>
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-[10px] font-black uppercase tracking-wider text-[#1d9e75]">
                            Accuracy
                          </p>
                          <p className="text-lg font-black text-[#13251d] tabular-nums">
                            {test.lastAccuracy !== null && test.lastAccuracy !== undefined ? `${test.lastAccuracy}%` : '—'}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#cfe3d8] pt-2 text-[11px] font-bold">
                        <span>
                          <span className="text-emerald-700">{test.correctCount ?? 0}✓</span> ·{' '}
                          <span className="text-rose-700">{test.incorrectCount ?? 0}✗</span> ·{' '}
                          <span className="text-[#5b665f]">{test.unattemptedCount ?? 0} skip</span>
                        </span>
                        {submittedCount > 1 && test.bestScore !== null && test.bestScore !== undefined && (
                          <span className="inline-flex items-center gap-1 text-[#1a3a2a]">
                            <Trophy className="w-3 h-3 text-amber-600" />
                            Best: {test.bestScore}
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {isLocked && test.scheduledOpenAt && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 space-y-0.5">
                      <p className="font-black">Opens on {formatIst(test.scheduledOpenAt)}</p>
                      <p className="font-semibold text-amber-800">{formatCountdown(test.scheduledOpenAt, nowMs)}</p>
                    </div>
                  )}

                  {!isLocked && test.scheduledOpenAt && (
                    <div className="rounded-xl border border-[#cfe3d8] bg-[#eef5f1] px-3 py-2 text-[11px] font-semibold text-[#1a3a2a]">
                      QA Preview: Student unlock scheduled for {formatIst(test.scheduledOpenAt)}
                    </div>
                  )}
                </div>

                {/* Card Action Buttons */}
                <div className="flex flex-wrap gap-2">
                  {isAttempted && !isLocked && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setSummaryModalTest(test)}
                      className="h-11 flex-1 min-w-[130px] rounded-xl border-[#1a3a2a] text-[#1a3a2a] hover:bg-[#eef5f1] font-bold text-xs"
                    >
                      <BarChart3 className="w-4 h-4 mr-1.5" />
                      Quick Summary
                    </Button>
                  )}

                  <Button
                    type="button"
                    disabled={(!hasQuestions && !isLocked) || isStarting}
                    onClick={() => void handleCardAction(test)}
                    className={`h-11 flex-1 min-w-[130px] rounded-xl font-bold text-sm ${
                      isLocked
                        ? 'bg-white border border-amber-300 text-amber-900 hover:bg-amber-50'
                        : isInProgress
                          ? 'bg-amber-700 hover:bg-amber-800 text-white'
                          : 'bg-[#1a3a2a] hover:bg-[#10291d] text-white'
                    }`}
                  >
                    {isStarting ? (
                      'Starting…'
                    ) : isLocked ? (
                      <>
                        <Lock className="w-4 h-4 mr-1.5" />
                        View Schedule
                      </>
                    ) : !hasQuestions ? (
                      'No Questions'
                    ) : isInProgress ? (
                      <>
                        Resume
                        <ArrowRight className="w-4 h-4 ml-1.5" />
                      </>
                    ) : isAttempted ? (
                      <>
                        <RotateCcw className="w-4 h-4 mr-1.5" />
                        Reattempt
                      </>
                    ) : (
                      <>
                        Start Test
                        <ArrowRight className="w-4 h-4 ml-1.5" />
                      </>
                    )}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Brief Result Quick Summary Modal */}
      {summaryModalTest && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 p-4"
          onClick={() => setSummaryModalTest(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#e2ddd1] bg-white p-6 space-y-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-[#1d9e75]">
                  Quick Result Snapshot
                </p>
                <h2 className="mt-1 text-lg font-black text-[#13251d] leading-snug">
                  {summaryModalTest.title}
                </h2>
                {summaryModalTest.lastAttemptDate && (
                  <p className="text-xs text-[#5b665f] mt-0.5">
                    Last submitted: {formatIst(summaryModalTest.lastAttemptDate)}
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setSummaryModalTest(null)}
                className="rounded-lg p-1.5 text-[#5b665f] hover:bg-[#f8f6f1]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-center">
              <div className="rounded-xl border border-[#cfe3d8] bg-[#eef5f1] p-3.5">
                <p className="text-[10px] font-black uppercase text-[#1d9e75]">Latest Score</p>
                <p className="text-2xl font-black text-[#1a3a2a] tabular-nums">
                  {summaryModalTest.lastScore ?? '—'}
                </p>
                <p className="text-[11px] font-semibold text-[#4a564f]">
                  out of {summaryModalTest.maxScore ?? (summaryModalTest.totalQuestions ?? 0) * 2}
                </p>
              </div>
              <div className="rounded-xl border border-[#e2ddd1] bg-[#fcf9f2] p-3.5">
                <p className="text-[10px] font-black uppercase text-[#5b665f]">Accuracy</p>
                <p className="text-2xl font-black text-[#13251d] tabular-nums">
                  {summaryModalTest.lastAccuracy !== null && summaryModalTest.lastAccuracy !== undefined
                    ? `${summaryModalTest.lastAccuracy}%`
                    : '—'}
                </p>
                <p className="text-[11px] font-semibold text-[#4a564f]">
                  {summaryModalTest.submittedCount ?? 1} {(summaryModalTest.submittedCount ?? 1) === 1 ? 'attempt' : 'attempts'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center text-xs font-bold">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 py-2 text-emerald-800">
                {summaryModalTest.correctCount ?? 0} Right
              </div>
              <div className="rounded-lg border border-rose-200 bg-rose-50 py-2 text-rose-800">
                {summaryModalTest.incorrectCount ?? 0} Wrong
              </div>
              <div className="rounded-lg border border-[#e2ddd1] bg-[#f8f6f1] py-2 text-[#4a564f]">
                {summaryModalTest.unattemptedCount ?? 0} Skip
              </div>
            </div>

            {summaryModalTest.bestScore !== null && summaryModalTest.bestScore !== undefined && (summaryModalTest.submittedCount ?? 0) > 1 && (
              <p className="text-xs font-bold text-[#1a3a2a] text-center">
                Personal Best on this test: {summaryModalTest.bestScore}
              </p>
            )}

            <div className="flex flex-col gap-2">
              {summaryModalTest.lastSubmittedAttemptId && (
                <Link href={`/reports?attemptId=${encodeURIComponent(summaryModalTest.lastSubmittedAttemptId)}`}>
                  <Button className="w-full h-11 rounded-xl bg-[#1a3a2a] hover:bg-[#10291d] text-white font-bold">
                    Open Full Question-by-Question Report
                    <ArrowRight className="w-4 h-4 ml-1.5" />
                  </Button>
                </Link>
              )}
              <Link href="/mistakes">
                <Button variant="outline" className="w-full h-11 rounded-xl border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100 font-bold">
                  <AlertTriangle className="w-4 h-4 mr-1.5" />
                  See All Mistakes in One Place
                </Button>
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* One-time popup when newly uploaded / updated papers exist */}
      {newTestsModal.length > 0 && !lockedModalTest && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-tests-modal-title"
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 p-4"
          onClick={() => dismissNewPopup()}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#e2ddd1] bg-white p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-100 border border-emerald-300 text-emerald-900">
                <Sparkles className="w-5 h-5" />
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => dismissNewPopup()}
                className="rounded-lg p-1.5 text-[#5b665f] hover:bg-[#f8f6f1]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <p className="text-[11px] font-black uppercase tracking-widest text-emerald-800">
                New Question Paper Added
              </p>
              <h2 id="new-tests-modal-title" className="text-xl font-black text-[#13251d]">
                {newTestsModal.length === 1
                  ? '1 new test is ready for you'
                  : `${newTestsModal.length} new tests are ready for you`}
              </h2>
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto">
              {newTestsModal.slice(0, 4).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => openTestFromPopup(t)}
                  className="w-full rounded-xl border border-[#cfe3d8] bg-[#eef5f1] p-3 text-left transition-colors hover:border-[#1a3a2a]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-black uppercase tracking-wider text-[#1d9e75]">
                      {folderLabel(t.subject)} · {(t.testType ?? 'SECTIONAL').toUpperCase()}
                    </span>
                    <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[9px] font-black uppercase text-white">
                      New
                    </span>
                  </div>
                  <p className="mt-1 text-sm font-black text-[#13251d] leading-snug">{t.title}</p>
                  <p className="mt-0.5 text-[11px] font-semibold text-[#4a564f]">
                    {t.totalQuestions ?? 0} Questions · {t.durationMinutes} min · Click to open folder
                  </p>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                type="button"
                onClick={() => openTestFromPopup(newTestsModal[0])}
                className="flex-1 h-11 rounded-xl bg-[#1a3a2a] hover:bg-[#10291d] text-white font-bold"
              >
                Open Latest Paper
                <ArrowRight className="w-4 h-4 ml-1.5" />
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => dismissNewPopup()}
                className="h-11 rounded-xl border-[#d8d1c2] font-bold"
              >
                Got It
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Scheduled Saturday Unlock Pop-up (also auto-shows ONCE per session) */}
      {lockedModalTest && lockedModalTest.scheduledOpenAt && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="unlock-modal-title"
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 p-4"
          onClick={() => setLockedModalTest(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#e2ddd1] bg-white p-6 space-y-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-100 border border-amber-300 text-amber-900">
                <CalendarClock className="w-5 h-5" />
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setLockedModalTest(null)}
                className="rounded-lg p-1.5 text-[#5b665f] hover:bg-[#f8f6f1]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-[11px] font-black uppercase tracking-widest text-amber-800">
                Upcoming Scheduled Saturday Test
              </p>
              <h2 id="unlock-modal-title" className="text-xl font-black text-[#13251d]">
                {lockedModalTest.title}
              </h2>
              <p className="text-sm text-[#4a564f] leading-relaxed">
                This test will automatically open on{' '}
                <strong className="text-[#13251d]">{formatIst(lockedModalTest.scheduledOpenAt)}</strong>.
              </p>
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-1 text-center">
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
                Countdown
              </p>
              <p className="text-lg font-black text-[#1a3a2a]">
                {formatCountdown(lockedModalTest.scheduledOpenAt, nowMs)}
              </p>
              <p className="text-xs text-[#5b665f]">
                Complete your Sectional Tests before Saturday. Once unlocked, you can reattempt anytime.
              </p>
            </div>

            <Button
              type="button"
              onClick={() => setLockedModalTest(null)}
              className="w-full h-11 rounded-xl bg-[#1a3a2a] hover:bg-[#10291d] text-white font-bold"
            >
              Got It
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
