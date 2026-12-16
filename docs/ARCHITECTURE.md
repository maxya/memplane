# Architecture

One git repo is the source of truth. Adapters translate between it and each agent's native files,
a compiler decides what goes where, and the MCP server reads a rebuildable index.

```text
 agents' own files                 sync engine                       ~/.memplane (git)
┌──────────────────┐   write   ┌──────────────┐      facts     ┌──────────────────────┐
│ Claude Code      │ <──────── │  Compiler    │ <───────────── │ facts/*.md           │
│ Codex            │           └──────────────┘                │ ledger.jsonl         │
│ Hermes           │           ┌──────────────┐     accept     │ tombstones.jsonl     │
│ OpenClaw         │           │  Policy      │ ─────────────> └──────────────────────┘
└──────────────────┘           └──────────────┘                ┌──────────────────────┐
         │             read    ┌──────────────┐   quarantine   │ inbox/pending.jsonl  │
         └───────────────────> │  Harvester   │ ─(via policy)> └──────────────────────┘
                               └──────────────┘                ┌──────────────────────┐
                                                               │ index (FTS5) -> MCP  │
                                                               └──────────────────────┘
```

## One sync (`src/sync/run.ts`)

1. Take `.memplane/sync.lock`. CLI, inbox and MCP writers share this lock. After ten minutes,
   memplane checks the owner PID and keeps the lock if the process is still running.
2. Register hand edits: facts typed into `facts/*.md` without a ledger entry get an `add` event
   (`user-stated`, `via: edit`); edited text gets an `update` event. Then the secret scan moves any fact or
   inbox item holding a key-shaped string out of git (see SECURITY.md).
3. Harvest read-only sources once (agent auto memory, user text outside our block; see ADAPTERS.md).
4. For each enabled, detected adapter and each of its files, call `syncFile` (`src/sync/engine.ts`):
   - read the file's entries and split them into **ours** (hash matches what we projected last time)
     and **theirs**;
   - drop entries whose hash matches a tombstone (forget everywhere);
   - ours that disappeared become **demoted** for this agent only, unless the agent edited one in place
     (paired with a new entry: an `update` is proposed instead);
   - new theirs become **harvested** candidates;
   - compile eligible facts for this file's role into the budget left after theirs, capped at
     `share_of_budget`, and skip facts already present as theirs;
   - write atomically if the content changed (temp file + mtime check + rename).
5. Harvested candidates go through `screen` and `decide`: accepted ones are added to
   `facts/from-<agent>.md` (or `facts/from-<agent>-profile.md` when harvested from a `profile` file); the rest go to the inbox.
6. If anything was accepted, run a second pass so it reaches every other agent now.
7. Secret scan again, then commit with trailers (`Memplane-Targets`, `Memplane-Harvested`).

## Watch (`src/sync/watch.ts`)

`memplane watch` syncs on change and on a timer. It watches the directories of every target and source file, `memplane.toml` and `facts/` (directories, because files are replaced atomically), waits 2 s after the last change, and also
syncs every 10 minutes. It takes the same lock as `memplane sync`: a busy lock skips that tick. After each
sync it records the mtimes it left behind, so its own writes do not trigger another sync. One log line per sync.

## Roles

| Role | Facts it receives | Files |
| --- | --- | --- |
| `profile` | `facts/profile.md`, `facts/preferences.md`, `facts/from-<agent>-profile.md` | Hermes `USER.md`, OpenClaw `USER.md` |
| `memory` | every other fact file | Hermes `MEMORY.md`, OpenClaw `MEMORY.md` |
| `all` | everything | Claude Code `~/.claude/CLAUDE.md`, Codex `AGENTS.md` |

Project files (`[projects.<slug>]`, see ADAPTERS.md) get only their project's facts (Cursor's rule also
gets global facts), and entries harvested from them are scoped to the project. User-level files get only
global facts, plus any scopes listed under `scopes` in memplane.toml.

## Why hashes, not markers

Projected entries carry no ids or comments. memplane recognizes its own entries by a hash of their
text stored in `.memplane/state/<target>.json`. This costs none of an agent's budget and keeps the
agent's view of its memory clean. The trade-off: an in-place edit by the agent looks like "ours
removed + theirs added". memplane pairs the two when their token Jaccard similarity is above 0.6
(`src/core/pair.ts`) and proposes an `update` of the same fact instead of a demote plus a new fact.
The update is screened like any harvest: if it fails, it waits in the inbox (kind `update`), the
agent keeps its edited entry as its own (never removed), and the fact is demoted for that agent.

## Modules

See the Layout table in `CLAUDE.md`.
