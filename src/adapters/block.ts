import { existsSync, readFileSync, statSync } from "node:fs";
import type { Budget } from "../core/compile.js";
import type { Adapter, Role, TargetConfig, TargetFile } from "./types.js";

/**
 * Shared logic for agents that read plain Markdown instruction files (Claude Code, Codex, OpenClaw).
 * memplane owns only the region between BEGIN and END. Everything outside it belongs to the user and
 * is never read as memory or changed.
 */
export const BEGIN = "<!-- memplane:begin (managed; edit in ~/.memplane, not here) -->";
export const END = "<!-- memplane:end -->";
export const HEADING = "## Memory (from memplane)";

export interface Split {
  before: string;
  inside: string[] | null; // list-item texts inside the block, or null if there is no block
  after: string;
}

/**
 * Only standalone marker lines delimit a block. Ignore orphan ends and quoted markers in prose or entries.
 */
export function splitBlock(content: string): Split {
  let b = -1;
  let e = -1;
  let offset = 0;
  for (const raw of content.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (line === BEGIN) b = offset;
    if (line === END && b !== -1) {
      e = offset;
      break;
    }
    offset += raw.length + 1;
  }
  if (b === -1 || e === -1) return { before: content, inside: null, after: "" };
  const body = content.slice(b + BEGIN.length, e);
  const inside = body
    .split(/\r?\n/)
    .map((l) => /^\s*[-*]\s+(.*\S)\s*$/.exec(l)?.[1])
    .filter((x): x is string => Boolean(x));
  return { before: content.slice(0, b), inside, after: content.slice(e + END.length) };
}

/** The file's line ending: CRLF if it already uses CRLF, else LF. */
export const eolOf = (content: string) => (/\r\n/.test(content) ? "\r\n" : "\n");

export function renderBlock(entries: string[], eol = "\n"): string {
  return [BEGIN, HEADING, ...entries.map((e) => `- ${e}`), END].join(eol);
}

/**
 * Replace the block's contents, or append a new block. Every byte outside the block is kept: when appending,
 * the user's text stays an exact prefix and we add only a separator, the block and a final line ending.
 */
export function spliceBlock(content: string, entries: string[]): string {
  const s = splitBlock(content);
  const eol = eolOf(content);
  if (s.inside === null) {
    if (entries.length === 0) return content;
    const sep = content === "" ? "" : content.endsWith("\n") ? eol : `${eol}${eol}`;
    return `${content}${sep}${renderBlock(entries, eol)}${eol}`;
  }
  return `${s.before}${renderBlock(entries, eol)}${s.after}`;
}

export const blockBudget = (cfg: TargetConfig | undefined, fallback: number): Budget => ({
  unit: "chars",
  max: cfg?.max_chars ?? fallback,
  separator: 3, // "\n- "
});

export function blockAdapter(opts: {
  name: string;
  detect: (home: string, cfg?: TargetConfig) => boolean;
  files: (home: string, cfg?: TargetConfig) => { path: string; role: Role; maxChars: number }[];
  sources?: Adapter["sources"];
  projectFiles?: (
    projectPath: string,
    cfg?: TargetConfig,
  ) => { path: string; role: Role; maxChars: number; scopes?: string[] }[];
  /** Content a new (missing or empty) file starts with, before the block (e.g. Cursor's rule frontmatter). */
  newFile?: string;
  diagnose?: Adapter["diagnose"];
}): Adapter {
  return {
    name: opts.name,
    detect: opts.detect,
    files: (home, cfg) =>
      opts.files(home, cfg).map((f) => ({ path: f.path, role: f.role, budget: blockBudget(cfg, f.maxChars) })),
    read: (f: TargetFile) => {
      if (!existsSync(f.path)) return { entries: [], mtimeMs: null };
      const { inside } = splitBlock(readFileSync(f.path, "utf8"));
      return { entries: inside ?? [], mtimeMs: statSync(f.path).mtimeMs };
    },
    render: (f, theirs, ours) => {
      const existing = existsSync(f.path) ? readFileSync(f.path, "utf8") : "";
      const current = existing === "" && opts.newFile ? opts.newFile : existing;
      return spliceBlock(current, [...theirs, ...ours]);
    },
    format: (text) => text.replace(/\s*\n\s*/g, " ").trim(),
    sources: opts.sources,
    projectFiles: opts.projectFiles
      ? (p, cfg) =>
          (opts.projectFiles?.(p, cfg) ?? []).map((f) => ({
            path: f.path,
            role: f.role,
            budget: blockBudget(cfg, f.maxChars),
            scopes: f.scopes,
          }))
      : undefined,
    diagnose: opts.diagnose,
  };
}
