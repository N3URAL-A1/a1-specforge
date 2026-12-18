# Wave 6 evidence (PR-4, join): skill flow, registration end state, budgets

Base 23451ab (Wave 5 commit of this PR on 9f3d912). Everything ran in the outer hull.

## Baseline (before the edits)
- `workflow budget`: `a1-pr-review` 1020 lines (budget 1020), `a1-execute` 1058 (budget 1061), exit 0, findings [].
- `gates lint`: exit 0, `findings: []`, 57 rows. `workflow lint`: exit 0.
- `a1-intent` and `a1-pr-review` counts: recorded in the green section below (run on the same base).

## Class sweep before coding (counts and counter-tests)
| Class | Count | Sites | Counter-tests |
|---|---|---|---|
| (a) skill text spots that call a new command | 3 call sites in skills: `03-draft.md` 3.2b (render), `05-merge.md` 5.2b (check, splice, check again), `02-execute.md` (names `review sweep` twice in prose, no call) | each spot has a text case; the 5.2b block is executed | WR-DRAFT-STEP, WR-DRAFT-VERBATIM, WR-DRAFT-LIST, WR-MERGE-ORDER, WR-MERGE-BLOCK-RUN, WR-EXEC-BRIEF, WR-EXEC-DONE |
| (b) `a1-tools` invocations in the skills of the six intent actions that the child sandbox must classify | 1 new (`review sweep` in `02-execute.md`); `review verlauf` is named in no intent-action skill | one exclusion entry; no allowlist entry | WR-INTENT-H7 (guard refuses both, allowlist 98 entries unchanged), `a1-intent` H7a |
| (c) default-path budgets that grow | 2 skills (`a1-pr-review`, `a1-execute`) | `reading-budget.json` raised by hand from the measurement; commit trailers `budget-raise:` | WR-BUDGET, `workflow budget --base` |
| (d) blocks with raw placeholders | 2 new fenced blocks (3.2b, 5.2b) | only `<repo>`, `<n>`, `<worktree>`, `<worktree_path>` | WR-DRAFT-PLACEHOLDERS, WR-MERGE-PLACEHOLDERS |
| (e) other tests that read the touched files | `cases-retro-step.sh` (block order of `05-merge.md`, `workflow budget` line), `a1-pr-review` lines 166-171 (`02-review.md` has no `merge-check`), RW3/RW6 | the new 5.2b block holds neither `merge-check` nor `run record`, `disposition review`, `probe run`, `prose_required` | WR-MERGE-NO-MC and the unchanged suites |

## Red proof against the base (git archive 23451ab + `wiring-checks.cjs`, one hull call)
19 cases: 14 FAIL, 5 PASS (measured with the first version of the file; two assertions were then corrected: the call count of 5.2b counts `a1-tools.cjs review verlauf <sub> ` calls, the marker count counts marker lines). The PASS cases hold on the base by design (WR-REG-USAGE, WR-REG-REGISTRY, WR-HELP: the Wave 3 and Wave 5 registration already carries them; WR-LINT; WR-EXEC-ADDONLY, which skipped the base text in the archive).
The red cases: WR-DRAFT-* (4), WR-MERGE-ORDER, -NO-MC, -PLACEHOLDERS, -BLOCK-RUN, -CURRENT, -REFUSED, WR-EXEC-BRIEF, WR-EXEC-DONE, WR-INTENT-H7, WR-BUDGET.

## Edits
- `03-draft.md` +15 lines (template line, 3.2a sentence, step 3.2b), `05-merge.md` +24 (step 5.2b), `02-execute.md` +7 (brief block, paragraph after Hand-back claims), `intent-sandbox.cjs` (+3: `REVIEW_SWEEP`, entry in `INTENT_CHILD_EXCLUSIONS.execute`).
- Budgets from the measurement, set by hand: `a1-pr-review` 1020 -> 1058 (measured 1058), `a1-execute` 1061 -> 1065 (measured 1065).
  The commit carries `budget-raise: a1-pr-review` and `budget-raise: a1-execute`; `workflow budget --base 9f3d912` (= merge-base of origin/main and HEAD) exits 0, `raised: [a1-execute, a1-pr-review]`, findings [].
- The `a1-pr-review` suite pins the block layout of `05-merge.md` (count 8, order DCMGTRFP, the merge block at index 3, the three checks as the first three blocks). The new repair block V sits at index 2, so the suite now expects 9 blocks, order DCVMGTRFP, the merge block at index 4, and selects the checks by content (not the repair block). Same assertions, new layout; measured red before the edit (6 FAIL), 177 PASS after.

## Green
`a1-review-verlauf` 592 (VC 32 + WR 19 + earlier lanes), `a1-review-round` 31, `a1-pr-findings` 275, `a1-pr-review` 177, `a1-pr-merge-check` 447, `a1-probe` 978, `a1-verify` 775 + 178 + 46, `a1-gates-lint` 117 + 50 + 10, `a1-workflow-lint` 129,
`a1-intent` 1132, `a1-lib-units` 2301, `a1-exit2-audit` 36, `a1-cli-output` 33, `a1-feature-verify` 381, `a1-ci-audit` 1161, `a1-disposition` 397, `a1-vault-fallback` 24, `a1-tmp-hygiene` 84, `a1-owner` 1106 + 132,
`a1-kritis-profile` 228, `a1-retro-validate` 120, `a1-glob-liveness` 11: all PASS. `gates lint` exit 0 `findings: []`, `workflow lint` exit 0, `--check-groups` ok (79 suites), unicode 0 hits, `lint-tests` class_count=0, `lint-prod-rm` findings=0,
`wave checks 057-review-rounds-class-sweep 5` and `6` (`--diff-base origin/main`): realpath PASS, schema skipped (no migrations), test-fidelity clean (exit 0).
`hooks/hooks.json` is untouched (`git diff 9f3d912 -- hooks/hooks.json` is empty).
One transient FAIL in `a1-review-verlauf` in a parallel 7-suite run (a second and third run of the same set were green; alone green): not reproduced, cause unknown (timing-sensitive cases of the earlier lanes are the candidates); see the report.

## Mutants (scratch copy in the hull, one exact replace each)
| Mutant | Red labels |
|---|---|
| W1 step 3.2b renamed away | WR-DRAFT-STEP, WR-DRAFT-VERBATIM, WR-DRAFT-LIST, WR-DRAFT-PLACEHOLDERS |
| W2 "never retyped" removed | WR-DRAFT-VERBATIM |
| W3 splice call removed from 5.2b | WR-MERGE-BLOCK-RUN (also WR-MERGE-ORDER, -CURRENT, -REFUSED) |
| W4 the word merge-check added to 5.2b | WR-MERGE-NO-MC |
| W5 exclusion entry removed | WR-INTENT-H7 and `a1-intent` 5b-H7a (and its control 5b-H7c) |
| W6 budget not raised | WR-BUDGET (also WR-LINT: `workflow lint` reads the budget) |
| W7 the 02-execute insertion removed | WR-EXEC-BRIEF (also WR-BUDGET: the measured count drops) |

## Deviations from the plan
1. Budgets: `a1-pr-review` 1058 (plan: about 1048; the 5.2b block with its failure branches is 24 lines, not 14), `a1-execute` 1065 (plan: about 1069).
2. `_test-fixtures/a1-pr-review/run-tests.sh` is edited (block layout of 05-merge.md, see Edits); the plan named only `cases-retro-step.sh` (which needed no edit) and did not list this file in the code scope.
3. The 5.2b block echoes `review verlauf check exit=`, `splice exit=`, `re-check exit=`; a failed `gh pr view` or a refused splice edits nothing and prints "skipped" or "not repaired" (the step is a repair, never a gate).
4. `WR-EXEC-ADDONLY` compares with the base text through `git show 9f3d912:...` and prints SKIP when that commit is not in the checkout.
