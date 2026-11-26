# ChatGPT memory-export text: third-party fixture (not from a real account)

Copied unmodified from the Portable Memory reference implementation (MIT license):
https://github.com/MacPaw/portable-memory/tree/f341f0703d739edfdf94eba58e66a4cc7c925df7/Conformance/fixtures/transfer

- `sample-export.txt`: "the pasted text that ChatGPT, Claude, and Gemini exchange today when a user runs the
  standard memory-export prompt" (format: `[date saved, if available] - memory content`, in one code block).
- `expected-episode.jsonl`: the parsed memories the reference SDKs produce from it. memplane's test checks it
  extracts the same memory texts (and sections).

OpenAI does not document an export format for saved memories (TODO(verify)): a real export from Max's account
would confirm it (BLOCKED.md). Copied 2026-11-26.
