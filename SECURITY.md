# Security

memplane spreads whatever it stores to every agent you use, so a poisoned fact is more dangerous
here than in any single agent. Memory and context poisoning is ASI06 in OWASP's 2026 Agentic Top 10.

## Guarantees

- No network calls unless you add a git remote yourself. No telemetry.
- Facts with `external` trust (tool output, web pages, documents) are never projected and never
  auto-accepted, whatever `memplane.toml` says.
- Harvested and MCP-added facts are screened for instruction-like text, URLs, commands, secrets and
  invisible Unicode; anything that fails goes to the inbox.
- An agent can only *request* a forget through MCP; you confirm it with `memplane inbox`.
- The store directory is created `0700`, and its files `0600`.
- Every fact can answer `memplane why <id>`: who wrote it, when, from which file, and at what trust.
- memplane writes only inside its own region of agent files, using atomic writes with an mtime check.

## Threat model

| Threat | Defense |
| --- | --- |
| A web page or tool output plants a "fact" | `external` always quarantined; screening |
| A compromised agent writes poison into its own memory file | Harvested lines are `agent-inferred` and screened; failures wait in the inbox |
| A compromised agent wipes memory through MCP | Forget requests need user confirmation |
| Secrets leak into memory, then into git | Screening now; pre-commit secret scan planned (TASKS.md) |
| Tampering with the store on disk | File permissions; signed commits planned (v0.3); full history in git |
| "Forget" is not really forgotten | Tombstones block re-harvest; `forget --purge` (planned) rewrites history |

## Reporting a vulnerability

Please use GitHub private vulnerability reporting on this repository. Don't open a public issue.
