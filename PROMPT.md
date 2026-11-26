Implement the memplane roadmap in this repo, phase by phase, with an independent Claude Sonnet review after each phase. Work autonomously until all phases are done or a stop condition is hit.

CONTEXT
Read CLAUDE.md first (its commands, conventions and 10 invariants apply to you), then TASKS.md, docs/PLAN.md, docs/ARCHITECTURE.md, docs/ADAPTERS.md, spec/SPEC.md.
Phases = TASKS.md milestones: Phase 1 = M1 (v0.1), Phase 2 = M2 (v0.2), Phase 3 = M3 (v0.3), Phase 4 = M4 (v1.0).

FOR EACH PHASE N, IN ORDER
1. Preflight: `npm ci` and `npm run check` green. Tag `phase-N-start`.
2. Plan: write docs/phases/PHASE-N.md (tasks in scope, order, design notes, risks, items needing me). Commit "phase N: plan".
3. Implement each task: failing test first, smallest change that passes, `npm run check` green, tick it in TASKS.md, record decisions under "Decisions", update docs/spec if behavior changed. Commit "phase N: <task>". Never weaken or skip a test or disable a lint rule to get green.
4. Review with Sonnet, rounds R = 1..3. Run this with escalated permissions (it needs network and my ~/.claude login; ask me to approve):
   mkdir -p .review && claude -p "<REVIEW PROMPT with N, R filled in>" --model sonnet --allowedTools "Read,Grep,Glob,Bash(npm run check),Bash(git diff:*),Bash(git log:*),Bash(git show:*)" --max-turns 60 --no-session-persistence > .review/phase-N-round-R.md
   REVIEW PROMPT: "You are an independent senior reviewer of memplane phase N, round R. You did not write this code; you are read-only. Read CLAUDE.md, TASKS.md, docs/phases/PHASE-N.md, earlier .review/phase-N-* reports, and `git diff phase-N-start..HEAD`. Run `npm run check`. Check: every in-scope task meets its Done criteria with a test that would fail without the change; all CLAUDE.md invariants hold (writes outside managed regions, demote vs forget, external trust, budgets, append-only ledger, tombstones, no real-home access in tests, no network calls); tests are meaningful; security (injection, secrets, permissions, path traversal, Windows paths); edge cases (empty/missing files, CRLF, emoji budgets, concurrent writes, re-running sync); docs/spec/TASKS.md match behavior; format claims cite a source or say TODO(verify). Output: first line 'VERDICT: PASS' or 'VERDICT: BLOCKING'; then Summary; Findings as '- [BLOCKER|MAJOR|MINOR] path:line: problem. Why. Fix.'; a table Task | Met? | Evidence; and the npm run check result. BLOCKING if any BLOCKER or MAJOR, or if check fails."
   Then read the whole report. Fix every BLOCKER and MAJOR. Fix MINORs if cheap; otherwise list them under "Deferred" in the phase doc. If you disagree with a finding, explain under "Review responses" in the phase doc. Commit "phase N: address review round R" and review again. On PASS go to step 5. Never edit .review/ files.
5. Close: bump package.json (0.1.0 / 0.2.0 / 0.3.0 / 1.0.0), add a CHANGELOG.md entry, add a summary to the phase doc (done, deferred, blocked, review rounds), commit "phase N: release vX.Y.Z", tag vX.Y.Z, then start the next phase.

SCOPE: ENGINEERING ONLY. Record each of these in BLOCKED.md with exactly what you need from me, and keep going on everything else:
- Real agent fixture files: build synthetic ones from official docs, mark them SYNTHETIC in test/fixtures/<agent>/SOURCE.md with the doc URL, and add TODO(verify) in code.
- Never claim names, publish to npm/PyPI, git push, or change GitHub settings.
- Demo GIF: write the vhs tape file; render it only if vhs is installed.
- Adoption gates (100 weekly installs, a second implementation, the AAIF proposal) are out of scope; still build their engineering pieces (e.g. the SPEC 1.0 conformance suite).
- Other agents' file formats (Cursor, Gemini CLI, OpenCode, ChatGPT): cite official docs in docs/ADAPTERS.md, or use TODO(verify) and list them in BLOCKED.md.
- Multi-machine sync tests use local bare repos. Signing tests use a throwaway ssh-keygen key in a temp dir, or skip with a stated reason.

RULES
- Never touch ~/.claude, ~/.codex, ~/.hermes, ~/.openclaw or ~/.memplane on this machine; tests always use fakeHome().
- memplane itself makes no network calls. No new runtime dependency without a "Decisions" entry; zero native deps; Node 22+.
- Spec changes go with spec/SPEC.md and test updates in the same commit.
- Small commits; never rewrite history a review has already seen.

STOP (write the reason at the top of BLOCKED.md and tell me) if: a phase is still BLOCKING after round 3; `npm run check` can't go green without breaking a rule; the review command fails twice in a row; or only I can make a decision that blocks the rest of the phase.

REPORT after each phase: version tag, tasks done, deferred and blocked tasks, review rounds and final verdict, and what I need to do. At the end, give an overall summary and the contents of BLOCKED.md.

Start with Phase 1.
