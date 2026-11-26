# Hermes fixtures: SYNTHETIC

These files were not copied from a real install. They were built to match the Hermes source code and docs
exactly, and must be replaced with scrubbed real files (see BLOCKED.md).

- Format source: `tools/memory_tool_store.py` in https://github.com/NousResearch/hermes-agent at commit
  `4fd509e4e089fb140008b8e7226ca1e5c9cbc2f7` (2026-11-06):
  `ENTRY_DELIMITER = "\n§\n"`, the file is `ENTRY_DELIMITER.join(entries)` (no header, no trailing newline),
  read as `utf-8-sig`, parsed by splitting on the full delimiter and stripping each entry.
- Docs: https://hermes-agent.nousresearch.com/docs/user-guide/features/memory (limits, multi-line entries,
  `config.yaml` `memory:` section).
- Built: 2026-11-26.

| File          | What it covers                                                                            |
| ------------- | ----------------------------------------------------------------------------------------- |
| `MEMORY.md`   | Three entries, one multi-line, one containing a bare `§`; no trailing newline             |
| `USER.md`     | Three entries, one with an emoji                                                          |
| `config.yaml` | `memory.memory_char_limit: 3000`, `memory.user_char_limit: 1500` (non-default on purpose) |
