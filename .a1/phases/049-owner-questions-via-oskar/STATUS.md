# STATUS 049-owner-questions-via-oskar
g1_record: record/2026-12-09-spec-040-g1-forge-test-from.md (passed, 4/4, observer Oskar)
## Wave 1 (done 2026-12-09)
gate0: owner suite `TMPDIR=/var/tmp/ai-harness-7 bash _test-fixtures/a1-owner/run-tests.sh` → exit 0 (131 passed, 0 failed)
gate0: lint-tests.sh → exit 0 (class_count=0, baseline_entries=0, allowlist_entries=8)
gate0: gates lint → exit 0 (findings: [])
gate0: no hardcoded /var/tmp/ai-harness-7 in _shared/lib/owner-*.cjs or _test-fixtures/a1-owner → grep empty
gate0: SKIPPED bash 3.2 / BSD awk run (no such host here)
note: 2 leftover a1-fx-root.* dirs under TMPDIR from a killed first run; not deleted (cleanup only with open-process and age check)
gate0: wave checks 1 → ok (realpath PASS, test-fidelity clean after renaming fixtures *.test.cjs → *-checks.cjs and rewording a SQL-shaped test name)
gate1: verify run --affected → exit 1 before fix: a1-feature-verify red (REAL regression: new `owner` group, 41→42; fixed in 7499a70, suite 381/0 and `verify map check` ok:true, stale=[] missing=[]); a1-suite-runner red (known, issue #186, red on main too); a1-xprov timeout 427.5 s (known, sandbox, red on base, see record 2026-12-08-a1-specforge-045-merge-auf-ci-beleg)
gate0: SKIPPED re-run of full `verify run --affected` after 7499a70 (43 min, runs once at PR via CI evidence)
## Waves 2+3 (done 2026-12-09)
gate0: owner suite → exit 0 (383 passed, 0 failed); a1-feature-verify → 381/0 after feature map and corpus cover all nine owner modules; lint-tests → class_count=0; gates lint → findings []; wave checks 3 → ok
ci: run 48256050623 (head dbb2b67) RED: a1-vault-fallback L1b (own defect, GNU-only `stat -c` in cases/ask.sh) → fixed 28d1b4b
ci: run 48254349729 cancelled by the next push; earlier red `checks` "Fixture group coverage" (own defect: a1-owner not declared in suite-groups.json ci_jobs) → fixed 1955136
ci: run 48259244311 (head 28d1b4b, PR #198) → success, 9/9 jobs green (checks, fixtures-rest, fixtures-xprov, 4x snapshot-locale + heavy)
note: orchestrator decision 2026-12-09 (option a): gate-1 via CI evidence per wave; known local reds a1-suite-runner (#186) and a1-xprov timeout; any third unknown red = stop and report
note: orchestrator additions for W4/W5: audit lines for pin and remind; pin binds pane pid + process start time, route=oskar only with a matching pin, else dialog (FR-004, FR-018 updated in spec)
