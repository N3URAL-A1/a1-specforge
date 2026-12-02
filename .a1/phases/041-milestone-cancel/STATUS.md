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

## Wave 2 — Vocabulary, contract bumps, neighbour guards, docs (2026-12-02, commit c959f21)

gate0: all changed files inside code_scope → 15 files, 0 outside (orchestrator check)
gate0: MILESTONE_STATUSES has cancelled → _shared/lib/status-constants.cjs (grep)
gate0: VAULT_CONTRACT_VERSION bumped → status-constants.cjs:172 = 2
gate0: only planned red remains → product-modules run.sh 146 passed, 31 failed, 0 non-mc FAIL; all 31 are mc-* of Waves 3-4
gate0: vault cockpit suite → 862 passed, 0 failed (agent A; S8 literal fixed per reviewer note)
gate0: intent suite → 1129 passed, 0 failed (agent A)
gate0: SKIPPED independent re-run of cockpit/intent suites (covered by gate-1 verify run below)
gate0.5: cancelled milestone handled at all consumers named in spec inventory → validate (vocab), modules view, scaffold add-milestone/add-feature, markers, index schema, SCHEMA.md, help, a1-roadmap SKILL; cancel write path follows in Waves 3-4
wave-checks: gate-0.7 PASS, gate-0.6 skipped (no migrations), test-fidelity clean → exit 0
gate2: SKIPPED preview deploy (CLI tool)
gate1: verify run --affected (full 65/65) → only red _test-fixtures/product-modules/run.sh (31 mc-* of Waves 3-4), covered by owner decision in GOAL.md

## Wave 3 — Cancel milestone mode: flags and refusals (2026-12-02, commit 9f81ae5)

gate0: only product-cmd-progress.cjs changed → git show --stat 9f81ae5 (+28/-2)
gate0: product-modules run.sh → 157 passed, 20 failed, 0 non-mc FAIL; remaining 20 are Wave 4 groups (happy, zero-features, terminal-only, idempotent, changelog, txn)
gate0: traversal-shaped milestone id refused → exit 1 (orchestrator spot check)
gate0: product-docs suite → 91 passed, 0 failed (agent)
wave-checks: gate-0.7 PASS, gate-0.6 skipped, test-fidelity clean → exit 0
gate1: verify run --affected (full 65/65) → only red _test-fixtures/product-modules/run.sh (20 mc-* of Wave 4), covered by owner decision

## Wave 4 — Cancel milestone mode: write path (2026-12-02, commit 3bbe440)

gate0: only product-cmd-progress.cjs changed → git show --stat 3bbe440 (+11/-2); placeholder removed (grep count 0)
gate0: product-modules run.sh → 177 passed, 0 failed (all 69 mc-* green)
gate0: end-to-end in scratch copy → add-milestone, add-feature, refusal with open feature, cancel feature, cancel milestone (hostile reason inert), already_cancelled, validate valid (agent transcript)
gate0: workflow lint → exit 0
wave-checks: gate-0.7 PASS, gate-0.6 skipped, test-fidelity clean → exit 0
wave-checks (whole feature, base 0cf0913): exit 0
gate1: per-wave affected run superseded by full verify run --out after merging origin/main (22caa94)
docs-drift (Diana): no stale user-facing doc; optional: plugin version bump at release
