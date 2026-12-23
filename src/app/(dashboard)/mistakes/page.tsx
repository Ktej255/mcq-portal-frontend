"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Play,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import { ProtectedRoute } from "@/components/shared/ProtectedRoute";
import { BilingualText } from "@/components/shared/BilingualText";
import {
  dashboardService,
  type MistakeBankItem,
  type MistakeBankResponse,
} from "@/services/api/dashboardService";
import { Button } from "@/components/ui/button";

export default function MyMistakesPage() {
  return (
    <ProtectedRoute>
      <MyMistakesContent />
    </ProtectedRoute>
  );
}

type BankTab = "WRONG" | "LUCKY" | "RESOLVED";

const CONF_LABELS: Record<string, string> = {
  HUNDRED_PERCENT: "Sure Shot",
  FAIRLY_SURE: "Sure Shot",
  FIFTY_FIFTY: "50/50",
  EDUCATED_GUESS: "Only 1 Option Known",
  BLIND_GUESS: "Blind Guess",
};

function confLabel(raw: string | null): string {
  if (!raw) return "Not tagged";
  return CONF_LABELS[raw.toUpperCase()] ?? raw;
}

function getOptList(
  optsEn: MistakeBankItem["optionsEn"],
  optsHi: MistakeBankItem["optionsHi"],
): { key: string; en: string; hi: string | null }[] {
  const letters = ["A", "B", "C", "D"];
  if (optsEn && typeof optsEn === "object" && !Array.isArray(optsEn)) {
    return Object.entries(optsEn).map(([k, v]) => {
      const up = k.toUpperCase();
      const hiVal =
        optsHi && typeof optsHi === "object" && !Array.isArray(optsHi)
          ? ((optsHi as Record<string, string>)[k] ?? (optsHi as Record<string, string>)[up] ?? null)
          : null;
      return { key: up, en: String(v ?? ""), hi: hiVal ? String(hiVal) : null };
    });
  }
  if (Array.isArray(optsEn)) {
    return optsEn.map((v, i) => ({
      key: letters[i] ?? String(i + 1),
      en: String(v ?? ""),
      hi: Array.isArray(optsHi) && optsHi[i] !== undefined ? String(optsHi[i]) : null,
    }));
  }
  return [];
}

function MyMistakesContent() {
  const [data, setData] = useState<MistakeBankResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<BankTab>("WRONG");
  const [subjectFilter, setSubjectFilter] = useState<string>("ALL");
  const [testFilter, setTestFilter] = useState<string>("ALL");
  const [confFilter, setConfFilter] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [lang, setLang] = useState<"EN" | "HI" | "BOTH">("EN");

  // Interactive Practice Mistakes Drill state (does NOT touch official attempt history!)
  const [drillItems, setDrillItems] = useState<MistakeBankItem[] | null>(null);
  const [drillIdx, setDrillIdx] = useState(0);
  const [drillPicked, setDrillPicked] = useState<Record<number, string>>({});
  const [drillFinished, setDrillFinished] = useState(false);

  const loadBank = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await dashboardService.getMistakeBank();
      setData(res);
      setLang(res.preferredMedium === "HI" ? "HI" : "EN");
    } catch {
      setError("Could not load your mistake bank. Please retry.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBank();
  }, [loadBank]);

  const activeList = useMemo(() => {
    if (!data) return [];
    const source =
      tab === "WRONG"
        ? data.wrongItems
        : tab === "LUCKY"
          ? data.luckyGuessItems
          : data.resolvedItems;
    const q = search.trim().toLowerCase();
    return source.filter((item) => {
      if (subjectFilter !== "ALL" && item.subject !== subjectFilter) return false;
      if (testFilter !== "ALL" && String(item.testId) !== testFilter) return false;
      if (confFilter !== "ALL") {
        const c = (item.confidenceLevel ?? "UNTAGGED").toUpperCase();
        if (confFilter === "SURE_SHOT") {
          if (c !== "HUNDRED_PERCENT" && c !== "FAIRLY_SURE") return false;
        } else if (c !== confFilter) {
          return false;
        }
      }
      if (q) {
        const hay = `${item.textEn} ${item.textHi ?? ""} ${item.topic} ${item.testTitle} ${item.explanationEn ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, tab, subjectFilter, testFilter, confFilter, search]);

  const startDrill = (items: MistakeBankItem[]) => {
    if (items.length === 0) return;
    setDrillItems(items.slice());
    setDrillIdx(0);
    setDrillPicked({});
    setDrillFinished(false);
  };

  const drillStats = useMemo(() => {
    if (!drillItems) return { right: 0, wrong: 0, total: 0 };
    let right = 0;
    let wrong = 0;
    for (const it of drillItems) {
      const p = drillPicked[it.questionId];
      if (!p) continue;
      if (p === it.correctOption) right += 1;
      else wrong += 1;
    }
    return { right, wrong, total: drillItems.length };
  }, [drillItems, drillPicked]);

  return (
    <main className="mx-auto max-w-6xl space-y-6 bg-[#fcf9f2] p-4 sm:p-6 font-sans text-[#13251d]">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[#e2ddd1] pb-5">
        <div className="space-y-1">
          <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[#1d9e75]">
            Unified Revision Bank · All Tests
          </p>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-[#13251d]">
            My Mistakes &amp; Lucky Guesses
          </h1>
          <p className="text-sm text-[#5d675f] max-w-2xl">
            Every wrong answer across all submitted papers appears here automatically. Use <strong className="text-[#13251d]">Practice Drill</strong> to re-solve them without affecting your official test history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <div className="inline-flex rounded-lg border border-[#d8d1c2] bg-white p-0.5 text-xs font-bold">
            {(["EN", "HI", "BOTH"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setLang(m)}
                className={`rounded-md px-3 py-1.5 ${
                  lang === m ? "bg-[#1a3a2a] text-white" : "text-[#4f5952]"
                }`}
              >
                {m === "EN" ? "English" : m === "HI" ? "हिन्दी" : "Both"}
              </button>
            ))}
          </div>
          {!loading && activeList.length > 0 && (
            <Button
              type="button"
              onClick={() => startDrill(activeList)}
              className="min-h-10 bg-[#1a3a2a] hover:bg-[#10291d] text-white font-bold"
            >
              <Play className="mr-1.5 h-4 w-4" />
              Practice Drill ({activeList.length})
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={() => window.print()}
            className="min-h-10 border-[#d8d1c2] bg-white text-[#13251d] font-bold"
          >
            <Printer className="mr-1.5 h-4 w-4" />
            Print / PDF
          </Button>
        </div>
      </header>

      {loading && (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#e2ddd1] bg-white p-12 text-sm font-semibold text-[#5d675f]">
          <Loader2 className="h-4 w-4 animate-spin text-[#1a3a2a]" />
          Loading all your mistakes across submitted tests…
        </div>
      )}

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 p-5 text-sm font-bold text-rose-900">
          <span>{error}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadBank()}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Retry
          </Button>
        </div>
      )}

      {!loading && !error && data && (
        <>
          <section className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-rose-200 bg-white p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-rose-700">Wrong (To Fix)</p>
              <p className="mt-1 text-2xl font-black text-rose-800 tabular-nums">{data.summary.unresolvedWrongCount}</p>
            </div>
            <div className="rounded-xl border border-amber-200 bg-white p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-amber-800">Sure-Shot Traps</p>
              <p className="mt-1 text-2xl font-black text-amber-900 tabular-nums">{data.summary.sureShotMistakes}</p>
            </div>
            <div className="rounded-xl border border-sky-200 bg-white p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-sky-800">Lucky Guesses</p>
              <p className="mt-1 text-2xl font-black text-sky-900 tabular-nums">{data.summary.luckyGuessesCount}</p>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-white p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-emerald-800">Fixed on Reattempt</p>
              <p className="mt-1 text-2xl font-black text-emerald-900 tabular-nums">{data.summary.resolvedCount}</p>
            </div>
          </section>

          <div className="flex flex-wrap gap-2 print:hidden">
            <button
              type="button"
              onClick={() => setTab("WRONG")}
              className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-bold ${
                tab === "WRONG"
                  ? "border-rose-700 bg-rose-700 text-white"
                  : "border-[#e2ddd1] bg-white text-[#13251d] hover:bg-[#f8f6f1]"
              }`}
            >
              <AlertTriangle className="h-4 w-4" />
              Wrong Answers ({data.summary.unresolvedWrongCount})
            </button>
            <button
              type="button"
              onClick={() => setTab("LUCKY")}
              className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-bold ${
                tab === "LUCKY"
                  ? "border-[#1a3a2a] bg-[#1a3a2a] text-white"
                  : "border-[#e2ddd1] bg-white text-[#13251d] hover:bg-[#f8f6f1]"
              }`}
            >
              <Sparkles className="h-4 w-4" />
              Lucky Guesses ({data.summary.luckyGuessesCount})
            </button>
            <button
              type="button"
              onClick={() => setTab("RESOLVED")}
              className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-bold ${
                tab === "RESOLVED"
                  ? "border-emerald-700 bg-emerald-700 text-white"
                  : "border-[#e2ddd1] bg-white text-[#13251d] hover:bg-[#f8f6f1]"
              }`}
            >
              <CheckCircle2 className="h-4 w-4" />
              Fixed on Reattempt ({data.summary.resolvedCount})
            </button>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4 rounded-xl border border-[#e2ddd1] bg-white p-3.5 print:hidden">
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#788079]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search keyword or topic…"
                className="w-full rounded-lg border border-[#d8d1c2] bg-[#fdfcf9] py-2 pl-9 pr-3 text-xs text-[#13251d]"
              />
            </div>
            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              className="rounded-lg border border-[#d8d1c2] bg-[#fdfcf9] px-3 py-2 text-xs font-semibold text-[#13251d]"
            >
              <option value="ALL">All Subjects</option>
              {data.summary.subjects.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <select
              value={testFilter}
              onChange={(e) => setTestFilter(e.target.value)}
              className="rounded-lg border border-[#d8d1c2] bg-[#fdfcf9] px-3 py-2 text-xs font-semibold text-[#13251d]"
            >
              <option value="ALL">All Tests</option>
              {data.summary.tests.map((t) => (
                <option key={t.id} value={String(t.id)}>{t.title}</option>
              ))}
            </select>
            <select
              value={confFilter}
              onChange={(e) => setConfFilter(e.target.value)}
              className="rounded-lg border border-[#d8d1c2] bg-[#fdfcf9] px-3 py-2 text-xs font-semibold text-[#13251d]"
            >
              <option value="ALL">All Confidence Levels</option>
              <option value="SURE_SHOT">Sure Shot only</option>
              <option value="FIFTY_FIFTY">50/50</option>
              <option value="EDUCATED_GUESS">Only 1 Option Known</option>
              <option value="BLIND_GUESS">Blind Guess</option>
              <option value="UNTAGGED">Not tagged</option>
            </select>
          </div>

          {activeList.length === 0 ? (
            <div className="rounded-2xl border border-[#e2ddd1] bg-white p-10 text-center space-y-2">
              <p className="text-base font-bold text-[#13251d]">No items match this tab/filter yet.</p>
              <p className="text-sm text-[#5d675f]">
                {tab === "WRONG"
                  ? "Great job — or submit a test to populate your mistake bank."
                  : tab === "LUCKY"
                    ? "Correct answers marked 50/50 or Blind Guess appear here so you can lock them in."
                    : "When you reattempt a test and fix a previous mistake, it moves here."}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {activeList.map((item) => {
                const opts = getOptList(item.optionsEn, item.optionsHi);
                const isSureShotWrong =
                  tab === "WRONG" &&
                  (item.confidenceLevel === "HUNDRED_PERCENT" || item.confidenceLevel === "FAIRLY_SURE");

                return (
                  <article
                    key={`${tab}-${item.questionId}`}
                    className={`rounded-2xl border bg-white p-5 space-y-4 break-inside-avoid ${
                      isSureShotWrong
                        ? "border-amber-400"
                        : tab === "WRONG"
                          ? "border-rose-200"
                          : tab === "LUCKY"
                            ? "border-sky-200"
                            : "border-emerald-200"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ece7dc] pb-3 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-[#1a3a2a] px-2 py-0.5 font-bold text-white">
                          Q{item.questionNumber ?? item.questionId}
                        </span>
                        <span className="font-bold text-[#13251d]">{item.subject} · {item.topic}</span>
                        <span className="rounded border border-[#e2ddd1] bg-[#f8f6f1] px-2 py-0.5 font-semibold text-[#5d675f]">
                          {item.testTitle}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {isSureShotWrong && (
                          <span className="rounded bg-amber-100 px-2 py-0.5 font-black text-amber-900">
                            Sure-Shot Trap
                          </span>
                        )}
                        <span className="rounded border border-[#d8d1c2] bg-white px-2 py-0.5 font-semibold text-[#4a564f]">
                          {confLabel(item.confidenceLevel)}
                        </span>
                        {item.timesMissed > 1 && (
                          <span className="rounded bg-rose-700 px-2 py-0.5 font-bold text-white">
                            Missed ×{item.timesMissed}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="text-[15px] font-medium leading-[1.65] text-[#13251d]">
                      {lang === "EN" && <BilingualText textEn={item.textEn} singleLanguage="EN" />}
                      {lang === "HI" && <BilingualText textHi={item.textHi || item.textEn} singleLanguage="HI" />}
                      {lang === "BOTH" && <BilingualText textEn={item.textEn} textHi={item.textHi} />}
                    </div>

                    <div className="grid gap-2 sm:grid-cols-2">
                      {opts.map((opt) => {
                        const isCor = opt.key === item.correctOption;
                        const isSel = opt.key === item.selectedOption;
                        const cls = isCor
                          ? "border-emerald-500 bg-emerald-50 text-emerald-950"
                          : isSel && !isCor
                            ? "border-rose-400 bg-rose-50 text-rose-950"
                            : "border-[#e2ddd1] bg-white text-[#13251d]";
                        return (
                          <div key={opt.key} className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[13.5px] ${cls}`}>
                            <span className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[11px] font-bold ${isCor ? "bg-emerald-600 text-white" : isSel ? "bg-rose-600 text-white" : "bg-[#f1ede4] text-[#4a564f]"}`}>
                              {opt.key}
                            </span>
                            <div className="min-w-0 flex-1">
                              {lang === "EN" && <BilingualText textEn={opt.en} singleLanguage="EN" />}
                              {lang === "HI" && <BilingualText textHi={opt.hi || opt.en} singleLanguage="HI" />}
                              {lang === "BOTH" && <BilingualText textEn={opt.en} textHi={opt.hi} />}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {tab === "WRONG" && (item.selectedOptionDiagnosisEn || item.selectedOptionDiagnosisHi) && (
                      <div className="rounded-lg border border-rose-200 bg-rose-50 p-3.5 text-xs space-y-1">
                        <p className="font-bold text-rose-900">
                          Why Option {item.selectedOption} was wrong (Correct: {item.correctOption})
                        </p>
                        {lang === "EN" && <BilingualText textEn={item.selectedOptionDiagnosisEn} singleLanguage="EN" />}
                        {lang === "HI" && <BilingualText textHi={item.selectedOptionDiagnosisHi || item.selectedOptionDiagnosisEn} singleLanguage="HI" />}
                        {lang === "BOTH" && <BilingualText textEn={item.selectedOptionDiagnosisEn} textHi={item.selectedOptionDiagnosisHi} />}
                      </div>
                    )}

                    {(item.explanationEn || item.explanationHi) && (
                      <div className="rounded-lg border border-[#b9d9cd] bg-[#eef5f1] p-3.5 text-xs leading-relaxed text-[#13251d]">
                        <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-[#1a3a2a]">Explanation</p>
                        {lang === "EN" && <BilingualText textEn={item.explanationEn} singleLanguage="EN" />}
                        {lang === "HI" && <BilingualText textHi={item.explanationHi || item.explanationEn} singleLanguage="HI" />}
                        {lang === "BOTH" && <BilingualText textEn={item.explanationEn} textHi={item.explanationHi} />}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs print:hidden">
                      <Link
                        href={`/reports?attemptId=${encodeURIComponent(item.latestAttemptId)}`}
                        className="font-bold text-[#1a3a2a] hover:underline"
                      >
                        Open full paper report →
                      </Link>
                      <Link
                        href="/simulation/lobby"
                        className="font-bold text-[#1d9e75] hover:underline"
                      >
                        Reattempt this paper →
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Interactive Practice Mistakes Drill Modal (zero impact on official test history) */}
      {drillItems && drillItems.length > 0 && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[200] flex flex-col bg-[#fcf9f2]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e2ddd1] bg-white px-4 sm:px-6 py-3">
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-[#1d9e75]">
                Practice Mode (Does not affect official scores)
              </p>
              <h2 className="text-base sm:text-lg font-black text-[#13251d]">
                {drillFinished
                  ? `Drill Complete: ${drillStats.right} / ${drillStats.total} Correct`
                  : `Question ${drillIdx + 1} of ${drillItems.length} · ${drillStats.right}✓ ${drillStats.wrong}✗`}
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-lg border border-[#d8d1c2] bg-white p-0.5 text-[11px] font-bold">
                {(["EN", "HI", "BOTH"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setLang(m)}
                    className={`rounded px-2.5 py-1 ${
                      lang === m ? "bg-[#1a3a2a] text-white" : "text-[#4f5952]"
                    }`}
                  >
                    {m === "EN" ? "EN" : m === "HI" ? "हि" : "Both"}
                  </button>
                ))}
              </div>
              <Button variant="outline" size="sm" onClick={() => setDrillItems(null)}>
                <X className="mr-1 h-4 w-4" /> Close
              </Button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 sm:p-8">
            <div className="mx-auto max-w-3xl">
              {drillFinished ? (
                <div className="rounded-2xl border border-[#e2ddd1] bg-white p-8 text-center space-y-5">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#eef5f1] text-[#1a3a2a]">
                    <CheckCircle2 className="h-7 w-7 text-[#1d9e75]" />
                  </div>
                  <h3 className="text-2xl font-black text-[#13251d]">
                    {drillStats.right} / {drillStats.total} Correct
                  </h3>
                  <p className="text-sm text-[#5d675f]">
                    Accuracy: <strong>{Math.round((drillStats.right / Math.max(1, drillStats.total)) * 100)}%</strong> · Missed in this drill: <strong className="text-rose-700">{drillStats.wrong}</strong>
                  </p>
                  <div className="flex flex-wrap justify-center gap-3">
                    {drillStats.wrong > 0 && (
                      <Button
                        onClick={() => {
                          const missed = drillItems.filter((it) => drillPicked[it.questionId] !== it.correctOption);
                          startDrill(missed);
                        }}
                        className="bg-rose-700 hover:bg-rose-800 text-white font-bold"
                      >
                        <RotateCcw className="mr-1.5 h-4 w-4" />
                        Retry Missed ({drillStats.wrong})
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      onClick={() => startDrill(drillItems)}
                      className="font-bold border-[#1a3a2a] text-[#1a3a2a]"
                    >
                      Restart Full Drill
                    </Button>
                    <Button variant="ghost" onClick={() => setDrillItems(null)}>
                      Back to Mistake Bank
                    </Button>
                  </div>
                </div>
              ) : (() => {
                const cur = drillItems[drillIdx];
                const opts = getOptList(cur.optionsEn, cur.optionsHi);
                const picked = drillPicked[cur.questionId];
                const isAnswered = Boolean(picked);
                const isRight = picked === cur.correctOption;

                return (
                  <div className="rounded-2xl border border-[#e2ddd1] bg-white p-5 sm:p-6 space-y-5 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-[#1d9e75]">{cur.subject} · {cur.topic}</span>
                      <span className="rounded border border-[#e2ddd1] bg-[#f8f6f1] px-2 py-0.5 font-semibold text-[#5d675f]">
                        {cur.testTitle}
                      </span>
                    </div>

                    <div className="text-[15px] sm:text-[16px] font-medium leading-[1.68] text-[#13251d]">
                      {lang === "EN" && <BilingualText textEn={cur.textEn} singleLanguage="EN" />}
                      {lang === "HI" && <BilingualText textHi={cur.textHi || cur.textEn} singleLanguage="HI" />}
                      {lang === "BOTH" && <BilingualText textEn={cur.textEn} textHi={cur.textHi} />}
                    </div>

                    <div className="space-y-2.5">
                      {opts.map((opt) => {
                        const isCor = opt.key === cur.correctOption;
                        const isSel = opt.key === picked;
                        let cls = "border-[#d8d1c2] bg-white hover:border-[#1a3a2a] hover:bg-[#faf8f3]";
                        if (isAnswered) {
                          if (isCor) cls = "border-emerald-500 bg-emerald-50 text-emerald-950";
                          else if (isSel) cls = "border-rose-400 bg-rose-50 text-rose-950";
                          else cls = "border-[#ece7dc] bg-[#faf8f3] opacity-75";
                        }
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            disabled={isAnswered}
                            onClick={() => setDrillPicked((prev) => ({ ...prev, [cur.questionId]: opt.key }))}
                            className={`w-full text-left flex items-start gap-3 rounded-xl border p-3.5 text-[14px] transition ${cls}`}
                          >
                            <span
                              className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-bold ${
                                isAnswered && isCor
                                  ? "bg-emerald-600 text-white"
                                  : isAnswered && isSel
                                    ? "bg-rose-600 text-white"
                                    : "bg-[#f1ede4] text-[#4a564f]"
                              }`}
                            >
                              {opt.key}
                            </span>
                            <div className="min-w-0 flex-1">
                              {lang === "EN" && <BilingualText textEn={opt.en} singleLanguage="EN" />}
                              {lang === "HI" && <BilingualText textHi={opt.hi || opt.en} singleLanguage="HI" />}
                              {lang === "BOTH" && <BilingualText textEn={opt.en} textHi={opt.hi} />}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {isAnswered && (
                      <div className={`rounded-xl border p-4 space-y-2 text-xs ${isRight ? "border-emerald-300 bg-emerald-50" : "border-rose-300 bg-rose-50"}`}>
                        <p className={`text-sm font-black flex items-center gap-1.5 ${isRight ? "text-emerald-900" : "text-rose-900"}`}>
                          {isRight ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <XCircle className="h-4 w-4 text-rose-600" />}
                          {isRight ? "Correct! You fixed this mistake." : `Wrong — Correct answer is (${cur.correctOption}).`}
                        </p>
                        {(cur.explanationEn || cur.explanationHi) && (
                          <div className="text-[#13251d] leading-relaxed">
                            {lang === "EN" && <BilingualText textEn={cur.explanationEn} singleLanguage="EN" />}
                            {lang === "HI" && <BilingualText textHi={cur.explanationHi || cur.explanationEn} singleLanguage="HI" />}
                            {lang === "BOTH" && <BilingualText textEn={cur.explanationEn} textHi={cur.explanationHi} />}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-2">
                      <Button
                        variant="outline"
                        disabled={drillIdx === 0}
                        onClick={() => setDrillIdx((i) => Math.max(0, i - 1))}
                      >
                        <ChevronLeft className="mr-1 h-4 w-4" /> Prev
                      </Button>
                      {drillIdx === drillItems.length - 1 ? (
                        <Button
                          onClick={() => setDrillFinished(true)}
                          className="bg-[#1a3a2a] hover:bg-[#10291d] text-white font-bold"
                        >
                          Finish Drill <ArrowRight className="ml-1.5 h-4 w-4" />
                        </Button>
                      ) : (
                        <Button
                          onClick={() => setDrillIdx((i) => Math.min(drillItems.length - 1, i + 1))}
                          className="bg-[#1a3a2a] hover:bg-[#10291d] text-white font-bold"
                        >
                          Next <ChevronRight className="ml-1 h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
