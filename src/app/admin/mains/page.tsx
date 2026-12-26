'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Loader2,
  Plus,
  RefreshCcw,
  Trash2,
} from 'lucide-react';
import { apiClient } from '@/services/api/client';

interface ReadinessData {
  supabase_hot_configured: boolean;
  gdrive_cold_configured: boolean;
  gemini_configured: boolean;
  openrouter_configured: boolean;
  hotPagesCount: number;
  coldPagesCount: number;
  openFeedbackCount: number;
  evalPromptVersion: string;
}

interface StudentOpt {
  id: number;
  name: string;
  email: string;
  role: string;
  medium: string;
  optionalSubject: string | null;
}

interface AdminSubmissionRow {
  id: number;
  studentName: string;
  qNumber: number | null;
  status: string;
  medium: string;
  providerUsed: string | null;
  evaluation: {
    id: number;
    marksAwarded: number | null;
    maxMarks: number;
    demandMetPct: number | null;
    overridden: boolean;
  } | null;
}

interface DiagnosticsData {
  totalEvents: number;
  byCategory: Record<string, number>;
  recommendations: string[];
  events: {
    id: number;
    category: string;
    role: string;
    medium: string | null;
    promptVersion: string | null;
    aiOutputSnippet: string | null;
    correctedValue: string | null;
    note: string | null;
    resolved: boolean;
    createdAt: string | null;
  }[];
}

interface DraftQ {
  qNumber: number;
  questionTextEn: string;
  questionTextHi: string;
  directive: string;
  maxMarks: number;
  wordLimit: number;
  modelAnswerEn: string;
  modelAnswerHi: string;
  rubricHint: string;
}

function StatusPill({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
        ok
          ? 'border-[#cde5d7] bg-[#eef6f1] text-[#1a3a2a]'
          : 'border-amber-300 bg-amber-50 text-amber-900'
      }`}
    >
      {ok ? '✓' : '○'} {label}
    </span>
  );
}

export default function AdminMainsPage() {
  const [tab, setTab] = useState<'create' | 'submissions' | 'diagnostics'>('create');
  const [readiness, setReadiness] = useState<ReadinessData | null>(null);
  const [students, setStudents] = useState<StudentOpt[]>([]);
  const [submissions, setSubmissions] = useState<AdminSubmissionRow[]>([]);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<string | null>(null);

  // Create form state
  const [title, setTitle] = useState('');
  const [track, setTrack] = useState('DAILY_1');
  const [gsPaper, setGsPaper] = useState('GS3');
  const [subject, setSubject] = useState('Indian Economy');
  const [medium, setMedium] = useState('BILINGUAL');
  const [scheduledDate, setScheduledDate] = useState('');
  const [selectedUsers, setSelectedUsers] = useState<number[]>([]);
  const [questions, setQuestions] = useState<DraftQ[]>([
    {
      qNumber: 1,
      questionTextEn: '',
      questionTextHi: '',
      directive: 'Critically Examine',
      maxMarks: 10,
      wordLimit: 150,
      modelAnswerEn: '',
      modelAnswerHi: '',
      rubricHint: '',
    },
  ]);
  const [saving, setSaving] = useState(false);

  // Override state
  const [overrideTarget, setOverrideTarget] = useState<number | null>(null);
  const [overrideMarks, setOverrideMarks] = useState('');
  const [overrideNote, setOverrideNote] = useState('');

  const loadAll = useCallback(async () => {
    try {
      setLoading(true);
      const [r, st, sub, diag] = await Promise.all([
        apiClient.get('admin/mains/readiness'),
        apiClient.get('admin/mains/students'),
        apiClient.get('admin/mains/submissions'),
        apiClient.get('admin/mains/feedback-diagnostics'),
      ]);
      setReadiness(r.data);
      setStudents(st.data.students ?? []);
      setSubmissions(sub.data.submissions ?? []);
      setDiagnostics(diag.data);
    } catch {
      setBanner('Failed loading Admin Mains console.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiClient.get('admin/mains/readiness'),
      apiClient.get('admin/mains/students'),
      apiClient.get('admin/mains/submissions'),
      apiClient.get('admin/mains/feedback-diagnostics'),
    ])
      .then(([r, st, sub, diag]) => {
        if (!active) return;
        setReadiness(r.data);
        setStudents(st.data.students ?? []);
        setSubmissions(sub.data.submissions ?? []);
        setDiagnostics(diag.data);
      })
      .catch(() => {
        if (active) setBanner('Failed loading Admin Mains console.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const toggleUser = (id: number) => {
    setSelectedUsers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const addQuestion = () => {
    setQuestions((prev) => [
      ...prev,
      {
        qNumber: prev.length + 1,
        questionTextEn: '',
        questionTextHi: '',
        directive: 'Discuss',
        maxMarks: 15,
        wordLimit: 250,
        modelAnswerEn: '',
        modelAnswerHi: '',
        rubricHint: '',
      },
    ]);
  };

  const updateQ = (idx: number, patch: Partial<DraftQ>) => {
    setQuestions((prev) => prev.map((q, i) => (i === idx ? { ...q, ...patch } : q)));
  };

  const handleCreate = async () => {
    if (!title.trim() || questions.some((q) => !q.questionTextEn.trim())) {
      setBanner('Enter a paper title and English question text for every question.');
      return;
    }
    setSaving(true);
    setBanner(null);
    try {
      const { data } = await apiClient.post('admin/mains/assignments', {
        title: title.trim(),
        track,
        subject: subject.trim(),
        gsPaper,
        medium,
        scheduledDate: scheduledDate || null,
        targetUserIds: selectedUsers,
        questions,
      });
      setBanner(`Published Mains paper #${data.assignmentId} with ${data.questionCount} question(s)!`);
      setTitle('');
      setSelectedUsers([]);
      await loadAll();
    } catch {
      setBanner('Could not create Mains paper.');
    } finally {
      setSaving(false);
    }
  };

  const handleArchive = async () => {
    setBanner('Running archival of >30-day pages from Supabase to 5 TB Google Drive...');
    try {
      const { data } = await apiClient.post('admin/mains/archive-old-pages?older_than_days=30&limit=50');
      setBanner(`Archive complete: scanned ${data.scanned}, moved ${data.moved}, failed ${data.failed}.`);
      await loadAll();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        'Archive requires both Supabase and Google Drive credentials.';
      setBanner(msg);
    }
  };

  const handleOverride = async (evalId: number) => {
    const val = Number(overrideMarks);
    if (!Number.isFinite(val) || !overrideNote.trim()) return;
    try {
      await apiClient.post(`admin/mains/evaluations/${evalId}/override`, {
        marksAwarded: val,
        overrideNote: overrideNote.trim(),
      });
      setOverrideTarget(null);
      setOverrideMarks('');
      setOverrideNote('');
      setBanner('Score overridden & logged into Recursive Calibration Memory.');
      await loadAll();
    } catch {
      setBanner('Override failed.');
    }
  };

  const handleResolveEvent = async (eventId: number) => {
    await apiClient.post(`admin/mains/feedback/${eventId}/resolve`);
    await loadAll();
  };

  if (loading && !readiness) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2 bg-[#fcf9f2] text-sm text-[#4c5b53]">
        <Loader2 className="h-5 w-5 animate-spin text-[#1a3a2a]" />
        Loading Admin Mains Console...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#fcf9f2] px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="rounded-xl border border-[#e2ddd1] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold text-[#13251d]">Mains Phase 2 — Admin Console</h1>
              <p className="mt-1 text-xs text-[#5b6961]">
                Create Daily 1 / Weekend 10 / Optional papers, review copies, override scores, and inspect recursive error diagnostics.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleArchive}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#dcd5c7] bg-[#f7f4ee] px-3 py-1.5 text-xs font-semibold text-[#1a3a2a]"
              >
                <Archive className="h-3.5 w-3.5" />
                Archive &gt;30d to Drive
              </button>
              <button
                type="button"
                onClick={loadAll}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#dcd5c7] bg-white px-3 py-1.5 text-xs font-semibold text-[#1a3a2a]"
              >
                <RefreshCcw className="h-3.5 w-3.5" />
                Refresh
              </button>
            </div>
          </div>

          {readiness && (
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#f0ebe0] pt-3">
              <StatusPill ok={readiness.supabase_hot_configured} label={`Supabase Hot (${readiness.hotPagesCount} pg)`} />
              <StatusPill ok={readiness.gdrive_cold_configured} label={`5TB GDrive Cold (${readiness.coldPagesCount} pg)`} />
              <StatusPill ok={readiness.gemini_configured} label="Gemini Flash Key" />
              <StatusPill ok={readiness.openrouter_configured} label="OpenRouter Fallback" />
              <span className="ml-auto text-[11px] font-medium text-[#6a7770]">
                Prompt {readiness.evalPromptVersion} · Open Flags: {readiness.openFeedbackCount}
              </span>
            </div>
          )}
        </div>

        {banner && (
          <div className="rounded-lg border border-[#d6e7de] bg-[#eef6f1] px-4 py-2.5 text-xs font-semibold text-[#1a3a2a]">
            {banner}
          </div>
        )}

        {/* Tabs */}
        <div className="inline-flex rounded-lg border border-[#dcd5c7] bg-white p-1 text-xs font-semibold">
          {(
            [
              ['create', 'Create & Assign Paper'],
              ['submissions', `Submissions (${submissions.length})`],
              ['diagnostics', `Error & Fix Diagnostics (${diagnostics?.totalEvents ?? 0})`],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={`rounded-md px-3.5 py-1.5 ${tab === k ? 'bg-[#1a3a2a] text-white' : 'text-[#4c5b53]'}`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'create' && (
          <div className="space-y-4 rounded-xl border border-[#e2ddd1] bg-white p-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Paper title (e.g. Riya Daily — Monetary Policy Q1)"
                className="rounded-lg border border-[#dcd5c7] px-3 py-2 text-sm sm:col-span-2"
              />
              <select value={track} onChange={(e) => setTrack(e.target.value)} className="rounded-lg border border-[#dcd5c7] px-3 py-2 text-sm">
                <option value="DAILY_1">Daily 1-Answer</option>
                <option value="WEEKEND_10">Weekend 10-Answer</option>
                <option value="OPTIONAL">Optional Paper</option>
              </select>
              <select value={gsPaper} onChange={(e) => setGsPaper(e.target.value)} className="rounded-lg border border-[#dcd5c7] px-3 py-2 text-sm">
                <option value="GS1">GS1</option>
                <option value="GS2">GS2</option>
                <option value="GS3">GS3</option>
                <option value="GS4">GS4</option>
                <option value="OPTIONAL">OPTIONAL (Anthropology)</option>
              </select>
              <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" className="rounded-lg border border-[#dcd5c7] px-3 py-2 text-sm" />
              <select value={medium} onChange={(e) => setMedium(e.target.value)} className="rounded-lg border border-[#dcd5c7] px-3 py-2 text-sm">
                <option value="BILINGUAL">Bilingual</option>
                <option value="EN">English Only</option>
                <option value="HI">Hindi Only</option>
              </select>
              <input type="date" value={scheduledDate} onChange={(e) => setScheduledDate(e.target.value)} className="rounded-lg border border-[#dcd5c7] px-3 py-2 text-sm" />
            </div>

            {/* Assign Students */}
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#5b6961]">Assign to Students</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {students.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => toggleUser(s.id)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                      selectedUsers.includes(s.id)
                        ? 'border-[#1a3a2a] bg-[#1a3a2a] text-white'
                        : 'border-[#dcd5c7] bg-[#f7f4ee] text-[#13251d]'
                    }`}
                  >
                    {s.name} ({s.medium}{s.optionalSubject ? ` · ${s.optionalSubject}` : ''})
                  </button>
                ))}
              </div>
            </div>

            {/* Questions */}
            <div className="space-y-3 border-t border-[#f0ebe0] pt-3">
              {questions.map((q, idx) => (
                <div key={idx} className="space-y-2 rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded bg-[#1a3a2a] px-2 py-0.5 text-xs font-bold text-white">Q{q.qNumber}</span>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <input value={q.directive} onChange={(e) => updateQ(idx, { directive: e.target.value })} placeholder="Directive" className="rounded border border-[#dcd5c7] bg-white px-2 py-1" />
                      <input type="number" value={q.maxMarks} onChange={(e) => updateQ(idx, { maxMarks: Number(e.target.value) })} className="w-16 rounded border border-[#dcd5c7] bg-white px-2 py-1" />
                      <input type="number" value={q.wordLimit} onChange={(e) => updateQ(idx, { wordLimit: Number(e.target.value) })} className="w-20 rounded border border-[#dcd5c7] bg-white px-2 py-1" />
                      {questions.length > 1 && (
                        <button type="button" onClick={() => setQuestions((prev) => prev.filter((_, i) => i !== idx).map((x, i) => ({ ...x, qNumber: i + 1 })))} className="text-red-600">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                  <textarea value={q.questionTextEn} onChange={(e) => updateQ(idx, { questionTextEn: e.target.value })} placeholder="Question in English" rows={2} className="w-full rounded border border-[#dcd5c7] bg-white p-2 text-xs" />
                  <textarea value={q.questionTextHi} onChange={(e) => updateQ(idx, { questionTextHi: e.target.value })} placeholder="Question in Hindi (optional)" rows={2} className="w-full rounded border border-[#dcd5c7] bg-white p-2 text-xs" />
                  <textarea value={q.modelAnswerEn} onChange={(e) => updateQ(idx, { modelAnswerEn: e.target.value })} placeholder="Model Answer EN (optional reference for AI evaluator)" rows={2} className="w-full rounded border border-[#dcd5c7] bg-white p-2 text-xs" />
                  <textarea value={q.modelAnswerHi} onChange={(e) => updateQ(idx, { modelAnswerHi: e.target.value })} placeholder="Model Answer HI (optional)" rows={2} className="w-full rounded border border-[#dcd5c7] bg-white p-2 text-xs" />
                </div>
              ))}
              <button type="button" onClick={addQuestion} className="inline-flex items-center gap-1 rounded-lg border border-[#1a3a2a] bg-white px-3 py-1.5 text-xs font-semibold text-[#1a3a2a]">
                <Plus className="h-3.5 w-3.5" />
                Add Question
              </button>
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={handleCreate}
              className="rounded-lg bg-[#1a3a2a] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
            >
              {saving ? 'Publishing...' : 'Publish & Assign Paper'}
            </button>
          </div>
        )}

        {tab === 'submissions' && (
          <div className="space-y-3 rounded-xl border border-[#e2ddd1] bg-white p-5">
            {submissions.length === 0 ? (
              <p className="text-sm text-[#6a7770]">No student submissions yet.</p>
            ) : (
              submissions.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] p-3 text-xs">
                  <div>
                    <p className="font-bold text-[#13251d]">
                      {s.studentName} · Q{s.qNumber ?? '?'} ({s.medium})
                    </p>
                    <p className="text-[#5b6961]">
                      Status: <strong>{s.status}</strong> · Provider: {s.providerUsed ?? '—'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {s.evaluation && (
                      <>
                        <span className="rounded bg-[#1a3a2a] px-2.5 py-1 font-bold text-white">
                          {s.evaluation.marksAwarded}/{s.evaluation.maxMarks}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setOverrideTarget(s.evaluation!.id);
                            setOverrideMarks(String(s.evaluation!.marksAwarded ?? ''));
                          }}
                          className="rounded border border-[#1a3a2a] bg-white px-2.5 py-1 font-semibold text-[#1a3a2a]"
                        >
                          Override Score
                        </button>
                      </>
                    )}
                  </div>
                  {s.evaluation && overrideTarget === s.evaluation.id && (
                    <div className="mt-2 flex w-full flex-wrap items-center gap-2 border-t border-[#e2ddd1] pt-2">
                      <input type="number" step="0.5" value={overrideMarks} onChange={(e) => setOverrideMarks(e.target.value)} placeholder="Marks" className="w-20 rounded border border-[#dcd5c7] bg-white px-2 py-1" />
                      <input value={overrideNote} onChange={(e) => setOverrideNote(e.target.value)} placeholder="Reason (saved into calibration memory)" className="min-w-[220px] flex-1 rounded border border-[#dcd5c7] bg-white px-2 py-1" />
                      <button type="button" onClick={() => handleOverride(s.evaluation!.id)} className="rounded bg-[#1d9e75] px-3 py-1 font-semibold text-white">
                        Save Override
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'diagnostics' && diagnostics && (
          <div className="space-y-4 rounded-xl border border-[#e2ddd1] bg-white p-5">
            <div className="flex flex-wrap gap-2">
              {Object.entries(diagnostics.byCategory).map(([cat, count]) => (
                <span key={cat} className="rounded-full border border-[#dcd5c7] bg-[#f7f4ee] px-3 py-1 text-xs font-semibold text-[#1a3a2a]">
                  {cat}: {count}
                </span>
              ))}
            </div>
            {diagnostics.recommendations.length > 0 && (
              <div className="rounded-lg border border-[#d6e7de] bg-[#eef6f1] p-3.5 text-xs text-[#1a3a2a]">
                <p className="font-bold">Recommended Fixes for Next Prompt Version</p>
                <ul className="mt-1 list-disc space-y-1 pl-4">
                  {diagnostics.recommendations.map((rec, i) => (
                    <li key={i}>{rec}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="space-y-2">
              {diagnostics.events.map((ev) => (
                <div key={ev.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] p-3 text-xs">
                  <div>
                    <p className="font-bold text-[#13251d]">
                      [{ev.category}] · {ev.role} {ev.medium ? `· ${ev.medium}` : ''} · {ev.promptVersion ?? ''}
                    </p>
                    {ev.aiOutputSnippet && <p className="text-[#5b6961]">AI: {ev.aiOutputSnippet}</p>}
                    {ev.correctedValue && <p className="text-[#1a3a2a]">Fixed: {ev.correctedValue}</p>}
                    {ev.note && <p className="text-[#2d3b33]">{ev.note}</p>}
                  </div>
                  {!ev.resolved ? (
                    <button type="button" onClick={() => handleResolveEvent(ev.id)} className="rounded bg-[#1a3a2a] px-2.5 py-1 text-[11px] font-semibold text-white">
                      Mark Resolved
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-semibold text-[#1d9e75]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Resolved
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
