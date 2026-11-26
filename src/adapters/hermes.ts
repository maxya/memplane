import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Adapter, TargetConfig, TargetFile } from "./types.js";

/**
 * Hermes Agent (Nous Research).
 * Loads ~/.hermes/memories/USER.md and MEMORY.md as a frozen snapshot at session start.
 * Entries are separated by the section sign. Default limits: USER.md 1,375 chars, MEMORY.md 2,200 chars
 * (configurable in ~/.hermes/config.yaml as user_char_limit / memory_char_limit).
 *
 * TODO(verify): confirm the exact on-disk delimiter against a real ~/.hermes/memories file and add it
 * to test/fixtures/hermes as a golden file. See TASKS.md.
 */
const SEP = "\n§\n";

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
    const entries = readFileSync(f.path, "utf8")
      .split("§")
      .map((s) => s.trim())
      .filter(Boolean);
    return { entries, mtimeMs: statSync(f.path).mtimeMs };
  },
  render: (_f, theirs, ours) => `${[...theirs, ...ours].join(SEP)}\n`,
  format: (text) => text,
};
