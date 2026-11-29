import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { projectAdd } from "../src/projects.js";
import { addFact, init, loadCandidates } from "../src/store.js";
import { runSync } from "../src/sync/run.js";
import { fakeHome } from "./helpers.js";

const g = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
const read = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : "");

function setup() {
  const ctx = fakeHome({ agents: ["cursor"] });
  init(ctx);
  const repo = join(ctx.home, "code", "web");
  mkdirSync(repo, { recursive: true });
  g(repo, "init", "-q");
  projectAdd(ctx, "web", repo);
  addFact(ctx, "Uses pnpm, never npm", { trust: "user-stated", by: "user", via: "cli" });
  addFact(ctx, "Web app uses Astro 6", { trust: "user-stated", by: "user", via: "cli", scope: "project:web" });
  addFact(ctx, "Other project fact", { trust: "user-stated", by: "user", via: "cli", scope: "project:other" });
  return { ctx, repo, rule: join(repo, ".cursor", "rules", "memplane.mdc") };
}

describe("Cursor rules adapter (project-level)", () => {
  it("writes .cursor/rules/memplane.mdc with alwaysApply frontmatter, global + this project's facts", () => {
    const { ctx, rule } = setup();
    runSync(ctx);
    const r = read(rule);
    expect(r.startsWith('---\ndescription: "memplane: the user\'s shared memory"\nalwaysApply: true\n---\n\n')).toBe(
      true,
    );
    expect(r).toContain("- Uses pnpm, never npm");
    expect(r).toContain("- Web app uses Astro 6");
    expect(r).not.toContain("Other project fact");
    runSync(ctx);
    expect(read(rule)).toBe(r);
  });

  it("matches the golden file and keeps a user's frontmatter edits", () => {
    const { ctx, rule } = setup();
    mkdirSync(join(rule, ".."), { recursive: true });
    const golden = readFileSync(join(import.meta.dirname, "fixtures", "cursor", "memplane.mdc"), "utf8");
    const edited = golden.replace("alwaysApply: true", "alwaysApply: true\nglobs: src/**");
    writeFileSync(rule, edited);
    runSync(ctx);
    expect(
      read(rule).startsWith(
        '---\ndescription: "memplane: the user\'s shared memory"\nalwaysApply: true\nglobs: src/**\n---\n',
      ),
    ).toBe(true);
    expect(read(rule)).toContain("- Web app uses Astro 6");
  });

  it("keeps the rule file out of git and harvests edits as project facts", () => {
    const { ctx, repo, rule } = setup();
    runSync(ctx);
    expect(g(repo, "status", "--porcelain")).toBe("");
    writeFileSync(rule, read(rule).replace("<!-- memplane:end -->", "- Deploys to Netlify\n<!-- memplane:end -->"));
    runSync(ctx);
    expect(loadCandidates(ctx).candidates.find((c) => c.text === "Deploys to Netlify")?.state.scope).toBe(
      "project:web",
    );
  });

  it("writes nothing without a configured project", () => {
    const ctx = fakeHome({ agents: ["cursor"] });
    init(ctx);
    addFact(ctx, "Uses pnpm", { trust: "user-stated", by: "user", via: "cli" });
    const r = runSync(ctx);
    expect(r.reports.filter((x) => x.target === "cursor")).toEqual([]);
  });
});
