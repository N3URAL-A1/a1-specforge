# Part 19 (Wave 2) — CI-013: blanket docs patterns (AC-032-2.9, SC-009 CI-013 half). Sourced by run-tests.sh.
C="$CASES/19-ci013"
expect_ids "19.1 red (AC-032-2.9): paths-ignore ['**/*.md'] is CI-013 and CI-004" "$C/red.yml" "CI-004,CI-013"
expect "19.1b both are warnings" "CI-004:warn,CI-013:warn" "$(jx "$OUT" 'j.findings.map(f => f.id + ":" + f.severity).join(",")')"
for f in "$C"/pat-*.yml; do
  expect_ids "19.2 blanket pattern in paths ($(basename "$f" .yml)): CI-004 and CI-013" "$f" "CI-004,CI-013"
done
expect_ids "19.3 blanket pattern on a push trigger's paths-ignore is still CI-013" "$C/push-paths.yml" "CI-013"
expect_ids "19.4 green: a narrow non-blanket paths-ignore is only CI-004" "$C/green.yml" "CI-004"
expect_ids "19.5 narrow docs entries (docs/api/**, README.md) are not blanket: only CI-004" "$C/narrow-docs.yml" "CI-004"
expect_ids "19.6 list-valued env key DOCS_PATHS with docs/** is CI-013" "$C/env-list.yml" "CI-013"
expect "19.6b the finding sits on the offending list item line" "8" "$(ci_field CI-013 line)"
expect_ids "19.7 list-valued env key containing IGNORE with LICENSE is CI-013" "$C/env-ignore-list.yml" "CI-013"
expect_ids "19.8 a list under a key without DOCS/IGNORE in its name is not checked" "$C/env-other-key.yml" ""
expect_ids "19.9 env DOCS_PATHS with only narrow entries is clean" "$C/env-narrow.yml" ""
expect_ids "19.10 DOCS_PATHS as a block scalar with a blanket line is CI-013" "$C/env-block.yml" "CI-013"
expect_ids "19.11 step with: docs-glob list is checked" "$C/with-list.yml" "CI-013"
expect_ids "19.12 job env IGNORE_GLOBS list is checked" "$C/job-env-list.yml" "CI-013"
