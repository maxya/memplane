import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { exportMem, importMem } from "../src/mem.js";
import { paths } from "../src/paths.js";
import { addFact, forget, init, listInbox, loadCandidates } from "../src/store.js";
import { fakeHome } from "./helpers.js";

const FIX = join(import.meta.dirname, "fixtures", "portable-memory");
const schema = (n: string) =>
  JSON.parse(readFileSync(join(FIX, "schemas", `${n}.schema.json`), "utf8")) as {
    required: string[];
    properties: Record<string, { type?: string | string[]; enum?: string[] }>;
  };
const jsType = (v: unknown) =>
  v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v;

/** Required fields, declared types and enums from the official schema (the parts that apply to our records). */
function conforms(rec: Record<string, unknown>, n: string) {
  const s = schema(n);
  for (const k of s.required) expect(rec, `${n}.${k}`).toHaveProperty(k);
  for (const [k, v] of Object.entries(rec)) {
    const p = s.properties[k];
    if (!p) continue;
    const types = [p.type ?? []].flat();
    if (types.length)
      expect(types.includes(jsType(v)) || (types.includes("number") && typeof v === "number"), `${n}.${k}`).toBe(true);
    if (p.enum) expect(p.enum).toContain(v);
  }
}

const tmp = () => join(mkdtempSync(join(tmpdir(), "memplane-mem-")), "out.mem");
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const AWS = ["AKIA", "IOSFODNN7", "EXAMPLE"].join("");

function store() {
  const ctx = fakeHome({ agents: ["claude-code"] });
  init(ctx);
  // facts and their ledger
  addFact(ctx, "Uses pnpm, never npm", {
    trust: "user-stated",
    by: "user",
    via: "cli",
    file: "preferences.md",
    tags: ["tooling"],
    priority: "pin",
  });
  addFact(ctx, "Café opens at 7 😀", {
    trust: "agent-inferred",
    by: "agent:hermes",
    via: "harvest",
    file: "from-hermes.md",
  });
  addFact(ctx, "Deploy with make deploy", { trust: "user-stated", by: "user", via: "cli", scope: "project:myapi" });
  const gone = addFact(ctx, "Old fact to forget", { trust: "user-stated", by: "user", via: "cli" });
  forget(ctx, gone, "user");
  return { ctx, gone };
}

describe(".mem export", () => {
  it("writes a checksum-clean Portable Memory 1.1 bundle whose records follow the official schemas", () => {
    const { ctx, gone } = store();
    const dir = tmp();
    const r = exportMem(ctx, dir);
    expect(r).toMatchObject({ episodes: 3, tombstones: 1 });
    const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    conforms(manifest, "manifest");
    expect(manifest).toMatchObject({
      format: "1.1.0",
      conformanceLevel: "L0",
      exportMode: "full",
      counts: { episode: 3, tombstone: 1 },
    });
    const checksums = readFileSync(join(dir, "CHECKSUMS"), "utf8");
    expect(manifest.bundleDigest).toBe(sha(checksums));
    for (const f of manifest.files as { path: string; sha256: string; bytes: number }[]) {
      const b = readFileSync(join(dir, f.path));
      expect(sha(b)).toBe(f.sha256);
      expect(b.length).toBe(f.bytes);
      expect(checksums).toContain(`${f.sha256}  ${f.path}\n`);
    }
    const episodes = readFileSync(join(dir, "items", "episode.jsonl"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    for (const e of episodes) conforms(e, "episode");
    const pnpm = episodes.find((e) => e.details === "Uses pnpm, never npm");
    expect(pnpm).toMatchObject({ pinned: true, categories: ["tooling"], sourceType: "memplane" });
    expect(pnpm.metadata).toMatchObject({ "memplane.trust": "user-stated", "memplane.file": "preferences.md" });
    expect(episodes.find((e) => e.details.startsWith("Deploy")).contextID).toBe("ctx_project:myapi");
    expect(manifest.scopes).toEqual(["ctx_project:myapi"]);
    expect(readFileSync(join(dir, "items", "episode.jsonl"), "utf8")).toContain("Café opens at 7 😀"); // raw UTF-8
    const tombs = readFileSync(join(dir, "audit", "tombstones.jsonl"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    for (const t of tombs) conforms(t, "tombstone");
    expect(tombs[0]).toMatchObject({ op: "delete", targetKind: "episode", targetID: `ep_${gone}` });
    expect(JSON.stringify(episodes)).not.toContain("Old fact to forget");
  });

  it("is byte-for-byte deterministic for an unchanged store", () => {
    const { ctx } = store();
    const a = tmp();
    const b = tmp();
    exportMem(ctx, a);
    exportMem(ctx, b);
    for (const f of ["manifest.json", "CHECKSUMS", "items/episode.jsonl", "audit/tombstones.jsonl"])
      expect(readFileSync(join(a, f), "utf8")).toBe(readFileSync(join(b, f), "utf8"));
  });

  it("never exports a secret, and refuses to write into a non-empty directory", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    addFact(ctx, `Key ${AWS}`, { trust: "user-stated", by: "user", via: "cli" });
    const dir = tmp();
    exportMem(ctx, dir);
    expect(readFileSync(join(dir, "manifest.json"), "utf8")).toContain('"episode":0');
    expect(() => exportMem(ctx, dir)).toThrow(/not empty/);
  });
});

describe(".mem import", () => {
  const cfgOf = (ctx: ReturnType<typeof fakeHome>) => loadConfig(paths(ctx).config, ctx.home);

  it("imports the official sample bundles: verified, tombstones first, unknown kinds skipped", () => {
    for (const [name, episodes] of [
      ["sample.mem", 2],
      ["sample-1.1.mem", 11],
    ] as const) {
      const ctx = fakeHome({ agents: ["claude-code"] });
      init(ctx);
      const r = importMem(ctx, cfgOf(ctx), join(FIX, name));
      expect(r.episodes).toBe(episodes);
      expect(r.accepted + r.quarantined).toBe(episodes);
      expect(loadCandidates(ctx).candidates.length).toBe(r.accepted);
      if (name === "sample.mem") {
        expect(r.skippedKinds.sort()).toEqual(["edge", "entity", "vendorThing"]);
        const c = loadCandidates(ctx).candidates.find((x) => x.text.startsWith("Project Vermilion"));
        expect(c?.state.events[0]).toMatchObject({ by: "agent:test", via: "import", trust: "agent-inferred" });
      }
    }
  });

  it("round-trips a memplane export into another store, idempotently", () => {
    const { ctx } = store();
    const dir = tmp();
    exportMem(ctx, dir);
    const other = fakeHome({ agents: ["claude-code"] });
    init(other);
    const r = importMem(other, cfgOf(other), dir);
    expect(r).toMatchObject({ episodes: 3, accepted: 3, quarantined: 0 });
    const texts = (c: ReturnType<typeof fakeHome>) =>
      loadCandidates(c)
        .candidates.map((x) => `${x.text}|${x.state.scope}|${(x.tags ?? []).join(",")}`)
        .sort();
    expect(texts(other)).toEqual(texts(ctx));
    // Trust is not taken from the file: imported facts are agent-inferred, whatever the bundle claims.
    expect(loadCandidates(other).candidates.every((x) => x.state.trust === "agent-inferred")).toBe(true);
    importMem(other, cfgOf(other), dir);
    expect(loadCandidates(other).candidates).toHaveLength(3);
  });

  it("keeps memplane ids, so a later tombstone reaches the same fact, as a forget request the user confirms", () => {
    const a = fakeHome({ agents: ["claude-code"] });
    init(a);
    const id = addFact(a, "Shared fact", { trust: "user-stated", by: "user", via: "cli" });
    const first = tmp();
    exportMem(a, first);
    const b = fakeHome({ agents: ["claude-code"] });
    init(b);
    importMem(b, cfgOf(b), first);
    expect(loadCandidates(b).candidates.map((c) => c.id)).toEqual([id]);

    forget(a, id, "user");
    const second = tmp();
    exportMem(a, second);
    const r = importMem(b, cfgOf(b), second);
    expect(r.forgetRequests).toBe(1);
    expect(listInbox(b)).toMatchObject([{ kind: "forget", id, via: "import" }]);
    expect(loadCandidates(b).candidates.map((c) => c.id)).toEqual([id]); // nothing deleted without the user
  });

  it("matches tombstones for foreign ids through the recorded source ref", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    importMem(ctx, cfgOf(ctx), join(FIX, "sample.mem"));
    const dir = tmp();
    cpSync(join(FIX, "sample.mem"), dir, { recursive: true });
    const t = join(dir, "audit", "tombstones.jsonl");
    writeFileSync(
      t,
      `${readFileSync(t, "utf8")}${JSON.stringify({ actor: "user", deletedAt: "2026-01-01T00:00:00Z", derived: {}, id: "tomb_2", op: "delete", targetID: "ep_0001", targetKind: "episode" })}\n`,
    );
    rehash(dir);
    expect(importMem(ctx, cfgOf(ctx), dir).forgetRequests).toBe(1);
  });

  it("parses every episode before queuing any forget requests", () => {
    const ctx = fakeHome();
    init(ctx);
    const id = addFact(ctx, "Keep this", { trust: "user-stated", by: "user", via: "cli" });
    const dir = tmp();
    cpSync(join(FIX, "sample.mem"), dir, { recursive: true });
    writeFileSync(
      join(dir, "audit", "tombstones.jsonl"),
      JSON.stringify({ op: "delete", targetKind: "episode", targetID: `ep_${id}` }),
    );
    writeFileSync(join(dir, "items", "episode.jsonl"), "{");
    rehash(dir);
    expect(() => importMem(ctx, cfgOf(ctx), dir)).toThrow();
    expect(listInbox(ctx)).toEqual([]);
  });

  it("never imports an episode the same bundle tombstones (no resurrection)", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    const dir = tmp();
    cpSync(join(FIX, "sample.mem"), dir, { recursive: true });
    const t = join(dir, "audit", "tombstones.jsonl");
    writeFileSync(
      t,
      `${readFileSync(t, "utf8")}${JSON.stringify({ actor: "user", deletedAt: "2026-01-01T00:00:00Z", derived: {}, id: "tomb_2", op: "delete", targetID: "ep_0002", targetKind: "episode" })}\n`,
    );
    rehash(dir);
    const r = importMem(ctx, cfgOf(ctx), dir);
    expect(r).toMatchObject({ episodes: 1, accepted: 1 });
    expect(loadCandidates(ctx).candidates.map((c) => c.text)).toEqual(["Project Vermilion launches on Pi Day 2027."]);
  });

  it("quarantines episodes from web, document or tool sources as external", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    const dir = tmp();
    cpSync(join(FIX, "sample.mem"), dir, { recursive: true });
    const ep = join(dir, "items", "episode.jsonl");
    writeFileSync(ep, readFileSync(ep, "utf8").replaceAll('"sourceType":"note"', '"sourceType":"web"'));
    rehash(dir);
    const r = importMem(ctx, cfgOf(ctx), dir);
    expect(r).toMatchObject({ accepted: 0, quarantined: 2 });
    expect(listInbox(ctx).every((i) => i.reasons.includes("trust:external"))).toBe(true);
  });

  it("rejects a tampered, escaping or symlinked bundle before changing anything", () => {
    const cases: [string, (dir: string) => void][] = [
      [
        "missing byte count",
        (d) => {
          const path = join(d, "manifest.json");
          const manifest = JSON.parse(readFileSync(path, "utf8"));
          delete manifest.files[0].bytes;
          writeFileSync(path, JSON.stringify(manifest));
        },
      ],
      ["tampered", (d) => writeFileSync(join(d, "items", "episode.jsonl"), "{}\n", { flag: "a" })],
      [
        "tampered, same size",
        (d) => {
          const p = join(d, "items", "episode.jsonl");
          writeFileSync(p, readFileSync(p, "utf8").replace("Vermilion", "Vermilian"));
        },
      ],
      [
        "escaping",
        (d) => {
          const m = JSON.parse(readFileSync(join(d, "manifest.json"), "utf8"));
          m.files[0].path = "../../etc/passwd";
          writeFileSync(join(d, "manifest.json"), JSON.stringify(m));
        },
      ],
      [
        "symlink",
        (d) => {
          const p = join(d, "items", "entity.jsonl");
          const target = join(mkdtempSync(join(tmpdir(), "memplane-out-")), "x.jsonl");
          writeFileSync(target, readFileSync(p));
          rmSync(p);
          symlinkSync(target, p);
        },
      ],
      [
        "symlinked manifest.json",
        (d) => {
          const p = join(d, "manifest.json");
          const target = join(mkdtempSync(join(tmpdir(), "memplane-out-")), "manifest.json");
          writeFileSync(target, readFileSync(p));
          rmSync(p);
          symlinkSync(target, p);
        },
      ],
      [
        "symlinked CHECKSUMS",
        (d) => {
          const p = join(d, "CHECKSUMS");
          const target = join(mkdtempSync(join(tmpdir(), "memplane-out-")), "CHECKSUMS");
          writeFileSync(target, readFileSync(p));
          rmSync(p);
          symlinkSync(target, p);
        },
      ],
      [
        "missing CHECKSUMS when bundleDigest is present",
        (d) => {
          const m = JSON.parse(readFileSync(join(d, "manifest.json"), "utf8"));
          m.bundleDigest = sha(readFileSync(join(d, "CHECKSUMS")));
          writeFileSync(join(d, "manifest.json"), JSON.stringify(m));
          rmSync(join(d, "CHECKSUMS"));
        },
      ],
    ];
    for (const [name, damage] of cases) {
      const ctx = fakeHome({ agents: ["claude-code"] });
      init(ctx);
      const dir = tmp();
      cpSync(join(FIX, "sample.mem"), dir, { recursive: true });
      damage(dir);
      expect(() => importMem(ctx, cfgOf(ctx), dir), name).toThrow(/bundle/i);
      expect(loadCandidates(ctx).candidates, name).toHaveLength(0);
      expect(listInbox(ctx), name).toHaveLength(0);
    }
  });
});

/** Recompute CHECKSUMS and manifest digests after a deliberate edit (simulates a well-formed foreign bundle). */
function rehash(dir: string) {
  const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  for (const f of m.files) {
    const b = readFileSync(join(dir, f.path));
    f.sha256 = sha(b);
    f.bytes = b.length;
  }
  const lines = [...m.files].sort((a, b) => (a.path < b.path ? -1 : 1)).map((f) => `${f.sha256}  ${f.path}\n`);
  writeFileSync(join(dir, "CHECKSUMS"), lines.join(""));
  delete m.bundleDigest;
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(m));
}

describe("review phase 2 round 1", () => {
  const cfgOf = (ctx: ReturnType<typeof fakeHome>) => loadConfig(paths(ctx).config, ctx.home);

  it("never resurrects a forgotten fact from a .mem bundle (invariant 6)", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    const id = addFact(ctx, "Likes tabs over spaces", { trust: "user-stated", by: "user", via: "cli" });
    const dir = tmp();
    exportMem(ctx, dir);
    forget(ctx, id, "user");
    const r = importMem(ctx, cfgOf(ctx), dir);
    expect(r).toMatchObject({ accepted: 0, quarantined: 0, tombstoned: 1 });
    expect(loadCandidates(ctx).candidates.some((c) => c.text === "Likes tabs over spaces")).toBe(false);
    expect(listInbox(ctx)).toHaveLength(0);
  });

  it("keeps a quarantined project-scoped episode's scope through approval", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    addFact(ctx, "Deploy myapi with make deploy", {
      trust: "user-stated",
      by: "user",
      via: "cli",
      scope: "project:myapi",
    });
    const dir = tmp();
    exportMem(ctx, dir);
    const other = fakeHome({ agents: ["claude-code"] });
    init(other);
    const ep = join(dir, "items", "episode.jsonl");
    writeFileSync(ep, readFileSync(ep, "utf8").replace('"sourceType":"memplane"', '"sourceType":"web"'));
    rehash(dir);
    importMem(other, cfgOf(other), dir);
    const [item] = listInbox(other);
    expect(item.scope).toBe("project:myapi");
  });

  it("rejects a malformed manifest entry as an invalid bundle, and export into a file clearly", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    const dir = tmp();
    cpSync(join(FIX, "sample.mem"), dir, { recursive: true });
    const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    m.files.push(null);
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(m));
    expect(() => importMem(ctx, cfgOf(ctx), dir)).toThrow(/Invalid \.mem bundle/);
    const file = join(dir, "manifest.json");
    expect(() => exportMem(ctx, file)).toThrow(/not a directory/);
  });

  it("commits what it imports", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    importMem(ctx, cfgOf(ctx), join(FIX, "sample.mem"));
    expect(execFileSync("git", ["-C", ctx.store, "status", "--porcelain"], { encoding: "utf8" })).toBe("");
  });
});

it("keeps key-shaped import metadata out of committed files", () => {
  const ctx = fakeHome();
  init(ctx);
  const dir = tmp();
  cpSync(join(FIX, "sample.mem"), dir, { recursive: true });
  const ep = join(dir, "items", "episode.jsonl");
  writeFileSync(
    ep,
    readFileSync(ep, "utf8").replace("ep_0001", AWS).replace('"categories":[]', `"categories":["${AWS}"]`),
  );
  rehash(dir);
  importMem(ctx, loadConfig(paths(ctx).config, ctx.home), dir);
  expect(readFileSync(paths(ctx).ledger, "utf8")).not.toContain(AWS);
  expect(loadCandidates(ctx).candidates.flatMap((c) => c.tags)).not.toContain(AWS.toLowerCase());
});
