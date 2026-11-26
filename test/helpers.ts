import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Ctx } from "../src/paths.js";

/** A throwaway HOME with all four agents "installed". Never point tests at the real home directory. */
export type Agent = "claude-code" | "codex" | "hermes" | "openclaw" | "gemini-cli" | "opencode" | "cursor";

export function fakeHome(opts: { agents?: Agent[] } = {}): Ctx {
  delete process.env.HERMES_HOME;
  delete process.env.CODEX_HOME;
  delete process.env.MEMPLANE_HOME;
  delete process.env.XDG_CONFIG_HOME;
  const home = mkdtempSync(join(tmpdir(), "memplane-home-"));
  const agents = opts.agents ?? ["claude-code", "codex", "hermes", "openclaw"];
  if (agents.includes("claude-code")) {
    mkdirSync(join(home, ".claude"), { recursive: true });
    writeFileSync(join(home, ".claude", "CLAUDE.md"), "# My global rules\n\n- Always run tests before committing\n");
  }
  if (agents.includes("codex")) mkdirSync(join(home, ".codex"), { recursive: true });
  if (agents.includes("hermes")) mkdirSync(join(home, ".hermes", "memories"), { recursive: true });
  if (agents.includes("openclaw")) mkdirSync(join(home, ".openclaw", "workspace"), { recursive: true });
  if (agents.includes("gemini-cli")) mkdirSync(join(home, ".gemini"), { recursive: true });
  if (agents.includes("cursor")) mkdirSync(join(home, ".cursor"), { recursive: true });
  if (agents.includes("opencode")) mkdirSync(join(home, ".config", "opencode"), { recursive: true });
  return { home, store: join(home, ".memplane") };
}

export const files = (ctx: Ctx) => ({
  claude: join(ctx.home, ".claude", "CLAUDE.md"),
  codex: join(ctx.home, ".codex", "AGENTS.md"),
  hermesUser: join(ctx.home, ".hermes", "memories", "USER.md"),
  hermesMemory: join(ctx.home, ".hermes", "memories", "MEMORY.md"),
  openclawUser: join(ctx.home, ".openclaw", "workspace", "USER.md"),
  openclawMemory: join(ctx.home, ".openclaw", "workspace", "MEMORY.md"),
  gemini: join(ctx.home, ".gemini", "GEMINI.md"),
  opencode: join(ctx.home, ".config", "opencode", "AGENTS.md"),
});
