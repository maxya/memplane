import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { paths } from "../src/paths.js";
import { addFact, forget, init, loadCandidates } from "../src/store.js";
import { hasFilterRepo, purgeFact } from "../src/sync/purge.js";
import { runSync } from "../src/sync/run.js";
import { fakeHome } from "./helpers.js";

const g = (repo: string, ...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
const history = (repo: string) => g(repo, "log", "-p", "--all", "--format=%H %an %ad %s%n%B");

function store() {
  const ctx = fakeHome({ agents: ["claude-code"] });
  init(ctx);
  const secret = "Home alarm code is 4711, change it in March";
  const id = addFact(ctx, secret, { trust: "user-stated", by: "user", via: "cli" });
  runSync(ctx);
  addFact(ctx, 'Uses pnpm, "never" npm', { trust: "user-stated", by: "user", via: "cli" });
  runSync(ctx);
  return { ctx, id, secret };
}

describe("forget --purge", () => {
  it("refuses without --yes and changes nothing", () => {
    const { ctx, id, secret } = store();
    const before = g(ctx.store, "rev-parse", "HEAD");
    expect(() => purgeFact(ctx, id, { yes: false })).toThrow(/--yes/);
    expect(g(ctx.store, "rev-parse", "HEAD")).toBe(before);
    expect(history(ctx.store)).toContain(secret);
  });

  it("removes the text from every commit, keeps everything else, and prunes the old objects", () => {
    const { ctx, id, secret } = store();
    const oldLog = g(ctx.store, "log", "--format=%an|%ae|%ad|%cn|%ce|%cd|%s", "--date=raw");
    const oldBlob = g(ctx.store, "rev-parse", "HEAD~1:facts/general.md").trim();

    const r = purgeFact(ctx, id, { yes: true, useFilterRepo: false });
    expect(r.method).toBe("builtin");
    expect(r.text).toBe(secret);

    expect(history(ctx.store)).not.toContain("alarm code");
    // Every pre-existing commit keeps its metadata; purge adds one "forget" commit on top.
    expect(g(ctx.store, "log", "--format=%an|%ae|%ad|%cn|%ce|%cd|%s", "--date=raw", "HEAD~1")).toBe(oldLog);
    expect(g(ctx.store, "log", "-1", "--format=%s")).toContain(`forget: ${id}`);
    expect(loadCandidates(ctx).candidates.map((c) => c.text)).toEqual(['Uses pnpm, "never" npm']);
    expect(g(ctx.store, "status", "--porcelain")).toBe("");
    g(ctx.store, "fsck", "--strict");
    expect(() => g(ctx.store, "cat-file", "-e", oldBlob)).toThrow();
    // The forget is recorded as usual: ledger + tombstone (hashes only, never the text).
    expect(g(ctx.store, "show", "HEAD:.memplane/tombstones.jsonl")).toContain(id);
  });

  it("purges a fact that was already forgotten, finding its text in history by id", () => {
    const { ctx, id, secret } = store();
    forget(ctx, id, "user");
    runSync(ctx);
    expect(history(ctx.store)).toContain(secret);
    const r = purgeFact(ctx, id, { yes: true, useFilterRepo: false });
    expect(r.text).toBe(secret);
    expect(history(ctx.store)).not.toContain("alarm code");
  });

  it("also removes JSON-escaped copies (inbox history)", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    const text = 'Wife\'s "secret" birthday plan';
    const id = addFact(ctx, text, { trust: "user-stated", by: "user", via: "cli" });
    // Simulate an older inbox line holding the same text.
    writeFileSync(join(ctx.store, "inbox", "pending.jsonl"), `${JSON.stringify({ cid: "c1", kind: "fact", text })}\n`);
    runSync(ctx);
    purgeFact(ctx, id, { yes: true, useFilterRepo: false });
    expect(history(ctx.store)).not.toContain("birthday plan");
  });

  it("takes the sync lock, so it never runs while a sync or watch is writing", () => {
    const { ctx, id, secret } = store();
    writeFileSync(paths(ctx).lock, "4242");
    expect(() => purgeFact(ctx, id, { yes: true, useFilterRepo: false })).toThrow(/Another memplane sync/);
    expect(history(ctx.store)).toContain(secret);
    expect(readFileSync(paths(ctx).lock, "utf8")).toBe("4242");
  });

  it("fails cleanly for an id that never existed", () => {
    const { ctx } = store();
    expect(() => purgeFact(ctx, "m01zzzzzzzzzz", { yes: true, useFilterRepo: false })).toThrow(/No fact/);
  });

  // Skipped when git filter-repo is not installed (it is optional; the built-in rewrite is the default).
  it.skipIf(!hasFilterRepo())("uses git filter-repo when asked and installed", () => {
    const { ctx, id } = store();
    const r = purgeFact(ctx, id, { yes: true, useFilterRepo: true });
    expect(r.method).toBe("filter-repo");
    expect(history(ctx.store)).not.toContain("alarm code");
  });
});
