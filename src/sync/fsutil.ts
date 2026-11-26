import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const sha = (s: string) => createHash("sha256").update(s.normalize("NFC").trim()).digest("hex").slice(0, 16);

export class ConflictError extends Error {}

/** Write via temp file + rename. Refuse if the file changed since we read it. */
export function writeAtomic(path: string, content: string, expectedMtimeMs: number | null): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.memplane-${process.pid}.tmp`;
  writeFileSync(tmp, content, { mode: 0o600 });
  const now = existsSync(path) ? statSync(path).mtimeMs : null;
  if (now !== expectedMtimeMs) {
    rmSync(tmp);
    throw new ConflictError(`${path} changed during sync; retrying next cycle`);
  }
  renameSync(tmp, path);
}
