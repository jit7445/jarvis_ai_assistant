import path from "node:path";
import { ApiError, GoogleGenAI } from "@google/genai";
import { LLMError } from "./llm.ts";
import { checkModelName, ModelInputError } from "./models.ts";
import { readJson, serialFor, writePrivate } from "./store/files.ts";

export const SPEECH_ENGINES = ["whisper", "apple", "model"] as const;
export type SpeechEngine = (typeof SPEECH_ENGINES)[number];

export interface SpeechConfig { engine: SpeechEngine; providerId: string | null; model: string }

export const SPEECH_DEFAULTS: SpeechConfig = { engine: "whisper", providerId: null, model: "" };

const CAPABLE = ["gemini", "openai"] as const;
type CapableKind = (typeof CAPABLE)[number];

export interface SpeechProvider { id: string; label: string; kind: CapableKind }

interface SpeechConnection { kind: string; baseUrl: string; apiKey: string; model: string }

/** The part of ModelService this needs. */
export interface ModelSource {
  view(): { providers: { id: string; label: string; kind: string }[] };
  connection(c: { providerId: string; model: string }): SpeechConnection;
}

export const TRANSCRIBE_PROMPT = "Transcribe this audio exactly as spoken. Reply with only the words, "
  + "with no quotes, labels or notes. If nobody speaks, reply with nothing.";
const TIMEOUT_MS = 20_000;

export type GeminiTranscribe = (apiKey: string, model: string, wav: Buffer) => Promise<string>;

/** Gemini's transcription models (gemini-3.5-transcribe, gemini-transcribe-1) only transcribe:
 * they take the audio alone. */
export const isTranscriber = (model: string) => /transcribe/i.test(model);

export function transcribeParts(model: string, wav: Buffer) {
  const audio = { inlineData: { mimeType: "audio/wav", data: wav.toString("base64") } };
  return isTranscriber(model) ? [audio] : [audio, { text: TRANSCRIBE_PROMPT }];
}

export const geminiTranscribe: GeminiTranscribe = async (apiKey, model, wav) => {
  const response = await new GoogleGenAI({ apiKey }).models.generateContent({
    model,
    contents: [{ role: "user", parts: transcribeParts(model, wav) }],
    config: { temperature: 0, maxOutputTokens: 400,
              httpOptions: { timeout: TIMEOUT_MS, retryOptions: { attempts: 1 } } },
  });
  return response.text ?? "";
};

function isEngine(value: unknown): value is SpeechEngine {
  return typeof value === "string" && (SPEECH_ENGINES as readonly string[]).includes(value);
}

function isCapable(kind: string): kind is CapableKind {
  return (CAPABLE as readonly string[]).includes(kind);
}

function kindFor(status: number): "setup" | "busy" | "upstream" {
  if (status === 401 || status === 403) return "setup";
  return status === 429 ? "busy" : "upstream";
}

export function cleanTranscript(text: string): string {
  let out = text.trim();
  const pairs: Record<string, string> = { '"': '"', "'": "'", "“": "”", "‘": "’" };
  while (out.length >= 2 && pairs[out[0]] === out[out.length - 1]) out = out.slice(1, -1).trim();
  return out;
}

export function isWav(body: unknown): body is Buffer {
  return Buffer.isBuffer(body) && body.length > 44 && body.subarray(0, 4).toString("latin1") === "RIFF";
}

/** Which engine turns spoken commands into text, and the provider and model when it is "model". */
export class SpeechSettings {
  private settings: SpeechConfig = { ...SPEECH_DEFAULTS };
  private file: string;

  constructor(dir: string, private models: ModelSource | null,
              private gemini: GeminiTranscribe = geminiTranscribe,
              private fetcher: typeof fetch = (input, init) => fetch(input, init)) {
    this.file = path.join(dir, "gateway-settings.json");
  }

  async load(): Promise<void> {
    const saved = (await readJson<{ speech?: Partial<SpeechConfig> }>(this.file))?.speech ?? {};
    const providerId = typeof saved.providerId === "string" && saved.providerId ? saved.providerId : null;
    let model = "";
    if (saved.model) {
      try { model = checkModelName(saved.model); } catch { /* a hand-edited file keeps the default */ }
    }
    const engine = isEngine(saved.engine) ? saved.engine : SPEECH_DEFAULTS.engine;
    this.settings = engine === "model" && (!providerId || !model) ? { ...SPEECH_DEFAULTS }
      : { engine, providerId, model };
  }

  get current(): SpeechConfig { return { ...this.settings }; }

  providers(): SpeechProvider[] {
    return (this.models?.view().providers ?? [])
      .filter((p): p is typeof p & { kind: CapableKind } => isCapable(p.kind))
      .map(({ id, label, kind }) => ({ id, label, kind }));
  }

  view() {
    return { ...this.settings, providers: this.providers() };
  }

  async update(input: { engine?: unknown; providerId?: unknown; model?: unknown }) {
    if (!isEngine(input.engine)) throw new ModelInputError("Choose Whisper, Apple or a model.");
    const given = (value: unknown) => value !== undefined && value !== null && value !== "";
    let { providerId, model } = this.settings;
    if (input.engine === "model" || given(input.providerId)) {
      const id = given(input.providerId) ? input.providerId : providerId;
      if (typeof id !== "string" || !this.providers().some((p) => p.id === id)) {
        throw new ModelInputError("Choose a Gemini or OpenAI-compatible provider.");
      }
      providerId = id;
    }
    if (input.engine === "model" || given(input.model)) {
      const name = given(input.model) ? input.model : model;
      if (!name) throw new ModelInputError("That is not a model name.");
      model = checkModelName(name);
    }
    const next: SpeechConfig = { engine: input.engine, providerId, model };
    await serialFor(this.file).run(async () => {
      const existing = (await readJson<Record<string, unknown>>(this.file)) ?? {};
      await writePrivate(this.file, JSON.stringify({ ...existing, speech: next }, null, 2));
    });
    this.settings = next;
    return this.view();
  }

  /** Throws LLMError: "setup" when the chosen provider is gone or cannot take audio. */
  async transcribe(wav: Buffer): Promise<string> {
    const { providerId, model } = this.settings;
    const provider = providerId ? this.providers().find((p) => p.id === providerId) : undefined;
    if (!provider || !model || !this.models) throw new LLMError("setup");
    const c = this.models.connection({ providerId: provider.id, model });
    if (c.kind === "gemini") {
      try {
        return cleanTranscript(await this.gemini(c.apiKey, c.model, wav));
      } catch (error) {
        throw new LLMError(error instanceof ApiError ? kindFor(error.status) : "upstream");
      }
    }
    if (c.kind !== "openai") throw new LLMError("setup");
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "audio.wav");
    form.append("model", c.model);
    form.append("response_format", "json");
    let response: Response;
    try {
      response = await this.fetcher(`${c.baseUrl.replace(/\/+$/, "")}/audio/transcriptions`, {
        method: "POST", body: form, signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: c.apiKey ? { authorization: `Bearer ${c.apiKey}` } : {},
      });
    } catch {
      throw new LLMError("upstream");
    }
    if (!response.ok) throw new LLMError(kindFor(response.status));
    let data: unknown;
    try { data = await response.json(); } catch { throw new LLMError("upstream"); }
    const text = (data as { text?: unknown } | null)?.text;
    if (typeof text !== "string") throw new LLMError("upstream");
    return cleanTranscript(text);
  }
}
