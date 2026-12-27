import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function seconds(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export const config = {
  host: "127.0.0.1",
  port: Number(process.env.JARVIS_GATEWAY_PORT ?? 4300),
  corePort: Number(process.env.JARVIS_CORE_PORT ?? 8765),
  token: (process.env.JARVIS_CORE_TOKEN ?? "").trim(),
  tokenHeader: "x-jarvis-token",
  // scripts/dev.sh exports both, longer for a local model, and core waits a little past them.
  planTimeoutMs: seconds("JARVIS_PLAN_TIMEOUT_SECONDS", 15) * 1000,
  summaryTimeoutMs: seconds("JARVIS_SUMMARY_TIMEOUT_SECONDS", 90) * 1000,
  chatTurns: 6,
  chatMemoryMs: 5 * 60_000,
  wikiApi: "https://en.wikipedia.org/w/api.php",
  wikiPagePrefix: "https://en.wikipedia.org/wiki/",
  // Wikimedia answers 403 unless the agent carries a contact URL in this form.
  userAgent: "jarvis-gateway/0.1 (https://github.com/jit7445/jarvis_ai_assistant)",
  wikiSources: 2,
  wikiPageChars: 6000,
  wikiTimeoutMs: 10_000,
  ytDlp: process.env.YT_DLP ?? "yt-dlp",
  maxVideoSeconds: 90 * 60,
  maxDownloadBytes: 300 * 1024 * 1024,
  downloadTimeoutMs: 10 * 60_000,
  // Downloads land here and nowhere else: the gateway's own folder.
  tmpDir: path.join(ROOT, "tmp"),
  historySize: 100,
};
