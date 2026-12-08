---
type: bug-report
project: a1-specforge
bug_slug: suite-runner-sandbox-red
title: "a1-suite-runner cases X3-sigint, X4-sigint, WD5b fail inside the draft outer sandbox (red on base and head)"
status: reported
severity: minor
reported_at: 2026-12-08T17:20Z
reporter: "ai-harness-7 (feature 045 wave 1 measurement; GitHub issue #186)"
affected_repos:
  - a1-specforge
related_deploy: unknown
duplicate_of: null
class_query:
  - pattern: X3-sigint|X4-sigint|WD5b
  - glob: _test-fixtures/a1-suite-runner/**
  - engine: grep -E
root_site: unknown
phase_history:
  - phase=report completed=2026-12-08T17:20:00.000Z
recommended_code_agent: null
fix_commit: null
verify_result: null
tags:
  - bug
  - project/a1-specforge
---

# Bug: a1-suite-runner cases X3-sigint, X4-sigint, WD5b fail inside the draft outer sandbox

## Symptom

Inside the draft outer sandbox (`outer-sbx.sh`, sha256 prefix c5ff3b799c5c) the suite `_test-fixtures/a1-suite-runner/run-tests.sh` fails three cases: `X3-sigint`, `X4-sigint`, `WD5b`. In CI (no sandbox) the suite is green.

## Reproduction Steps

1. Check out main in the primary checkout (measured on 4a449c8 plus the 045 commits, and by `pr merge-check` on the head of PR #189).
2. Run `bash outer-sbx.sh <checkout> -- bash _test-fixtures/a1-suite-runner/run-tests.sh`.
3. Three cases fail.

Expected: the suite is green inside the sandbox as it is in CI.
Actual: X3-sigint, X4-sigint, WD5b red, identically before and after the 045 change (issue #186: main 4a449c8 plus 045 commits) and reported `red_on_base_and_head` for the suite by `pr merge-check` on PR #189 (base bd9af74, head ea1a1d7). The failing case ids were measured on 4a449c8 only.

## Environment

- OS: Linux 7.0 (aiserver), bwrap-based draft sandbox
- Commit: see Reproduction Steps
- Network: sandboxed

## Frequency

every sandbox run measured so far (two merge-check runs and the wave-1 runs); not measured over more runs

## Impact

`pr merge-check` reports `base_red_unreported` for any PR that has to run locally (verify.json changed). Needs `--bug` with this report. CI is not affected.

## Affected Components

- Repo: a1-specforge
- Suspected: `_test-fixtures/a1-suite-runner/run-tests.sh` cases X3-sigint, X4-sigint, WD5b; the draft sandbox (signal delivery, run-dir naming `outer.XXXX`). Not part of PR #189 (the change does not touch the runner).

## Recent Changes

None in the runner. The sandbox is the draft; the shipped hull is feature 047.

## Diagnosis (Phase 02 — not yet done)

**Hypothesis:** unconfirmed: the sandbox changes signal delivery or run-dir naming that these cases depend on.
**Evidence:** red before and after, identical on base and head; green in CI.
**Confidence:** low
**Suggested fix approach:** find the cause (sandbox vs. suite assumption); fix the suite or the hull (047) so the suite is green inside the sandbox.

## Notes

GitHub issue #186. Related: `a1-xprov` EV14 (socket refusal, empty `/run` in the sandbox) belongs to feature 038 and is not part of this report.
