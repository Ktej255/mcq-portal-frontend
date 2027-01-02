"use client";

import React, { useState } from "react";
import { AlertTriangle, CheckCircle2, FileJson, Loader2, Rocket, ShieldCheck, Upload } from "lucide-react";
import { apiClient } from "@/services/api/client";

interface ValidationReport {
  kind: "prelims" | "mains";
  valid: boolean;
  title: string;
  subject: string;
  paperCode?: string;
  totalItems: number;
  keyDistribution?: Record<string, number>;
  difficultyDistribution?: Record<string, number>;
  markupIssues?: number;
  duplicateInLive?: number;
  duplicateInBatch?: number;
  missingHindiFields?: number;
  missingDiagnostics?: number;
  missingModelAnswers?: number;
  missingRubricHints?: number;
  errors: string[];
  warnings: string[];
}

interface PublishResult {
  kind: string;
  createdId: number;
  title: string;
  subject: string;
  insertedCount: number;
  skippedDuplicates: number;
  liveUrl: string;
}

export default function AdminContentIngestPage() {
  const [kind, setKind] = useState<"prelims" | "mains">("prelims");
  const [rawJson, setRawJson] = useState("");
  const [autoStripMarkup, setAutoStripMarkup] = useState(true);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [report, setReport] = useState<ValidationReport | null>(null);
  const [published, setPublished] = useState<PublishResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<"validate" | "publish" | null>(null);

  const parsePayload = (): Record<string, unknown> | null => {
    try {
      const obj = JSON.parse(rawJson);
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
        setErrorMsg("Root JSON must be an object ({ ... }).");
        return null;
      }
      return obj as Record<string, unknown>;
    } catch {
      setErrorMsg("Invalid JSON syntax. Check commas, quotes, or brackets.");
      return null;
    }
  };

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setReport(null);
    setPublished(null);
    const text = await file.text();
    setRawJson(text);
    // Auto-detect kind from keys
    try {
      const obj = JSON.parse(text) as Record<string, unknown>;
      if (obj.assignment && !obj.test) setKind("mains");
      else if (obj.test) setKind("prelims");
    } catch {
      // let validate show syntax error
    }
  };

  const runValidate = async () => {
    setErrorMsg(null);
    setPublished(null);
    const payload = parsePayload();
    if (!payload) return;
    setBusy("validate");
    try {
      const res = await apiClient.post("/admin/content-ingest/validate", {
        kind,
        payload,
        autoStripMarkup,
        skipDuplicates,
      });
      setReport(res.data as ValidationReport);
    } catch (err: unknown) {
      setErrorMsg(
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
          "Validation request failed.",
      );
    } finally {
      setBusy(null);
    }
  };

  const runPublish = async () => {
    setErrorMsg(null);
    const payload = parsePayload();
    if (!payload) return;
    setBusy("publish");
    try {
      const res = await apiClient.post("/admin/content-ingest/publish", {
        kind,
        payload,
        autoStripMarkup,
        skipDuplicates,
      });
      setPublished(res.data as PublishResult);
      setReport(null);
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: string | { message?: string } } } })?.response?.data?.detail;
      setErrorMsg(typeof detail === "string" ? detail : detail?.message || "Publish failed. Fix errors and retry.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6 font-sans text-[#13251d]">
      <div className="rounded-2xl border border-[#e2ddd1] bg-white p-5">
        <p className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-[#1d9e75]">
          <FileJson className="h-3.5 w-3.5" /> Fast Batch Publisher
        </p>
        <h1 className="mt-1 text-2xl font-black text-[#13251d]">1-Click Bilingual JSON Content Ingest</h1>
        <p className="mt-0.5 text-xs text-[#5b665f]">
          Paste or upload JSON from your content agent. Auto-checks EN+HI completeness, highlights/HTML tags, key &amp; difficulty balance, and live duplicates before publishing.
        </p>
      </div>

      {/* Controls */}
      <div className="rounded-2xl border border-[#e2ddd1] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl border border-[#e2ddd1] bg-[#fcf9f2] p-1 text-xs font-black">
            <button
              type="button"
              onClick={() => {
                setKind("prelims");
                setReport(null);
                setPublished(null);
              }}
              className={`rounded-lg px-4 py-2 ${kind === "prelims" ? "bg-[#1a3a2a] text-white" : "text-[#476258]"}`}
            >
              Prelims Bilingual MCQs
            </button>
            <button
              type="button"
              onClick={() => {
                setKind("mains");
                setReport(null);
                setPublished(null);
              }}
              className={`rounded-lg px-4 py-2 ${kind === "mains" ? "bg-[#1a3a2a] text-white" : "text-[#476258]"}`}
            >
              Mains GS Paper
            </button>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#1a3a2a] bg-[#eef6f1] px-4 py-2 text-xs font-black text-[#1a3a2a] hover:bg-[#dff0e7]">
            <Upload className="h-3.5 w-3.5" /> Upload .json file
            <input type="file" accept=".json,application/json" onChange={(e) => void handleFile(e)} className="hidden" />
          </label>
        </div>

        <textarea
          value={rawJson}
          onChange={(e) => {
            setRawJson(e.target.value);
            setReport(null);
          }}
          rows={12}
          placeholder={
            kind === "prelims"
              ? '{ "test": { "title": "...", "subject": "Polity & Governance" }, "questions": [ ... ] }'
              : '{ "assignment": { "title": "...", "subject": "Polity & Governance", "paper_code": "GS2" }, "questions": [ ... ] }'
          }
          className="w-full rounded-xl border border-[#dcd5c7] bg-[#fcf9f2] p-3.5 font-mono text-xs text-[#13251d] focus:border-[#1a3a2a] focus:outline-none"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs font-semibold text-[#476258]">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoStripMarkup}
                onChange={(e) => setAutoStripMarkup(e.target.checked)}
                className="accent-[#1a3a2a]"
              />
              Auto-strip bold/HTML highlights on publish
            </label>
            {kind === "prelims" && (
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={skipDuplicates}
                  onChange={(e) => setSkipDuplicates(e.target.checked)}
                  className="accent-[#1a3a2a]"
                />
                Skip duplicates already live
              </label>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!rawJson.trim() || busy !== null}
              onClick={() => void runValidate()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#1a3a2a] bg-white px-4 py-2.5 text-xs font-black text-[#1a3a2a] hover:bg-[#eef6f1] disabled:opacity-50"
            >
              {busy === "validate" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
              Run Pre-Flight QA
            </button>
            <button
              type="button"
              disabled={!report?.valid || busy !== null}
              onClick={() => void runPublish()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1a3a2a] px-4 py-2.5 text-xs font-black text-white hover:bg-[#10291d] disabled:opacity-40"
            >
              {busy === "publish" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Rocket className="h-3.5 w-3.5" />}
              Publish Live
            </button>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs font-semibold text-rose-800">
          {errorMsg}
        </div>
      )}

      {published && (
        <div className="rounded-2xl border border-[#cde5d7] bg-[#eef6f1] p-5 space-y-1.5 text-sm">
          <p className="flex items-center gap-2 font-black text-[#1a3a2a]">
            <CheckCircle2 className="h-5 w-5 text-[#1d9e75]" /> Published Live — {published.title}
          </p>
          <p className="text-xs text-[#476258]">
            ID #{published.createdId} · Subject: <span className="font-bold">{published.subject}</span> · Inserted:{" "}
            <span className="font-bold">{published.insertedCount}</span> · Skipped duplicates:{" "}
            <span className="font-bold">{published.skippedDuplicates}</span>
          </p>
        </div>
      )}

      {report && (
        <div className="rounded-2xl border border-[#e2ddd1] bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-black uppercase tracking-wider text-[#5b665f]">
                Pre-Flight QA Report ({report.kind.toUpperCase()})
              </p>
              <h2 className="text-lg font-black text-[#13251d]">
                {report.title || "(Untitled)"} · {report.subject || "(No subject)"}
              </h2>
            </div>
            <span
              className={`rounded-full px-3 py-1 text-xs font-black ${
                report.valid ? "bg-emerald-100 text-emerald-900" : "bg-rose-100 text-rose-900"
              }`}
            >
              {report.valid ? `Ready to Publish (${report.totalItems})` : `${report.errors.length} Blocking Error(s)`}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <div className="rounded-xl border border-[#f0ebe0] bg-[#fcf9f2] p-3">
              <p className="text-[10px] font-black uppercase text-[#5b665f]">Items</p>
              <p className="mt-0.5 text-xl font-black text-[#1a3a2a] tabular-nums">{report.totalItems}</p>
            </div>
            <div className="rounded-xl border border-[#f0ebe0] bg-[#fcf9f2] p-3">
              <p className="text-[10px] font-black uppercase text-[#5b665f]">Missing Hindi</p>
              <p className="mt-0.5 text-xl font-black text-[#1a3a2a] tabular-nums">{report.missingHindiFields ?? 0}</p>
            </div>
            {report.kind === "prelims" ? (
              <>
                <div className="rounded-xl border border-[#f0ebe0] bg-[#fcf9f2] p-3">
                  <p className="text-[10px] font-black uppercase text-[#5b665f]">Markup Issues</p>
                  <p className="mt-0.5 text-xl font-black text-amber-700 tabular-nums">{report.markupIssues ?? 0}</p>
                </div>
                <div className="rounded-xl border border-[#f0ebe0] bg-[#fcf9f2] p-3">
                  <p className="text-[10px] font-black uppercase text-[#5b665f]">Live Duplicates</p>
                  <p className="mt-0.5 text-xl font-black text-amber-700 tabular-nums">{report.duplicateInLive ?? 0}</p>
                </div>
              </>
            ) : (
              <>
                <div className="rounded-xl border border-[#f0ebe0] bg-[#fcf9f2] p-3">
                  <p className="text-[10px] font-black uppercase text-[#5b665f]">Missing Models</p>
                  <p className="mt-0.5 text-xl font-black text-amber-700 tabular-nums">{report.missingModelAnswers ?? 0}</p>
                </div>
                <div className="rounded-xl border border-[#f0ebe0] bg-[#fcf9f2] p-3">
                  <p className="text-[10px] font-black uppercase text-[#5b665f]">Paper Code</p>
                  <p className="mt-0.5 text-xl font-black text-[#1a3a2a]">{report.paperCode || "-"}</p>
                </div>
              </>
            )}
          </div>

          {report.keyDistribution && (
            <div className="grid gap-3 sm:grid-cols-2 text-xs">
              <div className="rounded-xl border border-[#e2ddd1] p-3">
                <p className="font-black text-[#13251d] mb-1">Answer Key Balance</p>
                <p className="text-[#476258] tabular-nums">
                  A: {report.keyDistribution.A} · B: {report.keyDistribution.B} · C: {report.keyDistribution.C} · D: {report.keyDistribution.D}
                </p>
              </div>
              {report.difficultyDistribution && (
                <div className="rounded-xl border border-[#e2ddd1] p-3">
                  <p className="font-black text-[#13251d] mb-1">Difficulty Split</p>
                  <p className="text-[#476258] tabular-nums">
                    EASY: {report.difficultyDistribution.EASY} · MEDIUM: {report.difficultyDistribution.MEDIUM} · HARD: {report.difficultyDistribution.HARD}
                  </p>
                </div>
              )}
            </div>
          )}

          {report.errors.length > 0 && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-900 space-y-1">
              <p className="font-black">Blocking Errors</p>
              {report.errors.map((e, i) => (
                <p key={i}>• {e}</p>
              ))}
            </div>
          )}

          {report.warnings.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-1">
              <p className="flex items-center gap-1.5 font-black">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" /> Warnings
              </p>
              {report.warnings.map((w, i) => (
                <p key={i}>• {w}</p>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
