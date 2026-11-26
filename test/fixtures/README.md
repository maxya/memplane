# Fixtures

Golden files copied from real agent installs, one folder per agent:

```text
test/fixtures/
├── hermes/      USER.md, MEMORY.md, config.yaml
├── claude-code/ CLAUDE.md, projects/<p>/memory/MEMORY.md
├── codex/       AGENTS.md, memories/memory_summary.md, memories/MEMORY.md
└── openclaw/    USER.md, MEMORY.md, memory/2026-11-25.md
```

Rules:

- Replace anything private with realistic fake content, but keep the exact structure, delimiters,
  headers and whitespace. Those details are what the tests protect.
- Note the agent version and date each fixture came from in a `SOURCE.md` next to the files.
- Golden tests copy fixtures into a `fakeHome()`, run a sync, and assert that everything outside
  memplane's region is byte-identical.

All fixtures are currently **SYNTHETIC**, built from official docs (and, for Hermes, its source code). Each
`SOURCE.md` cites its sources. Replacing them with scrubbed real files is listed in `BLOCKED.md`.
