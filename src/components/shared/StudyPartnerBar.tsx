"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Loader2,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { apiClient } from "@/services/api/client";
import { examService } from "@/services/api/examService";

interface VoiceQuota {
  usedSecToday: number;
  limitSec: number | null;
  remainingSec: number | null;
  unlimited: boolean;
}

interface PartnerStatus {
  needsOnboarding: boolean;
  preferredMedium: "EN" | "HI";
  optionalSubject: string | null;
  tenureDays: number;
  wrongCount: number;
  testsCount: number;
  mainsCount: number;
  voiceQuota?: VoiceQuota;
}

interface ChatMsg {
  role: "user" | "partner";
  text: string;
}

interface SpeechRecLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const QUICK_PROMPTS_EN = [
  "Start an Economy test",
  "Add Inflation to my weekly plan",
  "Show my mistakes",
  "Upload Mains answer",
];

const QUICK_PROMPTS_HI = [
  "इकोनॉमी का टेस्ट शुरू करो",
  "मेरे वीकली प्लान में Inflation जोड़ दो",
  "मेरी गलतियाँ दिखाओ",
  "मेन्स उत्तर अपलोड करना है",
];

function fmtMin(sec: number | null | undefined): string {
  if (sec === null || sec === undefined) return "0.0";
  return (Math.max(0, sec) / 60).toFixed(1);
}

export function StudyPartnerBar() {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [modeTab, setModeTab] = useState<"chat" | "voice">("chat");
  const [status, setStatus] = useState<PartnerStatus | null>(null);
  const [voiceQuota, setVoiceQuota] = useState<VoiceQuota | null>(null);
  const [dailyCheckIn, setDailyCheckIn] = useState<string | null>(null);
  const [medium, setMedium] = useState<"EN" | "HI">("EN");
  const [optionalInput, setOptionalInput] = useState("");
  const [goalInput, setGoalInput] = useState("");
  const [savingOnboarding, setSavingOnboarding] = useState(false);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceLoopActive, setVoiceLoopActive] = useState(false);
  const [voicePhase, setVoicePhase] = useState<"idle" | "listening" | "thinking" | "speaking">("idle");
  const [speakReplies, setSpeakReplies] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const recRef = useRef<SpeechRecLike | null>(null);
  const voiceLoopRef = useRef(false);
  const listenStartRef = useRef<number>(0);

  useEffect(() => {
    voiceLoopRef.current = voiceLoopActive;
  }, [voiceLoopActive]);

  useEffect(() => {
    let active = true;
    apiClient
      .get("/partner/status")
      .then((res) => {
        if (!active || !res?.data) return;
        const s = res.data as PartnerStatus;
        setStatus(s);
        setMedium(s.preferredMedium === "HI" ? "HI" : "EN");
        if (s.voiceQuota) setVoiceQuota(s.voiceQuota);
        if (s.optionalSubject) setOptionalInput(s.optionalSubject);
        if (s.needsOnboarding) setOpen(true);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!open || historyLoaded) return;
    let active = true;
    apiClient
      .get("/partner/history?limit=16")
      .then((res) => {
        if (!active || !res?.data) return;
        const turns = (res.data.turns ?? []) as { role: string; content: string }[];
        if (Array.isArray(turns) && turns.length > 0) {
          setMessages(
            turns.map((t) => ({
              role: t.role === "user" ? "user" : "partner",
              text: t.content,
            })),
          );
        }
        if (res.data.voiceQuota) setVoiceQuota(res.data.voiceQuota as VoiceQuota);
        if (typeof res.data.dailyCheckInPrompt === "string") {
          setDailyCheckIn(res.data.dailyCheckInPrompt);
        }
        setHistoryLoaded(true);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [open, historyLoaded]);

  const stopVoiceSession = useCallback(() => {
    voiceLoopRef.current = false;
    setVoiceLoopActive(false);
    setListening(false);
    setVoicePhase("idle");
    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }, []);

  // Never float over the live timed exam screen to avoid distraction
  if (pathname?.startsWith("/exam/")) return null;

  const speakAsync = (text: string, forceSpeak = false): Promise<void> =>
    new Promise((resolve) => {
      if ((!speakReplies && !forceSpeak) || typeof window === "undefined" || !("speechSynthesis" in window)) {
        resolve();
        return;
      }
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        resolve();
      };
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = medium === "HI" ? "hi-IN" : "en-IN";
        u.onend = finish;
        u.onerror = finish;
        // Safety guard for Android Chrome when speechSynthesis.onend fails to fire
        const maxMs = Math.min(18000, Math.max(4000, text.length * 95));
        timer = setTimeout(finish, maxMs);
        window.speechSynthesis.speak(u);
      } catch {
        finish();
      }
    });

  const startSingleListen = (continuousVoiceMode: boolean) => {
    if (typeof window === "undefined") return;
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) {
      setErrorMsg("Hands-free voice works best in Chrome/Edge (Android or Desktop). You can type in Chat mode.");
      stopVoiceSession();
      return;
    }
    setErrorMsg(null);
    const rec = new SR();
    rec.lang = medium === "HI" ? "hi-IN" : "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    listenStartRef.current = Date.now();
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript?.trim() ?? "";
      const elapsed = Math.max(5, Math.round((Date.now() - listenStartRef.current) / 1000));
      if (transcript) {
        setInput(transcript);
        void sendCommand(transcript, continuousVoiceMode ? "live_voice" : "chat", elapsed);
      } else if (continuousVoiceMode && voiceLoopRef.current) {
        setTimeout(() => {
          if (voiceLoopRef.current) startSingleListen(true);
        }, 350);
      }
    };
    rec.onerror = () => {
      setListening(false);
      if (continuousVoiceMode) {
        setVoicePhase("idle");
        setVoiceLoopActive(false);
        voiceLoopRef.current = false;
      }
      setErrorMsg("Could not hear clearly — tap the mic to try again or type in Chat.");
    };
    rec.onend = () => {
      setListening(false);
    };
    recRef.current = rec;
    setListening(true);
    setVoicePhase("listening");
    try {
      rec.start();
    } catch {
      stopVoiceSession();
    }
  };

  const toggleVoiceLoop = () => {
    if (voiceLoopActive) {
      stopVoiceSession();
    } else {
      voiceLoopRef.current = true;
      setVoiceLoopActive(true);
      startSingleListen(true);
    }
  };

  const toggleSingleMic = () => {
    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }
    startSingleListen(false);
  };

  const saveOnboarding = async () => {
    setSavingOnboarding(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.post("/partner/onboarding", {
        preferredMedium: medium,
        optionalSubject: optionalInput.trim() || null,
        weeklyGoalText: goalInput.trim() || null,
      });
      const recTitle = res?.data?.recommendedTestTitle;
      const addedTopic = res?.data?.addedWeeklyTopic;
      const optNote = typeof res?.data?.optionalNote === "string" ? res.data.optionalNote : "";
      const savedOpt = typeof res?.data?.optionalSubject === "string" ? res.data.optionalSubject : null;
      if (savedOpt) setOptionalInput(savedOpt);
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              needsOnboarding: false,
              preferredMedium: medium,
              optionalSubject: savedOpt ?? prev.optionalSubject,
            }
          : prev,
      );
      setMessages([
        {
          role: "partner",
          text:
            medium === "HI"
              ? `बढ़िया! माध्यम हिंदी सेट हो गया है।${optNote ? ` ${optNote}` : ""}${addedTopic ? ` "${addedTopic}" आपके वीकली प्लान में जुड़ गया।` : ""}${recTitle ? ` आप "${recTitle}" से शुरू कर सकते हैं या Voice टैब में सीधे बोलकर बात कर सकते हैं।` : ""}`
              : `All set! Medium saved as English.${optNote ? ` ${optNote}` : ""}${addedTopic ? ` Added "${addedTopic}" to your weekly plan.` : ""}${recTitle ? ` Start with "${recTitle}", or switch to the Voice tab to talk hands-free.` : ""}`,
        },
      ]);
      setHistoryLoaded(true);
    } catch {
      setErrorMsg("Could not save preferences right now. Please try again.");
    } finally {
      setSavingOnboarding(false);
    }
  };

  const sendCommand = async (
    rawText?: string,
    sessionMode: "chat" | "live_voice" | "checkin" = "chat",
    durationSec = 0,
  ) => {
    const msg = (rawText ?? input).trim();
    if (!msg || sending) return;
    setInput("");
    setErrorMsg(null);
    setSending(true);
    if (sessionMode === "live_voice") setVoicePhase("thinking");
    setMessages((prev) => [...prev, { role: "user", text: msg }]);
    try {
      const res = await apiClient.post("/partner/command", {
        message: msg,
        medium,
        currentRoute: pathname,
        sessionMode,
        durationSec,
      });
      const reply = String(res?.data?.reply || "Done!");
      if (res?.data?.voiceQuota) setVoiceQuota(res.data.voiceQuota as VoiceQuota);
      const action = res?.data?.action as {
        type: string;
        route?: string;
        testId?: number;
        questionCount?: number;
        topicHint?: string | null;
        assignmentId?: number;
        preferredMedium?: "EN" | "HI";
        optionalSubject?: string | null;
        addedTopic?: string;
      } | undefined;

      setMessages((prev) => [...prev, { role: "partner", text: reply }]);

      if (sessionMode === "live_voice") {
        setVoicePhase("speaking");
        await speakAsync(reply, true);
      } else {
        void speakAsync(reply, false);
      }

      if (action?.type === "navigate" && action.route) {
        stopVoiceSession();
        router.push(action.route);
        setOpen(false);
      } else if ((action?.type === "add_weekly_topic" || action?.type === "mark_topic_studied") && action.route) {
        stopVoiceSession();
        router.push(action.route);
      } else if (action?.type === "open_mains" && action.assignmentId) {
        stopVoiceSession();
        router.push(`/mains-writing/${action.assignmentId}`);
        setOpen(false);
      } else if (action?.type === "start_test" && action.testId) {
        stopVoiceSession();
        const started = await examService.startSimulation(String(action.testId));
        if (started.attemptId) {
          router.push(`/exam/${action.testId}?attemptId=${encodeURIComponent(started.attemptId)}`);
          setOpen(false);
        }
      } else if (action?.type === "build_custom_test") {
        stopVoiceSession();
        const built = await apiClient.post("/partner/build-custom-test", {
          questionCount: action.questionCount ?? 20,
          topicHint: action.topicHint || null,
        });
        const tid = built?.data?.testId;
        if (tid) {
          const started = await examService.startSimulation(String(tid));
          if (started.attemptId) {
            router.push(`/exam/${tid}?attemptId=${encodeURIComponent(started.attemptId)}`);
            setOpen(false);
          }
        } else {
          setErrorMsg("Could not assemble a custom drill right now. Please try from the lobby.");
        }
      } else if (action?.type === "update_preferences") {
        if (action.preferredMedium) setMedium(action.preferredMedium);
        if (action.optionalSubject) {
          setOptionalInput(action.optionalSubject);
          setStatus((prev) => (prev ? { ...prev, optionalSubject: action.optionalSubject ?? prev.optionalSubject } : prev));
        }
      } else if (sessionMode === "live_voice" && voiceLoopRef.current) {
        setTimeout(() => {
          if (voiceLoopRef.current) startSingleListen(true);
        }, 350);
      } else {
        setVoicePhase("idle");
      }
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Study Partner is temporarily busy. Please use the sidebar tabs directly.";
      setErrorMsg(detail);
      stopVoiceSession();
    } finally {
      setSending(false);
    }
  };

  const prompts = medium === "HI" ? QUICK_PROMPTS_HI : QUICK_PROMPTS_EN;
  const lastPartnerText = [...messages].reverse().find((m) => m.role === "partner")?.text;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col items-end gap-2 font-sans">
      {open && (
        <div className="w-[350px] max-w-[calc(100vw-2rem)] rounded-2xl border border-[#1a3a2a] bg-[#fcf9f2] shadow-2xl overflow-hidden flex flex-col max-h-[80vh]">
          {/* Header */}
          <div className="flex items-center justify-between bg-[#1a3a2a] px-4 py-3 text-white">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-emerald-300" />
              <div>
                <p className="text-sm font-black leading-none">Study Partner</p>
                <p className="text-[10px] text-white/75 mt-0.5">Remembers your prep · Speak or type</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  stopVoiceSession();
                  setOpen(false);
                  router.push("/partner");
                }}
                className="rounded-md bg-white/15 px-2 py-1 text-[10px] font-black hover:bg-white/25"
                title="Open full-screen Study Partner Studio"
              >
                Studio
              </button>
              <button
                type="button"
                onClick={() => setMedium((m) => (m === "EN" ? "HI" : "EN"))}
                className="rounded-md bg-white/15 px-2 py-1 text-[10px] font-black hover:bg-white/25"
                title="Switch language"
              >
                {medium === "EN" ? "EN" : "हिं"}
              </button>
              <button
                type="button"
                onClick={() => setSpeakReplies((v) => !v)}
                className="rounded-md bg-white/15 p-1.5 hover:bg-white/25"
                aria-label="Toggle read aloud"
              >
                {speakReplies ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  stopVoiceSession();
                  setOpen(false);
                }}
                className="rounded-md bg-white/15 p-1.5 hover:bg-white/25"
                aria-label="Close Study Partner"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Mode Tabs (only after onboarding) */}
          {!status?.needsOnboarding && (
            <div className="grid grid-cols-2 border-b border-[#e2ddd1] bg-white p-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => {
                  stopVoiceSession();
                  setModeTab("chat");
                }}
                className={`rounded-lg py-1.5 ${modeTab === "chat" ? "bg-[#1a3a2a] text-white" : "text-[#476258]"}`}
              >
                Chat &amp; Commands
              </button>
              <button
                type="button"
                onClick={() => setModeTab("voice")}
                className={`rounded-lg py-1.5 ${modeTab === "voice" ? "bg-[#1a3a2a] text-white" : "text-[#476258]"}`}
              >
                Voice Mode
              </button>
            </div>
          )}

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
            {status?.needsOnboarding ? (
              <div className="space-y-3 rounded-xl border border-[#cde5d7] bg-white p-3.5">
                <p className="text-xs font-black uppercase tracking-wider text-[#1d9e75]">60-Second Setup</p>
                <p className="text-xs text-[#476258] leading-relaxed">
                  Tell me your basics once — I&apos;ll configure your Prelims, Mains, and weekly target automatically.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setMedium("EN")}
                    className={`rounded-lg border px-3 py-2 text-xs font-bold ${
                      medium === "EN" ? "border-[#1a3a2a] bg-[#1a3a2a] text-white" : "border-[#dcd5c7] bg-[#fcf9f2] text-[#13251d]"
                    }`}
                  >
                    English
                  </button>
                  <button
                    type="button"
                    onClick={() => setMedium("HI")}
                    className={`rounded-lg border px-3 py-2 text-xs font-bold ${
                      medium === "HI" ? "border-[#1a3a2a] bg-[#1a3a2a] text-white" : "border-[#dcd5c7] bg-[#fcf9f2] text-[#13251d]"
                    }`}
                  >
                    हिन्दी (Hindi)
                  </button>
                </div>
                <input
                  value={optionalInput}
                  onChange={(e) => setOptionalInput(e.target.value)}
                  placeholder={medium === "HI" ? "आपका वैकल्पिक विषय (Optional)" : "Optional subject (e.g. Anthropology)"}
                  className="w-full rounded-lg border border-[#dcd5c7] bg-[#fcf9f2] px-3 py-2 text-xs text-[#13251d] focus:border-[#1a3a2a] focus:outline-none"
                />
                <input
                  value={goalInput}
                  onChange={(e) => setGoalInput(e.target.value)}
                  placeholder={medium === "HI" ? "इस सप्ताह का विषय (जैसे Inflation)" : "This week's topic (e.g. Inflation)"}
                  className="w-full rounded-lg border border-[#dcd5c7] bg-[#fcf9f2] px-3 py-2 text-xs text-[#13251d] focus:border-[#1a3a2a] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={savingOnboarding}
                  onClick={() => void saveOnboarding()}
                  className="w-full rounded-lg bg-[#1a3a2a] py-2.5 text-xs font-black text-white hover:bg-[#10291d] disabled:opacity-60"
                >
                  {savingOnboarding ? "Saving..." : medium === "HI" ? "शुरू करें" : "Save & Start Learning"}
                </button>
              </div>
            ) : modeTab === "voice" ? (
              <div className="flex flex-col items-center justify-center space-y-4 rounded-xl border border-[#cde5d7] bg-white px-4 py-6 text-center">
                {voiceQuota && (
                  <span className="rounded-full border border-[#cde5d7] bg-[#eef6f1] px-3 py-1 text-[10px] font-black uppercase tracking-wider text-[#1a3a2a]">
                    {voiceQuota.unlimited
                      ? "Voice: Unlimited"
                      : `${fmtMin(voiceQuota.remainingSec)} / ${fmtMin(voiceQuota.limitSec)} min left today`}
                  </span>
                )}

                <button
                  type="button"
                  onClick={toggleVoiceLoop}
                  className={`flex h-24 w-24 items-center justify-center rounded-full border-4 transition-all ${
                    voicePhase === "listening"
                      ? "border-rose-300 bg-rose-600 text-white animate-pulse"
                      : voicePhase === "thinking"
                        ? "border-amber-300 bg-amber-600 text-white"
                        : voicePhase === "speaking"
                          ? "border-emerald-300 bg-[#1d9e75] text-white"
                          : "border-[#cde5d7] bg-[#1a3a2a] text-white hover:bg-[#10291d]"
                  }`}
                  aria-label={voiceLoopActive ? "Stop hands-free voice" : "Start hands-free voice"}
                >
                  {voiceLoopActive ? (
                    <Square className="h-7 w-7 fill-current" />
                  ) : (
                    <Mic className="h-9 w-9" />
                  )}
                </button>

                <div className="space-y-1">
                  <p className="text-sm font-black text-[#13251d]">
                    {voicePhase === "listening"
                      ? medium === "HI" ? "सुन रहा हूँ..." : "Listening..."
                      : voicePhase === "thinking"
                        ? medium === "HI" ? "सोच रहा हूँ..." : "Thinking..."
                        : voicePhase === "speaking"
                          ? medium === "HI" ? "बोल रहा हूँ..." : "Speaking..."
                          : medium === "HI" ? "बात शुरू करने के लिए माइक दबाएँ" : "Tap to start hands-free talk"}
                  </p>
                  <p className="text-[11px] text-[#5b665f]">
                    {medium === "HI"
                      ? "कहें: 'मेरे प्लान में Inflation जोड़ो' या 'इकोनॉमी टेस्ट खोलो'"
                      : "Say: 'Add Inflation to my plan' or 'Start an Economy test'"}
                  </p>
                </div>

                {lastPartnerText && (
                  <div className="w-full rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] p-3 text-left text-xs text-[#13251d] leading-relaxed">
                    {lastPartnerText}
                  </div>
                )}
              </div>
            ) : (
              <>
                {dailyCheckIn && messages.length === 0 && (
                  <button
                    type="button"
                    onClick={() => void sendCommand(dailyCheckIn, "checkin")}
                    className="w-full rounded-xl border border-[#cde5d7] bg-[#eef6f1] p-3 text-left text-xs font-bold text-[#1a3a2a] hover:bg-[#dff0e7]"
                  >
                    <span className="block text-[10px] font-black uppercase tracking-wider text-[#1d9e75]">
                      Daily Check-In
                    </span>
                    <span className="mt-0.5 block">{dailyCheckIn}</span>
                  </button>
                )}

                <div className="flex flex-wrap gap-1.5">
                  {prompts.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => void sendCommand(p)}
                      className="rounded-lg border border-[#cde5d7] bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#1a3a2a] hover:bg-[#eef6f1]"
                    >
                      {p}
                    </button>
                  ))}
                </div>

                {messages.map((m, i) => (
                  <div
                    key={i}
                    className={`rounded-xl px-3 py-2 text-xs leading-relaxed ${
                      m.role === "user"
                        ? "ml-8 bg-[#1a3a2a] text-white"
                        : "mr-4 border border-[#e2ddd1] bg-white text-[#13251d]"
                    }`}
                  >
                    {m.text}
                  </div>
                ))}

                {sending && (
                  <div className="flex items-center gap-2 text-xs text-[#476258]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1d9e75]" />
                    Thinking...
                  </div>
                )}
              </>
            )}

            {errorMsg && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-950">
                {errorMsg}
              </div>
            )}
          </div>

          {/* Input Bar (Chat mode) */}
          {!status?.needsOnboarding && modeTab === "chat" && (
            <div className="border-t border-[#e2ddd1] bg-white p-2.5 flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleSingleMic}
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                  listening
                    ? "border-rose-500 bg-rose-600 text-white"
                    : "border-[#cde5d7] bg-[#eef6f1] text-[#1a3a2a] hover:bg-[#d8efe2]"
                }`}
                aria-label="Voice input"
              >
                {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void sendCommand();
                  }
                }}
                placeholder={medium === "HI" ? "बोलें या लिखें..." : "Ask or say what to open..."}
                className="flex-1 min-w-0 rounded-lg border border-[#dcd5c7] bg-[#fcf9f2] px-2.5 py-2 text-xs text-[#13251d] focus:border-[#1a3a2a] focus:outline-none"
              />
              <button
                type="button"
                disabled={sending || !input.trim()}
                onClick={() => void sendCommand()}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#1a3a2a] text-white disabled:opacity-40"
                aria-label="Send command"
              >
                <Send className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Floating Solid Pill */}
      <button
        type="button"
        onClick={() => {
          if (open) stopVoiceSession();
          setOpen((v) => !v);
        }}
        className="inline-flex h-12 items-center gap-2 rounded-full border border-[#10291d] bg-[#1a3a2a] px-4 text-xs font-black text-white shadow-lg transition hover:bg-[#10291d]"
      >
        <Mic className="h-4 w-4 text-emerald-300" />
        {open ? "Hide Partner" : "Study Partner"}
      </button>
    </div>
  );
}
