import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, resolve, sep } from "node:path";
import type { Config } from "./config.js";
import { canonicalize, parseJson } from "./core/canonical.js";
import { readLedger, type Trust } from "./core/ledger.js";
import { isProfileFile } from "./core/roles.js";
import { findSecrets } from "./core/secrets.js";
import { type Ctx, paths } from "./paths.js";
import { commitStore, enqueue, listInbox, loadCandidates, looksSecret, propose } from "./store.js";
import { withLock } from "./sync/lock.js";
import { VERSION } from "./version.js";

/**
 * Portable Memory (`.mem`) export and import: spec v1.1, https://github.com/MacPaw/portable-memory
 * (Spec/portable-memory-spec.md @ f341f07). memplane claims conformance level L0 (valid, checksum-clean export).
 * Its import verifies, applies tombstones first and merges episodes, but it does not keep foreign kinds, so it does
 * not claim L1.
 */

export const SPEC_URL = "https://github.com/MacPaw/portable-memory/blob/main/Spec/portable-memory-spec.md";
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const wholeSecond = (iso: string) => iso.replace(/\.\d+(?=Z$)/, "");
const jsonl = (records: unknown[]) => records.map((r) => `${canonicalize(r)}\n`).join("");

const IMPORTANCE = { pin: 1, high: 0.75, normal: 0.5, low: 0.25 } as const;
const CONFIDENCE: Record<Trust, number> = {
  "user-stated": 1,
  "user-confirmed": 1,
  "agent-inferred": 0.7,
  external: 0.3,
};

export interface ExportReport {
  dir: string;
  episodes: number;
  tombstones: number;
}

/** Write the store as a `.mem` bundle into `dir` (created; must be empty). Secrets are never exported. */
export function exportMem(ctx: Ctx, dir: string): ExportReport {
  if (existsSync(dir) && !statSync(dir).isDirectory()) throw new Error(`${dir} is not a directory.`);
  if (existsSync(dir) && readdirSync(dir).length > 0) throw new Error(`${dir} is not empty; choose a new directory.`);
  const { candidates } = loadCandidates(ctx);
  const ledger = readLedger(paths(ctx).ledger);

  const episodes = candidates
    .filter((c) => !c.state.forgotten && !looksSecret(ctx, c.text))
    .map((c) => {
      const t = wholeSecond(c.state.createdAt);
      const meta: Record<string, string> = {
        "memplane.trust": c.state.trust,
        "memplane.scope": c.state.scope,
        "memplane.priority": c.state.priority,
        "memplane.file": c.file ?? "general.md",
      };
      return {
        id: `ep_${c.id}`,
        eventTime: t,
        mentionTime: t,
        ingestionTime: t,
        sourceType: "memplane",
        sourceID: c.id,
        actors: [c.state.events[0]?.by ?? "user"],
        summary: c.text,
        details: c.text,
        sensitivity: "low",
        metadata: meta,
        contextID: c.state.scope === "global" ? undefined : `ctx_${c.state.scope}`,
        categories: c.tags ?? [],
        importance: IMPORTANCE[c.state.priority],
        confidence: CONFIDENCE[c.state.trust],
        lifecycleState: "HOT",
        extractionState: "done",
        accessCount: 0,
        pinned: c.state.priority === "pin",
        vaultRefs: [],
      };
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const tombFile = paths(ctx).tombstones;
  const tombstones = (existsSync(tombFile) ? readFileSync(tombFile, "utf8").split(/\r?\n/) : [])
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { id: string; at: string })
    .map((t) => ({
      id: `tomb_${t.id}`,
      op: "delete",
      targetKind: "episode",
      targetID: `ep_${t.id}`,
      deletedAt: wholeSecond(t.at),
      actor: "memplane-user", // opaque: the portable trail carries no personal data (spec §5)
      derived: {},
    }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));

  const files: { path: string; content: string }[] = [];
  if (episodes.length) files.push({ path: "items/episode.jsonl", content: jsonl(episodes) });
  if (tombstones.length) files.push({ path: "audit/tombstones.jsonl", content: jsonl(tombstones) });
  files.sort((a, b) => (a.path < b.path ? -1 : 1));

  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const f of files) {
    mkdirSync(join(dir, f.path.split("/")[0]), { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, f.path), f.content, { mode: 0o600 });
  }
  const entries = files.map((f) => ({ path: f.path, sha256: sha256(f.content), bytes: Buffer.byteLength(f.content) }));
  const checksums = entries.map((e) => `${e.sha256}  ${e.path}\n`).join("");
  writeFileSync(join(dir, "CHECKSUMS"), checksums, { mode: 0o600 });

  // Deterministic: createdAt is the store's latest change, so re-exporting an unchanged store is byte-identical.
  const times = [...ledger.map((e) => e.at), ...tombstones.map((t) => t.deletedAt)].map(wholeSecond).sort();
  const eventTimes = episodes.map((e) => e.eventTime).sort();
  const scopes = [...new Set(episodes.flatMap((e) => (e.contextID ? [e.contextID] : [])))].sort();
  const manifest = {
    format: "1.1.0",
    specURL: SPEC_URL,
    generator: `memplane/${VERSION}`,
    conformanceLevel: "L0",
    createdAt: times.at(-1) ?? wholeSecond(new Date().toISOString()),
    exportMode: "full",
    coverage: eventTimes.length ? { from: eventTimes[0], to: eventTimes.at(-1) } : undefined,
    scopes: scopes.length ? scopes : undefined,
    schemaVersion: 1,
    embeddingModel: "",
    embeddingDim: 0,
    embeddingsIncluded: false,
    capabilities: ["tombstones"],
    counts: { episode: episodes.length, tombstone: tombstones.length },
    files: entries,
    bundleDigest: sha256(checksums),
  };
  writeFileSync(join(dir, "manifest.json"), canonicalize(manifest), { mode: 0o600 });
  return { dir, episodes: episodes.length, tombstones: tombstones.length };
}

// ---------- import ----------

export interface ImportMemReport {
  episodes: number;
  accepted: number;
  quarantined: number;
  /** Memories already forgotten here: never imported again (invariant 6). */
  tombstoned: number;
  forgetRequests: number;
  skippedKinds: string[];
}

const bad = (why: string): never => {
  throw new Error(`Invalid .mem bundle: ${why}`);
};

/** Verify the whole bundle before reading any record (spec §4, step 1). Returns the verified file contents. */
function verify(dir: string): { manifest: Record<string, unknown>; files: Map<string, string> } {
  if (!existsSync(dir)) bad("bundle directory does not exist");
  const root = realpathSync(dir);
  const readRegular = (p: string): Buffer => {
    const abs = resolve(root, p);
    if (!abs.startsWith(root + sep)) return bad(`path escapes the bundle: ${p}`);
    if (!existsSync(abs)) return bad(`missing file ${p}`);
    const st = lstatSync(abs);
    if (!st.isFile()) return bad(`${p} is not a regular file (symlinks are refused)`);
    if (realpathSync(abs) !== abs) return bad(`path escapes the bundle: ${p}`);
    if (st.size > MAX_FILE_BYTES) return bad(`${p} is larger than ${MAX_FILE_BYTES} bytes`);
    return readFileSync(abs);
  };
  if (!existsSync(join(root, "manifest.json"))) bad("no manifest.json");
  const manifest = parseJson(readRegular("manifest.json").toString("utf8")) as Record<string, unknown>;
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) bad("manifest is not an object");
  if (typeof manifest.format !== "string" || !/^1\.\d+\.\d+$/.test(manifest.format))
    bad(`unsupported format ${String(manifest.format)}`);
  if (!Array.isArray(manifest.files)) bad("manifest.files missing");
  const files = new Map<string, string>();
  for (const f of manifest.files as { path?: unknown; sha256?: unknown; bytes?: unknown }[]) {
    if (!f || typeof f !== "object" || Array.isArray(f)) return bad("a manifest.files entry is not an object");
    const p = f.path;
    if (
      typeof p !== "string" ||
      !p ||
      isAbsolute(p) ||
      p.includes("\\") ||
      p.split("/").some((s) => s === ".." || s === "." || s === "")
    )
      return bad(`unsafe path ${JSON.stringify(p)}`);
    if (files.has(p)) return bad(`duplicate path ${p}`);
    const buf = readRegular(p);
    if (sha256(buf) !== f.sha256) return bad(`checksum mismatch for ${p}`);
    if (f.bytes !== buf.length) return bad(`size mismatch for ${p}`);
    files.set(p, buf.toString("utf8"));
  }
  if (manifest.bundleDigest !== undefined && typeof manifest.bundleDigest !== "string") bad("invalid bundleDigest");
  const checksumsPath = join(root, "CHECKSUMS");
  if (existsSync(checksumsPath)) {
    const expected = [...(manifest.files as { path: string; sha256: string }[])]
      .sort((a, b) => (a.path < b.path ? -1 : 1))
      .map((f) => `${f.sha256}  ${f.path}\n`)
      .join("");
    const actual = readRegular("CHECKSUMS").toString("utf8");
    if (actual !== expected) bad("CHECKSUMS does not match manifest.files");
    if (typeof manifest.bundleDigest === "string" && manifest.bundleDigest !== sha256(actual))
      bad("bundleDigest mismatch");
  } else if (typeof manifest.bundleDigest === "string") {
    bad("CHECKSUMS missing while bundleDigest is set");
  }
  return { manifest, files };
}

const records = (s: string | undefined): Record<string, unknown>[] =>
  (s ?? "")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => {
      const r = parseJson(l);
      if (!r || typeof r !== "object" || Array.isArray(r)) return bad("a record is not an object");
      return r as Record<string, unknown>;
    });

/** Sources that are not the user or an agent speaking: kept out of every agent until the user approves. */
const EXTERNAL_SOURCES = new Set([
  "web",
  "webpage",
  "url",
  "document",
  "doc",
  "file",
  "tool",
  "tooloutput",
  "email",
  "external",
]);
const SCOPE_RE = /^(global|project:[\w.-]+|agent:[\w.-]+)$/;
const sourceRef = (id: string) => (findSecrets(id).length ? `sha256:${sha256(id)}` : id);
const MEMPLANE_ID = /^ep_(m[0-9a-z]{10,26})$/;
const tagOf = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\w-]+/g, "-")
    .replace(/^-+|-+$/g, "");

/**
 * Import a `.mem` bundle. Order (spec §4): verify everything, then tombstones, then episodes. Nothing in the bundle
 * can raise trust or choose a file path: episodes are `agent-inferred` (or `external` for web/document/tool
 * sources) and screened. A tombstone for a local fact becomes an inbox forget request (the user confirms, as with
 * MCP), and a tombstoned episode is never imported.
 */
export function importMem(ctx: Ctx, cfg: Config, dir: string, opts: { dryRun?: boolean } = {}): ImportMemReport {
  if (opts.dryRun) return readBundle(ctx, cfg, dir, true);
  // Same lock as sync, watch and purge; the result is committed like any other store change.
  return withLock(paths(ctx).lock, () => {
    const r = readBundle(ctx, cfg, dir, false);
    commitStore(
      ctx,
      `import: .mem (+${r.accepted}, ${r.quarantined} quarantined, ${r.forgetRequests} forget requests)`,
    );
    return r;
  });
}

function readBundle(ctx: Ctx, cfg: Config, dir: string, dryRun: boolean): ImportMemReport {
  const { manifest, files } = verify(dir);
  const generator = typeof manifest.generator === "string" ? manifest.generator : "unknown";
  const name = generator.split("/")[0];
  const by = `agent:${findSecrets(name).length ? "unknown" : tagOf(name).slice(0, 64) || "unknown"}`;
  const report: ImportMemReport = {
    episodes: 0,
    accepted: 0,
    quarantined: 0,
    tombstoned: 0,
    forgetRequests: 0,
    skippedKinds: [],
  };
  for (const p of files.keys()) {
    const m = /^items\/([^/]+)\.jsonl$/.exec(p);
    if (m && m[1] !== "episode") report.skippedKinds.push(m[1]);
  }

  // Parse all records before mutating the inbox, even when a later episode is malformed.
  const episodes = records(files.get("items/episode.jsonl"));
  // 1. Tombstones first.
  const tombstoned = new Set<string>();
  for (const t of records(files.get("audit/tombstones.jsonl")))
    if (t.targetKind === "episode" && typeof t.targetID === "string" && (t.op === "delete" || t.op === "redact"))
      tombstoned.add(t.targetID);
  if (!dryRun && tombstoned.size) {
    const refs = new Map<string, string>(); // source ref (foreign episode id) -> local fact id
    for (const e of readLedger(paths(ctx).ledger)) if (e.op === "add" && e.source?.ref) refs.set(e.source.ref, e.id);
    for (const c of loadCandidates(ctx).candidates) {
      if (c.state.forgotten) continue;
      const hit = tombstoned.has(`ep_${c.id}`) || [...tombstoned].some((t) => refs.get(sourceRef(t)) === c.id);
      if (!hit) continue;
      const n = listInbox(ctx).length;
      enqueue(ctx, { kind: "forget", id: c.id, by, via: "import", reasons: ["bundle tombstone"] });
      if (listInbox(ctx).length > n) report.forgetRequests++;
    }
  }

  // 2. Episodes, skipping anything tombstoned or deleted.
  for (const e of episodes) {
    const id = typeof e.id === "string" ? e.id : "";
    if (!id || tombstoned.has(id) || e.deletedAt) continue;
    const text = [e.details, e.summary].find((x): x is string => typeof x === "string" && x.trim() !== "");
    if (!text) continue;
    report.episodes++;
    if (dryRun) continue;
    const meta = (e.metadata && typeof e.metadata === "object" ? e.metadata : {}) as Record<string, unknown>;
    const scope =
      typeof meta["memplane.scope"] === "string" && SCOPE_RE.test(meta["memplane.scope"])
        ? meta["memplane.scope"]
        : "global";
    const file = typeof meta["memplane.file"] === "string" ? meta["memplane.file"] : "";
    const res = propose(ctx, cfg, text, {
      by,
      via: "import",
      trust: EXTERNAL_SOURCES.has(
        String(e.sourceType ?? "")
          .trim()
          .toLowerCase()
          .replace(/[ _-]+/g, ""),
      )
        ? "external"
        : "agent-inferred",
      role: isProfileFile(file) ? "profile" : "memory",
      tags: (Array.isArray(e.categories) ? e.categories : [])
        .filter((x): x is string => typeof x === "string" && !findSecrets(x).length)
        .map(tagOf)
        .filter((tag) => tag && !findSecrets(tag).length),
      scope,
      id: MEMPLANE_ID.exec(id)?.[1],
      source: { kind: "import", path: dir, ref: sourceRef(id) },
    });
    if (res.status === "accepted") report.accepted++;
    else if (res.status === "tombstoned") report.tombstoned++;
    else report.quarantined++;
  }
  return report;
}
