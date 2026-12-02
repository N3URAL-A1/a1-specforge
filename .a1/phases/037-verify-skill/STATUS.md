# STATUS — 037-verify-skill

## Wave 1

gate0: commit 2307cb1 + fix 671c927 exist → git log on feature/037-verify-skill
gate0: verify-feature-map.cjs exists, under 400 lines → 219 lines
gate0: a1-feature-verify suite passes standalone → 101 passed, 0 failed
gate0: suite passes nested under an outer verify run → first red (C2 lock "nested" vs golden "held"), sent back, after 671c927 101 passed, 0 failed (outer rc 0)
gate0.6-0.8: wave checks exit 0 (realpath 0, schema n/a, test-fidelity 0)
gate1: verify run --affected (selection full, reason runner_or_config_changed) on 2307cb1 → 66 of 67 suites green, a1-feature-verify red (the lock leak above); after the fix re-proved by the nested reproduction; full re-run deferred to Phase 6 (full set runs there)
gate2: n/a (CLI/plugin repo, no deploy)
gate3: FR-002 PASS @wave1 2026-12-02 (loadFeatureMap loads a cli map, returns hash)
gate3: FR-005 PASS @wave1 2026-12-02 (kind web → unsupported_kind naming web)
gate3: FR-010 PASS @wave1 2026-12-02 (C2 golden + C2l live compare green)
gate1: verify run --affected re-run after fix 671c927 → pass (selection full, 67 suites, 0 red) 2026-12-02
