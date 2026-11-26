# memplane store format, v0 (draft)

This document is the part other tools can adopt. The CLI is one implementation of it.

## 1. Layout

```text
<store>/                       # a git repository, default ~/.memplane
├── memplane.toml              # targets, budgets, policy
├── facts/                     # human-editable Markdown; the source of truth for fact text
│   ├── profile.md             # who the user is            -> "profile" role targets
│   ├── preferences.md         # how agents should behave   -> "profile" role targets
│   ├── environment.md         # machines, tools, services  -> "memory" role targets
│   ├── general.md             # default for `memplane add`
│   ├── from-<agent>.md        # facts harvested from an agent's memory files -> "memory" role
│   └── from-<agent>-profile.md # facts harvested from an agent's profile file -> "profile" role
├── inbox/pending.jsonl        # quarantined candidates and forget requests (mutable)
└── .memplane/
    ├── ledger.jsonl           # provenance events, append-only, merge=union
    ├── tombstones.jsonl       # forgotten ids + content hashes, append-only, merge=union
    ├── state/<target>.json    # per-machine projection state (git-ignored)
    ├── quarantine/            # parked secrets, never committed (git-ignored, 0600)
    ├── secret-allow.jsonl     # hashes of texts the user cleared as not secret (committed; hashes only)
    └── index.sqlite           # derived full-text index (git-ignored)
```

Text files in the store are UTF-8 with LF line endings in git (`.gitattributes`: `* text=auto eol=lf`).
Readers MUST also accept CRLF.

## 2. Fact lines

A fact is one Markdown list item ending with a caret and an id:

```markdown
- Prefers concise answers; skip preamble #style ^m01jdx4k2q8w7c5b3n0p9r6t2v
```

- Grammar: `^\s*[-*]\s+(?<body>.+?)\s+\^(?<id>m[0-9a-z]{10,26})\s*$`
- `id`: `m` + a lowercased ULID (26 chars). Stable for the life of the fact.
- `#tags` inside the body are optional and removed from the text.
- Any other line (headings, prose) is ignored. Files may have YAML frontmatter.
- The text is a single line. Agents see only the text: no id, no tags.

## 3. Ledger events

One JSON object per line in `.memplane/ledger.jsonl`:

```json
{"v":0,"id":"m01...","op":"add","at":"2026-11-25T23:10:00Z","by":"agent:hermes","via":"harvest",
 "trust":"agent-inferred","scope":"global","priority":"normal","hash":"9f2c...",
 "source":{"kind":"native-file","path":"/home/u/.hermes/memories/MEMORY.md"}}
```

| Field | Meaning |
| --- | --- |
| `v` | Format version (0) |
| `id` | Fact id |
| `op` | `add`, `update`, `confirm`, `demote`, `forget`, `project` |
| `at` | ISO 8601 UTC timestamp |
| `by` | `user` or `agent:<name>` |
| `via` | `cli`, `edit`, `harvest`, `mcp`, `inbox`, `import` |
| `trust` | `user-stated`, `user-confirmed`, `agent-inferred`, `external` |
| `scope` | `global`, `project:<slug>`, `agent:<name>` |
| `priority` | `pin`, `high`, `normal`, `low` |
| `target` | For `demote`: the agent the fact is hidden from |
| `hash` | First 16 hex chars of SHA-256 of the NFC-normalized, trimmed text |
| `source` | Where the fact came from (`kind`, optional `path`, `sha`) |

**Folding.** Sort events by `at`, then apply in order. Events for an id before its `add` are ignored.
`forget` is terminal. `demote` adds `target` to the fact's demoted set. `confirm` sets trust
(default `user-confirmed`) and `confirmedAt`.

## 4. Trust

| Level | Projected by default |
| --- | --- |
| `user-stated` | yes |
| `user-confirmed` | yes |
| `agent-inferred` | yes, if it passes screening |
| `external` | never, always quarantined |

Implementations MUST NOT project `external` facts or let configuration auto-accept them.

## 5. Tombstones

`{"id":"m01...","hash":"9f2c...","at":"..."}` per line. An implementation MUST NOT harvest an entry
whose hash matches a tombstone, and SHOULD remove such entries from agent files on the next sync.

## 6. Projection rules

- Content outside an implementation's managed region of an agent file MUST be preserved byte for byte.
- An agent removing a projected entry means `demote` for that agent, not `forget`.
- Output MUST NOT exceed the target's budget.

## 7. Compatibility

Export to and import from the Portable Memory `.mem` format is planned (v0.2). Field names here were
chosen to map cleanly onto it.
