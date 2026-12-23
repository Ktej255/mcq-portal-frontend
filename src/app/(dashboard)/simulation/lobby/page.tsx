"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import {
  ArrowRight,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Clock,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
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
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(dt) + ' IST';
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

function SimulationLobbyContent() {
  const router = useRouter();
  const [tests, setTests] = useState<TestMetadata[]>([]);
  const [activeLane, setActiveLane] = useState<TestLane>('SECTIONAL');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [startingTestId, setStartingTestId] = useState<string | null>(null);
  const [lockedModalTest, setLockedModalTest] = useState<TestMetadata | null>(null);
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

  const { sectionalTests, saturdayTests } = useMemo(() => {
    const sectional: TestMetadata[] = [];
    const saturday: TestMetadata[] = [];
    for (const t of tests) {
      const kind = (t.testType ?? (t.title.toLowerCase().includes('sectional') ? 'SECTIONAL' : 'SATURDAY')).toUpperCase();
      if (kind === 'SECTIONAL') sectional.push(t);
      else saturday.push(t);
    }
    return { sectionalTests: sectional, saturdayTests: saturday };
  }, [tests]);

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
    <div className="max-w-5xl mx-auto py-4 sm:py-8 space-y-6 font-sans">
      <div className="rounded-2xl border border-[#e2ddd1] bg-white p-5 sm:p-7 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 rounded-full bg-[#eef5f1] border border-[#cfe3d8] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#1a3a2a]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#1d9e75]" />
            UPSC Prelims 2027
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-[#13251d]">
            Assigned MCQ Tests
          </h1>
          <p className="text-sm text-[#5b665f] max-w-2xl">
            Practice topic-wise <strong className="text-[#13251d]">Sectional Tests</strong> anytime, or take your scheduled{' '}
            <strong className="text-[#13251d]">Saturday Tests</strong> once unlocked. Every unlocked test supports unlimited reattempts.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2.5 shrink-0 text-center">
          <div className="rounded-xl border border-[#e2ddd1] bg-[#fcf9f2] px-4 py-2.5">
            <p className="text-xl font-black text-[#1a3a2a] tabular-nums">{sectionalTests.length}</p>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#5b665f]">Sectional</p>
          </div>
          <div className="rounded-xl border border-[#e2ddd1] bg-[#fcf9f2] px-4 py-2.5">
            <p className="text-xl font-black text-[#1a3a2a] tabular-nums">{saturdayTests.length}</p>
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#5b665f]">Saturday</p>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-[#e2ddd1] pb-3">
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
            const attemptsDone = test.attemptCount ?? 0;
            const isInProgress = test.lastAttemptStatus === 'IN_PROGRESS';

            return (
              <div
                key={test.id}
                className={`rounded-2xl border p-5 flex flex-col justify-between gap-4 transition-colors ${
                  isLocked
                    ? 'border-[#ddd7ca] bg-[#faf8f3]'
                    : 'border-[#e2ddd1] bg-white hover:border-[#8aa597]'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider border ${
                          isLocked
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-[#eef5f1] text-[#1a3a2a] border-[#cfe3d8]'
                        }`}
                      >
                        {isLocked ? (
                          <>
                            <Lock className="w-3 h-3" /> Locked · Upcoming
                          </>
                        ) : activeLane === 'SECTIONAL' ? (
                          'Sectional Drill'
                        ) : (
                          'Saturday Test'
                        )}
                      </span>
                      <span className="rounded-full bg-[#f4f1ea] border border-[#e2ddd1] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#4a564f]">
                        {test.medium === 'BILINGUAL'
                          ? 'हिन्दी + English'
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
                      <p className="text-xs text-[#5b665f] mt-1.5 leading-relaxed">{test.description}</p>
                    )}
                  </div>

                  {isLocked && test.scheduledOpenAt && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 space-y-0.5">
                      <p className="font-bold">Opens on {formatIst(test.scheduledOpenAt)}</p>
                      <p className="font-medium text-amber-800">{formatCountdown(test.scheduledOpenAt, nowMs)}</p>
                    </div>
                  )}

                  {!isLocked && test.scheduledOpenAt && (
                    <div className="rounded-xl border border-[#cfe3d8] bg-[#eef5f1] px-3 py-2 text-[11px] font-semibold text-[#1a3a2a]">
                      QA Preview: Student unlock scheduled for {formatIst(test.scheduledOpenAt)}
                    </div>
                  )}

                  {attemptsDone > 0 && (
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4a564f]">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#1d9e75]" />
                      {attemptsDone} {attemptsDone === 1 ? 'attempt' : 'attempts'} recorded
                      {isInProgress ? ' (1 in progress)' : ''}
                    </div>
                  )}
                </div>

                <Button
                  type="button"
                  disabled={(!hasQuestions && !isLocked) || isStarting}
                  onClick={() => void handleCardAction(test)}
                  className={`w-full h-11 rounded-xl font-bold text-sm ${
                    isLocked
                      ? 'bg-white border border-amber-300 text-amber-900 hover:bg-amber-50'
                      : 'bg-[#1a3a2a] hover:bg-[#10291d] text-white'
                  }`}
                >
                  {isStarting ? (
                    'Starting…'
                  ) : isLocked ? (
                    <>
                      <Lock className="w-4 h-4 mr-2" />
                      View Unlock Schedule
                    </>
                  ) : !hasQuestions ? (
                    'No Published Questions'
                  ) : isInProgress ? (
                    <>
                      Resume Test
                      <ArrowRight className="w-4 h-4 ml-2" />
                    </>
                  ) : attemptsDone > 0 ? (
                    <>
                      <RotateCcw className="w-4 h-4 mr-2" />
                      Reattempt Test
                    </>
                  ) : (
                    <>
                      Start Test
                      <ArrowRight className="w-4 h-4 ml-2" />
                    </>
                  )}
                </Button>
              </div>
            );
          })}
        </div>
      )}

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
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 border border-amber-200 text-amber-800">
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
              <p className="text-[11px] font-bold uppercase tracking-widest text-amber-800">
                Scheduled Saturday Test
              </p>
              <h2 id="unlock-modal-title" className="text-xl font-black text-[#13251d]">
                {lockedModalTest.title}
              </h2>
              <p className="text-sm text-[#4a564f] leading-relaxed">
                This test is not open yet. It will automatically unlock on{' '}
                <strong className="text-[#13251d]">{formatIst(lockedModalTest.scheduledOpenAt)}</strong>.
              </p>
            </div>

            <div className="rounded-xl border border-[#e2ddd1] bg-[#fcf9f2] p-4 space-y-1 text-center">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#5b665f]">
                Time Remaining
              </p>
              <p className="text-lg font-black text-[#1a3a2a]">
                {formatCountdown(lockedModalTest.scheduledOpenAt, nowMs)}
              </p>
              <p className="text-xs text-[#5b665f]">
                After it unlocks, you can attempt and reattempt it anytime.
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
