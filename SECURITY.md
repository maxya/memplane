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
- Key-shaped strings are never committed, projected or kept in the inbox in plain text (see the table).
- Every fact can answer `memplane why <id>`: who wrote it, when, from which file, and at what trust.
- memplane writes only inside its own region of agent files, using atomic writes with an mtime check.

## Threat model

| Threat | Defense |
| --- | --- |
| A web page or tool output plants a "fact" | `external` always quarantined; screening |
| A compromised agent writes poison into its own memory file | Harvested lines are `agent-inferred` and screened; failures wait in the inbox |
| A compromised agent wipes memory through MCP | Forget requests need user confirmation |
| Secrets leak into memory, then into git | Screening flags key-shaped strings (AWS, GitHub, Slack, API keys, private key headers, high-entropy tokens); before projection and before every commit, facts and inbox items holding one are moved out of git: the inbox keeps a redacted copy, the original sits in git-ignored `.memplane/quarantine/` (0600), and approving it is refused unless you confirm it is not a secret (`inbox approve <cid> --not-a-secret`, which allows only that exact text, by hash) |
| An imported file (`.mem` bundle, ChatGPT list) carries poison or tries to raise trust | Imports never take trust or file paths from the file: memories are `agent-inferred` (`external` for web/document/tool sources) and screened. A `.mem` bundle is fully verified (paths inside the bundle, no symlinks, size bound, SHA-256, `CHECKSUMS`, `bundleDigest`) before anything is applied, and its tombstones only queue forget requests |
| A forgotten memory comes back through an import | Every proposal (harvest, MCP, ChatGPT or `.mem` import) is checked against the tombstones first: a forgotten text is never added again |
| A synced `memplane.toml` points `[projects.<slug>] path` somewhere else on another machine | memplane only ever writes `CLAUDE.local.md` or `.cursor/rules/memplane.mdc` there, refuses files git tracks, and `doctor` lists every project path; review the config you pull (M3 multi-machine sync) |
| Personal memory leaks into a team repository | Project facts go only to personal files (`CLAUDE.local.md`, memplane's own Cursor rule). memplane refuses tracked files and project file symlinks. It checks that Git ignores new files after updating the local `.git/info/exclude` |
| Tampering with the store on disk | File permissions; signed commits planned (v0.3); full history in git |
| "Forget" is not really forgotten | Tombstones block re-harvest; `forget <id> --purge --yes` rewrites the store's history so the text is in no commit, then expires reflogs and prunes. Purge stops before forgetting if HEAD is detached or annotated tags could retain old history. Remotes and other clones keep the old history until force-pushed and re-cloned (memplane warns) |

## Reporting a vulnerability

Please use GitHub private vulnerability reporting on this repository. Don't open a public issue.
