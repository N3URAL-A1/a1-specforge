# Wave 2 evidence (lane gate): `review round --findings`, class slugs, rows, duplicate head, caused_by_fix

Base b599d17 plus the Wave 1 commit. Everything ran in the outer hull.

## Baseline
- Wave 1 result on the lane branch: `a1-review-verlauf` 50 passed, 0 failed; `a1-pr-findings` 275 passed (unchanged content).

## Red proof against the base (git archive b599d17 + the new test dir, one hull call)
- `round-checks.cjs`: 1 PASS, 40 FAIL. The one PASS is RD-DUP-COUNTSONLY-OK (a counts-only call still works; a regression guard, green on the base by design).
- `compat-checks.cjs` now also pins the key list of every gate-log line written by the counts-only and decision calls (GOLD_KEYS, so the `--minors` mutant can turn CG-10 red): green on the base (oracle), all 12.

## Green after the implementation
- `a1-review-verlauf: 91 passed, 0 failed`.
- Same hull call: `a1-review-round` 31 PASS (24 cases unchanged), `a1-pr-findings` 275 PASS (suite untouched), `a1-pr-review` 177, `a1-gates-lint` 117 + 50 + 10, `a1-exit2-audit` 36, `a1-cli-output` 33.
- `lint-tests.sh` new=0, `lint-prod-rm.sh` findings=0, `check-unicode-safety.cjs` 0 hits.
- Sizes: review-round.cjs 304, review-intake.cjs 127, review-rows.cjs 198; check files below 350; every function below 50 lines.

## Full run (once, at the end of Wave 2, hull, `bash bin/run-suites.sh`, wall-clock 582 s)
- First run: 78 suites PASS, 1 FAIL: `a1-feature-verify` (P-current: the feature map lacked `_shared/lib/review-intake.cjs` and `review-rows.cjs` in group `review`; P-all-pass failed with it).
- Fix: both paths added to the `review` entry of `.a1/verify/feature-map.json` (Edit tool; this file is outside the plan's `owns` list but not on the forbidden list; later waves add `review-sweep.cjs` and `review-verlauf-cli.cjs` the same way).
- After the fix: `a1-feature-verify` 381 passed, 0 failed; `a1-verify/run-tests.sh` 775, `run-hull.sh` 178, `run-affected.sh` 46 PASS; `a1-review-verlauf` 91 PASS. The other 77 suites were green in the first run and the fix touches only that map.

## Mutants (scratch copy in the hull, one exact replace each)
| Mutant | Red labels |
|---|---|
| pin check removed (CLI path) | RD-TAMPER-BYTE, RD-TAMPER-TRUNC, RD-CRASH-WINDOW |
| counts-only call writes a `round_minors` extra | CG-10, CG-11 (log keys) and RD-FINDINGS-EQ-COUNTS |
| duplicate-head check removed | RD-DUP-HEAD |
| non-ASCII check removed | RD-CLASS-NONASCII-* (4) |
| a row written before the class validation | RD-CLASS-MISSING, RD-CLASS-SHORT, RD-CLASS-NONASCII-*, RD-CLASS-NOWRITE |
| `setRecordExtra` (with a pin) before the rows write | RD-CRASH-WRITEFAIL |
| MINOR default `unclassified` removed | RD-MINOR-UNCLASSIFIED (+3) |
| boolean check of `caused_by_fix` removed | RD-CAUSED-INVALID |
| OR rule replaced by winner-only | RD-CAUSED-MERGE |

## Notes and deviations
- `ENTRY_FIELDS` of the 054 suite: no case pins the field list itself (one case pins the key list of an entry that has no `caused_by_fix`); the `a1-pr-findings` suite passes unchanged (275/275). No STOP needed.
- `02-review.md` is not touched in this wave.
- The crash-window case that the plan names (`setRecordExtra` before the rows write) cannot be observed in one process (the facade appends the line at exit); RD-CRASH-WRITEFAIL makes the rows write fail (read-only scope directory, skipped as root) and proves that the failed call leaves no pin on the log line and that the retry succeeds. RD-CRASH-WINDOW covers the stray-tail repair.
- `--size` is accepted with `--findings` (not in the spec's refusal list).
- A refused (pending) `--findings` line also carries `rows_sha` (the unchanged pin) and `round_minors`.
- The `pr findings --write` calls in the cases run without `--phase` (the facade strips it only for the registered `--check` form).
- Class problems: `reason` is the first problem's reason, `keys` lists the keys with that reason only.
