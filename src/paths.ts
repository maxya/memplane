import { homedir } from "node:os";
import { join } from "node:path";

/** Where things live. Pass an explicit Ctx in tests; never touch the real home directory from a test. */
export interface Ctx {
  home: string; // user home, used to locate agent files
  store: string; // the memplane git repo
}

export function defaultCtx(): Ctx {
  const home = homedir();
  return { home, store: process.env.MEMPLANE_HOME ?? join(home, ".memplane") };
}

export function paths(ctx: Ctx) {
  const meta = join(ctx.store, ".memplane");
  return {
    config: join(ctx.store, "memplane.toml"),
    facts: join(ctx.store, "facts"),
    inbox: join(ctx.store, "inbox", "pending.jsonl"),
    meta,
    ledger: join(meta, "ledger.jsonl"),
    tombstones: join(meta, "tombstones.jsonl"),
    state: join(meta, "state"),
    index: join(meta, "index.sqlite"),
    lock: join(meta, "sync.lock"),
  };
}
