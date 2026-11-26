# Contributing

Thanks for helping. The easiest place to start is a new agent adapter (see `docs/ADAPTERS.md`).

1. `npm install`, then `npm run check` (typecheck, lint, tests) must pass.
2. Start with a failing test. Tests must never touch your real home directory; use `fakeHome()` from
   `test/helpers.ts`.
3. Adapter changes need a golden-file fixture from a real install, with private lines removed.
4. Keep the invariants in `CLAUDE.md` intact. Each has a test.
5. One logical change per pull request, with an imperative commit message.

By contributing you agree your contribution is licensed under Apache-2.0.
