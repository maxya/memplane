import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";

/** The store's single writer lock, shared by sync, watch and purge. */
const STALE_LOCK_MS = 10 * 60 * 1000;

export function withLock<T>(lock: string, fn: () => T): T {
  const st = statSync(lock, { throwIfNoEntry: false });
  if (st && Date.now() - st.mtimeMs > STALE_LOCK_MS) {
    const pid = Number(readFileSync(lock, "utf8"));
    if (Number.isSafeInteger(pid) && pid > 0) {
      try {
        process.kill(pid, 0);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ESRCH") rmSync(lock, { force: true });
      }
    } else rmSync(lock, { force: true });
  }
  try {
    writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    throw new Error(`Another memplane sync is running (lock: ${lock}).`);
  }
  try {
    return fn();
  } finally {
    rmSync(lock, { force: true });
  }
}
