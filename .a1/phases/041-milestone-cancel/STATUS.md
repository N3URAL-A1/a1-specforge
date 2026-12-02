# STATUS — 041-milestone-cancel

## Wave 1 — Red case suite and CI wiring (2026-12-02)

gate0: suite file exists → _test-fixtures/product-milestone-cancel/cases.sh (commit ea74988)
gate0: source line wired → _test-fixtures/product-modules/run.sh (one line before summary)
gate0: red on unchanged code → product-modules run.sh exit 1: 129 passed, 48 failed (re-run by orchestrator)
gate0: new cases 69 → 48 FAIL mc-*, 21 PASS mc-* (re-counted)
gate0: pre-existing cases unaffected → 108 PASS non-mc, 0 FAIL non-mc (baseline 108 passed, 0 failed)
gate0: red for the right reason → mc-happy-exit-0 output "usage error: product cancel requires --by <feature-id>"
gate0: host safety → no exit/set -/bare cd in cases.sh (grep empty)
gate0: CI wiring accepted → bin/run-suites.sh --check-groups "ok, 65 suites in 2 ci jobs"
gate0.5: SKIPPED surface coverage (tests-only wave, no product concept touched)
wave-checks: gate-0.7 PASS, gate-0.6 skipped (no migrations), test-fidelity clean → exit 0
gate2: SKIPPED preview deploy (CLI tool, no deployable surface)
gate3: SKIPPED FR-AC smoke (tests-only wave; FR-016/FR-017 evidence = red run above)
