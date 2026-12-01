# Part 21 (Wave 2) — the lomberg shape (SC-001, AC-032-2.1, AC-032-2.2): the pre-fix workflow of
# lomberg-duesseldorf (bare push + pull_request, one job, no timeout, no concurrency), copied verbatim
# from origin/main of that repo. Sourced by run-tests.sh.
L="$CASES/21-lomberg/red.yml"
ci_run "$L"
expect "21.1 SC-001: exit 1" "1" "$RC"
expect "21.1b findings include CI-001, CI-002, CI-003 and CI-005 (AC-032-2.1); CI-006 is the fifth" "CI-001,CI-002,CI-003,CI-005,CI-006" "$IDS"
expect "21.1c all five are errors, none waived" "5|0" "$(jx "$OUT" 'j.counts.error')|$(jx "$OUT" 'j.counts.waived')"
expect "21.1d job-level findings name the job ci" "ci|ci" "$(ci_jobs CI-005)|$(ci_jobs CI-006)"

W="$WORK/lomberg-waived.yml"
{
  printf '# ci-audit-waive: CI-001 reason: lomberg-shaped fixture, double trigger kept\n'
  printf '# ci-audit-waive: CI-002 reason: lomberg-shaped fixture, no concurrency\n'
  printf '# ci-audit-waive: CI-003 reason: lomberg-shaped fixture, no docs skip\n'
  printf '# ci-audit-waive: CI-005 reason: lomberg-shaped fixture, no timeout\n'
  printf '# ci-audit-waive: CI-006 reason: lomberg-shaped fixture, no draft gate\n'
  cat "$L"
} > "$W"
ci_run "$W"
expect "21.2 AC-032-2.2: waived twin exits 0" "0" "$RC"
expect "21.2b every finding is waived with its own reason" "true" "$(jx "$OUT" 'j.findings.length === 5 && j.findings.every(f => f.waived === true && f.waiver_reason.startsWith("lomberg-shaped fixture"))')"
expect "21.2c counts: five waived, nothing else" '{"error":0,"warn":0,"info":0,"waived":5}' "$(jx "$OUT" 'j.counts')"
