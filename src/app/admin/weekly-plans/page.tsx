"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import {
  journeyService,
  type AdminJourneyMetaResponse,
  type AdminWeeklyPlanRow,
} from "@/services/api/journeyService";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

function getThisMondayISO(): string {
  const now = new Date();
  const day = now.getDay();
  const diff = now.getDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(now.setDate(diff));
  return monday.toISOString().slice(0, 10);
}

export default function AdminWeeklyPlansPage() {
  const [meta, setMeta] = useState<AdminJourneyMetaResponse | null>(null);
  const [plans, setPlans] = useState<AdminWeeklyPlanRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [weekNumber, setWeekNumber] = useState(1);
  const [weekStartDate, setWeekStartDate] = useState(getThisMondayISO());
  const [selectedEmails, setSelectedEmails] = useState<string[]>([]);
  const [linkedTestId, setLinkedTestId] = useState<string>("");
  const [mentorNote, setMentorNote] = useState("");
  const [selectedTopicIds, setSelectedTopicIds] = useState<number[]>([]);
  const [search, setSearch] = useState("");
  const [openSubject, setOpenSubject] = useState<string | null>("polity-governance");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [m, p] = await Promise.all([
        journeyService.getAdminMeta(),
        journeyService.listAdminPlans(),
      ]);
      setMeta(m);
      setPlans(p);
      if (p.length > 0) {
        const maxWeek = Math.max(...p.map((r) => r.weekNumber));
        setWeekNumber(maxWeek + 1);
      }
    } catch {
      setError("Could not load syllabus metadata or weekly plans. Check your admin session.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const toggleEmail = (email: string) => {
    setSelectedEmails((prev) =>
      prev.includes(email) ? prev.filter((e) => e !== email) : [...prev, email],
    );
  };

  const toggleTopic = (topicId: number) => {
    setSelectedTopicIds((prev) =>
      prev.includes(topicId) ? prev.filter((id) => id !== topicId) : [...prev, topicId],
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedEmails.length === 0) {
      toast.error("Select at least one student.");
      return;
    }
    if (selectedTopicIds.length === 0) {
      toast.error("Tick at least one syllabus topic for this week.");
      return;
    }
    setSaving(true);
    try {
      const res = await journeyService.upsertAdminPlans({
        studentEmails: selectedEmails,
        weekNumber,
        weekStartDate,
        linkedTestId: linkedTestId ? Number(linkedTestId) : null,
        mentorNote: mentorNote.trim() || undefined,
        syllabusTopicIds: selectedTopicIds,
      });
      toast.success(
        `Saved Week ${weekNumber} (${res.topicCount} topics) for ${res.planIds.length} student(s).`,
      );
      await loadAll();
    } catch {
      toast.error("Failed to save weekly plan. Please retry.");
    } finally {
      setSaving(false);
    }
  };

  const handleEditPlan = (plan: AdminWeeklyPlanRow) => {
    setWeekNumber(plan.weekNumber);
    if (plan.weekStartDate) setWeekStartDate(plan.weekStartDate);
    setSelectedEmails([plan.studentEmail]);
    setLinkedTestId(plan.linkedTestId ? String(plan.linkedTestId) : "");
    setMentorNote(plan.mentorNote ?? "");
    setSelectedTopicIds(plan.topics.map((t) => t.syllabusTopicId));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleDelete = async (planId: number) => {
    try {
      await journeyService.deleteAdminPlan(planId);
      toast.success("Weekly plan deleted.");
      await loadAll();
    } catch {
      toast.error("Could not delete weekly plan.");
    }
  };

  const filteredSubjects = useMemo(() => {
    if (!meta) return [];
    const q = search.trim().toLowerCase();
    if (!q) return meta.subjects;
    return meta.subjects
      .map((s) => ({
        ...s,
        topics: s.topics.filter(
          (t) =>
            t.titleEn.toLowerCase().includes(q) ||
            t.titleHi.toLowerCase().includes(q) ||
            (t.unitTitleEn ?? "").toLowerCase().includes(q) ||
            s.titleEn.toLowerCase().includes(q),
        ),
      }))
      .filter((s) => s.topics.length > 0);
  }, [meta, search]);

  return (
    <div className="space-y-6 rounded-2xl bg-[#fcf9f2] p-4 sm:p-6 text-[#13251d]">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[#e2ddd1] pb-5">
        <div>
          <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[#1d9e75]">
            Monday Update Workflow
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-black tracking-tight text-[#13251d]">
            Weekly Study Plans
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-[#5d675f]">
            Full bilingual official + coaching micro-syllabus (171 topics across 8 GS subjects — deep Polity, Economy, and Geography units). Students can also set their own Monday topics directly on <strong>My Journey</strong>.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => void loadAll()} className="border-[#d8d1c2] font-bold">
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
          Refresh
        </Button>
      </header>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm font-bold text-rose-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-[#e2ddd1] bg-white p-10 text-sm font-semibold text-[#5d675f]">
          <Loader2 className="h-4 w-4 animate-spin text-[#1a3a2a]" />
          Loading official bilingual micro-syllabus &amp; plans...
        </div>
      ) : (
        <>
          <form
            onSubmit={handleSave}
            className="rounded-2xl border border-[#e2ddd1] bg-white p-5 sm:p-6 shadow-sm space-y-5"
          >
            <div className="flex items-center gap-2 border-b border-[#ece7dc] pb-3">
              <CalendarPlus className="h-5 w-5 text-[#1a3a2a]" />
              <h2 className="text-lg font-black text-[#13251d]">Create / Update Weekly Plan</h2>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <label className="block space-y-1 text-xs font-bold text-[#4f5952]">
                <span>Week Number</span>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={weekNumber}
                  onChange={(e) => setWeekNumber(Number(e.target.value) || 1)}
                  className="w-full rounded-lg border border-[#d8d1c2] bg-[#fdfcf9] px-3 py-2 text-sm font-bold text-[#13251d]"
                />
              </label>
              <label className="block space-y-1 text-xs font-bold text-[#4f5952]">
                <span>Monday Start Date</span>
                <input
                  type="date"
                  value={weekStartDate}
                  onChange={(e) => setWeekStartDate(e.target.value)}
                  className="w-full rounded-lg border border-[#d8d1c2] bg-[#fdfcf9] px-3 py-2 text-sm font-bold text-[#13251d]"
                />
              </label>
              <label className="block space-y-1 text-xs font-bold text-[#4f5952]">
                <span>Linked Saturday MCQ Paper</span>
                <select
                  value={linkedTestId}
                  onChange={(e) => setLinkedTestId(e.target.value)}
                  className="w-full rounded-lg border border-[#d8d1c2] bg-[#fdfcf9] px-3 py-2 text-sm font-bold text-[#13251d]"
                >
                  <option value="">None (link later)</option>
                  {meta?.tests.map((t) => (
                    <option key={t.id} value={t.id}>
                      [{t.medium}] {t.title}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-bold text-[#4f5952]">
                Assign To Students ({selectedEmails.length} selected)
              </p>
              <div className="flex flex-wrap gap-2">
                {meta?.students.map((st) => {
                  const active = selectedEmails.includes(st.email);
                  return (
                    <button
                      key={st.email}
                      type="button"
                      onClick={() => toggleEmail(st.email)}
                      className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-bold transition ${
                        active
                          ? "border-[#1a3a2a] bg-[#1a3a2a] text-white"
                          : "border-[#d8d1c2] bg-[#faf8f3] text-[#13251d] hover:bg-[#efeae0]"
                      }`}
                    >
                      {active && <CheckCircle2 className="h-3.5 w-3.5" />}
                      <span>{st.fullName}</span>
                      {st.mediums.length > 0 && (
                        <span className={`rounded px-1.5 py-0.5 text-[10px] ${active ? "bg-white/20" : "bg-[#eef5f1] text-[#1a3a2a]"}`}>
                          {st.mediums.join("/")}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="block space-y-1 text-xs font-bold text-[#4f5952]">
              <span>Mentor Note (Optional)</span>
              <textarea
                rows={2}
                value={mentorNote}
                onChange={(e) => setMentorNote(e.target.value)}
                placeholder="e.g., Focus on Fundamental Rights writs + Lakdawala vs Tendulkar committees."
                className="w-full rounded-lg border border-[#d8d1c2] bg-[#fdfcf9] px-3 py-2 text-sm text-[#13251d]"
              />
            </label>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-[#4f5952]">
                  Select Micro-Topics ({selectedTopicIds.length} ticked)
                </p>
                <div className="relative w-full sm:w-72">
                  <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#788079]" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter units or topics (EN / HI)..."
                    className="w-full rounded-lg border border-[#d8d1c2] bg-[#fdfcf9] py-1.5 pl-8 pr-3 text-xs text-[#13251d]"
                  />
                </div>
              </div>

              <div className="space-y-2">
                {filteredSubjects.map((sub) => {
                  const isOpen = Boolean(search.trim()) || openSubject === sub.subjectSlug;
                  const subSelected = sub.topics.filter((t) => selectedTopicIds.includes(t.id)).length;
                  const byUnit = new Map<string, typeof sub.topics>();
                  for (const t of sub.topics) {
                    const key = t.unitTitleEn || "Core Topics";
                    if (!byUnit.has(key)) byUnit.set(key, []);
                    byUnit.get(key)!.push(t);
                  }
                  return (
                    <div key={sub.subjectSlug} className="rounded-xl border border-[#e2ddd1] overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setOpenSubject(isOpen && !search.trim() ? null : sub.subjectSlug)}
                        className="flex w-full items-center justify-between bg-[#faf8f3] px-4 py-2.5 text-left text-sm font-black text-[#13251d]"
                      >
                        <span>
                          {sub.titleEn}{" "}
                          <span className="font-normal text-[#5d675f]">({sub.titleHi})</span>
                          {sub.paperTag && (
                            <span className="ml-2 rounded border border-[#1a3a2a]/20 bg-[#eef5f1] px-1.5 py-0.5 text-[10px] font-bold text-[#1a3a2a]">
                              {sub.paperTag}
                            </span>
                          )}
                        </span>
                        <span className="flex items-center gap-2 text-xs">
                          <span className="text-[#6f7770]">{sub.topics.length}</span>
                          {subSelected > 0 && (
                            <span className="rounded bg-[#1a3a2a] px-2 py-0.5 text-[10px] font-bold text-white">
                              {subSelected} ticked
                            </span>
                          )}
                          {isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                        </span>
                      </button>
                      {isOpen && (
                        <div className="p-3 space-y-3 bg-white">
                          {Array.from(byUnit.entries()).map(([unitTitle, unitTopics]) => (
                            <div key={unitTitle} className="space-y-1.5">
                              <p className="text-[11px] font-black uppercase tracking-wide text-[#1a3a2a] border-b border-[#ece7dc] pb-1">
                                {unitTitle}
                              </p>
                              <div className="grid gap-1.5 sm:grid-cols-2">
                                {unitTopics.map((t) => {
                                  const checked = selectedTopicIds.includes(t.id);
                                  return (
                                    <label
                                      key={t.id}
                                      className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                                        checked
                                          ? "border-[#1a3a2a] bg-[#eef5f1]"
                                          : "border-[#ece7dc] hover:bg-[#fcfaf5]"
                                      }`}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => toggleTopic(t.id)}
                                        className="mt-0.5 h-3.5 w-3.5 accent-[#1a3a2a]"
                                      />
                                      <span>
                                        <strong className="text-[#13251d]">{t.titleEn}</strong>
                                        <span className="block text-[11px] text-[#5d675f]">{t.titleHi}</span>
                                      </span>
                                    </label>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <Button
                type="submit"
                disabled={saving}
                className="min-h-11 bg-[#1a3a2a] px-6 font-black text-white hover:bg-[#10291d]"
              >
                {saving ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  `Save Week ${weekNumber} Plan`
                )}
              </Button>
            </div>
          </form>

          <section className="space-y-3">
            <h2 className="text-lg font-black text-[#13251d]">Saved Weekly Plans ({plans.length})</h2>
            <div className="space-y-3">
              {plans.map((p) => (
                <div key={p.id} className="rounded-xl border border-[#e2ddd1] bg-white p-4 shadow-sm space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-[#1a3a2a] px-2 py-0.5 text-[11px] font-black text-white">
                          Week {p.weekNumber}
                        </span>
                        <strong className="text-sm text-[#13251d]">{p.studentName}</strong>
                        <span className="text-xs text-[#5d675f]">({p.studentEmail})</span>
                        {p.linkedTestMedium && (
                          <span className="rounded border border-[#1d9e75]/30 bg-[#eef5f1] px-2 py-0.5 text-[10px] font-bold text-[#1a3a2a]">
                            {p.linkedTestMedium} Test
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-[#5d675f]">
                        {p.weekStartDate} → {p.weekEndDate} · {p.topics.length} topics
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button type="button" variant="outline" size="sm" onClick={() => handleEditPlan(p)}>
                        Edit
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleDelete(p.id)}
                        className="border-rose-200 text-rose-700 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {p.topics.map((t) => (
                      <span
                        key={t.syllabusTopicId}
                        className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                          t.studentMarkedStudied
                            ? "border-[#1d9e75]/40 bg-[#eef5f1] text-[#1a3a2a]"
                            : "border-[#e2ddd1] bg-[#f8f6f1] text-[#4f5952]"
                        }`}
                      >
                        {p.linkedTestMedium === "HI" ? t.titleHi : t.titleEn}
                        {t.studentMarkedStudied ? " ✓" : ""}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
