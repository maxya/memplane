import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findSecrets, redact } from "../src/core/secrets.js";
import { openIndex } from "../src/index/build.js";
import { addFact, enqueue, init, listInbox, loadCandidates, resolveInbox } from "../src/store.js";
import { runSync } from "../src/sync/run.js";
import { fakeHome, files } from "./helpers.js";

// Test-only fake credentials, assembled at runtime so this file itself never contains a key-shaped string.
const AWS = ["AKIA", "IOSFODNN7", "EXAMPLE"].join("");
const GH = `ghp_${"aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3z5A".slice(0, 36)}`;
const PEM = ["-----BEGIN OPENSSH", "PRIVATE KEY-----"].join(" ");
const B64 = "q8Zr2Lw9XvT4mNp7Ks1Jd6Hf3Gb0Yc5Ue8Ri";

describe("secret detectors (pure)", () => {
  it("finds key-shaped strings", () => {
    expect(findSecrets(`aws key ${AWS} here`).map((s) => s.kind)).toEqual(["aws-access-key"]);
    expect(findSecrets(`token ${GH}`).map((s) => s.kind)).toEqual(["github-token"]);
    expect(findSecrets(`${PEM}\nabc`).map((s) => s.kind)).toEqual(["private-key"]);
    expect(findSecrets(`blob ${B64}`).map((s) => s.kind)).toEqual(["high-entropy"]);
  });

  it("ignores ordinary long strings: hex hashes, fact ids, paths, words", () => {
    expect(findSecrets("commit 4fd509e4e089fb140008b8e7226ca1e5c9cbc2f7 fixed it")).toEqual([]);
    expect(findSecrets("see ^m01jdx4k2q8w7c5b3n0p9r6t2v")).toEqual([]);
    expect(findSecrets("/home/sam/code/my-very-long-project-name/src/components")).toEqual([]);
    expect(findSecrets("Pneumonoultramicroscopicsilicovolcanoconiosis is long")).toEqual([]);
  });

  it("redacts without revealing the secret", () => {
    const r = redact(`use ${AWS} for the bucket`);
    expect(r).not.toContain(AWS);
    expect(r).not.toContain(AWS.slice(4, 12));
    expect(r).toContain("use ");
    expect(r).toContain("[redacted aws-access-key]");
  });
});

const gitAll = (repo: string) =>
  execFileSync("git", ["-C", repo, "log", "-p", "--all", "--format=%B"], { encoding: "utf8" });

describe("pre-commit secret scan", () => {
  it("keeps a user-typed secret out of git and out of agents, and parks it in the inbox redacted", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    addFact(ctx, `Deploy bucket key is ${AWS}`, { trust: "user-stated", by: "user", via: "cli" });
    addFact(ctx, "Uses pnpm", { trust: "user-stated", by: "user", via: "cli" });
    runSync(ctx);

    expect(gitAll(ctx.store)).not.toContain(AWS);
    expect(readFileSync(files(ctx).claude, "utf8")).not.toContain(AWS);
    expect(readFileSync(files(ctx).claude, "utf8")).toContain("Uses pnpm");
    expect(loadCandidates(ctx).candidates.map((c) => c.text)).toEqual(["Uses pnpm"]);
    const inbox = listInbox(ctx);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ kind: "fact", secret: true, reasons: ["secret:aws-access-key"] });
    expect(JSON.stringify(inbox)).not.toContain(AWS);
    const tracked = execFileSync("git", ["-C", ctx.store, "ls-files"], { encoding: "utf8" });
    expect(tracked).not.toContain("quarantine");
  });

  it("redacts a harvested secret that screening sent to the inbox before it is committed", () => {
    const ctx = fakeHome({ agents: ["hermes"] });
    init(ctx);
    writeFileSync(files(ctx).hermesMemory, `Server deploy token ${GH}\n§\nServer runs Debian 13`);
    runSync(ctx);
    expect(gitAll(ctx.store)).not.toContain(GH);
    const inbox = listInbox(ctx);
    expect(inbox).toHaveLength(1);
    expect(inbox[0].reasons).toContain("secret:github-token");
    expect(inbox[0].text).not.toContain(GH);
    expect(loadCandidates(ctx).candidates.map((c) => c.text)).toEqual(["Server runs Debian 13"]);
  });

  it("refuses to approve a secret, and rejecting deletes the parked copy", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    addFact(ctx, `Key ${AWS}`, { trust: "user-stated", by: "user", via: "cli" });
    runSync(ctx);
    const [item] = listInbox(ctx);
    expect(() => resolveInbox(ctx, item.cid, true)).toThrow(/secret/);
    const parked = join(ctx.store, ".memplane", "quarantine", "secrets.jsonl");
    expect(readFileSync(parked, "utf8")).toContain(AWS);
    resolveInbox(ctx, item.cid, false);
    expect(listInbox(ctx)).toHaveLength(0);
    expect(existsSync(parked) ? readFileSync(parked, "utf8") : "").not.toContain(AWS);
  });

  it("adds the quarantine folder to .gitignore of a store created before this feature", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    const gi = join(ctx.store, ".gitignore");
    writeFileSync(gi, ".memplane/index.sqlite*\n.memplane/sync.lock\n.memplane/state/\n");
    addFact(ctx, `Key ${AWS}`, { trust: "user-stated", by: "user", via: "cli" });
    runSync(ctx);
    expect(gitAll(ctx.store)).not.toContain(AWS);
    expect(readFileSync(gi, "utf8")).toContain(".memplane/quarantine/");
  });
});

describe("inbox never holds a plaintext secret", () => {
  it("redacts at enqueue time, before any commit", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    const inboxFile = join(ctx.store, "inbox", "pending.jsonl");
    enqueue(ctx, { kind: "fact", text: `my token ${GH}`, by: "agent:x", via: "mcp", reasons: ["x"] });
    expect(readFileSync(inboxFile, "utf8")).not.toContain(GH);
    expect(listInbox(ctx)[0].secret).toBe(true);
  });
});

describe("false positives", () => {
  it("approve --not-a-secret restores the text, allows its hash, and the scanner leaves it alone", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    const text = `Build cache key prefix is ${B64}`;
    addFact(ctx, text, { trust: "user-stated", by: "user", via: "cli", file: "environment.md" });
    runSync(ctx);
    const [item] = listInbox(ctx);
    expect(item.secret).toBe(true);
    resolveInbox(ctx, item.cid, true, { notASecret: true });
    expect(listInbox(ctx)).toHaveLength(0);
    expect(loadCandidates(ctx).candidates.map((c) => c.text)).toEqual([text]);
    runSync(ctx);
    expect(listInbox(ctx)).toHaveLength(0);
    expect(readFileSync(files(ctx).claude, "utf8")).toContain(text);
    const allow = readFileSync(join(ctx.store, ".memplane", "secret-allow.jsonl"), "utf8");
    expect(allow).not.toContain(B64); // hashes only
    expect(gitAll(ctx.store)).toContain(text); // the user said it is not a secret: it is committed like any fact
  });
});

describe("cleared texts", () => {
  it("are accepted when an agent has the same text; a different text with the same token is still caught", () => {
    const ctx = fakeHome({ agents: ["claude-code", "openclaw"] });
    init(ctx);
    const text = `Build cache key prefix is ${B64}`;
    addFact(ctx, text, { trust: "user-stated", by: "user", via: "cli", file: "environment.md" });
    runSync(ctx);
    resolveInbox(ctx, listInbox(ctx)[0].cid, true, { notASecret: true });
    // The user's own OpenClaw MEMORY.md (outside our block) holds the exact cleared text and a variant.
    writeFileSync(files(ctx).openclawMemory, `# MEMORY.md\n\n- ${text}\n- Old ${text}\n`);
    runSync(ctx);
    const inbox = listInbox(ctx);
    expect(inbox).toHaveLength(1);
    expect(inbox[0].secret).toBe(true);
    expect(inbox[0].text).toContain("Old Build cache key prefix");
    expect(loadCandidates(ctx).candidates.map((c) => c.text)).toEqual([text]);
  });
});

describe("allow list robustness", () => {
  it("skips a corrupt line instead of failing every sync (fail safe: the text counts as a secret again)", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    writeFileSync(join(ctx.store, ".memplane", "secret-allow.jsonl"), '<<<<<<< HEAD\n{"hash":"abc\n');
    addFact(ctx, `Key ${AWS}`, { trust: "user-stated", by: "user", via: "cli" });
    expect(() => runSync(ctx)).not.toThrow();
    expect(listInbox(ctx)[0].secret).toBe(true);
  });

  it("never exposes a secret through the search index before sync runs", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    addFact(ctx, `Deploy bucket key is ${AWS}`, { trust: "user-stated", by: "user", via: "cli" });
    addFact(ctx, "Deploy bucket is in us-east-1", { trust: "user-stated", by: "user", via: "cli" });
    const idx = openIndex(ctx, ":memory:");
    try {
      const hits = idx.search("Deploy bucket");
      expect(hits.map((h) => h.text)).toEqual(["Deploy bucket is in us-east-1"]);
    } finally {
      idx.close();
    }
  });
});
