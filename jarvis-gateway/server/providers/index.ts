import type { LLM } from "../llm.ts";
import { ANTHROPIC_DEFAULT_MODEL, AnthropicLLM } from "./anthropic.ts";
import { GEMINI_DEFAULT_MODEL, GeminiLLM } from "./gemini.ts";
import { OLLAMA_BASE_URL, OllamaLLM } from "./ollama.ts";
import { OPENAI_BASE_URL, OpenAICompatibleLLM } from "./openai.ts";
import { type Kind, KINDS } from "./catalog.ts";

export const PROVIDERS = KINDS;
export type Provider = Kind;

/** A setting is missing or wrong: the gateway prints this and stops instead of starting
 * with a model that will never answer. */
export class ProviderSetupError extends Error {}

type Env = Record<string, string | undefined>;

const read = (env: Env, name: string) => (env[name] ?? "").trim();

/** Which provider runs, from JARVIS_LLM_PROVIDER, or else the first provider key that is set.
 * Gemini comes first so an existing GEMINI_API_KEY setup keeps working unchanged. */
export function chooseProvider(env: Env): Provider | null {
  const named = read(env, "JARVIS_LLM_PROVIDER").toLowerCase();
  if (named === "none" || named === "off") return null;
  if (named) {
    if (!(PROVIDERS as readonly string[]).includes(named)) {
      throw new ProviderSetupError(`JARVIS_LLM_PROVIDER must be one of ${PROVIDERS.join(", ")} or none, not "${named}".`);
    }
    return named as Provider;
  }
  if (read(env, "GEMINI_API_KEY")) return "gemini";
  if (read(env, "ANTHROPIC_API_KEY")) return "anthropic";
  if (read(env, "OPENAI_API_KEY")) return "openai";
  return null;
}

/** Everything needed to build one model client. */
export interface Connection {
  kind: Kind;
  model: string;
  baseUrl: string;
  apiKey: string;
  contextTokens: number;
}

export const DEFAULT_OLLAMA_CONTEXT = 16_384;

export function createLLM(c: Connection): LLM {
  switch (c.kind) {
    case "gemini": return new GeminiLLM(c.apiKey, c.model);
    case "anthropic": return new AnthropicLLM(c.apiKey, c.model);
    case "openai": return new OpenAICompatibleLLM(c.baseUrl, c.model, c.apiKey);
    case "ollama": return new OllamaLLM(c.baseUrl, c.model, c.contextTokens);
  }
}

/** The model set up in the shell profile, as before the Models page existed. */
export function environmentConnection(env: Env = process.env): Connection | null {
  const provider = chooseProvider(env);
  if (!provider) return null;
  const model = read(env, "JARVIS_LLM_MODEL");
  const baseUrl = read(env, "JARVIS_LLM_BASE_URL");
  const genericKey = read(env, "JARVIS_LLM_API_KEY");
  const need = (value: string, what: string) => {
    if (!value) throw new ProviderSetupError(`${provider} needs ${what}.`);
    return value;
  };
  const base = { kind: provider, contextTokens: DEFAULT_OLLAMA_CONTEXT };

  switch (provider) {
    case "gemini":
      return { ...base, baseUrl: "", model: model || GEMINI_DEFAULT_MODEL,
               apiKey: need(genericKey || read(env, "GEMINI_API_KEY"), "GEMINI_API_KEY") };
    case "anthropic":
      return { ...base, baseUrl: "", model: model || ANTHROPIC_DEFAULT_MODEL,
               apiKey: need(genericKey || read(env, "ANTHROPIC_API_KEY"), "ANTHROPIC_API_KEY") };
    case "openai": {
      const url = checkedUrl(baseUrl || OPENAI_BASE_URL);
      const key = genericKey || read(env, "OPENAI_API_KEY");
      // A local server needs no key; a hosted one always does.
      if (!key && !isLocal(url)) need(key, "OPENAI_API_KEY or JARVIS_LLM_API_KEY");
      return { ...base, baseUrl: url, apiKey: key,
               model: need(model, "JARVIS_LLM_MODEL (for example gpt-5-mini)") };
    }
    case "ollama": {
      const context = Number(read(env, "JARVIS_OLLAMA_CONTEXT") || DEFAULT_OLLAMA_CONTEXT);
      if (!Number.isInteger(context) || context < 2048) {
        throw new ProviderSetupError("JARVIS_OLLAMA_CONTEXT must be a whole number of tokens, at least 2048.");
      }
      return { ...base, contextTokens: context, baseUrl: checkedUrl(baseUrl || OLLAMA_BASE_URL), apiKey: "",
               model: need(model, "JARVIS_LLM_MODEL, a model you have pulled (ollama list)") };
    }
  }
}

export function llmFromEnvironment(env: Env = process.env): LLM | null {
  const connection = environmentConnection(env);
  return connection ? createLLM(connection) : null;
}

export function checkedUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ProviderSetupError(`The base URL is not a URL: "${value}".`);
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal(value))) {
    // A key sent over plain HTTP to another machine can be read on the way.
    throw new ProviderSetupError("The base URL must use https unless it is on this Mac.");
  }
  return value;
}

export function isLocal(value: string): boolean {
  const host = new URL(value).hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}
