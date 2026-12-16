import "./quiet.js";
import { readFileSync } from "node:fs";
import { Command } from "commander";
import { loadConfig } from "./config.js";
import type { Priority } from "./core/ledger.js";
import { findSecrets } from "./core/secrets.js";
import { doctor } from "./doctor.js";
import { importChatGPT } from "./import.js";
import { openIndex } from "./index/build.js";
import { serve } from "./mcp/server.js";
import { exportMem, importMem } from "./mem.js";
import { defaultCtx, paths } from "./paths.js";
import { projectAdd, scopeForDir } from "./projects.js";
import { addFact, forget, init, isInitialized, listInbox, loadCandidates, resolveInbox, why } from "./store.js";
import { withLock } from "./sync/lock.js";
import { purgeFact } from "./sync/purge.js";
import { runSync } from "./sync/run.js";
import { startWatch } from "./sync/watch.js";
import { runInboxTui } from "./tui.js";
import { VERSION } from "./version.js";

const ctx = defaultCtx();
const program = new Command();

program.name("memplane").description("One memory, every agent, in git.").version(VERSION);

program
  .command("init")
  .description("create the memory store (a private git repo) at $MEMPLANE_HOME or ~/.memplane")
  .action(() => {
    const { created } = init(ctx);
    console.log(created ? `Created ${ctx.store}` : `Store already exists at ${ctx.store}`);
    console.log("Next: `memplane doctor`, then `memplane sync --dry-run`.");
  });

program
  .command("add")
  .description("add a fact you state (trust: user-stated)")
  .argument("<text...>", "the fact, one line")
  .option("-f, --file <name>", "fact file under facts/ (e.g. preferences.md)", "general.md")
  .option("-s, --scope <scope>", "global | project:<slug> | agent:<name>", "global")
  .option("-p, --priority <p>", "pin | high | normal | low", "normal")
  .option("-t, --tags <tags>", "comma-separated tags")
  .option("--here", "scope the fact to the project of the current directory (see `memplane project add`)")
  .action((words: string[], o: { file: string; scope: string; priority: Priority; tags?: string; here?: boolean }) => {
    if (!isInitialized(ctx)) return fail("No memplane store found. Run `memplane init` first.");
    if (o.here) {
      const s = scopeForDir(ctx, process.cwd());
      if (!s) return fail("This directory is not in a known project. Run `memplane project add <slug>` here first.");
      o.scope = s;
    }
    if (!/^(global|project:[\w.-]+|agent:[\w.-]+)$/.test(o.scope)) return fail(`Invalid scope "${o.scope}".`);
    if (!["pin", "high", "normal", "low"].includes(o.priority))
      return fail(`Invalid priority "${o.priority}": use pin, high, normal or low.`);
    const id = withLock(paths(ctx).lock, () =>
      addFact(ctx, words.join(" "), {
        trust: "user-stated",
        by: "user",
        via: "cli",
        file: o.file.endsWith(".md") ? o.file : `${o.file}.md`,
        scope: o.scope,
        priority: o.priority,
        tags: o.tags
          ?.split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      }),
    );
    console.log(id);
    if (findSecrets(words.join(" ")).length)
      console.error(
        "Warning: this looks like a secret. It will not be committed or sent to any agent: the next sync moves it to the inbox (redacted).",
      );
  });

program
  .command("list")
  .description("list facts")
  .option("--all", "include forgotten")
  .action((o: { all?: boolean }) => {
    const { candidates, states } = loadCandidates(ctx);
    if (o.all) for (const state of states.values()) if (state.forgotten) console.log(`${state.id}  [forgotten]`);
    for (const c of candidates) {
      if (c.state.forgotten) continue;
      console.log(
        `${c.id}  [${c.state.trust}${c.state.scope === "global" ? "" : `, ${c.state.scope}`}]  ${c.text}  (${c.file})`,
      );
    }
  });

program
  .command("search")
  .description("full-text search over facts")
  .argument("<query...>")
  .action((q: string[]) => {
    const idx = openIndex(ctx);
    for (const h of idx.search(q.join(" "), 20)) console.log(`${h.id}  ${h.text}`);
    idx.close();
  });

program
  .command("why")
  .description("show where a fact came from and every change to it")
  .argument("<id>")
  .action((id: string) => {
    const w = why(ctx, id);
    if (!w) return fail(`No fact ${id}`);
    console.log(JSON.stringify(w, null, 2));
  });

program
  .command("forget")
  .description("forget a fact everywhere (applied to every agent on the next sync)")
  .argument("<id>")
  .option("--purge", "also rewrite the store's git history so the text is gone from every commit (irreversible)")
  .option("--yes", "confirm --purge")
  .option("--filter-repo", "purge with git filter-repo (substring replacement) instead of the built-in rewrite")
  .action((id: string, o: { purge?: boolean; yes?: boolean; filterRepo?: boolean }) => {
    if (!isInitialized(ctx)) return fail("No memplane store found. Run `memplane init` first.");
    if (o.purge) {
      if (!o.yes) {
        console.error(
          "WARNING: --purge rewrites every commit in the store's git history. It cannot be undone, and copies on\n" +
            "remotes or other machines keep the old history until you force-push and re-clone.",
        );
      }
      const r = purgeFact(ctx, id, { yes: Boolean(o.yes), useFilterRepo: o.filterRepo });
      console.log(`Forgot and purged ${id} from history (${r.method}, ${r.commitsRewritten} commits rewritten).`);
      for (const w of r.warnings) console.log(`WARNING: ${w}`);
      console.log("Run `memplane sync` to remove it from every agent.");
      return;
    }
    const text = withLock(paths(ctx).lock, () => forget(ctx, id, "user"));
    if (text === null) return fail(`No fact ${id}`);
    console.log(`Forgot: ${text}\nRun \`memplane sync\` to remove it from every agent.`);
  });

program
  .command("sync")
  .description("harvest from and project into every enabled agent")
  .option("-n, --dry-run", "show what would change; write nothing")
  .option(
    "-t, --target <names...>",
    "only these targets (claude-code, codex, hermes, openclaw, gemini-cli, opencode, cursor)",
  )
  .action((o: { dryRun?: boolean; target?: string[] }) => {
    const r = runSync(ctx, { dryRun: o.dryRun, only: o.target });
    for (const t of r.reports) {
      if (t.source) {
        if (t.harvested)
          console.log(
            `${t.target.padEnd(12)} read     ${t.harvested} harvested${t.quarantined ? `, ${t.quarantined} quarantined` : ""}  ${t.file}`,
          );
        continue;
      }
      const parts = [`${t.written} projected`, `${t.harvested} harvested`];
      if (t.quarantined) parts.push(`${t.quarantined} quarantined`);
      if (t.demoted) parts.push(`${t.demoted} demoted`);
      if (t.forgotten) parts.push(`${t.forgotten} forgotten`);
      if (t.dropped) parts.push(`${t.dropped} over budget`);
      console.log(
        `${t.target.padEnd(12)} ${t.changed ? (o.dryRun ? "would change" : "updated") : "unchanged"}  ${parts.join(", ")}  ${t.file}${t.skipped ? `  SKIPPED: ${t.skipped}` : ""}`,
      );
    }
    for (const s of r.skippedTargets) console.log(`${s.target.padEnd(12)} skipped (${s.reason})`);
    if (r.commit) console.log(`committed ${r.commit}`);
    const pending = listInbox(ctx).length;
    if (pending) console.log(`${pending} item(s) waiting in the inbox: run \`memplane inbox\``);
  });

program
  .command("watch")
  .description("sync whenever an agent file or facts/ changes (debounced), and every few minutes")
  .option("--debounce <seconds>", "wait this long after the last change", "2")
  .option("--interval <minutes>", "also sync on this interval", "10")
  .action((o: { debounce: string; interval: string }) => {
    const debounceMs = Number(o.debounce) * 1000;
    const intervalMs = Number(o.interval) * 60_000;
    if (!(debounceMs >= 0 && debounceMs <= 2147483647) || !(intervalMs >= 1 && intervalMs <= 2147483647))
      return fail(
        "Invalid watch timers. Use a nonnegative debounce and an interval of at least 1 ms, both below 2^31 ms.",
      );
    if (!isInitialized(ctx)) return fail("No memplane store found. Run `memplane init` first.");
    const w = startWatch(ctx, { debounceMs, intervalMs });
    console.log(`Watching (debounce ${o.debounce}s, every ${o.interval} min). Ctrl-C to stop.`);
    const stop = () => {
      w.stop();
      process.exit(0);
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  });

const project = program.command("project").description("map project:<slug> scopes to repositories");
project
  .command("add")
  .description("register a project: its path and git remote (default: the current directory)")
  .argument("<slug>")
  .argument("[path]")
  .action((slug: string, path: string | undefined) => {
    if (!isInitialized(ctx)) return fail("No memplane store found. Run `memplane init` first.");
    const r = projectAdd(ctx, slug, path ?? process.cwd());
    console.log(`Added project:${r.slug} -> ${r.path}${r.remote ? ` (${r.remote})` : " (no git remote)"}`);
    console.log(`Facts with scope project:${r.slug} now go to that project's personal files (e.g. CLAUDE.local.md).`);
  });
project
  .command("list", { isDefault: true })
  .description("list projects")
  .action(() => {
    const ps = Object.entries(loadConfig(paths(ctx).config, ctx.home).projects);
    if (!ps.length) return console.log("No projects. Add one with `memplane project add <slug> [path]`.");
    for (const [slug, p] of ps) console.log(`project:${slug}  ${p.path ?? "(no path)"}  ${p.remote ?? ""}`);
  });

program
  .command("export")
  .description("export the store as a Portable Memory .mem bundle (a directory; secrets are never exported)")
  .argument("<dir>", "new or empty directory to write")
  .option("--format <format>", "mem", "mem")
  .action((dir: string, o: { format: string }) => {
    if (!isInitialized(ctx)) return fail("No memplane store found. Run `memplane init` first.");
    if (o.format !== "mem") return fail(`Unknown export format "${o.format}". Supported: mem.`);
    const r = exportMem(ctx, dir);
    console.log(`Wrote ${r.episodes} memories and ${r.tombstones} tombstones to ${r.dir}.`);
  });

program
  .command("import")
  .description(
    "import memories: chatgpt (the memory-export text ChatGPT gives you) or mem (a Portable Memory .mem bundle)",
  )
  .argument("<format>", "chatgpt | mem")
  .argument("[file]", "chatgpt: file to read (stdin if omitted); mem: the bundle directory")
  .option("-n, --dry-run", "show how many memories were found; write nothing")
  .action((format: string, file: string | undefined, o: { dryRun?: boolean }) => {
    if (!isInitialized(ctx)) return fail("No memplane store found. Run `memplane init` first.");
    if (format === "mem") {
      if (!file) return fail("Give the .mem bundle directory: memplane import mem <dir>");
      const r = importMem(ctx, loadConfig(paths(ctx).config, ctx.home), file, o);
      if (o.dryRun) return console.log(`Verified ${file}. Found ${r.episodes} memories (dry run, nothing written).`);
      console.log(
        `Verified ${file}. ${r.episodes} memories: ${r.accepted} added (or already known), ${r.quarantined} sent to the inbox, ${r.tombstoned} already forgotten (skipped); ${r.forgetRequests} forget request(s) for you to confirm in the inbox.`,
      );
      if (r.skippedKinds.length)
        console.log(`Not imported (memplane keeps only episodes): ${r.skippedKinds.join(", ")}.`);
      return;
    }
    if (format !== "chatgpt") return fail(`Unknown import format "${format}". Supported: chatgpt, mem.`);
    const text = readFileSync(file ?? 0, "utf8");
    const r = importChatGPT(ctx, loadConfig(paths(ctx).config, ctx.home), text, { dryRun: o.dryRun, source: file });
    console.log(
      o.dryRun
        ? `Found ${r.found} memories (dry run, nothing written).`
        : `Found ${r.found} memories: ${r.accepted} added (or already known), ${r.quarantined} sent to the inbox, ${r.tombstoned} already forgotten (skipped).`,
    );
    if (!o.dryRun) console.log("Run `memplane sync` to project them into your agents.");
  });

const inbox = program.command("inbox").description("review quarantined facts and forget requests");
inbox
  .command("list", { isDefault: true })
  .description("show pending items")
  .option("-i, --interactive", "review items one by one: approve, reject or skip")
  .action(async (o: { interactive?: boolean }) => {
    if (o.interactive) {
      const r = await runInboxTui(ctx);
      return console.log(`\n${r.approved} approved, ${r.rejected} rejected, ${r.skipped} skipped.`);
    }
    const items = listInbox(ctx);
    if (!items.length) return console.log("Inbox is empty.");
    for (const i of items)
      console.log(
        `${i.cid}  ${i.kind === "fact" ? i.text : i.kind === "update" ? `update ${i.id} -> ${i.text}` : `forget ${i.id}`}  (from ${i.by} via ${i.via}; ${i.reasons.join(", ")})`,
      );
  });
inbox
  .command("approve")
  .argument("<cid>")
  .option("--not-a-secret", "approve an item the secret scan flagged, after you checked it holds no secret")
  .action((cid: string, o: { notASecret?: boolean }) =>
    console.log(
      withLock(paths(ctx).lock, () => resolveInbox(ctx, cid, true, { notASecret: o.notASecret }))
        ? "Approved."
        : `No inbox item ${cid}`,
    ),
  );
inbox
  .command("reject")
  .argument("<cid>")
  .action((cid: string) =>
    console.log(withLock(paths(ctx).lock, () => resolveInbox(ctx, cid, false)) ? "Rejected." : `No inbox item ${cid}`),
  );

program
  .command("doctor")
  .description("check the environment and each agent target")
  .action(() => {
    for (const c of doctor(ctx))
      console.log(`${c.ok ? "ok  " : "WARN"}  ${c.label}${c.detail ? `\n      ${c.detail}` : ""}`);
  });

program
  .command("mcp")
  .description("run the MCP server over stdio")
  .option("--client <name>", "name recorded as the author of facts added through MCP", "mcp-client")
  .action((o: { client: string }) => {
    if (!isInitialized(ctx)) return fail("No memplane store found. Run `memplane init` first.");
    loadConfig(paths(ctx).config, ctx.home); // fail early on a bad config
    serve(ctx, o.client);
  });

function fail(msg: string): void {
  console.error(msg);
  process.exitCode = 1;
}

program.parseAsync().catch((e: Error) => fail(e.message));
