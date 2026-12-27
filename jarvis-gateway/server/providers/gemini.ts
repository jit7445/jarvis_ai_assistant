import { ApiError, GoogleGenAI } from "@google/genai";
import { failKind, type LLM, LLMError } from "../llm.ts";

export const GEMINI_DEFAULT_MODEL = "gemini-3.5-flash-lite";

export class GeminiLLM implements LLM {
  readonly name: string;
  private ai: GoogleGenAI;

  constructor(apiKey: string, private model = GEMINI_DEFAULT_MODEL) {
    this.ai = new GoogleGenAI({ apiKey });
    this.name = `Gemini ${model}`;
  }

  async generate(o: Parameters<LLM["generate"]>[0]): Promise<string> {
    try {
      const response = await this.ai.models.generateContent({
        model: this.model,
        contents: o.turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
        config: {
          systemInstruction: o.system,
          responseMimeType: o.json ? "application/json" : "text/plain",
          temperature: o.temperature,
          maxOutputTokens: o.maxTokens,
          // Gemini rejects deadlines under 10 s. One attempt: a voice reply that waits through
          // retries is worse than a quick "no".
          httpOptions: { timeout: Math.max(o.timeoutMs, 10_000), retryOptions: { attempts: 1 } },
        },
      });
      return response.text ?? "";
    } catch (error) {
      throw new LLMError(error instanceof ApiError ? failKind(error.status) : "upstream");
    }
  }
}
