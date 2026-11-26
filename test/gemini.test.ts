import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { geminiCli } from "../src/adapters/agents.js";
import { addFact, init, loadCandidates } from "../src/store.js";
import { runSync } from "../src/sync/run.js";
import { fakeHome, files } from "./helpers.js";

const FIX = join(import.meta.dirname, "fixtures", "gemini-cli");
const original = readFileSync(join(FIX, "GEMINI.md"), "utf8");

function setup() {
  const ctx = fakeHome({ agents: ["gemini-cli"] });
  copyFileSync(join(FIX, "GEMINI.md"), files(ctx).gemini);
  init(ctx);
  addFact(ctx, "Uses pnpm, never npm", { trust: "user-stated", by: "user", via: "cli", file: "preferences.md" });
  return ctx;
}

describe("Gemini CLI adapter", () => {
  it("projects into a managed block in ~/.gemini/GEMINI.md and keeps every other byte", () => {
    const ctx = setup();
    runSync(ctx);
    const r = readFileSync(files(ctx).gemini, "utf8");
    expect(r.startsWith(original)).toBe(true);
    expect(r).toContain("- Uses pnpm, never npm");
    runSync(ctx);
    expect(readFileSync(files(ctx).gemini, "utf8")).toBe(r);
  });

  it("harvests the bullets Gemini saved under 'Gemini Added Memories', read-only, and not the user's instructions", () => {
    const ctx = setup();
    runSync(ctx);
    const learned = loadCandidates(ctx)
      .candidates.filter((c) => c.file === "from-gemini-cli.md")
      .map((c) => c.text);
    expect(learned).toEqual(["My preferred shell is fish", "I deploy side projects to a Hetzner VM"]);
    // ...and does not project them back as a second copy into GEMINI.md
    expect(readFileSync(files(ctx).gemini, "utf8").match(/preferred shell is fish/g)).toHaveLength(1);
  });

  it("writes to the first name in settings.json context.fileName", () => {
    const ctx = fakeHome({ agents: ["gemini-cli"] });
    writeFileSync(
      join(ctx.home, ".gemini", "settings.json"),
      JSON.stringify({ context: { fileName: ["AGENTS.md", "GEMINI.md"] } }),
    );
    expect(geminiCli.files(ctx.home)[0].path).toBe(join(ctx.home, ".gemini", "AGENTS.md"));
  });

  it("ignores a context.fileName that is not a plain file name (no path traversal)", () => {
    const ctx = fakeHome({ agents: ["gemini-cli"] });
    for (const bad of ["../.bashrc", "/etc/passwd", "sub/GEMINI.md", "..\\x.md", ""]) {
      writeFileSync(join(ctx.home, ".gemini", "settings.json"), JSON.stringify({ context: { fileName: bad } }));
      expect(geminiCli.files(ctx.home)[0].path).toBe(join(ctx.home, ".gemini", "GEMINI.md"));
    }
    writeFileSync(join(ctx.home, ".gemini", "settings.json"), "{ not json");
    expect(geminiCli.files(ctx.home)[0].path).toBe(join(ctx.home, ".gemini", "GEMINI.md"));
  });

  it("is skipped when Gemini CLI is not installed", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    const r = runSync(ctx);
    expect(r.skippedTargets).toContainEqual({ target: "gemini-cli", reason: "not installed" });
    expect(existsSync(join(ctx.home, ".gemini"))).toBe(false);
  });
});
