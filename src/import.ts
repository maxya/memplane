import type { Config } from "./config.js";
import { parseTransferText } from "./core/transfer.js";
import { type Ctx, paths } from "./paths.js";
import { commitStore, propose } from "./store.js";
import { withLock } from "./sync/lock.js";

export interface ImportReport {
  found: number;
  accepted: number;
  quarantined: number;
  /** Already forgotten here: never imported again (invariant 6). */
  tombstoned: number;
}

const tagOf = (section: string) =>
  section
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w-]+/g, "-")
    .replace(/^-+|-+$/g, "");

/**
 * `memplane import chatgpt`: the memory list ChatGPT wrote about the user. It came from another system, so every
 * memory is `agent-inferred` (by `agent:chatgpt`, via `import`) and screened like a harvest: poison goes to the inbox.
 */
export function importChatGPT(
  ctx: Ctx,
  cfg: Config,
  text: string,
  o: { dryRun?: boolean; source?: string },
): ImportReport {
  const entries = parseTransferText(text);
  const r: ImportReport = { found: entries.length, accepted: 0, quarantined: 0, tombstoned: 0 };
  if (o.dryRun) return r;
  return withLock(paths(ctx).lock, () => {
    for (const e of entries) addOne(e);
    commitStore(ctx, `import: chatgpt (+${r.accepted}, ${r.quarantined} quarantined)`);
    return r;
  });
  function addOne(e: (typeof entries)[number]) {
    const tag = e.section ? tagOf(e.section) : "";
    const res = propose(ctx, cfg, e.text, {
      by: "agent:chatgpt",
      via: "import",
      tags: tag ? [tag] : [],
      source: { kind: "import", path: o.source ?? "stdin" },
    });
    if (res.status === "accepted") r.accepted++;
    else if (res.status === "tombstoned") r.tombstoned++;
    else r.quarantined++;
  }
}
