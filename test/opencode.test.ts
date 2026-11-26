import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { opencode } from "../src/adapters/agents.js";
import { doctor } from "../src/doctor.js";
import { paths } from "../src/paths.js";
import { addFact, init } from "../src/store.js";
import { runSync } from "../src/sync/run.js";
import { fakeHome, files } from "./helpers.js";

const FIX = join(import.meta.dirname, "fixtures", "opencode");

describe("OpenCode adapter", () => {
  it("projects into a managed block in an existing ~/.config/opencode/AGENTS.md", () => {
    const ctx = fakeHome({ agents: ["opencode"] });
    copyFileSync(join(FIX, "AGENTS.md"), files(ctx).opencode);
    init(ctx);
    addFact(ctx, "Uses pnpm, never npm", { trust: "user-stated", by: "user", via: "cli" });
    runSync(ctx);
    const r = readFileSync(files(ctx).opencode, "utf8");
    expect(r.startsWith(readFileSync(join(FIX, "AGENTS.md"), "utf8"))).toBe(true);
    expect(r).toContain("- Uses pnpm, never npm");
  });

  it("never creates AGENTS.md by default: OpenCode would stop reading ~/.claude/CLAUDE.md", () => {
    const ctx = fakeHome({ agents: ["opencode", "claude-code"] });
    init(ctx);
    addFact(ctx, "Uses pnpm, never npm", { trust: "user-stated", by: "user", via: "cli" });
    runSync(ctx);
    expect(existsSync(files(ctx).opencode)).toBe(false);
    expect(readFileSync(files(ctx).claude, "utf8")).toContain("- Uses pnpm, never npm"); // what OpenCode reads
    const out = doctor(ctx)
      .map((c) => c.label)
      .join("\n");
    expect(out).toMatch(/opencode: no .*AGENTS\.md, so OpenCode reads .*CLAUDE\.md/);
  });

  it("warns louder when the Claude Code target is off, and creates the file when create = true", () => {
    const ctx = fakeHome({ agents: ["opencode"] });
    init(ctx);
    const cfgPath = paths(ctx).config;
    writeFileSync(
      cfgPath,
      `${readFileSync(cfgPath, "utf8")}\n`.replace(
        "[targets.claude-code]\nenabled = true",
        "[targets.claude-code]\nenabled = false",
      ),
    );
    expect(doctor(ctx).some((c) => !c.ok && /OpenCode will not see memplane/.test(c.label))).toBe(true);
    writeFileSync(
      cfgPath,
      readFileSync(cfgPath, "utf8").replace(
        "[targets.opencode]\nenabled = true",
        "[targets.opencode]\nenabled = true\ncreate = true",
      ),
    );
    addFact(ctx, "Uses pnpm, never npm", { trust: "user-stated", by: "user", via: "cli" });
    runSync(ctx);
    expect(readFileSync(files(ctx).opencode, "utf8")).toContain("- Uses pnpm, never npm");
  });

  it("honors XDG_CONFIG_HOME", () => {
    const ctx = fakeHome({ agents: ["opencode"] });
    process.env.XDG_CONFIG_HOME = join(ctx.home, "xdg");
    try {
      expect(opencode.files(ctx.home, { enabled: true, share_of_budget: 1, create: true })[0].path).toBe(
        join(ctx.home, "xdg", "opencode", "AGENTS.md"),
      );
    } finally {
      delete process.env.XDG_CONFIG_HOME;
    }
  });
});
