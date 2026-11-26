# memplane plugin

One package, two manifest formats:

| File | Format | Read by |
| --- | --- | --- |
| `plugin.json`, `mcp.json` | [Agent Plugins 1.0.0](https://agent-plugins.org) | Agent Plugins clients (e.g. VS Code, Copilot CLI) |
| `.claude-plugin/plugin.json`, `.mcp.json` | [Claude Code plugins](https://code.claude.com/docs/en/plugins-reference) | Claude Code |
| `skills/memplane/SKILL.md` | [Agent Skills](https://agentskills.io/specification) | both |

The skill is a copy of `skills/memplane/SKILL.md` at the repo root (a test keeps them identical).
The MCP server runs `npx -y memplane mcp`, so it needs the `memplane` npm package.

Try it in Claude Code for one session, without installing: `claude --plugin-dir ./plugin`.
Check it: `claude plugin validate ./plugin`.
