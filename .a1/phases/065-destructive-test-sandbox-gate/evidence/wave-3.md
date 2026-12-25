# Wave 3 evidence: registry row, 05-merge call site and paragraph, a1-verify line, doc counter-test

Feature 065-destructive-test-sandbox-gate (spec 058). Branch feature/065-destructive-test-sandbox-gate. Red commit: f40b4c3. Q1 = Option A (call carries `--pr <n>`).
All runs inside the known-good hull. The doc case file was run through a scratch driver (sources only `cases-destructive-doc.sh` with the suite helpers ok/bad/expect/mk_workdir); the full a1-pr-merge-check suite was not started by Wave 3.

## RED proof (before the doc edits, tree = f40b4c3)
DG-DOC cases: 2 passed, 7 failed. The 7 failures: DG-DOC1 (3 asserts: row missing, invoke cell, notes), DG-DOC2 (2 asserts), DG-DOC3, DG-DOC4. The two DG-DOC5 mutant asserts pass trivially there (the real file has no row and no call either).

## GREEN (after the edits)
DG-DOC1..DG-DOC5: 9 passed, 0 failed. DG-DOC5 mutants (copy with the row removed, copy with the call line removed) read rows=0/head=no/tail=no and callblocks=0/order=no, i.e. the same checks go red on the mutated copies.
Fix made while greening: DG-DOC3 first counted the STOP line inside the fenced block as prose (2 hits); the prose filter now tracks fences.

## Lints (hull)
- `gates lint`: exit 0, 58 rows, `findings: []`, new wired entry `destructive-test-sandbox-gate` / `verify destructive-check` / a1-pr-review / calls 1. (The lint checks the fenced call, not the subcommand implementation.)
- `a1-gates-lint` suite: 117 passed, 0 failed.
- `lint-tests.sh`: new=0 stale=0 (LINT-RAN files=650 class_count=0). First run had new=1 (a bare rmtree word in a quoted list of the doc case); fixed by assembling the word.
- Scanner over the live tree (`scanLiveTree`): 644 files scanned, 0 findings, 0 unscannable.
- `workflow lint` and `workflow budget --base 2ae6fc5`: RED, 2 findings (R5 / Human-in-the-loop): `a1-pr-review default path is 1062 lines, budget 1058` (+4: call 2 lines, paragraph 1 line, 1 blank line) and `a1-verify default path is 96 lines, budget 95` (+1). No other skill changed. Stopped there: a raise needs `skills/reading-budget.json` (held by 062) plus a `budget-raise:` trailer, an owner decision.
- GateRegistry note: gates lint did not need the subcommand to exist.
