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
    .replace(/^\uFEFF/, "")
    .split(/\r?\n§\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * The `memory:` section of ~/.hermes/config.yaml (docs: "Configuration" on the memory page). A tiny reader for
 * flat `key: value` lines directly under a top-level `memory:` key, so memplane needs no YAML dependency.
 * Flow style (`memory: {…}`) and anchors are not supported; unknown shapes fall back to the defaults.
 */
export interface HermesMemoryConfig {
  memoryCharLimit?: number;
  userCharLimit?: number;
  memoryEnabled?: boolean;
  userProfileEnabled?: boolean;
}

const scalar = (v: string) =>
  v
    .replace(/\s+#.*$/, "")
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2");

export function parseHermesConfig(yaml: string): HermesMemoryConfig {
  const out: Record<string, string> = {};
  let inMemory = false;
  let childIndent = -1;
  for (const line of yaml.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (/^\s*(#.*)?$/.test(line)) continue;
    const indent = line.length - line.trimStart().length;
    if (indent === 0) {
      inMemory = /^memory:\s*(#.*)?$/.test(line);
      childIndent = -1;
      continue;
    }
    if (!inMemory) continue;
    if (childIndent === -1) childIndent = indent;
    if (indent !== childIndent) continue; // deeper nesting is not ours
    const m = /^\s+([\w-]+):\s*(.*)$/.exec(line);
    if (m) out[m[1]] = scalar(m[2]);
  }
  const int = (k: string) => (/^\d+$/.test(out[k] ?? "") ? Number(out[k]) : undefined);
  const bool = (k: string) => {
    const v = out[k]?.toLowerCase();
    return v === undefined ? undefined : !["false", "no", "off", "0"].includes(v);
  };
  return {
    memoryCharLimit: int("memory_char_limit"),
    userCharLimit: int("user_char_limit"),
    memoryEnabled: bool("memory_enabled"),
    userProfileEnabled: bool("user_profile_enabled"),
  };
}

export function readHermesConfig(dir: string): HermesMemoryConfig {
  const p = join(dir, "config.yaml");
  if (!existsSync(p)) return {};
  try {
    return parseHermesConfig(readFileSync(p, "utf8"));
  } catch {
    return {};
  }
}

export const hermesHome = (home: string, cfg?: TargetConfig) =>
  cfg?.path ?? process.env.HERMES_HOME ?? join(home, ".hermes");

export const hermes: Adapter = {
  name: "hermes",
  detect: (home, cfg) => existsSync(join(hermesHome(home, cfg), "memories")),
  files: (home, cfg) => {
    const root = hermesHome(home, cfg);
    const dir = join(root, "memories");
    const hc = readHermesConfig(root);
    const out: TargetFile[] = [];
    // A store Hermes has disabled is neither loaded nor writable by Hermes, so memplane skips it.
    if (hc.userProfileEnabled !== false)
      out.push({
        path: join(dir, "USER.md"),
        role: "profile",
        budget: { unit: "chars", max: cfg?.max_chars ?? hc.userCharLimit ?? 1375, separator: SEP.length },
      });
    if (hc.memoryEnabled !== false)
      out.push({
        path: join(dir, "MEMORY.md"),
        role: "memory",
        budget: { unit: "chars", max: cfg?.max_chars ?? hc.memoryCharLimit ?? 2200, separator: SEP.length },
      });
    return out;
  },
  read: (f: TargetFile) => {
    if (!existsSync(f.path)) return { entries: [], mtimeMs: null };
    return { entries: parseHermes(readFileSync(f.path, "utf8")), mtimeMs: statSync(f.path).mtimeMs };
  },
  render: (_f, theirs, ours) => [...theirs, ...ours].join(SEP),
  format: (text) => text,
};
