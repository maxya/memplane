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
| `source` | Where the fact came from (`kind`, optional `path`, `sha`, and `ref`: the record's id in the source system, e.g. a `.mem` episode id) |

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

`{"id":"m01...","hash":"9f2c...","at":"..."}` per line. An implementation MUST NOT harvest or import an entry
whose hash matches a tombstone, and SHOULD remove such entries from agent files on the next sync. The match is
on the hash of the projected text after removing tags and collapsing whitespace, so a reworded text (other case or punctuation) is a new fact.

## 6. Projection rules

- Content outside an implementation's managed region of an agent file MUST be preserved byte for byte.
- An agent removing a projected entry means `demote` for that agent, not `forget`.
- Output MUST NOT exceed the target's budget.

## 7. Compatibility: Portable Memory (`.mem`)

Implementations SHOULD export and import Portable Memory bundles (spec v1.1,
https://github.com/MacPaw/portable-memory). The reference CLI claims conformance level **L0** (valid,
checksum-clean, Canonical JSON export; checked against the official vectors and fixtures).

| memplane | `.mem` |
| --- | --- |
| fact | `episode`: `id` = `ep_<fact id>`, `summary` = `details` = text, `categories` = tags, `pinned` = priority `pin`, `contextID` = `ctx_<scope>` for non-global scopes, `sourceType` = `memplane`, `metadata` = `memplane.trust` / `.scope` / `.priority` / `.file` |
| tombstone | `audit/tombstones.jsonl`: `op: delete`, `targetKind: episode`, `targetID: ep_<fact id>`, opaque `actor` |

Import rules (normative for implementations of this spec):

- Verify every file listed in the manifest (path inside the bundle, no symlinks, size bound, SHA-256, byte
  count, `CHECKSUMS`, `bundleDigest`) before applying anything.
- Apply tombstones first. A tombstoned episode MUST NOT be imported. A tombstone matching a local fact (by
  `ep_<id>` or by `source.ref`) MUST become a forget request the user confirms, never a silent delete.
- Imported facts MUST NOT take trust from the bundle: they are `agent-inferred` (or `external` when
  `sourceType` names a web page, document, file, email or tool) and are screened. Bundle metadata MUST NOT
  choose a file path. A `memplane.scope` value is kept if it is a valid scope.
- A `ep_<memplane id>` episode keeps its id when it is free locally, so later tombstones reach it.
