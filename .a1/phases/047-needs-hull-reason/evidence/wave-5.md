# Wave 5 evidence (047-needs-hull-reason): mutant arms, full run

All runs inside `_shared/bin/outer-sandbox.sh` of this worktree (TMPDIR=/var/tmp/ai-harness-7).

## Mutant arms (in cases-needs-hull.sh, run with the suite)
Seven arms, all "killed": a detection off (NH1, NH2), b NEVER_PRE_EXISTING entry removed (NH1, NH6), c hull/env condition removed (NH4),
d merge-check split removed (NH3, NH5), e bare_run not set on runner-path records (NH9), f 98 checked before timeout (NH16), g signal guard removed (NH16).
Each arm fails with a not-applied needle if the line is missing. Case NH16 is new (real exported commandReason()), added because a timed-out command never exits 98 through the real runner (SIGKILL gives a signal), so NH12 alone cannot pin the order.

## Counts, a1-pr-merge-check suite
origin/main 364 passed, 0 failed, 45 s -> HEAD 418 passed, 0 failed, 55 s (+10 s, under the 60 s limit of R2).

## Full run `bash bin/run-suites.sh` in the hull
origin/main (c74fb55, detached checkout): 76 suites PASS, rc 0, 541 s.
HEAD: 76 suites PASS, rc 0, 543 s.
Per-suite count diff (sorted name and count of both tables): only `a1-pr-merge-check/run-tests.sh` 364 -> 418. Every other count is equal.

## Other gates
`node _shared/a1-tools.cjs product validate`: valid true, no errors, no warnings. `lint-tests.sh`: LINT-RAN files=597, new=0, stale=0. `a1-tools gates lint`: findings [].
