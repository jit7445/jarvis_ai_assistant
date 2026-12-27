import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addTurn, MAX_TURNS, toTurn, type Turn } from "../src/lib/conversation.ts";
import { phaseOf } from "../src/states.ts";

describe("conversation", () => {
  it("keeps what was said and answered, not the working states", () => {
    assert.equal(toTurn({ at: 1, state: "heard", text: "open safari" }, "a")?.via, "voice");
    assert.equal(toTurn({ at: 1, state: "typed", text: "open safari" }, "a")?.via, "typed");
    assert.equal(toTurn({ at: 2, state: "failed", text: "No." }, "b")?.status, "failed");
    for (const state of ["listening", "thinking", "idle"]) {
      assert.equal(toTurn({ at: 1, state, text: "" }, "c"), null);
    }
  });
  it("shows a typed command once although core reports it as heard too", () => {
    const typed = toTurn({ at: 1000, state: "typed", text: "open safari" }, "a")!;
    const heard = toTurn({ at: 1300, state: "heard", text: "open safari" }, "b")!;
    const turns = addTurn(addTurn([], typed), heard);
    assert.deepEqual(turns.map((t) => t.via), ["typed"]);
    const later = toTurn({ at: 60_000, state: "heard", text: "open safari" }, "c")!;
    assert.equal(addTurn(turns, later).length, 2);
  });
  it("keeps only the most recent turns", () => {
    let turns: Turn[] = [];
    for (let i = 0; i < MAX_TURNS + 10; i++) turns = addTurn(turns, toTurn({ at: i, state: "done", text: `r${i}` }, `${i}`)!);
    assert.equal(turns.length, MAX_TURNS);
    assert.equal(turns[0].text, "r10");
  });
  it("a command sent from the page counts as working until core answers", () => {
    assert.equal(phaseOf("idle", true), "thinking");
    assert.equal(phaseOf("heard", false), "thinking");
    assert.equal(phaseOf(undefined, false), "idle");
  });
});

describe("pages", async () => {
  const { pageOf } = await import("../src/lib/route.ts");
  it("reads the page from the address", () => {
    assert.equal(pageOf("#/models"), "models");
    assert.equal(pageOf("#/models?x=1"), "models");
    assert.equal(pageOf("#/"), "assistant");
    assert.equal(pageOf(""), "assistant");
    assert.equal(pageOf("#/nope"), "assistant");
  });
});
