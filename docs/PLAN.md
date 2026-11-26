# Plan

Snapshot of the planning doc from 2026-11-25. The live version is the "Git-native agent memory: MVP,
roadmap & build guide" doc.

## The pitch

memplane keeps one git repo of memory and writes it into the memory files every agent already loads.
Every fact records where it came from, facts from untrusted sources stay out until you approve them,
and forgetting a fact removes it from every agent.

## Why this, why now

- Each agent keeps memory in its own format with its own limits, and none of them share it.
- Agent memory is a crowded category (MemPalace, claude-mem, Basic Memory, Memstem, CarryMem). Another
  MCP memory store will not stand out. The open gap is a **control plane over agents' native files**:
  push into each agent's files within its budget, harvest back, track provenance and trust per fact,
  and propagate forgetting.
- It works with today's agent releases because they already read these files at startup.
- Biggest risk: one poisoned fact would spread to every agent. Quarantine is a core feature.

## Competition

| Project | What it is | Gap memplane fills |
| --- | --- | --- |
| MemPalace | Local MCP memory, 48,500+ stars | Its own store; agents must call it |
| claude-mem | Session capture + compression, 70k+ stars | Lossy, Claude-centric |
| Basic Memory | Markdown knowledge graph over MCP, AGPL-3.0, ~4.5K stars | Its own store; AGPL deters companies |
| Memstem | Pulls from Claude Code, OpenClaw, Codex into one store, MIT | Pull-only; no trust model described |
| CarryMem | MCP memory with encrypted pack/unpack, MIT | Snapshot portability, not live sync |
| OpenClaw imports | Copies other agents' memory into `memory/imports/` | One-way |
| Portable Memory (MacPaw) | Proposed `.mem` format | Format only; use it for export |
| OWASP Agent Memory Guard | Poisoning detection middleware | Borrow its detectors |

## MVP (v0.1) definition of done

- [ ] A fact added in any one of the four agents appears in the other three after one `memplane sync` (done in tests)
- [ ] `memplane forget` removes the fact from all four and from search (done in tests)
- [ ] No projection goes over a target's budget (property test: done)
- [ ] No `external` fact is projected without approval (done)
- [ ] User text outside managed blocks never changes (golden tests against real files: M1)
- [ ] Install to first sync under 60 seconds on clean macOS and Linux
- [ ] 30-second demo GIF

## Roadmap

| Phase | Dates (about 10 h/week) | Scope | Gate to move on |
| --- | --- | --- | --- |
| v0.1 MVP | Dec 1 – Jan 10 | 4 adapters, compiler, ledger, forget, MCP | Tests green + demo GIF |
| v0.2 Reach | Jan 11 – Feb 7 | Cursor, Gemini CLI, OpenCode; ChatGPT import; inbox TUI; `.mem` export | 100 weekly installs |
| v0.3 Sync | Feb 8 – Mar 21 | Sync across machines, conflict review, signed facts, team scopes | 30 days with no data loss |
| v1.0 Standard | Mar 22 – May 30 | SPEC 1.0, conformance tests, second implementation, propose to AAIF | A second tool adopts the spec |

## Launch

- Before: demo GIF; README hero line; one-line installs (`npx memplane init`, an Agent Plugin bundle,
  a Hermes plugin, an OpenClaw skill); private test with 10 heavy multi-agent users; blog post
  "Agent memory is a dotfiles problem".
- Day: Show HN with the GIF and a first comment on the security design; r/LocalLLaMA, r/ClaudeAI,
  r/OpenAI; OpenClaw and Hermes Discords; MCP registry, skills.sh, awesome lists. Tuesday to
  Thursday morning, US time.
- After: answer issues within 24 hours for two weeks; label adapter work `good first issue`.

## Name

`memplane` was free on npm and PyPI on 2026-11-25, with no `memplane/memplane` repo on GitHub.
Check `github.com/memplane` yourself before claiming it (GitHub rate-limited the check).
Alternatives: mindrc, dotmind (GitHub org taken by a web agency), memmirror, keepfile.
