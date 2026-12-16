import { readFileSync } from "node:fs";
import type { Adapter, TargetFile } from "../adapters/types.js";
import { type Candidate, compile, cost } from "../core/compile.js";
import { factBody } from "../core/fact.js";
import { pairEdits } from "../core/pair.js";
import { sha, writeAtomic } from "./fsutil.js";

/** Persisted per target file in .memplane/state/<target>.json */
export interface FileState {
  projected: Record<string, string>; // entry hash -> fact id (what we wrote last time)
  seen: string[]; // hashes of agent entries already harvested (never re-harvest)
}

const flat = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();

export const emptyFileState = (): FileState => ({ projected: {}, seen: [] });

export interface SyncResult {
  harvested: string[]; // new agent-authored entries -> candidate facts
  demoted: string[]; // fact ids the agent removed -> demote for this target only
  updated: { id: string; text: string }[]; // our entries the agent edited in place -> propose an update
  forgotten: string[]; // agent entries removed because the user forgot them
  written: string[]; // fact ids now projected
  dropped: string[]; // eligible but over budget
  changed: boolean; // file content changed
}

export interface SyncOptions {
  shareOfBudget: number;
  dryRun?: boolean;
  /** Content hashes of forgotten facts. Matching agent entries are removed and never harvested. */
  forgetHashes?: Set<string>;
}

/**
 * Sync one target file. Pure except for the final atomic write.
 *
 * Invariants (covered by tests):
 *  - an agent removing one of our entries DEMOTES the fact for that agent; it never forgets it globally
 *  - the agent's own entries keep their order and are never edited, except entries the user forgot
 *  - output never exceeds the file's budget
 */
export function syncFile(
  adapter: Adapter,
  file: TargetFile,
  candidates: Candidate[],
  scopes: string[],
  state: FileState,
  opts: SyncOptions,
): { result: SyncResult; next: FileState } {
  const { entries, mtimeMs } = adapter.read(file);
  const projected = new Map(Object.entries(state.projected));
  const seen = new Set(state.seen);
  const forgetHashes = opts.forgetHashes ?? new Set<string>();

  // 1. Split entries into ours (unchanged projections) and theirs.
  const stillOurs = new Set<string>();
  const theirs: string[] = [];
  const harvested: string[] = [];
  const forgotten: string[] = [];
  for (const e of entries) {
    const h = sha(e);
    const id = projected.get(h);
    if (id) {
      stillOurs.add(id);
      continue;
    }
    if (forgetHashes.has(sha(factBody(e).text))) {
      forgotten.push(e);
      continue;
    }
    theirs.push(e);
    if (!seen.has(h)) harvested.push(e);
    seen.add(h);
  }

  // 2. Ours that disappeared: the agent compacted or deleted them. Demote, don't forget.
  //    Unless the agent edited one in place: then pair the new text with the fact (an update, not a demote).
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const gone = [...projected.values()].filter((id) => !stillOurs.has(id));
  const updated = pairEdits(
    gone.flatMap((id) => {
      const c = byId.get(id);
      return c ? [{ id, text: adapter.format(c.text) }] : [];
    }),
    harvested,
  );
  const editedIds = new Map(updated.map((u) => [u.id, u.text]));
  const editedTexts = new Set(updated.map((u) => u.text));
  const demoted = gone.filter((id) => !editedIds.has(id));
  for (const t of editedTexts) {
    harvested.splice(harvested.indexOf(t), 1);
    theirs.splice(theirs.indexOf(t), 1);
  }

  // 3. Compile into the space the agent's own entries leave, capped at our share. An edited entry is projected
  //    as the agent wrote it; if it no longer fits our share it stays in the file as theirs (never deleted).
  const sep = file.budget.separator;
  const compileFor = (theirsNow: string[]) => {
    const theirsCost = theirsNow.reduce((n, e, i) => n + cost(e, file.budget.unit) + (i ? sep : 0), 0);
    const ourMax = Math.min(file.budget.max, Math.floor(file.budget.max * opts.shareOfBudget) + theirsCost);
    // Compare whitespace-normalized text: a multi-line agent entry is stored as one line in the store.
    const theirsText = new Set(theirsNow.map(flat));
    const pool = candidates
      .filter((c) => !demoted.includes(c.id))
      .map((c) => (editedIds.has(c.id) ? { ...c, text: editedIds.get(c.id) ?? c.text } : c))
      .filter((c) => !theirsText.has(flat(adapter.format(c.text))));
    return compile(
      pool,
      adapter.name,
      scopes,
      { ...file.budget, max: ourMax },
      (c) => adapter.format(c.text),
      theirsCost,
    );
  };
  let { included, dropped } = compileFor(theirs);
  const droppedEdits = dropped.filter((c) => editedIds.has(c.id));
  if (droppedEdits.length) {
    theirs.push(...droppedEdits.map((c) => adapter.format(c.text)));
    ({ included, dropped } = compileFor(theirs));
  }

  // 4. Write atomically (only if something changed), then record what we projected.
  const ours = included.map((c) => adapter.format(c.text));
  const nothingToWrite = mtimeMs === null && theirs.length === 0 && ours.length === 0;
  const before = mtimeMs === null ? "" : readFileSync(file.path, "utf8");
  const after = nothingToWrite ? before : adapter.render(file, theirs, ours);
  const changed = after !== before;
  if (changed && !opts.dryRun) writeAtomic(file.path, after, mtimeMs);

  const next: FileState = {
    projected: Object.fromEntries(included.map((c) => [sha(adapter.format(c.text)), c.id])),
    seen: [...seen],
  };
  return {
    result: {
      harvested,
      demoted,
      updated,
      forgotten,
      written: included.map((c) => c.id),
      dropped: dropped.map((c) => c.id),
      changed,
    },
    next,
  };
}
