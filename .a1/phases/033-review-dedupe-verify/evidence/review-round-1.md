# Review round 1 evidence (PR #264, 033-review-dedupe-verify, spec 054)

Base: head 49e02f7. Every command ran in the outer hull (`outer-sandbox.sh <worktree> --`); mutant copies were made in the hull TMPDIR.

## Red proof (tests first)

- `_test-fixtures/a1-pr-findings/run-tests.sh` on the old code with the new and changed cases: 224 passed, 49 failed
  (C11, E28-E31, M24, SC-004b, R1-1..R1-16, S3/S6/S7/S8, V1/V15/V17-V19 labels).
- `_test-fixtures/a1-pr-review/run-tests.sh` on the old SKILL.md and 02-review.md: 166 passed, 10 failed (FC7, FC18-FC22, FC23b, FC24; FC23a is a guard that is green before).

## Green

- a1-pr-findings 273 passed, 0 failed. a1-pr-review 176 passed, 0 failed.
- a1-gates-lint (3 runners), a1-kritis-profile, a1-workflow-lint, a1-metrics, a1-feature-verify, a1-exit2-audit: PASS.
- `verify map check` exit 0, `gates lint` exit 0 with 0 findings, `run-suites.sh --check-groups` ok (77 suites), unicode check 0 hits, lint-tests new=0 stale=0.

## Mutants (one production or text line changed in a hull scratch copy; labels red in the run)

| Mutant | Red |
|---|---|
| validate copies entries whole (`{...entry}`) | V17, V18, R1-10 |
| `pickFields` without the allowlist test | E31, M24, SC-004b, R1-10 (x2), R1-11, V17, V18 |
| evidence result spreads the whole entry | E31 |
| merge copies the whole entry | M20, M24, SC-004b |
| unexpected exception rethrown (no internal_error) | R1-12 |
| entry cap 200 -> 201 | V19, R1-13 |
| blob size check off / cap 5 MiB | E28, E29 |
| `[THEORETICAL]` matched case-sensitively | E12, E13, E29, E30 |
| top-level check off / realpath of the worktree dropped | R1-14 / R1-14b |
| input directory guard off | R1-8e, R1-15b, R1-15c, R1-15d |
| review dir not realpath'd | R1-14b |
| match key without the path | R1-5 |
| match key without the title rule / without the quote rule | R1-3 / R1-4 |
| withdrawn counted as dropped | R1-1, R1-2, R1-3, R1-4 |
| restore skipped / `restored: true` missing | R1-2, R1-7 |
| `--previous-samuel` without `--samuel` allowed | R1-7b |
| invalid previous block ignored | R1-8b |
| check mode hides dropped_blockers | R1-1, R1-5 |
| source label on a legacy file / unverified line on a legacy file | S6 |
| `also:` dropped / cut to 2000 | S3, S7, S8b-d / S8b |
| template line, `<previous_args>` (check, write), loop guard, sanitising sentence, 2.6 lists, `stays a BLOCKER` back, RESTORE (2.3f, 2.3e) | FC18, FC19c (x2), FC20, FC21, FC22, FC23b, FC19a, FC7+FC19b |

Not observable: `reviewDirOf` lstat of `.a1-review` (symlink check). Any symlinked `.a1-review` also fails the realpath comparison of the input directory (input_path_invalid), so the lstat is defence in depth.

## Numbers

- Evidence reasons: 9 -> 10 (new `file_too_large`). Validation reasons: 14 -> 15 (new `too_many_entries`).
- Reading budget a1-pr-review: 1018 -> 1020 (measured by `workflow lint`).
