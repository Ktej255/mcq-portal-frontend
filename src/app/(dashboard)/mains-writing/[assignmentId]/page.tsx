'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Flag,
  FolderUp,
  Image as ImageIcon,
  Layers,
  Loader2,
  RefreshCcw,
  Send,
  Trash2,
} from 'lucide-react';
import {
  mainsService,
  type MainsAssignmentDetail,
  type MainsEvaluation,
  type MainsPage,
  type MainsQuestion,
} from '@/services/api/mainsService';

function diagramLabel(status?: string | null) {
  switch (status) {
    case 'PRESENT_STRONG':
      return { text: 'Diagram: Strong', cls: 'bg-[#eef6f1] text-[#1a3a2a] border-[#cde5d7]' };
    case 'PRESENT_BASIC':
      return { text: 'Diagram: Basic', cls: 'bg-blue-50 text-blue-800 border-blue-200' };
    case 'PRESENT_ERROR':
      return { text: 'Diagram: Check Mistake', cls: 'bg-amber-50 text-amber-900 border-amber-200' };
    case 'MISSING_RECOMMENDED':
      return { text: 'Diagram Missing', cls: 'bg-orange-50 text-orange-900 border-orange-200' };
    default:
      return { text: 'No Diagram Required', cls: 'bg-[#f7f4ee] text-[#5b6961] border-[#dcd5c7]' };
  }
}

function pinBadgeColor(code: string) {
  if (code === 'OK') return 'bg-[#1d9e75] text-white';
  if (code === 'AD') return 'bg-red-600 text-white';
  if (code === 'F') return 'bg-amber-600 text-white';
  if (code === 'D') return 'bg-blue-600 text-white';
  return 'bg-[#1a3a2a] text-white';
}

function PrivatePageImage({ pageId, alt }: { pageId: number; alt: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [err, setErr] = useState(false);

  useEffect(() => {
    let mounted = true;
    let objUrl: string | null = null;
    mainsService
      .fetchPageBlobUrl(pageId)
      .then((u) => {
        if (!mounted) {
          URL.revokeObjectURL(u);
          return;
        }
        objUrl = u;
        setSrc(u);
      })
      .catch(() => {
        if (mounted) setErr(true);
      });
    return () => {
      mounted = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [pageId]);

  if (err) {
    return (
      <div className="flex h-24 items-center justify-center rounded-lg border border-[#e2ddd1] bg-[#f7f4ee] text-[11px] text-[#6a7770]">
        Preview unavailable
      </div>
    );
  }
  if (!src) {
    return (
      <div className="flex h-24 items-center justify-center rounded-lg border border-[#e2ddd1] bg-[#f7f4ee]">
        <Loader2 className="h-4 w-4 animate-spin text-[#1a3a2a]" />
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      className="h-full w-full rounded-lg border border-[#e2ddd1] object-cover"
    />
  );
}

function EvaluationPanel({
  evaluation,
  pages,
  ocrText,
  ocrConfidence,
  onResubmitOcr,
  onFeedback,
}: {
  evaluation: MainsEvaluation;
  pages: MainsPage[];
  ocrText: string | null;
  ocrConfidence: string | null;
  onResubmitOcr: (edited: string) => Promise<void>;
  onFeedback: (category: string, note: string, correctedValue?: string) => Promise<void>;
}) {
  const [tab, setTab] = useState<'report' | 'annotated'>('report');
  const [showOcr, setShowOcr] = useState(false);
  const [editedOcr, setEditedOcr] = useState(ocrText ?? '');
  const [showFeedback, setShowFeedback] = useState(false);
  const [fbCat, setFbCat] = useState('RUBRIC_OR_FACT_ERROR');
  const [fbNote, setFbNote] = useState('');
  const [fbSending, setFbSending] = useState(false);
  const [fbDone, setFbDone] = useState(false);

  const report = evaluation.report;
  const diag = diagramLabel(evaluation.diagramStatus);
  const annotations = report.annotations ?? [];

  const handleSendFeedback = async () => {
    if (!fbNote.trim()) return;
    setFbSending(true);
    try {
      await onFeedback(fbCat, fbNote.trim());
      setFbDone(true);
      setFbNote('');
      setShowFeedback(false);
    } finally {
      setFbSending(false);
    }
  };

  return (
    <div className="mt-4 space-y-4 rounded-xl border border-[#d6e7de] bg-[#fcf9f2] p-4">
      {/* Compact Score Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e2ddd1] pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-lg bg-[#1a3a2a] px-3 py-1 text-sm font-bold text-white">
            {evaluation.marksAwarded ?? '—'} / {evaluation.maxMarks}
          </span>
          {evaluation.demandMetPct !== null && (
            <span className="rounded-lg border border-[#cde5d7] bg-[#eef6f1] px-2.5 py-1 text-xs font-semibold text-[#1a3a2a]">
              Demand Met: {evaluation.demandMetPct}%
            </span>
          )}
          {evaluation.estWordCount !== null && (
            <span className="rounded-lg border border-[#dcd5c7] bg-white px-2.5 py-1 text-xs font-medium text-[#4c5b53]">
              ~{evaluation.estWordCount} words
            </span>
          )}
          <span className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${diag.cls}`}>
            {diag.text}
          </span>
          {ocrConfidence && (
            <span
              className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                ocrConfidence === 'LOW'
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-[#dcd5c7] bg-white text-[#4c5b53]'
              }`}
            >
              OCR: {ocrConfidence}
            </span>
          )}
          {evaluation.overridden && (
            <span className="rounded-lg bg-[#1d9e75] px-2.5 py-1 text-xs font-semibold text-white">
              Mentor Reviewed
            </span>
          )}
        </div>

        {/* Toggle: Digital Report vs Annotated Copy */}
        <div className="inline-flex rounded-lg border border-[#dcd5c7] bg-white p-0.5 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setTab('report')}
            className={`rounded-md px-3 py-1.5 ${
              tab === 'report' ? 'bg-[#1a3a2a] text-white' : 'text-[#4c5b53]'
            }`}
          >
            Digital Report
          </button>
          <button
            type="button"
            onClick={() => setTab('annotated')}
            className={`rounded-md px-3 py-1.5 ${
              tab === 'annotated' ? 'bg-[#1a3a2a] text-white' : 'text-[#4c5b53]'
            }`}
          >
            Annotated Copy ({annotations.length})
          </button>
        </div>
      </div>

      {evaluation.overrideNote && (
        <div className="rounded-lg border border-[#cde5d7] bg-[#eef6f1] px-3 py-2 text-xs text-[#1a3a2a]">
          <strong>Mentor Note:</strong> {evaluation.overrideNote}
        </div>
      )}

      {tab === 'report' ? (
        <div className="space-y-4 text-sm">
          {/* Pillars */}
          {report.pillar_scores && (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {(['demand', 'structure', 'content', 'conclusion'] as const).map((k) => {
                const p = report.pillar_scores?.[k];
                if (!p) return null;
                const pct = p.max > 0 ? Math.min(100, Math.round((p.score / p.max) * 100)) : 0;
                return (
                  <div key={k} className="rounded-lg border border-[#e2ddd1] bg-white p-3">
                    <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-[#5b6961]">
                      <span>{k}</span>
                      <span className="text-[#1a3a2a]">
                        {p.score}/{p.max}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full rounded-full bg-[#eee8dc]">
                      <div
                        className="h-1.5 rounded-full bg-[#1d9e75]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <p className="mt-1.5 text-xs text-[#4c5b53]">{p.note}</p>
                  </div>
                );
              })}
            </div>
          )}

          {/* Block 1: Demand vs Delivered */}
          {report.demand_vs_delivered && report.demand_vs_delivered.length > 0 && (
            <div className="rounded-lg border border-[#e2ddd1] bg-white p-3.5">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#1a3a2a]">
                1. Demand vs. Delivered
              </h4>
              <div className="mt-2 space-y-2">
                {report.demand_vs_delivered.map((row, idx) => (
                  <div
                    key={idx}
                    className="flex flex-col gap-1 border-b border-[#f0ebe0] pb-2 text-xs last:border-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div>
                      <span className="font-semibold text-[#13251d]">{row.part}: </span>
                      <span className="text-[#4c5b53]">{row.note}</span>
                    </div>
                    <span
                      className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-bold ${
                        row.addressed === 'YES'
                          ? 'bg-[#eef6f1] text-[#1a3a2a]'
                          : row.addressed === 'PARTIAL'
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-red-100 text-red-800'
                      }`}
                    >
                      {row.addressed}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Block 2 & 3: Basic & Advanced */}
          <div className="grid gap-3 md:grid-cols-2">
            {report.basic_check && (
              <div className="rounded-lg border border-[#e2ddd1] bg-white p-3.5 text-xs">
                <h4 className="font-bold uppercase tracking-wider text-[#1a3a2a]">
                  2. Basic Check (Structure &amp; Language)
                </h4>
                <p className="mt-2 text-[#2d3b33]">
                  <strong>Flow:</strong> {report.basic_check.intro_body_conclusion}
                </p>
                <p className="mt-1.5 text-[#2d3b33]">
                  <strong>Word Limit:</strong> {report.basic_check.word_limit_note}
                </p>
                <p className="mt-1.5 text-[#2d3b33]">
                  <strong>Readability:</strong> {report.basic_check.readability_note}
                </p>
                {report.basic_check.grammar_spelling_errors &&
                  report.basic_check.grammar_spelling_errors.length > 0 && (
                    <div className="mt-2">
                      <strong>Language Fixes:</strong>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[#4c5b53]">
                        {report.basic_check.grammar_spelling_errors.map((e, i) => (
                          <li key={i}>{e}</li>
                        ))}
                      </ul>
                    </div>
                  )}
              </div>
            )}

            {report.advanced_check && (
              <div className="rounded-lg border border-[#e2ddd1] bg-white p-3.5 text-xs">
                <h4 className="font-bold uppercase tracking-wider text-[#1a3a2a]">
                  3. Advanced Check (Substance &amp; Gaps)
                </h4>
                {report.advanced_check.conceptual_gaps &&
                  report.advanced_check.conceptual_gaps.length > 0 && (
                    <div className="mt-2">
                      <strong>Conceptual Gaps:</strong>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[#4c5b53]">
                        {report.advanced_check.conceptual_gaps.map((g, i) => (
                          <li key={i}>{g}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                {report.advanced_check.factual_gaps &&
                  report.advanced_check.factual_gaps.length > 0 && (
                    <div className="mt-2">
                      <strong>Factual / Data Gaps:</strong>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[#4c5b53]">
                        {report.advanced_check.factual_gaps.map((g, i) => (
                          <li key={i}>{g}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                {report.advanced_check.model_answer_gap && (
                  <p className="mt-2 text-[#2d3b33]">
                    <strong>Model Answer Gap:</strong> {report.advanced_check.model_answer_gap}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Block 4: Diagram Verdict */}
          {report.diagram_verdict && (
            <div className="rounded-lg border border-[#e2ddd1] bg-white p-3.5 text-xs">
              <h4 className="font-bold uppercase tracking-wider text-[#1a3a2a]">
                4. Diagram / Flowchart Verdict
              </h4>
              <p className="mt-1.5 text-[#2d3b33]">{report.diagram_verdict.observation}</p>
              {report.diagram_verdict.suggested_visual && (
                <p className="mt-1.5 text-[#1a3a2a]">
                  <strong>Recommended Visual:</strong> {report.diagram_verdict.suggested_visual}
                </p>
              )}
            </div>
          )}

          {/* Block 5: Top Fixes + Rewrites */}
          <div className="rounded-lg border border-[#e2ddd1] bg-white p-3.5 text-xs">
            <h4 className="font-bold uppercase tracking-wider text-[#1a3a2a]">
              5. Top 3 Fixes &amp; Upgraded Framing
            </h4>
            {report.top_fixes && report.top_fixes.length > 0 && (
              <ol className="mt-2 list-decimal space-y-1 pl-4 text-[#2d3b33]">
                {report.top_fixes.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ol>
            )}
            {report.upgraded_intro && (
              <div className="mt-3 rounded border border-[#e2ddd1] bg-[#fcf9f2] p-2.5">
                <strong className="text-[#1a3a2a]">Upgraded Intro:</strong>
                <p className="mt-1 text-[#2d3b33]">{report.upgraded_intro}</p>
              </div>
            )}
            {report.upgraded_conclusion && (
              <div className="mt-2 rounded border border-[#e2ddd1] bg-[#fcf9f2] p-2.5">
                <strong className="text-[#1a3a2a]">Upgraded Conclusion:</strong>
                <p className="mt-1 text-[#2d3b33]">{report.upgraded_conclusion}</p>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Annotated Copy View: Real image + zone-anchored margin pins */
        <div className="space-y-4">
          <p className="text-xs text-[#5b6961]">
            Zone-anchored margin notes keep feedback readable on cursive handwriting without covering your sentences.
          </p>
          {pages.map((p) => {
            const pagePins = annotations.filter((an) => (an.page_order || 1) === p.pageOrder);
            return (
              <div
                key={p.id}
                className="grid gap-3 rounded-xl border border-[#e2ddd1] bg-white p-3 md:grid-cols-12"
              >
                <div className="md:col-span-7">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-[#5b6961]">
                    <span>Page {p.pageOrder}</span>
                    <span className="rounded bg-[#f7f4ee] px-1.5 py-0.5 uppercase">
                      {p.storageBackend === 'gdrive' ? 'Archive Drive' : 'Active Cloud'}
                    </span>
                  </div>
                  <div className="max-h-[520px] overflow-auto rounded-lg">
                    <PrivatePageImage pageId={p.id} alt={`Answer page ${p.pageOrder}`} />
                  </div>
                </div>
                <div className="space-y-2 md:col-span-5">
                  <h5 className="text-xs font-bold uppercase tracking-wider text-[#1a3a2a]">
                    Margin Notes ({pagePins.length})
                  </h5>
                  {pagePins.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-[#dcd5c7] p-3 text-xs text-[#6a7770]">
                      No specific margin flags on this page.
                    </p>
                  ) : (
                    pagePins.map((pin, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] p-2.5 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${pinBadgeColor(pin.code)}`}
                          >
                            {pin.code}
                          </span>
                          <span className="text-[10px] font-semibold uppercase text-[#6a7770]">
                            {pin.zone}
                          </span>
                        </div>
                        <p className="mt-1 font-medium text-[#13251d]">{pin.short_note}</p>
                        {pin.phrase_hint && (
                          <p className="mt-0.5 italic text-[#6a7770]">
                            Near: &ldquo;{pin.phrase_hint}&rdquo;
                          </p>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Block 6: OCR Check + Recursive Feedback */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e2ddd1] pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowOcr((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-[#dcd5c7] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1a3a2a]"
          >
            {showOcr ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            Check AI Transcript
          </button>
          <button
            type="button"
            onClick={() => {
              setFbDone(false);
              setShowFeedback((v) => !v);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-[#dcd5c7] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#4c5b53]"
          >
            <Flag className="h-3.5 w-3.5 text-amber-700" />
            Report Issue / Improve System
          </button>
          {fbDone && (
            <span className="text-xs font-semibold text-[#1d9e75]">
              Saved to learning memory — thank you!
            </span>
          )}
        </div>
        <span className="text-[10px] text-[#6a7770]">
          Prompt {evaluation.evalPromptVersion} · {evaluation.providerUsed ?? 'unknown'}
        </span>
      </div>

      {showOcr && (
        <div className="space-y-2 rounded-lg border border-[#e2ddd1] bg-white p-3">
          <p className="text-xs text-[#5b6961]">
            If Hindi or English handwriting was misread, fix the words below and re-evaluate (also teaches the portal).
          </p>
          <textarea
            value={editedOcr}
            onChange={(e) => setEditedOcr(e.target.value)}
            rows={5}
            className="w-full rounded-lg border border-[#dcd5c7] bg-[#fcf9f2] p-2.5 text-xs text-[#13251d]"
          />
          <button
            type="button"
            onClick={() => onResubmitOcr(editedOcr)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1a3a2a] px-3 py-1.5 text-xs font-semibold text-white"
          >
            <RefreshCcw className="h-3.5 w-3.5" />
            Save Transcript &amp; Re-Evaluate
          </button>
        </div>
      )}

      {showFeedback && (
        <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs">
          <p className="font-semibold text-amber-950">
            Flag a mistake (feeds our recursive error &amp; fix report)
          </p>
          <div className="flex flex-wrap gap-2">
            <select
              value={fbCat}
              onChange={(e) => setFbCat(e.target.value)}
              className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs text-[#13251d]"
            >
              <option value="OCR_MISREAD">Handwriting misread (EN/HI)</option>
              <option value="DIAGRAM_MISREAD">Diagram misread</option>
              <option value="WRONG_Q_SORT">Wrong question match</option>
              <option value="Q_NUMBER_TYPO">I wrote wrong Q number</option>
              <option value="RUBRIC_OR_FACT_ERROR">Rubric / fact disagreement</option>
              <option value="OTHER">Other issue</option>
            </select>
          </div>
          <textarea
            value={fbNote}
            onChange={(e) => setFbNote(e.target.value)}
            placeholder="Tell us briefly what went wrong and what it should be..."
            rows={2}
            className="w-full rounded-lg border border-amber-300 bg-white p-2 text-xs text-[#13251d]"
          />
          <button
            type="button"
            disabled={fbSending || !fbNote.trim()}
            onClick={handleSendFeedback}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1a3a2a] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
          >
            {fbSending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Submit Feedback
          </button>
        </div>
      )}
    </div>
  );
}

export default function MainsAssignmentWorkspacePage() {
  const params = useParams();
  const assignmentId = Number(params.assignmentId);

  const [detail, setDetail] = useState<MainsAssignmentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [medium, setMedium] = useState<'EN' | 'HI'>('EN');
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [uploadPct, setUploadPct] = useState<number>(0);
  const [uploadPhase, setUploadPhase] = useState<'compressing' | 'uploading' | 'processing'>('compressing');
  const [evaluatingQid, setEvaluatingQid] = useState<number | null>(null);
  const [evalElapsed, setEvalElapsed] = useState<number>(0);
  const [bulkUploading, setBulkUploading] = useState(false);
  const [bulkPct, setBulkPct] = useState<number>(0);
  const [bulkPhase, setBulkPhase] = useState<'compressing' | 'uploading' | 'processing'>('compressing');

  // Simple optional per-question timer
  const [timerQid, setTimerQid] = useState<number | null>(null);
  const [timerSeconds, setTimerSeconds] = useState<number>(0);

  const cameraInputRefs = useRef<Record<number, HTMLInputElement | null>>({});
  const galleryInputRefs = useRef<Record<number, HTMLInputElement | null>>({});
  const bulkInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    if (!Number.isFinite(assignmentId)) return;
    try {
      setError(null);
      const data = await mainsService.getAssignmentDetail(assignmentId);
      setDetail(data);
      if (data.preferredMedium === 'HI' || data.medium === 'HI') setMedium('HI');
    } catch {
      setError('Could not load this Mains paper.');
    } finally {
      setLoading(false);
    }
  }, [assignmentId]);

  useEffect(() => {
    if (!Number.isFinite(assignmentId)) return;
    let active = true;
    mainsService
      .getAssignmentDetail(assignmentId)
      .then((data) => {
        if (!active) return;
        setError(null);
        setDetail(data);
        if (data.preferredMedium === 'HI' || data.medium === 'HI') setMedium('HI');
      })
      .catch(() => {
        if (active) setError('Could not load this Mains paper.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [assignmentId]);

  useEffect(() => {
    if (timerQid === null) return;
    const id = window.setInterval(() => setTimerSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [timerQid]);

  useEffect(() => {
    if (evaluatingQid === null) return;
    const start = Date.now();
    const id = window.setInterval(() => {
      setEvalElapsed(Math.floor((Date.now() - start) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, [evaluatingQid]);

  const handleQuestionFiles = async (q: MainsQuestion, files: FileList | null) => {
    if (!files || files.length === 0 || !detail) return;
    setUploadingKey(`q-${q.id}`);
    setUploadPct(4);
    setUploadPhase('compressing');
    setActionMsg(null);
    try {
      const list = Array.from(files);
      for (let i = 0; i < list.length; i++) {
        await mainsService.uploadQuestionPage(detail.id, q.id, list[i], medium, (pct, phase) => {
          const overall = Math.round(((i + pct / 100) / list.length) * 100);
          setUploadPct(overall);
          setUploadPhase(phase);
        });
      }
      setUploadPct(100);
      await load();
      setActionMsg(`Uploaded ${files.length} file(s) to Q${q.qNumber}. Tap Camera again to add another page.`);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        'Upload failed. Please check connection and retry.';
      setActionMsg(msg);
    } finally {
      setUploadingKey(null);
      setUploadPct(0);
    }
  };

  const handleBulkUpload = async (files: FileList | null) => {
    if (!files || files.length === 0 || !detail) return;
    setBulkUploading(true);
    setBulkPct(4);
    setBulkPhase('compressing');
    setActionMsg('Compressing, uploading, and auto-sorting pages by answer content...');
    try {
      const res = await mainsService.uploadBulkPages(
        detail.id,
        Array.from(files),
        true,
        medium,
        (pct, phase) => {
          setBulkPct(pct);
          setBulkPhase(phase);
        }
      );
      setBulkPct(100);
      await load();
      if (res.sortError) {
        setActionMsg(`Uploaded ${res.uploadedCount} page(s). ${res.sortError}`);
      } else {
        setActionMsg(
          `Uploaded & sorted ${res.uploadedCount} page(s). Please verify question matching below before evaluating.`
        );
      }
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        'Bulk upload failed.';
      setActionMsg(msg);
    } finally {
      setBulkUploading(false);
      setBulkPct(0);
    }
  };

  const handleReassign = async (pageId: number, targetQuestionId: number) => {
    try {
      await mainsService.reassignPage(pageId, targetQuestionId, false, 'Student moved page from review dropdown');
      await load();
    } catch {
      setActionMsg('Could not move page.');
    }
  };

  const handleDeletePage = async (pageId: number) => {
    try {
      await mainsService.deletePage(pageId);
      await load();
    } catch {
      setActionMsg('Could not delete page.');
    }
  };

  const handleSubmit = async (q: MainsQuestion, ocrOverrideText?: string) => {
    if (!detail) return;
    setEvalElapsed(0);
    setEvaluatingQid(q.id);
    setActionMsg(null);
    try {
      const elapsed = timerQid === q.id ? timerSeconds : undefined;
      if (timerQid === q.id) {
        setTimerQid(null);
        setTimerSeconds(0);
      }
      await mainsService.submitQuestion(detail.id, q.id, {
        medium,
        writingSeconds: elapsed,
        ocrOverrideText,
      });
      await load();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        'Evaluation could not run right now. Your pages are safely saved.';
      setActionMsg(msg);
    } finally {
      setEvaluatingQid(null);
    }
  };

  const handleRetry = async (submissionId: number, qid: number) => {
    setEvalElapsed(0);
    setEvaluatingQid(qid);
    setActionMsg(null);
    try {
      await mainsService.retrySubmission(submissionId);
      await load();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        'Retry could not run right now. Your pages are safely saved.';
      setActionMsg(msg);
    } finally {
      setEvaluatingQid(null);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2 bg-[#fcf9f2] text-sm text-[#4c5b53]">
        <Loader2 className="h-5 w-5 animate-spin text-[#1a3a2a]" />
        Loading Mains paper...
      </div>
    );
  }
  if (error || !detail) {
    return (
      <div className="min-h-screen bg-[#fcf9f2] p-8 text-center">
        <p className="text-sm text-red-700">{error ?? 'Assignment not found.'}</p>
        <Link href="/mains-writing" className="mt-4 inline-block text-sm font-semibold text-[#1a3a2a] underline">
          ← Back to Mains Papers
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#fcf9f2] px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-5xl space-y-5">
        {/* Top Bar */}
        <div className="flex flex-col gap-3 rounded-xl border border-[#e2ddd1] bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Link
              href="/mains-writing"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#1a3a2a] hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              All Mains Papers
            </Link>
            <h1 className="mt-1.5 text-xl font-bold text-[#13251d]">{detail.title}</h1>
            <p className="mt-0.5 text-xs text-[#5b6961]">
              {detail.gsPaper} · {detail.subject} · {detail.questions.length} question(s)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {detail.dailyEvalQuota && (
              <span
                className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-bold ${
                  detail.dailyEvalQuota.unlimited
                    ? 'border-[#cde5d7] bg-[#eef6f1] text-[#1a3a2a]'
                    : (detail.dailyEvalQuota.remainingToday ?? 0) > 0
                      ? 'border-[#d6e7de] bg-[#eef6f1] text-[#1a3a2a]'
                      : 'border-amber-300 bg-amber-50 text-amber-900'
                }`}
              >
                {detail.dailyEvalQuota.unlimited
                  ? 'Evals: Unlimited'
                  : (detail.dailyEvalQuota.remainingToday ?? 0) > 0
                    ? `${detail.dailyEvalQuota.remainingToday}/${detail.dailyEvalQuota.dailyLimit} free evals left today`
                    : `Daily limit reached (${detail.dailyEvalQuota.dailyLimit}/${detail.dailyEvalQuota.dailyLimit}) · resets 00:00 UTC`}
              </span>
            )}
            <div className="inline-flex rounded-lg border border-[#dcd5c7] bg-[#f7f4ee] p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setMedium('EN')}
              className={`rounded-md px-3 py-1.5 ${medium === 'EN' ? 'bg-[#1a3a2a] text-white' : 'text-[#4c5b53]'}`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => setMedium('HI')}
              className={`rounded-md px-3 py-1.5 ${medium === 'HI' ? 'bg-[#1a3a2a] text-white' : 'text-[#4c5b53]'}`}
            >
              हिन्दी
            </button>
            </div>
          </div>
        </div>

        {/* Mode B: Bulk Upload All Pages & Auto-Sort */}
        {detail.questions.length > 1 && (
          <div className="rounded-xl border border-[#d6e7de] bg-[#eef6f1] p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="flex items-center gap-1.5 text-sm font-bold text-[#1a3a2a]">
                  <Layers className="h-4 w-4 text-[#1d9e75]" />
                  Bulk Upload All Pages or PDF (Auto-Sort by Answer Content)
                </h2>
                <p className="mt-0.5 text-xs text-[#3b5245]">
                  Dump all images or a PDF in one go (up to 35 pages; keep a single PDF under ~4 MB or upload photo batches). PDFs split automatically into page images and match to Q1–Q{detail.questions.length} by content—then you confirm below before grading.
                </p>
              </div>
              <div>
                <input
                  ref={bulkInputRef}
                  type="file"
                  accept="image/*,application/pdf,.pdf"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleBulkUpload(e.target.files);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={bulkUploading}
                  onClick={() => bulkInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1a3a2a] px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
                >
                  {bulkUploading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <FolderUp className="h-4 w-4" />
                  )}
                  {bulkUploading ? 'Splitting & Sorting...' : 'Dump Pages / PDF'}
                </button>
              </div>
            </div>
            {bulkUploading && (
              <div className="mt-3 rounded-lg border border-[#cde5d7] bg-white p-3">
                <div className="flex items-center justify-between text-xs font-semibold text-[#1a3a2a]">
                  <span>
                    {bulkPhase === 'compressing'
                      ? 'Optimizing pages for fast upload...'
                      : bulkPhase === 'uploading'
                      ? 'Uploading pages to secure storage...'
                      : 'Splitting PDF & sorting pages to Q1–Q' + detail.questions.length + '...'}
                  </span>
                  <span>{bulkPct}%</span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#e6efe9]">
                  <div
                    className="h-2 rounded-full bg-[#1d9e75] transition-all duration-300"
                    style={{ width: `${Math.max(5, bulkPct)}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {actionMsg && (
          <div className="rounded-lg border border-[#e2ddd1] bg-white px-4 py-2.5 text-xs font-medium text-[#1a3a2a]">
            {actionMsg}
          </div>
        )}

        {/* Unassigned Bulk Pages Tray */}
        {detail.unassignedPages.length > 0 && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-amber-950">
              <AlertTriangle className="h-4 w-4 text-amber-700" />
              Assign Unsorted Pages ({detail.unassignedPages.length})
            </h3>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {detail.unassignedPages.map((p) => (
                <div key={p.id} className="space-y-1.5 rounded-lg border border-amber-200 bg-white p-2">
                  <div className="h-28 overflow-hidden rounded">
                    <PrivatePageImage pageId={p.id} alt={`Unsorted page ${p.id}`} />
                  </div>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (val) handleReassign(p.id, val);
                    }}
                    className="w-full rounded border border-[#dcd5c7] bg-[#fcf9f2] px-1.5 py-1 text-[11px]"
                  >
                    <option value="">Move to Q...</option>
                    {detail.questions.map((q) => (
                      <option key={q.id} value={q.id}>
                        Q{q.qNumber} ({q.maxMarks}m)
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Mode A: Question Cards */}
        <div className="space-y-4">
          {detail.questions.map((q) => {
            const sub = q.submission;
            const pages = sub?.pages ?? [];
            const isEvaluating = evaluatingQid === q.id;
            const isTimerRunning = timerQid === q.id;
            const qText = medium === 'HI' && q.questionTextHi ? q.questionTextHi : q.questionTextEn;

            return (
              <div
                key={q.id}
                className="rounded-xl border border-[#e2ddd1] bg-white p-5"
              >
                {/* Question Header */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-lg bg-[#1a3a2a] px-2.5 py-1 text-xs font-bold text-white">
                      Q{q.qNumber}
                    </span>
                    <span className="rounded border border-[#dcd5c7] bg-[#f7f4ee] px-2 py-0.5 text-[11px] font-semibold text-[#1a3a2a]">
                      {q.maxMarks} Marks · {q.wordLimit} Words
                    </span>
                    {q.directive && (
                      <span className="rounded border border-[#d6e7de] bg-[#eef6f1] px-2 py-0.5 text-[11px] font-semibold text-[#1a3a2a]">
                        {q.directive}
                      </span>
                    )}
                    {q.hasModelAnswer && (
                      <span className="rounded border border-[#d6e7de] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#1d9e75]">
                        Model Answer Linked
                      </span>
                    )}
                  </div>

                  {/* Writing Timer */}
                  <button
                    type="button"
                    onClick={() => {
                      if (isTimerRunning) {
                        setTimerQid(null);
                      } else {
                        setTimerQid(q.id);
                        setTimerSeconds(0);
                      }
                    }}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                      isTimerRunning
                        ? 'border-[#1d9e75] bg-[#eef6f1] text-[#1a3a2a]'
                        : 'border-[#dcd5c7] bg-white text-[#5b6961]'
                    }`}
                  >
                    <Clock className="h-3.5 w-3.5" />
                    {isTimerRunning
                      ? `${Math.floor(timerSeconds / 60)}:${String(timerSeconds % 60).padStart(2, '0')} (Stop)`
                      : `Start ${q.maxMarks >= 15 ? '11m' : '7m'} Timer`}
                  </button>
                </div>

                <p className="mt-3 text-[15px] font-medium leading-relaxed text-[#13251d]">
                  {qText}
                </p>

                {/* Continuous Camera + Gallery Upload Controls */}
                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#f0ebe0] pt-3">
                  <input
                    ref={(el) => {
                      cameraInputRefs.current[q.id] = el;
                    }}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      handleQuestionFiles(q, e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <input
                    ref={(el) => {
                      galleryInputRefs.current[q.id] = el;
                    }}
                    type="file"
                    accept="image/*,application/pdf,.pdf"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      handleQuestionFiles(q, e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    disabled={uploadingKey === `q-${q.id}`}
                    onClick={() => cameraInputRefs.current[q.id]?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#1a3a2a] bg-white px-3 py-1.5 text-xs font-semibold text-[#1a3a2a] hover:bg-[#eef6f1]"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    {pages.length > 0 ? 'Snap Next Page' : 'Capture Camera'}
                  </button>
                  <button
                    type="button"
                    disabled={uploadingKey === `q-${q.id}`}
                    onClick={() => galleryInputRefs.current[q.id]?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#dcd5c7] bg-[#f7f4ee] px-3 py-1.5 text-xs font-semibold text-[#1a3a2a]"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    Upload Gallery / PDF
                  </button>
                  {uploadingKey === `q-${q.id}` && (
                    <div className="mt-2 w-full rounded-lg border border-[#d6e7de] bg-[#fcf9f2] p-2.5">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-[#1a3a2a]">
                        <span className="inline-flex items-center gap-1.5">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1d9e75]" />
                          {uploadPhase === 'compressing'
                            ? 'Optimizing image...'
                            : uploadPhase === 'uploading'
                            ? 'Uploading to secure storage...'
                            : 'Splitting PDF & saving pages...'}
                        </span>
                        <span>{uploadPct}%</span>
                      </div>
                      <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[#e6efe9]">
                        <div
                          className="h-2 rounded-full bg-[#1d9e75] transition-all duration-300"
                          style={{ width: `${Math.max(5, uploadPct)}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {pages.length > 0 && (
                    <button
                      type="button"
                      disabled={isEvaluating}
                      onClick={() => handleSubmit(q)}
                      className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-[#1a3a2a] px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
                    >
                      {isEvaluating ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : sub?.evaluation ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#5ed6a8]" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      {isEvaluating
                        ? 'Evaluating...'
                        : sub?.evaluation
                        ? 'Re-Evaluate Answer'
                        : 'Submit & Evaluate'}
                    </button>
                  )}
                </div>

                {/* Attached Page Thumbnails + Reassign Dropdown */}
                {pages.length > 0 && (
                  <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4 md:grid-cols-5">
                    {pages.map((p) => (
                      <div
                        key={p.id}
                        className={`space-y-1.5 rounded-lg border p-1.5 ${
                          p.aiMismatchWarning
                            ? 'border-amber-400 bg-amber-50'
                            : 'border-[#e2ddd1] bg-[#fcf9f2]'
                        }`}
                      >
                        <div className="h-24 overflow-hidden rounded">
                          <PrivatePageImage pageId={p.id} alt={`Q${q.qNumber} page ${p.pageOrder}`} />
                        </div>
                        <div className="flex items-center justify-between text-[10px] font-semibold text-[#5b6961]">
                          <span>Page {p.pageOrder}</span>
                          <button
                            type="button"
                            onClick={() => handleDeletePage(p.id)}
                            className="text-red-600 hover:text-red-800"
                            title="Delete page"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                        {p.aiMismatchWarning && (
                          <p className="text-[10px] font-medium leading-tight text-amber-900">
                            {p.aiMismatchWarning}
                          </p>
                        )}
                        {detail.questions.length > 1 && (
                          <select
                            value={q.id}
                            onChange={(e) => {
                              const target = Number(e.target.value);
                              if (target && target !== q.id) handleReassign(p.id, target);
                            }}
                            className="w-full rounded border border-[#dcd5c7] bg-white px-1 py-0.5 text-[10px]"
                          >
                            {detail.questions.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                In Q{opt.qNumber}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Animated Evaluation Progress Card */}
                {isEvaluating && (
                  <div className="mt-4 rounded-xl border border-[#cde5d7] bg-[#eef6f1] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-sm font-bold text-[#1a3a2a]">
                        <Loader2 className="h-4 w-4 animate-spin text-[#1d9e75]" />
                        Evaluating Your Answer...
                      </div>
                      <span className="rounded-full border border-[#cde5d7] bg-white px-2.5 py-0.5 text-xs font-semibold text-[#1a3a2a]">
                        {evalElapsed}s elapsed
                      </span>
                    </div>
                    <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white">
                      <div
                        className="h-2 rounded-full bg-[#1d9e75] transition-all duration-700"
                        style={{ width: `${Math.min(92, 12 + evalElapsed * 2.4)}%` }}
                      />
                    </div>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      {[
                        { label: 'Reading uploaded page image(s)', at: 0 },
                        { label: 'Checking handwriting & diagrams', at: 5 },
                        { label: 'Comparing with UPSC rubric & model answer', at: 12 },
                        { label: 'Building 6-block report & margin notes', at: 20 },
                      ].map((stage, idx) => {
                        const done = evalElapsed >= stage.at + 6;
                        const activeStage = evalElapsed >= stage.at && !done;
                        return (
                          <div
                            key={idx}
                            className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                              done
                                ? 'border-[#cde5d7] bg-white text-[#1a3a2a]'
                                : activeStage
                                ? 'border-[#1d9e75] bg-white text-[#13251d]'
                                : 'border-[#d6e7de] bg-[#f7faf8] text-[#6a7770]'
                            }`}
                          >
                            {done ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#1d9e75]" />
                            ) : activeStage ? (
                              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#1d9e75]" />
                            ) : (
                              <span className="h-3 w-3 shrink-0 rounded-full border border-[#a8b8af]" />
                            )}
                            <span>{stage.label}</span>
                          </div>
                        );
                      })}
                    </div>
                    <p className="mt-2.5 text-[11px] text-[#3b5245]">
                      Estimated progress stages while the AI reviews your sheets (typically 15–45s on free tier). Please keep this tab open.
                    </p>
                  </div>
                )}

                {/* Queued / Retry Notice */}
                {!isEvaluating && sub && sub.status === 'NEEDS_RETRY' && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                    <span>{sub.errorMessage || 'Pages saved safely. Click Retry to evaluate.'}</span>
                    <button
                      type="button"
                      disabled={isEvaluating}
                      onClick={() => handleRetry(sub.id, q.id)}
                      className="inline-flex items-center gap-1 rounded bg-[#1a3a2a] px-2.5 py-1 text-[11px] font-semibold text-white"
                    >
                      <RefreshCcw className="h-3 w-3" />
                      Retry Evaluation
                    </button>
                  </div>
                )}

                {/* Inline Strict Evaluation Report */}
                {sub?.evaluation && (
                  <EvaluationPanel
                    evaluation={sub.evaluation}
                    pages={pages}
                    ocrText={sub.ocrText}
                    ocrConfidence={sub.ocrConfidence}
                    onResubmitOcr={(edited) => handleSubmit(q, edited)}
                    onFeedback={(cat, note, corr) =>
                      mainsService.submitFeedback({
                        assignmentId: detail.id,
                        submissionId: sub.id,
                        category: cat,
                        medium,
                        correctedValue: corr,
                        note,
                      })
                    }
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
