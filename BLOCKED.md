# Blocked: things only Max can do

Nothing here stops the work. Each item says exactly what is needed.

## Phase 1 (v0.1)

- **Real agent files for golden fixtures.** The fixtures in `test/fixtures/<agent>/` are SYNTHETIC (see each
  `SOURCE.md`). Copy your real files, with private lines replaced but whitespace, headers and delimiters kept:
  `~/.hermes/memories/USER.md` and `MEMORY.md`, `~/.hermes/config.yaml` (only the `memory:` section),
  `~/.claude/CLAUDE.md`, one `~/.claude/projects/<p>/memory/MEMORY.md`, `~/.codex/AGENTS.md`,
  `~/.codex/memories/` (or `memories_v2/`) listing + one file, OpenClaw `USER.md` / `MEMORY.md`. Then remove
  `TODO(verify)` where the real file confirms the format.
- **Gemini CLI files (phase 2).** A scrubbed real `~/.gemini/GEMINI.md`, and `~/.gemini/settings.json` if it sets
  `context.fileName`. Also: where Gemini keeps its "per-project private memory folder" (docs do not say), and
  whether it still saves under a `## Gemini Added Memories` heading.
- **OpenCode file (phase 2).** A scrubbed real `~/.config/opencode/AGENTS.md`, and whether OpenCode honors
  `XDG_CONFIG_HOME` (memplane assumes it does).
- **ChatGPT export (phase 2).** OpenAI documents no export format for saved memories. Paste what ChatGPT gives you
  for "list everything you remember about me, one per line, in a code block" (scrubbed) so the parser can be
  checked against it; today's fixture is the Portable Memory reference sample.
- **Cursor (phase 2).** Open a project that has `.cursor/rules/memplane.mdc` in Cursor and confirm the rule is
  applied (Settings > Rules shows it as Always). Also: is `~/.cursor` the right way to detect Cursor, and are
  User Rules readable from disk anywhere (memplane assumes not)?
- **Codex `memories_v2/` layout.** Not documented (https://learn.chatgpt.com/docs/customization/memories says only
  "generated summaries and supporting evidence"). memplane harvests `*.md` bullet lines from it read-only.
  Need: `ls -R ~/.codex/memories_v2` from a real install.
- **Windows CI.** `.github/workflows/ci.yml` runs windows-latest, but nothing was pushed (pushing is yours).
  Push the branch and send me the failing log, if any.
- **npm release 0.1.0.** Claim `memplane` on npm (and the GitHub org), then `npm publish`. The plugin's
  `mcp.json` runs `npx memplane mcp`, which only works once the package is published.
- **Demo GIF.** `vhs` is not installed here. Install it (`pacman -S vhs` or https://github.com/charmbracelet/vhs)
  and run `npm run build && vhs demo/demo.tape`; it writes `demo/demo.gif`. Then replace the placeholder comment
  at the top of README.md with `![memplane demo](demo/demo.gif)` and commit both together (the README must not
  link to a GIF that is not committed). `demo/demo.sh` already runs end to end (tested).
- **Claude Code plugin install (optional).** Verified without installing: `claude plugin validate plugin` passes,
  and `claude --plugin-dir ./plugin plugin details memplane` loads the skill and the MCP server. A persistent install
  changes your `~/.claude` settings, so it is yours to do. The listing icon (`plugin/.claude-plugin/icon.png`,
  512-2048 px square) is only needed to submit to Anthropic's directory.
