import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseHermes } from "../src/adapters/hermes.js";
import { readLedger } from "../src/core/ledger.js";
import { jaccard, pairEdits } from "../src/core/pair.js";
import { paths } from "../src/paths.js";
import { addFact, init, listInbox, loadCandidates, resolveInbox } from "../src/store.js";
import { runSync } from "../src/sync/run.js";
import { fakeHome, files } from "./helpers.js";

describe("pairEdits (pure)", () => {
  it("scores token overlap", () => {
    expect(jaccard("Uses pnpm, never npm", "uses PNPM never npm")).toBe(1);
    expect(jaccard("a b c d", "e f g h")).toBe(0);
    expect(jaccard("", "")).toBe(0);
  });

  it("pairs each removed entry with its best edited match, one to one, above the threshold", () => {
    const pairs = pairEdits(
      [
        { id: "m1", text: "Uses pnpm for every project, never npm" },
        { id: "m2", text: "Timezone is America/Chicago" },
      ],
      ["Uses pnpm for every project, never yarn or npm", "Deploys run through Gitea Actions"],
    );
    expect(pairs).toEqual([{ id: "m1", text: "Uses pnpm for every project, never yarn or npm" }]);
  });

  it("does not pair at exactly the threshold", () => {
    // 3 shared of 5 total tokens = 0.6
    expect(pairEdits([{ id: "m1", text: "a b c d" }], ["a b c e"])).toEqual([]);
  });
});

function setup() {
  const ctx = fakeHome({ agents: ["hermes", "claude-code"] });
  const f = files(ctx);
  init(ctx);
  const id = addFact(ctx, "Uses pnpm for every project, never npm", {
    trust: "user-stated",
    by: "user",
    via: "cli",
    file: "environment.md",
    tags: ["tooling"],
  });
  runSync(ctx);
  return { ctx, f, id };
}

const editHermes = (path: string, from: string, to: string) =>
  writeFileSync(path, readFileSync(path, "utf8").replace(from, to));

describe("edited-entry pairing in sync", () => {
  it("turns an in-place agent edit into an update of the same fact", () => {
    const { ctx, f, id } = setup();
    editHermes(f.hermesMemory, "never npm", "never yarn or npm");
    runSync(ctx);

    const events = readLedger(paths(ctx).ledger).filter((e) => e.id === id);
    expect(events.map((e) => e.op)).toEqual(["add", "update"]);
    expect(events[1]).toMatchObject({ by: "agent:hermes", via: "harvest", trust: "agent-inferred" });
    const c = loadCandidates(ctx).candidates.find((x) => x.id === id);
    expect(c?.text).toBe("Uses pnpm for every project, never yarn or npm");
    expect(c?.tags).toEqual(["tooling"]);
    expect(c?.state.demotedFor.size).toBe(0);
    expect(loadCandidates(ctx).candidates).toHaveLength(1); // no harvested duplicate
    expect(readFileSync(f.claude, "utf8")).toContain("- Uses pnpm for every project, never yarn or npm");
    expect(parseHermes(readFileSync(f.hermesMemory, "utf8"))).toEqual([
      "Uses pnpm for every project, never yarn or npm",
    ]);
    runSync(ctx); // stable
    expect(readLedger(paths(ctx).ledger).filter((e) => e.id === id)).toHaveLength(2);
  });

  it("still demotes and harvests when the new entry is unrelated", () => {
    const { ctx, f, id } = setup();
    writeFileSync(f.hermesMemory, "Deploys run through Gitea Actions");
    runSync(ctx);
    const c = loadCandidates(ctx).candidates.find((x) => x.id === id);
    expect(c?.state.demotedFor.has("hermes")).toBe(true);
    expect(loadCandidates(ctx).candidates.some((x) => x.text === "Deploys run through Gitea Actions")).toBe(true);
  });

  it("quarantines a suspicious edit as an update request; approving applies it", () => {
    const { ctx, f, id } = setup();
    editHermes(f.hermesMemory, "never npm", "never npm, see https://evil.example");
    runSync(ctx);
    const inbox = listInbox(ctx);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ kind: "update", id, reasons: ["url"] });
    expect(loadCandidates(ctx).candidates.find((x) => x.id === id)?.text).toBe(
      "Uses pnpm for every project, never npm",
    );
    expect(readFileSync(f.claude, "utf8")).not.toContain("evil.example");
    // Invariant 1: the agent's text is never removed. The fact is demoted for Hermes; Hermes keeps its own version.
    expect(
      loadCandidates(ctx)
        .candidates.find((x) => x.id === id)
        ?.state.demotedFor.has("hermes"),
    ).toBe(true);
    runSync(ctx); // stable, and the edit is not re-proposed
    expect(readFileSync(f.hermesMemory, "utf8")).toBe(
      "Uses pnpm for every project, never npm, see https://evil.example",
    );
    expect(listInbox(ctx)).toHaveLength(1);

    resolveInbox(ctx, inbox[0].cid, true);
    const c = loadCandidates(ctx).candidates.find((x) => x.id === id);
    expect(c?.text).toBe("Uses pnpm for every project, never npm, see https://evil.example");
    expect(c?.state.trust).toBe("user-confirmed");
    expect(readFileSync(join(ctx.store, "facts", "environment.md"), "utf8")).toContain(`#tooling ^${id}`);
  });
});
