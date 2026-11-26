# Changelog

## 0.1.0 (2026-11-26, not published)

MVP. Built and reviewed in phase 1 (`docs/phases/PHASE-1.md`).

### Added

- Hermes adapter matches Hermes's own on-disk format (from its source): full `\n§\n` delimiter, no trailing
  newline, BOM and CRLF tolerated, multi-line entries. Limits read from `~/.hermes/config.yaml`; a disabled store is skipped.
- Read-only harvest sources: Claude Code auto memory (by note `type`), Codex `memories/` and `memories_v2/`,
  user bullets in OpenClaw `USER.md`/`MEMORY.md` outside memplane's block. Never written; listed by `doctor`.
- Edited-entry pairing: an agent's in-place edit of a projected entry becomes an `update` of the same fact.
- Secret scan before projection and before every commit; secrets are parked outside git, the inbox keeps a
  redacted copy; `inbox approve --not-a-secret` for false positives.
- `memplane forget --purge --yes`: removes a fact's text from every commit (built-in git plumbing rewrite;
  `--filter-repo` optional).
- `memplane watch`: debounced sync on file changes plus a 10-minute interval, sharing the sync lock.
- Plugin bundle in `plugin/`: Agent Plugins 1.0.0 and Claude Code manifests, the memplane skill, the MCP server.
- `demo/demo.sh` (30-second demo in a throwaway HOME) and `demo/demo.tape` for vhs.

### Fixed

- Entries harvested from a profile file (`USER.md`) no longer leak into every `MEMORY.md`.
- Appending the managed block keeps the user's file as an exact prefix; CRLF files stay CRLF; an orphan begin
  marker is never treated as ours.
- Atomic writes follow symlinks (also dangling ones), keep file modes, and retry Windows sharing violations.
- The store pins LF line endings in git; CRLF store files are read correctly.
- Tests no longer read the developer's global git config.

### Not done (see BLOCKED.md)

- Real agent files for the golden fixtures (current fixtures are SYNTHETIC), a windows-latest CI run, the demo
  GIF, and the npm release.
