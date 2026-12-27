import Anthropic from "@anthropic-ai/sdk";
import { failKind, type LLM, LLMError } from "../llm.ts";

export const ANTHROPIC_DEFAULT_MODEL = "claude-opus-5-5";

// Server-side fallbacks re-run a refused request on another model; only these accept them.
const FALLBACK_MODELS = new Set(["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5",
                                 "claude-opus-5", "claude-sonnet-5-5"]);
// Effort is a 400 on these older models.
const NO_EFFORT = /^claude-(3|haiku-4|sonnet-4-5|opus-4-[015]\b)/;

export class AnthropicLLM implements LLM {
  readonly name: string;
  private client: Anthropic;

  constructor(apiKey: string, private model = ANTHROPIC_DEFAULT_MODEL) {
    this.client = new Anthropic({ apiKey, maxRetries: 0 });
    this.name = `Claude ${model}`;
  }

  async generate(o: Parameters<LLM["generate"]>[0]): Promise<string> {
    let response: Anthropic.Beta.BetaMessage;
    try {
      response = await this.client.beta.messages.create({
        model: this.model,
        // Thinking is always on for current models and counts against this limit; the prompts,
        // not this cap, keep replies short. No temperature: current models reject it.
        max_tokens: 16_000,
        system: o.system,
        messages: o.turns.map((t) => ({ role: t.role === "model" ? "assistant" : "user", content: t.text })),
        // Planning and note-taking are short, simple jobs where waiting is the cost that matters.
        ...(NO_EFFORT.test(this.model) ? {} : { output_config: { effort: "low" as const } }),
        ...(FALLBACK_MODELS.has(this.model)
          ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      }, { timeout: o.timeoutMs });
    } catch (error) {
      if (error instanceof Anthropic.APIError && typeof error.status === "number") {
        throw new LLMError(failKind(error.status));
      }
      throw new LLMError("upstream");
    }
    if (response.stop_reason === "refusal") throw new LLMError("bad");
    return response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
  }
}
