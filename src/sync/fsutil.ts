import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const sha = (s: string) => createHash("sha256").update(s.normalize("NFC").trim()).digest("hex").slice(0, 16);

export class ConflictError extends Error {}

/**
 * Write via temp file + rename. Refuse if the file changed since we read it.
 * A symlink (dotfile managers) is written through to its real target, so the link stays a link, and an existing
 * file keeps its permission bits; new files are created 0600.
 */
export function writeAtomic(path: string, content: string, expectedMtimeMs: number | null): void {
  const target = existsSync(path) ? realpathSync(path) : path;
  mkdirSync(dirname(target), { recursive: true });
  const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o600;
  const tmp = `${target}.memplane-${process.pid}.tmp`;
  writeFileSync(tmp, content, { mode });
  chmodSync(tmp, mode); // writeFileSync's mode is filtered by the umask
  const now = existsSync(target) ? statSync(target).mtimeMs : null;
  if (now !== expectedMtimeMs) {
    rmSync(tmp);
    throw new ConflictError(`${path} changed during sync; retrying next cycle`);
  }
  try {
    renameWithRetry(tmp, target);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

const RETRYABLE = new Set(["EPERM", "EBUSY", "EACCES"]);
const sleepSync = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * rename(), retried a few times on EPERM/EBUSY/EACCES: on Windows, replacing a file that another process (an
 * editor, an indexer, the agent) has open fails briefly. Other errors are thrown at once.
 */
export function renameWithRetry(
  src: string,
  dst: string,
  rename: (a: string, b: string) => void = renameSync,
  waitMs = 50,
  attempts = 5,
): void {
  for (let i = 1; ; i++) {
    try {
      rename(src, dst);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? "";
      if (!RETRYABLE.has(code) || i >= attempts) throw e;
      if (waitMs > 0) sleepSync(waitMs * i);
    }
  }
}
