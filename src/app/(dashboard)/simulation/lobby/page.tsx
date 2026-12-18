"use client";

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import {
  ShieldCheck,
  Timer,
  ZapOff,
  AlertTriangle,
  ArrowRight,
  RefreshCw,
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

function SimulationLobbyContent() {
  const router = useRouter();
  const [tests, setTests] = useState<TestMetadata[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [startingTestId, setStartingTestId] = useState<string | null>(null);

  const loadTests = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    examService.getAvailableTests()
      .then((availableTests) => {
        setTests(availableTests);
        setLoadError(null);
      })
      .catch(() => {
        setTests([]);
        setLoadError('Assigned tests are temporarily unavailable. Please try again.');
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadTests();
  }, [loadTests]);

  const startSimulation = async (test: TestMetadata) => {
    setStartingTestId(test.id);
    setStartError(null);
    try {
      const attempt = await examService.startSimulation(test.id);
      if (!attempt.attemptId) {
        throw new Error('The test did not return an attempt ID.');
      }
      router.push(`/exam/${test.id}?attemptId=${encodeURIComponent(attempt.attemptId)}`);
    } catch {
      setStartError('This test could not be started. Please try again.');
    } finally {
      setStartingTestId(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto py-8 px-4 sm:px-6 space-y-6 font-sans text-[#13251d]">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#e2ddd1] pb-5">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-[#1a3a2a] text-white flex items-center justify-center shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-[#1d9e75]">UPSC 2027 Prelims</p>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-[#13251d]">Assigned MCQ Tests</h1>
          </div>
        </div>
        <Link
          href="/history"
          className="inline-flex min-h-10 items-center rounded-lg border border-[#d6d0c2] bg-white px-4 text-xs font-bold text-[#13251d] hover:bg-[#f4f1ea]"
        >
          View My Results
        </Link>
      </div>

      <div className="grid sm:grid-cols-3 gap-3">
        {[
          { icon: <Timer className="w-4 h-4 text-[#1a3a2a]" />, title: 'Strict Timing', desc: 'Auto-submits when the timer reaches 00:00.' },
          { icon: <ZapOff className="w-4 h-4 text-[#1a3a2a]" />, title: 'No Hints Mid-Test', desc: 'Full diagnostic report unlocks on submit.' },
          { icon: <AlertTriangle className="w-4 h-4 text-[#1a3a2a]" />, title: 'UPSC Negative Marking', desc: '+2.00 for correct, −0.66 for wrong answers.' },
        ].map((rule, i) => (
          <div key={i} className="flex items-start gap-3 p-4 rounded-xl bg-white border border-[#e2ddd1]">
            <div className="w-8 h-8 rounded-lg bg-[#e7f5ee] flex items-center justify-center shrink-0">
              {rule.icon}
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#13251d]">{rule.title}</h3>
              <p className="text-xs text-[#5b665f] mt-0.5 leading-relaxed">{rule.desc}</p>
            </div>
          </div>
        ))}
      </div>

      {startError && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">
          {startError}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-[#e2ddd1] bg-white p-8 text-center text-sm font-medium text-[#5b665f]">
          Loading your assigned tests…
        </div>
      ) : loadError ? (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <p className="text-sm font-semibold text-rose-800">{loadError}</p>
          <Button
            type="button"
            variant="outline"
            onClick={loadTests}
            className="min-h-10 shrink-0 border-rose-300 bg-white text-rose-800 hover:bg-rose-100 font-bold"
          >
            <RefreshCw className="w-4 h-4 mr-2" />
            Retry
          </Button>
        </div>
      ) : tests.length === 0 ? (
        <div className="rounded-2xl border border-[#e2ddd1] bg-white p-8 text-center space-y-3" data-testid="simulation-lobby-empty">
          <p className="text-sm font-semibold text-[#13251d]">No timed test is open right now.</p>
          <p className="text-xs text-[#5b665f]">New tests appear here as soon as they are published and assigned to you.</p>
          <div className="pt-2 flex flex-wrap justify-center gap-3">
            <Link href="/history" className="inline-flex min-h-10 items-center rounded-lg border border-[#d6d0c2] bg-white px-4 text-xs font-bold text-[#13251d] hover:bg-[#f4f1ea]">
              See your past tests
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid gap-4">
          {tests.map((test) => {
            const canStart = test.canStart !== false && Boolean(test.totalQuestions);
            const isStarting = startingTestId === test.id;
            const mediumLabel = (test as TestMetadata & { medium?: string }).medium === 'HI' ? 'Hindi Medium' : 'English Medium';
            return (
              <div
                key={test.id}
                className="rounded-2xl border border-[#e2ddd1] bg-white p-6 shadow-sm space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-[#e7f5ee] border border-[#b9d9cd] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#1a3a2a]">
                        {mediumLabel}
                      </span>
                      <span className="text-xs font-semibold text-[#5b665f]">
                        {test.totalQuestions ?? 0} Questions · {test.subject}
                      </span>
                    </div>
                    <h2 className="text-xl sm:text-2xl font-black tracking-tight text-[#13251d]">{test.title}</h2>
                    {test.description && (
                      <p className="text-sm text-[#4a564f]">{test.description}</p>
                    )}
                  </div>
                  <div className="rounded-xl border border-[#e2ddd1] bg-[#f8f6f1] px-4 py-2.5 text-center shrink-0">
                    <span className="block text-2xl font-black text-[#1a3a2a] leading-none">{test.durationMinutes}</span>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#5b665f]">Minutes</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#ece7dc] pt-4">
                  <p className="text-xs text-[#5b665f]">
                    Unlimited retakes · Every attempt saves to <strong className="text-[#13251d]">My Results</strong> with revision progress.
                  </p>
                  <Button
                    type="button"
                    disabled={!canStart || isStarting}
                    onClick={() => startSimulation(test)}
                    className="h-11 px-6 rounded-lg bg-[#1a3a2a] hover:bg-[#10291d] text-white font-bold text-sm disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isStarting ? 'Starting…' : canStart ? 'Start Test' : 'No Published Questions'}
                    {canStart && !isStarting ? <ArrowRight className="ml-2 h-4 w-4" /> : null}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
