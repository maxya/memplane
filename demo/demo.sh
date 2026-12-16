#!/usr/bin/env bash
# The 30-second memplane demo, in a throwaway HOME (never touches your real agents).
# Tell Claude Code a fact, Hermes knows it; forget it once, it is gone everywhere.
# Usage: demo/demo.sh            (uses dist/cli.js; run `npm run build` first)
#        MEMPLANE="npx tsx src/cli.ts" demo/demo.sh
set -euo pipefail
cd "$(dirname "$0")/.."
MP=(node "$PWD/dist/cli.js")
if [[ -n "${MEMPLANE:-}" ]]; then read -r -a MP <<< "$MEMPLANE"; fi
mp() { "${MP[@]}" "$@"; }

HOME="$(mktemp -d)"
export HOME
unset MEMPLANE_HOME CODEX_HOME HERMES_HOME XDG_CONFIG_HOME
trap 'rm -rf -- "$HOME"' EXIT
mkdir -p "$HOME/.claude/projects/demo/memory" "$HOME/.codex" "$HOME/.hermes/memories" "$HOME/.openclaw/workspace"
step() { printf '\n\033[1;36m# %s\033[0m\n' "$*"; }

step "One store for every agent"
mp init >/dev/null
mp doctor | grep -E "detected"

step "You tell Claude Code something; it saves it in its own memory"
cat > "$HOME/.claude/projects/demo/memory/user_tools.md" <<'MD'
---
name: user-tools
metadata:
  type: user
---

- Uses pnpm, never npm
MD
mp sync | grep -E "harvested|updated"

step "Hermes knows it next session"
cat "$HOME/.hermes/memories/USER.md"; echo
step "...and so do Codex and OpenClaw"
grep -h "pnpm" "$HOME/.codex/AGENTS.md" "$HOME/.openclaw/workspace/USER.md"

step "Where did it come from?"
ID="$(mp list | grep "Uses pnpm" | cut -d' ' -f1)"
mp why "$ID" | grep -E '"(trust|by|path)"' | head -3

step "Forget it once"
mp forget "$ID"
mp sync >/dev/null
step "Gone from every agent file memplane writes"
if grep -rq "pnpm" "$HOME/.hermes/memories" "$HOME/.codex/AGENTS.md" "$HOME/.openclaw/workspace"; then
  echo "still there!" >&2
  exit 1
fi
echo "pnpm: not found in Hermes, Codex or OpenClaw"
echo "(Claude's own auto memory is Claude's: memplane only reads it, and will never harvest that line again.)"
