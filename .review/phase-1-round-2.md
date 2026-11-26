VERDICT: PASS

Summary: `npm run check` passes (typecheck, biome, 82 tests passed, 1 skipped). Every round-1 finding (2 MAJOR, 5 MINOR) is fixed in 19cddf5, in code, with a test, and in the docs. I found no BLOCKER or MAJOR. Two MINORs remain. I did not run a Windows CI run, a real agent, the filter-repo test (it skips here), or `claude plugin validate`. Phase-doc claims about those rest on its own notes and BLOCKED.md.

Round-1 confirmation (read from `git diff 6698c0f..HEAD` and the tests):
- TASKS.md task 12 false claim: fixed. It now says "Not published... bump and tag happen at the phase 1 close". package.json and plugin.json are still 0.0.1, consistent with that wording. The bump and the `v0.1.0` tag are still to do at close, and nothing claims them as done.
- Purge without the lock: fixed. `purgeFact` runs under `withLock`, now in `src/sync/lock.ts` and shared with sync and watch. `reset --hard` is replaced by `read-tree -m -u oldHead newHead`, which refuses on local changes. A lock-held test was added in `test/purge.test.ts`.
- Symlinked targets and mode: fixed in `src/sync/fsutil.ts`. `writeAtomic` writes through `realpathSync` and keeps the existing mode, with an explicit `chmod` so the umask does not change it. A golden test covers it.
- Duplicate projection when a source entry matches an existing fact: fixed. `run.ts` now demotes whenever `res.id` is set. A test was added in `sources.test.ts`.
- Secret false positives could never be approved: fixed with `inbox approve --not-a-secret`.
  - The approve path restores the parked text and appends its hash to `.memplane/secret-allow.jsonl`. The file is committed, because `git add -A` picks it up, and it holds hashes only.
  - `looksSecret` and `screenFor` apply the allow list in the scan, the sync filter, the enqueue path and propose.
  - `test/secrets.test.ts` includes a test that a different text holding the same token is still caught.
  - SPEC.md, SECURITY.md and the CLI option text were updated.
- Watch snapshot race: fixed. `snapshot(before, wrote)` accepts new mtimes only for files the sync reported as written, plus fact files. A mid-sync edit therefore still triggers the next sync, and a test injects one via the new `sync` option.
- Tasks 1 and 3 overstated: the lines now carry explicit SYNTHETIC notes, and `TODO(verify)` is kept in hermes.ts. This is honest.

Invariant check (read from the diff and the tests):
- Managed regions: hold.
- Demote vs forget: hold.
- External trust never projected: hold.
- Budgets: hold.
- Append-only ledger: hold. Only the explicit purge rewrites history, and it is lock-guarded.
- Tombstones: hold.
- No network calls: hold. grep for `fetch(`, `node:http` and `node:net` in `src` found nothing.
- Tests use `fakeHome()` and an empty global git config via `test/setup.ts`: hold.
- Invariant 10 (agents' auto memory stays read-only): hold.

Findings:
- [MINOR] src/store.ts:259-268: `secretAllowList` runs `JSON.parse` on every line of `secret-allow.jsonl` with no try/catch, and it is called in every sync pass, `propose` and `enqueue`. A single corrupt or half-written line (a merge conflict marker, a truncated write) makes every sync throw until the file is hand-fixed. Suggested fix: skip unparseable lines. The file is hash-only, so ignoring them fails safe, because the text is then treated as a secret again.
- [MINOR] src/sync/fsutil.ts:17: `writeAtomic` resolves `realpathSync` only when `existsSync(path)` is true. A dangling symlink at the target path therefore counts as absent, and the rename replaces the link with a regular file. This is a rare edge case in dotfile setups. Suggested fix: use `lstatSync` to detect the link, or document it as a known limitation.

Task table:

| Task | Met? | Evidence |
| --- | --- | --- |
| 1 Hermes format | Yes, fixture synthetic and labelled | hermes.ts parses the full `\n§\n` delimiter, handles BOM and CRLF, and writes no trailing newline. `test/hermes.test.ts`. The source and commit are cited, `TODO(verify)` is kept, and BLOCKED.md lists the real-file gap. |
| 2 Hermes limits | Yes | `parseHermesConfig`; `max_chars` in memplane.toml wins; fixture `config.yaml`; tests. |
| 3 Golden fixtures | Yes, synthetic and labelled | `test/golden.test.ts` checks that bytes outside the block are identical after sync and after a repeat sync, including CRLF, emoji and an orphan begin marker. |
| 4 Edited-entry pairing | Yes | `src/core/pair.ts`, `test/pair.test.ts`, and engine integration. A quarantined edit keeps the agent's text. |
| 5 Read-only harvest sources | Yes | `sources.ts`, per-source `seen` hashes, `doctor` lists sources. `test/sources.test.ts` snapshots source bytes. The round-1 duplicate fix is in. |
| 6 Secret scan | Yes | `secrets.ts`, `quarantineSecrets` runs before commit and before projection. The inbox holds redacted text, the quarantine is git-ignored at 0600, and the allow list works as described above. |
| 7 forget --purge | Yes | Requires `--yes`, uses git plumbing, runs under the lock, and uses a two-tree `read-tree` for the working tree. `test/purge.test.ts` covers history, metadata, fsck, and refusal while the lock is held. |
| 8 watch | Yes | Debounce, interval and shared lock. `test/watch.test.ts` covers the 2 s debounce, our own writes not retriggering, and a mid-sync edit still triggering the next sync. |
| 9 Windows | Partial, as declared | CRLF, `~\` expansion, rename retry and `.gitattributes` handling, tested on Linux in `test/windows.test.ts`. The windows-latest run is in BLOCKED.md and the TASKS.md box is correctly unticked. |
| 10 Plugin packaging | Yes | The plugin manifests are validated against the vendored schemas in `test/plugin.test.ts`, and the skill copy matches `skills/memplane`. The phase doc says `claude plugin validate` passed, but I did not run it. |
| 11 README demo | Partial, as declared | `demo/demo.sh` and `demo.tape` exist, and `test/demo.test.ts` runs the script. The GIF is blocked on vhs, the box is unticked, and the README does not link the GIF. |
| 12 Release 0.1.0 | Not done, correctly stated | The box is unticked and the wording is honest. The version bump and tag are still pending at phase close. |

npm run check result: PASS. tsc clean; biome checked 48 files with no fixes needed; vitest 13 files passed, 82 tests passed, 1 skipped (the filter-repo test).
