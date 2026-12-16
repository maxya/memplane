# memplane: notes for Claude Code

memplane keeps one memory store (a git repo at `~/.memplane`) in sync with the memory files that
Claude Code, Codex, Hermes, OpenClaw, Gemini CLI, OpenCode and Cursor already load at startup. Every fact has provenance, facts
from untrusted sources are quarantined, and forgetting a fact removes it from every agent.

Read `docs/PLAN.md` for the why, `spec/SPEC.md` for the format, and `TASKS.md` for what to build next.

## Commands

```bash
npm install
npm run check        # typecheck + lint + tests: run before every commit
npm test             # vitest
npm run build        # tsup -> dist/cli.js
npm run dev -- <cmd> # run the CLI from source, e.g. npm run dev -- doctor
```

Try the CLI end to end without touching real agent files:

```bash
export HOME=$(mktemp -d) && mkdir -p "$HOME/.claude" "$HOME/.hermes/memories"
unset MEMPLANE_HOME HERMES_HOME CODEX_HOME XDG_CONFIG_HOME
npm run dev -- init && npm run dev -- add --file preferences "Uses pnpm" && npm run dev -- sync
cat $HOME/.claude/CLAUDE.md $HOME/.hermes/memories/USER.md
```

## Layout

| Path | What it is |
| --- | --- |
| `src/core/` | Pure logic, no I/O except the ledger append: `fact.ts` (line format), `ledger.ts` (events + fold), `policy.ts` (screen + decide), `compile.ts` (eligible, rank, fit to budget), `pair.ts` (edited-entry pairing), `secrets.ts` (key-shaped strings), `roles.ts` (fact file -> role) |
| `src/adapters/` | One adapter per agent. `block.ts` = shared managed-block logic for Markdown targets; `hermes.ts` = section-sign entries + `config.yaml` limits; `sources.ts` = read-only harvest sources; `agents.ts` = the registry |
| `src/sync/engine.ts` | `syncFile`: one target file. Split ours/theirs by hash, pair edits, demote, compile, write |
| `src/sync/run.ts` | `runSync`: lock, register hand edits, secret scan, harvest sources, loop targets (2 passes), harvest -> propose, commit |
| `src/sync/watch.ts` | `startWatch`: `memplane watch` (fs.watch on directories, debounce, interval, same lock) |
| `src/sync/purge.ts` | `purgeFact`: `forget --purge` history rewrite with git plumbing |
| `src/projects.ts` | Project scopes: `project add`, remote matching, the git guard for project files |
| `src/import.ts`, `src/mem.ts` | `import chatgpt`; Portable Memory `.mem` export/import (`src/core/canonical.ts`, `src/core/transfer.ts` are their pure parts) |
| `src/tui.ts` | `memplane inbox -i` |
| `src/store.ts` | Store I/O: init, load facts, add, update, forget (+ tombstone), why, inbox, propose, secret quarantine, `commitStore` |
| `src/index/` | SQLite FTS5 index (derived, never committed) |
| `src/mcp/server.ts` | MCP server (SDK v2 `@modelcontextprotocol/server`, spec 2026-07-28) |
| `src/cli.ts` | commander CLI. `src/quiet.ts` must stay its first import |
| `test/` | Vitest. `helpers.ts` builds a fake HOME; `setup.ts` isolates git config; `e2e.test.ts` is the product demo as a test; `fixtures/` are golden files (SYNTHETIC for now, see each `SOURCE.md`) |
| `plugin/` | Agent Plugins 1.0 + Claude Code plugin: the skill and the MCP server |
| `demo/` | `demo.sh` (30-second demo, throwaway HOME) and `demo.tape` (vhs) |

## Invariants (do not break; each has a test)

1. **Never write outside memplane's region.** Markdown targets: only between `<!-- memplane:begin ... -->` and `<!-- memplane:end -->`. Hermes: only our own hashed entries, plus removing entries the user explicitly forgot.
2. **An agent removing our entry = demote for that agent, never a global forget.** Agents compact memory on their own.
3. **`external` trust is never projected or auto-accepted**, whatever the config says (`config.ts` enforces it).
4. **Never exceed a target's budget** (fast-check property test).
5. **The ledger is append-only.** Fix mistakes with new events, never by editing lines. It merges with `merge=union`.
6. **Forget is terminal**: tombstone hash blocks re-harvest from any agent.
7. **Agent-requested forgets (MCP) need user confirmation** through the inbox.
8. **No network calls** except the user's own git remote. No telemetry.
9. **Tests never touch the real home directory.** Use `fakeHome()` from `test/helpers.ts`.
10. **Never write into agents' own auto-memory** (`~/.claude/projects/*/memory`, `~/.codex/memories*`). Read only.

## Conventions

- TypeScript strict, ESM, Node 22.13+. Imports use `.js` extensions. Named exports only.
- Keep `src/core/` pure and synchronous; I/O lives in `store.ts`, `sync/` and adapters.
- New behavior starts with a failing test. Adapter changes need a golden-file fixture in `test/fixtures/<agent>/`.
- Biome formats and lints (`npm run lint`, `npm run format`). Line width 120.
- Commit messages: imperative, scoped, e.g. `adapters: read Hermes limits from config.yaml`.

## Working on this repo

- Take the next unchecked item in `TASKS.md` (or use `/next-task`). Each item has acceptance criteria.
- After finishing: run `npm run check`, tick the box in `TASKS.md`, and note anything you learned under "Decisions".
- Facts about real agent file formats must come from the agent's docs or a real file the user provides. Mark anything unverified with `TODO(verify)` in code and in `docs/ADAPTERS.md`.
- Testing against the user's real agents: always `memplane sync --dry-run` first, then `--target <one>`, and back up the agent's memory folder before the first real write.
