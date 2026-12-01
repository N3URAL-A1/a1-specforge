# Part 14 (Wave 2) — CI-002: a PR trigger needs a concurrency that cancels superseded runs.
# Sourced by run-tests.sh.
C="$CASES/14-ci002"
expect_ids "14.1 red: PR trigger without concurrency is CI-002" "$C/red.yml" "CI-002"
expect "14.1b severity error, line of the pull_request key" "error|3" "$(jx "$OUT" 'j.findings[0].severity + "|" + j.findings[0].line')"
expect_ids "14.2 green: workflow-level cancel-in-progress true" "$C/wf-cancel.yml" ""
expect_ids "14.3 green: cancel-in-progress expression naming pull_request" "$C/expr.yml" ""
expect_ids "14.4 green: every job carries a cancelling concurrency" "$C/every-job.yml" ""
expect_ids "14.5 red: a group without cancel-in-progress" "$C/group-only.yml" "CI-002"
expect_ids "14.6 red: cancel-in-progress false" "$C/cancel-false.yml" "CI-002"
expect_ids "14.7 red: an expression that does not name pull_request" "$C/expr-wrong.yml" "CI-002"
expect_ids "14.8 red: concurrency as a bare string" "$C/string-form.yml" "CI-002"
expect_ids "14.9 red: only one of two jobs has it" "$C/one-job-only.yml" "CI-002"
