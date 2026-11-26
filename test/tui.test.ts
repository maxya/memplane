import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { enqueue, init, listInbox, loadCandidates } from "../src/store.js";
import { runInboxTui } from "../src/tui.js";
import { fakeHome } from "./helpers.js";

const AWS = ["AKIA", "IOSFODNN7", "EXAMPLE"].join("");

async function drive(ctx: ReturnType<typeof fakeHome>, keys: string) {
  const input = new PassThrough();
  const output = new PassThrough();
  let shown = "";
  output.on("data", (d) => {
    shown += String(d);
  });
  input.end(keys);
  const r = await runInboxTui(ctx, input, output);
  return { r, shown };
}

function seeded() {
  const ctx = fakeHome({ agents: ["claude-code"] });
  init(ctx);
  enqueue(ctx, { kind: "fact", text: "Likes tea", by: "agent:hermes", via: "harvest", reasons: ["url"] });
  enqueue(ctx, { kind: "fact", text: "Likes coffee", by: "agent:hermes", via: "harvest", reasons: ["url"] });
  enqueue(ctx, { kind: "fact", text: "Likes cocoa", by: "agent:hermes", via: "harvest", reasons: ["url"] });
  return ctx;
}

describe("memplane inbox -i", () => {
  it("approves, rejects and skips item by item", async () => {
    const ctx = seeded();
    const { r, shown } = await drive(ctx, "a\nr\ns\n");
    expect(r).toEqual({ approved: 1, rejected: 1, skipped: 1 });
    expect(loadCandidates(ctx).candidates.map((c) => c.text)).toEqual(["Likes tea"]);
    expect(listInbox(ctx).map((i) => i.text)).toEqual(["Likes cocoa"]);
    expect(shown).toContain("Likes coffee");
    expect(shown).toContain("from agent:hermes via harvest; url");
    expect(shown).toContain("1/3");
  });

  it("quits early, re-asks on unknown keys, and stops cleanly at end of input", async () => {
    const ctx = seeded();
    const { r, shown } = await drive(ctx, "x\nq\n");
    expect(r).toEqual({ approved: 0, rejected: 0, skipped: 0 });
    expect(shown).toMatch(/unknown choice/i);
    expect(listInbox(ctx)).toHaveLength(3);
    expect((await drive(ctx, "")).r).toEqual({ approved: 0, rejected: 0, skipped: 0 });
  });

  it("refuses a plain approve of a secret item, then accepts n (not a secret)", async () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    enqueue(ctx, { kind: "fact", text: `Key ${AWS}`, by: "user", via: "cli", reasons: [] });
    const { r, shown } = await drive(ctx, "a\nn\n");
    expect(shown).toMatch(/looks like it contains a secret/);
    expect(shown).not.toContain(AWS);
    expect(r.approved).toBe(1);
    expect(loadCandidates(ctx).candidates.map((c) => c.text)).toEqual([`Key ${AWS}`]);
  });

  it("says so when the inbox is empty", async () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    expect((await drive(ctx, "")).shown).toContain("Inbox is empty.");
  });
});

describe("inbox ids", () => {
  it("are unique even for items enqueued in the same millisecond", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    for (let i = 0; i < 50; i++) enqueue(ctx, { kind: "fact", text: `Item ${i}`, by: "u", via: "cli", reasons: [] });
    expect(new Set(listInbox(ctx).map((i) => i.cid)).size).toBe(50);
  });
});
