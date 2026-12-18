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

# Follow-ups of PR #284 (second commit of this PR; reviewers' MINORs a-e)

## Class sweep before coding (counts)
- Class (a), every write that trusts a held gate-log lock: 3 sites through 2 functions. (1) the gate-line append of `appendGateLine` (via `takeHeldLock`), (2) the rows rename of `appendRows` called from `review round --findings`, (3) the same function called from `review sweep`. Other readers of the hold only release it (`releaseHeldLock` -> `releaseLock` already compares the owner token). Guarded now: `takeHeldLock` and `appendRows` both call `assertHeldLockOwned()` (3 of 3 sites).
- Class (b), every acquire of the gate-log lock: 2 sites. (1) `holdLockForLog` (hold before the chain read), (2) the exit-time fallback `acquireLock` in `appendGateLine` for gates that take no hold. Site 1 now wraps the timeout in `UsageError`-style `log_locked` (exit 2, JSON reason) and sets `holdFailed`; the exit handler then skips the append (site 2 is never reached after a failed hold). Other `acquireLock` users (`machine-retro.cjs`, `run-record.cjs`, `disposition-store.cjs`) lock other directories and are not held across a gate call: out of class.
- Signals: SIGINT and SIGTERM release the hold and re-raise (`process.once`, then `process.kill(pid, sig)`), cheap and safe. Known limit: SIGKILL and SIGHUP are not caught; the lock then ages out through the existing 30 s steal.
- Class (d), every consumer of the sweep pin shape: 1 (`PIN_SOURCES['review-sweep']` = `isSweepPin`, used by `isPinRecord` for `verifyPin` and by `owedSweep`). Tightened to what the writer produces: `round_kind: 'pr'`, `sweep_round >= 1`, the three counts integers, verdict `pass` with exit 0, none of `round_blockers`, `round_majors`, `round_minors`, `round_size`, `round_decision`, `round_state`.

## Red proof against d659487 (git archive + the changed/new test files, one hull call)
- `fix1-checks.cjs`: 12 FAIL (10 FX-PIN-FORGE-sweep-* forms, FX-LOCK-RELEASED, FX-LOCK-RELEASED-LINK), 19 PASS. `fix3-checks.cjs` (new, 8 cases): 7 FAIL, 1 PASS (FX3-NOHOLD-ROWS, the neighbour). The base lacks the `lockDirFor` export that the tests use, so part of that red is the missing export; the behaviour is proven by the mutants below.
- Two forms are neighbours that already hold on the base (sweep-verdict-exit-mismatch, which `okVerdictExit` rejects, and the real shape in FX-PIN-SOURCES).

## Green
- `fix1-checks.cjs` + `fix3-checks.cjs`: 0 FAIL, 39 PASS (unmutated scratch copy, F0). `a1-review-verlauf` full run recorded below.
- FX3-CONTENTION waits one retry period (about 10 s) by design; the case fails above 15 s.
- In the hull the lock dir is one shared path (`A1_GATE_LOG_LOCK_DIR`): FX3-STOLEN-* remove the foreign lock they leave, so the next case does not wait for it.

## Mutants (scratch copy in the hull, one exact replace each)
| Mutant | Red labels |
|---|---|
| F1 owner check removed in `takeHeldLock` | FX3-STOLEN-LINE (+ FX3-OWNED-LINE, FX3-STOLEN-ROWS through the shared stolen lock) |
| F2 `assertHeldLockOwned()` removed in `appendRows` | FX3-STOLEN-ROWS |
| F3 `log_locked` wrap removed (raw timeout error) | FX3-CONTENTION (+ FX3-SIGNAL-SIGTERM through the lock left by the crashed call) |
| F4 exit-time append not skipped after a failed hold (second 10 s wait) | FX3-CONTENTION (33 s) |
| F5 signal release removed | FX3-SIGNAL-SIGTERM, FX3-SIGNAL-SIGINT |
| F6 `releaseHeldLock()` in the `installGateLog` exit handler `finally` removed | FX-LOCK-RELEASED-LINK (+ FX-PIN-FORGE-other-gate, FX-LOG-INACTIVE, FX-UNCLASSIFIED through the leftover lock) |
| F7 `isSweepPin` back to `Number.isInteger(sweep_round)` | 10 x FX-PIN-FORGE-sweep-* |

## Full verification (once, at the end, hull, after both commits' content; `lint-tests` first showed new=5 `rmsync` findings in the new test files: replaced by `unlinkSync`, `rmTree` and the library's `releaseLock`)
`bin/run-suites.sh` over 16 suites, all PASS: a1-review-verlauf 513 (448 at the base), a1-review-round 31, a1-pr-findings 275, a1-pr-review 177, a1-gates-lint 117 + 50 + 10, a1-workflow-lint 129, a1-intent 1132, a1-lib-units 2301, a1-exit2-audit 36, a1-cli-output 33, a1-owner 1106 + 132, a1-feature-verify 381, a1-ci-audit 1161, a1-disposition 397, a1-vault-fallback 24, a1-tmp-hygiene 84. `--check-groups`: ok, 79 suites in 2 ci jobs. `lint-tests.sh` new=0, `lint-prod-rm.sh` findings=0, `check-unicode-safety.cjs` 0 hits, `workflow budget` exit 0 (a1-pr-review 1020/1020, a1-execute 1058/1061, no raise), `wave checks 057-review-rounds-class-sweep 3 --diff-base origin/main` ok:true.

## Notes
- (c) `FX-LOCK-RELEASED` now checks the lock dir the library really uses (`gateLog.lockDirFor`, exported; env override honoured): the old check looked at the default directory only and was vacuous in the hull. The symlinked-scope case is `FX-LOCK-RELEASED-LINK`: the failed line append (scope resolves outside the repo) must still free the lock, and the next call finishes in under 2 s.
- (e) `readChain` JSDoc: one clause on the lifetime of the hold and on `log_lock_lost` / `log_locked`.
- Sizes: `gate-log.cjs` 710 lines (was 676), `review-rows.cjs` 245, `fix3-checks.cjs` 114; every function below 50 lines.
