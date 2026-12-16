# Review round 2 (060-fidelity-classify-subshell-node-test)

Date 2026-12-16. Head under review 860e946. Owner decision at the round-limit gate: SIMPLIFY. The trigger list `parenUntrusted` (case word, `<<`, backtick, odd quotes) is joined by a
monotone paren-count rule; no other scope. Old lib = `git archive origin/main _shared/lib` (origin/main b7f97e5 for a1-specforge, the fidelity files are unchanged there).
All runs through the outer hull (`outer-sandbox.sh <worktree> -- ...`, TMPDIR `/var/tmp/o`, one scratch step per hull call).

## Reinhard findings (delta review of 860e946)

BLOCKER: a `)` that is not a subshell closer closes an open subshell frame early. The command after it runs at the restored known directory and creates an invocation (finding -> no finding,
SC-002). The real final `)` is then unmatched but never takes the invocation back. Measured with `testNotInCi` (old test-not-in-ci, 860e946 HIT) on known root, tests/a.test.ts + other/b.test.ts:

- `(\ncd other\narr=( x )\nnpx vitest run tests/a.test.ts\n)`
- `cat <(true)` with a plain final `)` and with `)>log`
- `echo \)` + `)>log`; `find . \( -name x \)` + `)>log`; `[[ a == (b) ]]` + `)2>&1`; `ls @(x)` + `)>log`; `arr=( x )` + `)>log`
- the same as a package.json script body via `npm test`; bare `npx vitest run` after such a frame.

Cause: the trigger list names four causes of a non-structural `)`; the list is open-ended (array literal, process substitution, escape, extglob, `[[ ]]` group, `f()`, parameter expansion ...).

## Fix (fidelity-ci-shell.cjs, fidelity-ci.cjs)

`parenCountsOff(text, isSkip)` reads the WHOLE run (or script body) before any segment is stepped. `distrust` is true for the whole run when:

- (a) an unquoted token holds a backslash;
- (b) in some segment the number of unquoted `(` differs from structural subshell openers + `(` inside `$(`/`$((` (and the `(` inside them), or the number of unquoted `)` differs from structural closers + substitution closers
  (`scanToken` now counts `so`/`sc`, `readSegment` returns `subst`);
- (c) the structural frame stack of the whole run does not balance: a closer with no frame of its type at any point (the real `openFrames`/`closersMatch`/`closeFrames`, so crossed `( { ) }` counts), or a frame still open at the end.

`parenUntrusted(text, isSkip)` = the four round 1 triggers OR the count rule (the count rule does not subsume case, `<<`, backtick, odd quotes: not removed, no test removed). `walkCommand` passes the real `isSkipWord` and keeps
`distrust && opened`: from the first structural opener on, every recognized non-cd command is stepped with `here = null` (unknown-directory reason, no invocation); `replayOld` still keeps the old reasons in the old position.
Why this is monotone: the rule only turns a would-be invocation into a reason, it never removes a reason or adds an invocation. Decision (c) is why an unmatched final closer takes back the earlier invocation: the pre-pass covers the
run before the first segment is stepped. Brackets in quotes are not counted (as bash does not). Sizes: fidelity-ci.cjs 402 lines, fidelity-ci-shell.cjs 291, every function < 50 lines.
NIT: comment at `replayOld`: it can fill `state.seen` (a script that the old reading followed is not followed again); at worst a later invocation is skipped, so a finding stays or appears (safe direction).

## Red proof (new tests, lib of head 860e946, hull scratch copy, `SF_OLD_LIB` set)

a1-test-fidelity against the 860e946 lib: 2056 PASS / 157 FAIL. By group: CI16p property 108 (the cells that are a hit at 860e946, plus the 2 old/new lines; the old/new line names 40 cells that go finding -> no finding; measured before the two `unclosed-*` inputs and rows were added), CI16m0 matrix 24, CI16y ci_jobs 13,
CI16ae 6, CI16af 1, CI16ag 2, CI16ah 3. Green against the new lib: 2275 PASS / 0 FAIL with `SF_OLD_LIB`, 1736 PASS / 0 FAIL without. (Not red at 860e946: `arr=(x y)` at top level, an unmatched `)` rule of round 1 already fails it closed.)
New tests: property inputs 37 -> 134 (16 non-structural bracket forms x 5 families: multi-line plain closer, glued closer `)>log`/`)2>&1`, one line, bare runner after the frame, package.json script body via `npm test`; plus nested frames,
`}` groups, `f() { ..; }`, top-level `a=(x y)`, `$(( (1+2) ))`, `(( (1+1) > 1 ))`, `@(a|b)`, `+(a)`, `\(`, `${x//)/}`, `[[ ( a ) ]]`, extglob in case, here-string `<<<`, unclosed openers, `(cd other); npx vitest run; )`);
536 cells. Matrix rows `rc-*` (20 rows, known root and dynamic working-directory), cases CI16ae-ai (run text and script body, known root and dynamic working-directory, 3 guards that balanced `$(( ))` and `$( )` keep the plain reason).
`sf_run` now indents every line of a multi-line run text (block scalar); no earlier case had one.

## Mutants (hull scratch copy, one exact-once edit each, a1-test-fidelity without `SF_OLD_LIB`)

| # | Mutant | FAIL | Red under it |
|---|---|---|---|
| 1 | rule (a) off (`if (false) return true; // (a)`) | 3 | CI16ag "a backslash before a substitution", CI16m0 rc-escaped-dollar (known, both files) |
| 2 | rule (b) off | 57 | CI16ae (3: process substitution, `[[ a == (b) ]]`, extglob), CI16af, CI16ah (2), CI16m0 12, CI16p 32, CI16y 7 |
| 3 | rule (c), closer with no frame, off | 8 | CI16ag "an unmatched ) at the end takes back the runner", CI16m0 rc-sub-then-unmatched (2), CI16p sub-then-unmatched (3), CI16y (2) |
| 4 | rule (c), frame never closed, off (end of run) | 4 | CI16m0 rc-unclosed-sub, rc-unclosed-group (known, both files) |
| 5 | pre-pass moved after the stepping loop (`let distrust = false;` ... `distrust = parenUntrusted(...)` after the loop) | 124 | all of CI16ae-ah, CI16m0 36, CI16p 58, CI16y 18 (also the round 1 cells) |
| 6 | real `isSkipWord` replaced by `() => false` | 3 | CI16e `for ... do (cd $d ...)`, CI16m0 time-sub, for-do-sub |
| 7 | extra: the whole count rule off (`|| false`) | 106 | CI16ae-ah, CI16m0 28, CI16p 53, CI16y 13 |

## Property check, old lib (origin/main) vs new lib

`node shell-forms-property.cjs <new lib> <work> <old lib>` (the suite runs it when `SF_OLD_LIB` is set): 134 inputs x known root, dynamic working-directory x 2 files = 536 cells.

- finding -> no finding: **0**.
- no finding -> finding: 42 cells, every one listed (exact match of the union of the lists; order does not matter), all fail closed:
  - `FR002_SHIFTS` (11): FR-002, a group `cd` persists (`{ cd other; } && ...`, `{ cd other; ...; }`, `( { cd a; ...; } )`, the group forms with a case pattern or a cut quote).
  - `OVERAPPROX_SHIFTS` (3, listed separately): over-approximation, safe direction: `heredoc-lines`, `multiline-string`, `nested-heredoc-brace`, other/b.test.ts (old lib ran the command in `other`, bash too; the `)` of a heredoc or multi-line string is untrusted).
  - `COUNT_SHIFTS` (28, a reason per class in the file):
    - 5: a command in a group or inner frame that the old lib read at the root (FR-001/FR-002: `( ( cd other; cat <(true); ... ) )`, `{ cd other; ...; }`, `f() { cd other; ...; }`), tests/a.test.ts.
    - 3: `(cd other); npx vitest run; )`, `(cd other)\n...\n)`: the unmatched final `)` takes back the invocation before it (rule c).
    - 2: an opener never closed (`( cd other; npx vitest run tests/a.test.ts`, `{ ...`), tests/a.test.ts (rule c, a bash syntax error).
    - 2: `arr=(x y); npx vitest run` at the top level (both files).
    - 16: a bare `npx vitest run` after a frame whose real closer is glued to a redirection (`)>log`, `)2>&1`), other/b.test.ts. Bash runs it at the root (a hit); the lib sees no closer and reads it as inside the frame.
- Inputs that stay on purpose: `HIT_OK` = `group-cd-then` other/b.test.ts only (a legitimate hit, the old lib gave it too).

## Known false-finding source (stated, not hidden)

`arr=(x y)` (an array literal) and any `(`/`)` that the count rule cannot place now makes the command that follows unknown, from the first structural opener on, also where bash would run it at the root. At the top level `arr=(x y); npx vitest run` was
a hit in the old lib and is `unresolved_ci_match` now (it already was at 860e946, via the unmatched-closer rule). The same holds for a bare runner after `(...)>log` (glued closer). Direction: more findings, never fewer. 0 of the 8 repos are affected (below).

## 8-repo re-measurement (SC-003)

Same method as round 1 (`measure-c.cjs`, project `isTestFile`, `testNotInCi`, `fingerprintOf`; snapshots `git archive origin/main` of the local refs into a fresh mode-700 dir `/var/tmp/ai-harness-10/t060snap`, removed afterwards; hull with `--ro-path`).
Refs: a1-office f2f37f43, a1-specforge b7f97e5 (80 tests, 4 findings; round 1 had 27a4a58), claudia e9f8bfe6, marlon-lernbot 75bbdfde, n3ural-contentbot 685c0a8e, niimo ddda1cbb, obsidian-lumen 50ebaadd, vf-bim 5e22dfbe.
Findings per repo 381 / 4 / 1 / 0 / 2 / 142 / 559 / 65 (1154 lines). `diff` old lib vs new lib: 0 lines, 0 fingerprint changes.

## Verification (hull)

a1-test-fidelity 2275 (with `SF_OLD_LIB`) and 1736 (without): PASS. a1-ci-audit 1161, a1-disposition 397, a1-gates-lint 117 + 50 + 10, a1-vault-fallback 24: PASS. `--check-groups`: ok (76 suites, 2 ci jobs). lint-tests: LINT-RAN files=604, new=0, stale=0.
Unicode check: 0 hits (self-test ok). Full run: see the last section.

## Not made fail closed (open, stated)

- The four round 1 triggers stay as separate causes: the count rule does not see a `)` in heredoc text, a case pattern, backtick text or a string that the splitter cut (they are brackets that balance by count). They are not removed.
- The count rule works on the segments of `splitSegments` and on whole tokens: a bracket that bash reads differently but that is counted as structural AND balances in every segment AND leaves the frame stack balanced is still trusted. No such form is known; the 134 inputs do not contain one.
- Quote handling is the old one (no escape model inside quotes): an escaped quote shows as a backslash (rule a) or as an odd quote count; a form with neither is not known.
- `bash --rcfile f -c ...` (a long option with an argument) is still not a wrapper reason (unchanged since round 1). `bash -c` operand scan skips flags and `--` only.
- Unclosed openers now distrust the run (more findings; a bash syntax error anyway).

## Proposed SC-002 wording (spec file not edited)

> SC-002 - Between the old lib (origin/main) and the fixed lib, the matrix and the property check (134 inputs, known root and dynamic working-directory, 536 cells) have 0 cells that change from a finding to no finding (no new pass path).
> The cells that change from no finding to a finding are all fail closed and each is listed with its reason in `shell-forms-property.cjs` (exact-match assertion): (1) FR-002, a group `cd` persists; (2) a test command inside a subshell or group
> that the old lib read at the root; (3) an unmatched `)` or an opener never closed; (4) a `(` or `)` that is no structural bracket (array literal, `<( )`, `@( )`, `[[ a == (b) ]]`, escaped paren, `f()`) distrusts the run from its first subshell
> opener on, which includes `arr=(x y); npx vitest run` at the top level and a bare runner after a frame whose closer is glued to a redirection; (5) heredoc, case, backtick and cut-quote runs (over-approximation). The 8 reference repos have 0 fingerprint changes (SC-003).

## Full run

`bash bin/run-suites.sh` in the hull, no edit in flight: exit 0, 76 suites PASS, 0 FAIL, 23132 assertions (round 1: 22494), 572 s; `learnings check` and `phases check` unchanged; a1-test-fidelity 1736 in the full run.
