import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseFacts } from "../core/fact.js";
import { type Ctx, paths } from "../paths.js";
import { commitStore, forget, loadFacts } from "../store.js";
import { assertStoreRoot, git } from "./git.js";
import { withLock } from "./lock.js";

/**
 * `memplane forget --purge`: forget a fact, then rewrite the store's git history so its text is gone from every
 * commit. Destructive and irreversible: callers must pass `yes: true`.
 *
 * Default method ("builtin"): git plumbing only (ls-tree, cat-file, hash-object, mktree, commit-tree). It removes
 * exactly the lines that ARE this fact: Markdown fact lines with its id or exact text, and JSONL lines with a text
 * field equal to the text. Author, committer, dates and messages are kept. Signatures on rewritten commits are lost.
 * Optional method ("filter-repo"): `git filter-repo --replace-text`, which replaces the text as a substring anywhere.
 */

export interface PurgeOptions {
  yes: boolean;
  /** Use git filter-repo instead of the built-in rewrite (substring replacement). */
  useFilterRepo?: boolean;
}

export interface PurgeResult {
  id: string;
  text: string;
  method: "builtin" | "filter-repo";
  commitsRewritten: number;
  warnings: string[];
}

export function hasFilterRepo(): boolean {
  try {
    execFileSync("git", ["filter-repo", "--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const run = (repo: string, args: string[], input?: string | Buffer, env?: NodeJS.ProcessEnv): Buffer =>
  execFileSync("git", ["-C", repo, ...args], {
    input,
    env: env ? { ...process.env, ...env } : process.env,
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 256 * 1024 * 1024,
  });

/** The fact's text: from the current files, else from history (found by its `^id` marker). */
function factText(ctx: Ctx, id: string): string | null {
  const live = loadFacts(ctx).find((f) => f.id === id);
  if (live) return live.text;
  let patch: string;
  try {
    patch = git(ctx.store, ["log", "--all", "-p", "--format=", "-G", `\\^${id}`, "--", "facts"]);
  } catch {
    return null;
  }
  for (const line of patch.split("\n")) {
    if (!/^[-+]/.test(line) || /^(---|\+\+\+) /.test(line)) continue;
    const f = parseFacts(line.slice(1), "x").find((x) => x.id === id);
    if (f) return f.text;
  }
  return null;
}

/** Does this line belong to the fact being purged? */
function isFactLine(line: string, id: string, text: string): boolean {
  const f = parseFacts(line, "x")[0];
  if (f && (f.id === id || f.text === text)) return true;
  const t = line.trim();
  if (t.startsWith("{") && t.includes(JSON.stringify(text).slice(1, -1))) {
    try {
      return (JSON.parse(t) as Record<string, unknown>).text === text;
    } catch {
      return false;
    }
  }
  return false;
}

function scrubBlob(content: Buffer, id: string, text: string): Buffer | null {
  if (content.includes(0)) return null; // binary: not ours
  const s = content.toString("utf8");
  if (!s.includes(id) && !s.includes(text) && !s.includes(JSON.stringify(text).slice(1, -1))) return null;
  const lines = s.split("\n");
  const kept = lines.filter((l) => !isFactLine(l.replace(/\r$/, ""), id, text));
  return kept.length === lines.length ? null : Buffer.from(kept.join("\n"), "utf8");
}

function builtinRewrite(repo: string, id: string, text: string): number {
  const oldHead = git(repo, ["rev-parse", "HEAD"]);
  const treeCache = new Map<string, string>();
  const rewriteTree = (tree: string): string => {
    const cached = treeCache.get(tree);
    if (cached) return cached;
    const entries = run(repo, ["ls-tree", "-z", tree]).toString("utf8").split("\0").filter(Boolean);
    let changed = false;
    const out = entries.map((e) => {
      const [meta, name] = [e.slice(0, e.indexOf("\t")), e.slice(e.indexOf("\t") + 1)];
      const [mode, type, sha] = meta.split(" ");
      let next = sha;
      if (type === "tree") next = rewriteTree(sha);
      else if (type === "blob") {
        const scrubbed = scrubBlob(run(repo, ["cat-file", "blob", sha]), id, text);
        if (scrubbed) next = run(repo, ["hash-object", "-w", "--stdin"], scrubbed).toString().trim();
      }
      if (next !== sha) changed = true;
      return `${mode} ${type} ${next}\t${name}`;
    });
    const result = changed
      ? run(repo, ["mktree", "-z"], `${out.join("\0")}\0`)
          .toString()
          .trim()
      : tree;
    treeCache.set(tree, result);
    return result;
  };

  const commits = git(repo, ["rev-list", "--reverse", "--topo-order", "--all"]).split("\n").filter(Boolean);
  const map = new Map<string, string>();
  let rewritten = 0;
  for (const c of commits) {
    const raw = run(repo, ["cat-file", "commit", c]).toString("utf8");
    const split = raw.indexOf("\n\n");
    const headers = raw.slice(0, split).split("\n");
    const message = raw.slice(split + 2);
    const tree = headers.find((h) => h.startsWith("tree "))?.slice(5) ?? "";
    const parents = headers.filter((h) => h.startsWith("parent ")).map((h) => h.slice(7));
    const person = (kind: "author" | "committer") => {
      const m = /^(?:author|committer) (.*) <(.*)> (\d+ [+-]\d{4})$/.exec(
        headers.find((h) => h.startsWith(`${kind} `)) ?? "",
      );
      return m ? { name: m[1], email: m[2], date: m[3] } : { name: "memplane", email: "memplane@localhost", date: "" };
    };
    const a = person("author");
    const cm = person("committer");
    const newTree = rewriteTree(tree);
    const newParents = parents.map((p) => map.get(p) ?? p);
    if (newTree === tree && newParents.every((p, i) => p === parents[i])) {
      map.set(c, c);
      continue;
    }
    const sha = run(repo, ["commit-tree", newTree, ...newParents.flatMap((p) => ["-p", p]), "-F", "-"], message, {
      GIT_AUTHOR_NAME: a.name,
      GIT_AUTHOR_EMAIL: a.email,
      GIT_AUTHOR_DATE: a.date,
      GIT_COMMITTER_NAME: cm.name,
      GIT_COMMITTER_EMAIL: cm.email,
      GIT_COMMITTER_DATE: cm.date,
    })
      .toString()
      .trim();
    map.set(c, sha);
    rewritten++;
  }

  for (const line of git(repo, ["for-each-ref", "--format=%(objectname) %(objecttype) %(refname)"]).split("\n")) {
    const [sha, type, ref] = line.split(" ");
    if (type !== "commit" || !ref) continue;
    const next = map.get(sha);
    if (next && next !== sha) git(repo, ["update-ref", ref, next, sha]);
  }
  // Bring the working tree in line with the new HEAD. A two-tree read-tree only touches files that differ and
  // refuses (instead of overwriting) if any of them has a local change: never `reset --hard`.
  const newHead = git(repo, ["rev-parse", "HEAD"]);
  if (newHead !== oldHead) git(repo, ["read-tree", "-m", "-u", oldHead, newHead]);
  return rewritten;
}

function filterRepoRewrite(repo: string, text: string): void {
  const dir = mkdtempSync(join(tmpdir(), "memplane-purge-"));
  const rules = join(dir, "replace.txt");
  try {
    writeFileSync(rules, `literal:${text}==>[purged]\n`, { mode: 0o600 });
    run(repo, ["filter-repo", "--force", "--replace-text", rules]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function purgeFact(ctx: Ctx, id: string, opts: PurgeOptions): PurgeResult {
  // Same lock as sync and watch: no sync may write to the store while its history is rewritten.
  return withLock(paths(ctx).lock, () => purgeLocked(ctx, id, opts));
}

function purgeLocked(ctx: Ctx, id: string, opts: PurgeOptions): PurgeResult {
  assertStoreRoot(ctx.store);
  const text = factText(ctx, id);
  if (text === null) throw new Error(`No fact ${id} in the store or its history.`);
  if (!opts.yes)
    throw new Error("--purge rewrites the store's git history and cannot be undone. Re-run with --yes to confirm.");

  const repo = ctx.store;
  if (opts.useFilterRepo && !hasFilterRepo())
    throw new Error("git filter-repo is not installed (https://github.com/newren/git-filter-repo).");
  if (opts.useFilterRepo && text.includes("==>"))
    throw new Error("Fact contains the filter-repo delimiter. Use the built-in purge.");
  if (git(repo, ["rev-parse", "--is-inside-work-tree"]) !== "true" || !git(repo, ["branch", "--show-current"]))
    throw new Error("Check out a store branch before purging.");
  if (git(repo, ["for-each-ref", "--format=%(objecttype)", "refs/tags"]).split("\n").includes("tag"))
    throw new Error("Cannot safely purge a store with annotated tags. Review those tags first.");
  const warnings: string[] = [];
  if (loadFacts(ctx).some((f) => f.id === id)) forget(ctx, id, "user");
  commitStore(ctx, `forget: ${id} (purge)`);
  if (git(repo, ["status", "--porcelain"]) !== "")
    throw new Error("The store has uncommitted changes; commit or discard them before purging.");

  const remotes = git(repo, ["remote"]);
  if (remotes)
    warnings.push(
      `This store has remotes (${remotes.split("\n").join(", ")}). They still hold the old history: force-push ` +
        "every branch, and re-clone the store on your other machines.",
    );

  let method: PurgeResult["method"] = "builtin";
  let commitsRewritten = 0;
  if (opts.useFilterRepo) {
    filterRepoRewrite(repo, text);
    method = "filter-repo";
  } else commitsRewritten = builtinRewrite(repo, id, text);

  git(repo, ["reflog", "expire", "--expire=now", "--all"]);
  git(repo, ["gc", "-q", "--prune=now"]);
  return { id, text, method, commitsRewritten, warnings };
}
