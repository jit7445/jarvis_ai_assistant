import express, { type Response } from "express";
import { config } from "./config.ts";
import { CoreError } from "./core.ts";
import { LLMError, type LLM, type Page, type Planner, RESEARCH_PROMPT, VIDEO_PROMPT,
         researchRequest, summarise, videoRequest } from "./llm.ts";
import { DICTATION_DEFAULTS, type DictationSettings } from "./dictation.ts";
import type { History } from "./history.ts";
import type { ModelService } from "./models.ts";
import { dictationRoutes } from "./routes/dictation.ts";
import { modelRoutes } from "./routes/models.ts";
import { speechRoutes } from "./routes/speech.ts";
import { hostGuard, requireOrigin, requireToken } from "./security.ts";
import { isWav, SPEECH_DEFAULTS, type SpeechSettings } from "./speech.ts";
import { WikiError } from "./wiki.ts";
import { firstVideo, YoutubeError, type Audio } from "./youtube.ts";

export interface Deps {
  core: (path: string, init?: { body?: unknown; timeoutMs?: number }) => Promise<any>;
  planner: Planner | null;
  llm: LLM | null;
  search: (topic: string) => Promise<Page[]>;
  download: (url: string) => Promise<Audio>;
  firstVideo?: (query: string) => Promise<{ id: string; title: string }>;
  history: History;
  /** The Models page; absent in tests that do not need it. */
  models?: ModelService;
  /** The live typing engine; absent in tests that do not need it. */
  dictation?: DictationSettings;
  /** The engine for spoken commands; absent in tests that do not need it. */
  speech?: SpeechSettings;
  /** Shown on the Settings page. */
  dataDir?: string;
  broadcast: (message: object) => void;
}

const MAX_TEXT = 2000;
const MAX_TRANSCRIPT = 200_000;

function llmFailed(res: Response, error: unknown) {
  const kind = error instanceof LLMError ? error.kind : "upstream";
  const status = { busy: 429, setup: 503, upstream: 502, bad: 502 }[kind];
  return res.status(status).json({ error: kind });
}

function text(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim() && value.length <= max ? value.trim() : null;
}

export function createApp(deps: Deps) {
  const app = express();
  app.disable("x-powered-by");
  app.use(hostGuard);
  app.use(express.json({ limit: "2mb" }));
  // A router with nothing chosen has no name: no model is set up yet.
  const ready = () => Boolean(deps.llm?.name);
  if (deps.models) app.use("/api/models", modelRoutes(deps.models));
  if (deps.dictation) app.use("/api/dictation", dictationRoutes(deps.dictation));
  if (deps.speech) app.use("/api/speech", speechRoutes(deps.speech));
  // What this Mac can do, for the Integrations and Settings pages. Core's planner prompt stays out.
  app.get("/api/about", async (_req, res) => {
    let abilities: unknown = null;
    try {
      const { tools, apps } = await deps.core("/tools", { timeoutMs: 2000 });
      abilities = { tools, apps };
    } catch { abilities = null; }
    res.json({ dataDir: deps.dataDir ?? null, port: config.port, abilities });
  });
  // Never let an unknown API address fall through to the page's HTML in development.
  app.use("/api", (_req, res) => res.status(404).json({ error: "not found" }));

  // Called by jarvis-core only: everything that needs the internet or a language model.
  app.post("/plan", requireToken, async (req, res) => {
    const sentence = text(req.body?.text, MAX_TEXT);
    if (!sentence) return res.status(422).json({ error: "text" });
    if (!deps.planner || !ready()) return res.status(503).json({ error: "no language model" });
    try {
      res.json({ proposal: await deps.planner.propose(sentence, text(req.body?.context, 200) || undefined) });
    } catch (error) {
      llmFailed(res, error);
    }
  });

  app.get("/dictation-settings", requireToken, (_req, res) => {
    res.json({ engine: (deps.dictation?.current ?? DICTATION_DEFAULTS).engine });
  });

  app.get("/speech-settings", requireToken, (_req, res) => {
    res.json({ engine: (deps.speech?.current ?? SPEECH_DEFAULTS).engine });
  });

  app.post("/transcribe", requireToken, express.raw({ type: "audio/wav", limit: "4mb" }), async (req, res) => {
    if (!isWav(req.body)) return res.status(422).json({ error: "audio" });
    // Commands or live typing may each use the speech model; neither on means no audio leaves.
    const wanted = deps.speech?.current.engine === "model" || deps.dictation?.current.engine === "model";
    if (!deps.speech || !wanted) return res.status(409).json({ error: "off" });
    try {
      res.json({ text: await deps.speech.transcribe(req.body) });
    } catch (error) {
      llmFailed(res, error);
    }
  });

  app.post("/research", requireToken, async (req, res) => {
    const topic = text(req.body?.topic, 200);
    if (!topic) return res.status(422).json({ error: "topic" });
    if (!deps.llm || !ready()) return res.status(503).json({ error: "no language model" });
    let pages: Page[];
    try {
      pages = await deps.search(topic);
    } catch (error) {
      return res.status(error instanceof WikiError ? 502 : 500).json({ error: "wikipedia" });
    }
    if (!pages.length) return res.status(404).json({ error: "nothing found" });
    try {
      const summary = await summarise(deps.llm, RESEARCH_PROMPT, researchRequest(topic, pages), 800);
      res.json({ summary, sources: pages.map(({ title, url }) => ({ title, url })) });
    } catch (error) {
      llmFailed(res, error);
    }
  });

  app.post("/summarise", requireToken, async (req, res) => {
    const title = text(req.body?.title, 300), transcript = text(req.body?.transcript, MAX_TRANSCRIPT);
    if (req.body?.kind !== "video" || !title || !transcript) return res.status(422).json({ error: "input" });
    if (!deps.llm || !ready()) return res.status(503).json({ error: "no language model" });
    try {
      res.json({ summary: await summarise(deps.llm, VIDEO_PROMPT, videoRequest(title, transcript), 1500) });
    } catch (error) {
      llmFailed(res, error);
    }
  });

  app.post("/youtube-audio", requireToken, async (req, res) => {
    try {
      const audio = await deps.download(req.body?.url);
      res.set("x-title", encodeURIComponent(audio.title.slice(0, 200))).type(audio.type).send(audio.bytes);
    } catch (error) {
      res.status(error instanceof YoutubeError && error.kind === "toolong" ? 413 : 502).json({ error: "youtube" });
    }
  });

  app.post("/youtube-first", requireToken, async (req, res) => {
    const raw = req.body?.query;
    const query = typeof raw === "string" ? raw.trim() : "";
    if (!query || query.length > 200) return res.status(422).json({ error: "query" });
    try {
      const { id, title } = await (deps.firstVideo ?? firstVideo)(query);
      res.json({ id, title });
    } catch {
      res.status(502).json({ error: "youtube" });
    }
  });

  app.post("/events", requireToken, (req, res) => {
    const { state, text: said } = req.body ?? {};
    if (typeof state !== "string" || typeof said !== "string") return res.status(422).end();
    deps.broadcast({ type: "state", ...deps.history.add(state, said) });
    res.status(204).end();
  });

  // The browser UI, served from this same origin.
  app.get("/status", async (_req, res) => {
    let core: unknown = null;
    try { core = await deps.core("/health", { timeoutMs: 2000 }); } catch { core = null; }
    res.json({ core, llm: deps.llm?.name || null });
  });

  app.get("/history", (_req, res) => res.json(deps.history.list()));

  app.post("/command", requireOrigin, async (req, res) => {
    const sentence = text(req.body?.text, MAX_TEXT);
    if (!sentence) return res.status(422).json({ error: "text" });
    deps.broadcast({ type: "state", ...deps.history.add("typed", sentence) });
    try {
      const { reply } = await deps.core("/command", { body: { text: sentence }, timeoutMs: 600_000 });
      res.json({ reply });
    } catch (error) {
      const down = error instanceof CoreError && error.status === 503;
      res.status(502).json({ reply: down ? "Jarvis core isn't running." : "Jarvis core refused that." });
    }
  });

  app.post("/listen", requireOrigin, async (_req, res) => {
    try {
      res.json(await deps.core("/listen", { body: {}, timeoutMs: 3000 }));
    } catch (error) {
      const status = error instanceof CoreError ? error.status : 503;
      res.status(status === 409 ? 409 : 502).json({ error: status === 409 ? "busy" : "core" });
    }
  });

  return app;
}

export { config };
