import http from "node:http";
import path from "node:path";
import express from "express";
import { WebSocketServer } from "ws";
import { createApp } from "./server/app.ts";
import { config, ROOT } from "./server/config.ts";
import { core } from "./server/core.ts";
import { acceptDictation, dictationBridge, DictationSettings } from "./server/dictation.ts";
import { Planner } from "./server/llm.ts";
import { ModelRouter, ModelService } from "./server/models.ts";
import { environmentConnection, ProviderSetupError } from "./server/providers/index.ts";
import { dataDir } from "./server/store/files.ts";
import { SecretStore, SecretStoreError } from "./server/store/secrets.ts";
import { History } from "./server/history.ts";
import { SpeechSettings } from "./server/speech.ts";
import { allowedHosts, sameOrigin } from "./server/security.ts";
import { search } from "./server/wiki.ts";
import { download } from "./server/youtube.ts";

if (!config.token) {
  console.error("JARVIS_CORE_TOKEN is not set. Start both services with scripts/dev.sh.");
  process.exit(1);
}

let envModel: ReturnType<typeof environmentConnection>;
try {
  envModel = environmentConnection();
} catch (error) {
  if (!(error instanceof ProviderSetupError)) throw error;
  console.error(`Language model not set up: ${error.message}`);
  process.exit(1);
}
const dir = dataDir();
const models = new ModelService(dir, new SecretStore(dir), envModel);
try {
  await models.load();
} catch (error) {
  // Start anyway, so the Models page can be used to put things right.
  console.error(`Saved model settings could not be read: ${error instanceof SecretStoreError ? error.message : "unknown error"}`);
}
const dictation = new DictationSettings(dir, models);
try {
  await dictation.load();
} catch {
  console.error("Saved dictation settings could not be read; using the defaults.");
}
const speech = new SpeechSettings(dir, models);
try {
  await speech.load();
} catch {
  console.error("Saved speech settings could not be read; using the defaults.");
}
const llm = new ModelRouter(models);
let prompt: string | null = null;
// The tool list and its prompt come from core, the single source of truth for what exists.
const systemPrompt = async () => (prompt ??= (await core("/tools")).prompt as string);
const sockets = new Set<import("ws").WebSocket>();
const history = new History();

const app = createApp({
  core, history, search, download, llm, models, dictation, speech, dataDir: dir,
  planner: new Planner(llm, systemPrompt),
  broadcast: (message) => {
    const data = JSON.stringify(message);
    for (const socket of sockets) socket.send(data);
  },
});

const server = http.createServer(app);
const live = new WebSocketServer({ noServer: true });
// Above the bridge's own 64 KiB audio cap, so an oversized frame is dropped rather than ending the stream.
const dictationSockets = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
const bridge = dictationBridge({ settings: dictation });
server.on("upgrade", (req, socket, head) => {
  if (req.url === "/dictation-stream") {
    if (!acceptDictation(req.headers)) {
      socket.destroy();
      return;
    }
    dictationSockets.handleUpgrade(req, socket, head, bridge);
    return;
  }
  if (req.url !== "/live") return;  // Vite's own reload channel handles its path
  if (!allowedHosts().has(req.headers.host ?? "") || !sameOrigin(req.headers.origin)) {
    socket.destroy();
    return;
  }
  live.handleUpgrade(req, socket, head, (ws) => {
    sockets.add(ws);
    ws.on("close", () => sockets.delete(ws));
  });
});

if (process.env.NODE_ENV === "production") {
  const dist = path.join(ROOT, "dist");
  app.use(express.static(dist));
  app.get("*", (_req, res) => res.sendFile(path.join(dist, "index.html")));
} else {
  const { createServer } = await import("vite");
  const vite = await createServer({ server: { middlewareMode: true, ws: { server } }, appType: "spa" });
  app.use(vite.middlewares);
}

server.listen(config.port, config.host, () => {
  console.log(`Gateway on http://${config.host}:${config.port} (language model: ${llm.name || "none yet, add one on the Models page"})`);
});
