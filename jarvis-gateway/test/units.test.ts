import "./helpers.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type LLM, LLMError, parseJsonReply, Planner, summarise, withoutThinking } from "../server/llm.ts";
import { chooseProvider, createLLM, environmentConnection, ProviderSetupError } from "../server/providers/index.ts";

const llmFromEnvironment = (env: Record<string, string | undefined>) => {
  const connection = environmentConnection(env);
  return connection ? createLLM(connection) : null;
};
import { sameOrigin, sameToken } from "../server/security.ts";
import { search } from "../server/wiki.ts";
import { canonical, firstVideo, YoutubeError } from "../server/youtube.ts";

describe("youtube links", () => {
  for (const [url, out] of [
    ["https://www.youtube.com/watch?v=jNQXAC9IVRw&list=PL1&t=5s", "https://www.youtube.com/watch?v=jNQXAC9IVRw"],
    ["https://youtu.be/jNQXAC9IVRw?si=x", "https://www.youtube.com/watch?v=jNQXAC9IVRw"],
    ["https://m.youtube.com/shorts/jNQXAC9IVRw", "https://www.youtube.com/watch?v=jNQXAC9IVRw"],
  ]) it(`rebuilds ${url}`, () => assert.equal(canonical(url), out));
  for (const url of ["https://evil.com/watch?v=jNQXAC9IVRw", "https://youtube.com.evil.com/watch?v=jNQXAC9IVRw",
                     "https://www.youtube.com/watch?v=--exec=ls", "file:///etc/passwd", "", null, 42]) {
    it(`refuses ${String(url)}`, () => assert.equal(canonical(url), null));
  }
});

describe("first youtube video", () => {
  const fake = (out: string, seen: string[][] = []) => async (args: string[]) => { seen.push(args); return out; };
  it("parses the first line", async () => {
    const seen: string[][] = [];
    const video = await firstVideo("-rf me", fake("jNQXAC9IVRw\t  Me at the zoo \nabcdefghijk\tOther\n", seen));
    assert.deepEqual(video, { id: "jNQXAC9IVRw", title: "Me at the zoo" });
    const args = seen[0];
    assert.equal(args[args.indexOf("ytsearch1:-rf me") - 1], "--");
    assert.equal(args.at(-1), "ytsearch1:-rf me");
  });
  it("caps the title", async () => {
    const video = await firstVideo("q", fake(`jNQXAC9IVRw\t${"t".repeat(300)}\n`));
    assert.equal(video.title.length, 200);
  });
  for (const out of ["--exec=ls\tEvil\n", "short\tTitle\n", "", "\n"]) {
    it(`refuses ${JSON.stringify(out)}`, async () => {
      await assert.rejects(firstVideo("q", fake(out)),
        (e) => e instanceof YoutubeError && e.kind === "unavailable");
    });
  }
});

describe("secrets and origins", () => {
  it("token compare", () => {
    assert.ok(sameToken("abc", "abc"));
    for (const given of ["abd", "ab", "", undefined, ["abc"]]) assert.ok(!sameToken(given, "abc"));
    assert.ok(!sameToken("", ""));
  });
  it("origin", () => {
    assert.ok(sameOrigin("http://127.0.0.1:4300", 4300) && sameOrigin("http://localhost:4300", 4300));
    for (const o of ["http://127.0.0.1:4301", "https://127.0.0.1:4300", "null", undefined, "http://evil.com"]) {
      assert.ok(!sameOrigin(o, 4300));
    }
  });
});

describe("planner memory", () => {
  it("sends recent turns and forgets after quiet", async () => {
    const seen: string[][] = [];
    const llm: LLM = { name: "t", async generate(o) { seen.push(o.turns.map((t) => t.text)); return '{"tool": null, "reply": "ok"}'; } };
    let now = 0;
    const p = new Planner(llm, async () => "P", () => now);
    await p.propose("tell me a joke");
    now += 30_000;
    await p.propose("explain it");
    assert.deepEqual(seen[1], ["tell me a joke", '{"tool": null, "reply": "ok"}', "explain it"]);
    now += 6 * 60_000;
    await p.propose("hello");
    assert.deepEqual(seen[2], ["hello"]);
  });
  it("keeps only the last six exchanges", async () => {
    const seen: number[] = [];
    const llm: LLM = { name: "t", async generate(o) { seen.push(o.turns.length); return "{}"; } };
    const p = new Planner(llm, async () => "P", () => 0);
    for (let i = 0; i < 20; i++) await p.propose(`m${i}`);
    assert.equal(seen.at(-1), 13);
  });
});

describe("model replies", () => {
  it("accepts JSON wrapped in thinking, prose or a code fence", () => {
    for (const raw of ['{"tool": null}', '<think>hmm {no}</think>\n{"tool": null}',
                       'Sure:\n```json\n{"tool": null}\n```']) {
      assert.deepEqual(parseJsonReply(raw), { value: { tool: null }, text: '{"tool": null}' });
    }
  });
  it("anything else is a bad reply", () => {
    assert.throws(() => parseJsonReply("no idea"), (e) => e instanceof LLMError && e.kind === "bad");
  });
  it("thinking cut off by the token limit is never read as the answer", async () => {
    const cut = '<think>The user wants {"tool": "fs.delete", "args": {"name": "x"}} maybe';
    assert.equal(withoutThinking(cut), "");
    assert.throws(() => parseJsonReply(cut), (e) => e instanceof LLMError && e.kind === "bad");
    const thinker: LLM = { name: "t", generate: async () => "<think>Summary: half a thought" };
    await assert.rejects(summarise(thinker, "s", "r", 100), (e) => e instanceof LLMError && e.kind === "bad");
  });
});

describe("provider choice", () => {
  it("keeps an existing Gemini key working, then Anthropic, then OpenAI", () => {
    assert.equal(chooseProvider({ GEMINI_API_KEY: "g", OPENAI_API_KEY: "o" }), "gemini");
    assert.equal(chooseProvider({ ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "o" }), "anthropic");
    assert.equal(chooseProvider({ OPENAI_API_KEY: "o" }), "openai");
    assert.equal(chooseProvider({}), null);
  });
  it("an explicit provider wins, and none turns the model off", () => {
    assert.equal(chooseProvider({ JARVIS_LLM_PROVIDER: "Ollama", GEMINI_API_KEY: "g" }), "ollama");
    assert.equal(chooseProvider({ JARVIS_LLM_PROVIDER: "none", GEMINI_API_KEY: "g" }), null);
    assert.throws(() => chooseProvider({ JARVIS_LLM_PROVIDER: "gpt" }), ProviderSetupError);
  });
  it("names each provider and model", () => {
    assert.equal(llmFromEnvironment({ JARVIS_LLM_PROVIDER: "ollama", JARVIS_LLM_MODEL: "llama3.2" })?.name,
                 "Ollama llama3.2");
    assert.equal(llmFromEnvironment({ ANTHROPIC_API_KEY: "a" })?.name, "Claude claude-opus-5-5");
    assert.equal(llmFromEnvironment({ JARVIS_LLM_PROVIDER: "openai", JARVIS_LLM_MODEL: "qwen",
                                      JARVIS_LLM_BASE_URL: "http://localhost:1234/v1" })?.name,
                 "localhost:1234 qwen");
  });
  it("refuses settings that cannot work", () => {
    for (const env of [
      { JARVIS_LLM_PROVIDER: "ollama" },
      { JARVIS_LLM_PROVIDER: "anthropic" },
      { OPENAI_API_KEY: "o" },
      { JARVIS_LLM_PROVIDER: "openai", JARVIS_LLM_MODEL: "m" },
      { JARVIS_LLM_PROVIDER: "openai", JARVIS_LLM_MODEL: "m", OPENAI_API_KEY: "o",
        JARVIS_LLM_BASE_URL: "http://example.com/v1" },
      { JARVIS_LLM_PROVIDER: "ollama", JARVIS_LLM_MODEL: "m", JARVIS_OLLAMA_CONTEXT: "lots" },
    ]) assert.throws(() => llmFromEnvironment(env), ProviderSetupError, JSON.stringify(env));
  });
});

describe("wikipedia", () => {
  it("only talks to Wikipedia and drops foreign page URLs", async () => {
    const hosts: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: URL) => {
      hosts.push(input.host);
      const q = input.searchParams;
      if (q.get("list") === "search") return Response.json({ query: { search: [{ pageid: 1 }, { pageid: 2 }] } });
      const url = q.get("pageids") === "1" ? "https://en.wikipedia.org/wiki/Black_hole" : "https://evil.example/x";
      return Response.json({ query: { pages: [{ title: "T", fullurl: url, extract: "Text ".repeat(3000) }] } });
    }) as typeof fetch;
    try {
      const pages = await search("black holes");
      assert.deepEqual(pages.map((p) => p.url), ["https://en.wikipedia.org/wiki/Black_hole"]);
      assert.equal(pages[0].text.length, 6000);
      assert.deepEqual([...new Set(hosts)], ["en.wikipedia.org"]);
    } finally {
      globalThis.fetch = original;
    }
  });
});
