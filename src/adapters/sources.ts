import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Role } from "./types.js";

/**
 * Read-only harvest sources: memory files an agent writes for itself (Claude Code auto memory, Codex memories)
 * or user text outside memplane's block. memplane reads them and NEVER writes to them (CLAUDE.md invariant 10).
 */
export interface SourceFile {
  path: string;
  /** Entries in the file, with the target role they belong to, or null to skip the file. */
  parse: (content: string) => { role: Role; entries: string[] } | null;
}

/** Strip a leading YAML frontmatter block. Returns [frontmatter, body]. */
export function splitFrontmatter(md: string): [string, string] {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(md);
  return m ? [m[1], md.slice(m[0].length)] : ["", md.replace(/^﻿/, "")];
}

/** Markdown list items (`-`, `*`, `+`, any indent), outside fenced code blocks and frontmatter. */
export function parseBullets(md: string): string[] {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of splitFrontmatter(md)[1].split(/\r?\n/)) {
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (fence === null) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const m = /^\s*[-*+]\s+(?:\[[ xX]\]\s+)?(.*\S)\s*$/.exec(line);
    if (m) out.push(m[1]);
  }
  return out;
}

/**
 * Claude Code auto memory (https://code.claude.com/docs/en/memory, "Auto memory"): a MEMORY.md index of links plus
 * one topic file per memory, its kind in a frontmatter `type` field (user, feedback, project, reference).
 * - MEMORY.md is only an index of pointers: skipped.
 * - `project` and `reference` notes are bound to one repository: skipped until project scopes exist (M2).
 * - `user` notes feed the profile role; everything else the memory role.
 * TODO(verify): exact frontmatter shape (`type:` vs `metadata.type:`) against a real install; both are accepted.
 */
export function parseAutoMemory(name: string, content: string): { role: Role; entries: string[] } | null {
  if (name === "MEMORY.md") return null;
  const [fm] = splitFrontmatter(content);
  const type = /^\s*type:\s*["']?([\w-]+)/m.exec(fm)?.[1]?.toLowerCase();
  if (type === "project" || type === "reference") return null;
  return { role: type === "user" ? "profile" : "memory", entries: parseBullets(content) };
}

const mdFiles = (dir: string, recursive: boolean): string[] => {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    if (d.isDirectory()) return recursive ? mdFiles(p, true) : [];
    return d.isFile() && d.name.endsWith(".md") ? [p] : [];
  });
};

const expandHome = (p: string, home: string) => p.replace(/^~(?=[/\\]|$)/, home);

/** `autoMemoryDirectory` from the user-scope settings.json, if set (project scopes are not read). */
function autoMemoryDirectory(claudeDir: string, home: string): string | null {
  const p = join(claudeDir, "settings.json");
  if (!existsSync(p)) return null;
  try {
    const v = (JSON.parse(readFileSync(p, "utf8")) as { autoMemoryDirectory?: unknown }).autoMemoryDirectory;
    return typeof v === "string" && v ? expandHome(v, home) : null;
  } catch {
    return null;
  }
}

export function claudeAutoMemorySources(claudeDir: string, home: string): SourceFile[] {
  const projects = join(claudeDir, "projects");
  const dirs = existsSync(projects)
    ? readdirSync(projects, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => join(projects, d.name, "memory"))
    : [];
  const custom = autoMemoryDirectory(claudeDir, home);
  if (custom) dirs.push(custom);
  return dirs.flatMap((d) =>
    mdFiles(d, false).map((path) => ({
      path,
      parse: (c: string) => parseAutoMemory(path.split(/[/\\]/).pop() ?? "", c),
    })),
  );
}

/**
 * Codex local memories (https://learn.chatgpt.com/docs/customization/memories): `$CODEX_HOME/memories/` (v1) or
 * `$CODEX_HOME/memories_v2/`. v1 file names `memory_summary.md` and `MEMORY.md` come from OpenClaw's import docs
 * (https://docs.openclaw.ai/concepts/memory.md). The v2 layout is undocumented: TODO(verify), every `*.md` is read.
 */
export function codexMemorySources(codexDir: string): SourceFile[] {
  const bullets = (c: string) => ({ role: "memory" as Role, entries: parseBullets(c) });
  const v1 = ["memory_summary.md", "MEMORY.md"].map((n) => join(codexDir, "memories", n)).filter((p) => existsSync(p));
  return [...v1, ...mdFiles(join(codexDir, "memories_v2"), true)].map((path) => ({ path, parse: bullets }));
}
