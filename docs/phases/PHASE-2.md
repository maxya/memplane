# Phase 2: M2 (v0.2 Reach)

Started 2026-11-26 from tag `phase-2-start` (= v0.1.0, 85 tests).

## Tasks in scope, in order

| # | Task (TASKS.md M2) | Plan |
| --- | --- | --- |
| 1 | Gemini CLI adapter | Managed block in `~/.gemini/GEMINI.md` (role `all`). If `~/.gemini/settings.json` sets `context.fileName`, write to its first name. Synthetic fixture from docs. |
| 2 | OpenCode adapter | Managed block in `~/.config/opencode/AGENTS.md` (`$XDG_CONFIG_HOME` honored, TODO(verify)). **Never creates the file by default**: without it OpenCode reads `~/.claude/CLAUDE.md` (docs), so creating it would hide the user's Claude rules from OpenCode. `create = true` opts in; doctor explains. |
| 3 | ChatGPT import | `memplane import chatgpt [file]` (stdin if no file). Parses the memory-export text format; fixture = Portable Memory's `Conformance/fixtures/transfer/sample-export.txt` (MIT, vendored with source). Each memory is proposed as `agent:chatgpt`, `via: import`, `agent-inferred`, screened. `--dry-run`. |
| 4 | Inbox TUI | `memplane inbox -i`: readline over injectable streams; keys a(pprove)/r(eject)/s(kip)/q(uit), plus `n` for approve `--not-a-secret` on secret items. No new dependency. |
| 5 | `.mem` export and import | Portable Memory format 1.1.0 (spec @ `f341f07`). Export: facts -> `episode` records, tombstones -> `audit/tombstones.jsonl`, Canonical JSON (checked against the official `canonical-json.json` vectors), `CHECKSUMS`, manifest with `files`, `counts`, `bundleDigest`. Import: verify checksums + path containment first, apply tombstones first, then episodes as screened `agent-inferred` (or `external` when `sourceType` says web/document/tool). Official `sample.mem` fixture vendored. Claimed level: L0 (honest: memplane does not keep foreign kinds). |
| 6 | Project scopes | `[projects.<slug>]` in memplane.toml with `path` and `remote` (`memplane project add <slug> <path>` reads the remote). `project:<slug>` facts go only to that project's files; global files get global facts only. Project files: Claude `CLAUDE.local.md` (personal by design, per docs). memplane never writes a project file git would commit: if not ignored, it adds the path to the repo's local `.git/info/exclude` (never `.gitignore`) and doctor says so. `memplane add --here` picks the project from the cwd's git remote. |
| 7 | Cursor rules adapter | Project-level only: Cursor User Rules are settings, not files (docs). Writes `<project>/.cursor/rules/memplane.mdc` (`alwaysApply: true` frontmatter + managed block) for each configured project: global facts + that project's facts. Same exclude rule as task 6. |

Order: 1-2 are small and independent; 3-5 add the import/export paths; 6 is the base for 7.

## Design notes

- **Per-file scopes.** `TargetFile` gains optional `scopes`: the fact scopes it receives. Default (user-level files):
  `global`, `agent:<name>` and the machine's `scopes` from config. Project files: `project:<slug>` (Claude) or
  `global` + `project:<slug>` (Cursor, which has no user-level file).
- **Import trust.** Imported text came from another system, so it is never `user-stated`. The memory list a user
  pastes from ChatGPT was written by ChatGPT: `agent-inferred`, screened, provenance `agent:chatgpt`/`via: import`.
- **.mem mapping.** fact -> `episode` with `id: ep_<fact id>`, `summary` = `details` = text, `categories` = [fact
  file stem, tags...], `pinned` = priority pin, `metadata` (string map) carries `memplane.trust/scope/priority/file`,
  `sourceType: "memplane"`. Required episode fields filled with neutral values (documented). A memplane tombstone
  only has a hash; it is exported with `targetID: ep_<fact id>` (the id is in the tombstone record).
- **Canonical JSON** implemented in `src/core/canonical.ts` (pure), checked against every official vector.

## Risks

- Synthetic fixtures for Gemini/OpenCode/Cursor may not match real files: cite docs, TODO(verify), BLOCKED.md.
- Writing project files into user repos is new territory: the exclude rule and doctor output are the safety net.

## Items needing Max

BLOCKED.md: real Gemini/OpenCode/Cursor files; the Gemini per-project private memory folder location (docs do
not name it); whether Cursor User Rules can be read from disk.

## Progress

| # | Task | State |
| --- | --- | --- |
| 1 | Gemini CLI | done (synthetic fixture) |
| 2 | OpenCode | done (synthetic fixture; never creates AGENTS.md by default) |
| 3 | ChatGPT import | done (Portable Memory transfer fixture) |
| 4 | Inbox TUI | done (also fixed colliding inbox ids) |
| 5 | .mem export/import | done (L0; all canonical vectors; official sample bundles import) |
| 6 | Project scopes | done |
| 7 | Cursor | done (project-level; synthetic) |

## Deferred

(filled in during the phase)

## Review responses

### Round 1 (`.review/phase-2-round-1.md`): BLOCKING, 2 MAJOR + 5 MINOR. All addressed.

| Finding | Response |
| --- | --- |
| MAJOR imports resurrect forgotten facts (invariant 6) | Fixed: `propose` checks tombstones first; both imports report `tombstoned`. Tests forget, then import (`.mem` and ChatGPT). |
| MAJOR scope/tags lost on quarantine | Already fixed in Max's commit `67d0ec4` ("up", 2026-11-29): inbox items carry scope, tags and priority. Regression test added: a quarantined project episode keeps `project:myapi`. |
| MINOR malformed `manifest.files` entry; optional CHECKSUMS | Entry shape now validated ("Invalid .mem bundle"). `67d0ec4` rejects a missing CHECKSUMS when `bundleDigest` is set; a bundle with neither is still accepted, because the per-file SHA-256 in the manifest already covers integrity and the spec makes `bundleDigest` optional (1.0 bundles lack it). |
| MINOR Biome `useTemplate` info | Fixed; `biome check` reports nothing. |
| MINOR imports and `project add` unlocked/uncommitted | Fixed: shared lock + `commitStore`. Test: `git status` clean after an import. |
| MINOR synced `[projects] path` | Documented in SECURITY.md (impact limited to the two personal file names, tracked files refused, doctor lists paths). Machine-local paths are an M3 design question. |
| MINOR export into an existing file | Fixed: "is not a directory". Test. |

Outside the review: uncommitted Phase 3 work (files dated 2026-11-29, author unknown) was found in the tree on 2026-12-01 and stashed on Max's instruction (`git stash list`: "phase-3 WIP found 2026-12-01"). It will be restored and reviewed at the start of Phase 3.

### Round 2 (`.review/phase-2-round-2.md`): PASS, 4 MINOR (notes).

| Finding | Response |
| --- | --- |
| MINOR a committed symlinked folder bypasses the git guard | Fixed after the review: the guard is anchored on the project root and refuses any project file whose real folder is outside the project or repository, or that is itself a symlink; `check-ignore` errors refuse instead of continuing. Test with a committed `.cursor -> ../outside`. |
| MINOR exclude-file concurrency | No change: every write runs under the store lock (reviewer found nothing wrong). |
| MINOR tombstone match is on cleaned text, not case/punctuation | Accepted as designed (same as harvest); noted in SPEC §5. |
| MINOR Windows paths | Already documented: the windows-latest run is pending a push (BLOCKED.md). |

## Summary

Released as **v0.2.0** (local tag; not published).

- **Done (7):** Gemini CLI, OpenCode, ChatGPT import, inbox TUI, `.mem` export/import (L0), project scopes,
  Cursor rules (project-level). Formats from official docs; Gemini/OpenCode/Cursor fixtures SYNTHETIC.
- **Blocked:** real Gemini/OpenCode/Cursor files and a real ChatGPT export (BLOCKED.md).
- **Deferred:** `.mem` L1 (foreign kinds are not kept); Claude auto memory `project` notes (in the Phase 3 stash).
- **Review:** 2 rounds. Round 1 BLOCKING (2 MAJOR, 5 MINOR; one MAJOR was already fixed in Max's commit
  `67d0ec4`); round 2 PASS (1 MINOR fixed after, 3 notes).
- **Also:** test temp dirs are cleaned up (they had exhausted /tmp's inodes); history rewritten on Max's request
  to drop Co-Authored-By trailers; uncommitted Phase 3 work stashed for review in Phase 3.
- **Tests:** 85 -> 169 (168 pass, 1 skipped: filter-repo).
