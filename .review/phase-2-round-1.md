VERDICT: BLOCKING

Summary: `npm run check` passes (typecheck, biome, 157 tests passed and 1 skipped). All 7 tasks exist with tests and docs that match. But both new import paths (`.mem` and ChatGPT) resurrect a fact the user already forgot, which breaks invariant 6. Project and tag metadata are also lost whenever an import or a project-file harvest is quarantined. I confirmed both with throwaway experiments. I ran them as a temporary vitest file under `test/`, with output written to the scratchpad, and deleted it afterwards. `git status` shows only the pre-existing ` M PROMPT.md`. Round-1 phase-1 findings (`.review/phase-1-round-1.md` and `phase-1-round-2.md`, PASS) were fixed per the round-2 report. I did not re-verify them in code beyond reading that report.

Findings
- [MAJOR] src/store.ts:520-545 (`propose`), :150 (`addFactEx`), src/mem.ts:199, src/import.ts:30: imports ignore tombstones, so Forget is not terminal. Repro: add "Likes tabs over spaces", export `.mem`, forget the fact, then run `importMem` on the bundle. The result is `accepted:2, forgetRequests:0` and the fact is live again with a new id. `importChatGPT` with the same text also re-adds it (`accepted:1`). Only `runSync` harvest checks `tombstoneHashes`. This breaks invariant 6 ("tombstone hash blocks re-harvest from any agent") and "forgetting removes it from every agent". The user's ChatGPT export, or a `.mem` taken from another machine, silently brings forgotten memories back. Fix: make `propose`/`addFactEx` refuse any text whose hash is in `tombstoneHashes` (report it as `tombstoned`). Add tests for both import paths that forget, then import, and assert the fact is absent.
- [MAJOR] src/store.ts:413-427 (`InboxItem`), :501-508 (`resolveInbox`), :520-545 (`propose`): the fact's scope and tags are dropped when a proposal is quarantined. `enqueue` receives no scope or tags, and approval calls `addFact` without them. Two consequences:
  - A project-scoped episode in a `.mem` bundle that is quarantined (an external source, or one that fails screening) becomes a global fact once approved.
  - An edit harvested from `CLAUDE.local.md` or `memplane.mdc` that fails screening (`harvestScope = project:<slug>`) also becomes global once approved, and is then projected into every agent's user-level file.
  This leaks project-private memory and breaks the project scope guarantee (task 6, ARCHITECTURE and ADAPTERS claim "user-level files get only global facts"). Fix: add `scope` and `tags` to `InboxItem`, set them in `enqueue` from `propose`, and use them in `resolveInbox`. Test: quarantine a project-scoped fact, approve it, and assert it is not in `~/.claude/CLAUDE.md`.
- [MINOR] src/mem.ts:68-90 (`verify`): a `manifest.files` entry that is null or not an object throws a raw TypeError instead of "Invalid .mem bundle". `CHECKSUMS` is optional: if it is missing, the manifest hash alone is trusted. Fix: validate the entry shape, and decide whether a missing `CHECKSUMS` should be refused.
- [MINOR] src/cli.ts:192: Biome reports 1 info (`useTemplate`). The check still exits 0, but `check` is not lint-clean. Fix: use a template literal.
- [MINOR] src/mem.ts importMem, src/import.ts, `projectAdd`: none of the writes take `withLock`, and `import` does not call `commitStore`. A concurrent `watch` or sync can interleave with ledger or fact appends, and the `memplane.toml` append in `projectAdd` is unlocked too. Imported facts stay uncommitted until the next sync. Fix: wrap these in the shared lock and commit.
- [MINOR] src/projects.ts and src/sync/run.ts projectFiles: `[projects.<slug>] path` lives in `memplane.toml`, which is committed to the store and will be synced in M3. A pulled config could point `path` at any directory on the machine. Writes are limited to `CLAUDE.local.md` or `.cursor/rules/memplane.mdc`, and the git-tracked guard applies, so impact is small. Fix: note it in SECURITY.md, or keep `path` machine-local (outside the synced file).
- [MINOR] src/mem.ts:49 (`exportMem`): if `dir` is an existing file, `readdirSync` throws ENOTDIR instead of a clear message. Fix: check `statSync(dir).isDirectory()` first.

Task table
| Task | Met? | Evidence |
| --- | --- | --- |
| 1 Gemini CLI adapter | Yes | `test/gemini.test.ts` covers the block, harvest, `context.fileName`, a rejected non-plain filename (`plainName`), and the not-installed skip. The fixture is synthetic with TODO(verify) and BLOCKED.md. |
| 2 OpenCode adapter | Yes | `test/opencode.test.ts` covers never creating the file by default, `create = true`, `XDG_CONFIG_HOME`, and doctor notes. It follows the docs, which say OpenCode falls back to `CLAUDE.md`. |
| 3 ChatGPT import | Partially | Parser and screening tests pass against the vendored fixture, and poison is quarantined. It resurrects forgotten facts (finding 1). |
| 4 Inbox TUI | Yes | `test/tui.test.ts` covers approve, reject, skip, quit, secret handling (`n`), empty inbox, and unique cids. The cid collision fix is a real bug fix with a test. |
| 5 `.mem` export and import | Partially | All official canonical-JSON vectors pass, the official sample bundles import, and tampered, escaping and symlinked bundles are rejected. Export is deterministic and omits secrets. Import resurrects forgotten facts (finding 1) and loses scope on quarantine (finding 2). |
| 6 Project scopes | Partially | Tests cover project-only projection, the `.git/info/exclude` guard, refusing tracked files, dry-run writing nothing, and remote matching. Scope is lost when a project-file harvest is quarantined (finding 2). |
| 7 Cursor adapter | Yes | `test/cursor.test.ts` has a golden file, keeps frontmatter edits, applies the git exclude, and writes nothing without a project. The synthetic fixture is documented with TODO(verify). |

Invariants
- Holds by design and tests: 1 (managed regions, plus the Gemini filename path check), 2, 3 (imports are never `user-stated` and cannot choose trust or paths), 4, 5 (`ledger.ts` change is type-only), 7, 8 (no new network calls), 9, 10.
- Broken: 6, via imports (finding 1).
- Edge cases: CRLF is handled in the Gemini and transfer parsers. The sync engine and budgets were not changed in this phase.

npm run check: PASS. `tsc` is clean, `biome check` exits 0 with 1 info (`src/cli.ts:192`), and vitest shows 22 files, 157 passed, 1 skipped. The verdict is BLOCKING because of the two MAJOR findings.
