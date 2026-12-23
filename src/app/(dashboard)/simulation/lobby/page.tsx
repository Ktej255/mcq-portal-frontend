"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookOpen,
  CalendarClock,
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

export default function SimulationLobby() {
  return (
    <ProtectedRoute>
      <SimulationLobbyContent />
    </ProtectedRoute>
  );
}

type TestLane = 'SECTIONAL' | 'SATURDAY';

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
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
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

        if (upcoming && upcoming.scheduledOpenAt && upcoming.isLocked) {
          const seenKey = `upsc_sat_popup_${upcoming.id}_${upcoming.scheduledOpenAt}`;
          try {
            if (!window.sessionStorage.getItem(seenKey)) {
              window.sessionStorage.setItem(seenKey, '1');
              setLockedModalTest(upcoming);
            }
          } catch {
            // sessionStorage unavailable; skip auto popup gracefully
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
    return () => {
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

  const visibleTests = activeLane === 'SECTIONAL' ? sectionalTests : saturdayTests;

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

      {/* 2-Lane Switcher + My Mistakes Shortcut */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e2ddd1] pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveLane('SECTIONAL')}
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
            onClick={() => setActiveLane('SATURDAY')}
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
      ) : (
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
