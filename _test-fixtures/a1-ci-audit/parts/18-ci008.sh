# Part 18 (Wave 2) — CI-008: a heavy job with empty needs while a cheap job exists (warn).
# Sourced by run-tests.sh.
C="$CASES/18-ci008"
expect_ids "18.1 red: heavy job without needs next to a cheap job is CI-008" "$C/red.yml" "CI-008"
expect "18.1b severity warn, names the heavy job" "warn|build" "$(jx "$OUT" 'j.findings[0].severity + "|" + j.findings[0].job')"
expect "18.1c a warning alone keeps exit 0 (default --fail-on error)" "0" "$RC"
expect_ids "18.2 green: heavy job needs the cheap job" "$C/green.yml" ""
expect_ids "18.3 red: an empty needs list counts as no needs" "$C/empty-needs.yml" "CI-008"
expect_ids "18.4 no cheap job in the workflow: no CI-008" "$C/no-cheap.yml" ""
