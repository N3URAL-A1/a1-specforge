# Review round 3 (Reinhard, MAJOR): a round shape without rows escapes the class sweep

Finding: the sweep duty is derived from the finding ROWS of the last round (`owedSweep`). A round recorded with the
counts-only call shape writes no rows, so after a `--findings` round (rows and a pin exist) three MAJORs could be
"fixed" with `--blockers 0 --majors 3`, `review sweep --check` said `no_sweep_owed`, and the next call proceeded.

Fix: in a scope whose chain holds a rows pin, the counts-only call for kind pr is refused: exit 2 `findings_required`
(fixed words, no input echoed; remedy `review round --kind pr --findings <head_sha>`). Counts-only stays available in a
legacy scope without any pin. `--decision` and kind plan are unaffected.

## Class sweep: every call shape of `review round` and `review sweep`, and every rows-less round shape

Call shapes (6):
1. `review round --kind pr --findings <head>`: rows written, pinned. Covered (rows are the source of the duty).
2. `review round --kind pr --blockers N --majors N` (counts-only): CLOSED by this fix once a pin exists in the scope.
   Counter-tests: SW-DUTY-COUNTS-AFTER-ROWS, -SWEPT, -MINORS, -EMPTY, -MIXED, -PENDING, -DECISION.
3. `review round --kind plan --blockers N --majors N`: no rows exist for plans, no duty by design. Counter-test: SW-DUTY-KIND, SW-DUTY-COUNTS-PLAN.
4. `review round --kind pr|plan --decision <d>`: records no round; allowed after rows. Counter-test: SW-DUTY-DECISION, SW-DUTY-COUNTS-DECISION-OK.
5. `review sweep --kind pr --round N --file sweep-N.json`: records the sweep; covered by SW-VAL-* and SW-DUTY-*.
6. `review sweep --check`: read only; its answer is derived from the same `owedFromChain`, so closing shape 2 also closes its answer.

Rows-less round shapes (6) and what each does after the fix:
1. counts-only pr in a legacy scope (no pin anywhere): still accepted, no rows, no duty (accepted legacy form). Counter-test: SW-DUTY-COUNTS-LEGACY (3 rounds, no refusal), SW-DUTY-LEGACY.
2. counts-only pr after a pin (any pin source: a `--findings` line, a sweep line): refused `findings_required`. Counters: see above.
3. `--findings` with MINORs only: rows exist (minor rows), pin exists, no B/M row so no sweep owed; a following counts-only call is refused. Counter-test: SW-DUTY-COUNTS-MINORS.
4. `--findings` with no finding at all: no rows written, the line still carries `rows_sha` (a pin record), so the following counts-only call is refused. Counter-test: SW-DUTY-COUNTS-EMPTY.
5. counts-only round BEFORE the first `--findings` round (mixed scope): counted, never rows; accepted as legacy; the call after the first pin is refused. Counter-test: SW-DUTY-COUNTS-MIXED. Residual: a MAJOR in such a legacy round owes no sweep (spec T12: only scopes with rows).
6. refused rounds (`owner_decision_pending`): no row, not counted; in a pinned scope the counts-only shape is now refused earlier (`findings_required`). Counter-test: SW-DUTY-ORDER, SW-DUTY-COUNTS-PENDING.

## MINORs of the same round

1. RULES rows for `counter_tests` as the string '3' and -1 (reason `counter_tests_invalid`), and an unfixed-only doc with
   `fix_diff_rechecked:'yes'` (reason `fix_diff_not_rechecked`): SW-VAL-TESTS-STR, SW-VAL-TESTS-NEG, SW-VAL-RECHECK-TYPE.
2. Duplicate JSON keys in `sweep-<n>.json` and `findings.json`: `JSON.parse` keeps the last value, so a file could show a
   reviewer one value and the reader another. New reason `json_duplicate_key` (key names never echoed). Detector:
   `duplicateKey(text)` in `review-intake.cjs`, a linear tokenizer with one key set per object (escapes decoded, so
   `"a"` and `"a"` are the same key; `__proto__` is a plain key). Runs after `JSON.parse` accepted the text.
   Counter-tests: FX4-DUP-* (both readers, nested, escaped, `__proto__`, neighbours), FX4-DUP-LINEAR (1 MiB under 100 ms).
3. `holdLockForLog` wrapped every `acquireLock` error as `log_locked`. Now only the timeout error (`code A1_LOCK_TIMEOUT`)
   is `log_locked`; any other error is `log_lock_error` (error code only, no path). Counter-test: FX4-LOCK-ERROR
   (unwritable git common dir; skipped as root), FX3-CONTENTION keeps the timeout form.
4. NIT: re-sweeping a round that is no longer the last stays `sweep_not_owed` (FR-010: only the last round owes a sweep).
   Evidence line here, one line in the help text of `review sweep`. Counter-test: FX4-NOT-LAST.

## Proof
- Red against HEAD 3d65efd (`git archive`, new tests copied in, one hull call): `fix4-checks.cjs` 22 FAIL (8 SW-DUTY-COUNTS-*, 10 FX4-DUP-FINDINGS/SWEEP, FX4-DUP-UNIT, FX4-DUP-LINEAR, FX4-LOCK-ERROR) and 5 PASS (neighbours: -LEGACY, -PLAN, -SAME-KEY-OTHER-OBJECT, -NEIGHBOUR, FX4-NOT-LAST); `round-checks.cjs` RD-DUP-COUNTSONLY-REFUSED red; `sweep-checks.cjs` SW-DUTY-1 and SW-DUTY-ORDER red. The three new RULES rows (TESTS-STRING, TESTS-NEGATIVE, RECHECK-TYPE-UNFIXED) pass on HEAD by design: they pin existing rules and go red only under their own mutants (M3, M4).
- Green after the fix: a1-review-verlauf 542 passed, 0 failed (513 before); the full list of suites below all PASS.
- Mutants (scratch copy in the hull, one exact replace each; red labels): M1 refusal removed -> 8 SW-DUTY-COUNTS-*, SW-DUTY-1, SW-DUTY-ORDER, RD-DUP-COUNTSONLY-REFUSED; M2 refusal only while a sweep is owed -> AFTER-ROWS, SWEPT, MINORS, EMPTY, DECISION, MIXED, RD-DUP-COUNTSONLY-REFUSED; M3 rule `counter_tests_invalid` removed -> SW-VAL-TESTS-STRING, SW-VAL-TESTS-NEGATIVE; M4 boolean flag check removed -> SW-VAL-RECHECK-TYPE-UNFIXED; M5 sweep duplicate check removed -> 5 FX4-DUP-SWEEP-*; M6 findings duplicate check removed -> 5 FX4-DUP-FINDINGS-*; M7 escape decoding removed -> both `escaped` forms, FX4-DUP-UNIT; M8 every lock error reported as `log_locked` -> FX4-LOCK-ERROR; M9 `__proto__` skipped -> both `proto` forms, FX4-DUP-UNIT; M10 key set not renewed after a comma -> all 10 forms, FX4-DUP-UNIT, FX4-DUP-LINEAR.
- Full verification (hull): `bin/run-suites.sh` over 16 suites PASS (a1-review-verlauf, a1-review-round, a1-pr-findings, a1-pr-review, a1-gates-lint x3, a1-workflow-lint, a1-feature-verify, a1-owner x2, a1-lib-units, a1-intent, a1-exit2-audit, a1-cli-output, a1-ci-audit, a1-disposition, a1-vault-fallback, a1-tmp-hygiene); `--check-groups` ok (79 suites); `lint-tests.sh` new=0; `lint-prod-rm.sh` findings=0; unicode 0 hits; `workflow budget` exit 0 with every default-path line count unchanged (a1-pr-review 1020/1020, a1-execute 1058/1061); `wave checks 057-review-rounds-class-sweep 3 --diff-base origin/main` ok:true.
- Workflow texts: `02-review.md` line 295 already names `--findings` as the call and the counts-only form only as a trailing "legacy" comment; `02c-round-limit.md` never mentions counts-only. Neither changed.
- FX4-LOCK-ERROR needs `A1_OUTER_SANDBOX=0` in the child: the hull points the lock at its own directory, so a read-only `.git` would not be hit. Skipped as root (SKIP line).
- Also: the facade note after a failed hold now says "the lock could not be taken" for a non-timeout error (it said "held by another call" for both).
