VERDICT: PASS

Summary: `npm run check` passes (typecheck clean, biome clean with no info, vitest 23 files, 167 passed, 1 skipped). I confirmed in code and tests that all round-1 findings are fixed. The two MAJORs are fixed as follows:
- Forgotten facts: `propose` in src/store.ts now returns `tombstoned` when the text hash is in the tombstones, before any other check. Both import paths report `tombstoned`. Tests: test/mem.test.ts:326-328 and test/import-chatgpt.test.ts:75-76.
- Scope and tags on quarantine: `InboxItem` carries `scope`, `tags` and `priority`, and `resolveInbox` uses them. This also covers `quarantineSecrets`. Tests: test/projects.test.ts:106-126.

The round-1 MINORs are fixed too. The `manifest.files` entry shape is validated. A bundle with `bundleDigest` but no `CHECKSUMS` is refused. The Biome info is gone. The imports, `project add` and `memplane.toml` appends now take the lock and commit. Exporting into a path that is a file gives a "not a directory" error (test at test/mem.test.ts:364). SECURITY.md:29 documents the synced `[projects]` path. The working tree is clean; the phase-3 stash is untouched. I found no BLOCKER or MAJOR. One residual MINOR (symlink guard bypass) and a few non-blocking notes follow.

Findings
- [MINOR] src/projects.ts:84-100 (`guardProjectFile`): a committed symlinked parent folder defeats the tracked-file guard. Repro (I ran it in the scratchpad): a repo that commits `.cursor -> ../outside`. Then `git ls-files --error-unmatch .cursor/rules/memplane.mdc` exits 1 and `git check-ignore` exits 128 ("beyond a symbolic link"). `run()` returns null for both, so the guard says ok and appends a line to `.git/info/exclude`. The write then follows the symlink and lands outside the repo (or in a tracked file inside it). It needs the user to have run `project add` on an untrusted repo, and only the two memplane file names are written. Fix: in `guardProjectFile`, refuse when `realpathSync` of the file's nearest existing ancestor is not inside the repo toplevel. Also treat exit 128 from `check-ignore` as "refuse", not "continue".
- [MINOR] src/projects.ts:93-97 and src/mem.ts:204-218: concurrency and the append-only exclude file. Nothing wrong found. The exclude append runs inside the sync lock, and imports are locked. I list it only because a sync started outside `withLock` (none found) would race on `.git/info/exclude`.
- [MINOR] src/mem.ts:208 and src/store.ts `tombstoneHashes`: the tombstone check hashes `clean(text)` only. Text that differs only by case or punctuation can be re-imported as a "new" fact. This is acceptable and matches the existing harvest behavior. A note in the spec would help. I did not verify whether the spec mentions it.
- [MINOR] Windows: the guard and `scopeForDir` build paths with `sep`, but `git ls-files` needs `/`. The code converts with `.split(sep).join("/")`, so that is fine. Still, the Windows CI run is not yet verified (TASKS.md:31 and BLOCKED.md say so). I confirmed that is documented honestly.

Invariants
- 1 (managed regions): holds. Project files are written only inside the managed block, and the Gemini `context.fileName` is restricted to a plain file name.
- 2 (demote, not forget): not touched this phase.
- 3 (external trust): imports never raise trust. `external` is used for web, document and tool sources, and bundles cannot set trust or file paths.
- 4 (budget): the property test is intact.
- 5 (ledger append-only): the only change is a type-only optional `source.ref`.
- 6 (tombstones): holds for harvest, MCP and both imports (round-1 fix verified).
- 7 (agent forgets need confirmation): bundle tombstones become inbox forget requests, not direct forgets.
- 8 (no network): none added.
- 9 (tests never touch the real home): `fakeHome` is used, and TMPDIR is rooted per file and cleaned up.
- 10 (never write agents' auto-memory): holds.

Security notes (all fine)
- `.mem` import rejects absolute paths, `..`, backslashes, symlinks and realpath escapes.
- File size is capped at 64 MiB.
- Fact file paths are contained in `facts/`.
- Priority is validated.
- Bundle scope is checked against `SCOPE_RE`.
- Secrets are parked, not committed.
- Export omits secrets and writes files 0600 and directories 0700.

| Task | Met? | Evidence |
| --- | --- | --- |
| 1 Gemini CLI adapter | Yes | test/gemini.test.ts covers the block, harvest, `context.fileName` and rejection of a non-plain name. The fixture is synthetic with SOURCE.md, TODO(verify) in docs/ADAPTERS.md:17 and BLOCKED.md. |
| 2 OpenCode adapter | Yes | test/opencode.test.ts covers never creating the file by default, `create=true`, XDG and doctor notes. |
| 3 ChatGPT import | Yes | test/import-chatgpt.test.ts covers the fixture, screening and poison to the inbox. It also covers tombstone refusal and the `git status` clean check. docs/ADAPTERS.md:39 carries TODO(verify). |
| 4 Inbox TUI | Yes | test/tui.test.ts covers a, r, s, q, `n` for secrets, an empty inbox and unique cids. |
| 5 `.mem` export and import | Yes | test/canonical.test.ts passes all official vectors. test/mem.test.ts covers the official sample bundles, tamper and escape rejection, tombstone-first handling, forget-then-import and the directory errors. It claims L0 only, which is honest. |
| 6 Project scopes | Yes | test/projects.test.ts covers project-only projection, git exclude, tracked-file refusal, dry-run, remote matching and quarantined scope retention. The one gap is the symlink guard bypass above (MINOR). |
| 7 Cursor adapter | Yes | test/cursor.test.ts has a golden file and covers frontmatter preservation, git exclude and the no-project case. The fixture is synthetic with TODO(verify). |
| Round-1 fixes (2 MAJOR, 5 MINOR) | Yes | Code and tests confirmed as listed in the Summary. Docs match: PHASE-2.md "Review responses", TASKS.md decisions of 2026-12-01 and SECURITY.md. |

npm run check: PASS. tsc is clean, `biome check` reports "Checked 65 files" with no findings, and vitest shows 23 files with 167 passed and 1 skipped.
