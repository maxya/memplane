import type { Budget } from "../core/compile.js";
import type { SourceFile } from "./sources.js";

/**
 * Which facts a target file receives.
 * - "profile": facts from facts/profile.md and facts/preferences.md
 * - "memory":  every other fact file
 * - "all":     everything (single-file targets like CLAUDE.md, AGENTS.md)
 */
export type Role = "profile" | "memory" | "all";

export interface TargetFile {
  path: string;
  role: Role;
  budget: Budget;
}

/** Per-target settings from memplane.toml ([targets.<name>]). */
export interface TargetConfig {
  enabled: boolean;
  /** Fraction of the file's budget memplane may use. The rest stays free for the agent. */
  share_of_budget: number;
  /** Override the default character budget of each file. */
  max_chars?: number;
  /** Override where the agent keeps its files (e.g. HERMES_HOME, CODEX_HOME, OpenClaw workspace). */
  path?: string;
  /** Create the agent's file if it does not exist (adapters where creating it changes the agent's behavior). */
  create?: boolean;
}

export interface Adapter {
  /** Stable id used in config, ledger events and state files: "hermes", "claude-code", ... */
  name: string;
  /** True when the agent appears to be installed for this user. */
  detect(home: string, cfg?: TargetConfig): boolean;
  /** Files memplane writes into for this agent. */
  files(home: string, cfg?: TargetConfig): TargetFile[];
  /** Every entry memplane may manage in the file: ours and ones the agent added. */
  read(file: TargetFile): { entries: string[]; mtimeMs: number | null };
  /** Full new file content. `theirs` keeps its order; `ours` follows. Content outside managed regions is preserved. */
  render(file: TargetFile, theirs: string[], ours: string[]): string;
  /** One fact as this agent should see it. No IDs, no markup. */
  format(text: string): string;
  /** Files memplane only reads and harvests from, never writes (agent auto memory, user text outside our block). */
  sources?(home: string, cfg?: TargetConfig): SourceFile[];
  /** Optional warnings for `memplane doctor`. */
  /** Lines for `memplane doctor`: warnings, or notes when prefixed with "!" (shown as ok). */
  diagnose?(home: string, cfg?: TargetConfig, targetEnabled?: (name: string) => boolean): string[];
}
