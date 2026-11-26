---
description: Pick up the next unchecked task in TASKS.md and finish it end to end
---

1. Read `CLAUDE.md` (invariants) and `TASKS.md`. Pick the first unchecked item in the earliest milestone, unless I named one: $ARGUMENTS
2. Restate the task and its "Done" criteria in two lines. If it needs something only I can provide (a real agent file, an account, a name claim), stop and ask for exactly that.
3. Write the failing test(s) first. Use `fakeHome()`; never touch the real home directory.
4. Implement the smallest change that passes. Keep `src/core/` pure.
5. Run `npm run check`. Fix until green.
6. Tick the box in `TASKS.md`, add any decision to its "Decisions" section, and update `docs/` if behavior or formats changed.
7. Show me a short summary: what changed, which tests prove it, anything left open. Don't commit unless I ask.
