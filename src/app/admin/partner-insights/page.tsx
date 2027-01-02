"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Archive, Check, Copy, HardDrive, Loader2, MessageSquarePlus, RefreshCw, Send, Sparkles, Users } from "lucide-react";
import { apiClient } from "@/services/api/client";
import { Button } from "@/components/ui/button";

interface PartnerReport {
  windowDays: number;
  totalEvents: number;
  activeUsers: number;
  totalMemoryTurns: number;
  totalVoiceMinutes: number;
  featureUsage: { feature: string; events: number; uniqueUsers: number }[];
  tenureCohorts: { cohort: string; events: number; uniqueUsers: number }[];
  cohortFeatureMatrix?: { cohort: string; topFeatures: { feature: string; events: number }[] }[];
  rankedFeatureGaps?: { request: string; count: number; uniqueUsers: number; cohorts: string[] }[];
  featureGapRequests: { id: number; userId: number; cohort: string; medium: string; request: string; createdAt: string | null }[];
  recentOnboarding: { id: number; userId: number; medium: string; optionalSubject: string | null; weeklyGoalText: string | null; createdAt: string | null }[];
}

interface SystemHealth {
  checks: { key: string; label: string; status: string }[];
  counts: Record<string, number>;
}

interface StorageStatus {
  supabase_hot_configured: boolean;
  gdrive_cold_configured: boolean;
  hotPagesCount: number;
  coldPagesCount: number;
  openFeedbackCount: number;
  evalPromptVersion: string;
}

export default function AdminPartnerInsightsPage() {
  const [data, setData] = useState<PartnerReport | null>(null);
  const [storage, setStorage] = useState<StorageStatus | null>(null);
  const [sysHealth, setSysHealth] = useState<SystemHealth | null>(null);
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [digest, setDigest] = useState<{ userId: number; name: string; email: string; medium: string; streakDays: number; studiedToday: boolean; lastActiveDate: string | null; wrongQuestionCount: number; readyMessage: string }[]>([]);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [memo, setMemo] = useState<string | null>(null);
  const [memoMeta, setMemoMeta] = useState<string | null>(null);
  const [memoBusy, setMemoBusy] = useState(false);
  const [archiveMsg, setArchiveMsg] = useState<string | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);

  const load = useCallback(async (windowDays: number) => {
    setLoading(true);
    setError(null);
    try {
      const [res, digRes, stRes, hRes] = await Promise.all([
        apiClient.get(`/admin/partner/report?days=${windowDays}`),
        apiClient.get("/admin/partner/daily-digest").catch(() => null),
        apiClient.get("/admin/mains/readiness").catch(() => null),
        apiClient.get("/admin/partner/system-health").catch(() => null),
      ]);
      setData(res.data as PartnerReport);
      if (digRes?.data?.students) setDigest(digRes.data.students);
      if (stRes?.data) setStorage(stRes.data as StorageStatus);
      if (hRes?.data) setSysHealth(hRes.data as SystemHealth);
    } catch {
      setError("Could not load Study Partner intelligence report.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(days);
  }, [days, load]);

  const generateMemo = async () => {
    setMemoBusy(true);
    try {
      const res = await apiClient.post(`/admin/partner/weekly-memo?days=${days}`);
      setMemo(String(res?.data?.memo || ""));
      setMemoMeta(`Grounded on ${res?.data?.groundedOnEvents ?? 0} real events · ${res?.data?.providerUsed ?? ""}`);
    } catch {
      setMemo("Could not generate memo right now. Please try again shortly.");
      setMemoMeta(null);
    } finally {
      setMemoBusy(false);
    }
  };

  const runArchive = async () => {
    setArchiveBusy(true);
    setArchiveMsg(null);
    try {
      const res = await apiClient.post("/admin/mains/archive-old-pages?older_than_days=30&limit=50");
      setArchiveMsg(`Archived ${res?.data?.moved ?? 0} page(s) to Google Drive (${res?.data?.failed ?? 0} failed).`);
      void load(days);
    } catch (err: unknown) {
      setArchiveMsg(
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
          "Archival requires both hot storage and Google Drive credentials.",
      );
    } finally {
      setArchiveBusy(false);
    }
  };

  const maxFeat = Math.max(1, ...(data?.featureUsage.map((x) => x.events) ?? [1]));

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6 font-sans">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e2ddd1] bg-white p-5">
        <div>
          <p className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-[#1d9e75]">
            <Sparkles className="h-3.5 w-3.5" /> Self-Learning Product Intelligence
          </p>
          <h1 className="mt-1 text-2xl font-black text-[#13251d]">Study Partner &amp; Feature Usage</h1>
          <p className="mt-0.5 text-xs text-[#5b665f]">
            Real student behavior by tenure (Month 1 vs 2–6 vs 6–12 vs 1yr+), ranked feature gaps, AI Founder Memo, and 5 TB Drive cold archive.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {[7, 30, 90, 365].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays(d)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${
                days === d ? "border-[#1a3a2a] bg-[#1a3a2a] text-white" : "border-[#dcd5c7] bg-[#fcf9f2] text-[#13251d]"
              }`}
            >
              {d}d
            </button>
          ))}
          <Button type="button" variant="outline" onClick={() => void load(days)} className="h-8 px-3 text-xs font-bold">
            <RefreshCw className="h-3.5 w-3.5 mr-1" /> Refresh
          </Button>
        </div>
      </div>

      {loading && (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-[#e2ddd1] bg-white p-10 text-sm text-[#476258]">
          <Loader2 className="h-4 w-4 animate-spin text-[#1a3a2a]" /> Loading real event data...
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-800">
          {error}
        </div>
      )}

      {!loading && !error && data && (
        <>
          {/* KPI Strip */}
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-xl border border-[#e2ddd1] bg-white p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#5b665f]">Events ({data.windowDays}d)</p>
              <p className="mt-1 text-2xl font-black text-[#1a3a2a] tabular-nums">{data.totalEvents}</p>
            </div>
            <div className="rounded-xl border border-[#e2ddd1] bg-white p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#5b665f]">Active Students</p>
              <p className="mt-1 text-2xl font-black text-[#1d9e75] tabular-nums">{data.activeUsers}</p>
            </div>
            <div className="rounded-xl border border-[#e2ddd1] bg-white p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#5b665f]">Voice Minutes</p>
              <p className="mt-1 text-2xl font-black text-[#1a3a2a] tabular-nums">{data.totalVoiceMinutes}</p>
            </div>
            <div className="rounded-xl border border-[#e2ddd1] bg-white p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#5b665f]">Memory Turns</p>
              <p className="mt-1 text-2xl font-black text-[#13251d] tabular-nums">{data.totalMemoryTurns}</p>
            </div>
            <div className="rounded-xl border border-[#e2ddd1] bg-white p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#5b665f]">Feature Gaps</p>
              <p className="mt-1 text-2xl font-black text-amber-700 tabular-nums">{data.featureGapRequests.length}</p>
            </div>
            <div className="rounded-xl border border-[#e2ddd1] bg-white p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#5b665f]">Onboardings</p>
              <p className="mt-1 text-2xl font-black text-[#13251d] tabular-nums">{data.recentOnboarding.length}</p>
            </div>
          </div>

          {/* Jarvis Software Readiness Checklist */}
          {sysHealth && (
            <div className="rounded-2xl border border-[#e2ddd1] bg-white p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-black text-[#13251d]">Jarvis Software Readiness Checklist (Excluding Content)</h2>
                <span className="text-[11px] font-bold text-[#5b665f]">
                  {sysHealth.checks.filter((c) => c.status === "LIVE").length} live ·{" "}
                  {sysHealth.checks.filter((c) => c.status === "CODE_READY_NEEDS_ENV").length} code-ready awaiting env ·{" "}
                  {sysHealth.checks.filter((c) => c.status === "CLOSED_BY_FOUNDER").length} closed by founder
                </span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
                {sysHealth.checks.map((c) => (
                  <div key={c.key} className="flex items-center justify-between gap-2 rounded-lg border border-[#f0ebe0] bg-[#fcf9f2] px-3 py-2">
                    <span className="font-semibold text-[#13251d] leading-snug">{c.label}</span>
                    <span
                      className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-black ${
                        c.status === "LIVE"
                          ? "bg-emerald-100 text-emerald-900"
                          : c.status === "CLOSED_BY_FOUNDER"
                            ? "bg-slate-200 text-slate-800"
                            : "bg-amber-100 text-amber-950"
                      }`}
                    >
                      {c.status === "LIVE" ? "LIVE" : c.status === "CLOSED_BY_FOUNDER" ? "CLOSED" : "AWAITING ENV"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Weekly Self-Learning Founder Memo + Storage Card */}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-[#cde5d7] bg-[#eef6f1] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-1.5 text-sm font-black text-[#1a3a2a]">
                  <Sparkles className="h-4 w-4 text-[#1d9e75]" /> AI Founder Memo (What to Build Next)
                </h2>
                <button
                  type="button"
                  disabled={memoBusy}
                  onClick={() => void generateMemo()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1a3a2a] px-3 py-1.5 text-xs font-black text-white hover:bg-[#10291d] disabled:opacity-50"
                >
                  {memoBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Generate Memo
                </button>
              </div>
              {memo ? (
                <div className="rounded-xl border border-[#cde5d7] bg-white p-3.5 text-xs leading-relaxed text-[#13251d] whitespace-pre-line">
                  {memo}
                  {memoMeta && <p className="mt-2 text-[10px] font-semibold text-[#5b665f]">{memoMeta}</p>}
                </div>
              ) : (
                <p className="text-xs text-[#476258]">
                  Click Generate Memo to synthesize real tenure shifts and top spoken gaps into a 5-bullet priority list.
                </p>
              )}
            </div>

            <div className="rounded-2xl border border-[#e2ddd1] bg-white p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-1.5 text-sm font-black text-[#13251d]">
                  <HardDrive className="h-4 w-4 text-[#1d9e75]" /> Tiered Storage &amp; 5 TB Drive Archive
                </h2>
                <button
                  type="button"
                  disabled={archiveBusy}
                  onClick={() => void runArchive()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1a3a2a] bg-white px-3 py-1.5 text-xs font-bold text-[#1a3a2a] hover:bg-[#eef6f1] disabled:opacity-50"
                >
                  <Archive className="h-3.5 w-3.5" /> {archiveBusy ? "Archiving..." : "Archive 30d+"}
                </button>
              </div>
              {storage ? (
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg border border-[#f0ebe0] bg-[#fcf9f2] p-3">
                    <p className="text-[10px] font-black uppercase text-[#5b665f]">Hot Storage (S3/Supabase)</p>
                    <p className="mt-0.5 font-black text-[#1a3a2a]">
                      {storage.supabase_hot_configured ? "Configured" : "Missing"} · {storage.hotPagesCount} pages
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#f0ebe0] bg-[#fcf9f2] p-3">
                    <p className="text-[10px] font-black uppercase text-[#5b665f]">Cold Archive (Google Drive)</p>
                    <p className="mt-0.5 font-black text-[#1a3a2a]">
                      {storage.gdrive_cold_configured ? "Configured" : "Awaiting Keys"} · {storage.coldPagesCount} pages
                    </p>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[#5b665f]">Storage readiness unavailable.</p>
              )}
              {archiveMsg && <p className="text-[11px] font-semibold text-amber-900">{archiveMsg}</p>}
            </div>
          </div>

          {/* Cohort Matrix + Top Features */}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-[#e2ddd1] bg-white p-5 space-y-3">
              <h2 className="text-sm font-black text-[#13251d]">Behavior by Student Tenure (Month 1 vs 6 vs 12)</h2>
              <div className="space-y-2.5">
                {data.tenureCohorts.map((c) => {
                  const mx = data.cohortFeatureMatrix?.find((m) => m.cohort === c.cohort);
                  return (
                    <div key={c.cohort} className="rounded-lg border border-[#f0ebe0] bg-[#fcf9f2] px-3.5 py-2.5 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[#13251d]">{c.cohort}</span>
                        <span className="font-semibold text-[#476258] tabular-nums">
                          {c.uniqueUsers} users · {c.events} events
                        </span>
                      </div>
                      {mx && mx.topFeatures.length > 0 && (
                        <p className="text-[11px] text-[#5b665f]">
                          Top: {mx.topFeatures.map((f) => `${f.feature} (${f.events})`).join(" · ")}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-2xl border border-[#e2ddd1] bg-white p-5 space-y-3">
              <h2 className="text-sm font-black text-[#13251d]">Top Features Used</h2>
              {data.featureUsage.length === 0 ? (
                <p className="text-xs text-[#5b665f]">No events recorded yet in this window.</p>
              ) : (
                <div className="space-y-2.5">
                  {data.featureUsage.map((f) => (
                    <div key={f.feature} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-bold text-[#13251d]">{f.feature}</span>
                        <span className="text-[#476258] tabular-nums">{f.events} events · {f.uniqueUsers} users</span>
                      </div>
                      <div className="h-2 rounded-full bg-[#f0ebe0] overflow-hidden">
                        <div className="h-full rounded-full bg-[#1d9e75]" style={{ width: `${Math.round((f.events / maxFeat) * 100)}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Ranked Feature Gap Demand + Onboarding */}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-[#e2ddd1] bg-white p-5 space-y-3">
              <h2 className="flex items-center gap-1.5 text-sm font-black text-[#13251d]">
                <MessageSquarePlus className="h-4 w-4 text-amber-600" /> Ranked Build Queue (Grouped Demand)
              </h2>
              {!data.rankedFeatureGaps || data.rankedFeatureGaps.length === 0 ? (
                <p className="text-xs text-[#5b665f]">No missing-feature requests spoken yet.</p>
              ) : (
                <div className="space-y-2">
                  {data.rankedFeatureGaps.map((g, idx) => (
                    <div key={`${g.request}-${idx}`} className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-bold text-amber-950">{g.request}</p>
                        <span className="shrink-0 rounded bg-amber-200 px-2 py-0.5 text-[10px] font-black text-amber-950">
                          {g.uniqueUsers} student(s) · {g.count}×
                        </span>
                      </div>
                      <p className="mt-1 text-[10px] font-semibold text-amber-800">{g.cohorts.join(", ")}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-[#e2ddd1] bg-white p-5 space-y-3">
              <h2 className="flex items-center gap-1.5 text-sm font-black text-[#13251d]">
                <Users className="h-4 w-4 text-[#1d9e75]" /> Recent Onboarding Profiles
              </h2>
              {data.recentOnboarding.length === 0 ? (
                <p className="text-xs text-[#5b665f]">No new student onboardings logged yet.</p>
              ) : (
                <div className="space-y-2">
                  {data.recentOnboarding.map((o) => (
                    <div key={o.id} className="rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] p-3 text-xs">
                      <p className="font-bold text-[#13251d]">
                        User #{o.userId} · {o.medium} {o.optionalSubject ? `· ${o.optionalSubject}` : ""}
                      </p>
                      {o.weeklyGoalText && <p className="mt-1 text-[#476258]">{o.weeklyGoalText}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Copy-Ready WhatsApp / Telegram Daily Nudges */}
          <div className="rounded-2xl border border-[#e2ddd1] bg-white p-5 space-y-3">
            <div>
              <h2 className="flex items-center gap-1.5 text-sm font-black text-[#13251d]">
                <Send className="h-4 w-4 text-[#1d9e75]" /> Copy-Ready WhatsApp / Telegram Daily Nudges
              </h2>
              <p className="mt-0.5 text-xs text-[#5b665f]">
                Zero external messaging cost today — 1-click copy and paste into WhatsApp or Telegram for any student.
              </p>
            </div>
            {digest.length === 0 ? (
              <p className="text-xs text-[#5b665f]">No student nudges loaded.</p>
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {digest.map((s) => (
                  <div key={s.userId} className="rounded-xl border border-[#e2ddd1] bg-[#fcf9f2] p-3.5 flex flex-col justify-between gap-2.5">
                    <div>
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-black text-[#13251d] truncate">{s.name}</span>
                        <span className={`rounded px-2 py-0.5 text-[10px] font-black ${s.studiedToday ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>
                          {s.studiedToday ? "Active Today" : `Streak: ${s.streakDays}d`}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#476258] leading-relaxed">{s.readyMessage}</p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(s.readyMessage);
                          setCopiedId(s.userId);
                          setTimeout(() => setCopiedId(null), 1800);
                        } catch {
                          // ignore clipboard errors cleanly
                        }
                      }}
                      className="inline-flex h-8 w-fit items-center gap-1.5 rounded-lg bg-[#1a3a2a] px-3 text-[11px] font-bold text-white hover:bg-[#10291d]"
                    >
                      {copiedId === s.userId ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedId === s.userId ? "Copied!" : `Copy ${s.medium} Reminder`}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
