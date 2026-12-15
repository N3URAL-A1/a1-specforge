# Wave 1 evidence (047-needs-hull-reason): cases first, RED proof

Run on the aiserver inside `_shared/bin/outer-sandbox.sh` of this worktree (TMPDIR=/var/tmp/ai-harness-7). Base = origin/main c74fb55.

## Pre-wave counts (origin/main code, measured in the hull)

| suite | passed | failed | secs |
|---|---|---|---|
| a1-pr-merge-check | 364 | 0 | 45 |
| a1-verify (run-tests.sh) | 775 | 0 | 103 |
| a1-feature-verify | 381 | 0 | 79 |
| a1-exit2-audit | 36 | 0 | 1 |
| a1-outer-sandbox | 928 (11 skipped) | 0 | 124 |
| a1-gates-lint | 117 | 0 | 11 |

## RED proof

`git archive c74fb55` extracted into the hull's /tmp, `A1_FX_TOOLS=<snap>/_shared/a1-tools.cjs bash _test-fixtures/a1-pr-merge-check/run-tests.sh`:
`a1-pr-merge-check: 380 passed, 27 failed`. 364 pre-existing cases pass, 16 new asserts pass (controls and trivially true parts), 27 new asserts fail.
Red labels: NH1, NH2, NH3, NH5, NH6, NH8, NH9, NH10, NH13, NH14, NH15, NH-DOC. Controls green: NH4, NH7, NH11, NH12.
Deviation from the plan list: NH4 (N2, hull set) cannot fail on the old code, it is a no-change control; it goes red only under mutant M-c (Wave 5).
`lint-tests.sh` in the hull: LINT-RAN files=597, new=0, stale=0.
