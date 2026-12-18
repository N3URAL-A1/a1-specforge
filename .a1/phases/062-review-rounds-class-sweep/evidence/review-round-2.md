# Review round 2 (Samuel, MAJOR): reserved class names

Finding: a class that normalises to a name containing `reviewverlauf` or `a1verlauf` was accepted as a slug, but the
Review-Verlauf renderer refuses it (`model_invalid:class_reserved`), so the pinned row could never render.

Fix: `classSlug` refuses the FINAL slug (after lower case, `-` joining, 40 character cut) whose letters and digits contain
a reserved name: reason `class_reserved`, exit 2, fixed remedy text, no class text echoed. `validateRow` refuses the same
class in a finding row, so a read-back of such a row is `rows_untrusted`.

Sweep of every place a class slug is produced or accepted (count 4, all covered):
1. `classSlug` (review-rows.cjs): fixed.
2. `validateRow` (review-rows.cjs): fixed; `parseRows` and `appendRows` reach rows only through it.
3. `slugOf` (review-intake.cjs): `unclassified` default is not reserved; every other class goes through `classSlug`.
4. `classProblems` and `buildRows` (review-intake.cjs): use `slugOf`; `review-round.cjs` maps the reason to the remedy text.

Tests: `_test-fixtures/a1-review-verlauf/fix2-checks.cjs` (FX-RESERVED-*, 25 checks). RED against HEAD 1119dd5 (git archive,
one hull call): 24 FAIL, 1 PASS (the neighbour check). GREEN after the fix: a1-review-verlauf 135 passed, 0 failed.
Mutant (`return isReserved(slug) ? ...` replaced by `return false ? ...` in classSlug): 23 FAIL, 2 PASS.
