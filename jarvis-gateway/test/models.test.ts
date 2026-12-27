import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, stat } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import express from "express";
import { config } from "../server/config.ts";
import { type LLM, LLMError } from "../server/llm.ts";
import { ENV_ID, ModelInputError, ModelRouter, ModelService } from "../server/models.ts";
import type { Connection } from "../server/providers/index.ts";
import { modelRoutes } from "../server/routes/models.ts";
import { type KeySource, SecretStore, SecretStoreError } from "../server/store/secrets.ts";

const KEY = randomBytes(32);
const fixedKey = (key = KEY): KeySource => ({ key: async () => key });
const tempDir = () => mkdtemp(path.join(os.tmpdir(), "jarvis-models-"));
const SECRET = "sk-test-abcdefgh1234";

describe("secret store", () => {
  it("keeps keys encrypted, private to this user, and readable back", async () => {
    const dir = await tempDir();
    const store = new SecretStore(dir, fixedKey());
    await store.set("a", SECRET);
    await store.set("b", "another-key-5678");
    assert.equal(await store.get("a"), SECRET);
    const raw = await readFile(path.join(dir, "secrets.enc"), "utf8");
    assert.ok(!raw.includes(SECRET) && !raw.includes("abcdefgh"));
    assert.equal((await stat(path.join(dir, "secrets.enc"))).mode & 0o777, 0o600);
    await store.remove("a");
    assert.equal(await store.get("a"), undefined);
    assert.equal(await store.get("b"), "another-key-5678");
  });
  it("a different key cannot read them", async () => {
    const dir = await tempDir();
    await new SecretStore(dir, fixedKey()).set("a", SECRET);
    await assert.rejects(new SecretStore(dir, fixedKey(randomBytes(32))).get("a"), SecretStoreError);
  });
  it("a store this Mac can no longer read is set aside when a key is saved again", async () => {
    const dir = await tempDir();
    await new SecretStore(dir, fixedKey()).set("a", SECRET);
    const fresh = new SecretStore(dir, fixedKey(randomBytes(32)));
    await fresh.set("b", "new-key-9999");
    assert.equal(await fresh.get("b"), "new-key-9999");
    assert.equal(await fresh.get("a"), undefined);
    assert.ok((await readdir(dir)).some((f) => f.startsWith("secrets.enc.unreadable-")));
  });
  it("the page only ever sees the last four characters", () => {
    assert.equal(SecretStore.hint(SECRET), "…1234");
    assert.equal(SecretStore.hint(undefined), null);
  });
});

/** A model that answers with its own name, or fails the way it is told to. */
const failing = new Map<string, LLMError["kind"]>();
const built: Connection[] = [];
const factory = (c: Connection): LLM => {
  built.push(c);
  return {
    name: c.model,
    async generate() {
      const kind = failing.get(c.model);
      if (kind) throw new LLMError(kind);
      return `answer from ${c.model}`;
    },
  };
};

async function service(env: Connection | null = null) {
  const dir = await tempDir();
  const models = new ModelService(dir, new SecretStore(dir, fixedKey()), env, factory);
  await models.load();
  return { dir, models };
}

const ENV: Connection = { kind: "gemini", model: "gemini-env", baseUrl: "", apiKey: "env-key-9999", contextTokens: 16384 };
const generate = (llm: LLM) => llm.generate({ system: "s", turns: [], json: false, maxTokens: 5, timeoutMs: 1000, temperature: 0 });

describe("model service", () => {
  beforeEach(() => { failing.clear(); built.length = 0; });

  it("adds providers from the catalog and never shows their keys", async () => {
    const { models } = await service();
    const id = await models.addProvider({ preset: "groq", apiKey: SECRET });
    const groq = models.view().providers.find((p) => p.id === id)!;
    assert.equal(groq.baseUrl, "https://api.groq.com/openai/v1");
    assert.equal(groq.keyHint, "…1234");
    assert.ok(!JSON.stringify(models.view()).includes(SECRET));
  });

  it("refuses what cannot work", async () => {
    const { models } = await service();
    for (const input of [
      { preset: "nope" },
      { preset: "anthropic" },
      { preset: "anthropic", apiKey: "has spaces in it" },
      { preset: "custom", baseUrl: "http://example.com/v1" },
      { preset: "custom", baseUrl: "https://example.com/v1" },
      { preset: "ollama", baseUrl: "not a url" },
      { preset: "ollama", label: "<script>" },
    ]) await assert.rejects(models.addProvider(input), ModelInputError, JSON.stringify(input));
  });

  it("a local server needs no key, and its address can move", async () => {
    const { models } = await service();
    const id = await models.addProvider({ preset: "lmstudio", baseUrl: "http://localhost:4321/v1/" });
    assert.equal(models.view().providers[0].baseUrl, "http://localhost:4321/v1");
    assert.equal(models.view().providers[0].keyNeeded, false);
    await models.updateProvider(id, { baseUrl: "http://127.0.0.1:1234/v1" });
    assert.equal(models.view().providers[0].baseUrl, "http://127.0.0.1:1234/v1");
  });

  it("a saved key never follows a provider to a new server, and a remote one needs a key", async () => {
    const { models } = await service();
    const keyed = await models.addProvider({ preset: "custom", baseUrl: "https://a.example.com/v1", apiKey: SECRET });
    await assert.rejects(models.updateProvider(keyed, { baseUrl: "https://b.example.com/v1" }), ModelInputError);
    await models.updateProvider(keyed, { baseUrl: "https://a.example.com/v2" });
    await models.updateProvider(keyed, { baseUrl: "https://b.example.com/v1", apiKey: "new-key-for-b-0000" });
    assert.equal(models.connection({ providerId: keyed, model: "m" }).apiKey, "new-key-for-b-0000");
    const keyless = await models.addProvider({ preset: "custom", baseUrl: "http://127.0.0.1:8000/v1" });
    await assert.rejects(models.updateProvider(keyless, { baseUrl: "https://c.example.com/v1" }), ModelInputError);
    assert.equal(models.view().providers.find((p) => p.id === keyless)?.baseUrl, "http://127.0.0.1:8000/v1");
  });

  it("the shell-profile key can be replaced on the page, and the profile's key restored", async () => {
    const { dir, models } = await service(ENV);
    await models.updateProvider("env", { apiKey: "page-key-abcd1234" });
    assert.equal(models.connection({ providerId: "env", model: "gemini-env" }).apiKey, "page-key-abcd1234");
    assert.equal(models.view().providers[0].keyHint, "…1234");
    assert.equal(models.view().providers[0].keyFromPage, true);
    const reloaded = new ModelService(dir, new SecretStore(dir, fixedKey()), ENV, factory);
    await reloaded.load();
    assert.equal(reloaded.connection({ providerId: "env", model: "gemini-env" }).apiKey, "page-key-abcd1234");
    await assert.rejects(models.updateProvider("env", { apiKey: "" }), ModelInputError);
    await models.updateProvider("env", { resetKey: true });
    assert.equal(models.connection({ providerId: "env", model: "gemini-env" }).apiKey, ENV.apiKey);
    assert.equal(models.view().providers[0].keyFromPage, false);
    await assert.rejects(models.removeProvider("env"), ModelInputError);
  });

  it("finds a Gemini key for dictation: the shell profile's first, then a saved one", async () => {
    const { models: none } = await service();
    assert.equal(none.geminiKey(), null);
    await none.addProvider({ preset: "groq", apiKey: SECRET });
    assert.equal(none.geminiKey(), null);
    await none.addProvider({ preset: "gemini", apiKey: "saved-gemini-1234" });
    assert.equal(none.geminiKey(), "saved-gemini-1234");

    const { models } = await service(ENV);
    await models.addProvider({ preset: "gemini", apiKey: "saved-gemini-1234" });
    assert.equal(models.geminiKey(), ENV.apiKey);
    await models.updateProvider(ENV_ID, { apiKey: "page-key-abcd1234" });
    assert.equal(models.geminiKey(), "page-key-abcd1234");

    const { models: other } = await service({ ...ENV, kind: "openai", baseUrl: "https://api.openai.com/v1" });
    await other.addProvider({ preset: "gemini", apiKey: "saved-gemini-1234" });
    assert.equal(other.geminiKey(), "saved-gemini-1234");
  });

  it("JARVIS_OLLAMA_CONTEXT from the shell profile is used for the shell-profile model", async () => {
    const ollama: Connection = { kind: "ollama", model: "qwen3:8b", baseUrl: "http://127.0.0.1:11434", apiKey: "", contextTokens: 65_536 };
    const { models } = await service(ollama);
    assert.equal(models.connection({ providerId: "env", model: "qwen3:8b" }).contextTokens, 65_536);
    const plain = (await service({ ...ollama, contextTokens: 16_384 })).models;
    await plain.choose({ primary: null, fallbacks: [], temperature: 0.2, ollamaContext: 32_768 });
    assert.equal(plain.connection({ providerId: "env", model: "qwen3:8b" }).contextTokens, 32_768);
  });

  it("uses the primary model, then each fallback, and remembers after a restart", async () => {
    const { dir, models } = await service();
    const ollama = await models.addProvider({ preset: "ollama" });
    const claude = await models.addProvider({ preset: "anthropic", apiKey: SECRET });
    await models.choose({ primary: { providerId: ollama, model: "llama3.2" },
                          fallbacks: [{ providerId: claude, model: "claude-opus-5-5" }], temperature: 0.4 });
    const router = new ModelRouter(models);
    assert.equal(router.name, "Ollama · llama3.2");
    assert.equal(await generate(router), "answer from llama3.2");
    failing.set("llama3.2", "upstream");
    assert.equal(await generate(router), "answer from claude-opus-5-5");
    assert.equal(built.find((c) => c.model === "claude-opus-5-5")?.apiKey, SECRET);
    failing.set("claude-opus-5-5", "busy");
    await assert.rejects(generate(router), (e) => e instanceof LLMError && e.kind === "busy");

    const reloaded = new ModelService(dir, new SecretStore(dir, fixedKey()), null, factory);
    await reloaded.load();
    assert.deepEqual(reloaded.chain().map((c) => c.model), ["llama3.2", "claude-opus-5-5"]);
    assert.equal(reloaded.temperature, 0.4);
  });

  it("removing a provider drops it from the choices and deletes its key", async () => {
    const { models } = await service();
    const groq = await models.addProvider({ preset: "groq", apiKey: SECRET });
    await models.choose({ primary: { providerId: groq, model: "llama-3.3-70b" }, fallbacks: [], temperature: 0.2 });
    await models.removeProvider(groq);
    assert.equal(models.view().primary, null);
    assert.equal(new ModelRouter(models).name, "");
    await assert.rejects(generate(new ModelRouter(models)), LLMError);
  });

  it("the shell-profile model is used until something else is chosen, and can be chosen itself", async () => {
    const { models } = await service(ENV);
    const view = models.view();
    assert.equal(view.providers[0].id, ENV_ID);
    assert.equal(view.providers[0].source, "environment");
    assert.equal(view.providers[0].label, "Google Gemini (shell profile)");
    assert.equal(await generate(new ModelRouter(models)), "answer from gemini-env");
    const ollama = await models.addProvider({ preset: "ollama" });
    await models.choose({ primary: { providerId: ollama, model: "qwen3" }, fallbacks: [{ providerId: ENV_ID, model: "gemini-pro" }], temperature: 0.2 });
    assert.deepEqual(models.chain().map((c) => c.model), ["qwen3", "gemini-pro"]);
    await assert.rejects(models.removeProvider(ENV_ID), ModelInputError);
  });

  it("with no primary chosen, the shell-profile model still comes before the fallbacks", async () => {
    const { models } = await service(ENV);
    const groq = await models.addProvider({ preset: "groq", apiKey: "gsk-test-key-1234" });
    await models.choose({ primary: null, fallbacks: [{ providerId: groq, model: "openai/gpt-oss-20b" }], temperature: 0.2 });
    assert.deepEqual(models.chain().map((c) => [c.providerId, c.model]),
                     [[ENV_ID, ENV.model], [groq, "openai/gpt-oss-20b"]]);
    assert.equal(new ModelRouter(models).name.startsWith("Google Gemini"), true);
  });

  it("validates choices", async () => {
    const { models } = await service();
    const ollama = await models.addProvider({ preset: "ollama" });
    for (const input of [
      { primary: { providerId: "ghost", model: "x" }, fallbacks: [], temperature: 0.2 },
      { primary: { providerId: ollama, model: "bad name; rm" }, fallbacks: [], temperature: 0.2 },
      { primary: null, fallbacks: [], temperature: 3 },
      { primary: null, fallbacks: "x", temperature: 0.2 },
      { primary: null, fallbacks: Array(5).fill({ providerId: ollama, model: "m" }), temperature: 0.2 },
    ]) await assert.rejects(models.choose(input), ModelInputError, JSON.stringify(input));
  });
});

describe("models routes", () => {
  const PORT = 4398;
  const ORIGIN = `http://127.0.0.1:${config.port}`;
  let server: http.Server, fakeOllama: http.Server, models: ModelService;

  before(async () => {
    fakeOllama = http.createServer((req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(req.url === "/api/tags" ? { models: [{ name: "qwen3" }, { name: "llama3.2" }] } : {}));
    }).listen(11998, "127.0.0.1");
    ({ models } = await service());
    const app = express();
    app.use(express.json());
    app.use("/api/models", modelRoutes(models));
    server = app.listen(PORT, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
  });
  after(() => { server.close(); fakeOllama.close(); });

  const call = async (method: string, url: string, body?: object, origin: string | null = ORIGIN) => {
    const response = await fetch(`http://127.0.0.1:${PORT}/api/models${url}`, {
      method, body: body && JSON.stringify(body),
      headers: { "content-type": "application/json", ...(origin ? { origin } : {}) },
    });
    return { status: response.status, data: await response.json() };
  };

  it("another site cannot change anything or spend a key", async () => {
    assert.equal((await call("POST", "/providers", { preset: "ollama" }, "https://evil.example.com")).status, 403);
    assert.equal((await call("PUT", "/selection", {}, null)).status, 403);
  });

  it("adds a local Ollama, lists its models and chooses one", async () => {
    const added = await call("POST", "/providers", { preset: "ollama", baseUrl: "http://127.0.0.1:11998" });
    assert.equal(added.status, 201);
    const found = await call("POST", `/providers/${added.data.id}/discover`);
    assert.deepEqual(found.data.models, ["llama3.2", "qwen3"]);
    const chosen = await call("PUT", "/selection", { primary: { providerId: added.data.id, model: "qwen3" }, fallbacks: [], temperature: 0.2 });
    assert.equal(chosen.data.active[0].label, "Ollama · qwen3");
    assert.equal((await call("GET", "/")).data.primary.model, "qwen3");
  });

  it("says why, in words, when input is wrong or a server is down", async () => {
    const bad = await call("POST", "/providers", { preset: "anthropic" });
    assert.equal(bad.status, 422);
    assert.match(bad.data.error, /needs an API key/);
    const down = await call("POST", "/providers", { preset: "ollama", baseUrl: "http://127.0.0.1:1" });
    const tried = await call("POST", `/providers/${down.data.id}/discover`);
    assert.equal(tried.status, 502);
    assert.match(tried.data.error, /Couldn't reach it/);
  });
});

describe("local models get time to load", () => {
  it("a model on this Mac waits longer than a cloud one", async () => {
    const seen: number[] = [];
    const { models } = await (async () => {
      const dir = await tempDir();
      const m = new ModelService(dir, new SecretStore(dir, fixedKey()), null,
        () => ({ name: "x", async generate(o) { seen.push(o.timeoutMs); return "ok"; } }));
      await m.load();
      return { models: m };
    })();
    const local = await models.addProvider({ preset: "lmstudio" });
    const cloud = await models.addProvider({ preset: "custom", baseUrl: "https://llm.example.com/v1", apiKey: SECRET });
    const ask = (json: boolean) => new ModelRouter(models).generate({ system: "", turns: [], json, maxTokens: 5, timeoutMs: 15_000, temperature: 0 });
    await models.choose({ primary: { providerId: local, model: "m" }, fallbacks: [], temperature: 0.2 });
    await ask(true); await ask(false);
    await models.choose({ primary: { providerId: cloud, model: "m" }, fallbacks: [], temperature: 0.2 });
    await ask(true);
    assert.deepEqual(seen, [60_000, 600_000, 15_000]);
  });

  it("fallbacks share one deadline, so the chain ends when core stops waiting", async () => {
    const seen: number[] = [];
    const dir = await tempDir();
    const models = new ModelService(dir, new SecretStore(dir, fixedKey()), null, (c) => ({
      name: c.model,
      async generate(o) {
        seen.push(o.timeoutMs);
        if (c.model === "slow") { await new Promise((r) => setTimeout(r, 300)); throw new LLMError("upstream"); }
        return "ok";
      },
    }));
    await models.load();
    const cloud = await models.addProvider({ preset: "custom", baseUrl: "https://llm.example.com/v1", apiKey: SECRET });
    const local = await models.addProvider({ preset: "lmstudio" });
    await models.choose({ primary: { providerId: cloud, model: "slow" }, fallbacks: [{ providerId: local, model: "m" }], temperature: 0.2 });
    await new ModelRouter(models).generate({ system: "", turns: [], json: true, maxTokens: 5, timeoutMs: 15_000, temperature: 0 });
    assert.equal(seen[0], 15_000);
    assert.ok(seen[1] <= 60_000 - 300 && seen[1] > 59_000, String(seen[1]));
  });
});
