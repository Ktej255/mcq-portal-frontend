/**
 * Browser-side Gemini Live API WebSocket client (BidiGenerateContent) with Function Calling.
 * Uses ONLY short-lived ephemeral tokens minted by `POST /api/v1/partner/live-token`.
 * Zero permanent API keys ever enter browser code.
 */

export type LiveClientState = "idle" | "connecting" | "listening" | "speaking" | "error";

export interface GeminiLiveSessionOptions {
  wsUrl: string;
  model: string;
  systemInstruction: string;
  onState: (state: LiveClientState) => void;
  onTranscript?: (role: "partner", text: string) => void;
  onToolCall?: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  onError: (msg: string) => void;
}

const JARVIS_FUNCTION_DECLARATIONS = [
  {
    name: "navigate",
    description: "Open a portal page inside UPSC Command.",
    parameters: {
      type: "OBJECT",
      properties: {
        route: {
          type: "STRING",
          enum: ["/simulation/lobby", "/mistakes", "/mains-writing", "/journey", "/history", "/monthly-report"],
        },
      },
      required: ["route"],
    },
  },
  {
    name: "build_custom_test",
    description: "Assemble and open a private balanced Prelims drill from live published MCQs.",
    parameters: {
      type: "OBJECT",
      properties: {
        questionCount: { type: "INTEGER", description: "10 to 30 questions (default 20)" },
        topicHint: { type: "STRING", description: "Optional subject or topic keyword" },
      },
    },
  },
  {
    name: "mark_topic_studied",
    description: "Mark a planned topic as studied on this IST week's Journey plan.",
    parameters: {
      type: "OBJECT",
      properties: { topicQuery: { type: "STRING" } },
      required: ["topicQuery"],
    },
  },
  {
    name: "get_calibration",
    description: "Fetch the student's real confidence-vs-accuracy calibration across submitted attempts.",
    parameters: { type: "OBJECT", properties: {} },
  },
  {
    name: "get_weekly_progress",
    description: "Fetch how many planned topics are done this IST week.",
    parameters: { type: "OBJECT", properties: {} },
  },
  {
    name: "get_mistake_summary",
    description: "Fetch total wrong questions and top 3 weakest topics from the Mistake Bank.",
    parameters: { type: "OBJECT", properties: {} },
  },
  {
    name: "generate_weekly_report",
    description: "Generate and save this week's Prelims + Mains outcome summary card.",
    parameters: { type: "OBJECT", properties: {} },
  },
  {
    name: "get_subject_readiness",
    description: "Check exact live published test and question counts for a GS subject.",
    parameters: {
      type: "OBJECT",
      properties: { subjectQuery: { type: "STRING" } },
      required: ["subjectQuery"],
    },
  },
];

function floatToPcm16Base64(input: Float32Array): string {
  const buf = new ArrayBuffer(input.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(b64: string): Float32Array<ArrayBuffer> {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const view = new DataView(bytes.buffer);
  const samples = Math.floor(bytes.length / 2);
  const out = new Float32Array(new ArrayBuffer(samples * 4));
  for (let i = 0; i < samples; i++) {
    out[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return out;
}

export class GeminiLiveVoiceClient {
  private ws: WebSocket | null = null;
  private stream: MediaStream | null = null;
  private inputCtx: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private outputCtx: AudioContext | null = null;
  private nextPlayTime = 0;
  private opts: GeminiLiveSessionOptions;

  constructor(opts: GeminiLiveSessionOptions) {
    this.opts = opts;
  }

  async start(): Promise<void> {
    if (typeof window === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      this.opts.onError("Microphone access is not available in this browser.");
      return;
    }
    this.opts.onState("connecting");
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const modelPath = this.opts.model.startsWith("models/") ? this.opts.model : `models/${this.opts.model}`;

      const ws = new WebSocket(this.opts.wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            setup: {
              model: modelPath,
              generationConfig: {
                responseModalities: ["AUDIO"],
              },
              systemInstruction: {
                parts: [{ text: this.opts.systemInstruction }],
              },
              tools: [
                {
                  functionDeclarations: JARVIS_FUNCTION_DECLARATIONS,
                },
              ],
            },
          }),
        );
        this.startMicCapture();
        this.opts.onState("listening");
      };

      ws.onmessage = async (event) => {
        try {
          const raw = typeof event.data === "string" ? event.data : await (event.data as Blob).text();
          const msg = JSON.parse(raw) as {
            toolCall?: {
              functionCalls?: { id?: string; name?: string; args?: Record<string, unknown> }[];
            };
            serverContent?: {
              interrupted?: boolean;
              turnComplete?: boolean;
              modelTurn?: {
                parts?: { text?: string; inlineData?: { mimeType?: string; data?: string } }[];
              };
            };
          };

          // Handle real-time voice function calls -> run typed app tool -> send toolResponse
          const fcs = msg.toolCall?.functionCalls;
          if (Array.isArray(fcs) && fcs.length > 0 && this.opts.onToolCall) {
            const functionResponses = [];
            for (const fc of fcs) {
              const name = fc.name ?? "";
              let responseObj: Record<string, unknown> = { ok: false };
              try {
                responseObj = await this.opts.onToolCall(name, fc.args ?? {});
              } catch {
                responseObj = { ok: false, error: "Action could not complete right now." };
              }
              functionResponses.push({
                id: fc.id,
                name,
                response: responseObj,
              });
            }
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ toolResponse: { functionResponses } }));
            }
            return;
          }

          const sc = msg.serverContent;
          if (!sc) return;
          if (sc.interrupted) {
            this.nextPlayTime = 0;
            this.opts.onState("listening");
            return;
          }
          const parts = sc.modelTurn?.parts ?? [];
          for (const part of parts) {
            if (part.text && this.opts.onTranscript) {
              this.opts.onTranscript("partner", part.text);
            }
            const audioB64 = part.inlineData?.data;
            if (audioB64 && (part.inlineData?.mimeType ?? "").includes("pcm")) {
              this.opts.onState("speaking");
              this.playPcmChunk(audioB64);
            }
          }
          if (sc.turnComplete) {
            this.opts.onState("listening");
          }
        } catch {
          // ignore non-JSON keepalives
        }
      };

      ws.onerror = () => {
        this.opts.onError("Gemini Live connection interrupted. Switching back to browser voice.");
        this.stop();
      };

      ws.onclose = () => {
        this.cleanupAudio();
        this.opts.onState("idle");
      };
    } catch {
      this.opts.onError("Could not start live microphone stream. Check browser mic permissions.");
      this.stop();
    }
  }

  private startMicCapture(): void {
    if (!this.stream || !this.ws) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.inputCtx = new AudioCtx({ sampleRate: 16000 });
    const source = this.inputCtx.createMediaStreamSource(this.stream);
    this.processor = this.inputCtx.createScriptProcessor(4096, 1, 1);
    this.processor.onaudioprocess = (ev) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      const pcmB64 = floatToPcm16Base64(ev.inputBuffer.getChannelData(0));
      this.ws.send(
        JSON.stringify({
          realtimeInput: {
            mediaChunks: [{ mimeType: "audio/pcm;rate=16000", data: pcmB64 }],
          },
        }),
      );
    };
    source.connect(this.processor);
    this.processor.connect(this.inputCtx.destination);
  }

  private playPcmChunk(b64: string): void {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!this.outputCtx) this.outputCtx = new AudioCtx({ sampleRate: 24000 });
    const samples = base64Pcm16ToFloat32(b64);
    const buffer = this.outputCtx.createBuffer(1, samples.length, 24000);
    buffer.copyToChannel(samples, 0);
    const src = this.outputCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.outputCtx.destination);
    const startAt = Math.max(this.outputCtx.currentTime, this.nextPlayTime);
    src.start(startAt);
    this.nextPlayTime = startAt + buffer.duration;
  }

  private cleanupAudio(): void {
    try {
      this.processor?.disconnect();
    } catch {
      // ignore
    }
    this.processor = null;
    try {
      this.stream?.getTracks().forEach((t) => t.stop());
    } catch {
      // ignore
    }
    this.stream = null;
    try {
      void this.inputCtx?.close();
    } catch {
      // ignore
    }
    this.inputCtx = null;
    try {
      void this.outputCtx?.close();
    } catch {
      // ignore
    }
    this.outputCtx = null;
    this.nextPlayTime = 0;
  }

  stop(): void {
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
    this.ws = null;
    this.cleanupAudio();
    this.opts.onState("idle");
  }
}
