VERDICT: BLOCKING

Summary: `npm run check` passes (typecheck, biome lint, 76 tests passed, 1 skipped). The phase-1 code is generally solid. Tests for the block-splicing rules, CRLF, edit pairing, secret quarantine, purge, watch and Windows are real and would fail without the change. The blocking issue is a false claim in TASKS.md: it says "version bumped and tagged locally", but package.json, plugin/plugin.json and plugin/.claude-plugin/plugin.json are all still 0.0.1, and `git tag` shows only `phase-1-start`. There is also one data-loss-adjacent concurrency gap in `forget --purge`. No earlier `.review/phase-1-*` reports exist (verified: `.review` is absent), so there were no prior findings to confirm. I did not run a Windows CI run, a real agent, or the filter-repo test, which skips here. The checkbox for task 1 and task 3 is ticked although the fixtures are synthetic.

Findings:
- [MAJOR] TASKS.md:34: Task 12 says "version bumped and tagged locally", which is false. package.json:3 and both plugin manifests are 0.0.1, and the only tag is `phase-1-start`. A false status line misleads the next agent and the release step. Fix: either bump the version in package.json and both plugin manifests (the plugin test should assert they match) and create the local `v0.1.0` tag, or reword the line to "not bumped or tagged; Max does it at release".
- [MAJOR] src/sync/purge.ts:176-213: `purgeFact` does not take the sync lock (`withLock` in run.ts is not used), and `memplane watch` can run `runSync` at the same time. The final `git reset --hard HEAD` in `builtinRewrite` (purge.ts:153) discards any edit to a tracked fact or ledger file that a concurrent sync or the user made after the clean-status check. That breaks the "never destroy uncommitted work" rule. The `update-ref` calls pass the old value, so they are safe. Fix: export `withLock` and wrap `purgeFact` in it; also replace `reset --hard` with `git checkout`/`read-tree` limited to files that differ, after re-checking that the tree is clean.
- [MINOR] src/sync/fsutil.ts:11-24: `writeAtomic` renames a temp file over the target. If `~/.claude/CLAUDE.md` or `AGENTS.md` is a symlink (common with dotfile managers), the symlink is replaced by a regular file and the user's dotfile repo is no longer updated. The 0o600 mode also silently tightens the permissions of an existing 0644 file. This predates phase 1 but is now exercised by the golden tests. Fix: `realpathSync` the target before writing, and copy the original file's mode.
- [MINOR] src/sync/run.ts:200-215: when a harvested source entry matches an existing fact (`created: false`), no demote is recorded. The fact is then projected into the same agent's block as a duplicate of the bullet the user already has outside it. This affects OpenClaw `MEMORY.md` and `USER.md` and Claude auto memory. Fix: demote for `agent` whenever the source entry text equals the fact, not only when `res.created`.
- [MINOR] src/store.ts:280-285: a secret-flagged inbox item can never be approved (`resolveInbox` throws). A false positive of the 32+ character high-entropy rule, such as a long path with digits or a long identifier, permanently ejects a legitimate user-stated fact from `facts/`. Reject is the only action. Fix: offer an explicit `inbox approve --not-a-secret`, or add a per-fact allow hash.
- [MINOR] src/sync/watch.ts:75-83: `snapshot()` runs after the sync, so a user edit made during the sync is recorded as "ours" in `isOurs` and not re-triggered until the 10-minute interval. Fix: take the snapshot of mtimes before `runSync`, or compare per-file mtimes captured at write time.
- [MINOR] TASKS.md:23-25 and src/adapters/hermes.ts: tasks 1 and 3 are ticked `[x]`, but their Done criteria say real fixtures and "TODO(verify) removed". The fixtures are synthetic (each `SOURCE.md` says so, and BLOCKED.md lists the gap) and `TODO(verify)` remains in hermes.ts. This is honestly labelled, but the checkboxes overstate it. Fix: add a "(synthetic fixtures)" note on those lines like tasks 9 and 11 have, or leave them unticked.

| Task | Met? | Evidence |
| --- | --- | --- |
| 1 Hermes format | Mostly (synthetic fixture) | hermes.ts parses on the full `\n§\n` delimiter, handles BOM and CRLF, and writes no trailing newline. test/hermes.test.ts covers it. Format claims cite the Hermes source file and commit, with TODO(verify) kept. |
| 2 Hermes limits | Yes | `parseHermesConfig` with a scoped reader; `max_chars` in memplane.toml wins; fixture config.yaml and tests. |
| 3 Golden fixtures | Mostly (synthetic) | test/golden.test.ts checks bytes outside the block independently of block.ts (prefix kept, replace-in-middle, repeat syncs, CRLF, orphan begin marker). |
| 4 Edit pairing | Yes | src/core/pair.ts (Jaccard > 0.6, one-to-one) and engine integration; test/pair.test.ts. A quarantined edit is handled as a demote so the old text does not reappear. |
| 5 Read-only harvest sources | Yes | sources.ts and run.ts `harvestSource` with per-source `seen` hashes and `doctor` listing; test/sources.test.ts snapshots source bytes. Symlinks are skipped via `isFile()`. Only gap is the duplicate-projection MINOR above. |
| 6 Secret scan | Yes | secrets.ts, `quarantineSecrets` runs before `commitStore` and before projection; the quarantine file is git-ignored and 0600; the inbox holds redacted text; no secret is printed. test/secrets.test.ts. |
| 7 forget --purge | Yes, with caveat | Needs `--yes`, built-in git-plumbing rewrite that keeps metadata, reflog expiry and gc, plus remote warning; test/purge.test.ts checks history, metadata, fsck and pruned blob. Caveat: no lock (MAJOR above). |
| 8 watch | Yes | watch.ts uses debounce, interval and the sync lock, skips a tick when the lock is busy, and logs one line per sync. The test checks the elapsed time against the 2 s debounce and that our own writes do not retrigger. Minor race noted above. |
| 9 Windows | Partial, as declared | CRLF, `~\` expansion, rename retry and separator normalisation in `loadFacts`, with test/windows.test.ts on Linux. The windows-latest run is correctly listed in BLOCKED.md. |
| 10 Plugin packaging | Yes | plugin/ manifests plus a skill copy that `diff -r` shows identical to skills/memplane; test/plugin.test.ts validates against vendored schemas. Not run by me: `claude plugin validate`. |
| 11 README demo | Partial, as declared | demo/demo.sh and demo.tape exist and test/demo.test.ts runs the script; the GIF is blocked on vhs. The README must not link a GIF that is not committed, and BLOCKED.md says so. |
| 12 Release 0.1.0 | No | TASKS.md claims bumped and tagged; versions are still 0.0.1 and there is no tag (MAJOR above). |

Invariants:
- Managed regions: hold. Only the managed block or Hermes' own hashed entries are written, and an orphan begin marker is left alone.
- Demote vs forget: hold. An agent removing our entry demotes it for that agent only.
- External trust never projected: unchanged and still enforced.
- Budgets: unchanged. `cost()` counts code points and the Hermes separator is counted.
- Append-only ledger: hold. The only rewrite of history is the explicit purge.
- Forget is terminal: tombstones are hashes only.
- Tests never touch the real home: hold. test/setup.ts isolates global git config via `GIT_CONFIG_GLOBAL`, and tests use `fakeHome()`.
- No network calls: hold. grep for fetch, http, https and net in src finds nothing.
- Invariant 10 (never write into an agent's own auto memory): hold. Auto memory is read-only and symlinks are skipped.

npm run check result: PASS. tsc clean; biome "Checked 47 files, No fixes applied"; vitest 13 files passed, 76 tests passed, 1 skipped (the filter-repo test, because filter-repo is not installed).
