import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { type Config, DEFAULT_CONFIG_TOML } from "./config.js";
import type { Candidate } from "./core/compile.js";
import { type Fact, factBody, newFactId, parseFacts, renderFact } from "./core/fact.js";
import {
  appendEvent,
  type FactState,
  fold,
  type LedgerEvent,
  type Priority,
  readLedger,
  type Trust,
} from "./core/ledger.js";
import { decide, screen } from "./core/policy.js";
import { harvestFile } from "./core/roles.js";
import { findSecrets, redact } from "./core/secrets.js";
import { type Ctx, paths } from "./paths.js";
import { sha } from "./sync/fsutil.js";
import { commit, git } from "./sync/git.js";
import { withLock } from "./sync/lock.js";

const now = () => new Date().toISOString();

const QUARANTINE_IGNORE = ".memplane/quarantine/";
const GITIGNORE = `.memplane/index.sqlite*
.memplane/sync.lock
.memplane/state/
${QUARANTINE_IGNORE}
`;
const EOL_ATTR = "* text=auto eol=lf";
const GITATTRIBUTES = `${EOL_ATTR}
.memplane/ledger.jsonl merge=union
.memplane/tombstones.jsonl merge=union
`;
const SEED_FILES: Record<string, string> = {
  "profile.md": "# Profile\n\nWho the user is: name, role, location, long-lived context.\n\n",
  "preferences.md": "# Preferences\n\nHow agents should behave: style, tools, conventions.\n\n",
  "environment.md": "# Environment\n\nMachines, services, accounts and conventions agents should know.\n\n",
};

export const isInitialized = (ctx: Ctx) => existsSync(paths(ctx).config);

/** Create the store: a private git repo with the spec layout. Safe to run twice. */
export function init(ctx: Ctx): { created: boolean } {
  const p = paths(ctx);
  if (!isInitialized(ctx) && existsSync(ctx.store) && readdirSync(ctx.store).length)
    throw new Error("Choose an empty directory for a new memplane store.");
  refuseLink(p.meta);
  mkdirSync(p.meta, { recursive: true, mode: 0o700 });
  return withLock(p.lock, () => initializeStore(ctx));
}

function initializeStore(ctx: Ctx) {
  const p = paths(ctx);
  const created = !isInitialized(ctx);
  for (const d of [p.facts, dirname(p.inbox), p.state]) {
    refuseLink(d);
    mkdirSync(d, { recursive: true, mode: 0o700 });
  }
  chmodSync(ctx.store, 0o700);
  const writeIfMissing = (path: string, content: string) => {
    refuseLink(path);
    if (!existsSync(path)) writeFileSync(path, content, { mode: 0o600, flag: "wx" });
  };
  writeIfMissing(p.config, DEFAULT_CONFIG_TOML);
  writeIfMissing(join(ctx.store, ".gitignore"), GITIGNORE);
  writeIfMissing(join(ctx.store, ".gitattributes"), GITATTRIBUTES);
  for (const [name, body] of Object.entries(SEED_FILES)) writeIfMissing(join(p.facts, name), body);
  writeIfMissing(p.ledger, "");
  writeIfMissing(p.tombstones, "");
  if (!existsSync(join(ctx.store, ".git"))) git(ctx.store, ["init", "-q"]);
  commitStore(ctx, "memplane: init store");
  return { created };
}

function refuseLink(path: string) {
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink())
    throw new Error(`Refusing symlink in store: ${path}`);
}

function walk(dir: string): string[] {
  refuseLink(dir);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? walk(join(dir, d.name)) : d.isFile() && d.name.endsWith(".md") ? [join(dir, d.name)] : [],
  );
}

/** Every fact line in facts/**\/*.md. `file` is relative to facts/ with forward slashes. */
export function loadFacts(ctx: Ctx): Fact[] {
  const root = paths(ctx).facts;
  return walk(root).flatMap((abs) => parseFacts(readFileSync(abs, "utf8"), relative(root, abs).split(sep).join("/")));
}

export interface Loaded {
  candidates: Candidate[];
  states: Map<string, FactState>;
  /** Facts typed straight into the Markdown with no ledger entry yet (registered as user-stated on sync). */
  unregistered: Fact[];
  /** Facts whose text was edited by hand since their last ledger event. */
  edited: Fact[];
}

export function loadCandidates(ctx: Ctx): Loaded {
  const states = fold(readLedger(paths(ctx).ledger));
  const unregistered: Fact[] = [];
  const edited: Fact[] = [];
  const candidates: Candidate[] = [];
  for (const f of loadFacts(ctx)) {
    let s = states.get(f.id);
    if (!s) {
      unregistered.push(f);
      s = fold([{ v: 0, id: f.id, op: "add", at: now(), by: "user", via: "edit", trust: "user-stated" }]).get(f.id);
      if (!s) continue;
    } else {
      const lastHash = [...s.events].reverse().find((e) => e.hash)?.hash;
      if (lastHash && lastHash !== sha(f.text)) edited.push(f);
    }
    candidates.push({ id: f.id, text: f.text, state: s, file: f.file, tags: f.tags });
  }
  return { candidates, states, unregistered, edited };
}

/** Append ledger events for hand-made changes to the Markdown. */
export function registerEdits(ctx: Ctx): number {
  const { unregistered, edited } = loadCandidates(ctx);
  const ledger = paths(ctx).ledger;
  for (const f of unregistered)
    appendEvent(ledger, {
      v: 0,
      id: f.id,
      op: "add",
      at: now(),
      by: "user",
      via: "edit",
      trust: "user-stated",
      hash: sha(f.text),
      source: { kind: "fact-file", path: `facts/${f.file}` },
    });
  for (const f of edited)
    appendEvent(ledger, { v: 0, id: f.id, op: "update", at: now(), by: "user", via: "edit", hash: sha(f.text) });
  return unregistered.length + edited.length;
}

export interface AddOptions {
  trust: Trust;
  by: string;
  via: string;
  file?: string; // relative to facts/, default "general.md"
  scope?: string;
  priority?: Priority;
  tags?: string[];
  source?: LedgerEvent["source"];
  /** Preferred id (e.g. kept from an import). Used only if no fact or tombstone has it; otherwise a new id. */
  id?: string;
}

const clean = (text: string) => text.replace(/\s+/g, " ").trim();
const PRIORITIES = new Set<Priority>(["pin", "high", "normal", "low"]);

/** Add a fact. Returns the existing id if the same text is already stored. */
export function addFact(ctx: Ctx, text: string, o: AddOptions): string {
  return addFactEx(ctx, text, o).id;
}

/** Like addFact, and says whether a new fact was created. */
export function addFactEx(ctx: Ctx, text: string, o: AddOptions): { id: string; created: boolean } {
  const { text: t, tags } = factBody(clean(text));
  if (!t) throw new Error("A fact cannot be empty.");
  const existing = loadCandidates(ctx).candidates.find((c) => !c.state.forgotten && clean(c.text) === t);
  if (existing) return { id: existing.id, created: false };

  if (o.priority !== undefined && !PRIORITIES.has(o.priority))
    throw new Error(`Invalid priority "${String(o.priority)}": use pin, high, normal or low.`);
  const id = o.id && /^m[0-9a-z]{10,26}$/.test(o.id) && !idTaken(ctx, o.id) ? o.id : newFactId();
  const rel = o.file ?? "general.md";
  const factsRoot = resolve(paths(ctx).facts);
  const abs = resolve(factsRoot, rel);
  if (!abs.startsWith(factsRoot + sep)) throw new Error(`Invalid fact file "${rel}": must stay inside facts/.`);
  for (let p = abs; p !== factsRoot; p = dirname(p)) refuseLink(p);
  if (!abs.endsWith(".md") || /[\r\n]/.test(rel) || abs.endsWith(`${sep}.md`))
    throw new Error("Invalid fact file name.");
  if (o.tags?.some((tag) => !/^[-\w]+$/.test(tag) || findSecrets(tag).length))
    throw new Error("Invalid or sensitive fact tag.");
  mkdirSync(dirname(abs), { recursive: true });
  const title = rel.replace(/\.md$/, "").split("/").pop() ?? "Facts";
  const current = existsSync(abs) ? readFileSync(abs, "utf8") : `# ${title[0].toUpperCase()}${title.slice(1)}\n\n`;
  const line = renderFact({ id, text: t, tags: [...tags, ...(o.tags ?? [])] });
  writeFileSync(abs, `${current}${current.endsWith("\n") ? "" : "\n"}${line}\n`, { mode: 0o600 });
  appendEvent(paths(ctx).ledger, {
    v: 0,
    id,
    op: "add",
    at: now(),
    by: o.by,
    via: o.via,
    trust: o.trust,
    scope: o.scope ?? "global",
    priority: o.priority ?? "normal",
    hash: sha(t),
    source: o.source,
  });
  return { id, created: true };
}

/**
 * Replace a fact's text in its Markdown file (id and tags kept) and append an `update` event.
 * Returns false if the fact is not in any fact file (e.g. it was forgotten meanwhile).
 */
export function updateFact(
  ctx: Ctx,
  id: string,
  text: string,
  o: { by: string; via: string; trust?: Trust; source?: LedgerEvent["source"] },
): boolean {
  const { text: t, tags } = factBody(clean(text));
  const fact = loadFacts(ctx).find((f) => f.id === id);
  if (!fact || !t) return false;
  const abs = join(paths(ctx).facts, fact.file);
  const lines = readFileSync(abs, "utf8").split("\n");
  const cr = lines[fact.line - 1].endsWith("\r") ? "\r" : "";
  lines[fact.line - 1] = `${renderFact({ id, text: t, tags: [...new Set([...fact.tags, ...tags])] })}${cr}`;
  writeFileSync(abs, lines.join("\n"), { mode: 0o600 });
  appendEvent(paths(ctx).ledger, {
    v: 0,
    id,
    op: "update",
    at: now(),
    by: o.by,
    via: o.via,
    ...(o.trust ? { trust: o.trust } : {}),
    hash: sha(t),
    source: o.source,
  });
  return true;
}

/** Screen an agent's in-place edit of a fact; apply it as an update or queue it for review. */
export function proposeUpdate(
  ctx: Ctx,
  cfg: Config,
  id: string,
  text: string,
  o: { by: string; via: string; source?: LedgerEvent["source"] },
): { status: "accepted" | "quarantined" | "missing"; cid?: string; reasons: string[] } {
  if (tombstoneHashes(ctx).has(sha(factBody(text).text))) return { status: "missing", reasons: ["tombstoned"] };
  const trust: Trust = "agent-inferred";
  const s = screenFor(ctx, text);
  if (decide(trust, s, cfg.policy) === "accept")
    return updateFact(ctx, id, text, { ...o, trust })
      ? { status: "accepted", reasons: [] }
      : { status: "missing", reasons: [] };
  const reasons = s.reasons.length ? s.reasons : [`trust:${trust}`];
  const item = enqueue(ctx, { kind: "update", id, text: clean(text), by: o.by, via: o.via, reasons, source: o.source });
  return { status: "quarantined", cid: item.cid, reasons };
}

// ---------- secret scan ----------

const parkedPath = (ctx: Ctx) => join(paths(ctx).meta, "quarantine", "secrets.jsonl");

function park(ctx: Ctx, cid: string, text: string) {
  const p = parkedPath(ctx);
  mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
  writeFileSync(p, `${JSON.stringify({ cid, text })}\n`, { flag: "a", mode: 0o600 });
}

function unpark(ctx: Ctx, cid: string) {
  const p = parkedPath(ctx);
  if (!existsSync(p)) return;
  const keep = readFileSync(p, "utf8")
    .split("\n")
    .filter((l) => l && (JSON.parse(l) as { cid: string }).cid !== cid);
  writeFileSync(p, keep.map((l) => `${l}\n`).join(""), { mode: 0o600 });
}

/** Append `line` to a file unless present: upgrades stores created by older versions. */
function ensureLine(path: string, line: string) {
  const cur = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (cur.split(/\r?\n/).includes(line)) return;
  writeFileSync(path, `${cur}${cur === "" || cur.endsWith("\n") ? "" : "\n"}${line}\n`, { mode: 0o600 });
}

/** Make sure the quarantine folder is git-ignored, also in stores created before it existed. */
function ensureQuarantineIgnored(ctx: Ctx) {
  ensureLine(join(ctx.store, ".gitignore"), QUARANTINE_IGNORE);
}

const allowPath = (ctx: Ctx) => join(paths(ctx).meta, "secret-allow.jsonl");

/** Hashes of texts the user confirmed are not secrets (`inbox approve --not-a-secret`). Committed: hashes only. */
export function secretAllowList(ctx: Ctx): Set<string> {
  const p = allowPath(ctx);
  if (!existsSync(p)) return new Set();
  const out = new Set<string>();
  for (const l of readFileSync(p, "utf8").split(/\r?\n/)) {
    try {
      const h = (JSON.parse(l) as { hash?: unknown }).hash;
      if (typeof h === "string") out.add(h);
    } catch {
      // A corrupt line (merge marker, torn write) is skipped: fail safe, the text counts as a secret again.
    }
  }
  return out;
}

/** True if `text` holds a key-shaped string the user has not cleared. */
export function looksSecret(ctx: Ctx, text: string, allow = secretAllowList(ctx)): boolean {
  return findSecrets(text).length > 0 && !allow.has(sha(text));
}

function parkedText(ctx: Ctx, cid: string): string | null {
  const p = parkedPath(ctx);
  if (!existsSync(p)) return null;
  for (const l of readFileSync(p, "utf8").split(/\r?\n/)) {
    if (!l) continue;
    const e = JSON.parse(l) as { cid: string; text: string };
    if (e.cid === cid) return e.text;
  }
  return null;
}

/** Policy screening, minus `secret:` findings for texts the user cleared with `--not-a-secret`. */
function screenFor(ctx: Ctx, text: string) {
  const projected = factBody(text).text;
  const reasonsAll = [...new Set([...screen(text).reasons, ...screen(projected).reasons])];
  if (!projected) reasonsAll.push("empty-fact");
  const s = { ok: reasonsAll.length === 0, reasons: reasonsAll };
  if (!secretAllowList(ctx).has(sha(text))) return s;
  const reasons = s.reasons.filter((r) => !r.startsWith("secret:"));
  return { ok: reasons.length === 0, reasons };
}

const secretReasons = (text: string) => [...new Set(findSecrets(text).map((h) => `secret:${h.kind}`))];

/**
 * Pre-commit secret scan over every fact file and the inbox (both are committed). A fact with a key-shaped string
 * is removed from its file and parked in the inbox with redacted text; inbox items get the same treatment. The
 * original text only ever lives in the git-ignored, 0600 quarantine file. Returns how many items it moved.
 */
export function quarantineSecrets(ctx: Ctx): number {
  ensureQuarantineIgnored(ctx);
  let moved = 0;
  for (;;) {
    const allow = secretAllowList(ctx);
    const hit = loadFacts(ctx).find((f) => looksSecret(ctx, f.text, allow));
    if (!hit) break;
    const abs = join(paths(ctx).facts, hit.file);
    const lines = readFileSync(abs, "utf8").split("\n");
    const state = fold(readLedger(paths(ctx).ledger)).get(hit.id);
    const by = state?.events[0]?.by ?? "user";
    const items = listInbox(ctx);
    const item: InboxItem = {
      cid: newCid(items),
      kind: "fact",
      text: redact(hit.text),
      by,
      via: "secret-scan",
      reasons: secretReasons(hit.text),
      at: now(),
      file: hit.file,
      ...(state?.scope && state.scope !== "global" ? { scope: state.scope } : {}),
      ...(hit.tags.length ? { tags: hit.tags } : {}),
      ...(state?.priority && state.priority !== "normal" ? { priority: state.priority } : {}),
      secret: true,
    };
    park(ctx, item.cid, hit.text);
    saveInbox(ctx, [...items, item]);
    lines.splice(hit.line - 1, 1);
    writeFileSync(abs, lines.join("\n"), { mode: 0o600 });
    moved++;
  }
  const items = listInbox(ctx);
  let dirty = false;
  for (const i of items) {
    if (i.secret || !i.text || !looksSecret(ctx, i.text)) continue;
    park(ctx, i.cid, i.text);
    i.reasons = [...new Set([...i.reasons, ...secretReasons(i.text)])];
    i.text = redact(i.text);
    i.secret = true;
    dirty = true;
    moved++;
  }
  if (dirty) saveInbox(ctx, items);
  return moved;
}

/** Commit the store, after the secret scan. Every commit memplane makes goes through here. */
export function commitStore(ctx: Ctx, subject: string, trailers: Record<string, string> = {}): string | null {
  ensureLine(join(ctx.store, ".gitattributes"), EOL_ATTR); // LF in git on every machine (Windows autocrlf)
  const moved = quarantineSecrets(ctx);
  return commit(ctx.store, subject, moved ? { ...trailers, "Memplane-Secrets-Quarantined": String(moved) } : trailers);
}

/** True if a live fact, a ledger entry or a tombstone already uses `id`. */
function idTaken(ctx: Ctx, id: string): boolean {
  if (loadFacts(ctx).some((f) => f.id === id)) return true;
  if (readLedger(paths(ctx).ledger).some((e) => e.id === id)) return true;
  const t = paths(ctx).tombstones;
  return existsSync(t) && readFileSync(t, "utf8").includes(`"id":"${id}"`);
}

export function tombstoneHashes(ctx: Ctx): Set<string> {
  const p = paths(ctx).tombstones;
  if (!existsSync(p)) return new Set();
  return new Set(
    readFileSync(p, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => (JSON.parse(l) as { hash: string }).hash),
  );
}

/** Forget a fact everywhere: remove its line, record a tombstone, append a terminal ledger event. */
export function forget(ctx: Ctx, id: string, by: string): string | null {
  const fact = loadFacts(ctx).find((f) => f.id === id);
  if (!fact) return null;
  const abs = join(paths(ctx).facts, fact.file);
  const lines = readFileSync(abs, "utf8").split("\n");
  lines.splice(fact.line - 1, 1);
  writeFileSync(abs, lines.join("\n"), { mode: 0o600 });
  const at = now();
  appendEvent(paths(ctx).ledger, { v: 0, id, op: "forget", at, by, via: "cli", hash: sha(fact.text) });
  writeFileSync(paths(ctx).tombstones, `${JSON.stringify({ id, hash: sha(fact.text), at })}\n`, {
    flag: "a",
    mode: 0o600,
  });
  return fact.text;
}

export function why(ctx: Ctx, id: string) {
  const fact = loadFacts(ctx).find((f) => f.id === id);
  const state = fold(readLedger(paths(ctx).ledger)).get(id);
  if (!fact && !state) return null;
  return {
    id,
    text: fact?.text ?? "(not in any fact file)",
    file: fact ? `facts/${fact.file}:${fact.line}` : null,
    trust: state?.trust ?? "user-stated (not yet registered; run sync)",
    scope: state?.scope ?? "global",
    priority: state?.priority ?? "normal",
    forgotten: state?.forgotten ?? false,
    demotedFor: state ? [...state.demotedFor] : [],
    events: state?.events ?? [],
  };
}

// ---------- inbox ----------

export interface InboxItem {
  cid: string;
  kind: "fact" | "forget" | "update";
  text?: string;
  id?: string;
  by: string;
  via: string;
  reasons: string[];
  at: string;
  source?: LedgerEvent["source"];
  /** Fact file (relative to facts/) an approved fact goes to. */
  file?: string;
  scope?: string;
  tags?: string[];
  priority?: Priority;
  /** `text` is redacted; the original is parked, git-ignored, in .memplane/quarantine/secrets.jsonl. */
  secret?: boolean;
}

export function listInbox(ctx: Ctx): InboxItem[] {
  const p = paths(ctx).inbox;
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as InboxItem);
}

function saveInbox(ctx: Ctx, items: InboxItem[]) {
  mkdirSync(dirname(paths(ctx).inbox), { recursive: true, mode: 0o700 });
  writeFileSync(paths(ctx).inbox, items.map((i) => `${JSON.stringify(i)}\n`).join(""), { mode: 0o600 });
}

/**
 * A short inbox id, unique among `items`: "c" + 10 chars of a ULID's random part. (The ULID's first 10 chars are its
 * millisecond timestamp, so items enqueued in the same millisecond used to share an id.)
 */
function newCid(items: InboxItem[]): string {
  const taken = new Set(items.map((i) => i.cid));
  for (;;) {
    const cid = `c${newFactId().slice(-10)}`;
    if (!taken.has(cid)) return cid;
  }
}

export function enqueue(ctx: Ctx, item: Omit<InboxItem, "cid" | "at">): InboxItem {
  const items = listInbox(ctx);
  const dup = items.find(
    (i) =>
      i.kind === item.kind &&
      i.id === item.id &&
      (i.scope ?? "global") === (item.scope ?? "global") &&
      (i.secret ? parkedText(ctx, i.cid) : i.text) === item.text,
  );
  if (dup) return dup;
  const full: InboxItem = { ...item, cid: newCid(items), at: now() };
  if (full.text && !full.secret && looksSecret(ctx, full.text)) {
    // Never keep a secret in the (committed) inbox, not even until the next commit.
    park(ctx, full.cid, full.text);
    full.reasons = [...new Set([...full.reasons, ...secretReasons(full.text)])];
    full.text = redact(full.text);
    full.secret = true;
  }
  saveInbox(ctx, [...items, full]);
  return full;
}

export function resolveInbox(
  ctx: Ctx,
  cid: string,
  approve: boolean,
  opts: { notASecret?: boolean } = {},
): InboxItem | null {
  const items = listInbox(ctx);
  const found = items.find((i) => i.cid === cid);
  if (!found) return null;
  let item = found;
  if (approve && item.secret) {
    const original = opts.notASecret ? parkedText(ctx, cid) : null;
    if (original === null)
      throw new Error(
        `Inbox item ${cid} looks like it contains a secret (${item.reasons.join(", ")}). memplane never stores ` +
          "secrets, because they would spread to every agent and into git. Keep it in a password manager and run " +
          `'memplane inbox reject ${cid}'. If it is not a secret, run 'memplane inbox approve ${cid} --not-a-secret'.`,
      );
    item = { ...item, text: original };
  }
  if (approve && item.text && tombstoneHashes(ctx).has(sha(factBody(item.text).text)))
    throw new Error("This memory was forgotten. Reject the stale inbox item.");
  if (approve && item.kind === "fact" && item.text)
    addFact(ctx, item.text, {
      trust: "user-confirmed",
      by: item.by,
      via: "inbox",
      file: item.file ?? harvestFile(item.by),
      scope: item.scope,
      tags: item.tags,
      priority: item.priority,
      source: item.source,
    });
  if (approve && item.kind === "forget" && item.id) forget(ctx, item.id, "user");
  if (approve && item.kind === "update" && item.id && item.text) {
    if (
      !updateFact(ctx, item.id, item.text, { by: item.by, via: "inbox", trust: "user-confirmed", source: item.source })
    )
      throw new Error("Cannot approve an update to a missing fact.");
  }
  if (approve && item.secret && item.text) {
    writeFileSync(allowPath(ctx), `${JSON.stringify({ hash: sha(factBody(item.text).text), at: now() })}\n`, {
      flag: "a",
      mode: 0o600,
    });
  }
  saveInbox(
    ctx,
    items.filter((i) => i.cid !== cid),
  );
  if (item.secret) unpark(ctx, cid);
  return item;
}

/** Screen a fact from an agent or tool; accept it or queue it for review. */
export function propose(
  ctx: Ctx,
  cfg: Config,
  text: string,
  o: {
    by: string;
    via: string;
    trust?: Trust;
    source?: LedgerEvent["source"];
    role?: "profile" | "memory" | "all";
    tags?: string[];
    scope?: string;
    id?: string;
  },
): {
  status: "accepted" | "quarantined" | "tombstoned";
  id?: string;
  created?: boolean;
  cid?: string;
  reasons: string[];
} {
  // Forget is terminal (invariant 6): a forgotten text never comes back, through harvest, MCP or any import.
  if (tombstoneHashes(ctx).has(sha(factBody(text).text))) return { status: "tombstoned", reasons: ["tombstoned"] };
  const trust = o.trust ?? "agent-inferred";
  const s = screenFor(ctx, text);
  const file = harvestFile(o.by, o.role);
  if (decide(trust, s, cfg.policy) === "accept") {
    const { id, created } = addFactEx(ctx, text, {
      trust,
      by: o.by,
      via: o.via,
      file,
      source: o.source,
      tags: o.tags,
      scope: o.scope,
      id: o.id,
    });
    return { status: "accepted", id, created, reasons: [] };
  }
  const reasons = s.reasons.length ? s.reasons : [`trust:${trust}`];
  const item = enqueue(ctx, {
    kind: "fact",
    text: clean(text),
    by: o.by,
    via: o.via,
    reasons,
    source: o.source,
    file,
    ...(o.scope ? { scope: o.scope } : {}),
    ...(o.tags?.length ? { tags: o.tags } : {}),
  });
  return { status: "quarantined", cid: item.cid, reasons };
}
