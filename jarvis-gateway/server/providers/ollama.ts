import type { LLM } from "../llm.ts";
import { postJson, trimSlash } from "./http.ts";

export const OLLAMA_BASE_URL = "http://127.0.0.1:11434";

/** Ollama's native API rather than its /v1 one: only this accepts num_ctx, and the default
 * context is too small for the tool list or a video transcript. */
export class OllamaLLM implements LLM {
  readonly name: string;

  constructor(private baseUrl: string, private model: string, private contextTokens: number) {
    this.baseUrl = trimSlash(baseUrl);
    this.name = `Ollama ${model}`;
  }

  async generate(o: Parameters<LLM["generate"]>[0]): Promise<string> {
    const data = await postJson(`${this.baseUrl}/api/chat`, {
      model: this.model,
      messages: [
        { role: "system", content: o.system },
        ...o.turns.map((t) => ({ role: t.role === "model" ? "assistant" : "user", content: t.text })),
      ],
      stream: false,
      ...(o.json ? { format: "json" } : {}),
      options: { temperature: o.temperature, num_predict: o.maxTokens, num_ctx: this.contextTokens },
      // Unloading after Ollama's default 5 minutes makes the next command wait for a reload.
      keep_alive: "30m",
    }, {}, o.timeoutMs);
    const text = data?.message?.content;
    return typeof text === "string" ? text : "";
  }
}
