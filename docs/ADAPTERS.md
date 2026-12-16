# Agent adapters

Write only into files the user owns (instruction files, or managed blocks inside them). Read the
agents' auto-generated memory, but never write to it: Codex and Claude Code rewrite their own memory
files, so writing there would be erased or would fight them.

Status: **verified** = checked against the agent's docs; **TODO(verify)** = needs a real file from a
real install before v0.1 (see TASKS.md).

| Agent | Loaded at session start | Budget | memplane writes | memplane harvests | Status |
| --- | --- | --- | --- | --- | --- |
| Hermes | `~/.hermes/memories/USER.md` and `MEMORY.md`, as a frozen snapshot | 1,375 / 2,200 chars; memplane reads `memory.user_char_limit` / `memory.memory_char_limit` from `config.yaml` (`max_chars` in memplane.toml wins) and skips a store disabled by `memory_enabled` / `user_profile_enabled: false` | Entries in both files, up to `share_of_budget` (default 0.5) | Entries it didn't write | Paths and limits from docs; delimiter verified from source (`"\n§\n"` join, no header, no trailing newline); fixture SYNTHETIC, TODO(verify) with a real file |
| OpenClaw | Workspace `USER.md` and `MEMORY.md` | No hard cap; memplane defaults to 2,000 / 4,000 chars | Managed block in both | Edits inside our block; user bullets in `USER.md` / `MEMORY.md` outside the block (read-only). Daily notes are not harvested (running context, not durable facts) | Paths from docs; default workspace `~/.openclaw/workspace` |
| Claude Code | `~/.claude/CLAUDE.md`, project `CLAUDE.md`, auto-memory `MEMORY.md` index (first 200 lines or 25 KB) | memplane defaults to 4,000 chars | Managed block in `~/.claude/CLAUDE.md` | Edits inside our block; auto memory topic files read-only (`user` type -> profile, `feedback`/untyped -> memory; `project`/`reference` and the `MEMORY.md` index skipped); `autoMemoryDirectory` from `~/.claude/settings.json` | Verified |
| Codex | `$CODEX_HOME/AGENTS.override.md` if present, else `AGENTS.md`, then project files | 32 KiB total (`project_doc_max_bytes`); memplane defaults to 4,000 chars | Managed block in `$CODEX_HOME/AGENTS.md` | Edits inside our block; bullets in `memories/memory_summary.md`, `memories/MEMORY.md` and any `memories_v2/**/*.md`, read-only (contents TODO(verify)) | Verified; `doctor` warns if an override file hides AGENTS.md |
| Gemini CLI | `~/.gemini/GEMINI.md` (global), project and just-in-time `GEMINI.md` files; `context.fileName` in `~/.gemini/settings.json` renames them | No documented cap; memplane defaults to 4,000 chars | Managed block in the global file (first `context.fileName`, if set; only a plain file name is accepted) | Edits inside our block; bullets under a `Gemini Added Memories` heading outside it (TODO(verify): heading) | Paths from docs; fixture SYNTHETIC |
| OpenCode | `~/.config/opencode/AGENTS.md`, then project `AGENTS.md` files; **without the global file it reads `~/.claude/CLAUDE.md`** | No documented cap; memplane defaults to 4,000 chars | Managed block in `~/.config/opencode/AGENTS.md` **only if it exists** (or `create = true`); otherwise OpenCode already gets memplane's block through `~/.claude/CLAUDE.md`, and `doctor` says so | Edits inside our block | Paths from docs; `XDG_CONFIG_HOME` TODO(verify); fixture SYNTHETIC |
| Cursor | Project rules `.cursor/rules/*.mdc` (frontmatter `description`, `globs`, `alwaysApply`); User Rules are stored in Cursor's settings, not a file | No documented cap; memplane defaults to 4,000 chars | Its own rule file `.cursor/rules/memplane.mdc` in each configured project (no user-level file exists) | Edits inside our block (project-scoped) | Format from docs; detection by `~/.cursor` and loading TODO(verify) |

## Project-level files

Facts with scope `project:<slug>` go only to project-level files of the projects in `[projects.<slug>]`
(`memplane project add`), and user-level files get only global facts (plus any scopes listed in `scopes`).

| Agent | Project file | Why this file |
| --- | --- | --- |
| Claude Code | `<repo>/CLAUDE.local.md` | Docs: "Local instructions: personal project-specific preferences" (https://code.claude.com/docs/en/memory) |
| Cursor | `<repo>/.cursor/rules/memplane.mdc` (memplane's own rule, `alwaysApply: true`; gets global facts too) | Cursor User Rules are settings, not a file, so a project rule is the only file-based way in (https://cursor.com/docs/context/rules) |

memplane never puts personal memory into a file the team commits: a project file git already tracks is
refused (reported by `sync` and `doctor`), and an untracked one that is not ignored gets a `/<path>` line in
the repository's local `.git/info/exclude` (never `.gitignore`). Codex, Gemini CLI and OpenCode project files
(`AGENTS.md`, `GEMINI.md`) are shared team files, so memplane does not write project facts there.

## Imports

| Source | Command | Format | Trust |
| --- | --- | --- | --- |
| ChatGPT saved memories | `memplane import chatgpt [file]` (stdin if no file) | The memory-export text ChatGPT, Claude and Gemini produce for the standard export prompt (`[date] - memory`, in a code block; parser matches the Portable Memory reference fixture). OpenAI documents no export format: TODO(verify) with a real export | `agent-inferred`, `by: agent:chatgpt`, `via: import`, screened; a section heading becomes a tag |
| Portable Memory | `memplane import mem <dir>` | Verified .mem directory with episodes and tombstones | Screened as agent-inferred or external. Forget requests require inbox confirmation. |

## Read-only sources

`Adapter.sources()` lists files memplane reads but never writes (invariant 10). Each sync harvests new bullet
lines from them once (per-source `seen` hashes in `.memplane/state/<agent>.json` under `source:<path>`),
screens them like any harvest, and records a `demote` for the source agent on the matching fact (new or
already stored) so the agent does not get a second copy of what it already knows. Tombstoned hashes are never harvested.
`memplane doctor` lists every source it reads.

## Managed block

```markdown
<!-- memplane:begin (managed; edit in ~/.memplane, not here) -->
## Memory (from memplane)
- Prefers concise answers; skip preamble
- Uses pnpm, never npm
<!-- memplane:end -->
```

Everything outside the two comment lines belongs to the user and is never read as memory or changed.

- The block is the first end marker and the last begin marker before it. A begin marker with no end marker
  after it is user text (the user deleted the end line, or quotes the marker).
- A new block is appended after the user's text without trimming it: the original file stays an exact prefix.
- The block uses the file's line ending (CRLF if the file has any CRLF).

## Writing a new adapter

1. For Markdown instruction files, use `blockAdapter()` from `src/adapters/block.ts`; otherwise implement `Adapter` from `src/adapters/types.ts`.
2. Register it in `ADAPTERS` (`src/adapters/agents.ts`) and add a `[targets.<name>]` block to `DEFAULT_CONFIG_TOML`.
3. Add real files to `test/fixtures/<agent>/` and a golden test that proves content outside memplane's region is unchanged.
4. Add a row to the table above with sources for every claim.

## Sources

- Hermes: https://hermes-agent.nousresearch.com/docs/user-guide/features/memory
- Hermes on-disk format: `tools/memory_tool_store.py` in https://github.com/NousResearch/hermes-agent @ `4fd509e` (2026-11-06)
- OpenClaw: https://docs.openclaw.ai/concepts/memory.md
- Claude Code: https://code.claude.com/docs/en/memory
- Codex AGENTS.md: https://developers.openai.com/codex/guides/agents-md
- Codex memories: https://learn.chatgpt.com/docs/customization/memories
- Gemini CLI: https://geminicli.com/docs/cli/gemini-md and https://geminicli.com/docs/tools/memory
- OpenCode: https://opencode.ai/docs/rules/
- Cursor: https://cursor.com/docs/context/rules
