import Anthropic from "@anthropic-ai/sdk";
import { ApiError, GoogleGenAI } from "@google/genai";
import { failKind, LLMError } from "../llm.ts";
import type { Kind } from "./catalog.ts";
import { trimSlash } from "./http.ts";

const TIMEOUT_MS = 10_000;
const MAX_MODELS = 500;
// OpenAI-compatible /models lists everything a key can use; these can never answer a chat.
const NOT_CHAT = /embed|tts|whisper|dall-e|davinci|babbage|moderation|image|audio|realtime|transcribe|rerank|search|guard/i;

async function getJson(url: string, headers: Record<string, string>): Promise<any> {
  let response: Response;
  try {
    response = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" });
  } catch {
    throw new LLMError("upstream");
  }
  if (!response.ok) throw new LLMError(failKind(response.status));
  try {
    return await response.json();
  } catch {
    throw new LLMError("bad");
  }
}

const names = (values: unknown[]): string[] =>
  [...new Set(values.filter((v): v is string => typeof v === "string" && v.length > 0 && v.length < 200))]
    .sort((a, b) => a.localeCompare(b)).slice(0, MAX_MODELS);

/** The models a provider offers this key, for the model pickers. */
export async function listModels(kind: Kind, baseUrl: string, apiKey: string): Promise<string[]> {
  switch (kind) {
    case "ollama": {
      const data = await getJson(`${trimSlash(baseUrl)}/api/tags`, {});
      return names((data?.models ?? []).map((m: any) => m?.name));
    }
    case "openai": {
      const data = await getJson(`${trimSlash(baseUrl)}/models`, apiKey ? { authorization: `Bearer ${apiKey}` } : {});
      return names((data?.data ?? []).map((m: any) => m?.id)).filter((id) => !NOT_CHAT.test(id));
    }
    case "anthropic": {
      const client = new Anthropic({ apiKey, maxRetries: 0, timeout: TIMEOUT_MS });
      try {
        const found: string[] = [];
        for await (const model of client.models.list({ limit: 100 })) {
          found.push(model.id);
          if (found.length >= MAX_MODELS) break;
        }
        return names(found);
      } catch (error) {
        throw new LLMError(error instanceof Anthropic.APIError && typeof error.status === "number"
          ? failKind(error.status) : "upstream");
      }
    }
    case "gemini": {
      const ai = new GoogleGenAI({ apiKey });
      try {
        const found: string[] = [];
        const pager = await ai.models.list({ config: { pageSize: 100, httpOptions: { timeout: TIMEOUT_MS } } });
        for await (const model of pager) {
          if (model.supportedActions && !model.supportedActions.includes("generateContent")) continue;
          if (model.name) found.push(model.name.replace(/^models\//, ""));
          if (found.length >= MAX_MODELS) break;
        }
        return names(found);
      } catch (error) {
        throw new LLMError(error instanceof ApiError ? failKind(error.status) : "upstream");
      }
    }
  }
}
