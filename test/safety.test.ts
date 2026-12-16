import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { END, spliceBlock, splitBlock } from "../src/adapters/block.js";
import { parseConfig } from "../src/config.js";
import { paths } from "../src/paths.js";
import { guardProjectFile } from "../src/projects.js";
import { addFact, enqueue, forget, init, listInbox, loadFacts, propose, resolveInbox } from "../src/store.js";
import { withLock } from "../src/sync/lock.js";
import { purgeFact } from "../src/sync/purge.js";
import { runSync } from "../src/sync/run.js";
import { fakeHome, files } from "./helpers.js";

const user = { trust: "user-stated", by: "user", via: "cli" } as const;
function setup() {
  const ctx = fakeHome({ agents: ["hermes"] });
  init(ctx);
  return ctx;
}
it("keeps quoted markers and orphan end markers separate from managed boundaries", () => {
  const content = `User note ${END}\n${END}\n`;
  const entries = [`Mentions ${END} inline`, "Still here"];
  const once = spliceBlock(content, entries);
  expect(splitBlock(once).inside).toEqual(entries);
  expect(spliceBlock(once, entries)).toBe(once);
});
it("removes forgotten multiline entries and rejects tagged re-imports", () => {
  const ctx = setup();
  writeFileSync(files(ctx).hermesMemory, "Likes\n dark mode");
  runSync(ctx);
  forget(ctx, loadFacts(ctx)[0].id, "user");
  runSync(ctx);
  expect(readFileSync(files(ctx).hermesMemory, "utf8")).toBe("");
  expect(propose(ctx, parseConfig("", ctx.home), "Likes dark mode #ui", { by: "agent:test", via: "mcp" }).status).toBe(
    "tombstoned",
  );
});
it("screens the same text that agents receive after tag removal", () => {
  const ctx = setup();
  expect(propose(ctx, parseConfig("", ctx.home), "system #notes prompt", { by: "agent:test", via: "mcp" }).status).toBe(
    "quarantined",
  );
});
it("keeps distinct secrets with identical redactions and retains originals after a failed approval", () => {
  const ctx = setup();
  const item = { kind: "fact", by: "user", via: "cli", reasons: [], file: "../bad.md" } as const;
  for (const digit of ["1", "2"]) enqueue(ctx, { ...item, reasons: [], text: `AKIA${digit.repeat(16)}` });
  const items = listInbox(ctx);
  expect(items).toHaveLength(2);
  for (let n = 0; n < 2; n++)
    expect(() => resolveInbox(ctx, items[0].cid, true, { notASecret: true })).toThrow(/Invalid fact file/);
});
it("never steals a long running writer's lock", () => {
  const lock = paths(setup()).lock;
  withLock(lock, () => {
    utimesSync(lock, 1, 1);
    expect(() => withLock(lock, () => {})).toThrow(/Another/);
  });
});
it("keeps unrelated ledger and tombstone metadata during a purge", () => {
  const ctx = setup();
  const id = addFact(ctx, "user", user);
  addFact(ctx, "Other fact", user);
  runSync(ctx);
  const ledger = readFileSync(paths(ctx).ledger, "utf8");
  purgeFact(ctx, id, { yes: true });
  expect(readFileSync(paths(ctx).ledger, "utf8")).toContain(ledger);
});
it("refuses project files that Git still exposes after a local exclude", () => {
  const ctx = setup();
  writeFileSync(join(ctx.store, ".gitignore"), "!CLAUDE.local.md\n", { flag: "a" });
  expect(guardProjectFile(join(ctx.store, "CLAUDE.local.md"), false, ctx.store).ok).toBe(false);
});
it.skipIf(process.platform === "win32")("refuses dangling project symlinks and linked fact folders", () => {
  const ctx = setup();
  const outside = join(ctx.home, "outside");
  const file = join(ctx.home, "CLAUDE.local.md");
  symlinkSync(outside, file);
  expect(guardProjectFile(file, false, ctx.home).ok).toBe(false);
  symlinkSync(ctx.home, join(paths(ctx).facts, "linked"));
  expect(() => addFact(ctx, "Private", { ...user, file: "linked/outside.md" })).toThrow(/symlink/);
  expect(existsSync(`${outside}.md`)).toBe(false);
});
it("previews portable memory without importing or committing", () => {
  const ctx = setup();
  const bundle = join(import.meta.dirname, "fixtures", "portable-memory", "sample.mem");
  const output = execFileSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", "import", "mem", bundle, "--dry-run"],
    { env: { ...process.env, HOME: ctx.home, MEMPLANE_HOME: ctx.store }, encoding: "utf8" },
  );
  expect(loadFacts(ctx)).toEqual([]);
  expect(output).toMatch(/dry run/);
});
it("restores missing inbox directories in a fresh clone", () => {
  const ctx = setup();
  const clone = { ...ctx, store: join(ctx.home, "clone") };
  execFileSync("git", ["clone", "-q", ctx.store, clone.store]);
  enqueue(clone, { kind: "forget", id: "m1234567890", by: "agent:test", via: "mcp", reasons: [] });
  expect(listInbox(clone)).toHaveLength(1);
});

it("refuses to initialize over unrelated user files", () => {
  const ctx = fakeHome();
  expect(() => init({ ...ctx, store: ctx.home })).toThrow(/empty/);
  expect(existsSync(join(ctx.home, ".git"))).toBe(false);
});
it("rejects unknown sync targets before committing changes", () => {
  const ctx = setup();
  addFact(ctx, "Pending", user);
  expect(() => runSync(ctx, { only: ["typo"] })).toThrow(/Unknown target/);
});
it("lists forgotten IDs without printing the removed text", () => {
  const ctx = setup();
  const id = addFact(ctx, "Old wording", user);
  forget(ctx, id, "user");
  const output = execFileSync(process.execPath, ["--import", "tsx", "src/cli.ts", "list", "--all"], {
    env: { ...process.env, HOME: ctx.home, MEMPLANE_HOME: ctx.store },
    encoding: "utf8",
  });
  expect(output).toContain(id);
  expect(output).not.toContain("Old wording");
});
it("fails closed when quarantine is exposed by an ignore override", () => {
  const ctx = setup();
  writeFileSync(join(ctx.store, ".gitignore"), "!.memplane/quarantine/\n", { flag: "a" });
  addFact(ctx, `AKIA${"3".repeat(16)}`, user);
  expect(() => runSync(ctx)).toThrow(/quarantine/);
  expect(execFileSync("git", ["-C", ctx.store, "ls-files", "--", ".memplane/quarantine"], { encoding: "utf8" })).toBe(
    "",
  );
});
it("refuses stale inbox proposals after forgetting", () => {
  const ctx = setup();
  const id = addFact(ctx, "Old text", user);
  const { cid } = enqueue(ctx, { kind: "fact", text: "Old text", by: "agent:test", via: "mcp", reasons: [] });
  forget(ctx, id, "user");
  expect(() => resolveInbox(ctx, cid, true)).toThrow(/forgotten/);
  expect(loadFacts(ctx)).toEqual([]);
});
