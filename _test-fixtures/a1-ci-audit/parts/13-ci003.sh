# Part 13 (Wave 2) — CI-003 (no docs-only skip on a heavy PR workflow) and CI-004 (paths filters on a
# PR trigger). Sourced by run-tests.sh.
C="$CASES/13-ci003"
expect_ids "13.1 red: heavy job, no docs-only skip: CI-003 (error)" "$C/red.yml" "CI-003"
expect "13.1b severity error, line of the heavy job" "error|9" "$(jx "$OUT" 'j.findings[0].severity + "|" + j.findings[0].line')"
expect_ids "13.2 green: changes job output read by the heavy job's if" "$C/green.yml" ""
expect_ids "13.3 red: a paths-filter step that no step reads gates nothing: CI-003" "$C/paths-filter.yml" "CI-003"
expect_ids "13.3b green: a paths-filter step with an id whose outputs gate a later step" "$C/paths-filter-gates.yml" ""
expect_ids "13.3d red: a paths-filter step with an id that no step reads" "$C/filter-unread.yml" "CI-003"
expect_ids "13.3c red: the later step reads steps.f but the filter step has no id" "$C/filter-no-id.yml" "CI-003"
expect_ids "13.4 paths-ignore alone is not a skip: CI-003 (error) and CI-004 (warn) together" "$C/paths-ignore-only.yml" "CI-003,CI-004"
expect "13.4b severities error and warn (sorted by line)" "CI-004:warn,CI-003:error" "$(jx "$OUT" 'j.findings.map(f => f.id + ":" + f.severity).join(",")')"
expect_ids "13.5 green: only cheap jobs need no docs skip" "$C/cheap-only.yml" ""
expect_ids "13.6 paths-ignore on push (no PR trigger) is not CI-004" "$C/paths-on-push-only.yml" ""
ci_run "$C/paths-ignore-only.yml" --fail-on warn
expect "13.7 CI-004 is a warning: --fail-on warn fails on it alone" "1" "$RC"
expect_ids "13.8 CI-004 green twin: no paths filter on the PR trigger" "$C/green.yml" ""

# --- Fix round A: every heavy job carries the docs skip itself or inherits it (finding per heavy job) ---
expect_ids "13.9 red: the docs skip sits on a cheap job only, the heavy job runs on docs-only PRs" "$C/skip-on-cheap-only.yml" "CI-003"
expect "13.9b the finding names the heavy job, not the cheap one" "build" "$(ci_jobs CI-003)"
expect_ids "13.10 red: a changes job exists but the heavy job's if never reads its outputs" "$C/changes-no-read.yml" "CI-003"
expect "13.10b names build" "build" "$(ci_jobs CI-003)"
expect_ids "13.11 red: two heavy jobs, only one skips" "$C/two-heavy.yml" "CI-003"
expect "13.11b names the job without the skip (e2e)" "e2e" "$(ci_jobs CI-003)"
expect_ids "13.12 green: the skip is inherited down a needs chain (test -> e2e -> deploy)" "$C/inherit-ok.yml" ""
expect_ids "13.13 an always() job does not inherit the skip, but its own paths-filter gate still counts" "$C/inherit-always.yml" ""
ci_run "$C/inherit-failure.yml"
expect "13.14 failure() in the own if ends inheritance: e2e is flagged" "CI-003|e2e" "$IDS|$(ci_jobs CI-003)"
expect_ids "13.15 a needs cycle with one member carrying the skip: both heavy members covered" "$C/inherit-cycle.yml" ""

# --- Fix round 3: a paths-filter STEP gate is not a job skip; a needs.<job>.outputs read needs <job> in needs ---
expect_ids "13.16 red: a paths-filter step gate in a needs ancestor is not passed down (the job still succeeds)" "$C/filter-step-inherited.yml" "CI-003"
expect "13.16b names the dependent heavy job (test), not lint" "test" "$(ci_jobs CI-003)"
expect_ids "13.17 red: the if reads needs.changes.outputs but changes is not in the job's needs (always empty, the job always runs)" "$C/outputs-not-in-needs.yml" "CI-003"
expect "13.17b names test" "test" "$(ci_jobs CI-003)"
expect_ids "13.18 green: job ids in needs.<job>.outputs match case-insensitively (GitHub contexts are case-insensitive)" "$C/outputs-case.yml" ""
# RED proof: in detectNoDocsSkip() of ci-audit-rules.cjs replace `.filter((j) => !skipped.has(j.id))` with `.filter(() => skipped.size === 0)`
# (the old any-job rule): 13.9, 13.10, 13.11, 13.14 red. Drop `|| STATUS_RE.test(...)` in inheritedSet(): 13.14 red.
# Drop the `typeof s.id` / `steps.${id}.outputs` requirement of pathsFilterGates(): 13.3, 13.3c red.
