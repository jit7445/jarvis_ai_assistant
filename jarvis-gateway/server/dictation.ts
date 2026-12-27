import type { IncomingHttpHeaders } from "node:http";
import path from "node:path";
import { GoogleGenAI, type LiveConnectParameters, type LiveSendRealtimeInputParameters,
         type LiveServerMessage, Modality } from "@google/genai";
import type { RawData, WebSocket } from "ws";
import { config } from "./config.ts";
import { checkModelName, ModelInputError } from "./models.ts";
import { allowedHosts, sameToken } from "./security.ts";
import { readJson, serialFor, writePrivate } from "./store/files.ts";
import { isTranscriber } from "./speech.ts";

export const ENGINES = ["apple", "whisper", "gemini", "model"] as const;
export type Engine = (typeof ENGINES)[number];

export interface DictationConfig { engine: Engine; geminiModel: string }

export const DICTATION_DEFAULTS: DictationConfig = { engine: "whisper", geminiModel: "gemini-live-2.5-flash-preview" };

interface KeySource { geminiKey(): string | null }

function isEngine(value: unknown): value is Engine {
  return typeof value === "string" && (ENGINES as readonly string[]).includes(value);
}

/** Which engine core types with, and the Gemini Live model when that engine is Gemini. */
export class DictationSettings {
  private settings: DictationConfig = { ...DICTATION_DEFAULTS };
  private file: string;

  constructor(dir: string, private keys: KeySource | null) {
    this.file = path.join(dir, "gateway-settings.json");
  }

  async load(): Promise<void> {
    const saved = (await readJson<{ dictation?: Partial<DictationConfig> }>(this.file))?.dictation ?? {};
    let geminiModel = DICTATION_DEFAULTS.geminiModel;
    try { geminiModel = checkModelName(saved.geminiModel); } catch { /* a hand-edited file keeps the default */ }
    this.settings = { engine: isEngine(saved.engine) ? saved.engine : DICTATION_DEFAULTS.engine, geminiModel };
  }

  get current(): DictationConfig { return { ...this.settings }; }

  geminiKey(): string | null { return this.keys?.geminiKey() ?? null; }

  view() {
    return { ...this.settings, geminiKey: Boolean(this.geminiKey()) };
  }

  async update(input: { engine?: unknown; geminiModel?: unknown }) {
    if (!isEngine(input.engine)) throw new ModelInputError("Choose Apple, Whisper or Gemini.");
    const geminiModel = input.geminiModel === undefined ? this.settings.geminiModel : checkModelName(input.geminiModel);
    const next: DictationConfig = { engine: input.engine, geminiModel };
    await serialFor(this.file).run(async () => {
      const existing = (await readJson<Record<string, unknown>>(this.file)) ?? {};
      await writePrivate(this.file, JSON.stringify({ ...existing, dictation: next }, null, 2));
    });
    this.settings = next;
    return this.view();
  }
}

/** Core's stream only: browsers always send an Origin header, and core never does. */
export function acceptDictation(headers: IncomingHttpHeaders): boolean {
  return allowedHosts().has(headers.host ?? "") && sameToken(headers[config.tokenHeader])
    && headers.origin === undefined;
}

export interface LiveSession {
  sendRealtimeInput(params: LiveSendRealtimeInputParameters): void;
  close(): void;
}

export type LiveConnect = (apiKey: string, params: LiveConnectParameters) => Promise<LiveSession>;

export const geminiConnect: LiveConnect = (apiKey, params) => new GoogleGenAI({ apiKey }).live.connect(params);

export interface BridgeDeps {
  settings: DictationSettings;
  connect?: LiveConnect;
  endWaitMs?: number;
  maxSessionMs?: number;
}

export const MAX_AUDIO_FRAME = 64 * 1024;

function bytes(data: RawData): Buffer {
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.isBuffer(data) ? data : Buffer.from(data);
}

/** Returns the handler for each core socket on /dictation-stream; one session at a time. */
export function dictationBridge(deps: BridgeDeps) {
  const connect = deps.connect ?? geminiConnect;
  const endWaitMs = deps.endWaitMs ?? 2000;
  const maxSessionMs = deps.maxSessionMs ?? 15 * 60_000;
  let active = false;

  return function bridge(ws: WebSocket) {
    const send = (message: object) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
    };
    const refuse = (error: string) => { send({ error }); ws.close(); };
    if (active) return refuse("busy");
    const { engine, geminiModel } = deps.settings.current;
    if (engine !== "gemini") return refuse("off");
    const apiKey = deps.settings.geminiKey();
    if (!apiKey) return refuse("no key");
    active = true;

    let session: LiveSession | null = null;
    let buffer = "";
    let done = false;
    let ending = false;
    let endTimer: NodeJS.Timeout | undefined;

    const flush = () => {
      if (buffer) send({ final: buffer });
      buffer = "";
    };
    const finish = (error?: string) => {
      if (done) return;
      done = true;
      active = false;
      clearTimeout(limit);
      clearTimeout(endTimer);
      if (error) send({ error });
      else flush();
      try { session?.close(); } catch { /* already gone */ }
      ws.close();
    };
    const limit = setTimeout(() => finish(), maxSessionMs);

    const transcriber = isTranscriber(geminiModel);
    const onmessage = (message: LiveServerMessage) => {
      const content = message.serverContent;
      if (done || !content) return;
      const piece = content.inputTranscription;
      // A transcription model writes the words as its own reply rather than as a transcription.
      const said = piece?.text
        ?? (transcriber ? content.modelTurn?.parts?.map((part) => part.text ?? "").join("") : "");
      if (said) {
        buffer += said;
        send({ partial: buffer });
      }
      if (piece?.finished || content.turnComplete) {
        flush();
        if (ending) finish();
      }
    };

    connect(apiKey, {
      model: geminiModel,
      config: transcriber
        ? { responseModalities: [Modality.TEXT] }
        : { responseModalities: [Modality.TEXT], inputAudioTranscription: {},
            systemInstruction: "Transcribe only. Do not reply." },
      callbacks: {
        onopen: () => {},
        onmessage,
        onerror: () => finish("gemini"),
        onclose: () => finish("gemini"),
      },
    }).then((live) => {
      if (done) {
        live.close();
        return;
      }
      session = live;
      send({ ready: "" });
    }, () => finish("gemini"));

    const forward = (params: LiveSendRealtimeInputParameters) => {
      try { session?.sendRealtimeInput(params); } catch { finish("gemini"); }
    };

    ws.on("message", (data, isBinary) => {
      if (done) return;
      if (isBinary) {
        const audio = bytes(data);
        if (!session || ending || audio.length > MAX_AUDIO_FRAME) return;
        forward({ audio: { data: audio.toString("base64"), mimeType: "audio/pcm;rate=16000" } });
        return;
      }
      let message: unknown;
      try { message = JSON.parse(bytes(data).toString("utf8")); } catch { return; }
      if ((message as { end?: unknown } | null)?.end !== true || ending) return;
      if (!session) return finish();
      ending = true;
      forward({ audioStreamEnd: true });
      endTimer = setTimeout(() => finish(), endWaitMs);
    });
    ws.on("close", () => finish());
    ws.on("error", () => finish());
  };
}
