# Part 12 (Wave 2) — rule scope: trigger rules apply only to workflows with a PR or push trigger.
# Sourced by run-tests.sh.
C="$CASES/12-scope"
for f in schedule-only dispatch-only call-only push-only; do
  expect_ids "12.1 $f: a 30-minute untimed job gets CI-005 only" "$C/$f.yml" "CI-005"
done
expect "12.1b the CI-005 names the job" "nightly" "$(ci_jobs CI-005)"
expect_ids "12.2 schedule-only still gets the scope-all rules CI-005, CI-012, CI-013" "$C/schedule-all.yml" "CI-005,CI-012,CI-013"
expect_ids "12.3 a draft gate and a gateless heavy job in a schedule workflow raise no trigger rule" "$C/schedule-draft-gate.yml" ""
