import { existsSync, type FSWatcher, readdirSync, statSync, watch } from "node:fs";
import { dirname, join } from "node:path";
import { ADAPTERS } from "../adapters/agents.js";
import { loadConfig, targetConfig } from "../config.js";
import { type Ctx, paths } from "../paths.js";
import { runSync, type SyncReport } from "./run.js";

export interface WatchOptions {
  /** Wait this long after the last change before syncing. Default 2 s. */
  debounceMs?: number;
  /** Also sync on this interval, changes or not. Default 10 minutes. */
  intervalMs?: number;
  log?: (line: string) => void;
}

export interface Watcher {
  stop(): void;
}

function summary(r: SyncReport): string {
  const n = (k: "harvested" | "quarantined" | "demoted" | "forgotten") => r.reports.reduce((s, x) => s + x[k], 0);
  const changed = [...new Set(r.reports.filter((x) => x.changed).map((x) => x.target))];
  const skipped = r.reports.filter((x) => x.skipped).length;
  return [
    `updated ${changed.length ? changed.join(",") : "nothing"}`,
    `+${n("harvested")} harvested`,
    `${n("quarantined")} quarantined`,
    `${n("demoted")} demoted`,
    `${n("forgotten")} forgotten`,
    ...(skipped ? [`${skipped} file(s) busy, retry next cycle`] : []),
    ...(r.commit ? [`commit ${r.commit}`] : []),
  ].join(", ");
}

/**
 * `memplane watch`: sync on file changes (debounced) and on an interval. Watches directories, not files, because
 * agents and memplane replace files atomically (a new inode). Reuses the sync lock: if another sync holds it, the
 * tick is skipped and logged. Changes made by our own sync are ignored by comparing mtimes afterwards.
 */
export function startWatch(ctx: Ctx, opts: WatchOptions = {}): Watcher {
  const debounceMs = opts.debounceMs ?? 2000;
  const intervalMs = opts.intervalMs ?? 10 * 60 * 1000;
  const log = opts.log ?? ((l: string) => console.log(l));
  const p = paths(ctx);

  // What to watch: the directories of every target and source file, plus facts/.
  const watchedFiles = (): string[] => {
    const cfg = loadConfig(p.config, ctx.home);
    const out: string[] = [];
    for (const a of ADAPTERS) {
      const t = targetConfig(cfg, a.name);
      if (!t.enabled || !a.detect(ctx.home, t)) continue;
      out.push(...a.files(ctx.home, t).map((f) => f.path), ...(a.sources?.(ctx.home, t) ?? []).map((s) => s.path));
    }
    return out;
  };
  const factFiles = (dir: string): string[] =>
    existsSync(dir)
      ? readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
          d.isDirectory() ? factFiles(join(dir, d.name)) : [join(dir, d.name)],
        )
      : [];

  const mtimes = new Map<string, number>();
  const snapshot = () => {
    mtimes.clear();
    for (const f of [...watchedFiles(), ...factFiles(p.facts)]) if (existsSync(f)) mtimes.set(f, statSync(f).mtimeMs);
  };
  const isOurs = (file: string) => existsSync(file) && mtimes.get(file) === statSync(file).mtimeMs;

  let timer: NodeJS.Timeout | null = null;
  let running = false;
  let stopped = false;
  const tick = () => {
    if (stopped) return;
    if (running) return schedule();
    running = true;
    const at = new Date().toISOString();
    try {
      log(`${at} sync: ${summary(runSync(ctx))}`);
    } catch (e) {
      const msg = (e as Error).message;
      log(
        `${at} sync: ${/Another memplane sync is running/.test(msg) ? "skipped: another memplane sync is running" : `error: ${msg}`}`,
      );
    } finally {
      snapshot();
      running = false;
    }
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(tick, debounceMs);
  };

  const watchers: FSWatcher[] = [];
  const watchDir = (dir: string, recursive: boolean, filter: (file: string) => boolean) => {
    if (!existsSync(dir)) return;
    try {
      const w = watch(dir, { recursive, persistent: true }, (_event, name) => {
        if (!name) return schedule();
        const file = join(dir, name.toString());
        if (/\.memplane-\d+\.tmp$/.test(file) || !filter(file) || isOurs(file)) return;
        schedule();
      });
      w.on("error", () => {}); // a removed directory ends its watcher; the interval keeps syncing
      watchers.push(w);
    } catch {
      // unwatchable (permissions, exotic FS): the interval still covers it
    }
  };

  const files = new Set(watchedFiles());
  for (const dir of new Set([...files].map(dirname))) watchDir(dir, false, (f) => files.has(f));
  watchDir(p.facts, true, (f) => f.endsWith(".md"));

  const interval = setInterval(tick, intervalMs);
  timer = setTimeout(tick, 0); // sync once on start
  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      clearInterval(interval);
      for (const w of watchers) w.close();
    },
  };
}
