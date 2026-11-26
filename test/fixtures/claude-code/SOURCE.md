# Claude Code fixtures: SYNTHETIC

Not copied from a real install; replace with a scrubbed real `~/.claude/CLAUDE.md` (BLOCKED.md).

- Docs: https://code.claude.com/docs/en/memory (user memory `~/.claude/CLAUDE.md`, `@path` imports; auto memory
  `~/.claude/projects/<project>/memory/` with a `MEMORY.md` index and topic files with a `type` frontmatter field).
- Built: 2026-11-26.

`CLAUDE.md` covers: list items outside our block (must not be read as memory), a fenced block, an `@` import,
trailing spaces, a tab, emoji, no trailing newline, and a user-quoted begin marker with no end marker.

`projects/-home-sam-code-myapi/memory/` is an auto memory directory: a `MEMORY.md` index of links and three
topic files with `metadata.type` frontmatter (`user`, `feedback`, `project`). The exact frontmatter shape and
body style are TODO(verify): the docs say only that `type` is recorded in the frontmatter.
