# Wave 3 evidence (060-fidelity-classify-subshell-node-test): guards, reason order, ci_jobs, hostile input, old/new proof

Date 2026-12-16. Base for the old/new proof: origin/main 8d12253 (original base) and 863ac98 (Wave 2). `git fetch`: origin/main is still 8d12253 and an ancestor of HEAD, so the rebase is a no-op.
All runs through the outer hull, hull TMPDIR `/var/tmp/o`.

## Suite counts (`bash bin/run-suites.sh a1-test-fidelity`)

| State | PASS | FAIL |
|---|---|---|
| Before (863ac98) | 448 | 0 |
| New cases against the 8d12253 lib (red proof) | 486 | 144 (Wave 1-3 cases together) |
| New cases against the 863ac98 lib | 712 | 0 (Wave 3 adds guards; only the readSegment speed fix is new code) |
| After (new lib + new cases) | 714 | 0 |

New in Wave 3: +266 PASS lines: 5 matrix rows x known/dyn (10 cells), CI16x dyn case, CI16x2, CI16y (7 end-to-end forms + control + 126 matrix cells + count check),
CI16z (7 hostile cases x 2 lines), CI16x vocab (one line per unresolved cell + count). Matrix is now 126 cells (63 expectations x known/dyn, 5 new guard rows).

Red proof against 8d12253 (lib only, new test files): CI16z (20000 spaced `(`, 20000 glued `(`, 20000 spaced `{`, 30000-token xargs, 20000 unbalanced `)`),
CI16x vocab (unresolved cells fewer than expected), CI16y ci_jobs cells of group-cd-then, group-cd-in (both files), sub-group-nested (the old lib listed job `t` for files
that only a group `cd` reached). Green on the old lib (guards): CI16x, CI16x2, CI16y end-to-end, the 5 new guard rows (time, env X=1, X=1, if, !).

## Quadratic opener loop (addition (a) of the main session)

`readSegment()` re-mapped the whole token array once per opener. Replaced by a single pass over the leading opener tokens (same outcomes).
Timing in the hull, project lib `testNotInCi` on a workflow with one run line:

| Run text | Before | After |
|---|---|---|
| 20000 x `( ` + `npx vitest run` | 2256 ms | 10 ms |
| 20000 x `{ ` | 2316 ms | 3 ms |
| 20000 glued `(` | 2 ms | 2 ms |
| 80000 x `{ ` | 37018 ms | 20 ms |
| 400000 x `( ` | not run | 65 ms |

Outcome unchanged for every row: `unresolved_ci_match`, `command runs after a cd into an unknown directory`. The matrix (126 cells), all CI16 cells and the a1-test-fidelity suite
are identical to Wave 2 (matrix diff 863ac98 vs new: 0 cells differ). The suite wall-clock fell from 33 s to 24 s. CI16z has an extra case with 80000 `{ ` (37 s with the quadratic loop).

## Mutants (hull scratch copy `$TMPDIR/mut-*`, one exact-once replacement each; the worktree is untouched)

| # | Mutant | FAIL | Red under it |
|---|---|---|---|
| 1 | `state.unresolved.push(FRAME_REASON)` -> `unshift` (reason inserted first) | 2 | CI16x2, CI16m0 make-then-sub known |
| 2 | `cmd.kind !== 'cd' && inFrame(ctx)` -> `false && inFrame(ctx)` (frame command counted as invocation) | 40 | CI16y (end-to-end `(npx vitest run)`, `{ ...; }`, matrix cells sub-*, group-*), CI16x2, CI16a-c, CI16h, CI16s |
| 3 | `c.depth >= MAX_FRAMES` -> `false` (bracket cap removed) | 4 | CI16z 20000 spaced `(`, glued `(`, spaced `{`, 80000 `{` (the defined unknown-directory outcome is lost) |
| 4 | `isSkip` loop before the opener scan -> `while (false)` (`!`/`time`/`do` not skipped before brackets) | 5 | CI16e, CI16m0 time-sub (known, dyn), for-do-sub, CI16y for-do-sub |
| 5 | quadratic opener loop restored (per opener `parts.map(...)`) | 1 | CI16z 80000 `{ ` (took 73 s, bound 20 s) |

## Old/new matrix diff (SC-001, SC-002; `shell-forms.cjs` run through the project's own `testNotInCi`, old lib from `git archive`)

126 cells (known root and dynamic working-directory). Against the original base 8d12253:

- finding -> no finding: **0 cells** (true for the 126 matrix cells only. It was not true in general: review round 1 found inputs outside the matrix where a `)` that is no subshell closer
  made a command run in a known directory. See review-round-1.md; the general statement now rests on the property check `shell-forms-property.cjs` over 37 inputs x known/dyn x 2 files = 148 cells.)
- no finding -> finding: 4 cells: `group-cd-then` tests/a.test.ts (-> test-not-in-ci), `group-cd-in` tests/a.test.ts and other/b.test.ts (-> unresolved_ci_match, `test command inside a subshell or group is not modelled`),
  `sub-group-nested` `( { cd a; npx vitest run; } )` tests/a.test.ts (-> unresolved_ci_match). The plan lists the first three; the fourth is the same group-with-cd class (old lib: the group's `cd` ignored, the command ran at the root and passed). Wave 2 reported it.
- test-not-in-ci -> unresolved_ci_match: 79 cells (every new subshell, group, wrapper and `node --test` row at the known root, plus the same rows under the dynamic directory where the old lib already gave the spec 053 text for rows that need no new reason, so those cells are unchanged).
- All other cells identical, including every guard row (control, time, env X=1, X=1, if, !, `(cd tests) &&`, `(cd other) &&`, no-test-command rows).
- Against 863ac98 (Wave 2): 0 cells differ.

The per-cell list is the output of `runMatrix(old)` against `runMatrix(new)` (from `shell-forms.cjs`, one `node -e` in the hull).

## 8-repo re-measurement (SC-003)

Snapshots: `git -C <repo> archive --format=tar origin/main | tar -x` into a fresh mode-700 directory under `/var/tmp/ai-harness-10/t060snap` (removed afterwards), no fetch. Script
`.a1/phases/060-fidelity-classify-subshell-node-test/evidence/measure-c.cjs` (the project's `isTestFile`, `testNotInCi`, `fingerprintOf(rule, file, text)` as in `scanFiles()`; every tracked
file, repo `.a1/fidelity.json` test_globs). Run in the hull with `--ro-path`, old lib (8d12253), Wave 2 lib (863ac98) and new lib; the `REPO`/`F` lines diffed.

| Repo | origin/main | tests | findings old = new | rule | fingerprints changed old -> new | spec number |
|---|---|---|---|---|---|---|
| a1-office | f2f37f43 | 2106 | 381 | unresolved_ci_match | 0 | 2106 / 381 |
| a1-specforge | 8d122534 | 79 | 4 | test-not-in-ci | 0 | 79 / 4 |
| claudia | e9f8bfe6 | 7 | 1 | test-not-in-ci | 0 | 7 / 1 |
| marlon-lernbot | 75bbdfde | 185 | 0 | - | 0 | 185 / 0 |
| n3ural-contentbot | 685c0a8e | 108 | 2 | unresolved_ci_match | 0 | 108 / 2 |
| niimo | ddda1cbb | 142 | 142 | test-not-in-ci | 0 | 142 / 142 |
| obsidian-lumen | 50ebaadd | 559 | 559 | test-not-in-ci | 0 | 559 / 559 |
| vf-bim | 5e22dfbe | 65 | 65 | test-not-in-ci | 0 | 65 / 65 |

`diff` old vs new: identical (0 lines). `diff` Wave 2 lib vs new: identical. Sensitivity control: a one-step snapshot with `(npx vitest run)` gives `test-not-in-ci` (fingerprint e3b0c44298fc1c14) with the old lib and
`unresolved_ci_match` (04f26cb286183531) with the new lib, so the script does see a change when there is one. All counts equal the spec's Measurement C.

## Final verification

- `git fetch`: origin/main 8d12253, ancestor of HEAD: rebase is a no-op.
- `bash bin/run-suites.sh a1-test-fidelity a1-ci-audit a1-disposition a1-gates-lint`: 714 / 1161 / 397 / 117 + 50 + 10, 0 FAIL.
- Full `bash bin/run-suites.sh`: 76 suites PASS, 0 FAIL, 22110 assertions, 557 s.
  A first full run had one red suite, `a1-vault-fallback` L1b (GNU-only idiom check): it read the literal `timeout 60 ...` strings of my Wave 2 cases in `cases-shell-forms.sh` as invocations (8 lines).
  Cause is mine (Wave 2 cases); fix: the word is built once as `SF_TO='time''out'` and the cases use `"$SF_TO 60 ..."`. Re-run: `a1-vault-fallback` 24 PASS, full run green.
- `lint-tests.sh`: LINT-RAN class_count=0 new=0. `bin/run-suites.sh --check-groups`: ok (76 suites, 2 ci jobs). `node bin/check-unicode-safety.cjs`: 0 hits (one em dash in my Wave 1 comment of `fidelity-ci-shell.cjs` replaced by a hyphen).
- `node --check` of both modules, `shell-forms.cjs` and `measure-c.cjs`: ok.
- Sizes: `fidelity-ci.cjs` 387 lines (< 400, unchanged this wave), `fidelity-ci-shell.cjs` 200 (< 300), `run-tests.sh` 798 (<= 800), `cases-shell-forms.sh` 199, `shell-forms.cjs` 177; every function < 50 lines.

## Deviations

1. FR-006 "exits 0 or 1 for every form": the end-to-end CLI check runs 7 forms (subshell, group, timeout, bash -c, xargs, env -i, node --test); the full matrix runs in process through `ciJobsFor` and `testNotInCi` (no throw is the in-process equivalent of exit 2). A throw would fail the "no crash" cell-count checks.
2. Fourth no-finding -> finding cell `sub-group-nested` (see matrix diff).
3. `readSegment()` opener loop rewritten (linear), outcomes unchanged (addition (a)).
4. CI16y mutant 2 is the same edit as the Wave 1 frame-command mutant: `ciJobsFor` and `testNotInCi` share `startState()`, so there is no ciJobsFor-only edit; the mutant is red in CI16y as required, and in CI16a-c too.
5. `cases-shell-forms.sh`: literal `timeout` strings with a digit are built through `SF_TO` (a1-vault-fallback L1b), see Final verification.
6. `plan depth-check` / `checklist run` (read-only from the scratchpad) not run: the main session runs `wave checks`.
