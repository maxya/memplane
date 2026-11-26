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

(filled in during the phase)

## Review responses

(filled in during the phase)

## Summary

(filled in at close)
