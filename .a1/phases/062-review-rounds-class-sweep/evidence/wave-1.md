# Wave 1 evidence (lane gate): gate foundation

Base commit b599d17. Everything ran in the outer hull (`outer-sandbox.sh`).

## Baseline (before the edits)
- `ls _test-fixtures/*/run*.sh | wc -l` = 77, `--check-groups` = `ok, 77 suites` (base), README said 77.
- Goldens CG-01..CG-12 recorded once from `git archive b599d17` in ONE hull call (record mode of `compat-checks.cjs`), pasted as literals.

## Red proof against the base (git archive b599d17 + the new test dir, one hull call)
- `a1-review-verlauf: 16 passed, 34 failed`.
- The 16 passes are by design green on the base: CG-01..CG-12 (the oracle), RW-RR-HISTORY (historyFrom unchanged), RW-NO-BIG-FILE, RV-CHECK-FILES, RV-NO-HOME-CLAUDE x2 (counted by the runner).
- All 34 RW-* cases of the new behaviour FAIL on the base (module missing, `roundRecords` missing, extras unknown, rows pattern absent, suite unregistered).

## Green after the implementation
- `a1-review-verlauf: 50 passed, 0 failed` (12 CG, 36 RW-*, 2 runner lines).
- `a1-review-round` 31 passed (24 cases unchanged), `a1-gates-lint` 117+50+10, `a1-pr-findings` 275, `a1-glob-liveness` 11, `a1-exit2-audit` 36, `a1-cli-output` 33, `a1-tmp-hygiene` 84, `a1-vault-fallback` 24, `a1-lib-units` 2301: all PASS.
- `--check-groups`: `ok, 79 suites in 2 ci jobs`; README count 78 equals the runner count (gates-lint N1 green).
- `lint-tests.sh` new=0 (first run flagged `fs.rmdirSync` in a case; removed), `lint-prod-rm.sh` findings=0, `check-unicode-safety.cjs` 0 hits, `gates lint` runs (no registry change in this wave).
- Sizes: review-rows.cjs 186, review-round.cjs 240, gate-log.cjs 641 lines; check files below 300.
- `a1-intent` not run in this wave (no file it reads was touched); it runs in the final full run.

## Mutants (scratch copy in the hull, one exact replace each; label that went red)
| Mutant | Red labels |
|---|---|
| pin check removed (`if (!pin.ok)` -> `if (false)`) | RW-PIN-TAMPER, RW-PIN-UNPINNED, RW-STRAY-TAIL, RW-STRAY-UNRECOVERABLE |
| `rows_sha` rule loosened to any string | RW-EXTRA-rows_sha, RW-CHAIN-EXTRA-rows_sha, RW-EXTRA-SHA |
| six new keys missing from the chain-reader loop | RW-CHAIN-EXTRA-* (6) |
| `ensureExcluded` stops after the first pattern | RW-EXCLUDE-SECOND |
| refused round included in `roundRecords` | RW-RR-ORDER, RW-RR-REFUSED |
| decision included in `roundRecords` | RW-RR-ORDER, RW-RR-DECISION |
| symlink defences removed (explicit check, `assertContained`, `isFile`, inode compare, `O_NOFOLLOW`) | RW-SYMLINK |
| in-place append instead of rename | RW-ATOMIC |
| EMPTY_SHA differs from the sha of an absent file | RW-EMPTY-EQ-ABSENT and 9 more |
| `stray_tail_lines` not computed | RW-STRAY-TAIL |

Note on the symlink mutant: the library refuses a symlink in five layers. The one-line mutant (explicit link check only) stays green because the other layers still refuse. The first run of the all-layers mutant was green too, because the case's target held content that the chain did not pin (the pin mismatch refused it). The case now pins the target's content, so only the link defences can refuse; the all-layers mutant is then red.

## Deviations
- Goldens and RW-RR-HISTORY are green on the base by design (they are the oracle, not new behaviour).
- `verifyPin(records, sha)` returns `{ok, expected}`; the crash-window recovery (`stray_tail_lines`) is computed inside `appendRows` from the expected sha and the text (search limited to the last 50 lines).
- Open decision 2 (every `--findings` line carries `rows_sha`, absent equals empty) is built into `verifyPin`/`EMPTY_SHA`; decision 8 recovery is in `appendRows`.
