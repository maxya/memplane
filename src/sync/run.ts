import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ADAPTERS } from "../adapters/agents.js";
import type { SourceFile } from "../adapters/sources.js";
import type { Role } from "../adapters/types.js";
import { type Config, loadConfig, targetConfig } from "../config.js";
import type { Candidate } from "../core/compile.js";
import { appendEvent } from "../core/ledger.js";
import { isProfileFile } from "../core/roles.js";
import { findSecrets } from "../core/secrets.js";
import { type Ctx, paths } from "../paths.js";
import {
  commitStore,
  isInitialized,
  loadCandidates,
  propose,
  proposeUpdate,
  quarantineSecrets,
  registerEdits,
  tombstoneHashes,
} from "../store.js";
import { emptyFileState, type FileState, syncFile } from "./engine.js";
import { ConflictError, sha } from "./fsutil.js";

export interface TargetReport {
  target: string;
  file: string;
  written: number;
  harvested: number;
  quarantined: number;
  demoted: number;
  forgotten: number;
  dropped: number;
  changed: boolean;
  skipped?: string;
  /** A read-only harvest source, not a projection target. */
  source?: boolean;
}

export interface SyncReport {
  reports: TargetReport[];
  skippedTargets: { target: string; reason: string }[];
  commit: string | null;
}

const forRole = (role: Role) => (c: Candidate) =>
  role === "all" || (role === "profile") === isProfileFile(c.file ?? "");

const STALE_LOCK_MS = 10 * 60 * 1000;

function withLock<T>(lock: string, fn: () => T): T {
  if (existsSync(lock) && Date.now() - statSync(lock).mtimeMs > STALE_LOCK_MS) rmSync(lock);
  try {
    writeFileSync(lock, String(process.pid), { flag: "wx" });
  } catch {
    throw new Error(`Another memplane sync is running (lock: ${lock}).`);
  }
  try {
    return fn();
  } finally {
    rmSync(lock, { force: true });
  }
}

const readState = (path: string): Record<string, FileState> =>
  existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Record<string, FileState>) : {};

/**
 * One full sync: register hand edits, then for each enabled + detected agent, harvest and project.
 * Runs a second pass when the first harvested something, so a fact learned by one agent reaches
 * every other agent in the same `memplane sync`.
 */
export function runSync(ctx: Ctx, opts: { dryRun?: boolean; only?: string[] } = {}): SyncReport {
  if (!isInitialized(ctx)) throw new Error("No memplane store found. Run `memplane init` first.");
  const p = paths(ctx);
  return withLock(p.lock, () => {
    if (!opts.dryRun) {
      registerEdits(ctx);
      quarantineSecrets(ctx); // before projection: a secret never reaches an agent's file
    }
    const cfg = loadConfig(p.config, ctx.home);
    const scopes = ["global", ...cfg.scopes];
    const reports = new Map<string, TargetReport>();
    const skippedTargets: SyncReport["skippedTargets"] = [];
    let harvestedTotal = 0;

    for (let pass = 1; pass <= 2; pass++) {
      const tomb = tombstoneHashes(ctx);
      // Also filter here, so a dry run never shows a secret as projectable.
      const candidates = loadCandidates(ctx).candidates.filter((c) => findSecrets(c.text).length === 0);
      let acceptedThisPass = 0;

      for (const adapter of ADAPTERS) {
        if (opts.only?.length && !opts.only.includes(adapter.name)) continue;
        const tcfg = targetConfig(cfg, adapter.name);
        if (!tcfg.enabled) {
          if (pass === 1) skippedTargets.push({ target: adapter.name, reason: "disabled in memplane.toml" });
          continue;
        }
        if (!adapter.detect(ctx.home, tcfg)) {
          if (pass === 1) skippedTargets.push({ target: adapter.name, reason: "not installed" });
          continue;
        }
        const statePath = join(p.state, `${adapter.name}.json`);
        const state = readState(statePath);

        // Read-only sources: harvest new entries once (pass 1), never write to the files.
        if (pass === 1)
          for (const src of adapter.sources?.(ctx.home, tcfg) ?? []) {
            const r = harvestSource(ctx, cfg, adapter.name, src, state, tomb, opts.dryRun ?? false);
            acceptedThisPass += r.accepted;
            reports.set(`${adapter.name}:source:${src.path}`, {
              ...blank(adapter.name, src.path),
              harvested: r.harvested,
              quarantined: r.quarantined,
              source: true,
            });
          }

        for (const file of adapter.files(ctx.home, tcfg)) {
          const key = `${adapter.name}:${file.path}`;
          const prev = reports.get(key);
          let out: ReturnType<typeof syncFile>;
          try {
            out = syncFile(
              adapter,
              file,
              candidates.filter(forRole(file.role)),
              scopes,
              state[file.path] ?? emptyFileState(),
              {
                shareOfBudget: tcfg.share_of_budget,
                dryRun: opts.dryRun,
                forgetHashes: tomb,
              },
            );
          } catch (e) {
            if (!(e instanceof ConflictError)) throw e;
            reports.set(key, { ...(prev ?? blank(adapter.name, file.path)), skipped: e.message });
            continue;
          }
          const r = out.result;
          let quarantined = 0;
          if (!opts.dryRun) {
            for (const entry of r.harvested) {
              const res = propose(ctx, cfg, entry, {
                by: `agent:${adapter.name}`,
                via: "harvest",
                role: file.role,
                source: { kind: "native-file", path: file.path },
              });
              if (res.status === "accepted") acceptedThisPass++;
              else quarantined++;
            }
            for (const u of r.updated) {
              const res = proposeUpdate(ctx, cfg, u.id, u.text, {
                by: `agent:${adapter.name}`,
                via: "harvest",
                source: { kind: "native-file", path: file.path },
              });
              if (res.status === "accepted") acceptedThisPass++;
              else if (res.status === "quarantined") {
                quarantined++;
                // Until approved, the edited entry is the agent's own (never removed: invariant 1), and the
                // fact is demoted for this agent so its old text does not come back next to it.
                const h = sha(u.text);
                delete out.next.projected[h];
                if (!out.next.seen.includes(h)) out.next.seen.push(h);
                r.demoted.push(u.id);
              }
            }
            for (const id of r.demoted)
              appendEvent(p.ledger, {
                v: 0,
                id,
                op: "demote",
                at: new Date().toISOString(),
                by: `agent:${adapter.name}`,
                via: "harvest",
                target: adapter.name,
              });
            state[file.path] = out.next;
          }
          reports.set(key, {
            target: adapter.name,
            file: file.path,
            written: r.written.length,
            harvested: (prev?.harvested ?? 0) + r.harvested.length,
            quarantined: (prev?.quarantined ?? 0) + quarantined,
            demoted: (prev?.demoted ?? 0) + r.demoted.length,
            forgotten: (prev?.forgotten ?? 0) + r.forgotten.length,
            dropped: r.dropped.length,
            changed: (prev?.changed ?? false) || r.changed,
          });
        }
        if (!opts.dryRun) {
          mkdirSync(p.state, { recursive: true });
          writeFileSync(statePath, JSON.stringify(state, null, 2), { mode: 0o600 });
        }
      }
      harvestedTotal += acceptedThisPass;
      if (opts.dryRun || acceptedThisPass === 0) break;
    }

    let commitSha: string | null = null;
    if (!opts.dryRun) {
      const list = [...reports.values()];
      const sum = (k: keyof TargetReport) => list.reduce((n, r) => n + (Number(r[k]) || 0), 0);
      const targets = [...new Set(list.filter((r) => r.changed).map((r) => r.target))];
      commitSha = commitStore(
        ctx,
        `sync: +${harvestedTotal} harvested, ${sum("quarantined")} quarantined, ${sum("demoted")} demoted`,
        {
          "Memplane-Targets": targets.join(",") || "none",
          "Memplane-Harvested": String(harvestedTotal),
        },
      );
    }
    return { reports: [...reports.values()], skippedTargets, commit: commitSha };
  });
}

/** Harvest one read-only source file. State key `source:<path>` keeps the hashes already seen. */
function harvestSource(
  ctx: Ctx,
  cfg: Config,
  agent: string,
  src: SourceFile,
  state: Record<string, FileState>,
  tomb: Set<string>,
  dryRun: boolean,
): { harvested: number; accepted: number; quarantined: number } {
  const out = { harvested: 0, accepted: 0, quarantined: 0 };
  if (!existsSync(src.path)) return out;
  let content: string;
  try {
    content = readFileSync(src.path, "utf8");
  } catch {
    return out; // unreadable: skip quietly, it is not ours
  }
  const parsed = src.parse(content);
  if (!parsed) return out;
  const key = `source:${src.path}`;
  const fs = state[key] ?? emptyFileState();
  const seen = new Set(fs.seen);
  for (const entry of parsed.entries) {
    const h = sha(entry);
    if (seen.has(h) || tomb.has(h)) continue;
    seen.add(h);
    out.harvested++;
    if (dryRun) continue;
    const res = propose(ctx, cfg, entry, {
      by: `agent:${agent}`,
      via: "harvest",
      role: parsed.role,
      source: { kind: "native-file", path: src.path },
    });
    if (res.status === "quarantined") {
      out.quarantined++;
      continue;
    }
    out.accepted++;
    // The agent already has this fact natively: don't project a second copy into its own files.
    if (res.created && res.id)
      appendEvent(paths(ctx).ledger, {
        v: 0,
        id: res.id,
        op: "demote",
        at: new Date().toISOString(),
        by: `agent:${agent}`,
        via: "harvest",
        target: agent,
      });
  }
  if (!dryRun) state[key] = { projected: {}, seen: [...seen] };
  return out;
}

const blank = (target: string, file: string): TargetReport => ({
  target,
  file,
  written: 0,
  harvested: 0,
  quarantined: 0,
  demoted: 0,
  forgotten: 0,
  dropped: 0,
  changed: false,
});
