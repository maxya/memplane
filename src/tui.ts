import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { type Ctx, paths } from "./paths.js";
import { type InboxItem, listInbox, resolveInbox } from "./store.js";
import { withLock } from "./sync/lock.js";

const describe = (i: InboxItem) =>
  i.kind === "fact" ? i.text : i.kind === "update" ? `update ${i.id} -> ${i.text}` : `forget ${i.id}`;

/**
 * `memplane inbox -i`: review the inbox one item at a time. Line-based (type a letter, then Enter), so it works in
 * any terminal and over pipes. Secret items show only their redacted text.
 */
export async function runInboxTui(
  ctx: Ctx,
  input: Readable = process.stdin,
  output: Writable = process.stdout,
): Promise<{ approved: number; rejected: number; skipped: number }> {
  const out = (s: string) => output.write(s);
  const tally = { approved: 0, rejected: 0, skipped: 0 };
  const items = listInbox(ctx);
  if (!items.length) {
    out("Inbox is empty.\n");
    return tally;
  }
  const rl = createInterface({ input, terminal: false });
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (prompt: string): Promise<string | null> => {
    out(prompt);
    const next = await lines.next();
    return next.done ? null : next.value.trim().toLowerCase();
  };
  try {
    for (const [n, item] of items.entries()) {
      out(
        `\n${n + 1}/${items.length}  ${describe(item)}\n      from ${item.by} via ${item.via}; ${item.reasons.join(", ")}\n`,
      );
      const keys = item.secret
        ? "[a]pprove [n]ot a secret, approve [r]eject [s]kip [q]uit"
        : "[a]pprove [r]eject [s]kip [q]uit";
      for (;;) {
        const k = await ask(`${keys} > `);
        if (k === null || k === "q") return tally;
        try {
          if (k === "a" || (k === "n" && item.secret)) {
            if (withLock(paths(ctx).lock, () => resolveInbox(ctx, item.cid, true, { notASecret: k === "n" })))
              tally.approved++;
            else tally.skipped++;
          } else if (k === "r") {
            if (withLock(paths(ctx).lock, () => resolveInbox(ctx, item.cid, false))) tally.rejected++;
            else tally.skipped++;
          } else if (k === "s") tally.skipped++;
          else {
            out(`Unknown choice "${k}".\n`);
            continue;
          }
          break;
        } catch (e) {
          out(`${(e as Error).message}\n`);
        }
      }
    }
    return tally;
  } finally {
    rl.close();
  }
}
