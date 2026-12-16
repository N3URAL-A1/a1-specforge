# Wave 1 evidence (060-fidelity-classify-subshell-node-test): quote-aware tokens, subshell/group scope

Date 2026-12-16. Base: origin/main 8d12253. All runs through the outer hull (`outer-sandbox.sh <worktree> -- ...`), hull TMPDIR `/var/tmp/o`.

## Suite counts (a1-test-fidelity, `bash bin/run-suites.sh a1-test-fidelity`)

| State | PASS | FAIL |
|---|---|---|
| Before (base tree, 8d12253) | 270 | 0 |
| New cases against the base lib (red proof) | 295 | 30 |
| After (new lib + new cases) | 325 | 0 |

New cases: 17 explicit (CI16a-k) + 38 matrix cells (CI16m0, 16 rows x known/dyn, 19 files) = 55. CI12d and CI15a-f stay green.
Other suites after: a1-ci-audit PASS 1161, a1-disposition 396 passed / 1 FAIL (see Deviation 1), `--check-groups` ok (76 suites, 2 ci jobs),
unicode check 0 hits, `lint-tests.sh` LINT-RAN class_count=0 new=0, `node --check` ok.
Sizes: fidelity-ci.cjs 373 lines (< 400), fidelity-ci-shell.cjs 104 (< 300), run-tests.sh 783 (< 800), every function < 50 lines.

## Red proof against 8d12253 (git archive + new test files)

30 FAIL: CI16a (x3), CI16b (x2), CI16c, CI16d, CI16e, CI16f, CI16h, CI16i, CI16j, and 18 CI16m0 cells (sub-plain known+dyn,
sub-spaced known+dyn, group-plain known+dyn, sub-cd-in, sub-cd-in-spaced, sub-cd-other, sub-cd-semicolon (2 files), group-cd-then
tests/a.test.ts, group-cd-in (2 files), time-sub known+dyn, for-do-sub, quoted-close). Green on the base (guards): CI16g (both), CI16k (both), the
remaining matrix cells.

## Mutants (hull scratch copy, one exact-once replacement each; the worktree is untouched)

| # | Mutant | Red under it |
|---|---|---|
| 1 | `stripClosers()` ignores the quoted flag (`if (x.q) return` -> `if (false) return`) | CI16h, CI16m0 quoted-close known |
| 2 | `closeFrames()` `)` does not restore the saved directory (`here: c.here`) | CI16g `(cd other) && ...`, CI16m0 sub-cd-away-guard known |
| 3 | `closeFrames()` `}` restores like `)` (`here: c.top.saved`) | CI16f, CI16m0 group-cd-then known |
| 4 | frame command goes through `applyCmd` (`inFrame` check disabled) | 20 FAIL: CI16a-c, CI16h, and the sub-*/group-cd-in/time-sub/quoted-close/make-then-sub known cells |
| 5 | `scanToken()` does not count `$(` depth | CI16k |
| 6 | unmatched closer leaves the directory known (`return c`) | CI16i, CI16j |

First run of mutant 2 survived with the plan's guard `(cd tests) && npx vitest run` (vitest hits tests/a.test.ts from either directory). Fixed by adding the
guard `(cd other) && npx vitest run` (CI16g second case, matrix row `sub-cd-away-guard`); it is red under mutant 2.

## Matrix, old lib (8d12253) vs new lib (outcome per cell; hit = no finding)

| Row | known old -> new | dyn old -> new |
|---|---|---|
| control `npx vitest run` | hit -> hit | unresolved -> unresolved |
| `(npx vitest run)`, `( npx vitest run )`, `{ npx vitest run; }`, `time (npx vitest run)` | test-not-in-ci -> unresolved | test-not-in-ci -> unresolved |
| `(cd tests && npx vitest run)`, `( cd tests && ... )`, `(cd other && ...)`, `(cd other; npx vitest run)` (2 files) | test-not-in-ci -> unresolved | unresolved -> unresolved |
| `(cd tests) && npx vitest run` | hit -> hit | unresolved -> unresolved |
| `{ cd other; } && npx vitest run` | a.test.ts hit -> test-not-in-ci; other/b.test.ts hit -> hit | unresolved -> unresolved (both) |
| `{ cd other; npx vitest run; }` | both files hit -> unresolved | unresolved -> unresolved |
| `for d in tests; do (cd $d && npx vitest run); done` | test-not-in-ci -> unresolved (first reason `cd "$d" is dynamic or outside the repo`) | unresolved -> unresolved |
| `( cd other; echo ")"; npx vitest run )` | test-not-in-ci -> unresolved | unresolved -> unresolved |
| `make check && (npx vitest run)` | unresolved -> unresolved (`unmodelled test command: make`) | unresolved -> unresolved |

Finding -> no finding transitions: 0. No finding -> finding: `group-cd-then` a.test.ts, `group-cd-in` a.test.ts and other/b.test.ts (as the plan lists).
The dyn column carries the spec 053 working-directory text byte-identical in every cell (checked by exact compare in CI16m0).

## Deviations

1. `_test-fixtures/a1-disposition/run-tests.sh:295` (F1) hard-codes 13 check modules from the glob `"$LIB"/fidelity-*.cjs`. The new `fidelity-ci-shell.cjs` makes it 14, so
   a1-disposition has 1 FAIL (`F1 check modules scanned (count) expected 13, got 14`). The file is outside the wave's write set and code_scope, so it was not edited.
   One-line fix: change `13` to `14` on line 295 (the new module has no skip or ignore flag, the F-block checks that). Needs a decision (add the file to code_scope).
2. A quote that the existing splitter cuts in the middle of a `-c`/echo string (for example `echo "x ; ) y"`) can show a lone `)` to the bracket reader.
   CORRECTED in review round 1 (see review-round-1.md): this is NOT the same class as today. The old lib has no bracket reader, so a lone `)` was only a word. The new reader
   treated it as a subshell closer: it closed an open frame early, later commands ran at the restored (known) directory and created an invocation (finding -> no finding), and a
   command in the same segment as an unmatched `)` ran with the `)` stripped. Both were fixed in round 1 (closers resolved first, unmatched closer = unknown directory, `)` untrusted in
   runs with `case`, `<<`, a backtick or a segment with an odd quote count).
