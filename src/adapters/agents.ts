import { existsSync, readFileSync } from "node:fs";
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
  // Personal per-project file (docs: "Local instructions ./CLAUDE.local.md: personal project-specific preferences").
  projectFiles: (p) => [{ path: join(p, "CLAUDE.local.md"), role: "all", maxChars: 4000 }],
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

/**
 * Gemini CLI (https://geminicli.com/docs/cli/gemini-md): loads the global context file ~/.gemini/GEMINI.md every
 * session; `context.fileName` in ~/.gemini/settings.json can rename it (string or list; the first name is used).
 * Its memory tool edits Markdown memory files directly (https://geminicli.com/docs/tools/memory).
 * Harvest: bullets under a "Gemini Added Memories" heading outside our block, read-only.
 * TODO(verify): that heading (older versions used it; current docs name no section) and the per-project private
 * memory folder, whose location the docs do not give.
 */
const geminiDir = (home: string, path?: string) => path ?? join(home, ".gemini");

/** A plain file name only: anything with a path separator or `..` is ignored (no writes outside ~/.gemini). */
const plainName = (n: unknown): n is string =>
  typeof n === "string" && n.length > 0 && !/[/\\]/.test(n) && n !== "." && n !== ".." && !n.includes("..");

export function geminiContextFile(dir: string): string {
  const p = join(dir, "settings.json");
  if (existsSync(p)) {
    try {
      const fileName = (JSON.parse(readFileSync(p, "utf8")) as { context?: { fileName?: unknown } }).context?.fileName;
      const first = Array.isArray(fileName) ? fileName[0] : fileName;
      if (plainName(first)) return join(dir, first);
    } catch {
      // unreadable settings: Gemini's default name
    }
  }
  return join(dir, "GEMINI.md");
}

/** Bullets under a "Gemini Added Memories" heading (up to the next heading), outside memplane's block. */
export function parseGeminiMemories(content: string): string[] {
  const { before, after } = splitBlock(content);
  const out: string[] = [];
  for (const part of [before, after]) {
    let inSection = false;
    const lines: string[] = [];
    for (const line of part.split(/\r?\n/)) {
      const h = /^#{1,6}\s+(.*)$/.exec(line);
      if (h) {
        inSection = /gemini added memories/i.test(h[1]);
        continue;
      }
      if (inSection) lines.push(line);
    }
    out.push(...parseBullets(lines.join("\n")));
  }
  return out;
}

export const geminiCli = blockAdapter({
  name: "gemini-cli",
  detect: (home, cfg) => existsSync(geminiDir(home, cfg?.path)),
  files: (home, cfg) => [{ path: geminiContextFile(geminiDir(home, cfg?.path)), role: "all", maxChars: 4000 }],
  sources: (home, cfg) => {
    const path = geminiContextFile(geminiDir(home, cfg?.path));
    return existsSync(path)
      ? [{ path, parse: (c: string) => ({ role: "memory" as const, entries: parseGeminiMemories(c) }) }]
      : [];
  },
});

/**
 * OpenCode (https://opencode.ai/docs/rules/): loads the global ~/.config/opencode/AGENTS.md, then project AGENTS.md
 * files. "Without a global ~/.config/opencode/AGENTS.md, it reads ~/.claude/CLAUDE.md." So memplane never creates the
 * file unless `create = true`: creating it would silently hide the user's Claude Code rules from OpenCode.
 * TODO(verify): XDG_CONFIG_HOME is honored (the docs only show ~/.config).
 */
const opencodeDir = (home: string, path?: string) =>
  path ?? join(process.env.XDG_CONFIG_HOME || join(home, ".config"), "opencode");

export const opencode = blockAdapter({
  name: "opencode",
  detect: (home, cfg) => existsSync(opencodeDir(home, cfg?.path)),
  files: (home, cfg) => {
    const path = join(opencodeDir(home, cfg?.path), "AGENTS.md");
    return existsSync(path) || cfg?.create ? [{ path, role: "all", maxChars: 4000 }] : [];
  },
  diagnose: (home, cfg, targetEnabled) => {
    const path = join(opencodeDir(home, cfg?.path), "AGENTS.md");
    if (existsSync(path) || cfg?.create) return [];
    const claude = join(home, ".claude", "CLAUDE.md");
    return targetEnabled?.("claude-code") === false
      ? [
          `opencode: no ${path} and the claude-code target is disabled, so OpenCode will not see memplane. Set create = true under [targets.opencode] (OpenCode then stops reading ${claude}).`,
        ]
      : [
          `!opencode: no ${path}, so OpenCode reads ${claude}, which holds memplane's block. Not creating it (that would hide CLAUDE.md from OpenCode).`,
        ];
  },
});

/**
 * Cursor (https://cursor.com/docs/context/rules): project rules are `.mdc` files in `<project>/.cursor/rules` with
 * `description` / `globs` / `alwaysApply` frontmatter. User Rules live in Cursor's settings, not in a file, so memplane
 * has no user-level Cursor file: it writes its own rule, `.cursor/rules/memplane.mdc` (`alwaysApply: true`), into each
 * configured project, with global facts plus that project's facts.
 * TODO(verify): detection by ~/.cursor, and that Cursor loads the rule (BLOCKED.md).
 */
export const cursor = blockAdapter({
  name: "cursor",
  detect: (home, cfg) => existsSync(cfg?.path ?? join(home, ".cursor")),
  files: () => [],
  projectFiles: (p) => [
    { path: join(p, ".cursor", "rules", "memplane.mdc"), role: "all", maxChars: 4000, scopes: ["global"] },
  ],
  newFile: '---\ndescription: "memplane: the user\'s shared memory"\nalwaysApply: true\n---\n',
});

export const ADAPTERS: Adapter[] = [claudeCode, codex, hermes, openclaw, geminiCli, opencode, cursor];

export const adapterByName = (name: string) => ADAPTERS.find((a) => a.name === name);
