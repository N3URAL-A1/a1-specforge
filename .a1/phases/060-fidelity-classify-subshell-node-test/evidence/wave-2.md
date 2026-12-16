# Wave 2 evidence (060-fidelity-classify-subshell-node-test): wrappers and node --test

Date 2026-12-16. Base for the red proof: 86315f8 (Wave 1 plus the a1-disposition F1 count). All runs through the outer hull, hull TMPDIR `/var/tmp/o`.

## Suite counts (`bash bin/run-suites.sh a1-test-fidelity`)

| State | PASS | FAIL |
|---|---|---|
| Before (86315f8) | 325 | 0 |
| New cases against the 86315f8 lib (red proof) | 346 | 102 |
| After (new lib + new cases) | 448 | 0 |

New cases: 45 explicit (CI16m-w) + 78 matrix cells (CI16m0, 36 new rows, known/dyn; 116 cells in the matrix now) = 123 new PASS lines (448 - 325).
Red on the base: 102. Green on the base (guards): CI16r (6 cases: `(echo hi)`, `timeout 5 sleep 1`, `bash -c "echo x"`, `bash run.sh`, `node script.js`,
`node --test-reporter=spec x.js`) and the matrix rows sub-echo, timeout-sleep, bash-c-echo, bash-script, node-script, node-reporter-only.
Other suites after: a1-ci-audit 1161, a1-disposition 397 (0 FAIL), a1-gates-lint 117 + 50 + 10, `--check-groups` ok (76 suites, 2 ci jobs),
unicode check 0 hits, `lint-tests.sh` LINT-RAN class_count=0 new=0, `node --check` ok.
Sizes: fidelity-ci.cjs 387 lines (< 400), fidelity-ci-shell.cjs 193 (< 300), run-tests.sh 792 (<= 800), every function < 50 lines.

## Mutants (hull scratch copy `$TMPDIR/mut`, one exact-once replacement each; the worktree is untouched)

| # | Mutant | FAIL | Red under it |
|---|---|---|---|
| 1 | `wrapperCmd()` without `xargs` | 6 | CI16o (x2), CI16m0 xargs, xargs-n1 (known, dyn) |
| 2 | `-c` operand not walked (`return null`) | 33 | CI16m, CI16n (x4), CI16s, CI16m0 bash-c family |
| 3 | `strVerdict()` depth check removed | 3 | CI16t depth 6 chain, CI16t direct depth 7 and nested-at-6 |
| 4 | `stripInfo()` never reports the env/time stop | 25 | CI16p, CI16q (x4), CI16s env -i bash -c, CI16m0 env-*, time-p, a1-office-env |
| 5 | `--test` only at `t[1]` | 6 | CI16w (x2), CI16m0 node-script-test, node-reporter-test |
| 6 | `classify()` node --test branch removed | 26 | CI16u (x4), CI16v (x2), CI16w (x2), CI16m0 node-* rows |
| 7 | wrapper reason without a test command (`v !== 'too-deep'`) | 6 | CI16r (timeout 5 sleep 1, bash -c "echo x"), CI16m0 timeout-sleep, bash-c-echo |

## Matrix, old lib vs new lib (116 cells; `shell-forms.cjs` run through the project's own `testNotInCi`)

Against the original base 8d12253: finding -> no finding: 0 cells. No finding -> finding: 4 cells, all the documented FR-002 direction
(`group-cd-then` tests/a.test.ts -> test-not-in-ci; `group-cd-in` both files -> unresolved; `sub-group-nested` `( { cd a; npx vitest run; } )` tests/a.test.ts -> unresolved,
the same group-with-cd class: the old lib ran the command at the root and passed). `test-not-in-ci -> unresolved_ci_match`: 79 cells.
Against 86315f8 (Wave 1): 64 cells changed, all `test-not-in-ci -> unresolved_ci_match` (the new wrapper, node --test and nested rows); nothing else.

## Hostile input (sanity, project lib in the hull)

`xargs` with 30000 operands: 14 ms, wrapper reason. `bash -c "` + 30000 `$(` (unterminated quote): 1 ms, test-not-in-ci (no test command seen, as today).
20000 `(` : 5 ms. 20000 `{ `: 2.3 s (quadratic opener loop of Wave 1 `readSegment`, within the 20 s bound; Wave 3 CI16z measures it). 300 `timeout` lines with 250 operands: 47 ms.

## Coupling check

`grep -rn "fidelity-\*" _test-fixtures`: only `_test-fixtures/a1-disposition/run-tests.sh:294` (the F1 glob, already 14 since Wave 1). Wave 2 adds no lib file. No other suite counts lib files.

## Deviations

1. CI16m1 (the matrix case "again") is not a second block: the single matrix loop (labels `CI16m0 <id> <known|dyn> <file>`) covers the Wave 1 and Wave 2 rows; its expected cell count now comes from `CELLS` exported by `shell-forms.cjs` instead of a literal.
2. `fidelity-ci.cjs` exports one more name, `shellLang` (the object the walker passes to the wrapper reader), so CI16t can call `strVerdict()` with a seeded depth against the real classifier.
3. Depth rule: a `-c` operand at walk depth d is checked at depth d+1; `too-deep` iff that is above `MAX_DEPTH` (6). A 6-script `npm run` chain whose last body is `bash -c` gives `script nesting deeper than 6`; at 5 scripts it gives the wrapper reason.
4. A `-c` string that contains a separator still reaches the walker in pieces (open decision 1): the wrapper reason comes from the rejoined operand, the trailing pieces are walked as today. CI16s covers `bash -c "cd other && npx vitest run"` (wrapper reason, no change to the outer directory beyond today's leak).
