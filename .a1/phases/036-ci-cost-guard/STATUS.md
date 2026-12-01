# STATUS — 036-ci-cost-guard

## Wave 1 — done (2026-12-01)

gate0: commits 49cdc50, cde83ae, 182ca8a exist on feature/ci-cost-guard → git log
gate0: a1-ci-audit suite passes → exit 0 (235 passed, 0 failed)
gate0: `ci audit --json` on the repo → exit 0, status clean, test.yml parsed
gate0: `ci audit --repo-root /nonexistent` → exit 2, message on stderr
gate0: README counter N1 red (63 vs 64) → fixed by the session, a1-gates-lint 117 passed
gate0: realpath-check flagged `http` → one planted test line with a literal URL (parts/04-files.sh:128), no real call; URL removed, gate exit 0
wave checks: ok true (realpath 0, schema skipped no_migrations, test-fidelity 0)
gate-1-build: verify run --affected → verdict pass, selection full (runner_or_config_changed), 65/65, skipped_on_host none
gate2: not applicable (CLI feature, nothing to deploy)
gate3: FR-005 PASS @wave1 2026-12-01
gate3: FR-007 PASS @wave1 2026-12-01
gate3: FR-009 PASS @wave1 2026-12-01
gate3: FR-010 PASS @wave1 2026-12-01

## Waves 2-4 — done (2026-12-01, parallel batch A)

gate0: commits 44bdfc4, 23441b3 (wave 2), 3563142, 88f6a44 (wave 3), 5972a83, 9b0a1fe (wave 4) exist → git log
gate0: a1-ci-audit suite passes with all parts → exit 0 (700 passed, 0 failed)
gate0: `ci template --write <new>` → exit 0; second call on the same path → exit 1, nothing written
gate0: `ci audit` on the rendered template → exit 0, 0 errors, CI-012 the only warning
gate0: `ci audit` on this repo → 19 errors in test.yml (CI-003 x1, CI-005 x9, CI-006 x9), expected until wave 6
gate0: lib files within limits → largest ci-yaml.cjs 395 lines
wave checks 2/3/4: ok true (realpath 0, schema skipped no_migrations, test-fidelity 0)
gate-1-build: verify run --affected → verdict pass, selection full, skipped_on_host none
gate2: not applicable (CLI feature, nothing to deploy)
note wave 2: scalar `on: push` expects no CI-001 (no PR trigger possible); CI-001 shapes tested are inline list, block list, map with null, map with {}. Lomberg fixture also reports CI-006.
note wave 4: on the real lomberg repo `ci docs-paths` reports CLAUDE.md as read (.a1/dispositions.json names it) and 6 of the .a1/phases files as read by basename; the rule over-reports `read` (safe direction). Rollout input, no spec change.
gate3: FR-006 PASS @wave2 2026-12-01
gate3: FR-008 PASS @wave2 2026-12-01
gate3: FR-001 PASS @wave3 2026-12-01
gate3: FR-002 PASS @wave3 2026-12-01
gate3: FR-003 PASS @wave3 2026-12-01
gate3: FR-004 PASS @wave3 2026-12-01
gate3: FR-020 PASS @wave4 2026-12-01

## Waves 5-6 — done (2026-12-01, parallel batch B)

gate0: commits 34bf60f, 02fb17e (wave 5), 04ece22, ed9828c, 04e12ae (wave 6) exist → git log
gate0: a1-ci-audit suite passes → exit 0 (724 passed, 0 failed)
gate0: `ci audit` on this repo → exit 0 (error 0, warn 7 of one rule on the fixture jobs, waived 8 by the file waiver in test.yml)
gate0: `gates lint` → exit 0 with row ci-audit; `workflow lint` → exit 0
gate0: `--help` names ci audit, ci template, ci docs-paths → help lines 699, 716, 723; README section "CI cost guard (spec 036)" → README.md:130
gate0: rule table only in the owner doc (grep over *.md outside _shared/ci-cost-guard.md and .a1/phases) → no hit
gate0: wave 5 reported 3 gaps outside its files → help block came with wave 6; reading budgets raised by the added lines (236/725/931) and case 03.1g scoped to the audit's own stderr by the session (587e78b)
wave checks 5/6: ok true (realpath 0, schema skipped no_migrations, test-fidelity 0)
gate-1-build: covered by the full `verify run --out` of Phase 6 (selection would be full anyway: runner config changed)
gate2: not applicable (CLI feature, nothing to deploy)
note wave 6: checks and enforcement get timeout 5 (floor) instead of 2x p95 = 1 minute.
gate3: FR-011 PASS @wave5 2026-12-01
gate3: FR-012 PASS @wave5 2026-12-01
gate3: FR-016 PASS @wave6 2026-12-01
gate3: FR-017 PASS @wave6 2026-12-01
gate3: FR-019 PASS @wave6 2026-12-01
