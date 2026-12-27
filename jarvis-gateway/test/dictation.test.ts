import "./helpers.ts";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { LiveConnectParameters, LiveSendRealtimeInputParameters, LiveServerMessage } from "@google/genai";
import { WebSocket, WebSocketServer } from "ws";
import { createApp, type Deps } from "../server/app.ts";
import { config } from "../server/config.ts";
import { acceptDictation, DICTATION_DEFAULTS, dictationBridge, DictationSettings,
         type LiveConnect } from "../server/dictation.ts";
import { History } from "../server/history.ts";
import { ModelInputError } from "../server/models.ts";

const tempDir = () => mkdtemp(path.join(os.tmpdir(), "jarvis-dictation-"));
const KEY = "gemini-key-abcd1234";

async function settings(key: string | null = KEY, dir?: string) {
  dir ??= await tempDir();
  const s = new DictationSettings(dir, { geminiKey: () => key });
  await s.load();
  return { dir, s };
}

describe("dictation settings", () => {
  it("defaults to Whisper", async () => {
    const { s } = await settings(null);
    assert.deepEqual(s.current, DICTATION_DEFAULTS);
    assert.deepEqual(s.view(), { engine: "whisper", geminiModel: "gemini-live-2.5-flash-preview", geminiKey: false });
  });

  it("refuses an unknown engine or a bad model name", async () => {
    const { s } = await settings();
    await assert.rejects(s.update({ engine: "siri" }), ModelInputError);
    await assert.rejects(s.update({}), ModelInputError);
    await assert.rejects(s.update({ engine: "gemini", geminiModel: "no spaces allowed" }), ModelInputError);
    await assert.rejects(s.update({ engine: "gemini", geminiModel: "x".repeat(201) }), ModelInputError);
    assert.deepEqual(s.current, DICTATION_DEFAULTS);
  });

  it("is saved next to the model settings without clobbering them, and read back", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "gateway-settings.json");
    await writeFile(file, JSON.stringify({ models: { providers: [], temperature: 0.5 } }));
    const { s } = await settings(KEY, dir);
    assert.deepEqual(await s.update({ engine: "gemini", geminiModel: "models/gemini-live-x" }),
                     { engine: "gemini", geminiModel: "models/gemini-live-x", geminiKey: true });
    await s.update({ engine: "apple" });
    const saved = JSON.parse(await readFile(file, "utf8"));
    assert.deepEqual(saved.models, { providers: [], temperature: 0.5 });
    assert.deepEqual(saved.dictation, { engine: "apple", geminiModel: "models/gemini-live-x" });
    const { s: reloaded } = await settings(KEY, dir);
    assert.deepEqual(reloaded.current, { engine: "apple", geminiModel: "models/gemini-live-x" });
  });

  it("a broken saved value falls back to the default", async () => {
    const dir = await tempDir();
    await writeFile(path.join(dir, "gateway-settings.json"), JSON.stringify({ dictation: { engine: "siri", geminiModel: "a b" } }));
    const { s } = await settings(KEY, dir);
    assert.deepEqual(s.current, DICTATION_DEFAULTS);
  });
});

describe("dictation routes", () => {
  const PORT = 4397;
  const HOST = `127.0.0.1:${config.port}`;
  const ORIGIN = `http://127.0.0.1:${config.port}`;
  let server: http.Server;
  let dictation: DictationSettings;

  before(async () => {
    ({ s: dictation } = await settings());
    const deps: Deps = {
      core: async () => ({}), planner: null, llm: null, search: async () => [],
      download: async () => { throw new Error("unused"); }, history: new History(3),
      broadcast: () => {}, dictation,
    };
    server = createApp(deps).listen(PORT, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
  });
  after(() => server.close());

  function call(method: string, url: string, body?: object, headers: Record<string, string> = {}) {
    const data = body && JSON.stringify(body);
    return new Promise<{ status: number; json: any }>((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port: PORT, path: url, method,
        headers: { host: HOST, "content-type": "application/json", ...headers } }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(Buffer.concat(chunks).toString() || "null") }));
      });
      req.on("error", reject);
      req.end(data);
    });
  }

  it("the page reads and changes the engine", async () => {
    assert.deepEqual((await call("GET", "/api/dictation")).json,
                     { engine: "whisper", geminiModel: DICTATION_DEFAULTS.geminiModel, geminiKey: true });
    const r = await call("PUT", "/api/dictation", { engine: "gemini" }, { origin: ORIGIN });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { engine: "gemini", geminiModel: DICTATION_DEFAULTS.geminiModel, geminiKey: true });
  });

  it("says why when the input is wrong", async () => {
    const r = await call("PUT", "/api/dictation", { engine: "siri" }, { origin: ORIGIN });
    assert.equal(r.status, 422);
    assert.equal(typeof r.json.error, "string");
  });

  it("another site cannot change it", async () => {
    assert.equal((await call("PUT", "/api/dictation", { engine: "apple" }, { origin: "https://evil.example.com" })).status, 403);
    assert.equal((await call("PUT", "/api/dictation", { engine: "apple" })).status, 403);
  });

  it("core reads the engine with its token, and only with it", async () => {
    assert.equal((await call("GET", "/dictation-settings")).status, 401);
    assert.equal((await call("GET", "/dictation-settings", undefined, { "x-jarvis-token": "wrong" })).status, 401);
    const r = await call("GET", "/dictation-settings", undefined, { "x-jarvis-token": "test-token" });
    assert.deepEqual(r.json, { engine: dictation.current.engine });
  });
});

describe("dictation stream handshake", () => {
  const host = `127.0.0.1:${config.port}`;
  it("only core: right host, its token, and no Origin", () => {
    assert.equal(acceptDictation({ host, "x-jarvis-token": "test-token" }), true);
    assert.equal(acceptDictation({ host, "x-jarvis-token": "test-token", origin: `http://${host}` }), false);
    assert.equal(acceptDictation({ host, "x-jarvis-token": "wrong" }), false);
    assert.equal(acceptDictation({ host }), false);
    assert.equal(acceptDictation({ host: "evil.example.com", "x-jarvis-token": "test-token" }), false);
  });
});

/** Stands in for Gemini Live: records what it was sent, and lets a test speak for it. */
class FakeLive {
  params: LiveConnectParameters | null = null;
  apiKey = "";
  sent: LiveSendRealtimeInputParameters[] = [];
  closed = false;
  fail = false;
  connect: LiveConnect = async (apiKey, params) => {
    if (this.fail) throw new Error("refused");
    this.apiKey = apiKey;
    this.params = params;
    return { sendRealtimeInput: (p) => { this.sent.push(p); }, close: () => { this.closed = true; } };
  };
  say(message: LiveServerMessage) { this.params!.callbacks.onmessage(message); }
}

const piece = (text: string, finished = false) => ({ serverContent: { inputTranscription: { text, finished } } }) as LiveServerMessage;

async function stream(s: DictationSettings, live: FakeLive, endWaitMs = 100) {
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise((r) => wss.once("listening", r));
  wss.on("connection", dictationBridge({ settings: s, connect: live.connect, endWaitMs }));
  const open = () => {
    const ws = new WebSocket(`ws://127.0.0.1:${(wss.address() as AddressInfo).port}`);
    const messages: any[] = [];
    const waiters: (() => void)[] = [];
    ws.on("message", (data) => {
      messages.push(JSON.parse(data.toString()));
      waiters.splice(0).forEach((w) => w());
    });
    const closed = new Promise<void>((r) => ws.on("close", () => r()));
    const next = async (count: number) => {
      while (messages.length < count) await new Promise<void>((r) => waiters.push(r));
      return messages.slice(0, count);
    };
    return { ws, messages, next, closed };
  };
  return { open, stop: () => wss.close() };
}

describe("dictation bridge", () => {
  it("refuses when Gemini is not the engine", async () => {
    const { s } = await settings();
    const live = new FakeLive();
    const { open, stop } = await stream(s, live);
    const c = open();
    await c.closed;
    assert.deepEqual(c.messages, [{ error: "off" }]);
    assert.equal(live.params, null);
    stop();
  });

  it("refuses without a Gemini key", async () => {
    const { s } = await settings(null);
    await s.update({ engine: "gemini" });
    const { open, stop } = await stream(s, new FakeLive());
    const c = open();
    await c.closed;
    assert.deepEqual(c.messages, [{ error: "no key" }]);
    stop();
  });

  it("forwards audio, accumulates partials, finalises, and flushes on end", async () => {
    const { s } = await settings();
    await s.update({ engine: "gemini", geminiModel: "gemini-live-test" });
    const live = new FakeLive();
    const { open, stop } = await stream(s, live);
    const c = open();
    assert.deepEqual(await c.next(1), [{ ready: "" }]);
    assert.equal(live.apiKey, KEY);
    assert.equal(live.params!.model, "gemini-live-test");
    assert.deepEqual(live.params!.config!.inputAudioTranscription, {});

    c.ws.send(Buffer.from([1, 0, 2, 0]));
    c.ws.send(Buffer.alloc(64 * 1024 + 2));
    live.say(piece("Hello"));
    live.say(piece(" world", true));
    live.say(piece("Again"));
    live.say({ serverContent: { turnComplete: true } } as LiveServerMessage);
    live.say(piece("last bit"));
    await c.next(6);

    c.ws.send(JSON.stringify({ end: true }));
    await c.closed;
    assert.deepEqual(c.messages, [
      { ready: "" },
      { partial: "Hello" }, { partial: "Hello world" }, { final: "Hello world" },
      { partial: "Again" }, { final: "Again" },
      { partial: "last bit" }, { final: "last bit" },
    ]);
    assert.deepEqual(live.sent, [
      { audio: { data: Buffer.from([1, 0, 2, 0]).toString("base64"), mimeType: "audio/pcm;rate=16000" } },
      { audioStreamEnd: true },
    ]);
    assert.equal(live.closed, true);
    stop();
  });

  it("a transcription model's own reply is the transcript", async () => {
    const { s } = await settings();
    await s.update({ engine: "gemini", geminiModel: "gemini-3.5-transcribe" });
    const live = new FakeLive();
    const { open, stop } = await stream(s, live);
    const c = open();
    await c.next(1);
    assert.equal(live.params!.config!.inputAudioTranscription, undefined);
    assert.equal(live.params!.config!.systemInstruction, undefined);
    live.say({ serverContent: { modelTurn: { parts: [{ text: "Play Honey" }] } } } as LiveServerMessage);
    live.say({ serverContent: { modelTurn: { parts: [{ text: " Singh song." }] }, turnComplete: true } } as LiveServerMessage);
    assert.deepEqual(await c.next(4), [{ ready: "" }, { partial: "Play Honey" }, { partial: "Play Honey Singh song." },
                                       { final: "Play Honey Singh song." }]);
    c.ws.close();
    stop();
  });

  it("an ordinary Live model's replies are never typed", async () => {
    const { s } = await settings();
    await s.update({ engine: "gemini", geminiModel: "gemini-live-1" });
    const live = new FakeLive();
    const { open, stop } = await stream(s, live);
    const c = open();
    await c.next(1);
    live.say({ serverContent: { modelTurn: { parts: [{ text: "Sure, I can help!" }] } } } as LiveServerMessage);
    live.say(piece("hello", true));
    assert.deepEqual(await c.next(3), [{ ready: "" }, { partial: "hello" }, { final: "hello" }]);
    c.ws.close();
    stop();
  });

  it("end waits for a last transcription before closing", async () => {
    const { s } = await settings();
    await s.update({ engine: "gemini" });
    const live = new FakeLive();
    const { open, stop } = await stream(s, live, 5000);
    const c = open();
    await c.next(1);
    c.ws.send(JSON.stringify({ end: true }));
    while (!live.sent.length) await new Promise((r) => setTimeout(r, 5));
    live.say(piece("done", true));
    await c.closed;
    assert.deepEqual(c.messages, [{ ready: "" }, { partial: "done" }, { final: "done" }]);
    stop();
  });

  it("a Gemini failure is reported and closes the stream; then a new one may start", async () => {
    const { s } = await settings();
    await s.update({ engine: "gemini" });
    const live = new FakeLive();
    const { open, stop } = await stream(s, live);
    const c = open();
    await c.next(1);
    live.params!.callbacks.onerror!({} as ErrorEvent);
    await c.closed;
    assert.deepEqual(c.messages, [{ ready: "" }, { error: "gemini" }]);
    assert.equal(live.closed, true);

    live.fail = true;
    const d = open();
    await d.closed;
    assert.deepEqual(d.messages, [{ error: "gemini" }]);
    stop();
  });

  it("only one stream at a time, and core leaving closes Gemini", async () => {
    const { s } = await settings();
    await s.update({ engine: "gemini" });
    const live = new FakeLive();
    const { open, stop } = await stream(s, live);
    const first = open();
    await first.next(1);
    const second = open();
    await second.closed;
    assert.deepEqual(second.messages, [{ error: "busy" }]);
    first.ws.close();
    await first.closed;
    while (!live.closed) await new Promise((r) => setTimeout(r, 5));
    stop();
  });
});
