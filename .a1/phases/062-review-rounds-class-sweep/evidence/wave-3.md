# Wave 3 evidence (lane gate, PR-2): class sweep, `review sweep`, sweep duty, registry row, workflow steps

Base 85a142c (main with Waves 1, 2, 4). Everything ran in the outer hull.

## Baseline
- `a1-review-verlauf` at 85a142c: 448 PASS lines, 0 failed (Waves 1, 2, 4 plus the review-round fixes).
- Default-path line counts (`workflow budget`): `a1-pr-review` 1020 (budget 1020), `a1-execute` 1058 (budget 1061); exit 0.

## Red proof against the base (git archive 85a142c + the new `sweep-checks.cjs`, one hull call)
- `sweep-checks.cjs`: 43 FAIL, 2 PASS. The two PASS are regression guards that hold on the base by design: SW-DUTY-KIND (a plan round is not subject to the duty) and SW-NOECHO (the unknown subcommand exits 2 and prints no canary).

## Green after the implementation
- `sweep-checks.cjs`: 45 PASS, 0 FAIL (SW-VAL is a table of 20 rule cases, each with a red input and a valid neighbour; plus SW-VAL-BOUNDARY, -NOFIX, -FILE, SW-SIZE, SW-NAME, SW-PROTO, SW-NOECHO).
- First run of the suites of brief step 5: `a1-review-verlauf` showed 5 FAIL, all in `round-checks.cjs` (RD-STDOUT-ONLY-ENUMS, RD-PENDING, RD-DUP-COUNTSONLY-OK, RD-CRASH-WINDOW, RD-CRASH-WRITEFAIL): a second round after a MAJOR round now meets `sweep_required`, which is the new behaviour (FR-008). Fix in the tests, not in the library: helper `sweepRound(repo, n)` records a valid sweep between the rounds; RD-CRASH-WINDOW counts three rows (finding, sweep, finding). Same run: `a1-review-round` 31, `a1-pr-findings` 275, `a1-pr-review` 177, `a1-gates-lint` 117 + 50 + 10, `a1-workflow-lint` 129, `a1-intent` 1132, `a1-lib-units` 2301, `a1-exit2-audit` 36, `a1-cli-output` 33, `a1-owner` 1106 + 132: all PASS.
- After the test fix: `a1-review-verlauf` 493 passed, 0 failed; `a1-feature-verify` 381 passed (after adding the `review-sweep` group to `.a1/verify/feature-map.json`, reach `review sweep --check` in a scratch repo).

## Mutants (scratch copy in the hull, one exact replace each; red labels)
| Mutant | Red labels |
|---|---|
| M1 duty check removed (`owed: false`) | SW-DUTY-1, SW-DUTY-ORDER, SW-DUTY-DECISION and 32 more (every case that needs the duty or a sweep state): 35 FAIL |
| M2 pending order swapped (duty evaluated before the pending refusal) | SW-DUTY-ORDER |
| M3 decision does not end the duty | SW-DUTY-DECISION |
| M4 `counter_tests` rule `>= forms - 1` | SW-VAL-TESTS |
| M5 class echo check removed | SW-VAL-CLASS |
| M6 duplicate key check removed | SW-VAL-DUP |
| M7 key map created with `{}` instead of `Object.create(null)` (proto copy by plain assignment, see deviation 1) | SW-PROTO |
| M8 `--check` appends a row | SW-CHECK-STATES, SW-CHECK-NOWRITE (and SW-DUTY-DECISION) |
| M9 extras set before the rows write | SW-CRASH |
| M10 second sweep allowed | SW-TWICE |
| M11 trailing legacy comment removed from `02-review.md` | RW3 of `a1-review-round` and SW-DOC-02REVIEW |

## Sizes
`review-round.cjs` 378, `review-sweep.cjs` 229, `review-intake.cjs` 137, `sweep-checks.cjs` 463 lines; every function below 50 lines.

## Deviations and notes
1. SW-PROTO mutant: the plan names "proto copy by plain assignment". The sweep library never assigns attacker keys onto an object (`ownCopy` reads allowlisted names with `hasOwnProperty`), so the real class is the key lookup: the owed keys sit in a prototype-less object, and the mutant is the same map created as `{}` (then `__proto__` and `constructor` are "known" keys).
2. The sweep file shape is not fixed by the spec text; chosen: `{ "entries": [ {key, class, fixed, instances, forms, counter_tests, probe} ], "fix_diff_rechecked": true }`; an entry with `fixed: false` carries `key`, `class`, `fixed` only. Printed key names are limited to `[A-Za-z0-9_.]{1,12}`, else `(invalid)` (no echo of file text).
3. The sweep line has gate `review-sweep` (plan brief; spec FR-010 text says `review-round-limit`). `isPinRecord` accepts it through `PIN_SOURCES`.
4. `--check` is not matched by the registry invoke (`review sweep --file`), so the facade installs no hook and does not strip `--phase`; `review-sweep.cjs` strips it itself (`stripPhase`). `--check` takes no lock (no line is written).
5. `a1-tools review` unknown-subcommand usage text changed to `review round|sweep ...`; no test pins the old text.
6. The sweep duty reads the rows file only when the chain holds a rows pin (legacy counts-only scopes never read it).
7. `intent-sandbox.cjs` entries and the registration check are Wave 6 (plan).
