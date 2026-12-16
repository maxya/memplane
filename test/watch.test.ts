import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { paths } from "../src/paths.js";
import { projectAdd } from "../src/projects.js";
import { addFact, init, loadCandidates } from "../src/store.js";
import { runSync } from "../src/sync/run.js";
import { startWatch } from "../src/sync/watch.js";
import { fakeHome, files } from "./helpers.js";

const read = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : "");

async function until(cond: () => boolean, timeoutMs: number): Promise<number> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
  return Date.now() - t0;
}

describe("memplane watch", () => {
  it("syncs a Hermes edit into CLAUDE.md within the 2 s debounce window, one log line per sync", async () => {
    const ctx = fakeHome({ agents: ["hermes", "claude-code"] });
    const f = files(ctx);
    init(ctx);
    const log: string[] = [];
    const w = startWatch(ctx, { log: (s) => log.push(s) }); // defaults: 2 s debounce, 10 min interval
    try {
      await until(() => log.length >= 1, 5000); // initial sync on start
      writeFileSync(f.hermesMemory, "Deploys run through Gitea Actions");
      const elapsed = await until(() => read(f.claude).includes("- Deploys run through Gitea Actions"), 6000);
      expect(elapsed).toBeLessThan(2000 + 1500); // debounce + one sync, with slack for slow CI
      expect(elapsed).toBeGreaterThanOrEqual(1900); // it did wait for the debounce
      expect(log.every((l) => /^\d{4}-\d\d-\d\dT.* sync: /.test(l))).toBe(true);
      const n = log.length;
      await new Promise((r) => setTimeout(r, 2600)); // our own writes must not trigger another sync
      expect(log.length).toBe(n);
    } finally {
      w.stop();
    }
  }, 15000);

  it("picks up a fact added to facts/ and runs on the interval", async () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    const log: string[] = [];
    const w = startWatch(ctx, { debounceMs: 100, intervalMs: 400, log: (s) => log.push(s) });
    try {
      await until(() => log.length >= 1, 3000);
      addFact(ctx, "Prefers dark mode", { trust: "user-stated", by: "user", via: "cli" });
      await until(() => read(files(ctx).claude).includes("Prefers dark mode"), 3000);
      const n = log.length;
      await until(() => log.length >= n + 2, 3000); // interval ticks keep coming
    } finally {
      w.stop();
    }
  }, 10000);

  it("skips a tick while another sync holds the lock", async () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    writeFileSync(paths(ctx).lock, "12345");
    const log: string[] = [];
    const w = startWatch(ctx, { debounceMs: 50, intervalMs: 60_000, log: (s) => log.push(s) });
    try {
      await until(() => log.length >= 1, 3000);
      expect(log[0]).toMatch(/skipped: another memplane sync is running/);
      expect(read(join(ctx.store, ".memplane", "sync.lock"))).toBe("12345"); // not stolen
    } finally {
      w.stop();
    }
  });
});

describe("memplane watch: edits during a sync", () => {
  it("does not mistake a user edit made while a sync runs for its own write", async () => {
    const ctx = fakeHome({ agents: ["hermes", "claude-code"] });
    const f = files(ctx);
    init(ctx);
    const log: string[] = [];
    let first = true;
    const w = startWatch(ctx, {
      debounceMs: 100,
      intervalMs: 60_000,
      log: (s) => log.push(s),
      sync: (c) => {
        if (first) {
          first = false;
          writeFileSync(f.hermesMemory, "Edited by the user mid-sync"); // lands while the sync is running
          return { reports: [], skippedTargets: [], commit: null };
        }
        return runSync(c);
      },
    });
    try {
      await until(() => read(f.claude).includes("- Edited by the user mid-sync"), 3000);
    } finally {
      w.stop();
    }
  });
});

describe("memplane watch: project files", () => {
  it("syncs an edit made inside a project's CLAUDE.local.md", async () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    const repo = join(ctx.home, "code", "app");
    mkdirSync(repo, { recursive: true });
    projectAdd(ctx, "app", repo);
    addFact(ctx, "App fact", { trust: "user-stated", by: "user", via: "cli", scope: "project:app" });
    const local = join(repo, "CLAUDE.local.md");
    const log: string[] = [];
    const w = startWatch(ctx, { debounceMs: 100, intervalMs: 60_000, log: (s) => log.push(s) });
    try {
      await until(() => read(local).includes("- App fact"), 3000);
      await new Promise((r) => setTimeout(r, 300));
      writeFileSync(
        local,
        read(local).replace("<!-- memplane:end -->", "- Learned in the project\n<!-- memplane:end -->"),
      );
      await until(() => loadCandidates(ctx).candidates.some((c) => c.text === "Learned in the project"), 3000);
    } finally {
      w.stop();
    }
  });
});

it("recovers when a config edit temporarily leaves invalid TOML", async () => {
  const ctx = fakeHome({ agents: [] });
  init(ctx);
  const log: string[] = [];
  const w = startWatch(ctx, { debounceMs: 30, intervalMs: 100, log: (s) => log.push(s) });
  try {
    await until(() => log.length > 0, 3000);
    writeFileSync(paths(ctx).config, "[unfinished");
    await until(() => log.some((l) => l.includes("error:")), 3000);
    const n = log.length;
    writeFileSync(paths(ctx).config, "scopes = []\n");
    await until(() => log.slice(n).some((l) => l.includes("updated")), 3000);
  } finally {
    w.stop();
  }
});
