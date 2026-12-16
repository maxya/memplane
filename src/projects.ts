import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { loadConfig } from "./config.js";
import { type Ctx, paths } from "./paths.js";
import { commitStore } from "./store.js";
import { withLock } from "./sync/lock.js";

/**
 * Project scopes: `project:<slug>` facts live in project-level agent files (e.g. `<repo>/CLAUDE.local.md`) instead of
 * the user-level ones. A project is `[projects.<slug>]` in memplane.toml with a `path` and the normalized git
 * `remote`, so another clone of the same repository is recognized too.
 */

export const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

// Resolve aliases (including Windows 8.3 paths) before comparing Git and Node paths.
const canonical = realpathSync.native;

const run = (dir: string, args: string[]): string | null => {
  try {
    return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
};

/** `git@github.com:o/r.git`, `https://u:t@github.com/o/r`, `ssh://git@github.com/o/r.git` -> `github.com/o/r`. */
export function normalizeRemote(url: string): string {
  let u = url.trim().split(/[?#]/, 1)[0];
  u = u.replace(/^[a-z][a-z0-9+.-]*:\/\//i, ""); // scheme
  u = u.replace(/^[^/]*@/, ""); // user[:token]@
  u = u.replace(/^([^/:]+):(?!\d+\/)/, "$1/"); // scp-like host:path
  u = u.replace(/^([^/:]+):\d+\//, "$1/"); // explicit port
  u = u.replace(/\/+$/, "").replace(/\.git$/, "");
  const [host, ...rest] = u.split("/");
  return [host.toLowerCase(), ...rest].join("/");
}

export function gitRemote(dir: string): string | null {
  const url = run(dir, ["remote", "get-url", "origin"]);
  return url ? normalizeRemote(url) : null;
}

/** Add `[projects.<slug>]` to memplane.toml (appended; the rest of the file is left as the user wrote it). */
export function projectAdd(ctx: Ctx, slug: string, dir: string): { slug: string; path: string; remote: string | null } {
  if (!SLUG_RE.test(slug)) throw new Error(`Invalid project slug "${slug}": use letters, digits, ".", "_" or "-".`);

  if (!existsSync(dir)) throw new Error(`${dir} does not exist.`);
  if (!statSync(dir).isDirectory()) throw new Error(`${dir} is not a directory.`);
  const path = canonical(dir);
  const gitRoot = run(path, ["rev-parse", "--show-toplevel"]);
  const root = gitRoot ? canonical(gitRoot) : path;
  const remote = gitRemote(root);
  const key = slug.includes(".") ? JSON.stringify(slug) : slug;
  const lines = [`\n[projects.${key}]`, `path = ${JSON.stringify(root)}`]; // a JSON string is a valid TOML basic string
  if (remote) lines.push(`remote = ${JSON.stringify(remote)}`);
  withLock(paths(ctx).lock, () => {
    const cfg = loadConfig(paths(ctx).config, ctx.home);
    if (Object.hasOwn(cfg.projects, slug)) throw new Error(`Project ${slug} already exists in memplane.toml.`);
    if (
      Object.values(cfg.projects).some(
        (p) => p.path && existsSync(p.path) && canonical(p.path) === root,
      )
    )
      throw new Error(`Project path ${root} is already registered.`);
    appendFileSync(paths(ctx).config, `${lines.join("\n")}\n`, { mode: 0o600 });
    commitStore(ctx, `project: add ${slug}`);
  });
  return { slug, path: root, remote };
}

const inside = (child: string, parent: string) => child === parent || child.startsWith(parent + sep);

/** The `project:<slug>` scope for a directory: by path first, then by the git remote of its repository. */
export function scopeForDir(ctx: Ctx, dir: string): string | null {
  const cfg = loadConfig(paths(ctx).config, ctx.home);
  const real = existsSync(dir) ? canonical(dir) : resolve(dir);
  let best: { slug: string; path: string } | undefined;
  for (const [slug, p] of Object.entries(cfg.projects)) {
    if (!p.path || !existsSync(p.path)) continue;
    const path = canonical(p.path);
    if (inside(real, path) && (!best || path.length > best.path.length)) best = { slug, path };
  }
  if (best) return `project:${best.slug}`;
  const remote = gitRemote(real);
  if (remote) for (const [slug, p] of Object.entries(cfg.projects)) if (p.remote === remote) return `project:${slug}`;
  return null;
}

export type GuardResult = { ok: true; note?: string } | { ok: false; reason: string };

/**
 * Make sure a personal project file never ends up in the project's git history. A file git already tracks is
 * refused. An untracked file that is not ignored gets a `/<path>` line in the repository's local
 * `.git/info/exclude` (never `.gitignore`, which is shared). With `dryRun`, nothing is written.
 */
export function guardProjectFile(file: string, dryRun = false, projectRoot?: string): GuardResult {
  // The file (and its folders, e.g. .cursor/rules) may not exist yet: start from the nearest existing ancestor.
  let base = dirname(file);
  while (!existsSync(base) && dirname(base) !== base) base = dirname(base);
  // A symlinked folder (e.g. a committed `.cursor -> ../elsewhere`) would send the write outside the project, and
  // past git's own checks. Containment is checked against the project root, with or without git.
  const root = projectRoot && existsSync(projectRoot) ? projectRoot : base;
  const realRoot = canonical(root);
  const realBase = canonical(base);
  if (realBase !== realRoot && !realBase.startsWith(realRoot + sep))
    return { ok: false, reason: `${file} resolves outside its project (symlinked folder); memplane will not write it` };
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink())
    return { ok: false, reason: `${file} is a symlink inside a project; memplane will not write through it` };
  const top = run(root, ["rev-parse", "--show-toplevel"]);
  if (!top) {
    for (let dir = realRoot; ; dir = dirname(dir)) {
      if (existsSync(join(dir, ".git")))
        return { ok: false, reason: `Cannot verify Git tracking for ${file}; not writing it` };
      if (dir === dirname(dir)) break;
    }
    return { ok: true }; // not in a git repository
  }
  const realTop = canonical(top);
  if (realBase !== realTop && !realBase.startsWith(realTop + sep))
    return {
      ok: false,
      reason: `${file} resolves outside its repository (symlinked folder); memplane will not write it`,
    };
  const rel = relative(realTop, join(realBase, relative(base, file)))
    .split(sep)
    .join("/");
  if (run(top, ["ls-files", "--error-unmatch", "--", rel]) !== null)
    return {
      ok: false,
      reason: `${file} is tracked by git; memplane will not write personal memory into a committed file`,
    };
  const checkIgnored = () => spawnSync("git", ["-C", top, "check-ignore", "-q", "--", rel], { stdio: "ignore" }).status;
  const ignored = checkIgnored();
  if (ignored === 0) return { ok: true };
  if (ignored !== 1)
    return { ok: false, reason: `git cannot check ${file} (check-ignore exit ${ignored}); not writing it` };
  if (dryRun) return { ok: true, note: `would add /${rel} to .git/info/exclude` };
  const excl = run(top, ["rev-parse", "--git-path", "info/exclude"]);
  if (!excl) return { ok: false, reason: `cannot find .git/info/exclude for ${top}` };
  const exclude = isAbsolute(excl) ? excl : join(top, excl);
  mkdirSync(dirname(exclude), { recursive: true });
  const cur = existsSync(exclude) ? readFileSync(exclude, "utf8") : "";
  if (!cur.split(/\r?\n/).includes(`/${rel}`))
    appendFileSync(exclude, `${cur === "" || cur.endsWith("\n") ? "" : "\n"}/${rel}\n`);
  if (checkIgnored() !== 0)
    return { ok: false, reason: `Git still exposes ${file} after local exclusion; not writing it` };
  return { ok: true, note: `added /${rel} to .git/info/exclude` };
}
