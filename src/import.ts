import type { Config } from "./config.js";
import { parseTransferText } from "./core/transfer.js";
import type { Ctx } from "./paths.js";
import { propose } from "./store.js";

export interface ImportReport {
  found: number;
  accepted: number;
  quarantined: number;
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
  const r: ImportReport = { found: entries.length, accepted: 0, quarantined: 0 };
  if (o.dryRun) return r;
  for (const e of entries) {
    const tag = e.section ? tagOf(e.section) : "";
    const res = propose(ctx, cfg, e.text, {
      by: "agent:chatgpt",
      via: "import",
      tags: tag ? [tag] : [],
      source: { kind: "import", path: o.source ?? "stdin" },
    });
    if (res.status === "accepted") r.accepted++;
    else r.quarantined++;
  }
  return r;
}
