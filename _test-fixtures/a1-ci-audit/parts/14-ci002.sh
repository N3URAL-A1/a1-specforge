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

# --- Fix round A: an expression must be true for PR events, not merely mention them ---
for neg in expr-ne expr-not expr-not-contains expr-and expr-contains expr-str-only expr-ne-job expr-eq-false expr-eq-chain expr-ne-true expr-eq-zero expr-prt expr-pr-on-prt expr-both-one expr-both-other; do
  expect_ids "14.10 red ($neg): negated, conjunctive, unclear or non-expression cancel-in-progress is no cancel for PR runs" "$C/$neg.yml" "CI-002"
done
for pos in expr-or expr-true expr-dq expr-reversed expr-prt-on-prt expr-both-ok expr-both-true expr-job-ok expr-or-paren expr-or-true; do
  expect_ids "14.11 green ($pos): an expression that is true for PR events" "$C/$pos.yml" ""
done
# Fix round C: the compared event must be a trigger of the workflow, one comparison per PR trigger (30.bm.pr-event-trigger).
# RED proof: in cancelsPrRuns() of ci-audit-rules.cjs make the residue check `return true` (30.bm.negation, conjunction, eq-false, eq-chain red);
# make the `rest === m[1]` guard `false` (expr-ne, expr-contains, expr-str-only red); WHOLE_EXPR_RE: see 30.bm.whole-expr.
