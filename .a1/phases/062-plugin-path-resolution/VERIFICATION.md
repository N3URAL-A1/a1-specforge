# Verification: 062-plugin-path-resolution

**Verdict: PASS** for the live part (SC-001, FR-010 b). The suite part is listed below.

## Live measurement

- Date: 2026-12-23, Claude Code 2.1.356, model sonnet. Two runs with the same result: at 746367f and, after the fixes of review round 1, at ae2989e.
- Valid measured commit: ae2989e9a94baa82a336b71ae4c02af8e346ff1c. A later commit that touches `skills/` or `agents/` makes this result invalid.
- Set-up: `claude -p` with `--plugin-dir <worktree>`, started in an empty git project outside the clone, the three `CLAUDE_*` path variables unset. Only the CLI of the worktree was allowed, so a guessed path would have been denied.
- Read from the event stream, not from the summary of the model:

```text
main     | error=false | node <worktree>/_shared/a1-tools.cjs code-scope list --stale-days 7
subagent | error=false | node <worktree>/_shared/a1-tools.cjs phantom list-tasks .a1/phases/probe/PLAN.md
filled=true literal=false LIVE PASS
```

- Both the skill a1-progress and the agent a1-victor-verifier printed the Paths line with the real path of the worktree (`<worktree>` above), not the variable name. 2 of 2, before the change 0 of 2.

## Suites

All 34 suites of the plan exit 0 in the outer sandbox at 55e53d0; a1-gates-lint, a1-pr-review, both lints and a1-xprov a to c again at 746367f. After review round 1, at ae2989e, the suites that pin a changed file ran again, all exit 0. The Check: 166 files, 0 findings, 3 open lines (065, 066).

## Not measured

- An installation from the marketplace. `--plugin-dir` uses the same replacement of the variable, but the cache path was not part of this run.
- An install path with spaces.
