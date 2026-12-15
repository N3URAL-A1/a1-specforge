# Wave 1 evidence (055-fidelity-unresolved-ci-match, spec 053)

All runs through `_shared/bin/outer-sandbox.sh <worktree> -- <cmd>` from the primary checkout; TMPDIR under `/var/tmp/ai-harness-10/`.

## Red proof on the unchanged rule (suite with CI15a-f, old `fidelity-ci.cjs`)

`bash bin/run-suites.sh a1-test-fidelity`: 267 passed, 3 failed.
- RED: CI15a (got `unresolved_ci_match:tests/a.test.ts`), CI15b (got `unresolved_ci_match:misc/c.test.ts`), CI15d (got no finding, the fail open).
- GREEN on the old rule (guards): CI15c, CI15e, and CI15f. CI15f is green on the old rule because the old `startState` pushed the working-directory reason without walking the run text; it turns red only when FR-001 is applied without FR-002 (see mutant 2). Plan expected CI15f red on old code; measured otherwise.

## After the fix

`a1-test-fidelity`: 270 passed, 0 failed. Neighbours `a1-disposition` (397) and `a1-ci-audit` (1161): PASS. `_test-fixtures/lib/lint-tests.sh`: `LINT-RAN files=598 rules=8 class_count=0`, `new=0 stale=0`.

## Mutants (one revert each, suite run, then restored)

- Mutant 1, FR-001 reverted (`startState` pushes the reason at once, run text not walked): 268 passed, 2 failed: CI15a, CI15b.
- Mutant 2, FR-002 reverted (`cd` from an unknown directory resolved through `applyCmd`/`joinDir(null, ...)`): 267 passed, 3 failed: CI15d, CI15f (case and detail assert).

## Repo re-measurement (project code, read-only, at commit ce49b49)

`testNotInCi` over the 79 tracked test files: findings 4, `{"test-not-in-ci":4}`, 0 `unresolved_ci_match`. Fingerprints (`fingerprintOf`), detail `no workflow-reachable runner glob or ci_globs entry matches this test file`:
- `test-not-in-ci:_test-fixtures/a1-test-fidelity/real/claudia-after.http-caps-audit.test.ts:e3b0c44298fc1c14`
- `test-not-in-ci:_test-fixtures/a1-test-fidelity/real/claudia-before.mail-rules-rejected-audit.test.ts:e3b0c44298fc1c14`
- `test-not-in-ci:_test-fixtures/a1-test-fidelity/real/quote-after.quote-deal-link.test.ts:e3b0c44298fc1c14`
- `test-not-in-ci:_test-fixtures/a1-test-fidelity/real/quote-before.pipeline-flow-quote-billing.test.ts:e3b0c44298fc1c14`

`a1-tools disposition stale` (clean tree): the four `test-not-in-ci` entries are `live` (reason `finding_at_head`). Summary `total 172, live 8, stale 1, unevaluated 163`. (Before commit, with a dirty tree, they showed `unevaluated/dirty_tree`; the `disposition stale` command has no `--phase` flag.)

`a1-tools test-fidelity --diff-base a9135b4~1` (a9135b4 added the four files): status `clean`, `count` 0, `dispositioned` 20, `scanned` 69, no findings.
