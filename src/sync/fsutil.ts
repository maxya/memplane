import { createHash, randomInt } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";

export const sha = (s: string) => createHash("sha256").update(s.normalize("NFC").trim()).digest("hex").slice(0, 16);

export class ConflictError extends Error {}

/**
 * Write via temp file + rename. Refuse if the file changed since we read it.
 * A symlink (dotfile managers) is written through to its real target, so the link stays a link, and an existing
 * file keeps its permission bits; new files are created 0600.
 */
export function writeAtomic(path: string, content: string, expectedMtimeMs: number | null): void {
  const target = resolveTarget(path);
  mkdirSync(dirname(target), { recursive: true });
  const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o600;
  const tmp = `${target}.memplane-${randomInt(2 ** 46)}.tmp`;
  writeFileSync(tmp, content, { mode, flag: "wx" });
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

/** The file a write should land in: the end of a symlink chain, even a dangling one (its target is created). */
export function resolveTarget(path: string): string {
  let p = path;
  for (let hops = 0; hops < 40; hops++) {
    if (existsSync(p)) return realpathSync(p);
    let st: ReturnType<typeof lstatSync>;
    try {
      st = lstatSync(p);
    } catch {
      return p; // nothing there: a plain new file
    }
    if (!st.isSymbolicLink()) return p;
    p = resolve(dirname(p), readlinkSync(p));
  }
  throw new Error(`${path}: too many levels of symbolic links`);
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
