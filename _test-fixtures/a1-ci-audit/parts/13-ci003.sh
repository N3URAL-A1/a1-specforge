# Part 13 (Wave 2) — CI-003 (no docs-only skip on a heavy PR workflow) and CI-004 (paths filters on a
# PR trigger). Sourced by run-tests.sh.
C="$CASES/13-ci003"
expect_ids "13.1 red: heavy job, no docs-only skip: CI-003 (error)" "$C/red.yml" "CI-003"
expect "13.1b severity error, line of the heavy job" "error|9" "$(jx "$OUT" 'j.findings[0].severity + "|" + j.findings[0].line')"
expect_ids "13.2 green: changes job output read by the heavy job's if" "$C/green.yml" ""
expect_ids "13.3 green: dorny/paths-filter counts as docs-only skip" "$C/paths-filter.yml" ""
expect_ids "13.4 paths-ignore alone is not a skip: CI-003 (error) and CI-004 (warn) together" "$C/paths-ignore-only.yml" "CI-003,CI-004"
expect "13.4b severities error and warn (sorted by line)" "CI-004:warn,CI-003:error" "$(jx "$OUT" 'j.findings.map(f => f.id + ":" + f.severity).join(",")')"
expect_ids "13.5 green: only cheap jobs need no docs skip" "$C/cheap-only.yml" ""
expect_ids "13.6 paths-ignore on push (no PR trigger) is not CI-004" "$C/paths-on-push-only.yml" ""
ci_run "$C/paths-ignore-only.yml" --fail-on warn
expect "13.7 CI-004 is a warning: --fail-on warn fails on it alone" "1" "$RC"
expect_ids "13.8 CI-004 green twin: no paths filter on the PR trigger" "$C/green.yml" ""
