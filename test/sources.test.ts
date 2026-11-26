import { cpSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { parseAutoMemory, parseBullets } from "../src/adapters/sources.js";
import { doctor } from "../src/doctor.js";
import { addFact, forget, init, loadCandidates } from "../src/store.js";
import { runSync } from "../src/sync/run.js";
import { fakeHome, files } from "./helpers.js";

const FIX = join(import.meta.dirname, "fixtures");

function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[relative(dir, p)] = `${readFileSync(p, "utf8")}|${statSync(p).mtimeMs}`;
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}

function setup() {
  const ctx = fakeHome();
  cpSync(join(FIX, "claude-code", "projects"), join(ctx.home, ".claude", "projects"), { recursive: true });
  cpSync(join(FIX, "codex", "memories"), join(ctx.home, ".codex", "memories"), { recursive: true });
  cpSync(join(FIX, "codex", "memories_v2"), join(ctx.home, ".codex", "memories_v2"), { recursive: true });
  cpSync(join(FIX, "openclaw", "MEMORY.md"), files(ctx).openclawMemory);
  init(ctx);
  return ctx;
}

const texts = (ctx: ReturnType<typeof setup>) =>
  loadCandidates(ctx)
    .candidates.filter((c) => !c.state.forgotten)
    .map((c) => `${c.file}: ${c.text}`)
    .sort();

describe("source parsers (pure)", () => {
  it("parses bullet lines only, outside fences", () => {
    expect(parseBullets("# H\n\n- one\n* two\n  - nested three\ntext\n```\n- fenced\n```\n-\n")).toEqual([
      "one",
      "two",
      "nested three",
    ]);
  });

  it("reads auto memory topic files by type and skips the index and project/reference notes", () => {
    const fm = (type: string) => `---\nname: x\nmetadata:\n  type: ${type}\n---\n\n- A fact\n`;
    expect(parseAutoMemory("MEMORY.md", "- [A](a.md) — hook\n")).toEqual(null);
    expect(parseAutoMemory("a.md", fm("user"))).toEqual({ role: "profile", entries: ["A fact"] });
    expect(parseAutoMemory("a.md", fm("feedback"))).toEqual({ role: "memory", entries: ["A fact"] });
    expect(parseAutoMemory("a.md", fm("project"))).toEqual(null);
    expect(parseAutoMemory("a.md", fm("reference"))).toEqual(null);
    expect(parseAutoMemory("a.md", "---\ntype: user\n---\n- Flat type key\n")).toEqual({
      role: "profile",
      entries: ["Flat type key"],
    });
  });
});

describe("read-only harvest sources", () => {
  it("harvests Claude Code auto memory, Codex memories and OpenClaw MEMORY.md outside our block", () => {
    const ctx = setup();
    runSync(ctx);
    expect(texts(ctx)).toEqual([
      "from-claude-code-profile.md: Backend developer, mostly Go and TypeScript",
      "from-claude-code-profile.md: Prefers terse answers without preamble",
      "from-claude-code.md: Runs integration tests before every push",
      "from-codex.md: Deploy target is a Hetzner VM managed with Ansible",
      "from-codex.md: Postgres 17 runs in Docker on the dev box",
      "from-codex.md: User prefers pnpm workspaces for monorepos",
      "from-codex.md: Uses Neovim with LazyVim",
      "from-codex.md: Writes commit messages in imperative mood",
      "from-openclaw.md: 2026-11-02: moved the blog to Astro 6",
      "from-openclaw.md: Home server is a Proxmox box called `forge`",
    ]);
    const learned = loadCandidates(ctx).candidates.find((c) => c.text.startsWith("Uses Neovim"));
    expect(learned?.state.events[0]).toMatchObject({ by: "agent:codex", via: "harvest", trust: "agent-inferred" });
    expect(learned?.state.events[0].source?.path).toBe(join(ctx.home, ".codex", "memories", "MEMORY.md"));
  });

  it("never writes to the sources", () => {
    const ctx = setup();
    const dirs = [
      join(ctx.home, ".claude", "projects"),
      join(ctx.home, ".codex", "memories"),
      join(ctx.home, ".codex", "memories_v2"),
    ];
    const before = dirs.map(snapshot);
    runSync(ctx);
    runSync(ctx);
    expect(dirs.map(snapshot)).toEqual(before);
    const oc = readFileSync(files(ctx).openclawMemory, "utf8");
    expect(oc.startsWith(readFileSync(join(FIX, "openclaw", "MEMORY.md"), "utf8"))).toBe(true);
  });

  it("projects a harvested fact to the other agents but not back into the agent it came from", () => {
    const ctx = setup();
    runSync(ctx);
    const f = files(ctx);
    expect(readFileSync(f.claude, "utf8")).toContain("- Uses Neovim with LazyVim");
    expect(readFileSync(f.hermesMemory, "utf8")).toContain("Uses Neovim with LazyVim");
    expect(readFileSync(f.codex, "utf8")).not.toContain("Uses Neovim");
    expect(readFileSync(f.claude, "utf8")).not.toContain("Runs integration tests");
    expect(readFileSync(f.openclawMemory, "utf8").match(/Proxmox/g)).toHaveLength(1);
  });

  it("does not project a fact back into an agent that already has it natively, even if the user stated it first", () => {
    const ctx = setup();
    addFact(ctx, "Uses Neovim with LazyVim", { trust: "user-stated", by: "user", via: "cli" });
    runSync(ctx);
    expect(readFileSync(files(ctx).codex, "utf8")).not.toContain("Uses Neovim");
    expect(readFileSync(files(ctx).claude, "utf8")).toContain("- Uses Neovim with LazyVim");
    const c = loadCandidates(ctx).candidates.find((x) => x.text === "Uses Neovim with LazyVim");
    expect(c?.state.trust).toBe("user-stated");
    expect(c?.state.demotedFor.has("codex")).toBe(true);
  });

  it("does not re-harvest seen entries or forgotten ones", () => {
    const ctx = setup();
    runSync(ctx);
    const n = texts(ctx).length;
    runSync(ctx);
    expect(texts(ctx)).toHaveLength(n);
    const neovim = loadCandidates(ctx).candidates.find((c) => c.text.startsWith("Uses Neovim"));
    forget(ctx, neovim?.id ?? "", "user");
    runSync(ctx);
    runSync(ctx);
    expect(texts(ctx).some((t) => t.includes("Neovim"))).toBe(false);
    expect(readFileSync(files(ctx).claude, "utf8")).not.toContain("Neovim");
  });

  it("doctor lists the sources it reads", () => {
    const ctx = setup();
    const out = doctor(ctx)
      .map((c) => `${c.label} ${c.detail ?? ""}`)
      .join("\n");
    expect(out).toContain("claude-code: reads (never writes)");
    expect(out).toContain(join(".codex", "memories", "memory_summary.md"));
  });
});
