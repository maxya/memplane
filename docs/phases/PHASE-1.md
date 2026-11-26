# Phase 1: M1 (v0.1 MVP)

Started 2026-11-26 from tag `phase-1-start` (baseline commit `5b1a78d`, v0.0.1 starter, 16 tests).

## Tasks in scope, in order

| # | Task (TASKS.md M1) | Plan |
| --- | --- | --- |
| 1 | Verify Hermes on-disk format | Synthetic fixture built from Hermes **source** (`tools/memory_tool_store.py`) + docs. Fix the adapter to match the source exactly (see notes). Golden round-trip test. |
| 2 | Hermes limits from `config.yaml` | Read `memory.memory_char_limit` / `memory.user_char_limit` with a tiny scoped YAML reader (no new dependency). `max_chars` in memplane.toml wins. |
| 3 | Golden fixtures: Claude Code, Codex, OpenClaw | Synthetic fixtures from docs, incl. a CRLF file and emoji. Tests: bytes outside the block are identical after sync, and after a second sync. |
| 4 | Edited-entry pairing | Pure function in `src/core/pair.ts` (token Jaccard > 0.6). Engine reports pairs; `runSync` appends an `update` event and rewrites the fact text instead of demote + harvest. |
| 5 | Read-only harvest sources | New `sources` on adapters: Claude Code auto memory, Codex `memories/` + `memories_v2/`, OpenClaw `MEMORY.md` outside our block (+ daily notes are left for later; see Deferred). Per-source `seen` hashes in state. `doctor` lists sources. Tests prove the source files are byte-identical. |
| 6 | Pre-commit secret scan | `src/core/secrets.ts` (pure). Before `commit()`, scan changed fact files; move hits to the inbox (`reasons: ["secret:<kind>"]`) and remove the line, then commit. Never print the secret. |
| 7 | `forget --purge` | `git filter-repo --replace-text` when installed; otherwise a built-in rewrite with git plumbing (`ls-tree`, `hash-object`, `mktree`, `commit-tree`), then reflog expire + gc. Requires `--yes`, prints a warning. Test in a temp repo. |
| 8 | `memplane watch` | `fs.watch` on target files' directories + `facts/`, debounce 2 s, 10-minute interval, reuses the sync lock (lock busy = skip this tick), one log line per sync. Integration test with a short debounce. |
| 9 | Windows | No Windows runner here. Fix what can be fixed blind: CRLF everywhere we parse, `~\` expansion, `chmod` no-ops, path separators in state keys and `facts/` paths. Real CI run goes to BLOCKED.md. |
| 10 | Agent skill + plugin packaging | `plugin/` dir: Agent Plugins 1.0 `plugin.json` + `mcp.json` (schemas from agent-plugins.org 1.0.0), plus Claude Code `.claude-plugin/plugin.json` + `.mcp.json`. Test validates both manifests against the documented constraints and the skill copy matches `skills/memplane`. Run `claude plugin validate plugin` (read-only). |
| 11 | README demo | `demo/demo.tape` (vhs) + `demo/demo.sh` that runs in a throwaway HOME. GIF only if vhs is installed (it is not: BLOCKED.md). |
| 12 | Release 0.1.0 to npm | Out of scope (publishing). Version bump + tag only; npm publish goes to BLOCKED.md. |

## Design notes

### Hermes format (verified against source)

From `NousResearch/hermes-agent` `tools/memory_tool_store.py` at commit `4fd509e` (2026-11-06):

- `ENTRY_DELIMITER = "\n§\n"`; the file is `ENTRY_DELIMITER.join(entries)`: **no header, no trailing newline**.
- Parsing: `raw.split(ENTRY_DELIMITER)`, strip each, drop empty. A bare `§` inside an entry survives.
- Read as `utf-8-sig` (a BOM is stripped).
- Usage = `len(ENTRY_DELIMITER.join(entries))` in Python code points. Our `cost()` counts code points too.
- Entries can be multi-line (docs).
- Hermes deduplicates on load (first occurrence wins).

The v0.0.1 adapter split on a bare `§` and wrote a trailing newline. Both are fixed in task 1. CRLF: we also
accept `\r\n§\r\n` so a file edited on Windows still parses (TODO(verify): whether Hermes itself writes CRLF on
Windows; `atomic_write_text` is not shown).

Config (docs, `~/.hermes/config.yaml`): `memory: { memory_char_limit: 2200, user_char_limit: 1375 }`.

### Multi-line harvested entries

Fact text is single-line. A harvested multi-line Hermes entry is stored flattened; without care the next sync
would project the flattened copy next to the agent's original. The engine's "already present as theirs" check
compares whitespace-normalized text.

### Harvest sources are read-only

`Adapter.sources(home, cfg)` returns read-only files plus a parser. The sync loop only reads them. A test
snapshots every source file's bytes before and after sync.

## Risks

- Synthetic fixtures may differ from real files (whitespace, headers). Mitigated by citing sources and TODO(verify).
- `fs.watch` behavior differs per OS; the test uses a generous timeout and an explicit trigger.
- Built-in history rewrite must keep commit metadata; tested against `git log` output.

## Items needing Max

See BLOCKED.md: real agent files, a Windows CI run, the npm name and publish, vhs for the GIF, a real Claude
Code plugin install.

## Progress

| # | Task | State |
| --- | --- | --- |
| 1 | Hermes format | done (synthetic fixture; real file in BLOCKED.md) |
| 2 | Hermes config limits | done |
| 3 | Golden fixtures | done (synthetic) |
| 4 | Edited-entry pairing | done |
| 5 | Read-only harvest sources | done |
| 6 | Secret scan | done |
| 7 | forget --purge | done (built-in rewrite; filter-repo optional, its test skips when not installed) |
| 8 | watch | done |
| 9 | Windows | fixes done and tested on Linux; windows-latest CI run BLOCKED (no push) |
| 10 | Plugin packaging | done (validated with `claude plugin validate`, loaded with `--plugin-dir`) |
| 11 | README demo | script + tape done and tested; GIF BLOCKED (no vhs) |
| 12 | npm release | BLOCKED (publishing is Max's) |

Extra fixes found on the way (each with a test): USER.md harvests were routed to MEMORY.md targets; appending a
block trimmed user bytes; CRLF files got LF blocks; an orphan begin marker could make us overwrite user text;
the inbox (committed) would have held secrets in plain text; tests read the developer's real git config.

## Deferred

- OpenClaw daily notes: not harvested (running context, not durable facts).
- Claude auto memory `project`/`reference` notes: skipped until project scopes (M2).
- filter-repo purge path: optional and untested here (not installed); its test skips with a stated reason.

## Review responses

### Round 1 (`.review/phase-1-round-1.md`): BLOCKING, 2 MAJOR + 5 MINOR. All accepted and fixed.

| Finding | Response |
| --- | --- |
| MAJOR TASKS.md task 12 claimed "bumped and tagged" | Correct, the line was written ahead of the close. Reworded; the bump and tag happen at close. |
| MAJOR purge without the lock; `reset --hard` | Fixed: purge runs under the shared lock (`src/sync/lock.ts`) and uses `read-tree -m -u` (refuses on local changes). Test: purge refuses while the lock is held. |
| MINOR symlinked targets replaced, mode tightened | Fixed: write through `realpath`, keep the mode. Test with a 0644 symlinked CLAUDE.md. |
| MINOR no demote when the source entry matched an existing fact | Fixed: demote on any accepted source entry. Test with a user-stated fact Codex also has. |
| MINOR secret false positives could never be approved | Fixed: `inbox approve --not-a-secret` + hash allow list. Tests, incl. a variant with the same token still caught (mutation-checked). |
| MINOR watch snapshot race | Fixed: only files the sync wrote are recorded as ours. Test injects a mid-sync user edit (mutation-checked). |
| MINOR tasks 1 and 3 ticked with synthetic fixtures | Kept ticked (the engineering is done and the scope rule says to build synthetic fixtures), with an explicit SYNTHETIC note on each line, like tasks 9 and 11. |

### Round 2 (`.review/phase-1-round-2.md`): PASS, 2 MINOR. Both fixed after the review (cheap, each with a test).

| Finding | Response |
| --- | --- |
| MINOR a corrupt `secret-allow.jsonl` line makes every sync throw | Fixed: corrupt lines are skipped (fail safe: the text counts as a secret again). Test with a merge marker. |
| MINOR a dangling symlink is replaced by a regular file | Fixed: `resolveTarget` follows a symlink chain even when its end does not exist yet. Test. |

## Summary

Released as **v0.1.0** (local tag; not published).

- **Done (9):** Hermes format, Hermes config limits, golden fixtures (synthetic), edited-entry pairing,
  read-only harvest sources, secret scan, `forget --purge`, `watch`, plugin packaging.
- **Partly done, rest blocked (3):** Windows (fixes + Linux tests; CI run needs a push), README demo (script +
  tape; GIF needs vhs), npm release (version bumped and tagged; publishing is Max's).
- **Deferred:** OpenClaw daily notes and Claude auto memory `project`/`reference` notes are not harvested
  (by design until M2 project scopes). The filter-repo purge path is untested here (filter-repo not installed).
- **Review:** 2 rounds. Round 1 BLOCKING (2 MAJOR, 5 MINOR, all fixed); round 2 PASS (2 MINOR, fixed after).
- **Tests:** 16 -> 85 (84 pass, 1 skipped: filter-repo).
