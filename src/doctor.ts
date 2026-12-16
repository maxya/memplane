import { existsSync } from "node:fs";
import { ADAPTERS } from "./adapters/agents.js";
import { loadConfig, targetConfig } from "./config.js";
import { type Ctx, paths } from "./paths.js";
import { guardProjectFile } from "./projects.js";
import { isInitialized, listInbox } from "./store.js";
import { gitVersion } from "./sync/git.js";

export interface Check {
  ok: boolean;
  label: string;
  detail?: string;
}

export function doctor(ctx: Ctx): Check[] {
  const checks: Check[] = [];
  const [major, minor] = process.versions.node.split(".").map(Number);
  const supported = major > 22 || (major === 22 && minor >= 13);
  checks.push({
    ok: supported,
    label: `Node ${process.versions.node}`,
    detail: supported ? undefined : "Node 22.13+ required",
  });

  const gv = gitVersion();
  const gitOk = !!gv && (gv[0] > 2 || (gv[0] === 2 && gv[1] >= 32));
  checks.push({
    ok: gitOk,
    label: gv ? `git ${gv.join(".")}` : "git not found",
    detail: gitOk ? undefined : "git 2.32+ required (commit --trailer)",
  });

  const init = isInitialized(ctx);
  checks.push({ ok: init, label: `store at ${ctx.store}`, detail: init ? undefined : "run `memplane init`" });
  if (!init) return checks;

  const cfg = loadConfig(paths(ctx).config, ctx.home);
  for (const a of ADAPTERS) {
    const t = targetConfig(cfg, a.name);
    if (!t.enabled) {
      checks.push({ ok: true, label: `${a.name}: disabled` });
      continue;
    }
    const found = a.detect(ctx.home, t);
    const files = a.files(ctx.home, t).map((f) => `${f.path}${existsSync(f.path) ? "" : " (will be created)"}`);
    checks.push({
      ok: true,
      label: `${a.name}: ${found ? "detected" : "not installed, skipped"}`,
      detail: found ? files.join("; ") : undefined,
    });
    const sources = found ? (a.sources?.(ctx.home, t) ?? []) : [];
    if (sources.length)
      checks.push({
        ok: true,
        label: `${a.name}: reads (never writes) ${sources.length} source file(s)`,
        detail: sources.map((s) => s.path).join("; "),
      });
    for (const w of a.diagnose?.(ctx.home, t, (n) => targetConfig(cfg, n).enabled) ?? [])
      checks.push({ ok: w.startsWith("!"), label: w.replace(/^!/, "") });
  }
  for (const [slug, p] of Object.entries(cfg.projects)) {
    const there = !!p.path && existsSync(p.path);
    checks.push({
      ok: there,
      label: `project ${slug}: ${p.path ?? "(no path)"}${p.remote ? ` (${p.remote})` : ""}`,
      detail: there ? undefined : "path not found; its project files are skipped",
    });
    if (!there || !p.path) continue;
    for (const a of ADAPTERS) {
      const t = targetConfig(cfg, a.name);
      if (!t.enabled || !a.detect(ctx.home, t)) continue;
      for (const f of a.projectFiles?.(p.path, t) ?? []) {
        const g = guardProjectFile(f.path, true, p.path);
        checks.push(
          g.ok
            ? { ok: true, label: `${a.name}: project ${slug} -> ${f.path}`, detail: g.note }
            : { ok: false, label: g.reason },
        );
      }
    }
  }
  const pending = listInbox(ctx).length;
  checks.push({
    ok: pending === 0,
    label: `inbox: ${pending} pending`,
    detail: pending ? "review with `memplane inbox`" : undefined,
  });
  return checks;
}
