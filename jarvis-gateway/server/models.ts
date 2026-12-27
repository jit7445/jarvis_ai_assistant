import { randomUUID } from "node:crypto";
import path from "node:path";
import { type LLM, LLMError } from "./llm.ts";
import { type Kind, KINDS, PRESETS, presetById } from "./providers/catalog.ts";
import { listModels } from "./providers/discover.ts";
import { checkedUrl, type Connection, createLLM, DEFAULT_OLLAMA_CONTEXT, isLocal,
         ProviderSetupError } from "./providers/index.ts";
import { readJson, serialFor, writePrivate } from "./store/files.ts";
import { SecretStore } from "./store/secrets.ts";

export const ENV_ID = "env";
const LOCAL_PLAN_MS = 60_000;
const LOCAL_SUMMARY_MS = 600_000;
const MIN_ATTEMPT_MS = 2000;
const MAX_FALLBACKS = 4;
const MAX_PROVIDERS = 30;

export interface ProviderConfig {
  id: string;
  kind: Kind;
  preset: string;
  label: string;
  baseUrl: string;
}

export interface ModelChoice { providerId: string; model: string }

export interface ModelSettings {
  providers: ProviderConfig[];
  primary: ModelChoice | null;
  fallbacks: ModelChoice[];
  temperature: number;
  ollamaContext: number;
}

/** A provider as the page sees it: never the key itself. */
export interface ProviderView extends ProviderConfig {
  source: "settings" | "environment";
  keyHint: string | null;
  keyNeeded: boolean;
  /** The model the environment names, for the environment provider. */
  envModel?: string;
  /** The environment provider's key was replaced on the Models page. */
  keyFromPage?: boolean;
}

/** A refusal the page shows as is: the user gave something that cannot work. */
export class ModelInputError extends Error {}

const EMPTY: ModelSettings = { providers: [], primary: null, fallbacks: [], temperature: 0.2,
                               ollamaContext: DEFAULT_OLLAMA_CONTEXT };

const LABEL = /^[\p{L}\p{N} ._()'+-]{1,40}$/u;
const MODEL = /^[\w.:/@+-]{1,200}$/;
const KEY = /^[\x21-\x7e]{8,500}$/;

function text(value: unknown, what: string): string {
  if (typeof value !== "string") throw new ModelInputError(`${what} is missing.`);
  return value.trim();
}

export function checkModelName(value: unknown): string {
  const model = text(value, "The model name");
  if (!MODEL.test(model)) throw new ModelInputError("That is not a model name.");
  return model;
}

function checkKey(value: unknown): string {
  const key = text(value, "The API key");
  if (!KEY.test(key)) throw new ModelInputError("That doesn't look like an API key: no spaces, 8 to 500 characters.");
  return key;
}

function checkBaseUrl(kind: Kind, value: unknown): string {
  if (kind === "gemini" || kind === "anthropic") return "";
  const url = text(value, "The base URL");
  try {
    return checkedUrl(url).replace(/\/+$/, "");
  } catch (error) {
    throw new ModelInputError(error instanceof ProviderSetupError ? error.message : "That is not a URL.");
  }
}

type Factory = (c: Connection) => LLM;

/** The model settings, the keys, and the model Jarvis uses right now. */
export class ModelService {
  private settings: ModelSettings = structuredClone(EMPTY);
  private file: string;
  private clients = new Map<string, LLM>();
  private keyCache = new Map<string, string | undefined>();

  constructor(dir: string, private secrets: SecretStore, private env: Connection | null,
              private factory: Factory = createLLM) {
    this.file = path.join(dir, "gateway-settings.json");
  }

  async load(): Promise<void> {
    const saved = await readJson<{ models?: Partial<ModelSettings> }>(this.file);
    const models = saved?.models ?? {};
    this.settings = {
      ...EMPTY, ...models,
      providers: (models.providers ?? []).filter((p) => KINDS.includes(p.kind)),
      fallbacks: models.fallbacks ?? [],
    };
    for (const p of this.settings.providers) this.keyCache.set(p.id, await this.secrets.get(p.id));
    if (this.env) this.keyCache.set(ENV_ID, await this.secrets.get(ENV_ID));
  }

  private async persist(): Promise<void> {
    const snapshot = structuredClone(this.settings);
    await serialFor(this.file).run(async () => {
      const existing = (await readJson<Record<string, unknown>>(this.file)) ?? {};
      await writePrivate(this.file, JSON.stringify({ ...existing, models: snapshot }, null, 2));
    });
    this.clients.clear();
  }

  // Views

  view() {
    const providers: ProviderView[] = this.settings.providers.map((p) => ({
      ...p, source: "settings", keyHint: SecretStore.hint(this.keyCache.get(p.id)),
      keyNeeded: this.keyNeeded(p),
    }));
    if (this.env) {
      const preset = PRESETS.find((p) => p.kind === this.env!.kind && (p.baseUrl === this.env!.baseUrl || !p.baseUrl))
        ?? presetById(this.env.kind);
      providers.unshift({
        id: ENV_ID, kind: this.env.kind, preset: preset?.id ?? this.env.kind,
        label: `${preset?.name ?? this.env.kind} (shell profile)`, baseUrl: this.env.baseUrl,
        source: "environment", keyHint: SecretStore.hint(this.keyCache.get(ENV_ID) ?? this.env.apiKey), keyNeeded: false,
        envModel: this.env.model, keyFromPage: Boolean(this.keyCache.get(ENV_ID)),
      });
    }
    const { primary, fallbacks, temperature, ollamaContext } = this.settings;
    return { catalog: PRESETS, providers, primary, fallbacks, temperature, ollamaContext,
             active: this.chain().map((c) => this.describe(c)) };
  }

  private describe(c: ModelChoice) {
    return { ...c, label: `${this.providerLabel(c.providerId)} · ${c.model}` };
  }

  private providerLabel(id: string): string {
    if (id === ENV_ID) return this.env ? `${presetById(this.env.kind)?.name ?? this.env.kind}` : "Shell profile";
    return this.settings.providers.find((p) => p.id === id)?.label ?? "Removed provider";
  }

  private keyNeeded(p: ProviderConfig): boolean {
    const preset = presetById(p.preset);
    if (this.keyCache.get(p.id)) return false;
    if (p.kind === "ollama") return false;
    if (p.kind === "openai") return preset?.key === "required" || (!isLocal(p.baseUrl) && preset?.key !== "none");
    return true;
  }

  // Providers

  async addProvider(input: { preset?: unknown; label?: unknown; baseUrl?: unknown; apiKey?: unknown }) {
    const preset = typeof input.preset === "string" ? presetById(input.preset) : undefined;
    if (!preset) throw new ModelInputError("Choose a provider type.");
    if (this.settings.providers.length >= MAX_PROVIDERS) throw new ModelInputError("That is enough providers.");
    const label = input.label === undefined || input.label === "" ? preset.name : text(input.label, "The name");
    if (!LABEL.test(label)) throw new ModelInputError("Give it a short name: letters, numbers and spaces.");
    const baseUrl = preset.baseUrlEditable ? checkBaseUrl(preset.kind, input.baseUrl || preset.baseUrl)
                                           : preset.baseUrl;
    const apiKey = input.apiKey === undefined || input.apiKey === "" ? "" : checkKey(input.apiKey);
    if (!apiKey && preset.key === "required") throw new ModelInputError(`${preset.name} needs an API key.`);
    if (!apiKey && preset.key === "optional" && !isLocal(baseUrl)) {
      throw new ModelInputError("A server that is not on this Mac needs an API key.");
    }
    const provider: ProviderConfig = { id: randomUUID(), kind: preset.kind, preset: preset.id, label, baseUrl };
    if (apiKey) await this.secrets.set(provider.id, apiKey);
    this.keyCache.set(provider.id, apiKey || undefined);
    this.settings.providers.push(provider);
    await this.persist();
    return provider.id;
  }

  /** The shell-profile model keeps its provider and address; only its key can be replaced here,
   * and the profile's own key comes back when the replacement is removed. */
  private async updateEnvKey(input: { apiKey?: unknown; resetKey?: unknown }) {
    if (!this.env) throw new ModelInputError("That provider no longer exists.");
    if (this.env.kind === "ollama") throw new ModelInputError("Ollama needs no API key.");
    if (input.resetKey === true) {
      await this.secrets.remove(ENV_ID);
      this.keyCache.delete(ENV_ID);
    } else {
      if (input.apiKey === undefined || input.apiKey === "") throw new ModelInputError("Paste the new API key.");
      const key = checkKey(input.apiKey);
      await this.secrets.set(ENV_ID, key);
      this.keyCache.set(ENV_ID, key);
    }
    await this.persist();
  }

  async updateProvider(id: string, input: { label?: unknown; baseUrl?: unknown; apiKey?: unknown; resetKey?: unknown }) {
    if (id === ENV_ID) return this.updateEnvKey(input);
    const provider = this.settings.providers.find((p) => p.id === id);
    if (!provider) throw new ModelInputError("That provider no longer exists.");
    const preset = presetById(provider.preset);
    if (input.label !== undefined) {
      const label = text(input.label, "The name");
      if (!LABEL.test(label)) throw new ModelInputError("Give it a short name: letters, numbers and spaces.");
      provider.label = label;
    }
    const newKey = input.apiKey === undefined || input.apiKey === "" ? "" : checkKey(input.apiKey);
    if (input.baseUrl !== undefined && preset?.baseUrlEditable) {
      const baseUrl = checkBaseUrl(provider.kind, input.baseUrl);
      const savedKey = this.keyCache.get(id);
      // A key saved for one server is never sent to another one without being entered again.
      if (savedKey && !newKey && new URL(baseUrl).host !== new URL(provider.baseUrl).host) {
        throw new ModelInputError("Enter the API key again for the new address.");
      }
      if (!savedKey && !newKey && preset.key === "optional" && !isLocal(baseUrl)) {
        throw new ModelInputError("A server that is not on this Mac needs an API key.");
      }
      provider.baseUrl = baseUrl;
    }
    if (newKey) {
      await this.secrets.set(id, newKey);
      this.keyCache.set(id, newKey);
    }
    await this.persist();
  }

  async removeProvider(id: string) {
    const before = this.settings.providers.length;
    this.settings.providers = this.settings.providers.filter((p) => p.id !== id);
    if (this.settings.providers.length === before) throw new ModelInputError("That provider no longer exists.");
    if (this.settings.primary?.providerId === id) this.settings.primary = null;
    this.settings.fallbacks = this.settings.fallbacks.filter((f) => f.providerId !== id);
    await this.secrets.remove(id);
    this.keyCache.delete(id);
    await this.persist();
  }

  // Choosing models

  private hasProvider(id: string): boolean {
    return id === ENV_ID ? Boolean(this.env) : this.settings.providers.some((p) => p.id === id);
  }

  private checkChoice(value: unknown): ModelChoice {
    const c = value as Partial<ModelChoice> | null;
    if (!c || typeof c.providerId !== "string" || !this.hasProvider(c.providerId)) {
      throw new ModelInputError("Choose a provider you have added.");
    }
    return { providerId: c.providerId, model: checkModelName(c.model) };
  }

  async choose(input: { primary?: unknown; fallbacks?: unknown; temperature?: unknown; ollamaContext?: unknown }) {
    const primary = input.primary === null ? null : this.checkChoice(input.primary);
    if (!Array.isArray(input.fallbacks) || input.fallbacks.length > MAX_FALLBACKS) {
      throw new ModelInputError(`Up to ${MAX_FALLBACKS} fallback models.`);
    }
    const fallbacks = input.fallbacks.map((f) => this.checkChoice(f));
    const temperature = Number(input.temperature);
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 1.5) {
      throw new ModelInputError("Temperature goes from 0 to 1.5.");
    }
    const ollamaContext = Number(input.ollamaContext ?? this.settings.ollamaContext);
    if (!Number.isInteger(ollamaContext) || ollamaContext < 2048 || ollamaContext > 262_144) {
      throw new ModelInputError("The Ollama context is 2048 to 262144 tokens.");
    }
    this.settings = { ...this.settings, primary, fallbacks, temperature, ollamaContext };
    await this.persist();
  }

  get temperature(): number { return this.settings.temperature; }

  /** For Gemini Live dictation: the shell profile's Gemini key first, then the first saved one. */
  geminiKey(): string | null {
    if (this.env?.kind === "gemini") {
      const key = this.keyCache.get(ENV_ID) ?? this.env.apiKey;
      if (key) return key;
    }
    for (const p of this.settings.providers) {
      const key = p.kind === "gemini" ? this.keyCache.get(p.id) : undefined;
      if (key) return key;
    }
    return null;
  }

  // Using models

  /** Primary first, then fallbacks; the shell-profile model when nothing has been chosen. */
  chain(): ModelChoice[] {
    // No primary chosen means the shell-profile model, with the fallbacks still behind it.
    const primary = this.settings.primary ?? (this.env ? { providerId: ENV_ID, model: this.env.model } : null);
    const picked = [primary, ...this.settings.fallbacks]
      .filter((c): c is ModelChoice => c !== null && this.hasProvider(c.providerId));
    const seen = new Set<string>();
    return picked.filter((c) => !seen.has(`${c.providerId}|${c.model}`) && seen.add(`${c.providerId}|${c.model}`));
  }

  connection(c: ModelChoice): Connection {
    if (c.providerId === ENV_ID) {
      if (!this.env) throw new LLMError("setup");
      // JARVIS_OLLAMA_CONTEXT, when set in the shell profile, wins for the shell-profile model.
      const fromProfile = this.env.contextTokens !== DEFAULT_OLLAMA_CONTEXT;
      return { ...this.env, model: c.model, apiKey: this.keyCache.get(ENV_ID) ?? this.env.apiKey,
               contextTokens: fromProfile ? this.env.contextTokens : this.settings.ollamaContext };
    }
    const p = this.settings.providers.find((x) => x.id === c.providerId);
    if (!p) throw new LLMError("setup");
    return { kind: p.kind, baseUrl: p.baseUrl, model: c.model, apiKey: this.keyCache.get(p.id) ?? "",
             contextTokens: this.settings.ollamaContext };
  }

  client(c: ModelChoice): LLM {
    const id = `${c.providerId}|${c.model}`;
    let client = this.clients.get(id);
    if (!client) {
      client = this.factory(this.connection(c));
      this.clients.set(id, client);
    }
    return client;
  }

  isLocal(c: ModelChoice): boolean {
    const { kind, baseUrl } = this.connection(c);
    return kind === "ollama" || (kind === "openai" && isLocal(baseUrl));
  }

  label(c: ModelChoice): string {
    return this.describe(c).label;
  }

  async discover(providerId: string): Promise<string[]> {
    if (!this.hasProvider(providerId)) throw new ModelInputError("That provider no longer exists.");
    const c = this.connection({ providerId, model: "unused" });
    return listModels(c.kind, c.baseUrl, c.apiKey);
  }

  /** One short real request, to prove the key, the address and the model all work. */
  async test(providerId: string, model: unknown) {
    const choice = { providerId, model: checkModelName(model) };
    if (!this.hasProvider(providerId)) throw new ModelInputError("That provider no longer exists.");
    const started = Date.now();
    const reply = await this.factory(this.connection(choice)).generate({
      system: "You are a connection test.", turns: [{ role: "user", text: "Reply with the single word OK." }],
      json: false, maxTokens: 50, timeoutMs: 60_000, temperature: 0,
    });
    return { latencyMs: Date.now() - started, reply: reply.trim().slice(0, 80) };
  }
}

/** The LLM the planner and the summaries call: the chosen model, then each fallback in turn. */
export class ModelRouter implements LLM {
  constructor(private models: ModelService) {}

  get name(): string {
    const first = this.models.chain()[0];
    return first ? this.models.label(first) : "";
  }

  async generate(o: Parameters<LLM["generate"]>[0]): Promise<string> {
    const chain = this.models.chain();
    if (chain.length === 0) throw new LLMError("setup");
    // One deadline for the whole chain, the same one core waits for, so a fallback that answers
    // late is not thrown away.
    const longest = Math.max(o.timeoutMs, o.json ? LOCAL_PLAN_MS : LOCAL_SUMMARY_MS);
    const deadline = Date.now() + longest;
    let failure = new LLMError("setup");
    for (const choice of chain) {
      const left = deadline - Date.now();
      if (left < MIN_ATTEMPT_MS) break;
      try {
        // A model on this Mac may first have to load from disk, and reads a long transcript slowly.
        const own = this.models.isLocal(choice) ? longest : o.timeoutMs;
        const timeoutMs = Math.min(own, left);
        return await this.models.client(choice).generate({ ...o, timeoutMs, temperature: this.models.temperature });
      } catch (error) {
        failure = error instanceof LLMError ? error : new LLMError("upstream");
      }
    }
    throw failure;
  }
}
