# Tasks

Work top to bottom. Each item lists what "done" means. Tick the box when `npm run check` passes.

## Done in v0.0.1 (starter)

- [x] Fact line format, parser and renderer (`src/core/fact.ts`)
- [x] Append-only ledger with fold; forget is terminal, demote is per target (`src/core/ledger.ts`)
- [x] Policy: injection screening + trust decisions; `external` always quarantined
- [x] Compiler: eligibility, ranking, budget fitting (property-tested)
- [x] Adapters: Claude Code, Codex, OpenClaw (managed Markdown block), Hermes (section-sign entries)
- [x] Sync engine: hash-based ours/theirs split, demote on removal, harvest, budget share, atomic writes
- [x] Two-pass `runSync` so a harvested fact reaches every agent in one sync
- [x] Forget everywhere with tombstones (also removes the agent entry it came from)
- [x] Inbox for quarantined facts and agent-requested forgets
- [x] Hand edits in `facts/*.md` registered as `user-stated` on sync
- [x] CLI: init, add, list, search, why, forget, sync (--dry-run, --target), inbox, doctor, mcp
- [x] MCP server (SDK v2): memory_search, memory_add, memory_forget, memory_why
- [x] Tests: unit, property, end-to-end demo across all four agents (16 tests)

## M1: v0.1 MVP (target: Jan 10)

- [x] **Verify Hermes on-disk format.** *(v0.1: verified against Hermes's source code; the fixture is SYNTHETIC, so `TODO(verify)` stays in `hermes.ts` until a real file arrives: BLOCKED.md.)* Copy a real `~/.hermes/memories/MEMORY.md` and `USER.md` (scrub private lines) into `test/fixtures/hermes/`. Confirm the delimiter and whether Hermes writes a header. Done: a golden test reads the fixture, round-trips it with no changes to Hermes's entries, and `TODO(verify)` is removed from `hermes.ts`.
- [x] **Read Hermes limits from `~/.hermes/config.yaml`** (`memory_char_limit`, `user_char_limit`) when present; `max_chars` in memplane.toml still wins. Done: test with a fixture config.
- [x] **Golden fixtures for Claude Code, Codex and OpenClaw** *(v0.1: SYNTHETIC fixtures built from the docs; real files: BLOCKED.md.)* from real files. Done: tests prove content outside the managed block is byte-identical after sync.
- [x] **`memplane watch`.** Watch target files and `facts/` (debounce 2 s) plus a 10-minute interval; reuse the sync lock; log one line per sync. Done: an integration test edits a Hermes file and sees the fact appear in CLAUDE.md within the debounce window.
- [x] **Read-only harvest sources.** Harvest new bullet points from Claude Code auto memory (`~/.claude/projects/*/memory/*.md`), Codex (`$CODEX_HOME/memories/memory_summary.md` and `MEMORY.md`, or `memories_v2/`), and OpenClaw `MEMORY.md` outside our block. Never write to them. Keep per-source `seen` hashes in state. Done: fixtures + tests; `doctor` lists sources.
- [x] **Edited-entry pairing.** When an agent edits one of our entries in place, today we demote the old fact and harvest the new text. Pair them by similarity (e.g. token Jaccard > 0.6) and propose an `update` instead. Done: test.
- [x] **Pre-commit secret scan.** Before `commit()`, scan changed fact files for key-shaped strings (AWS keys, GitHub tokens, private key headers, high-entropy 32+ char tokens). Block the commit and move the fact to the inbox. Done: test.
- [x] **`memplane forget --purge`.** Rewrite git history to remove the text (`git filter-repo` if installed, else explain how). Print a warning and require `--yes`. Done: test in a temp repo.
- [ ] **Windows.** CI matrix already includes windows-latest; fix path and line-ending issues until green. *(v0.1: fixes made without a Windows machine and tested on Linux in `test/windows.test.ts`; the windows-latest CI run is pending a push: BLOCKED.md.)*
- [x] **Agent skill + plugin packaging.** Finish `skills/memplane/SKILL.md`; add an Agent Plugins 1.0 manifest bundling the skill and the MCP server (check the spec for the exact manifest name and fields first). Done: installs in Claude Code from a local path.
- [ ] **README demo.** Script the 30-second demo with `vhs` (tell Claude Code a fact, Hermes knows it, forget removes it everywhere). Done: GIF at the top of README. *(v0.1: `demo/demo.sh` + `demo/demo.tape` done and tested; the GIF needs vhs, which is not installed here: BLOCKED.md.)*
- [ ] **Release 0.1.0** to npm (Max claims the npm/PyPI names and GitHub org first). *(Not published: publishing is Max's, see BLOCKED.md. The local version bump and `v0.1.0` tag happen at the phase 1 close.)*

## M2: v0.2 Reach (target: Feb 7)

- [x] Cursor rules adapter *(project-level; synthetic fixture; real check: BLOCKED.md)*
- [x] Gemini CLI adapter (`GEMINI.md`) *(synthetic fixture from docs; real file: BLOCKED.md)*
- [x] OpenCode adapter *(synthetic fixture from docs; real file: BLOCKED.md)*
- [x] ChatGPT import from a pasted memory list (`memplane import chatgpt < file`) *(fixture: Portable Memory reference export text; a real ChatGPT export: BLOCKED.md)*
- [x] Inbox TUI (`memplane inbox -i`)
- [x] `memplane export --format mem` (MacPaw Portable Memory) and `import`
- [x] Project scopes: map `project:<slug>` to git remotes; project-scoped facts go to project-level files

## M3: v0.3 Sync (target: Mar 21)

- [ ] Multi-machine sync through the user's git remote (`memplane remote add`, pull/rebase before sync, push after)
- [ ] Conflict review when two machines edit the same fact
- [ ] Signed facts (SSH-signed commits; `why` shows signer)
- [ ] Team scopes

## M4: v1.0 Standard (target: May 30)

- [ ] SPEC 1.0 and a conformance test suite other tools can run
- [ ] A second implementation adopts the spec
- [ ] Propose the format to the Agentic AI Foundation

## Known limitations (v0.0.1)

- Atomic writes check mtime before rename; a write by the agent in the same millisecond window can still be lost. Consider a re-read after rename.
- OpenClaw daily notes are not harvested, by design (running context, not durable facts).
- Claude Code auto memory `project`/`reference` notes are skipped until project scopes exist (M2).
- `memory_add` through MCP writes to the store but agents see it only after the next `sync`.

## Decisions

Record decisions here as you make them (date, decision, why).

- 2026-11-25: TypeScript on Node 22, published to npm, so `npx memplane` works with no install.
- 2026-11-25: `node:sqlite` (has FTS5) instead of better-sqlite3, so there is no native build step. Loaded lazily so the CLI can hide its ExperimentalWarning.
- 2026-11-25: MCP SDK v2 (`@modelcontextprotocol/server`), not the v1 `@modelcontextprotocol/sdk`.
- 2026-11-25: Projected entries carry no IDs; ownership is tracked by content hash in `.memplane/state/`, so memplane spends none of an agent's budget on bookkeeping.
- 2026-11-25: Apache-2.0 license.
- 2026-11-26: Hermes format taken from Hermes's source (`tools/memory_tool_store.py` @ 4fd509e), not guessed: split on the full `"\n§\n"` delimiter, write `join` with no trailing newline, strip a BOM, accept CRLF. The fixture is SYNTHETIC until a real file arrives (BLOCKED.md), so `TODO(verify)` stays in `hermes.ts` for that one point.
- 2026-11-26: Entries harvested from a `profile` file (Hermes/OpenClaw `USER.md`) go to `facts/from-<agent>-profile.md`, which feeds `profile` targets. Before, they went to `from-<agent>.md` and were copied into every `MEMORY.md`.
- 2026-11-26: "Already present as theirs" compares whitespace-normalized text, so a multi-line agent entry is not projected again as its one-line stored copy.
- 2026-11-26: Hermes `config.yaml` is read by a ~40-line scoped reader (flat keys under top-level `memory:`), not a YAML library: no new dependency for four keys. A store Hermes disabled (`memory_enabled: false`) is skipped, because Hermes neither loads nor accepts writes to it.
- 2026-11-26: Source files carry invisible characters only as `\u` escapes (the policy regex had literal ones).
- 2026-11-26: Managed block: append without `trimEnd()` (the user's file stays an exact prefix), write the block in the file's own line ending, and locate the block as "first END, last BEGIN before it" so an orphan BEGIN never makes us overwrite user text.
- 2026-11-26: Edited-entry pairing: one-to-one, best score first, Jaccard strictly > 0.6 over Unicode letter/digit tokens. An accepted edit is an `update` event with trust `agent-inferred` (the agent wrote the new text); a screened-out edit becomes inbox kind `update`; until approved the agent keeps its edited text as its own entry and the fact is demoted for that agent (an earlier draft reverted the agent's text, which broke invariant 1: corrected before review). An edited entry that no longer fits our budget share stays in the file as the agent's own entry: memplane never deletes what the agent wrote.
- 2026-11-26: Read-only sources harvest bullet lines only (not prose) and route Claude auto memory by its `type`: `user` -> profile, `project`/`reference` skipped (repository-bound; global scope would leak them everywhere until M2 project scopes), the `MEMORY.md` index skipped (it only points at topic files). A fact newly created from a source is demoted for that source agent, so it is not projected back into the agent that already has it.
- 2026-11-26: Secret scan covers the inbox too, because `inbox/pending.jsonl` is committed: inbox items hold only redacted text; the original is parked in git-ignored `.memplane/quarantine/secrets.jsonl` (0600). Approving a secret is refused (it would reach every agent and git); rejecting deletes the parked copy. The scan runs before projection as well as before commit, and covers every fact file rather than only changed ones (a superset, cheap at personal scale). A quarantined fact keeps its ledger `add` (hash only) and simply has no line any more.
- 2026-11-26: `forget --purge` uses a built-in rewrite with git plumbing by default, not git filter-repo: it removes exactly the lines that are this fact (fact lines with its id or exact text, JSONL lines with that exact string value) and keeps every commit's author, committer, dates and message. filter-repo's `--replace-text` is substring-based and would also corrupt other facts that contain a short purged text, so it is opt-in (`--filter-repo`). A forgotten fact can still be purged: its text is found in history by its `^id` marker.
- 2026-11-26: Tests run with an empty global git config (`test/setup.ts`, `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM`): they must not read the developer's `~/.gitconfig` (invariant 9), and a global `commit.gpgsign` would break them.
- 2026-11-26: `watch` uses `fs.watch` on directories (no chokidar dependency) and suppresses its own writes by mtime snapshot. A busy lock skips the tick instead of waiting, so two watchers never queue up.
- 2026-11-26: Windows hardening without a Windows runner: `~\` expansion, rename retried on EPERM/EBUSY/EACCES (a file held open by another process), CRLF tolerated in every store file, and the store's `.gitattributes` pins `* text=auto eol=lf` (added to older stores on the next commit) so `core.autocrlf` cannot make two machines disagree on bytes. Windows paths in memplane.toml need TOML literal strings.
- 2026-11-26: The plugin ships both manifest formats in `plugin/`: Agent Plugins 1.0.0 (`plugin.json` + `mcp.json`, checked against the official schemas vendored in `test/fixtures/agent-plugins/`) and Claude Code's (`.claude-plugin/plugin.json` + `.mcp.json`), because Claude Code's plugin docs do not mention Agent Plugins. Verified: `claude plugin validate plugin` passes (warning: no icon, only needed for directory submission), and `claude --plugin-dir ./plugin plugin details memplane` (Claude Code 2.1.332) loads 1 skill + 1 MCP server. `network.hosts` declares `registry.npmjs.org`, which `npx` contacts; memplane itself makes no network calls.
- 2026-11-26: The README does not link the demo GIF until it is rendered and committed, so it never shows a broken image. The demo "tells Claude Code a fact" by writing a `type: user` auto memory note, which is how Claude Code itself saves one.
- 2026-11-26 (review round 1): `forget --purge` takes the store lock (now `src/sync/lock.ts`, shared with sync and watch) and updates the working tree with a two-tree `git read-tree -m -u`, which only touches files that differ and refuses on local changes, instead of `reset --hard`.
- 2026-11-26 (review round 1): `writeAtomic` writes through a symlink to its real target (dotfile managers) and keeps an existing file's permission bits; new files are still 0600.
- 2026-11-26 (review round 1): A source entry matching any accepted fact (new or already stored) demotes that fact for the source agent: the agent already has it natively, so a second copy would only spend its budget.
- 2026-11-26 (review round 1): False positives of the secret scan: `memplane inbox approve <cid> --not-a-secret` restores the parked text and appends its hash (never the text) to `.memplane/secret-allow.jsonl` (committed). Scans and screening skip exactly that text; any other text holding the same token is still caught.
- 2026-11-26 (review round 1): `watch` accepts new mtimes after a sync only for files that sync wrote (reported changed targets, the store's fact files). A file the user or an agent changed during the sync still triggers the next one.
- 2026-11-26: Gemini CLI: block in the global context file. `context.fileName` from `~/.gemini/settings.json` is honored only if it is a plain file name (no separators, no `..`), so a settings file cannot point memplane's writes outside `~/.gemini`.
- 2026-11-26: OpenCode: memplane writes `~/.config/opencode/AGENTS.md` only if it already exists (or `create = true`). Per the docs, OpenCode reads `~/.claude/CLAUDE.md` when that file is missing, so creating it would silently hide the user's Claude rules from OpenCode; and OpenCode already sees memplane's block through CLAUDE.md. Adapters' `diagnose` lines can now be notes (`!` prefix) as well as warnings, and get to ask whether another target is enabled.
- 2026-11-26: ChatGPT import parses the cross-vendor memory-export text (the Portable Memory reference fixture, vendored with its MIT source), not a guessed ChatGPT format: OpenAI documents none. Imported memories are `agent-inferred` and screened, because ChatGPT wrote them; the user running the import does not make them `user-stated`. A lead-in line ending with `:` outside a code block is skipped.
- 2026-11-26: The inbox TUI is line-based readline (a letter, then Enter), not raw single-key mode: no dependency, works over pipes and in every terminal, and is testable with streams.
- 2026-11-26: `.mem` follows Portable Memory spec v1.1 (@ f341f07) and claims only L0: memplane does not keep foreign kinds (L1 requires lossless round-trips). Canonical JSON is checked against every official vector, which needed a small BigInt-aware JSON parser (integers beyond 2^53). Import trusts nothing in the bundle: no trust levels, no file paths; tombstones become forget requests. Imported `ep_<memplane id>` episodes keep their id so tombstones propagate between stores; foreign ids are kept in `source.ref` (new optional ledger field).
- 2026-11-26: Inbox ids now use the ULID's random part; they used its timestamp, so items enqueued in the same millisecond collided.
- 2026-11-26: Project scopes write only personal project files (Claude `CLAUDE.local.md`; Cursor's own rule file), never shared team files (`AGENTS.md`, `GEMINI.md`, `CLAUDE.md`). A tracked file is refused; an unignored one is excluded through `.git/info/exclude`, which is local to the clone and never committed. Projects match by path or by normalized git remote, so another clone of the same repo is the same project.
- 2026-11-26: Cursor gets memplane's own rule file per project (`.cursor/rules/memplane.mdc`, `alwaysApply: true`), holding global and project facts, because Cursor User Rules are not a file. The git guard now asks git from the nearest existing folder, so a file in a folder that does not exist yet (`.cursor/rules`) is still excluded.
- 2026-11-26: `watch` also watches project files of configured projects (a folder that does not exist yet, like `.cursor/rules`, is covered by the interval until the next restart).
- 2026-12-01 (phase 2 review round 1): `propose` refuses any text whose hash is tombstoned (`status: tombstoned`), so no import path can bring a forgotten fact back (invariant 6). Imports and `project add` take the store lock and commit like a sync.
- 2026-12-01: Tests point TMPDIR at one root per test file and delete it afterwards; earlier runs left ~7,800 directories (~506k inodes) in /tmp and exhausted the tmpfs.
- 2026-11-26: `test/fixtures` is excluded from Biome: fixtures must stay byte-exact (Biome 2.6 formats Markdown and added trailing newlines).
