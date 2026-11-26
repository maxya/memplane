# Start here

## 1. Set up (2 minutes)

```bash
cd memplane
npm install          # Node 22+ and git 2.32+ required
npm run check        # typecheck + lint + 16 tests, should be green
npm run build
```

## 2. Open it in Claude Code

```bash
claude
```

Claude Code reads `CLAUDE.md` automatically. Good first prompts:

- `/sandbox-demo`: runs the whole product in a throwaway HOME so you can see it work.
- `/next-task`: picks the next item in `TASKS.md`, writes the tests first, implements it, and runs checks.
- "Walk me through src/sync/engine.ts and the invariants it protects."

## 3. Things only you can do

- Claim the names: `github.com/memplane` (check it is free), `npm publish` a 0.0.1 placeholder, PyPI, a domain.
- Provide real agent files for the golden fixtures (first M1 task): copy your `~/.hermes/memories/*.md`,
  `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md` and OpenClaw `USER.md`/`MEMORY.md`, with private lines
  replaced, into `test/fixtures/<agent>/`.
- Before running against your real agents: back up their memory folders, then
  `node dist/cli.js sync --dry-run`, then `--target hermes` (one agent at a time).

## 4. Push it

```bash
git remote add origin git@github.com:<you>/memplane.git
git push -u origin main
```

The CI workflow tests Linux, macOS and Windows on Node 22 and 24. Windows has not been run yet.
