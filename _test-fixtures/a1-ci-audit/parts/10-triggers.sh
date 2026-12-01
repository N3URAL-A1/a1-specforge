# Part 10 (Wave 2) — rule helpers and trigger normalisation (FR-006 trigger shapes; edge cases
# "on: list/scalar/map, push: null" and "pull_request_target counts as PR trigger"). Sourced by run-tests.sh.
# The helpers below are used by parts 11-30.

# ci_run <workflow-file> [audit args] — audits one file as .github/workflows/ci.yml of a scratch repo.
# Sets RC, OUT, IDS (unique finding ids, sorted, comma separated).
ci_run() {
  [[ -n "${CIR:-}" ]] || mk_repo CIR ci-rules
  rm -f "$CIR"/.github/workflows/*
  cp "$1" "$CIR/.github/workflows/ci.yml"; shift
  audit "$CIR" --json "$@"
  IDS="$(jx "$OUT" '[...new Set(j.findings.map(f => f.id))].sort().join(",")')"
}
# ci_jobs <ID> — jobs named by the findings with that id (sorted, comma separated), from the last ci_run.
ci_jobs() { jx "$OUT" "j.findings.filter(f => f.id === '$1').map(f => f.job).sort().join(',')"; }
# ci_field <ID> <field> — a field of the first finding with that id.
ci_field() { jx "$OUT" "(() => { const v = (j.findings.find(f => f.id === '$1') || {})['$2']; return v === undefined ? 'none' : v; })()"; }
# expect_ids <name> <file> <ids> — the audit of <file> reports exactly this id set.
expect_ids() { ci_run "$2"; expect "$1" "$3" "$IDS"; }

T="$CASES/10-triggers"
for shape in list-inline list-block map-null map-empty; do
  expect_ids "10.1 lomberg double-trigger as '$shape': exactly CI-001" "$T/$shape.yml" "CI-001"
done
expect_ids "10.2 scalar 'on: push' has no PR trigger: no CI-001, no CI-002" "$T/scalar-push.yml" ""
expect_ids "10.3 scalar 'on: pull_request' is a PR trigger: CI-002" "$T/scalar-pr.yml" "CI-002"
expect_ids "10.4 pull_request_target counts for CI-002" "$T/prt-concurrency.yml" "CI-002"
expect_ids "10.5 pull_request_target counts for CI-002, CI-003 and CI-006 on a heavy job" "$T/prt-heavy.yml" "CI-002,CI-003,CI-006"
expect_ids "10.6 pull_request_target counts for CI-007 (draft gate, types lack ready_for_review)" "$T/prt-draft-types.yml" "CI-007"
expect "10.6b CI-007 names the trigger in its message" "true" "$(jx "$OUT" "j.findings[0].message.includes('pull_request_target')")"
expect_ids "10.7 push + pull_request_target unfiltered is CI-001" "$CASES/11-ci001/prt-red.yml" "CI-001"
