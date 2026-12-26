'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileSignature,
  Loader2,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import {
  mainsService,
  type MainsAssignmentSummary,
  type MainsProgress,
  type MainsReadiness,
} from '@/services/api/mainsService';

function trackBadge(track: string) {
  if (track === 'DAILY_1') return 'Daily 1 Answer';
  if (track === 'WEEKEND_10') return 'Weekend 10-Answer';
  if (track === 'OPTIONAL') return 'Optional Paper';
  return track;
}

export default function MainsLobbyPage() {
  const [assignments, setAssignments] = useState<MainsAssignmentSummary[]>([]);
  const [readiness, setReadiness] = useState<MainsReadiness | null>(null);
  const [progress, setProgress] = useState<MainsProgress | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        setLoading(true);
        setError(null);
        const [aList, rState, pState] = await Promise.all([
          mainsService.getAssignments(),
          mainsService.getReadiness(),
          mainsService.getProgress(),
        ]);
        if (!active) return;
        setAssignments(aList);
        setReadiness(rState);
        setProgress(pState);
      } catch {
        if (!active) return;
        setError('Could not load Mains assignments right now. Please refresh or try again.');
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="min-h-screen bg-[#fcf9f2] px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-3 rounded-xl border border-[#e2ddd1] bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[#d6e7de] bg-[#eef6f1] px-3 py-1 text-xs font-semibold text-[#1a3a2a]">
              <FileSignature className="h-3.5 w-3.5 text-[#1d9e75]" />
              Mains Answer Writing · Phase 2
            </div>
            <h1 className="mt-2 text-2xl font-bold text-[#13251d]">Your Assigned Mains Papers</h1>
            <p className="mt-1 text-sm text-[#4c5b53]">
              Photograph handwritten sheets on phone or laptop, get structured 6-block UPSC evaluation, and track every improvement.
            </p>
          </div>
          <Link
            href="/upsc/answer-upload"
            className="inline-flex items-center justify-center rounded-lg border border-[#dcd5c7] bg-[#f7f4ee] px-3.5 py-2 text-xs font-semibold text-[#1a3a2a] hover:bg-[#ece6d9]"
          >
            PDF Combiner Tool
          </Link>
        </div>

        {/* Honest Setup & Free-Tier Notice */}
        {readiness && (!readiness.storageReady || !readiness.aiReady) && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div className="space-y-1">
                <p className="font-semibold">Phase 2 setup in progress</p>
                {!readiness.storageReady && (
                  <p className="text-xs">
                    Answer-sheet storage is not connected yet (Supabase Hot Tier / Google Drive Cold Archive). Uploads will open once connected.
                  </p>
                )}
                {!readiness.aiReady && (
                  <p className="text-xs">
                    AI evaluation keys (Gemini Free Tier / OpenRouter Fallback) are not active yet. Pages uploaded will stay safely queued for review.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {readiness?.freeTierPrivacyNotice && (
          <div className="flex items-start gap-2.5 rounded-xl border border-[#e2ddd1] bg-[#f7f4ee] px-4 py-3 text-xs text-[#4c5b53]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#1d9e75]" />
            <span>
              <strong>Beta Privacy Notice:</strong> During our free-tier stabilization phase, uploaded pages are processed by free AI vision APIs (Gemini / OpenRouter) which may review prompts for model quality. Active sheets stay in private storage for 30 days, then archive securely to the portal&apos;s private Drive. Feedback is AI-assisted practice guidance, not official UPSC marking.
            </span>
          </div>
        )}

        {/* Progress Strip */}
        {progress && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-[#e2ddd1] bg-white p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6a7770]">Evaluated</p>
              <p className="mt-1 text-2xl font-bold text-[#13251d]">{progress.totalEvaluated}</p>
            </div>
            <div className="rounded-xl border border-[#e2ddd1] bg-white p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6a7770]">Avg Score</p>
              <p className="mt-1 text-2xl font-bold text-[#1a3a2a]">
                {progress.avgScorePct !== null ? `${progress.avgScorePct}%` : '—'}
              </p>
            </div>
            <div className="rounded-xl border border-[#e2ddd1] bg-white p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6a7770]">Demand Met</p>
              <p className="mt-1 text-2xl font-bold text-[#1d9e75]">
                {progress.avgDemandMetPct !== null ? `${progress.avgDemandMetPct}%` : '—'}
              </p>
            </div>
            <div className="rounded-xl border border-[#e2ddd1] bg-white p-4">
              <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[#6a7770]">
                <TrendingUp className="h-3.5 w-3.5 text-[#1d9e75]" />
                Diagrams Used
              </p>
              <p className="mt-1 text-2xl font-bold text-[#13251d]">{progress.diagramUsedCount}</p>
            </div>
          </div>
        )}

        {/* Content States */}
        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-[#e2ddd1] bg-white py-16 text-sm text-[#4c5b53]">
            <Loader2 className="h-5 w-5 animate-spin text-[#1a3a2a]" />
            Loading your Mains papers...
          </div>
        ) : error ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center text-sm text-red-800">
            {error}
          </div>
        ) : assignments.length === 0 ? (
          <div className="rounded-xl border border-[#e2ddd1] bg-white p-10 text-center">
            <FileSignature className="mx-auto h-10 w-10 text-[#9aa69f]" />
            <h2 className="mt-3 text-base font-semibold text-[#13251d]">No Mains papers assigned yet</h2>
            <p className="mt-1 text-sm text-[#5b6961]">
              Once your Daily 1-answer task or Weekend 10-answer test is published, it will appear right here.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {assignments.map((a) => {
              const allDone = a.totalQuestions > 0 && a.evaluatedCount === a.totalQuestions;
              return (
                <Link
                  key={a.id}
                  href={`/mains-writing/${a.id}`}
                  className="group flex flex-col justify-between rounded-xl border border-[#e2ddd1] bg-white p-5 transition-colors hover:border-[#1a3a2a]"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-[#1a3a2a] px-2.5 py-0.5 text-[11px] font-semibold text-white">
                        {trackBadge(a.track)}
                      </span>
                      <span className="rounded-full border border-[#dcd5c7] bg-[#f7f4ee] px-2.5 py-0.5 text-[11px] font-semibold text-[#1a3a2a]">
                        {a.gsPaper} · {a.subject}
                      </span>
                      <span className="rounded-full border border-[#dcd5c7] px-2 py-0.5 text-[11px] font-medium text-[#5b6961]">
                        {a.medium}
                      </span>
                    </div>
                    <h2 className="mt-3 text-lg font-bold text-[#13251d] group-hover:text-[#1a3a2a]">
                      {a.title}
                    </h2>
                    {a.scheduledDate && (
                      <p className="mt-1 flex items-center gap-1.5 text-xs text-[#6a7770]">
                        <Clock className="h-3.5 w-3.5" />
                        Scheduled: {a.scheduledDate}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-[#eee8dc] pt-3">
                    <div className="flex items-center gap-3 text-xs font-medium text-[#4c5b53]">
                      <span>
                        {a.evaluatedCount}/{a.totalQuestions} evaluated
                      </span>
                      {a.totalMarksAwarded !== null && a.totalMaxMarks !== null && (
                        <span className="rounded bg-[#eef6f1] px-2 py-0.5 font-semibold text-[#1a3a2a]">
                          {a.totalMarksAwarded} / {a.totalMaxMarks}
                        </span>
                      )}
                      {a.queuedCount > 0 && (
                        <span className="rounded bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">
                          {a.queuedCount} queued
                        </span>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#1a3a2a]">
                      {allDone ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#1d9e75]" />
                          View Reports
                        </>
                      ) : (
                        <>
                          Open Paper
                          <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                        </>
                      )}
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
