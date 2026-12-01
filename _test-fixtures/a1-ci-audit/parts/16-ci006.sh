# Part 16 (Wave 2) — CI-006: heavy PR job without a draft gate; transitive needs inheritance;
# always()/cancelled() breaks it. Sourced by run-tests.sh.
C="$CASES/16-ci006"
expect_ids "16.1 red: heavy job without any draft gate is CI-006" "$C/red.yml" "CI-006"
expect "16.1b names the heavy job only (the cheap lint is not flagged)" "build" "$(ci_jobs CI-006)"
expect_ids "16.2 green: own if reads github.event.pull_request.draft" "$C/own-gate.yml" ""
expect_ids "16.3 transitive-ok: the gate two needs levels up is inherited" "$C/transitive-ok.yml" ""
expect_ids "16.4 always-breaks: if: always() does not inherit" "$C/always-breaks.yml" "CI-006"
expect "16.4b names build" "build" "$(ci_jobs CI-006)"
expect_ids "16.5 cancelled() breaks inheritance the same way" "$C/cancelled-breaks.yml" "CI-006"
expect_ids "16.6 an always() job in the middle of the chain breaks it for its dependants" "$C/always-in-middle.yml" "CI-006"
expect "16.6b the dependant is the one flagged" "build" "$(ci_jobs CI-006)"
expect_ids "16.7 always() plus an own draft read is still gated" "$C/always-and-draft.yml" ""
expect_ids "16.8 a needs cycle terminates and flags both ungated jobs" "$C/cycle.yml" "CI-006"
expect "16.8b both cycle members" "a,b" "$(ci_jobs CI-006)"
expect_ids "16.9 scalar needs inherits; an unknown needs target does not" "$C/needs-scalar-and-unknown.yml" "CI-006"
expect "16.9b only the job with the unknown needs" "other" "$(ci_jobs CI-006)"

# --- Fix round A: every status function in the own if ends inheritance; the walk is exact on cycles ---
for f in failure-breaks success-breaks upper-always wrapped-failure; do
  expect_ids "16.10 $f: a status function in the own if does not inherit the draft gate" "$C/$f.yml" "CI-006"
  expect "16.10b $f: names build" "build" "$(ci_jobs CI-006)"
done
expect_ids "16.11 green: a plain if without a status function keeps inheritance" "$C/plain-if-keeps.yml" ""
expect_ids "16.12 a cycle whose gated member is reachable only through another cycle member: all covered (exact fixed point)" "$C/cycle-exit.yml" ""
# RED proof: STATUS_RE of ci-audit-rules.cjs back to /\b(always|cancelled)\s*\(/i: 16.10 failure-breaks, success-breaks, wrapped-failure red;
# drop the `i` flag: upper-always red.
