# Wave 4 evidence (lane parser): Review-Verlauf grammar, scanner, parser

Base: b599d17. Branch feature/062-parser. All runs inside the outer hull.

## Baseline
- `_shared/lib/review-verlauf.cjs` and `review-verlauf-scan.cjs` absent at the base (module not found).
- `ls _shared/lib | wc -l` = 296 before.

## Red proof against the base (one hull call, git archive of b599d17 + new check file and fixtures)
- `node verlauf-parse-checks.cjs`: 0 passed, 118 failed (every case red: module missing).

## Green
- `node verlauf-parse-checks.cjs`: 118 passed, 0 failed.
- Hostile body fixtures: 39 ASCII files + manifest.json in `fixtures/bodies/` (requirement: 30). 35 grammar violations, 6 lookalike headings, 7 lookalike-inside-block cases built with `String.fromCharCode` at run time.
- VP-FUZZ: 200 random bodies, no throw, every valid parse re-renders to its own block text and is a slice of the body.
- VP-LINEAR (INFO lines, budget 1000 ms, all bodies within the 1 MiB read cap): fence and comment openers (1 MiB) 0 ms; 100000 fence openers + 50000 comment openers 16 ms; 250000 comment openers on one line 3 ms; 1 million backticks 1 ms; 55000 headings 4 ms; 13000 unclosed candidates 1 ms.

## Mutants (scratch copy in the hull, exact-once replace, restored after each run)
| Mutant | Expected label | Result |
|---|---|---|
| first candidate wins | VP-HOSTILE-DUP | RED (DUP, DUP-FORGED-ROW) |
| fence tracking removed | VP-HOSTILE-FENCE-4 | RED (78 fails) |
| comment tracking removed | VP-HOSTILE-COMMENT-1 | RED (COMMENT-1, -2, -3, SECOND-BLOCK, REOPENED) |
| non-ASCII check removed | VP-UNICODE-INSIDE-U2028-IN-CLASS | RED (10 fails) |
| stray_fence branch removed | VP-HOSTILE-STRAY | RED (STRAY, STRAY-AFTER-VALID) |
| row cap 500 -> 500000 | VP-ROWCOUNT | RED (ROWS-501, RENDER-REFUSES, ROWCOUNT) |
| body cap 1 MiB -> 1 GiB | VP-BIG | RED (BIG, SPLICE-REFUSALS) |
| CRLF normalisation removed | VP-CRLF | RED (CRLF, SPLICE-CRLF) |
| unclassified rule removed | VP-GRAMMAR-UNCL | RED (5 fails) |
| closing fence length exact match | VP-HOSTILE-FENCE-LONGER-CLOSE | RED (4 fails) |

## Static checks
- `node --check` of both libraries and the check file: ok. Sizes: review-verlauf.cjs 241 lines, review-verlauf-scan.cjs 126, check file about 420; functions below 50 lines.
- `node bin/check-unicode-safety.cjs`: 0 hits (files staged). `lint-tests.sh`: LINT-RAN class_count=0, new=0. `lint-prod-rm.sh`: findings=0. `bin/run-suites.sh --check-groups`: ok, 78 suites (this lane adds no runner).
- Targeted suites PASS: a1-gates-lint (117, wave13 10, wave14 50), a1-ci-audit 1161, a1-disposition 397, a1-workflow-lint 129, a1-vault-fallback 24, a1-tmp-hygiene 84, unicode-safety 25.

## Full run (`bash bin/run-suites.sh`, 572 s)
- 77 suites PASS, 1 FAIL: `a1-feature-verify` (379 passed, 2 failed: P-all-pass, P-current). Cause: `.a1/verify/feature-map.json` group `review` lists only `_shared/lib/review-round.cjs`; `verify map check` reports the two new libraries as `missing`. The file is outside this lane's `owns` list, so it was not edited. Needs a one-line addition per new lib (also for the gate lane's new libs) by the main session.

## Deviations
- Header range: `rounds=0` is accepted (FR-015 requires the all-zero block `rounds=0 rows=0 legacy=0 decisions=none`; FR-012 text says 1..99). A row round must still be 1..rounds.
- A heading with a trailing space or a lookalike heading is not a candidate (FR-014: `missing`; with a real fence below it, `stray_fence`). FR-012's list item "heading with a trailing space -> malformed heading" cannot hold at the same time; `heading` detail is given for a candidate whose next line is not blank.
- `compareBlocks` may return `field: legacy` in addition to rounds, rows, decisions.
- `parseBody` result also carries `legacy`. `renderBlock` throws `Error('model_invalid:<detail>')` for a model the grammar cannot carry.
