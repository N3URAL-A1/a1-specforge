# Part 17 (Wave 2) — CI-007: a draft gate needs ready_for_review in pull_request.types
# (AC-032-2.7). Sourced by run-tests.sh.
C="$CASES/17-ci007"
expect_ids "17.1 red (AC-032-2.7): draft-gated heavy job, pull_request without types" "$C/red.yml" "CI-007"
expect "17.1b severity error, line of the types-less trigger" "error|3" "$(jx "$OUT" 'j.findings[0].severity + "|" + j.findings[0].line')"
expect_ids "17.2 green: types include ready_for_review" "$C/green.yml" ""
expect_ids "17.3 red: types list lacks ready_for_review" "$C/types-lack.yml" "CI-007"
expect_ids "17.4 red: scalar on: pull_request has no types" "$C/scalar-on.yml" "CI-007"
expect_ids "17.5 green: types given as a scalar ready_for_review" "$C/types-scalar-ok.yml" ""
expect_ids "17.6 no draft gate, no types: no CI-007" "$C/no-gate.yml" ""
