import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Adapter, TargetConfig, TargetFile } from "./types.js";

/**
 * Hermes Agent (Nous Research).
 * Loads ~/.hermes/memories/USER.md and MEMORY.md as a frozen snapshot at session start.
 * Default limits: USER.md 1,375 chars, MEMORY.md 2,200 chars (configurable in ~/.hermes/config.yaml as
 * memory.user_char_limit / memory.memory_char_limit).
 *
 * On-disk format, verified against tools/memory_tool_store.py in NousResearch/hermes-agent @ 4fd509e
 * (2026-11-06): the file is ENTRY_DELIMITER.join(entries) with ENTRY_DELIMITER = "\n§\n", no header and
 * no trailing newline. It is read as utf-8-sig and split on the FULL delimiter, so a bare "§" inside an
 * entry survives. Entries may span several lines. The fixture in test/fixtures/hermes is SYNTHETIC
 * (TODO(verify) against a real install; see BLOCKED.md). CRLF delimiters are also accepted for files edited
 * on Windows (TODO(verify) whether Hermes itself ever writes CRLF).
 */
export const SEP = "\n§\n";

export function parseHermes(raw: string): string[] {
  return raw
    .replace(/^﻿/, "")
    .split(/\r?\n§\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export const hermesHome = (home: string, cfg?: TargetConfig) =>
  cfg?.path ?? process.env.HERMES_HOME ?? join(home, ".hermes");

export const hermes: Adapter = {
  name: "hermes",
  detect: (home, cfg) => existsSync(join(hermesHome(home, cfg), "memories")),
  files: (home, cfg) => {
    const dir = join(hermesHome(home, cfg), "memories");
    return [
      {
        path: join(dir, "USER.md"),
        role: "profile",
        budget: { unit: "chars", max: cfg?.max_chars ?? 1375, separator: SEP.length },
      },
      {
        path: join(dir, "MEMORY.md"),
        role: "memory",
        budget: { unit: "chars", max: cfg?.max_chars ?? 2200, separator: SEP.length },
      },
    ];
  },
  read: (f: TargetFile) => {
    if (!existsSync(f.path)) return { entries: [], mtimeMs: null };
    return { entries: parseHermes(readFileSync(f.path, "utf8")), mtimeMs: statSync(f.path).mtimeMs };
  },
  render: (_f, theirs, ours) => [...theirs, ...ours].join(SEP),
  format: (text) => text,
};
