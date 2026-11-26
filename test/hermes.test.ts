import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hermes, parseHermes } from "../src/adapters/hermes.js";
import { addFact, init } from "../src/store.js";
import { runSync } from "../src/sync/run.js";
import { fakeHome, files } from "./helpers.js";

const FIX = join(import.meta.dirname, "fixtures", "hermes");
const readOr = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : "");
const fixture = (name: string) => readFileSync(join(FIX, name), "utf8");

function hermesHome() {
  const ctx = fakeHome({ agents: ["hermes"] });
  const f = files(ctx);
  copyFileSync(join(FIX, "MEMORY.md"), f.hermesMemory);
  copyFileSync(join(FIX, "USER.md"), f.hermesUser);
  return { ctx, f };
}

describe("hermes on-disk format (golden)", () => {
  it("parses entries the way Hermes does: full delimiter only, multi-line kept, bare § kept", () => {
    const entries = parseHermes(fixture("MEMORY.md"));
    expect(entries).toHaveLength(4);
    expect(entries[2]).toBe(
      "The staging server (10.0.1.50) needs SSH port 2222, not 22.\nDeploy with `make deploy` from the repo root.",
    );
    expect(entries[3]).toContain('"§ 7 BGB"');
  });

  it("strips a UTF-8 BOM and accepts CRLF delimiters", () => {
    expect(parseHermes("\uFEFFa\r\n§\r\nb")).toEqual(["a", "b"]);
  });

  it("round-trips a Hermes file byte for byte", () => {
    const { ctx } = hermesHome();
    const file = hermes.files(ctx.home)[1];
    const { entries } = hermes.read(file);
    expect(hermes.render(file, entries, [])).toBe(fixture("MEMORY.md"));
  });

  it("sync keeps every Hermes entry unchanged and writes in Hermes's own format", () => {
    const { ctx, f } = hermesHome();
    init(ctx);
    addFact(ctx, "Self-hosts Gitea for side projects", {
      trust: "user-stated",
      by: "user",
      via: "cli",
      file: "environment.md",
    });
    runSync(ctx);
    const after = readFileSync(f.hermesMemory, "utf8");
    const original = parseHermes(fixture("MEMORY.md"));
    expect(parseHermes(after).slice(0, original.length)).toEqual(original);
    expect(after.startsWith(fixture("MEMORY.md"))).toBe(true);
    expect(after).toBe(`${fixture("MEMORY.md")}\n§\nSelf-hosts Gitea for side projects`);
    expect(after.endsWith("\n")).toBe(false);
    // A second sync changes nothing.
    runSync(ctx);
    expect(readFileSync(f.hermesMemory, "utf8")).toBe(after);
  });

  it("does not project a duplicate of a harvested multi-line entry", () => {
    const { ctx, f } = hermesHome();
    init(ctx);
    runSync(ctx); // harvests the four entries; the multi-line one is stored flattened
    runSync(ctx);
    const entries = parseHermes(readFileSync(f.hermesMemory, "utf8"));
    expect(entries).toEqual(parseHermes(fixture("MEMORY.md")));
  });

  it("routes entries harvested from USER.md to profile targets only", () => {
    const ctx = fakeHome({ agents: ["hermes", "openclaw"] });
    const f = files(ctx);
    copyFileSync(join(FIX, "USER.md"), f.hermesUser);
    init(ctx);
    runSync(ctx);
    expect(readFileSync(join(ctx.store, "facts", "from-hermes-profile.md"), "utf8")).toContain("Prefers TypeScript");
    expect(readFileSync(f.openclawUser, "utf8")).toContain("Prefers TypeScript over JavaScript");
    expect(readOr(f.openclawMemory)).not.toContain("Prefers TypeScript");
    expect(readOr(f.hermesMemory)).not.toContain("Prefers TypeScript");
  });

  it("removing every entry leaves an empty file, not a stray delimiter", () => {
    const { ctx, f } = hermesHome();
    init(ctx);
    writeFileSync(f.hermesMemory, "");
    runSync(ctx);
    expect(readFileSync(f.hermesMemory, "utf8")).toBe("");
  });
});

describe("hermes config.yaml limits", () => {
  const withConfig = (yaml: string) => {
    const ctx = fakeHome({ agents: ["hermes"] });
    writeFileSync(join(ctx.home, ".hermes", "config.yaml"), yaml);
    return ctx;
  };
  const budgets = (home: string, cfg?: Parameters<typeof hermes.files>[1]) =>
    Object.fromEntries(hermes.files(home, cfg).map((f) => [f.path.split(/[/\\]/).pop(), f.budget.max]));

  it("reads memory.memory_char_limit and memory.user_char_limit", () => {
    const ctx = withConfig(fixture("config.yaml"));
    expect(budgets(ctx.home)).toEqual({ "USER.md": 1500, "MEMORY.md": 3000 });
  });

  it("falls back to the documented defaults without a config", () => {
    const ctx = fakeHome({ agents: ["hermes"] });
    expect(budgets(ctx.home)).toEqual({ "USER.md": 1375, "MEMORY.md": 2200 });
  });

  it("lets max_chars in memplane.toml win", () => {
    const ctx = withConfig(fixture("config.yaml"));
    expect(budgets(ctx.home, { enabled: true, share_of_budget: 0.5, max_chars: 900 })).toEqual({
      "USER.md": 900,
      "MEMORY.md": 900,
    });
  });

  it("ignores keys of the same name outside the memory section, and comments", () => {
    const ctx = withConfig(
      "display:\n  memory_char_limit: 1\nmemory:\n  # memory_char_limit: 5\n  memory_char_limit: 2500 # tuned\n\n  nested:\n    user_char_limit: 7\nother: 1\n",
    );
    expect(budgets(ctx.home)).toEqual({ "USER.md": 1375, "MEMORY.md": 2500 });
  });

  it("skips a store Hermes has disabled", () => {
    const ctx = withConfig("memory:\n  memory_enabled: false\n  user_profile_enabled: true\n");
    expect(Object.keys(budgets(ctx.home))).toEqual(["USER.md"]);
  });

  it("uses the limit during sync", () => {
    const ctx = withConfig("memory:\n  memory_char_limit: 120\n");
    init(ctx);
    for (let i = 0; i < 10; i++)
      addFact(ctx, `Environment fact ${i} padded out to take some room`, {
        trust: "user-stated",
        by: "user",
        via: "cli",
        file: "environment.md",
      });
    runSync(ctx);
    expect([...readFileSync(files(ctx).hermesMemory, "utf8")].length).toBeLessThanOrEqual(60); // share 0.5
  });
});
