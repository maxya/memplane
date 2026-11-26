---
description: Run the full memplane demo in a throwaway HOME and show the resulting agent files
---

Run this in a temporary HOME so no real agent files are touched, then show me each file's contents
and the store's `git log --oneline`:

```bash
npm run build
export HOME=$(mktemp -d)
mkdir -p $HOME/.claude $HOME/.codex $HOME/.hermes/memories $HOME/.openclaw/workspace
node dist/cli.js init
node dist/cli.js add --file preferences "Uses pnpm, never npm"
node dist/cli.js add --file environment "Self-hosts Gitea for side projects"
node dist/cli.js sync
printf '\n§\nDeploys run through Gitea Actions\n' >> $HOME/.hermes/memories/MEMORY.md
node dist/cli.js sync
node dist/cli.js list
```

Then forget the harvested "Deploys run through Gitea Actions" fact by id, sync again, and confirm it
is gone from all four agents' files.
