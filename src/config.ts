import { existsSync, readFileSync } from "node:fs";
import { parse } from "smol-toml";
import type { TargetConfig } from "./adapters/types.js";
import type { Trust } from "./core/ledger.js";
import type { Policy } from "./core/policy.js";

export interface Config {
  targets: Record<string, TargetConfig>;
  policy: Policy;
  /** Extra scopes active on this machine, e.g. ["project:memplane"]. */
  scopes: string[];
  /** `[projects.<slug>]`: where each project lives and its normalized git remote. */
  projects: Record<string, { path?: string; remote?: string }>;
}

export const DEFAULT_CONFIG_TOML = `# memplane configuration. See spec/SPEC.md.

# Scopes active on this machine besides "global", e.g. ["project:memplane"].
scopes = []

# Projects: facts with scope project:<slug> go to that project's personal files (Claude Code CLAUDE.local.md,
# Cursor .cursor/rules/memplane.mdc), also to user-level files if listed in scopes above. Add with: memplane project add <slug> [path]
# [projects.myapi]
# path = "~/code/myapi"
# remote = "github.com/you/myapi"

[policy]
# Trust levels accepted without review. "external" is always quarantined.
auto_accept = ["user-stated", "user-confirmed", "agent-inferred"]
quarantine = ["external"]

[targets.claude-code]
enabled = true
share_of_budget = 1.0   # the managed block is ours
# max_chars = 4000

[targets.codex]
enabled = true
share_of_budget = 1.0

[targets.hermes]
enabled = true
share_of_budget = 0.5   # leave half of Hermes's memory for its own learning
# path = "~/.hermes"    # defaults to $HERMES_HOME or ~/.hermes
# On Windows use a TOML literal string (single quotes), e.g. path = 'C:\\Users\\you\\.hermes'
# max_chars overrides the limits Hermes sets in ~/.hermes/config.yaml (memory.*_char_limit)

[targets.openclaw]
enabled = true
share_of_budget = 1.0
# path = "~/.openclaw/workspace"

[targets.opencode]
enabled = true
share_of_budget = 1.0
# Without ~/.config/opencode/AGENTS.md, OpenCode reads ~/.claude/CLAUDE.md (and memplane's block there), so
# memplane does not create it. Set create = true to create it anyway (OpenCode then stops reading CLAUDE.md).
# create = false

[targets.cursor]
enabled = true
share_of_budget = 1.0
# Project-level only: writes .cursor/rules/memplane.mdc into each [projects.<slug>].

[targets.gemini-cli]
enabled = true
share_of_budget = 1.0
# path = "~/.gemini"    # GEMINI.md, or the first context.fileName in settings.json
`;

const DEFAULT_TARGET: TargetConfig = { enabled: true, share_of_budget: 1.0 };

export function parseConfig(toml: string, home: string): Config {
  const raw = parse(toml) as Record<string, unknown>;
  const policy = (raw.policy ?? {}) as Record<string, unknown>;
  const targets: Record<string, TargetConfig> = {};
  for (const [name, t] of Object.entries((raw.targets ?? {}) as Record<string, Record<string, unknown>>)) {
    targets[name] = {
      enabled: t.enabled !== false,
      share_of_budget: typeof t.share_of_budget === "number" ? t.share_of_budget : 1.0,
      max_chars: typeof t.max_chars === "number" ? t.max_chars : undefined,
      path: typeof t.path === "string" ? t.path.replace(/^~(?=[/\\]|$)/, home) : undefined,
      create: t.create === true ? true : undefined,
    };
  }
  const quarantine = (policy.quarantine as Trust[] | undefined) ?? ["external"];
  // "external" is never auto-accepted, whatever the config says.
  if (!quarantine.includes("external")) quarantine.push("external");
  return {
    targets,
    policy: {
      autoAccept: (
        (policy.auto_accept as Trust[] | undefined) ?? ["user-stated", "user-confirmed", "agent-inferred"]
      ).filter((t) => t !== "external"),
      quarantine,
    },
    scopes: Array.isArray(raw.scopes) ? (raw.scopes as string[]) : [],
    projects: Object.fromEntries(
      Object.entries((raw.projects ?? {}) as Record<string, Record<string, unknown>>)
        .filter(([slug, p]) => /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(slug) && p && typeof p === "object")
        .map(([slug, p]) => [
          slug,
          {
            path: typeof p.path === "string" ? p.path.replace(/^~(?=[/\\]|$)/, home) : undefined,
            remote: typeof p.remote === "string" ? p.remote : undefined,
          },
        ]),
    ),
  };
}

export function loadConfig(path: string, home: string): Config {
  return parseConfig(existsSync(path) ? readFileSync(path, "utf8") : DEFAULT_CONFIG_TOML, home);
}

export const targetConfig = (cfg: Config, name: string): TargetConfig => cfg.targets[name] ?? DEFAULT_TARGET;
