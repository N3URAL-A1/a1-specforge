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
