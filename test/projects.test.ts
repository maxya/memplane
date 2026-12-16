import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { doctor } from "../src/doctor.js";
import { paths } from "../src/paths.js";
import { guardProjectFile, normalizeRemote, projectAdd, scopeForDir } from "../src/projects.js";
import { addFact, init, listInbox, loadCandidates, resolveInbox } from "../src/store.js";
import { assertStoreRoot } from "../src/sync/git.js";
import { runSync } from "../src/sync/run.js";
import { fakeHome, files } from "./helpers.js";

const g = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
const read = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : "");

function withProject() {
  const ctx = fakeHome({ agents: ["claude-code"] });
  init(ctx);
  const repo = join(ctx.home, "code", "myapi");
  mkdirSync(join(repo, "src"), { recursive: true });
  g(repo, "init", "-q");
  g(repo, "remote", "add", "origin", "git@github.com:sam/myapi.git");
  writeFileSync(join(repo, "CLAUDE.md"), "# Team rules\n\n- Run make test\n");
  g(repo, "add", "-A");
  g(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init");
  projectAdd(ctx, "myapi", repo);
  addFact(ctx, "Uses pnpm, never npm", { trust: "user-stated", by: "user", via: "cli" });
  addFact(ctx, "Deploy myapi with make deploy", {
    trust: "user-stated",
    by: "user",
    via: "cli",
    scope: "project:myapi",
  });
  return { ctx, repo, local: join(realpathSync.native(repo), "CLAUDE.local.md") };
}

describe("git remotes", () => {
  it("normalizes the common URL shapes to host/owner/repo", () => {
    for (const u of [
      "git@github.com:sam/myapi.git",
      "https://user:p@ss@github.com/sam/myapi.git?auth=example#fragment",
      "https://github.com/sam/myapi.git",
      "https://user:token@github.com/sam/myapi",
      "ssh://git@github.com/sam/myapi.git/",
      "GitHub.com/sam/myapi",
    ])
      expect(normalizeRemote(u), u).toBe("github.com/sam/myapi");
  });
});

describe("project scopes", () => {
  it("records the project's path and remote, and finds it from any directory inside it", () => {
    const { ctx, repo } = withProject();
    const cfg = loadConfig(paths(ctx).config, ctx.home);
    expect(cfg.projects.myapi).toEqual({ path: realpathSync.native(repo), remote: "github.com/sam/myapi" });
    expect(scopeForDir(ctx, join(repo, "src"))).toBe("project:myapi");
    expect(scopeForDir(ctx, ctx.home)).toBeNull();
  });

  it("uses the most specific project root and rejects duplicate roots", () => {
    const { ctx, repo } = withProject();
    const nested = join(repo, "src");
    g(nested, "init", "-q");
    projectAdd(ctx, "nested", nested);
    expect(scopeForDir(ctx, nested)).toBe("project:nested");
    expect(() => projectAdd(ctx, "duplicate", nested)).toThrow(/already registered/);
  });

  it("finds the project from a different clone of the same remote", () => {
    const { ctx } = withProject();
    const clone = join(ctx.home, "elsewhere", "myapi-2");
    mkdirSync(clone, { recursive: true });
    g(clone, "init", "-q");
    g(clone, "remote", "add", "origin", "https://github.com/sam/myapi");
    expect(scopeForDir(ctx, clone)).toBe("project:myapi");
  });

  it("projects project facts only into the project's CLAUDE.local.md, and global facts only into ~/.claude/CLAUDE.md", () => {
    const { ctx, repo, local } = withProject();
    runSync(ctx);
    expect(read(files(ctx).claude)).toContain("Uses pnpm");
    expect(read(files(ctx).claude)).not.toContain("make deploy");
    expect(read(local)).toContain("- Deploy myapi with make deploy");
    expect(read(local)).not.toContain("pnpm");
    expect(read(join(repo, "CLAUDE.md"))).toBe("# Team rules\n\n- Run make test\n"); // the team file is untouched
  });

  it("keeps the personal file out of git through .git/info/exclude, never .gitignore", () => {
    const { ctx, repo } = withProject();
    runSync(ctx);
    expect(g(repo, "status", "--porcelain")).toBe("");
    expect(readFileSync(join(repo, ".git", "info", "exclude"), "utf8")).toContain("/CLAUDE.local.md");
    expect(existsSync(join(repo, ".gitignore"))).toBe(false);
  });

  it("refuses to write a project file git already tracks", () => {
    const { ctx, repo, local } = withProject();
    writeFileSync(local, "committed by the team\n");
    g(repo, "add", "CLAUDE.local.md");
    g(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "oops");
    const r = runSync(ctx);
    expect(read(local)).toBe("committed by the team\n");
    expect(r.reports.find((x) => x.file === local)?.skipped).toMatch(/tracked by git/);
    expect(doctor(ctx).some((c) => !c.ok && /tracked by git/.test(c.label))).toBe(true);
  });

  it("harvests an edit inside the project block as a project-scoped fact", () => {
    const { ctx, local } = withProject();
    runSync(ctx);
    writeFileSync(
      local,
      read(local).replace("<!-- memplane:end -->", "- Staging is at staging.internal\n<!-- memplane:end -->"),
    );
    runSync(ctx);
    const c = loadCandidates(ctx).candidates.find((x) => x.text === "Staging is at staging.internal");
    expect(c?.state.scope).toBe("project:myapi");
    expect(read(files(ctx).claude)).not.toContain("staging.internal");
  });

  it("keeps project scope when a quarantined project edit is approved from the inbox", () => {
    const { ctx, local } = withProject();
    runSync(ctx);
    writeFileSync(
      local,
      read(local).replace(
        "<!-- memplane:end -->",
        "- Staging dashboard is at https://staging.myapi.internal\n<!-- memplane:end -->",
      ),
    );
    runSync(ctx);
    const [item] = listInbox(ctx);
    expect(item?.scope).toBe("project:myapi");
    resolveInbox(ctx, item.cid, true);
    runSync(ctx);
    const c = loadCandidates(ctx).candidates.find((x) => x.text.includes("staging.myapi.internal"));
    expect(c?.state.scope).toBe("project:myapi");
    expect(read(files(ctx).claude)).not.toContain("staging.myapi.internal");
  });

  it("dry run writes neither the project file nor the exclude entry", () => {
    const { ctx, repo, local } = withProject();
    const r = runSync(ctx, { dryRun: true });
    expect(r.reports.find((x) => x.file === local)?.changed).toBe(true);
    expect(existsSync(local)).toBe(false);
    expect(read(join(repo, ".git", "info", "exclude"))).not.toContain("CLAUDE.local.md");
  });

  it("skips a project whose path is gone, and rejects bad slugs", () => {
    const { ctx } = withProject();
    const cfgPath = paths(ctx).config;
    writeFileSync(cfgPath, `${readFileSync(cfgPath, "utf8")}\n[projects.gone]\npath = "~/nowhere"\n`);
    expect(() => runSync(ctx)).not.toThrow();
    expect(() => projectAdd(ctx, "../evil", ctx.home)).toThrow(/slug/);
  });

  it("handles dotted project slugs in memplane.toml without nesting tables", () => {
    const ctx = fakeHome({ agents: ["claude-code"] });
    init(ctx);
    const repo = join(ctx.home, "code", "my.app");
    mkdirSync(repo, { recursive: true });
    g(repo, "init", "-q");
    projectAdd(ctx, "my.app", repo);
    const cfg = loadConfig(paths(ctx).config, ctx.home);
    expect(cfg.projects["my.app"]).toEqual({ path: realpathSync.native(repo), remote: undefined });
    expect(scopeForDir(ctx, repo)).toBe("project:my.app");
  });
});

describe("git guard and symlinks", () => {
  it("accepts the Git root without accepting a nested directory", () => {
    const { repo } = withProject();
    expect(() => assertStoreRoot(repo)).not.toThrow();
    expect(() => assertStoreRoot(join(repo, "src"))).toThrow(/must have its own Git repository/);
  });

  it.skipIf(process.platform === "win32")("refuses a project file reached through a committed symlinked folder", () => {
    const { ctx, repo } = withProject();
    const outside = join(ctx.home, "outside");
    mkdirSync(join(outside, "rules"), { recursive: true });
    symlinkSync(outside, join(repo, ".cursor"));
    g(repo, "add", ".cursor");
    g(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "symlink");
    const file = join(repo, ".cursor", "rules", "memplane.mdc");
    const r = guardProjectFile(file, false, repo);
    expect(r.ok).toBe(false);
    expect(read(join(repo, ".git", "info", "exclude"))).not.toContain("memplane.mdc");
  });
});
