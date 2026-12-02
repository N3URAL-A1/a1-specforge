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

## Waves 2 and 3

gate0: commits 8090fb3 (wave 2), db9dd4d (wave 3), fixes e3ca17c, 8a3f33e exist → git log
gate0: new modules ≤400 lines → map-cli 153, map-derive 59, feature-run 177, feature-cli 111, feature-check 63
gate0: a1-feature-verify standalone and nested under an outer verify run → 294 passed, 0 failed both (296 after the corpus fix)
gate0.6-0.8: first run gate-0.7 red (row-level-security signature in a .txt corpus copy and in an orchestrator observation line), corpus reduced to a byte-exact dispatcher excerpt, observation reworded → wave checks exit 0 for waves 2 and 3
gate1: verify run --affected → pass (selection full, 0 red) 2026-12-02
gate2: n/a (CLI/plugin repo)
gate3: FR-003 PASS @wave2 2026-12-02 (init on a clone of the branch: 40 proposed entries, --write creates, 2nd --write exit 1)
gate3: FR-009 PASS @wave2 2026-12-02 (map check on the fresh map exit 0; stale/missing cases in suite)
gate3: FR-004 PASS @wave3 2026-12-02 (--all after init exit 1, 40 unrunnable; filled product entry exit 0)
gate3: FR-006 PASS @wave3 2026-12-02 (clean tree: 1st cache miss, 2nd hit)
gate3: FR-007 PASS @wave3 2026-12-02 (--out wrote feature_verify into a PASS VERIFICATION.md)
gate3: FR-008 PASS @wave3 2026-12-02 (warn/block cases V-* green in suite; not re-driven by hand)

## Wave 4

gate0: commits 0da4092 (A), 0c7c0a4 + 57e46f6 (B), 151ccbb (scope decision), 00e6eec (intent/kritis classification) exist → git log
gate0: skills/a1-verify/SKILL.md 95 lines; pilot map 40 entries (36 behavioural, 4 marked "weak: help only")
gate0: verify feature --all --no-cache on the committed pilot map → exit 0, 40/40 pass, tree unchanged (only ignored files)
gate0: bin/verify-install-sync.sh exit 0; gates lint exit 0; verify map check exit 0
gate0: agent B full run-suites had 2 guard reds (kritis inventory 28→29, intent H7a unclassified `verify map`) from the new 06-verify.md call → classified (excluded, owner-side), kritis 228/0, intent 1128/0
gate0.6-0.8: wave checks exit 0
gate1: verify run --affected → pass (selection full, 0 red) 2026-12-02
gate2: n/a (CLI/plugin repo)
gate3: FR-001 PASS @wave4 2026-12-02 (SKILL.md create/maintain, every step an a1-tools verify call)
gate3: FR-011 PASS @wave4 2026-12-02 (victor step present)
gate3: FR-012 PASS @wave4 2026-12-02 (reinhard Hard Rule 4 changed)
gate3: FR-013 PASS @wave4 2026-12-02 (06-verify.md Step 0.65 report-only, intent child excluded)
gate3: FR-014 PASS @wave4 2026-12-02 (install-sync 19 skills, help-verify entries, suite registered)
step5b: Playwright E2E n/a (CLI repo, no web surface); golden path = pilot map `verify feature --all` green (cases-pilot P-all-pass) plus the orchestrator clone walkthrough (init → fill → run → cache hit → --out)
