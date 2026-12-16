# Review round 2 evidence (PR #264, 033-review-dedupe-verify, spec 054)

Owner decision: simplify. Two fixes, run in the outer hull.

1. 2.3a (`skills/a1-pr-review/workflows/02-review.md`): the `pr-reinhard` verdict is `fail` also when the last 2.3e run reported a
   `dropped_blockers[]` entry with `source: "reinhard"` (the CLI field is `source`, see `listedOf` in `pr-findings.cjs`).
   Case FC9b. Red on the unchanged text: a1-pr-review 176 passed, 1 failed (FC9b). Green: 177 passed. Mutant (clause removed): FC9b red.
2. `sameBlocker` (`_shared/lib/pr-findings-merge.cjs`): two entries with a null path now compare by line (null equals null, or the
   same integer) and normalised title. Case R1-16b (kept unchanged: 0/0; different title: withdrawn 0/1).
   Red on the old code: a1-pr-findings 274 passed, 1 failed (R1-16b kept). Green: 275 passed. Mutant (title compare removed): R1-16b different-title red.

Reading budget a1-pr-review: measured 1020 (`workflow budget`), file unchanged. Greedy-assignment NIT left as is.
