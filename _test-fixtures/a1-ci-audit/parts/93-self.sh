# Part 93 (Wave 6) — dog-food (FR-016): `ci audit` on this repository exits 0. `--repo-root` is explicit, so
# the case also runs from a `git archive` snapshot without `.git` (the snapshot-locale CI jobs).
# RED proof: delete `timeout-minutes` from one job of .github/workflows/test.yml -> 93.1 red (CI-005, exit 1).
# Sourced by run-tests.sh.

audit "$WORK" --json --repo-root "$REPO_ROOT"
expect "93.1 ci audit on the repo itself exits 0" "0" "$RC"
expect "93.2 test.yml is audited and parsed" "true" "$(jx "$OUT" 'j.files.some(f => f.path === ".github/workflows/test.yml" && f.parsed)')"
expect "93.3 no unwaived error" "0" "$(jx "$OUT" 'j.counts.error')"
expect "93.4 every waiver in the repo carries a reason (no CI-010/CI-011)" "false" "$(jx "$OUT" 'j.findings.some(f => f.id === "CI-010" || f.id === "CI-011")')"
