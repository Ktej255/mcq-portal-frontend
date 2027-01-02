"use client";

import React, { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Loader2,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { apiClient } from "@/services/api/client";
import { examService } from "@/services/api/examService";

interface PartnerStatus {
  needsOnboarding: boolean;
  preferredMedium: "EN" | "HI";
  optionalSubject: string | null;
  tenureDays: number;
  wrongCount: number;
  testsCount: number;
  mainsCount: number;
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
  "Show my mistakes",
  "Upload Mains answer",
  "What should I do today?",
];

const QUICK_PROMPTS_HI = [
  "इकोनॉमी का टेस्ट शुरू करो",
  "मेरी गलतियाँ दिखाओ",
  "मेन्स उत्तर अपलोड करना है",
  "आज मुझे क्या पढ़ना चाहिए?",
];

export function StudyPartnerBar() {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<PartnerStatus | null>(null);
  const [medium, setMedium] = useState<"EN" | "HI">("EN");
  const [optionalInput, setOptionalInput] = useState("");
  const [goalInput, setGoalInput] = useState("");
  const [savingOnboarding, setSavingOnboarding] = useState(false);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const recRef = useRef<SpeechRecLike | null>(null);

  useEffect(() => {
    let active = true;
    apiClient
      .get("/partner/status")
      .then((res) => {
        if (!active || !res?.data) return;
        const s = res.data as PartnerStatus;
        setStatus(s);
        setMedium(s.preferredMedium === "HI" ? "HI" : "EN");
        if (s.optionalSubject) setOptionalInput(s.optionalSubject);
        if (s.needsOnboarding) setOpen(true);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  // Never float over the live timed exam screen to avoid distraction
  if (pathname?.startsWith("/exam/")) return null;

  const speakText = (text: string) => {
    if (!speakReplies || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = medium === "HI" ? "hi-IN" : "en-IN";
      window.speechSynthesis.speak(u);
    } catch {
      // Ignore speech synthesis errors cleanly
    }
  };

  const toggleMic = () => {
    if (typeof window === "undefined") return;
    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) {
      setErrorMsg("Voice input works best in Chrome/Edge on Android or Desktop. You can type below.");
      return;
    }
    setErrorMsg(null);
    const rec = new SR();
    rec.lang = medium === "HI" ? "hi-IN" : "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript?.trim() ?? "";
      if (transcript) {
        setInput(transcript);
        void sendCommand(transcript);
      }
    };
    rec.onerror = () => {
      setListening(false);
      setErrorMsg("Could not hear clearly — please try speaking again or type below.");
    };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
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
      const recId = res?.data?.recommendedTestId;
      const recTitle = res?.data?.recommendedTestTitle;
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              needsOnboarding: false,
              preferredMedium: medium,
              optionalSubject: optionalInput.trim() || prev.optionalSubject,
            }
          : prev,
      );
      setMessages([
        {
          role: "partner",
          text:
            medium === "HI"
              ? `बढ़िया! आपका माध्यम हिंदी सेट हो गया है। ${recTitle ? `आप "${recTitle}" से शुरुआत कर सकते हैं या बोलकर कोई भी टेस्ट खोल सकते हैं।` : "नीचे बोलकर या लिखकर बताएं क्या करना है।"}`
              : `All set! Medium saved as English.${recTitle ? ` Start with "${recTitle}", or just speak/type any test or feature below.` : " Speak or type what you want to do next."}`,
        },
      ]);
      if (recId && typeof recId === "number") {
        // Keep drawer open so student sees recommendation cleanly
      }
    } catch {
      setErrorMsg("Could not save preferences right now. Please try again.");
    } finally {
      setSavingOnboarding(false);
    }
  };

  const sendCommand = async (rawText?: string) => {
    const msg = (rawText ?? input).trim();
    if (!msg || sending) return;
    setInput("");
    setErrorMsg(null);
    setSending(true);
    setMessages((prev) => [...prev, { role: "user", text: msg }]);
    try {
      const res = await apiClient.post("/partner/command", {
        message: msg,
        medium,
        currentRoute: pathname,
      });
      const reply = String(res?.data?.reply || "Done!");
      const action = res?.data?.action as {
        type: string;
        route?: string;
        testId?: number;
        assignmentId?: number;
        preferredMedium?: "EN" | "HI";
        optionalSubject?: string;
      } | undefined;

      setMessages((prev) => [...prev, { role: "partner", text: reply }]);
      speakText(reply);

      if (action?.type === "navigate" && action.route) {
        router.push(action.route);
        setOpen(false);
      } else if (action?.type === "open_mains" && action.assignmentId) {
        router.push(`/mains-writing/${action.assignmentId}`);
        setOpen(false);
      } else if (action?.type === "start_test" && action.testId) {
        const started = await examService.startSimulation(String(action.testId));
        if (started.attemptId) {
          router.push(`/exam/${action.testId}?attemptId=${encodeURIComponent(started.attemptId)}`);
          setOpen(false);
        }
      } else if (action?.type === "update_preferences" && action.preferredMedium) {
        setMedium(action.preferredMedium);
      }
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Study Partner is temporarily busy. Please use the sidebar tabs directly.";
      setErrorMsg(detail);
    } finally {
      setSending(false);
    }
  };

  const prompts = medium === "HI" ? QUICK_PROMPTS_HI : QUICK_PROMPTS_EN;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col items-end gap-2 font-sans">
      {open && (
        <div className="w-[340px] max-w-[calc(100vw-2rem)] rounded-2xl border border-[#1a3a2a] bg-[#fcf9f2] shadow-2xl overflow-hidden flex flex-col max-h-[78vh]">
          {/* Header */}
          <div className="flex items-center justify-between bg-[#1a3a2a] px-4 py-3 text-white">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-emerald-300" />
              <div>
                <p className="text-sm font-black leading-none">Study Partner</p>
                <p className="text-[10px] text-white/75 mt-0.5">Speak or type — no clicking around</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMedium((m) => (m === "EN" ? "HI" : "EN"))}
                className="rounded-md bg-white/15 px-2 py-1 text-[10px] font-black hover:bg-white/25"
                title="Switch voice/chat language"
              >
                {medium === "EN" ? "EN" : "हिं"}
              </button>
              <button
                type="button"
                onClick={() => setSpeakReplies((v) => !v)}
                className="rounded-md bg-white/15 p-1.5 hover:bg-white/25"
                aria-label="Toggle read aloud"
                title={speakReplies ? "Mute voice replies" : "Read replies aloud"}
              >
                {speakReplies ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-md bg-white/15 p-1.5 hover:bg-white/25"
                aria-label="Close Study Partner"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
            {status?.needsOnboarding ? (
              <div className="space-y-3 rounded-xl border border-[#cde5d7] bg-white p-3.5">
                <p className="text-xs font-black uppercase tracking-wider text-[#1d9e75]">
                  60-Second Setup
                </p>
                <p className="text-xs text-[#476258] leading-relaxed">
                  Tell me your basics once — I&apos;ll set up your Prelims &amp; Mains portal immediately.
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
                  placeholder={medium === "HI" ? "इस सप्ताह का लक्ष्य (जैसे Economy)" : "This week's goal (e.g. Economy, Polity)"}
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
            ) : (
              <>
                {messages.length === 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-[#476258]">
                      {medium === "HI"
                        ? "माइक दबाकर बोलें या नीचे चुनें:"
                        : "Tap the mic to speak, or try a quick command:"}
                    </p>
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
                  </div>
                )}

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

          {/* Input Bar */}
          {!status?.needsOnboarding && (
            <div className="border-t border-[#e2ddd1] bg-white p-2.5 flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleMic}
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                  listening
                    ? "border-rose-500 bg-rose-600 text-white"
                    : "border-[#cde5d7] bg-[#eef6f1] text-[#1a3a2a] hover:bg-[#d8efe2]"
                }`}
                aria-label="Voice input"
                title={listening ? "Stop listening" : "Speak command"}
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
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-12 items-center gap-2 rounded-full border border-[#10291d] bg-[#1a3a2a] px-4 text-xs font-black text-white shadow-lg transition hover:bg-[#10291d]"
      >
        <Mic className="h-4 w-4 text-emerald-300" />
        {open ? "Hide Partner" : "Study Partner"}
      </button>
    </div>
  );
}
