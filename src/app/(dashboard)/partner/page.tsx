"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Activity,
  Bell,
  CheckCircle2,
  Cloud,
  MessageCircle,
  Loader2,
  Mic,
  MicOff,
  Radio,
  Send,
  Sparkles,
  Square,
  Target,
  Volume2,
  VolumeX,
} from "lucide-react";
import { apiClient } from "@/services/api/client";
import { examService } from "@/services/api/examService";
import { GeminiLiveVoiceClient, type LiveClientState } from "@/lib/partner/geminiLiveClient";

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
  liveWebSocketReady?: boolean;
}

interface Turn {
  role: "user" | "partner";
  content: string;
  sessionMode?: string;
  actionType?: string | null;
  createdAt?: string | null;
}

interface CalibrationData {
  totalAnswered: number;
  totalCorrect: number;
  totalChanged: number;
  signal: string;
  buckets: {
    level: string;
    label: string;
    answered: number;
    correct: number;
    accuracyPct: number;
    changedCount: number;
  }[];
}

interface DriveStatus {
  oauthConfigured: boolean;
  connected: boolean;
  googleEmail: string | null;
  lastBackupAt: string | null;
  backedUpCount: number;
}

interface PartnerNotification {
  id: number;
  kind: string;
  title: string;
  body: string;
  ctaRoute: string | null;
  isRead: boolean;
  createdAt: string | null;
}

interface TelegramStatus {
  botConfigured: boolean;
  botUsername: string | null;
  linked: boolean;
  username: string | null;
  linkCode: string | null;
  startUrl: string | null;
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

const ACTION_BADGES: Record<string, string> = {
  start_test: "Opened Test",
  build_custom_test: "Built 20-Q Drill",
  open_mains: "Opened Mains",
  add_weekly_topic: "Added Weekly Topic",
  mark_topic_studied: "Marked Studied",
  update_preferences: "Updated Profile",
  get_calibration: "Calibration Check",
  get_weekly_progress: "Weekly Progress",
  get_subject_readiness: "Subject Check",
  get_mistake_summary: "Weak Topics",
  generate_weekly_report: "Weekly Report",
  log_feature_gap: "Logged Request",
  navigate: "Navigated",
};

const QUICK_DOCK_EN = [
  "Build a 20-question drill on Economy",
  "How is my confidence calibration?",
  "How many topics are done this week?",
  "How many Polity tests are live?",
  "Which topics am I weakest in?",
  "Generate my weekly report",
  "Clear my mistake bank",
  "Upload Mains answer",
];

const QUICK_DOCK_HI = [
  "इकोनॉमी के 20 प्रश्नों का ड्रिल बनाओ",
  "मेरा कॉन्फिडेंस और एक्यूरेसी कैसी है?",
  "इस सप्ताह कितने टॉपिक पूरे हुए?",
  "पॉलिटी के कितने टेस्ट लाइव हैं?",
  "मेरे सबसे कमजोर विषय कौन से हैं?",
  "मेरी साप्ताहिक रिपोर्ट बनाओ",
  "मेरी गलतियाँ दिखाओ",
  "मेन्स उत्तर अपलोड करना है",
];

function fmtMin(sec: number | null | undefined): string {
  if (sec === null || sec === undefined) return "0.0";
  return (Math.max(0, sec) / 60).toFixed(1);
}

export default function PartnerStudioPage() {
  const router = useRouter();
  const [status, setStatus] = useState<PartnerStatus | null>(null);
  const [voiceQuota, setVoiceQuota] = useState<VoiceQuota | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [dailyCheckIn, setDailyCheckIn] = useState<string | null>(null);
  const [calibration, setCalibration] = useState<CalibrationData | null>(null);
  const [drive, setDrive] = useState<DriveStatus | null>(null);
  const [driveMsg, setDriveMsg] = useState<string | null>(null);
  const [driveBusy, setDriveBusy] = useState(false);
  const [notifs, setNotifs] = useState<PartnerNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [telegram, setTelegram] = useState<TelegramStatus | null>(null);
  const [tgBusy, setTgBusy] = useState(false);
  const [tgMsg, setTgMsg] = useState<string | null>(null);
  const [onbOptional, setOnbOptional] = useState("");
  const [onbGoal, setOnbGoal] = useState("");
  const [onbSaving, setOnbSaving] = useState(false);

  const [medium, setMedium] = useState<"EN" | "HI">("EN");
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(true);
  const [listening, setListening] = useState(false);
  const [voiceLoopActive, setVoiceLoopActive] = useState(false);
  const [voicePhase, setVoicePhase] = useState<"idle" | "listening" | "thinking" | "speaking">("idle");
  const [liveState, setLiveState] = useState<LiveClientState>("idle");
  const [liveNotice, setLiveNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const recRef = useRef<SpeechRecLike | null>(null);
  const voiceLoopRef = useRef(false);
  const listenStartRef = useRef<number>(0);
  const liveClientRef = useRef<GeminiLiveVoiceClient | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    voiceLoopRef.current = voiceLoopActive;
  }, [voiceLoopActive]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, hRes, cRes, dRes, nRes, tRes] = await Promise.all([
        apiClient.get("/partner/status").catch(() => null),
        apiClient.get("/partner/history?limit=40").catch(() => null),
        apiClient.get("/partner/calibration").catch(() => null),
        apiClient.get("/drive/status").catch(() => null),
        apiClient.get("/partner/notifications?limit=12").catch(() => null),
        apiClient.get("/partner/telegram/status").catch(() => null),
      ]);
      if (sRes?.data) {
        const s = sRes.data as PartnerStatus;
        setStatus(s);
        setMedium(s.preferredMedium === "HI" ? "HI" : "EN");
        if (s.voiceQuota) setVoiceQuota(s.voiceQuota);
      }
      if (hRes?.data) {
        setTurns((hRes.data.turns ?? []) as Turn[]);
        if (hRes.data.voiceQuota) setVoiceQuota(hRes.data.voiceQuota as VoiceQuota);
        if (typeof hRes.data.dailyCheckInPrompt === "string") setDailyCheckIn(hRes.data.dailyCheckInPrompt);
      }
      if (cRes?.data) setCalibration(cRes.data as CalibrationData);
      if (dRes?.data) setDrive(dRes.data as DriveStatus);
      if (nRes?.data) {
        setNotifs((nRes.data.notifications ?? []) as PartnerNotification[]);
        setUnreadCount(Number(nRes.data.unreadCount ?? 0));
      }
      if (tRes?.data) setTelegram(tRes.data as TelegramStatus);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
    return () => {
      liveClientRef.current?.stop();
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
    };
  }, [loadAll]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns.length]);

  const stopAllVoice = useCallback(() => {
    voiceLoopRef.current = false;
    setVoiceLoopActive(false);
    setListening(false);
    setVoicePhase("idle");
    liveClientRef.current?.stop();
    liveClientRef.current = null;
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
        const maxMs = Math.min(18000, Math.max(4000, text.length * 95));
        timer = setTimeout(finish, maxMs);
        window.speechSynthesis.speak(u);
      } catch {
        finish();
      }
    });

  const startBrowserListen = (continuous: boolean) => {
    if (typeof window === "undefined") return;
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) {
      setErrorMsg("Browser voice works best in Chrome/Edge. You can still type below.");
      stopAllVoice();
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
        void sendCommand(transcript, continuous ? "live_voice" : "chat", elapsed);
      } else if (continuous && voiceLoopRef.current) {
        setTimeout(() => {
          if (voiceLoopRef.current) startBrowserListen(true);
        }, 350);
      }
    };
    rec.onerror = () => {
      setListening(false);
      if (continuous) {
        setVoiceLoopActive(false);
        voiceLoopRef.current = false;
        setVoicePhase("idle");
      }
      setErrorMsg("Could not hear clearly — tap the orb to retry or type a command.");
    };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    setVoicePhase("listening");
    try {
      rec.start();
    } catch {
      stopAllVoice();
    }
  };

  const toggleVoiceOrb = async () => {
    if (voiceLoopActive || liveState === "listening" || liveState === "speaking" || liveState === "connecting") {
      stopAllVoice();
      return;
    }
    setErrorMsg(null);
    setLiveNotice(null);

    // Attempt Gemini Live ephemeral-token session first if backend enabled it
    if (status?.liveWebSocketReady) {
      try {
        const tokRes = await apiClient.post("/partner/live-token");
        const d = tokRes?.data as { liveEnabled?: boolean; wsUrl?: string; model?: string; reason?: string };
        if (d?.liveEnabled && d.wsUrl && d.model) {
          const client = new GeminiLiveVoiceClient({
            wsUrl: d.wsUrl,
            model: d.model,
            systemInstruction: `You are the UPSC Command Study Partner. Respond concisely in ${medium === "HI" ? "natural Hindi" : "clear English"}. Never invent features or scores.`,
            onState: (st) => {
              setLiveState(st);
              setVoicePhase(st === "listening" ? "listening" : st === "speaking" ? "speaking" : st === "connecting" ? "thinking" : "idle");
            },
            onTranscript: (_r, text) => {
              setTurns((prev) => [...prev, { role: "partner", content: text, sessionMode: "live_voice" }]);
            },
            onToolCall: async (name, args) => {
              if (name === "navigate" && typeof args.route === "string") {
                router.push(args.route);
                return { ok: true, navigatedTo: args.route };
              }
              if (name === "build_custom_test") {
                const built = await apiClient.post("/partner/build-custom-test", {
                  questionCount: Number(args.questionCount ?? 20),
                  topicHint: typeof args.topicHint === "string" ? args.topicHint : null,
                });
                const tid = built?.data?.testId;
                if (tid) {
                  const started = await examService.startSimulation(String(tid));
                  if (started.attemptId) {
                    stopAllVoice();
                    router.push(`/exam/${tid}?attemptId=${encodeURIComponent(started.attemptId)}`);
                  }
                }
                return { ok: Boolean(tid), testId: tid ?? null };
              }
              if (name === "get_calibration") {
                const c = await apiClient.get("/partner/calibration");
                setCalibration(c.data as CalibrationData);
                return c.data as Record<string, unknown>;
              }
              const promptMap: Record<string, string> = {
                mark_topic_studied: `Mark ${String(args.topicQuery ?? "")} as studied`,
                get_weekly_progress: "How many topics are done this week?",
                get_mistake_summary: "Which topics am I weakest in?",
                generate_weekly_report: "Generate my weekly report",
                get_subject_readiness: `How many ${String(args.subjectQuery ?? "")} tests are live?`,
              };
              const cmd = promptMap[name];
              if (!cmd) return { ok: false, error: `Unknown tool: ${name}` };
              const r = await apiClient.post("/partner/command", {
                message: cmd,
                medium,
                currentRoute: "/partner",
                sessionMode: "live_voice",
                durationSec: 5,
              });
              return { ok: true, reply: r?.data?.reply, action: r?.data?.action };
            },
            onError: (msg) => {
              setLiveNotice(msg);
              voiceLoopRef.current = true;
              setVoiceLoopActive(true);
              startBrowserListen(true);
            },
          });
          liveClientRef.current = client;
          await client.start();
          return;
        }
        if (d?.reason) setLiveNotice(d.reason);
      } catch {
        setLiveNotice("Falling back to free browser voice mode.");
      }
    }

    voiceLoopRef.current = true;
    setVoiceLoopActive(true);
    startBrowserListen(true);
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
    setTurns((prev) => [...prev, { role: "user", content: msg, sessionMode }]);
    try {
      const res = await apiClient.post("/partner/command", {
        message: msg,
        medium,
        currentRoute: "/partner",
        sessionMode,
        durationSec,
      });
      const reply = String(res?.data?.reply || "Done.");
      if (res?.data?.voiceQuota) setVoiceQuota(res.data.voiceQuota as VoiceQuota);
      const action = res?.data?.action as {
        type: string;
        route?: string;
        testId?: number;
        questionCount?: number;
        topicHint?: string | null;
        assignmentId?: number;
        preferredMedium?: "EN" | "HI";
        calibration?: CalibrationData;
      } | undefined;

      setTurns((prev) => [...prev, { role: "partner", content: reply, sessionMode, actionType: action?.type }]);
      if (action?.type === "get_calibration" && action.calibration) setCalibration(action.calibration);
      if (action?.type === "generate_weekly_report") {
        apiClient.get("/partner/notifications?limit=12").then((nr) => {
          if (nr?.data) {
            setNotifs((nr.data.notifications ?? []) as PartnerNotification[]);
            setUnreadCount(Number(nr.data.unreadCount ?? 0));
          }
        }).catch(() => undefined);
      }

      if (sessionMode === "live_voice") {
        setVoicePhase("speaking");
        await speakAsync(reply, true);
      } else {
        void speakAsync(reply, false);
      }

      if (action?.type === "navigate" && action.route) {
        stopAllVoice();
        router.push(action.route);
      } else if (action?.type === "open_mains" && action.assignmentId) {
        stopAllVoice();
        router.push(`/mains-writing/${action.assignmentId}`);
      } else if (action?.type === "start_test" && action.testId) {
        stopAllVoice();
        const started = await examService.startSimulation(String(action.testId));
        if (started.attemptId) router.push(`/exam/${action.testId}?attemptId=${encodeURIComponent(started.attemptId)}`);
      } else if (action?.type === "build_custom_test") {
        stopAllVoice();
        const built = await apiClient.post("/partner/build-custom-test", {
          questionCount: action.questionCount ?? 20,
          topicHint: action.topicHint || null,
        });
        const tid = built?.data?.testId;
        if (tid) {
          const started = await examService.startSimulation(String(tid));
          if (started.attemptId) router.push(`/exam/${tid}?attemptId=${encodeURIComponent(started.attemptId)}`);
        }
      } else if (action?.type === "update_preferences" && action.preferredMedium) {
        setMedium(action.preferredMedium);
      } else if (sessionMode === "live_voice" && voiceLoopRef.current) {
        setTimeout(() => {
          if (voiceLoopRef.current) startBrowserListen(true);
        }, 350);
      } else {
        setVoicePhase("idle");
      }
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Study Partner is temporarily busy. Please try again.";
      setErrorMsg(detail);
      stopAllVoice();
    } finally {
      setSending(false);
    }
  };

  const handleDriveConnect = async () => {
    setDriveBusy(true);
    setDriveMsg(null);
    try {
      const res = await apiClient.get("/drive/connect-url");
      if (res?.data?.url) window.location.href = String(res.data.url);
    } catch (err: unknown) {
      setDriveMsg(
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
          "Google Drive backup is not enabled yet.",
      );
    } finally {
      setDriveBusy(false);
    }
  };

  const saveStudioOnboarding = async () => {
    setOnbSaving(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.post("/partner/onboarding", {
        preferredMedium: medium,
        optionalSubject: onbOptional.trim() || null,
        weeklyGoalText: onbGoal.trim() || null,
      });
      const optNote = typeof res?.data?.optionalNote === "string" ? res.data.optionalNote : "";
      const added = res?.data?.addedWeeklyTopic;
      setStatus((prev) =>
        prev ? { ...prev, needsOnboarding: false, preferredMedium: medium, optionalSubject: res?.data?.optionalSubject ?? prev.optionalSubject } : prev,
      );
      setTurns((prev) => [
        ...prev,
        {
          role: "partner",
          content:
            medium === "HI"
              ? `स्वागत है! माध्यम हिंदी सेट हो गया।${optNote ? ` ${optNote}` : ""}${added ? ` "${added}" आपके वीकली प्लान में जुड़ गया।` : ""}`
              : `Welcome! Medium saved as English.${optNote ? ` ${optNote}` : ""}${added ? ` Added "${added}" to your weekly plan.` : ""}`,
        },
      ]);
    } catch {
      setErrorMsg("Could not save setup right now.");
    } finally {
      setOnbSaving(false);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await apiClient.post("/partner/notifications/read-all");
      setNotifs((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    } catch {
      // ignore
    }
  };

  const handleTelegramLink = async () => {
    setTgBusy(true);
    setTgMsg(null);
    try {
      const res = await apiClient.post("/partner/telegram/link-code");
      const d = res?.data as { botConfigured?: boolean; linkCode?: string; startUrl?: string | null };
      if (d?.startUrl) {
        setTelegram((prev) => (prev ? { ...prev, linkCode: d.linkCode ?? null, startUrl: d.startUrl ?? null } : prev));
        window.open(d.startUrl, "_blank", "noopener,noreferrer");
      } else {
        setTgMsg(`Code generated (${d?.linkCode}). Bot activation requires TELEGRAM_BOT_TOKEN & TELEGRAM_BOT_USERNAME in backend env.`);
      }
    } catch {
      setTgMsg("Could not generate Telegram link right now.");
    } finally {
      setTgBusy(false);
    }
  };

  const handleTelegramDisconnect = async () => {
    setTgBusy(true);
    try {
      await apiClient.post("/partner/telegram/disconnect");
      setTelegram((prev) => (prev ? { ...prev, linked: false, username: null, linkCode: null, startUrl: null } : prev));
    } finally {
      setTgBusy(false);
    }
  };

  const handleDriveBackup = async () => {
    setDriveBusy(true);
    setDriveMsg(null);
    try {
      const res = await apiClient.post("/drive/backup-now?limit=10");
      setDriveMsg(String(res?.data?.message || "Backup finished."));
      const dRes = await apiClient.get("/drive/status").catch(() => null);
      if (dRes?.data) setDrive(dRes.data as DriveStatus);
    } catch (err: unknown) {
      setDriveMsg(
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
          "Backup could not run right now.",
      );
    } finally {
      setDriveBusy(false);
    }
  };

  const prompts = medium === "HI" ? QUICK_DOCK_HI : QUICK_DOCK_EN;
  const orbActive = voiceLoopActive || liveState === "listening" || liveState === "speaking" || liveState === "connecting";

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6 font-sans text-[#13251d]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e2ddd1] bg-white p-5">
        <div>
          <p className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-[#1d9e75]">
            <Sparkles className="h-3.5 w-3.5" /> Study Partner Command Studio
          </p>
          <h1 className="mt-1 text-2xl font-black text-[#13251d]">Speak or Type — Everything Else Runs Behind the Scenes</h1>
          <p className="mt-0.5 text-xs text-[#5b665f]">
            {status?.liveWebSocketReady
              ? "Real-time Gemini Live Audio enabled · Persistent conversation memory · 12 live UPSC actions"
              : "Browser Voice Mode (Free) active · Gemini Live WS ready when enabled · 12 live UPSC actions"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#cde5d7] bg-[#eef6f1] px-3 py-1.5 text-[11px] font-black text-[#1a3a2a]">
            <Radio className="h-3.5 w-3.5 text-[#1d9e75]" />
            {voiceQuota?.unlimited
              ? "Voice: Unlimited"
              : `Voice: ${fmtMin(voiceQuota?.remainingSec)} / ${fmtMin(voiceQuota?.limitSec)}m left`}
          </span>
          <button
            type="button"
            onClick={() => setMedium((m) => (m === "EN" ? "HI" : "EN"))}
            className="rounded-lg border border-[#dcd5c7] bg-[#fcf9f2] px-3 py-1.5 text-xs font-black text-[#1a3a2a] hover:bg-[#eef6f1]"
          >
            {medium === "EN" ? "EN" : "हिन्दी"}
          </button>
          <button
            type="button"
            onClick={() => setSpeakReplies((v) => !v)}
            className="rounded-lg border border-[#dcd5c7] bg-[#fcf9f2] p-2 text-[#1a3a2a] hover:bg-[#eef6f1]"
            aria-label="Toggle read aloud"
          >
            {speakReplies ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#e2ddd1] bg-white p-14 text-sm text-[#476258]">
          <Loader2 className="h-5 w-5 animate-spin text-[#1a3a2a]" /> Loading your Study Partner Studio...
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
          {/* Left: Voice Orb + Persistent Conversation */}
          <div className="flex flex-col rounded-2xl border border-[#e2ddd1] bg-white overflow-hidden">
            {/* Voice Orb Strip */}
            <div className="flex flex-col sm:flex-row items-center gap-5 border-b border-[#e2ddd1] bg-[#fcf9f2] p-5">
              <button
                type="button"
                onClick={() => void toggleVoiceOrb()}
                className={`flex h-24 w-24 shrink-0 items-center justify-center rounded-full border-4 transition-all ${
                  voicePhase === "listening"
                    ? "border-rose-300 bg-rose-600 text-white animate-pulse"
                    : voicePhase === "thinking"
                      ? "border-amber-300 bg-amber-600 text-white"
                      : voicePhase === "speaking"
                        ? "border-emerald-300 bg-[#1d9e75] text-white"
                        : "border-[#cde5d7] bg-[#1a3a2a] text-white hover:bg-[#10291d]"
                }`}
                aria-label={orbActive ? "Stop voice mode" : "Start voice mode"}
              >
                {orbActive ? <Square className="h-8 w-8 fill-current" /> : <Mic className="h-9 w-9" />}
              </button>
              <div className="flex-1 text-center sm:text-left space-y-1">
                <p className="text-base font-black text-[#13251d]">
                  {voicePhase === "listening"
                    ? medium === "HI" ? "सुन रहा हूँ... बोलिए" : "Listening... go ahead"
                    : voicePhase === "thinking"
                      ? medium === "HI" ? "सोच रहा हूँ..." : "Thinking..."
                      : voicePhase === "speaking"
                        ? medium === "HI" ? "बोल रहा हूँ..." : "Speaking..."
                        : medium === "HI" ? "हैंड्स-फ्री बातचीत शुरू करने के लिए माइक दबाएँ" : "Tap the orb for hands-free conversation"}
                </p>
                <p className="text-xs text-[#5b665f]">
                  {dailyCheckIn || "Try saying: 'Build a 20-question Economy drill' or 'Mark Inflation studied'."}
                </p>
                {dailyCheckIn && (
                  <button
                    type="button"
                    onClick={() => void sendCommand(dailyCheckIn, "checkin")}
                    className="mt-1 inline-flex items-center gap-1 rounded-lg border border-[#cde5d7] bg-[#eef6f1] px-2.5 py-1 text-[11px] font-bold text-[#1a3a2a] hover:bg-[#dff0e7]"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#1d9e75]" /> Start Daily Check-In
                  </button>
                )}
              </div>
            </div>

            {status?.needsOnboarding && (
              <div className="border-b border-[#cde5d7] bg-[#eef6f1] p-4 space-y-2.5">
                <p className="text-xs font-black uppercase tracking-wider text-[#1a3a2a]">60-Second First-Time Setup</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    value={onbOptional}
                    onChange={(e) => setOnbOptional(e.target.value)}
                    placeholder={medium === "HI" ? "वैकल्पिक विषय (Optional)" : "Optional subject (e.g. Anthropology)"}
                    className="rounded-lg border border-[#cde5d7] bg-white px-3 py-2 text-xs text-[#13251d]"
                  />
                  <input
                    value={onbGoal}
                    onChange={(e) => setOnbGoal(e.target.value)}
                    placeholder={medium === "HI" ? "इस सप्ताह का लक्ष्य (जैसे Inflation)" : "This week's topic (e.g. Inflation)"}
                    className="rounded-lg border border-[#cde5d7] bg-white px-3 py-2 text-xs text-[#13251d]"
                  />
                </div>
                <button
                  type="button"
                  disabled={onbSaving}
                  onClick={() => void saveStudioOnboarding()}
                  className="rounded-lg bg-[#1a3a2a] px-4 py-2 text-xs font-black text-white disabled:opacity-50"
                >
                  {onbSaving ? "Saving..." : medium === "HI" ? "सेव करें और शुरू करें" : "Save Setup & Start"}
                </button>
              </div>
            )}

            {liveNotice && (
              <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900">
                {liveNotice}
              </div>
            )}

            {/* Chat Timeline */}
            <div className="flex-1 min-h-[340px] max-h-[520px] overflow-y-auto p-5 space-y-3 bg-white">
              {turns.length === 0 ? (
                <div className="rounded-xl border border-[#e2ddd1] bg-[#fcf9f2] p-6 text-center text-xs text-[#5b665f]">
                  No conversations saved yet. Speak into the orb or click any command on the right to start building your study memory.
                </div>
              ) : (
                turns.map((t, i) => (
                  <div
                    key={i}
                    className={`rounded-xl px-4 py-3 text-sm leading-relaxed ${
                      t.role === "user"
                        ? "ml-10 bg-[#1a3a2a] text-white"
                        : "mr-6 border border-[#e2ddd1] bg-[#fcf9f2] text-[#13251d]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                      <span className={`text-[10px] font-black uppercase tracking-wider ${t.role === "user" ? "text-emerald-200" : "text-[#1d9e75]"}`}>
                        {t.role === "user" ? "You" : "Study Partner"}
                      </span>
                      {t.role === "partner" && t.actionType && ACTION_BADGES[t.actionType] && (
                        <span className="rounded bg-[#eef6f1] border border-[#cde5d7] px-2 py-0.5 text-[10px] font-black text-[#1a3a2a]">
                          {ACTION_BADGES[t.actionType]}
                        </span>
                      )}
                    </div>
                    <p>{t.content}</p>
                  </div>
                ))
              )}
              {sending && (
                <div className="flex items-center gap-2 text-xs text-[#476258]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#1d9e75]" /> Working on it...
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {errorMsg && (
              <div className="mx-4 mb-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-950">
                {errorMsg}
              </div>
            )}

            {/* Input Bar */}
            <div className="flex items-center gap-2 border-t border-[#e2ddd1] bg-[#fcf9f2] p-3">
              <button
                type="button"
                onClick={() => {
                  if (listening) stopAllVoice();
                  else startBrowserListen(false);
                }}
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                  listening ? "border-rose-500 bg-rose-600 text-white" : "border-[#cde5d7] bg-[#eef6f1] text-[#1a3a2a]"
                }`}
                aria-label="Single voice command"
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
                placeholder={medium === "HI" ? "कुछ भी बोलें या टाइप करें..." : "Ask Study Partner anything or run an action..."}
                className="flex-1 min-w-0 rounded-xl border border-[#dcd5c7] bg-white px-3.5 py-2.5 text-sm text-[#13251d] focus:border-[#1a3a2a] focus:outline-none"
              />
              <button
                type="button"
                disabled={sending || !input.trim()}
                onClick={() => void sendCommand()}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#1a3a2a] px-4 text-xs font-black text-white disabled:opacity-40"
              >
                <Send className="h-4 w-4" /> Send
              </button>
            </div>
          </div>

          {/* Right Rail: Calibration + Quick Actions + Optional Google Drive Backup */}
          <div className="space-y-4">
            {/* Quick Action Dock */}
            <div className="rounded-2xl border border-[#e2ddd1] bg-white p-4 space-y-2.5">
              <p className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-[#1a3a2a]">
                <Target className="h-3.5 w-3.5 text-[#1d9e75]" /> Instant Commands
              </p>
              <div className="grid gap-1.5">
                {prompts.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => void sendCommand(p)}
                    className="rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] px-3 py-2 text-left text-xs font-bold text-[#13251d] hover:border-[#1a3a2a] hover:bg-[#eef6f1]"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>

            {/* Confidence Calibration Card (Real Observable Data) */}
            <div className="rounded-2xl border border-[#e2ddd1] bg-white p-4 space-y-3">
              <p className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-[#1a3a2a]">
                <Activity className="h-3.5 w-3.5 text-[#1d9e75]" /> Confidence Calibration
              </p>
              {calibration ? (
                <>
                  <p className="text-xs text-[#476258] leading-relaxed">{calibration.signal}</p>
                  <div className="space-y-2">
                    {calibration.buckets.map((b) => (
                      <div key={b.level} className="space-y-1">
                        <div className="flex justify-between text-[11px] font-bold">
                          <span className="text-[#13251d]">{b.label}</span>
                          <span className="text-[#476258] tabular-nums">
                            {b.accuracyPct}% ({b.correct}/{b.answered})
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[#f0ebe0] overflow-hidden">
                          <div className="h-full rounded-full bg-[#1d9e75]" style={{ width: `${Math.min(100, b.accuracyPct)}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="text-xs text-[#5b665f]">No calibration data yet.</p>
              )}
            </div>

            {/* Proactive Notification Inbox */}
            <div className="rounded-2xl border border-[#e2ddd1] bg-white p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-[#1a3a2a]">
                  <Bell className="h-3.5 w-3.5 text-[#1d9e75]" /> Proactive Inbox {unreadCount > 0 ? `(${unreadCount})` : ""}
                </p>
                {unreadCount > 0 && (
                  <button type="button" onClick={() => void handleMarkAllRead()} className="text-[10px] font-bold text-[#1d9e75] hover:underline">
                    Mark all read
                  </button>
                )}
              </div>
              {notifs.length === 0 ? (
                <p className="text-[11px] text-[#5b665f]">
                  Morning check-ins, evening streak rescues, and Sunday weekly summaries appear here automatically.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {notifs.slice(0, 6).map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        void apiClient.post(`/partner/notifications/${n.id}/read`).catch(() => undefined);
                        if (n.ctaRoute) router.push(n.ctaRoute);
                      }}
                      className={`w-full rounded-lg border p-2.5 text-left text-[11px] ${
                        n.isRead ? "border-[#f0ebe0] bg-[#fcf9f2] text-[#5b665f]" : "border-[#cde5d7] bg-[#eef6f1] text-[#13251d]"
                      }`}
                    >
                      <p className="font-black">{n.title}</p>
                      <p className="mt-0.5 leading-snug">{n.body}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Free Telegram Daily Nudge Companion */}
            <div className="rounded-2xl border border-[#e2ddd1] bg-white p-4 space-y-2.5">
              <p className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-[#1a3a2a]">
                <MessageCircle className="h-3.5 w-3.5 text-[#1d9e75]" /> Telegram Daily Check-Ins (Free)
              </p>
              {telegram?.linked ? (
                <>
                  <p className="text-xs text-[#476258]">
                    Linked{telegram.username ? ` as @${telegram.username}` : ""}. Daily check-ins &amp; Sunday summaries active.
                  </p>
                  <button
                    type="button"
                    disabled={tgBusy}
                    onClick={() => void handleTelegramDisconnect()}
                    className="w-full rounded-lg border border-[#dcd5c7] bg-[#fcf9f2] py-1.5 text-xs font-bold text-[#476258]"
                  >
                    Disconnect Telegram
                  </button>
                </>
              ) : telegram?.botConfigured ? (
                <button
                  type="button"
                  disabled={tgBusy}
                  onClick={() => void handleTelegramLink()}
                  className="w-full rounded-lg bg-[#1a3a2a] py-2 text-xs font-black text-white disabled:opacity-50"
                >
                  {tgBusy ? "Opening..." : "Connect Telegram Bot"}
                </button>
              ) : (
                <p className="rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] p-2.5 text-[11px] text-[#5b665f] leading-relaxed">
                  Zero-fee Telegram reminders ready in code — awaiting admin <span className="font-mono">TELEGRAM_BOT_TOKEN</span>.
                </p>
              )}
              {tgMsg && <p className="text-[11px] font-semibold text-[#1a3a2a]">{tgMsg}</p>}
            </div>

            {/* Personal Google Drive Backup Card */}
            <div className="rounded-2xl border border-[#e2ddd1] bg-white p-4 space-y-2.5">
              <p className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-[#1a3a2a]">
                <Cloud className="h-3.5 w-3.5 text-[#1d9e75]" /> Personal Google Drive Backup
              </p>
              {drive?.connected ? (
                <>
                  <p className="text-xs text-[#476258]">
                    Connected as <span className="font-bold text-[#13251d]">{drive.googleEmail || "your Google account"}</span> · {drive.backedUpCount} page(s) backed up.
                  </p>
                  <button
                    type="button"
                    disabled={driveBusy}
                    onClick={() => void handleDriveBackup()}
                    className="w-full rounded-lg bg-[#1a3a2a] py-2 text-xs font-black text-white disabled:opacity-50"
                  >
                    {driveBusy ? "Backing up..." : "Back Up Mains Pages Now"}
                  </button>
                </>
              ) : drive?.oauthConfigured ? (
                <>
                  <p className="text-xs text-[#476258]">
                    Optionally mirror your handwritten Mains sheets to your own Google Drive (only app-created files).
                  </p>
                  <button
                    type="button"
                    disabled={driveBusy}
                    onClick={() => void handleDriveConnect()}
                    className="w-full rounded-lg bg-[#1a3a2a] py-2 text-xs font-black text-white disabled:opacity-50"
                  >
                    {driveBusy ? "Opening Google..." : "Connect My Google Drive"}
                  </button>
                </>
              ) : (
                <p className="rounded-lg border border-[#e2ddd1] bg-[#fcf9f2] p-2.5 text-[11px] text-[#5b665f] leading-relaxed">
                  Optional Drive backup is ready in code — awaiting admin setup of <span className="font-mono">GOOGLE_DRIVE_CLIENT_ID</span> &amp; <span className="font-mono">SECRET</span>.
                </p>
              )}
              {driveMsg && <p className="text-[11px] font-semibold text-[#1a3a2a]">{driveMsg}</p>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
