import { existsSync, rmSync, statSync, writeFileSync } from "node:fs";

/** The store's single writer lock, shared by sync, watch and purge. */
const STALE_LOCK_MS = 10 * 60 * 1000;

export function withLock<T>(lock: string, fn: () => T): T {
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
