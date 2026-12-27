import "./helpers.ts";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { ApiError } from "@google/genai";
import { createApp, type Deps } from "../server/app.ts";
import { config } from "../server/config.ts";
import { History } from "../server/history.ts";
import { ModelInputError } from "../server/models.ts";
import { cleanTranscript, transcribeParts, type GeminiTranscribe, type ModelSource, SPEECH_DEFAULTS,
         SpeechSettings } from "../server/speech.ts";

const tempDir = () => mkdtemp(path.join(os.tmpdir(), "jarvis-speech-"));

const PROVIDERS = [
  { id: "env", label: "Gemini (shell profile)", kind: "gemini", baseUrl: "", apiKey: "gem-key-1234" },
  { id: "groq", label: "Groq", kind: "openai", baseUrl: "https://api.groq.com/openai/v1/", apiKey: "groq-key-5678" },
  { id: "local", label: "LM Studio", kind: "openai", baseUrl: "http://127.0.0.1:1234/v1", apiKey: "" },
  { id: "claude", label: "Claude", kind: "anthropic", baseUrl: "", apiKey: "ant-key" },
  { id: "olla", label: "Ollama", kind: "ollama", baseUrl: "http://127.0.0.1:11434", apiKey: "" },
];

const models: ModelSource = {
  view: () => ({ providers: PROVIDERS.map(({ id, label, kind }) => ({ id, label, kind })) }),
  connection: ({ providerId, model }) => {
    const p = PROVIDERS.find((x) => x.id === providerId)!;
    return { kind: p.kind, baseUrl: p.baseUrl, apiKey: p.apiKey, model };
  },
};

const CAPABLE = [
  { id: "env", label: "Gemini (shell profile)", kind: "gemini" },
  { id: "groq", label: "Groq", kind: "openai" },
  { id: "local", label: "LM Studio", kind: "openai" },
];

class Fakes {
  geminiCalls: { apiKey: string; model: string; wav: Buffer }[] = [];
  geminiReply: string | Error = "hello";
  fetchCalls: { url: string; init: RequestInit }[] = [];
  fetchReply: () => Response = () => Response.json({ text: " open safari " });
  gemini: GeminiTranscribe = async (apiKey, model, wav) => {
    this.geminiCalls.push({ apiKey, model, wav });
    if (this.geminiReply instanceof Error) throw this.geminiReply;
    return this.geminiReply;
  };
  fetch = (async (url: string, init: RequestInit) => {
    this.fetchCalls.push({ url, init });
    return this.fetchReply();
  }) as typeof fetch;
}

async function settings(dir?: string, fakes = new Fakes()) {
  dir ??= await tempDir();
  const s = new SpeechSettings(dir, models, fakes.gemini, fakes.fetch);
  await s.load();
  return { dir, s, fakes };
}

function wav(samples = 100): Buffer {
  const data = Buffer.alloc(samples * 2);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVEfmt ", 8, "latin1");
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(16000, 24);
  head.writeUInt32LE(32000, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36, "latin1");
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

describe("speech settings", () => {
  it("defaults to Whisper and lists only Gemini and OpenAI-compatible providers", async () => {
    const { s } = await settings();
    assert.deepEqual(s.current, SPEECH_DEFAULTS);
    assert.deepEqual(s.view(), { ...SPEECH_DEFAULTS, providers: CAPABLE });
  });

  it("refuses an unknown engine, a provider that cannot take audio, or a bad model name", async () => {
    const { s } = await settings();
    await assert.rejects(s.update({ engine: "siri" }), ModelInputError);
    await assert.rejects(s.update({}), ModelInputError);
    await assert.rejects(s.update({ engine: "model", providerId: "claude", model: "x" }), /Gemini or OpenAI-compatible/);
    await assert.rejects(s.update({ engine: "model", providerId: "gone", model: "x" }), ModelInputError);
    await assert.rejects(s.update({ engine: "model", model: "whisper-1" }), ModelInputError);
    await assert.rejects(s.update({ engine: "model", providerId: "groq" }), /not a model name/);
    await assert.rejects(s.update({ engine: "model", providerId: "groq", model: "a b" }), /not a model name/);
    await assert.rejects(s.update({ engine: "apple", providerId: "olla" }), ModelInputError);
    assert.deepEqual(s.current, SPEECH_DEFAULTS);
  });

  it("whisper and apple keep the saved provider and model", async () => {
    const { s } = await settings();
    await s.update({ engine: "model", providerId: "groq", model: "whisper-large-v3" });
    assert.deepEqual((await s.update({ engine: "apple" })).providerId, "groq");
    assert.deepEqual(s.current, { engine: "apple", providerId: "groq", model: "whisper-large-v3" });
    await s.update({ engine: "whisper", providerId: "", model: "" });
    assert.deepEqual(s.current, { engine: "whisper", providerId: "groq", model: "whisper-large-v3" });
    await s.update({ engine: "model" });
    assert.equal(s.current.engine, "model");
  });

  it("is saved next to the other settings without clobbering them, and read back", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "gateway-settings.json");
    await writeFile(file, JSON.stringify({ models: { providers: [], temperature: 0.5 }, dictation: { engine: "apple" } }));
    const { s } = await settings(dir);
    await s.update({ engine: "model", providerId: "env", model: "gemini-2.5-flash" });
    const saved = JSON.parse(await readFile(file, "utf8"));
    assert.deepEqual(saved.models, { providers: [], temperature: 0.5 });
    assert.deepEqual(saved.dictation, { engine: "apple" });
    assert.deepEqual(saved.speech, { engine: "model", providerId: "env", model: "gemini-2.5-flash" });
    const { s: reloaded } = await settings(dir);
    assert.deepEqual(reloaded.current, saved.speech);
  });

  it("a broken saved value falls back to the default", async () => {
    const dir = await tempDir();
    await writeFile(path.join(dir, "gateway-settings.json"), JSON.stringify({ speech: { engine: "siri", providerId: 3, model: "a b" } }));
    assert.deepEqual((await settings(dir)).s.current, SPEECH_DEFAULTS);
    await writeFile(path.join(dir, "gateway-settings.json"), JSON.stringify({ speech: { engine: "model", providerId: "groq", model: "a b" } }));
    assert.deepEqual((await settings(dir)).s.current, SPEECH_DEFAULTS);
  });

  it("cleans the transcript", () => {
    assert.equal(cleanTranscript('  "Open Safari."  \n'), "Open Safari.");
    assert.equal(cleanTranscript("“Hi”"), "Hi");
    assert.equal(cleanTranscript("it's fine"), "it's fine");
    assert.equal(cleanTranscript("   "), "");
  });
});

describe("speech routes", () => {
  const PORT = 4396;
  const HOST = `127.0.0.1:${config.port}`;
  const ORIGIN = `http://127.0.0.1:${config.port}`;
  const TOKEN = { "x-jarvis-token": "test-token" };
  let server: http.Server;
  let speech: SpeechSettings;
  let fakes: Fakes;
  const typing = { current: { engine: "whisper", geminiModel: "" } };

  before(async () => {
    ({ s: speech, fakes } = await settings());
    const deps: Deps = {
      core: async () => ({}), planner: null, llm: null, search: async () => [],
      download: async () => { throw new Error("unused"); }, history: new History(3),
      broadcast: () => {}, speech, dictation: typing as unknown as Deps["dictation"],
    };
    server = createApp(deps).listen(PORT, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
  });
  after(() => server.close());
  beforeEach(() => {
    fakes.geminiCalls = [];
    fakes.fetchCalls = [];
    fakes.geminiReply = "hello";
    fakes.fetchReply = () => Response.json({ text: " open safari " });
  });

  function call(method: string, url: string, body?: object | Buffer, headers: Record<string, string> = {}) {
    const raw = Buffer.isBuffer(body);
    const data = raw ? body : body && JSON.stringify(body);
    return new Promise<{ status: number; json: any }>((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port: PORT, path: url, method,
        headers: { host: HOST, "content-type": raw ? "audio/wav" : "application/json", ...headers } }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(Buffer.concat(chunks).toString() || "null") }));
      });
      req.on("error", reject);
      req.end(data);
    });
  }

  const put = (body: object) => call("PUT", "/api/speech", body, { origin: ORIGIN });

  it("the page reads and changes the engine", async () => {
    assert.deepEqual((await call("GET", "/api/speech")).json, { ...SPEECH_DEFAULTS, providers: CAPABLE });
    const r = await put({ engine: "model", providerId: "groq", model: "whisper-large-v3" });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { engine: "model", providerId: "groq", model: "whisper-large-v3", providers: CAPABLE });
    await put({ engine: "whisper" });
  });

  it("says why when the input is wrong", async () => {
    for (const body of [{ engine: "siri" }, { engine: "model", providerId: "claude", model: "m" },
                        { engine: "model", providerId: "env", model: "bad name" }]) {
      const r = await put(body);
      assert.equal(r.status, 422);
      assert.equal(typeof r.json.error, "string");
    }
    assert.equal((await put({ engine: "model", providerId: "olla", model: "m" })).json.error,
                 "Choose a Gemini or OpenAI-compatible provider.");
  });

  it("another site cannot change it", async () => {
    assert.equal((await call("PUT", "/api/speech", { engine: "apple" }, { origin: "https://evil.example.com" })).status, 403);
    assert.equal((await call("PUT", "/api/speech", { engine: "apple" })).status, 403);
  });

  it("core reads the engine with its token, and only with it", async () => {
    assert.equal((await call("GET", "/speech-settings")).status, 401);
    assert.equal((await call("GET", "/speech-settings", undefined, { "x-jarvis-token": "wrong" })).status, 401);
    assert.deepEqual((await call("GET", "/speech-settings", undefined, TOKEN)).json, { engine: speech.current.engine });
  });

  it("transcribe needs the token, audio, and the model engine", async () => {
    assert.equal((await call("POST", "/transcribe", wav())).status, 401);
    assert.deepEqual(await call("POST", "/transcribe", Buffer.alloc(0), TOKEN), { status: 422, json: { error: "audio" } });
    assert.deepEqual(await call("POST", "/transcribe", Buffer.alloc(100, 1), TOKEN), { status: 422, json: { error: "audio" } });
    assert.deepEqual(await call("POST", "/transcribe", { text: "hi" }, TOKEN), { status: 422, json: { error: "audio" } });
    await put({ engine: "apple" });
    assert.deepEqual(await call("POST", "/transcribe", wav(), TOKEN), { status: 409, json: { error: "off" } });
  });

  it("live typing alone may use the speech model, while commands stay on this Mac", async () => {
    await put({ engine: "model", providerId: "groq", model: "whisper-large-v3" });
    await put({ engine: "whisper" });
    assert.deepEqual(await call("POST", "/transcribe", wav(), TOKEN), { status: 409, json: { error: "off" } });
    typing.current.engine = "model";
    try {
      assert.equal((await call("POST", "/transcribe", wav(), TOKEN)).status, 200);
    } finally {
      typing.current.engine = "whisper";
    }
  });

  it("transcribes with Gemini", async () => {
    await put({ engine: "model", providerId: "env", model: "gemini-2.5-flash" });
    fakes.geminiReply = ' "Open Safari." ';
    const audio = wav();
    assert.deepEqual(await call("POST", "/transcribe", audio, TOKEN), { status: 200, json: { text: "Open Safari." } });
    assert.equal(fakes.geminiCalls.length, 1);
    assert.equal(fakes.geminiCalls[0].apiKey, "gem-key-1234");
    assert.equal(fakes.geminiCalls[0].model, "gemini-2.5-flash");
    assert.deepEqual(fakes.geminiCalls[0].wav, audio);
    fakes.geminiReply = "";
    assert.deepEqual((await call("POST", "/transcribe", audio, TOKEN)).json, { text: "" });
  });

  it("maps Gemini failures", async () => {
    await put({ engine: "model", providerId: "env", model: "gemini-2.5-flash" });
    const cases: [number, number, string][] = [[429, 429, "busy"], [401, 503, "setup"], [500, 502, "upstream"]];
    for (const [upstream, status, error] of cases) {
      fakes.geminiReply = new ApiError({ message: "no", status: upstream });
      assert.deepEqual(await call("POST", "/transcribe", wav(), TOKEN), { status, json: { error } });
    }
  });

  it("transcribes with an OpenAI-compatible server", async () => {
    await put({ engine: "model", providerId: "groq", model: "whisper-large-v3" });
    assert.deepEqual(await call("POST", "/transcribe", wav(), TOKEN), { status: 200, json: { text: "open safari" } });
    const { url, init } = fakes.fetchCalls[0];
    assert.equal(url, "https://api.groq.com/openai/v1/audio/transcriptions");
    assert.equal(init.method, "POST");
    assert.equal((init.headers as Record<string, string>).authorization, "Bearer groq-key-5678");
    const form = init.body as FormData;
    assert.equal(form.get("model"), "whisper-large-v3");
    assert.equal(form.get("response_format"), "json");
    const file = form.get("file") as File;
    assert.equal(file.name, "audio.wav");
    assert.equal(file.type, "audio/wav");
    assert.ok(init.signal instanceof AbortSignal);

    await put({ engine: "model", providerId: "local", model: "whisper-1" });
    await call("POST", "/transcribe", wav(), TOKEN);
    assert.equal(fakes.fetchCalls[1].url, "http://127.0.0.1:1234/v1/audio/transcriptions");
    assert.equal((fakes.fetchCalls[1].init.headers as Record<string, string>).authorization, undefined);
  });

  it("maps OpenAI-compatible failures", async () => {
    await put({ engine: "model", providerId: "groq", model: "whisper-large-v3" });
    const cases: [number, number, string][] = [[429, 429, "busy"], [401, 503, "setup"], [403, 503, "setup"], [500, 502, "upstream"]];
    for (const [upstream, status, error] of cases) {
      fakes.fetchReply = () => new Response("{}", { status: upstream });
      assert.deepEqual(await call("POST", "/transcribe", wav(), TOKEN), { status, json: { error } });
    }
    fakes.fetchReply = () => { throw new TypeError("fetch failed"); };
    assert.deepEqual(await call("POST", "/transcribe", wav(), TOKEN), { status: 502, json: { error: "upstream" } });
  });

  it("a provider that is gone is a setup problem", async () => {
    const dir = await tempDir();
    await writeFile(path.join(dir, "gateway-settings.json"),
                    JSON.stringify({ speech: { engine: "model", providerId: "removed", model: "m" } }));
    const { s } = await settings(dir);
    await assert.rejects(s.transcribe(wav()), (e: any) => e.kind === "setup");
  });
});

describe("gemini transcription models", () => {
  it("get the audio alone; other models also get the instruction", () => {
    const wav = Buffer.from("RIFF....WAVE");
    assert.equal(transcribeParts("gemini-3.5-transcribe", wav).length, 1);
    assert.equal(transcribeParts("gemini-transcribe-1", wav).length, 1);
    const general = transcribeParts("gemini-2.5-flash", wav);
    assert.equal(general.length, 2);
    assert.ok("text" in general[1]);
  });
});
