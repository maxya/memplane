import { existsSync } from "node:fs";
import { join } from "node:path";
import { blockAdapter, splitBlock } from "./block.js";
import { hermes } from "./hermes.js";
import { claudeAutoMemorySources, codexMemorySources, parseBullets, type SourceFile } from "./sources.js";
import type { Adapter } from "./types.js";

/**
 * Claude Code: loads ~/.claude/CLAUDE.md (user scope) every session.
 * Its auto memory (~/.claude/projects/<project>/memory/) belongs to Claude: read it, never write it.
 */
export const claudeCode = blockAdapter({
  name: "claude-code",
  detect: (home, cfg) => existsSync(cfg?.path ?? join(home, ".claude")),
  files: (home, cfg) => [{ path: join(cfg?.path ?? join(home, ".claude"), "CLAUDE.md"), role: "all", maxChars: 4000 }],
  sources: (home, cfg) => claudeAutoMemorySources(cfg?.path ?? join(home, ".claude"), home),
});

const codexHome = (home: string, path?: string) => path ?? process.env.CODEX_HOME ?? join(home, ".codex");

/**
 * Codex: reads $CODEX_HOME/AGENTS.override.md if present, otherwise AGENTS.md, then project files.
 * Combined instructions are capped by project_doc_max_bytes (32 KiB default).
 * Its memories/ folder is rewritten by Codex's own consolidation: read it, never write it.
 */
export const codex = blockAdapter({
  name: "codex",
  detect: (home, cfg) => existsSync(codexHome(home, cfg?.path)),
  files: (home, cfg) => [{ path: join(codexHome(home, cfg?.path), "AGENTS.md"), role: "all", maxChars: 4000 }],
  sources: (home, cfg) => codexMemorySources(codexHome(home, cfg?.path)),
  diagnose: (home, cfg) =>
    existsSync(join(codexHome(home, cfg?.path), "AGENTS.override.md"))
      ? ["codex: AGENTS.override.md exists, so Codex ignores AGENTS.md and will not see memplane's block."]
      : [],
});

/**
 * OpenClaw: loads USER.md and MEMORY.md from its workspace at session start.
 * Daily notes (memory/YYYY-MM-DD.md) are running context, not durable facts: not harvested.
 * The user's own bullets in USER.md / MEMORY.md, outside memplane's block, are harvested read-only.
 */
const openclawWorkspace = (home: string, path?: string) => path ?? join(home, ".openclaw", "workspace");

export const openclaw = blockAdapter({
  name: "openclaw",
  detect: (home, cfg) => existsSync(openclawWorkspace(home, cfg?.path)),
  files: (home, cfg) => {
    const ws = openclawWorkspace(home, cfg?.path);
    return [
      { path: join(ws, "USER.md"), role: "profile", maxChars: 2000 },
      { path: join(ws, "MEMORY.md"), role: "memory", maxChars: 4000 },
    ];
  },
  sources: (home, cfg) => {
    const ws = openclawWorkspace(home, cfg?.path);
    const outsideBlock =
      (role: "profile" | "memory") =>
      (c: string): ReturnType<SourceFile["parse"]> => {
        const s = splitBlock(c);
        return { role, entries: [...parseBullets(s.before), ...parseBullets(s.after)] };
      };
    return [
      { path: join(ws, "USER.md"), parse: outsideBlock("profile") },
      { path: join(ws, "MEMORY.md"), parse: outsideBlock("memory") },
    ].filter((s) => existsSync(s.path));
  },
});

export const ADAPTERS: Adapter[] = [claudeCode, codex, hermes, openclaw];

export const adapterByName = (name: string) => ADAPTERS.find((a) => a.name === name);
