import { OLLAMA_BASE_URL } from "./ollama.ts";
import { OPENAI_BASE_URL } from "./openai.ts";

export type Kind = "gemini" | "anthropic" | "openai" | "ollama";
export const KINDS: readonly Kind[] = ["gemini", "anthropic", "openai", "ollama"];

/** One entry in the "Add a provider" gallery. Several presets share a kind: every
 * OpenAI-compatible service is the "openai" kind with its own base URL. */
export interface Preset {
  id: string;
  kind: Kind;
  name: string;
  description: string;
  where: "cloud" | "local";
  /** Empty for providers whose SDK knows its own address. */
  baseUrl: string;
  baseUrlEditable: boolean;
  key: "required" | "optional" | "none";
  keyUrl?: string;
  /** Shown as the model field's placeholder when discovery is not possible yet. */
  exampleModel?: string;
}

export const PRESETS: Preset[] = [
  { id: "anthropic", kind: "anthropic", name: "Anthropic Claude", where: "cloud", baseUrl: "", baseUrlEditable: false,
    key: "required", keyUrl: "https://console.anthropic.com/settings/keys", exampleModel: "claude-opus-5-5",
    description: "Claude models through the Anthropic API." },
  { id: "openai", kind: "openai", name: "OpenAI", where: "cloud", baseUrl: OPENAI_BASE_URL, baseUrlEditable: false,
    key: "required", keyUrl: "https://platform.openai.com/api-keys", exampleModel: "gpt-5-mini",
    description: "GPT models through the OpenAI API." },
  { id: "gemini", kind: "gemini", name: "Google Gemini", where: "cloud", baseUrl: "", baseUrlEditable: false,
    key: "required", keyUrl: "https://aistudio.google.com/apikey", exampleModel: "gemini-3.5-flash-lite",
    description: "Gemini models through Google AI Studio. The free tier may use your requests for training." },
  { id: "groq", kind: "openai", name: "Groq", where: "cloud", baseUrl: "https://api.groq.com/openai/v1",
    baseUrlEditable: false, key: "required", keyUrl: "https://console.groq.com/keys",
    description: "Open models on very fast inference hardware." },
  { id: "openrouter", kind: "openai", name: "OpenRouter", where: "cloud", baseUrl: "https://openrouter.ai/api/v1",
    baseUrlEditable: false, key: "required", keyUrl: "https://openrouter.ai/keys",
    description: "One key for hundreds of models from many providers." },
  { id: "together", kind: "openai", name: "Together AI", where: "cloud", baseUrl: "https://api.together.xyz/v1",
    baseUrlEditable: false, key: "required", keyUrl: "https://api.together.ai/settings/api-keys",
    description: "Hosted open-weight models." },
  { id: "mistral", kind: "openai", name: "Mistral", where: "cloud", baseUrl: "https://api.mistral.ai/v1",
    baseUrlEditable: false, key: "required", keyUrl: "https://console.mistral.ai/api-keys",
    description: "Mistral's own models." },
  { id: "deepseek", kind: "openai", name: "DeepSeek", where: "cloud", baseUrl: "https://api.deepseek.com/v1",
    baseUrlEditable: false, key: "required", keyUrl: "https://platform.deepseek.com/api_keys",
    description: "DeepSeek chat and reasoning models." },
  { id: "ollama", kind: "ollama", name: "Ollama", where: "local", baseUrl: OLLAMA_BASE_URL, baseUrlEditable: true,
    key: "none", exampleModel: "llama3.2",
    description: "Models running on this Mac. Nothing you say leaves it." },
  { id: "lmstudio", kind: "openai", name: "LM Studio", where: "local", baseUrl: "http://127.0.0.1:1234/v1",
    baseUrlEditable: true, key: "none",
    description: "LM Studio's local server. Start it from the Developer tab." },
  { id: "llamacpp", kind: "openai", name: "llama.cpp server", where: "local", baseUrl: "http://127.0.0.1:8080/v1",
    baseUrlEditable: true, key: "none", description: "llama-server from llama.cpp." },
  { id: "custom", kind: "openai", name: "Other OpenAI-compatible", where: "cloud", baseUrl: "",
    baseUrlEditable: true, key: "optional",
    description: "Any server that speaks OpenAI's chat completions: vLLM, LocalAI, a company gateway." },
];

export function presetById(id: string): Preset | undefined {
  return PRESETS.find((p) => p.id === id);
}
