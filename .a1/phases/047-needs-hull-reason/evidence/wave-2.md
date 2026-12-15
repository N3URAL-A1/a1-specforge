# Wave 2 evidence (047-needs-hull-reason): verify run reason needs_hull

Hull runs (`_shared/bin/outer-sandbox.sh`, TMPDIR=/var/tmp/ai-harness-7), code = verify-run.cjs, verify-base.cjs, RC8b pin; merge-check split not yet in.

| suite | before | after |
|---|---|---|
| a1-pr-merge-check | 364 pass | 387 pass, 20 fail (all 20 are new NH asserts that need Wave 3 or Wave 4) |
| a1-verify run-tests.sh (incl. RC8b, CL2-98, HW5) | 775 / 0 | 775 / 0 |
| a1-feature-verify (golden C2) | 381 / 0 | 381 / 0 |
| a1-exit2-audit | 36 / 0 | 36 / 0 |

Green since this wave: NH4, NH6, NH7, NH8, NH11, NH12, NH15 (and NH5 control parts). Still red until Wave 3: NH1, NH2, NH3, NH5, NH9, NH10, NH13, NH14 (reason shows as `suite_red_on_head` with cause needs_hull).
Still red until Wave 4: NH-DOC (3 asserts).
Design (PD-1): `bare_run` is set on the raw record by `runCommand` (from the run's env snapshot) and by `runnerSides` for runner-path records; `finishCommand` drops it (golden C2 unchanged).
