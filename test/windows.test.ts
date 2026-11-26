import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/config.js";
import { readLedger } from "../src/core/ledger.js";
import { paths } from "../src/paths.js";
import { addFact, forget, init, listInbox, loadCandidates, tombstoneHashes, updateFact } from "../src/store.js";
import { renameWithRetry } from "../src/sync/fsutil.js";
import { runSync } from "../src/sync/run.js";
import { fakeHome, files } from "./helpers.js";

const toCRLF = (p: string) => writeFileSync(p, readFileSync(p, "utf8").replace(/\r?\n/g, "\r\n"));

describe("Windows: paths", () => {
  it("expands ~ followed by a backslash, and accepts TOML literal strings for Windows paths", () => {
    const c = parseConfig(
      "[targets.hermes]\npath = '~\\agents\\hermes'\n[targets.codex]\npath = 'C:\\Users\\sam\\.codex'\n",
      "C:\\Users\\sam",
    );
    expect(c.targets.hermes.path).toBe("C:\\Users\\sam\\agents\\hermes");
    expect(c.targets.codex.path).toBe("C:\\Users\\sam\\.codex");
  });
});

describe("Windows: CRLF store files (git autocrlf checkouts)", () => {
  it("reads, updates and forgets facts in CRLF fact files without breaking other lines", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    const a = addFact(ctx, "Uses pnpm", { trust: "user-stated", by: "user", via: "cli", file: "preferences.md" });
    const b = addFact(ctx, "Prefers dark mode", {
      trust: "user-stated",
      by: "user",
      via: "cli",
      file: "preferences.md",
    });
    const c = addFact(ctx, "Timezone America/Chicago", {
      trust: "user-stated",
      by: "user",
      via: "cli",
      file: "preferences.md",
    });
    const pref = join(ctx.store, "facts", "preferences.md");
    toCRLF(pref);
    expect(loadCandidates(ctx).candidates.map((x) => x.text)).toEqual([
      "Uses pnpm",
      "Prefers dark mode",
      "Timezone America/Chicago",
    ]);
    updateFact(ctx, b, "Prefers dark mode everywhere", { by: "user", via: "cli" });
    forget(ctx, a, "user");
    const txt = readFileSync(pref, "utf8");
    expect(txt).toContain(`- Prefers dark mode everywhere ^${b}\r\n`);
    expect(txt).toContain(`- Timezone America/Chicago ^${c}\r\n`);
    expect(txt).not.toContain("Uses pnpm");
    expect(loadCandidates(ctx).candidates.map((x) => x.text)).toEqual([
      "Prefers dark mode everywhere",
      "Timezone America/Chicago",
    ]);
  });

  it("reads CRLF ledger, tombstone and inbox lines", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    const id = addFact(ctx, "Uses pnpm", { trust: "user-stated", by: "user", via: "cli" });
    forget(ctx, id, "user");
    writeFileSync(
      paths(ctx).inbox,
      `${JSON.stringify({ cid: "c1", kind: "fact", text: "x", by: "u", via: "cli", reasons: [], at: "2026-11-26T00:00:00Z" })}\n`,
    );
    for (const p of [paths(ctx).ledger, paths(ctx).tombstones, paths(ctx).inbox]) toCRLF(p);
    expect(readLedger(paths(ctx).ledger).map((e) => e.op)).toEqual(["add", "forget"]);
    expect(tombstoneHashes(ctx).size).toBe(1);
    expect([...tombstoneHashes(ctx)][0]).toMatch(/^[0-9a-f]{16}$/);
    expect(listInbox(ctx)).toHaveLength(1);
    runSync(ctx); // and a sync over CRLF files works
  });

  it("pins the store's text files to LF so every machine sees the same bytes", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    expect(readFileSync(join(ctx.store, ".gitattributes"), "utf8")).toContain("* text=auto eol=lf");
    expect(readFileSync(files(ctx).claude, "utf8")).not.toContain("\r");
  });
});

describe("Windows: atomic rename retries a locked target", () => {
  it("retries EPERM/EBUSY/EACCES a few times, then gives up with the error", () => {
    let calls = 0;
    const flaky = () => {
      calls++;
      if (calls < 3) throw Object.assign(new Error("locked"), { code: "EPERM" });
    };
    renameWithRetry("a", "b", flaky, 0);
    expect(calls).toBe(3);

    const always = () => {
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    };
    expect(() => renameWithRetry("a", "b", always, 0)).toThrow("busy");
    const other = () => {
      throw Object.assign(new Error("nope"), { code: "ENOENT" });
    };
    expect(() => renameWithRetry("a", "b", other, 0)).toThrow("nope");
  });
});
