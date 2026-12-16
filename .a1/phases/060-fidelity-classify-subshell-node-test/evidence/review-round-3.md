# Review round 3 (060-fidelity-classify-subshell-node-test)

Date 2026-12-16. Head under review be88b23. Owner decision (last simplification; a BLOCKER/MAJOR after it parks the feature): CAP the frame model. Old lib = `git archive origin/main _shared/lib`.
All runs through the outer hull (`outer-sandbox.sh <worktree> -- ...`, TMPDIR `/var/tmp/o`, one scratch step per hull call). Spec 055 FR-002 is the owner's edited text (cap); the spec file is not touched here.

## Reinhard findings (round 3, be88b23 measured with the project's own `testNotInCi`, known root, tests/a.test.ts + other/b.test.ts; old lib = finding, be88b23 = HIT)

- B1: brackets in a comment that the segment splitter reads as structure: `true #;(` / `cd other` / `true #;)` / `npx vitest run tests/a.test.ts` (also `#|(`, `# && (`, bare `npx vitest run`, and the same as a package.json script via `npm test`).
- B2: mixed quotes cut by the splitter: `echo "'" 'x` / `(` / `' "'"` ... and the class `"a\"b;(`.
- M1: a restore at the closer that is bash-correct but breaks SC-002 (no pass path where the old lib had a finding): `(\ncd other\n)\nnpx vitest run tests/a.test.ts`, `(true; cd other)` + runner, `(true; cd other) && runner`, CRLF variants.
- m1: an opener after a prefix word: `X=1 (`, `sudo (`, `exec (`, `((`.

Cause: every closer rule (frame stack, paren count, trigger list) trusts the segment splitter, which does not read quotes, comments, heredocs or `case` the way bash does. Each rule left a new false pass.

## The cap (fidelity-ci.cjs, fidelity-ci-shell.cjs)

From the FIRST subshell or group opener of a run text (or script body) the directory is unknown to the end of that run. No restoration at a closer, no counting, no trigger list. It can only add findings (monotone), and it does not depend on what the splitter does with quotes, comments, heredocs or `case`: any `(`/`{` the splitter shows at command position caps the run, a real opener always starts a split segment.

- Opener (fail closed): a token `(` or `{`, or a token that starts with one, at command position after the skip words (`time`, `!`, `if`, `then`, `do`, `else`, `sudo`, `exec`, `command`, `nohup`, `NAME=VALUE`), as today; plus an opener after a background `&` (`sleep 1 & (cd x)`, `a |& (b)`). `$(` and backticks are not openers (unchanged).
- A closer never restores anything. A closer with no opener before it in the run (`arr=(x y)`, a case arm `a)`, `}` alone) sets the directory unknown from there (round 1 rule, kept) and `replayOld` keeps the old reason in the old position, no invocation.
- Reason text: a command at an opener's segment or before the first closer after it, where the directory was known at the opener, adds the fixed FR-001 text; every later command adds the existing unknown-directory text (spec 053 text under a dynamic working-directory). The text never makes a directory known (`cap.inside` is text only).
- FR-001 (no runner call inside a frame), FR-003 wrappers, FR-004 `node --test`, `operandIndex`/`bash -c --`, `replayOld`, all today-forms: kept, byte-identical (8-repo diff below).
- Removed (code and dead helpers): `parenCountsOff`, `parenUntrusted`, `segmentCountsOff`, `rawParens`, `countOf`, `oddQuotes`, `CASE_WORD`, `closersMatch`, `openFrames`, `closeFrames`, `newScope`, `inFrame`, `MAX_FRAMES`, the saved directory, the `so`/`sc` substitution counts. `readSegment` returns counts (`opens`, `closes`) instead of frame-type arrays.
- Lines before -> after: `fidelity-ci.cjs` 402 -> 411 (the opener/reason code replaced a longer walk, but `enterCap`/`leaveSegment` and the comment are new), `fidelity-ci-shell.cjs` 291 -> 197. Every function < 50 lines.

## Red proof (new tests first, lib of be88b23 in a hull scratch copy, `SF_OLD_LIB` set)

a1-test-fidelity against the be88b23 lib: 3192 PASS / 293 FAIL. By group: CI16m0 matrix 109, CI16p property 106 (the old/new line names 27 cells that go finding -> no finding at be88b23: `r3-b1-*`, `r3-m1-*`, the bare forms), CI16y ci_jobs 50, CI16al (M1) 6, CI16am (m1) 5,
CI16aj (B1) 5, CI16z hostile 4, CI16ak (B2) 3, CI16g 2, CI16ag 1, CI16e 1, CI16f 1. Green against the new lib: 3595 PASS / 0 FAIL with `SF_OLD_LIB`, 2772 PASS / 0 FAIL without.
New tests: matrix rows `cap-*` (26 forms x run text and script body, known root and dynamic working-directory, + 3 CRLF script bodies, `cap-bg-opener-ml`, `cap-first-opener-sub`, `cap-after-dyn-cd`), cases CI16aj-an (B1, B2, M1, m1, background opener, `{ }` restore, a comment `(` guard), property inputs 134 -> 205.
Changed expectations (a restoring cell is a finding now): CI16f, CI16g (x2), matrix `sub-cd-guard`, `sub-cd-away-guard`, `group-cd-then`; reason text only (still findings): CI16e, `rb-double-closer`, `rc-unclosed-*`, `rc-escaped-dollar`, `ra-backtick`, CI16z (20000 openers: the fixed FR-001 text).
Test infrastructure fix found on the way: `shell-forms-property.cjs` and `shell-forms.cjs` ended with `process.exit(main())`; with 820 PASS lines the 64 KB pipe was cut and the "result for every cell" check read 672 to 715 lines. Both use `process.exitCode` now.

## Mutants (worktree edit, hull run of a1-test-fidelity without `SF_OLD_LIB`, reverted after each run; `git diff` of the lib is the final code only)

| # | Mutant | FAIL | Red under it |
|---|---|---|---|
| 1 | cap removed: `enterCap` keeps `here: ctx.here` | 344 | CI16p 50, CI16al 6, CI16aj 5, CI16am 4, CI16ak 3, CI16ah 3, CI16z 3, CI16m0 sub-cd-semicolon, rc-* |
| 1b | restore at the closer: `leaveSegment` sets `here: ''` again | 838 | CI16p 347, CI16al 9, CI16aj 9, CI16am 8, CI16ak 5, CI16y/CI16m0 ra-*, rc-*, cap-* |
| 2 | opener detection after skip words dropped (`while (false && ...) at++`) | 6 | CI16m0 time-sub, cap-first-opener-sub, for-do-sub; CI16e |
| 3 | unmatched closer ignored (`unmatched = false && ...`) | 49 | CI16p 17, CI16ab 2, CI16m0/CI16y rc-top-arr, cap-b1-spaced, rb-* |
| 4 | `replayOld` removed | 2 | CI16ac, CI16m0 rb-npm-test-extra |
| 5 | wrapper inside a frame creates an invocation | 6 | CI16s (2), CI16m0 and CI16y sub-timeout, sub-bash-c |
| 6 | extra: opener after a background `&` dropped | 3 | CI16m0 and CI16y cap-bg-opener-ml |

## Property check, old lib (origin/main) vs new lib

`node shell-forms-property.cjs <new lib> <work> <old lib>` (the suite runs it when `SF_OLD_LIB` is set): 205 inputs (134 of round 2 + 71: B1, B2, M1, m1 with variants `# ( `, `#;(`, `#|(`, `# && (`, mixed quotes, `$'..'`, heredoc, case arm, arrays, `<( )`, escaped parens, nested frames, `}` groups, background, CRLF script bodies, plus
a guard `true # (` + `cd other` + bare runner that must stay a hit), known root and dynamic working-directory, run text and package.json script body, 2 files = 820 cells.

- finding -> no finding: **0**, no exception class (the lists of round 1 and 2 are gone).
- no finding -> finding: 82 cells, every one listed (exact match of `SHIFT_CLASSES`): class "cap: directory unknown from first opener" (cells of every input with an opener that the old lib passed) and class "unmatched closer with no opener before it" (`arr=(x y); npx vitest run`, 2 cells). The old lib and the guard give one hit that stays (`r3-hash-open-only` other/b.test.ts).
- SF_OLD_LIB stays evidence-only (a pinned copy of the old lib is too large): the old/new lines run only when the variable is set; the CI-visible part is the 820 cells that must all be findings except the one listed hit, which does not need the old lib.

## 8-repo re-measurement (SC-003)

Same method as round 2 (`measure-c.cjs`, project `isTestFile`, `testNotInCi`, `fingerprintOf`; snapshots `git archive origin/main` of the local refs into a fresh mode-700 dir `/var/tmp/ai-harness-10/t060snap`, removed afterwards; hull with `--ro-path`).
Refs: a1-office f2f37f43, a1-specforge b46b7ca (80 tests, 4 findings), claudia e9f8bfe, marlon-lernbot 75bbdfd, n3ural-contentbot 685c0a8, niimo ddda1cb, obsidian-lumen 50ebaad, vf-bim 5e22dfb.
Findings per repo 381 / 4 / 1 / 0 / 2 / 142 / 559 / 65 (1162 output lines incl. REPO lines). `diff` old lib vs new lib: 0 lines, 0 fingerprint changes.

## Verification (hull)

a1-test-fidelity 3595 (with `SF_OLD_LIB`) and 2772 (without), a1-ci-audit 1161, a1-disposition 397, a1-gates-lint 117 + 50 + 10, a1-vault-fallback 24: PASS. `--check-groups`: ok (76 suites, 2 ci jobs). lint-tests: LINT-RAN files=604, new=0, stale=0.
Unicode check: 0 hits. Full run `bash bin/run-suites.sh` (no edit in flight): exit 0, 76 suites PASS, 0 FAIL, 24168 assertions (round 2: 23132), 561 s; `learnings check` and `phases check` unchanged.

## Known false-finding sources and what is not fail closed (stated, not hidden)

- False findings (more findings, never fewer): any run with a subshell or group (every later command is a finding, also where bash runs it at the root, e.g. `(cd other)` + runner); array literals `arr=(x y)` (the `)` is an unmatched closer: unknown from there, `arr=(x y); npx vitest run` was a hit before); `<( )`, `@( )`, `[[ a == (b) ]]`, `f() { ...; }` (unmatched closer); `echo {a,b}` at command position counts as a group opener.
- Opener not detected (checked in the hull, old/new): `env (cd other)` and `time -p (cd other)` (`env`, `time -p` are not skip words for the opener scan; both are a bash syntax error or rare). They end as findings anyway because their `)` is an unmatched closer (measured: `env (cd other)`, `time -p (cd other)`, `time -p (\ncd other\n)` + runner: finding for both files). A command inside such a frame before its closer is stepped at the old directory (as bash does for a subshell that has not run `cd`); no restore is possible because a closer without an opener only makes the directory unknown.
- A `(` that bash reads as an opener but the splitter hides cannot exist: every real command separator splits the text, so a real opener always starts a segment (after skip words) or follows a `&`. Not covered: an opener after a token that does not end in `&` and is no skip word (`env`, `time -p`, any command word: a syntax error in bash).
- `bash --rcfile f -c ...` (a long option with an argument) is still not a wrapper reason (unchanged since round 1).
- `cd` inside a frame is not stepped any more: `for d in x; do (cd $d && npx vitest run); done` loses the `cd "$d" is dynamic` reason and gives the FR-001 text (a finding either way).

## Proposed SC-002 wording (spec file not edited)

> SC-002 - Between the old lib (origin/main) and the fixed lib, the matrix and the property list (205 inputs, known root and dynamic working-directory, run text and package.json script body, 820 cells) have 0 cells that change from a finding to no finding, with no exception class.
> The cells that change from no finding to a finding are fail closed and listed with a reason in `shell-forms-property.cjs` (exact match): the cap (every command after the first subshell or group opener) and an unmatched closer with no opener before it.
> The 8 reference repos have 0 fingerprint changes (SC-003).

## Final delta review (Reinhard, f334101): APPROVED, 0 BLOCKER, 0 MAJOR

Measured in the hull: 1177 inputs (205 property inputs + 972 attacks), 4708 cells, 0 finding -> hit within a run; `SHIFT_CLASSES` is not vacuous (a copy that restores at the closer turns it red, 188 cells lost). The spec text (FR-002, SC-002, US-055-2, the traces FR-002-AC1/AC2, D8) was aligned with the cap after this review. Recorded MINORs:

- **Cross-run exceptions to "monotone":** two pathological inputs give old finding -> new hit through state shared across runs, both bash-correct, 0 effect in the 8 repos. (1) `state.seen` with `MAX_DEPTH`: steps `['(true)\nnpm run a1', 'npm run t']` with scripts a1->a2->a3->a4->a5->t, t = `npm run u`, u = `vitest run`: the old lib walks t at depth 6 in step 1 and skips it as seen in step 2 (finding); the new lib caps step 1 and walks t shallow in step 2 (hit; vitest really runs at the root). (2) `MAX_INVOCATIONS`: 500 junk invocations in a capped segment filled the cap in the old lib and dropped the real one. Backlog: key `state.seen` by depth, or count dropped invocations as unresolved.
- **More false-finding sources:** a comment or argument whose token ends in an unquoted `)` (for example `# unit tests (fast)`) counts as an unmatched closer and makes every later command a finding.
- **Not capped (pre-existing, same in old and new):** `function f { ...; }` without a call, `coproc (`, glued `&(` and `|&(`, `env (`, `time -p (`; the directory is tracked inside such a frame, the closer is unmatched afterwards, so nothing after the frame passes. Backlog: add `function`, `coproc` and a glued `&(` to the opener detection.
- **Comparison is evidence, not a CI gate:** `SF_OLD_LIB` is set by no CI job; the finding -> no finding comparison runs only in the evidence runs.
