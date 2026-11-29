Implement the memplane roadmap in this repo, phase by phase. After each phase, a Sonnet subagent reviews it independently. Work autonomously until every phase is done or a stop condition is hit.

CONTEXT
Follow CLAUDE.md (commands, conventions, 10 invariants). Also read TASKS.md, docs/PLAN.md, docs/ARCHITECTURE.md, docs/ADAPTERS.md and spec/SPEC.md before writing code.
Phases = TASKS.md milestones: Phase 1 = M1 (v0.1), Phase 2 = M2 (v0.2), Phase 3 = M3 (v0.3), Phase 4 = M4 (v1.0).
Keep all progress in files (TASKS.md, docs/phases/PHASE-N.md, git), so you can pick up where you left off after any context compaction.

FOR EACH PHASE N, IN ORDER
1. Preflight: `npm ci`, then `npm run check` must be green. Tag `phase-N-start`.
2. Plan: write docs/phases/PHASE-N.md (tasks in scope, order, design notes, risks, items needing me). Commit "phase N: plan".
3. Implement each task:
   - Write the failing test first, then the smallest change that passes.
   - `npm run check` must be green. Never weaken or skip a test, or disable a lint rule, to get there.
   - Tick the task in TASKS.md, record decisions under "Decisions", and update docs/spec if behavior changed.
   - Commit "phase N: <task>".
4. Review, rounds R = 1..3:
   - Launch a subagent with the Agent tool: model "sonnet", subagent_type "general-purpose". It starts with no context, so give it the full brief below with N and R filled in.
   - Save its report verbatim to .review/phase-N-round-R.md.
   - Fix every BLOCKER and MAJOR. Fix MINORs if cheap; otherwise list them under "Deferred" in the phase doc. If you disagree with a finding, explain under "Review responses" in the phase doc.
   - Commit "phase N: address review round R", then review again with a NEW subagent.
   - On PASS, go to step 5. Never edit earlier .review/ files.
   REVIEWER BRIEF: "You are an independent senior reviewer of the memplane repo, phase N, review round R. You did not write this code. You are strictly read-only: do not edit, create or delete files, and do not commit. Read CLAUDE.md, TASKS.md, docs/phases/PHASE-N.md, any earlier .review/phase-N-* reports (confirm their findings were fixed), `git log --oneline phase-N-start..HEAD` and `git diff phase-N-start..HEAD`. Run `npm run check`. Verify:
   (a) every in-scope task meets its Done criteria, with a test that would fail without the change;
   (b) all CLAUDE.md invariants hold: no writes outside managed regions, demote vs forget, external trust never projected, budgets, append-only ledger, tombstones, no real-home access in tests, no network calls;
   (c) tests are meaningful, with no tautologies or weakened assertions;
   (d) security: injection screening, secrets, file permissions, path traversal and symlinks, Windows paths;
   (e) edge cases: empty or missing files, CRLF, emoji in budgets, concurrent writes, re-running sync;
   (f) docs, spec and TASKS.md match the behavior, and claims about agent file formats cite a source or say TODO(verify).
   Reply in exactly this format. First line: 'VERDICT: PASS' or 'VERDICT: BLOCKING'. Then a short Summary. Then Findings, one per line as '- [BLOCKER|MAJOR|MINOR] path:line: problem. Why it matters. Suggested fix.' (or 'None.'). Then a table: Task | Met? | Evidence. Then the npm run check result. Use BLOCKING if there is any BLOCKER or MAJOR, or if the check fails."
5. Close the phase:
   - Bump package.json to 0.1.0 / 0.2.0 / 0.3.0 / 1.0.0 and add a CHANGELOG.md entry.
   - Add a summary to the phase doc: done, deferred, blocked, review rounds.
   - Commit "phase N: release vX.Y.Z", tag vX.Y.Z, and start the next phase.

SCOPE: ENGINEERING ONLY. For anything below that needs me, record exactly what you need in BLOCKED.md and keep going on everything else:
- Real agent fixture files: build synthetic ones from official docs. Mark them SYNTHETIC in test/fixtures/<agent>/SOURCE.md with the doc URL, and TODO(verify) in code.
- Never claim names, publish to npm/PyPI, git push, or change GitHub settings.
- Demo GIF: write the vhs tape file; render it only if vhs is installed.
- Adoption gates (100 weekly installs, a second implementation, the AAIF proposal) are out of scope. Still build their engineering parts, such as the SPEC 1.0 conformance suite.
- Other agents' file formats (Cursor, Gemini CLI, OpenCode, ChatGPT): check official docs with web search and cite the URLs in docs/ADAPTERS.md. If a format can't be confirmed, use TODO(verify) and list it in BLOCKED.md.
- Multi-machine sync tests use local bare repos. Signing tests use a throwaway ssh-keygen key in a temp dir, or skip with a stated reason.

RULES
- Never touch ~/.hermes, ~/.codex, ~/.openclaw, ~/.memplane, or ~/.claude/CLAUDE.md on this machine. Tests always use fakeHome().
- memplane itself makes no network calls.
- No new runtime dependency without a "Decisions" entry. Zero native deps. Node 22+.
- Spec changes go together with spec/SPEC.md and test updates in the same commit.
- Make small commits, and never rewrite history a review has already seen.

STOP, write the reason at the top of BLOCKED.md, and tell me if:
- a phase is still BLOCKING after review round 3;
- `npm run check` can't go green without breaking a rule;
- a reviewer subagent fails twice in a row;
- a decision only I can make blocks the rest of the phase.

REPORT after each phase: the version tag, tasks done, deferred and blocked items, review rounds and the final verdict, and what I need to do. At the end, give an overall summary and the contents of BLOCKED.md.

Start with Phase 1.
