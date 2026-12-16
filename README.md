# memplane

**One memory. Every agent. In git.**

memplane keeps one memory store (a plain git repo) in sync with the memory files your agents already
load at startup: **Claude Code, Codex, Hermes, OpenClaw, Gemini CLI, OpenCode and Cursor**. Tell one agent something, and the others
know it next session. Forget it once, and it's gone from all of them.

<!-- Demo GIF goes here once rendered: `npm run build && vhs demo/demo.tape` (writes demo/demo.gif). -->
Try the 30-second demo in a throwaway HOME: `npm run build && demo/demo.sh`.

> Status: v0.1.0, not yet published. Works end to end in tests; agent file formats come from each agent's docs
> (Hermes: its source code) and still need checking against real installs.

## Why

Every agent keeps its own memory in its own format, with its own limits: Hermes caps MEMORY.md at
2,200 characters, Claude Code loads the first 200 lines of its memory index, and Codex caps instructions
at 32 KiB. Nothing carries what you taught one agent over to the next, and nothing removes a fact
everywhere when you change your mind.

## What it does

- **Projects into native files.** Facts are written into each agent's own files, sized to fit each
  agent's budget. No agent plugins or MCP calls are needed for the always-on part.
- **Harvests back.** New entries an agent writes are screened and added to the store, then reach every
  other agent in the same sync.
- **Tracks provenance.** Every fact records who wrote it, when, from which file, and at what trust level.
  Run `memplane why <id>` to see it.
- **Quarantines.** Anything that looks like prompt injection, or that came from tools or the web, waits
  in an inbox for your review.
- **Forgets everywhere.** `memplane forget <id>` removes the fact from every agent file memplane writes
  and keeps it from coming back. memplane never writes to an agent's own auto memory (Claude Code
  `projects/*/memory`, Codex `memories/`): a fact that also lives there stays until that agent drops it,
  but it is never harvested again.
- **Knows your projects.** Project facts go to that project's personal files (Claude Code `CLAUDE.local.md`,
  a Cursor rule), never into files your team commits.
- **Imports and exports.** Bring in ChatGPT's memory list; export or import Portable Memory `.mem` bundles.
- **Uses plain git.** `git log` shows how your memory changed. Sync between machines with your own remote.

## Quick start

```bash
# From the checkout with Node 22.13+ and Git 2.32+
npm ci
npm run build
node dist/cli.js init            # creates ~/.memplane (a private git repo)
node dist/cli.js doctor          # shows which agents were found
node dist/cli.js add --file preferences "Uses pnpm, never npm"
node dist/cli.js sync --dry-run  # preview
node dist/cli.js sync
```

Use an empty directory for a new store. Set `MEMPLANE_HOME` to choose a location.
Both `import chatgpt` and `import mem` support `--dry-run` to count memories without writing.
Use `list --all` to include forgotten IDs without their previous text.

The [plugin](plugin/README.md) uses the npm package, which is pending publication.
To run the local MCP build, replace the example path with your checkout's absolute path.

```json
{ "mcpServers": { "memplane": { "command": "node", "args": ["/path/to/memplane/dist/cli.js", "mcp", "--client", "claude-code"] } } }
```

## How it differs

| | memplane | MCP memory servers | One-way importers |
| --- | --- | --- | --- |
| Works with no agent changes | yes (native files) | needs MCP calls | yes |
| Agent learnings flow back | yes | n/a | no |
| Provenance and trust per fact | yes | varies | no |
| Forget removes it everywhere | yes | from its own store | no |
| Storage | Markdown + git | DB / vectors | copies |

## Commands

`init`, `add`, `list`, `search`, `why`, `forget [--purge --yes]`, `sync [--dry-run] [--target ...]`, `watch`,
`inbox [-i | approve|reject <cid>]`, `import chatgpt [file]`, `export <dir>` / `import mem <dir>` (Portable Memory `.mem`), `project add|list`, `add --here`, `doctor`, `mcp`.

## Docs

- [Plan and roadmap](docs/PLAN.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Agent adapters](docs/ADAPTERS.md)
- [Format spec](spec/SPEC.md)
- [Security](SECURITY.md)

## License

Apache-2.0
