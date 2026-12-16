# Review round 1 (060-fidelity-classify-subshell-node-test)

Date 2026-12-16. Head under review f3ca288. Old lib = `git archive origin/main _shared/lib` (origin/main is now 27a4a58; it did not touch the fidelity files since 8d12253).
All runs through the outer hull (`outer-sandbox.sh <worktree> -- ...`, TMPDIR `/var/tmp/o`). Reinhard measured with the project's own `testNotInCi`.

## Findings and fixes

| # | Finding | Cause | Fix |
|---|---|---|---|
| BLOCKER A | An unquoted trailing `)` that bash does not read as a subshell closer (case pattern, quote text cut at `;` `\|` newline, heredoc line, multi-line string) closed an open frame early. Later commands ran at the restored (known) directory and created an invocation: finding -> no finding (SC-002). | `readSegment` sees only the segment text the splitter produced, so a `)` in cut quote text or a heredoc line looks structural. | `parenUntrusted(text)` (fidelity-ci-shell.cjs): the run (or script body) holds a `case` command word, `<<`, a backtick, or a segment with an odd number of `"` or `'`. From the first opener on, every recognized non-cd command of such a run is stepped with directory unknown (no invocation, `command runs after a cd into an unknown directory`). No `case..esac` model: the rule is monotone by construction (it only turns a would-be invocation into a reason). |
| BLOCKER B | A command in the same segment as an unmatched `)` ran at the known directory with the `)` stripped (`vitest)`, `npx vitest run )`, `npx vitest run tests/a.test.ts)`, a case arm), because `stepSegment` ran before `closeFrames`. `npm run test )` lost its old reason `script "test" gets extra arguments (")"...)` (FR-005). | Closers were resolved after the command was applied. | `walkCommand` resolves the closers first (`closersMatch`). A segment with a closer that has no frame of its type is stepped with the directory unknown, and its directory stays unknown afterwards. `replayOld` first applies the old reading of the segment (closer as a plain word) for its reasons only: the old reason appears in the old position, before the new one; invocations it would create are dropped. |
| MAJOR (tests) | The matrix and CI16 cases did not hold these inputs; SC-002 was claimed for the matrix only. | | New matrix rows `ra-*`, `rb-*`, `bash-c-dashdash`, `bash-c-late-flag`; explicit cases CI16aa-ad (known root and dynamic directory); property check `shell-forms-property.cjs` (37 inputs x known/dyn x 2 files = 148 cells), sourced from `cases-shell-property.sh`. |
| MAJOR (evidence) | wave-1.md deviation 2 said "same class as today"; wave-3.md said finding -> no finding: 0 without a scope. | | Both corrected in place. |
| minor | `bash -c -- "npx vitest run"` took `--` as the operand: no reason (fail open). | `shellOperand` took the token after `-c` as the operand. | `operandIndex()` skips later flags and one `--` (also `bash -c -e "..."`). |

## Red proof (new tests, lib of head f3ca288, in hull scratch)

a1-test-fidelity against the f3ca288 lib: 950 PASS / 118 FAIL. The failing lines: CI16aa 4, CI16ab 3, CI16ac 1, CI16ad 2, CI16p property 49 cells, CI16m0 matrix cells 34
(known column; the dynamic column already gave the spec 053 text), CI16y ci_jobs cells 25 (the old lib listed job `t` for the false-pass inputs). Green against the fixed lib: 1098 PASS / 0 FAIL
(matrix now 198 cells; 1248 PASS with `SF_OLD_LIB` set, which adds the 148 property lines and the 2 old/new lines).

## Property check, old lib (origin/main) vs new lib

`node shell-forms-property.cjs <new lib> <work> <old lib>` (run by the suite when `SF_OLD_LIB` is set): 37 inputs, known root and dynamic working-directory, files tests/a.test.ts and other/b.test.ts, 148 cells.

- finding -> no finding: **0**.
- no finding -> finding: 14 cells, all listed in `FR002_SHIFTS`:
  - FR-002 (a group `cd` persists): `{ cd other; } && npx vitest run` tests/a.test.ts, `{ cd other; npx vitest run; }` (both files), `( { cd a; npx vitest run; } )` (both files);
    the group forms with a case pattern or cut quote (`case-in-group`, `group-quote-brace`, `nested-sub-group-case`: both files each).
  - the old lib read a lone `cd other` in a multi-line `( ... )` and ran the command in `other`; the `)` of a heredoc or multi-line string is untrusted now, so `heredoc-lines`,
    `multiline-string`, `nested-heredoc-brace` other/b.test.ts become unresolved (bash would run them in `other`; fail closed, safe direction).
- Inputs the list does not contain on purpose: `true ) && npx vitest run` and `case "$x" in a) true ;; esac && npx vitest run` (no finding -> finding by the wave 1 rule CI16i/CI16j, old lib hit).

## Mutants (hull scratch copy, one exact-once edit each)

| # | Mutant | FAIL | Red under it |
|---|---|---|---|
| 1 | closers no longer resolved first (`const bad = false`, the old order: step before closeFrames) | 37 | CI16ab (3), CI16ac, CI16p property (case-arm-bare, cut-quote-arm, bare-arm, trailing-space-closer, substitution-cut, ...), matrix rb-* cells |
| 2 | `)` trusted in case/heredoc/quote/backtick runs (`const distrust = false`) | 18 | CI16p property heredoc-lines, multiline-string, group-quote-brace; CI16m0 ra-heredoc, ra-multiline-string, ra-group-quote-brace, ra-backtick; CI16y ra-heredoc. CI16aa cases stay green: their final unmatched `)` is caught by mutant 1's rule, the two rules back each other up |
| 3 | `--` not skipped before the `-c` operand | 3 | CI16ad `bash -c --`, CI16m0 bash-c-dashdash known and dyn |
| 4 | extra: `replayOld` call removed (old reason lost) | 2 | CI16ac, CI16m0 rb-npm-test-extra |

## 8-repo re-measurement (SC-003)

Same method as wave 3 (`measure-c.cjs`, project `isTestFile`, `testNotInCi`, `fingerprintOf`; snapshots `git archive origin/main` of the local refs into a fresh mode-700 dir, removed afterwards).
Refs: a1-office f2f37f43, a1-specforge 27a4a583 (80 tests, 4 findings), claudia e9f8bfe6, marlon-lernbot 75bbdfde, n3ural-contentbot 685c0a8e, niimo ddda1cbb, obsidian-lumen 50ebaadd, vf-bim 5e22dfbe.
Findings per repo 381 / 4 / 1 / 0 / 2 / 142 / 559 / 65 (1154 lines). `diff` old lib vs new lib: 0 lines, 0 fingerprint changes.

## Verification (hull)

a1-test-fidelity 1098, a1-ci-audit 1161, a1-disposition 397, a1-gates-lint 117 + 50 + 10, a1-vault-fallback 24: all PASS. `--check-groups`: ok (76 suites, 2 ci jobs). Unicode check: 0 hits.
Full `bash bin/run-suites.sh`: 76 suites PASS, 0 FAIL, 22494 assertions (wave 3: 22110), 557 s. A first full run reported only `phases check FAILED` because this evidence file was edited during the run; the second run has no edit in flight.
Sizes: fidelity-ci.cjs 399 lines (< 400), fidelity-ci-shell.cjs 238, run-tests.sh 798 (unchanged), cases-shell-forms.sh 230, cases-shell-property.sh 19, shell-forms.cjs 211, shell-forms-property.cjs 117; every function < 50 lines.

## Not made fail closed (open, stated)

- A `)` that is non-structural for a reason the detector does not name is still trusted outside the three triggers: a `)` in a parameter expansion (`${x//)/}`), `[[ a == (b) ]]` glob groups, an
  escaped `\)` or a quote that is balanced inside one segment but splits a token (`echo a"b )"c`). Rule 1 (an unmatched closer fails closed) catches most of these when they have no frame to match; a `)` that happens to
  match an open frame inside a run without `case`, `<<`, backtick or odd quotes is read as a closer.
- The odd-quote test counts quote characters per segment (no escapes), so `echo don't` in a run with an opener turns that run unresolved (more findings, never fewer).
- `bash -c` operand scan skips flags and `--` only; `bash --rcfile f -c ...` (a long option with an argument) is not a wrapper reason (as before round 1).
