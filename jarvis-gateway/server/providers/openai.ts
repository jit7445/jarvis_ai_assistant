import type { LLM } from "../llm.ts";
import { postJson, trimSlash } from "./http.ts";

export const OPENAI_BASE_URL = "https://api.openai.com/v1";

/** Any server that speaks OpenAI's chat completions: OpenAI, Groq, OpenRouter, Together, Mistral,
 * DeepSeek, LM Studio, vLLM, llama.cpp's llama-server, or Ollama's /v1. */
export class OpenAICompatibleLLM implements LLM {
  readonly name: string;
  private openai: boolean;

  constructor(private baseUrl: string, private model: string, private apiKey: string) {
    this.baseUrl = trimSlash(baseUrl);
    this.openai = new URL(this.baseUrl).hostname === "api.openai.com";
    this.name = `${this.openai ? "OpenAI" : new URL(this.baseUrl).host} ${model}`;
  }

  async generate(o: Parameters<LLM["generate"]>[0]): Promise<string> {
    const messages = [
      { role: "system", content: o.system },
      ...o.turns.map((t) => ({ role: t.role === "model" ? "assistant" : "user", content: t.text })),
    ];
    // OpenAI's reasoning models refuse max_tokens and any temperature but the default, and spend
    // part of the limit on hidden reasoning; other servers still expect the older field.
    const limits = this.openai
      ? { max_completion_tokens: Math.max(o.maxTokens, 4000) }
      : { max_tokens: o.maxTokens, temperature: o.temperature };
    const data = await postJson(`${this.baseUrl}/chat/completions`, {
      model: this.model, messages, ...limits,
      ...(o.json ? { response_format: { type: "json_object" } } : {}),
    }, this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}, o.timeoutMs);
    const text = data?.choices?.[0]?.message?.content;
    return typeof text === "string" ? text : "";
  }
}
