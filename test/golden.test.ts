import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addFact, init } from "../src/store.js";
import { runSync } from "../src/sync/run.js";
import { fakeHome, files } from "./helpers.js";

const FIX = join(import.meta.dirname, "fixtures");
const BEGIN_PREFIX = "<!-- memplane:begin";
const END = "<!-- memplane:end -->";

/** Text outside a well-formed block, computed independently of src/adapters/block.ts. */
function outside(s: string): { before: string; after: string } {
  const e = s.indexOf(END);
  const b = s.lastIndexOf(`${BEGIN_PREFIX} (managed`, e);
  return { before: s.slice(0, b), after: s.slice(e + END.length) };
}

function setup() {
  const ctx = fakeHome();
  const f = files(ctx);
  copyFileSync(join(FIX, "claude-code", "CLAUDE.md"), f.claude);
  copyFileSync(join(FIX, "codex", "AGENTS.md"), f.codex);
  copyFileSync(join(FIX, "openclaw", "USER.md"), f.openclawUser);
  copyFileSync(join(FIX, "openclaw", "MEMORY.md"), f.openclawMemory);
  init(ctx);
  addFact(ctx, "Uses pnpm, never npm", { trust: "user-stated", by: "user", via: "cli", file: "preferences.md" });
  addFact(ctx, "Self-hosts Gitea 🦊 for side projects", {
    trust: "user-stated",
    by: "user",
    via: "cli",
    file: "environment.md",
  });
  return { ctx, f };
}

const original = (agent: string, name: string) => readFileSync(join(FIX, agent, name), "utf8");
const read = (p: string) => readFileSync(p, "utf8");

describe("golden: content outside the managed block is byte-identical", () => {
  it("appends to a file without a block, keeping every original byte as a prefix", () => {
    const { ctx, f } = setup();
    runSync(ctx);
    for (const [path, agent, name] of [
      [f.claude, "claude-code", "CLAUDE.md"],
      [f.codex, "codex", "AGENTS.md"],
      [f.openclawMemory, "openclaw", "MEMORY.md"],
    ] as const) {
      const o = original(agent, name);
      const r = read(path);
      expect(r.startsWith(o)).toBe(true);
      expect(r.slice(o.length)).toMatch(/^(\r?\n){1,2}<!-- memplane:begin \(managed[\s\S]*<!-- memplane:end -->\r?\n$/);
    }
  });

  it("replaces an existing block in the middle of a file and keeps both sides", () => {
    const { ctx, f } = setup();
    runSync(ctx);
    const o = outside(original("openclaw", "USER.md"));
    const r = outside(read(f.openclawUser));
    expect(r).toEqual(o);
    expect(read(f.openclawUser)).toContain("- Uses pnpm, never npm");
  });

  it("stays byte-identical outside the block across repeated syncs and a fact change", () => {
    const { ctx, f } = setup();
    runSync(ctx);
    const first = Object.fromEntries([f.claude, f.codex, f.openclawUser, f.openclawMemory].map((p) => [p, read(p)]));
    runSync(ctx);
    for (const [p, s] of Object.entries(first)) expect(read(p)).toBe(s); // idempotent
    addFact(ctx, "Prefers dark mode", { trust: "user-stated", by: "user", via: "cli", file: "preferences.md" });
    runSync(ctx);
    for (const [p, s] of Object.entries(first)) expect(outside(read(p))).toEqual(outside(s));
  });

  it("keeps CRLF files CRLF", () => {
    const { ctx, f } = setup();
    runSync(ctx);
    const r = read(f.codex);
    expect(r).toContain("- Uses pnpm, never npm\r\n");
    expect(r.replace(/\r\n/g, "")).not.toContain("\n");
  });

  it("never reads list items outside the block as memory, and keeps a user-quoted marker", () => {
    const { ctx, f } = setup();
    runSync(ctx);
    runSync(ctx);
    expect(existsSync(join(ctx.store, "facts", "from-claude-code.md"))).toBe(false);
    const r = read(f.claude);
    expect(r.startsWith(original("claude-code", "CLAUDE.md"))).toBe(true);
    expect(r.match(/<!-- memplane:end -->/g)).toHaveLength(1);
  });

  it("leaves a file untouched when it has no block and there is nothing to project", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    copyFileSync(join(FIX, "claude-code", "CLAUDE.md"), files(ctx).claude);
    init(ctx);
    runSync(ctx);
    expect(read(files(ctx).claude)).toBe(original("claude-code", "CLAUDE.md"));
  });

  it("does not touch a block whose end marker the user deleted", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    const f = files(ctx);
    const broken =
      "# Rules\n<!-- memplane:begin (managed; edit in ~/.memplane, not here) -->\n- a\n\nUser text after\n";
    writeFileSync(f.claude, broken);
    init(ctx);
    addFact(ctx, "Uses pnpm", { trust: "user-stated", by: "user", via: "cli" });
    runSync(ctx);
    runSync(ctx);
    expect(read(f.claude).startsWith(broken)).toBe(true);
    expect(read(f.claude)).toContain("User text after");
  });
});

describe("agent files managed by a dotfile manager", () => {
  it.skipIf(process.platform === "win32")("writes through a symlink and keeps the file's mode", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    const f = files(ctx);
    const real = join(ctx.home, "dotfiles", "CLAUDE.md");
    mkdirSync(join(ctx.home, "dotfiles"));
    writeFileSync(real, "# Rules\n", { mode: 0o644 });
    chmodSync(real, 0o644);
    rmSync(f.claude);
    symlinkSync(real, f.claude);
    init(ctx);
    addFact(ctx, "Uses pnpm", { trust: "user-stated", by: "user", via: "cli" });
    runSync(ctx);
    expect(lstatSync(f.claude).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, "utf8")).toContain("- Uses pnpm");
    expect(statSync(real).mode & 0o777).toBe(0o644);
  });
});

describe("dangling symlinks", () => {
  it.skipIf(process.platform === "win32")(
    "writes to the missing target of a dangling symlink and keeps the link",
    () => {
      const ctx = fakeHome({ agents: ["claude-code"] });
      const f = files(ctx);
      const real = join(ctx.home, "dotfiles", "claude", "CLAUDE.md");
      rmSync(f.claude);
      symlinkSync(real, f.claude); // target does not exist yet
      init(ctx);
      addFact(ctx, "Uses pnpm", { trust: "user-stated", by: "user", via: "cli" });
      runSync(ctx);
      expect(lstatSync(f.claude).isSymbolicLink()).toBe(true);
      expect(readFileSync(real, "utf8")).toContain("- Uses pnpm");
    },
  );
});
