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

export function splitBlock(content: string): Split {
  const b = content.indexOf(BEGIN);
  const e = b === -1 ? -1 : content.indexOf(END, b);
  if (b === -1 || e === -1) return { before: content, inside: null, after: "" };
  const body = content.slice(b + BEGIN.length, e);
  const inside = body
    .split(/\r?\n/)
    .map((l) => /^\s*[-*]\s+(.*\S)\s*$/.exec(l)?.[1])
    .filter((x): x is string => Boolean(x));
  return { before: content.slice(0, b), inside, after: content.slice(e + END.length) };
}

export function renderBlock(entries: string[]): string {
  return [BEGIN, HEADING, ...entries.map((e) => `- ${e}`), END].join("\n");
}

export function spliceBlock(content: string, entries: string[]): string {
  const s = splitBlock(content);
  if (s.inside === null) {
    if (entries.length === 0) return content;
    const base = content.trimEnd();
    return `${base}${base ? "\n\n" : ""}${renderBlock(entries)}\n`;
  }
  return `${s.before}${renderBlock(entries)}${s.after}`;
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
  diagnose?: (home: string, cfg?: TargetConfig) => string[];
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
      const current = existsSync(f.path) ? readFileSync(f.path, "utf8") : "";
      return spliceBlock(current, [...theirs, ...ours]);
    },
    format: (text) => text.replace(/\s*\n\s*/g, " ").trim(),
    diagnose: opts.diagnose,
  };
}
