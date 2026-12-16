import { execFileSync } from "node:child_process";
import { realpathSync, statSync } from "node:fs";

export const git = (repo: string, args: string[]) =>
  execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const hasConfig = (repo: string, key: string) => {
  try {
    return git(repo, ["config", key]) !== "";
  } catch {
    return false;
  }
};

export function assertStoreRoot(repo: string) {
  const top = realpathSync.native(git(repo, ["rev-parse", "--show-toplevel"]));
  const root = realpathSync.native(repo);
  if (top === root) return;
  // Git and Node can spell the same Windows path differently. Compare filesystem identity,
  // not lowercased names, so distinct case-sensitive directories still fail closed.
  if (process.platform === "win32") {
    const a = statSync(top, { bigint: true });
    const b = statSync(root, { bigint: true });
    if (a.ino !== 0n && a.ino === b.ino && a.dev === b.dev) return;
  }
  throw new Error("The store must have its own Git repository. Run memplane init.");
}

/** Commit everything with machine-readable trailers (git >= 2.32). No-op when clean. */
export function commit(repo: string, subject: string, trailers: Record<string, string> = {}): string | null {
  assertStoreRoot(repo);
  if (git(repo, ["ls-files", "--cached", "--others", "--exclude-standard", "--", ".memplane/quarantine"]))
    throw new Error("The secret quarantine must be untracked and ignored by Git before committing.");
  git(repo, ["add", "-A"]);
  if (git(repo, ["diff", "--cached", "--name-only"]) === "") return null;
  // Fall back to a local identity so a fresh machine without git config still commits.
  const identity = [
    ...(hasConfig(repo, "user.name") ? [] : ["-c", "user.name=memplane"]),
    ...(hasConfig(repo, "user.email") ? [] : ["-c", "user.email=memplane@localhost"]),
  ];
  const t = Object.entries(trailers).flatMap(([k, v]) => ["--trailer", `${k}: ${v}`]);
  execFileSync("git", ["-C", repo, ...identity, "commit", "-q", "-m", subject, ...t], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  return git(repo, ["rev-parse", "--short", "HEAD"]);
}

/** Returns [major, minor] of the installed git, or null if git is missing. */
export function gitVersion(): [number, number] | null {
  try {
    const out = execFileSync("git", ["--version"], { encoding: "utf8" });
    const m = /(\d+)\.(\d+)/.exec(out);
    return m ? [Number(m[1]), Number(m[2])] : null;
  } catch {
    return null;
  }
}
