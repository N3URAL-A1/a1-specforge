# Part 94 (Wave 6) — every rule id CI-000..CI-013 has a case in MUT_CASES of 30-mutation.sh (FR-017).
# RED proof: delete the `"CI-007|..."` line from MUT_CASES -> 94.1 red; 94.s plants that gap in a copy.
# Sourced by run-tests.sh.

CI_RULE_IDS=(CI-000 CI-001 CI-002 CI-003 CI-004 CI-005 CI-006 CI-007 CI-008 CI-009 CI-010 CI-011 CI-012 CI-013)

# missing_mut_ids <file> — prints the ids with no `"<id>|` entry in the file's MUT_CASES array.
missing_mut_ids() {
  local id miss=""
  for id in "${CI_RULE_IDS[@]}"; do
    grep -q "^  \"$id|" "$1" || miss="$miss $id"
  done
  printf '%s' "${miss# }"
}

expect "94.1 every id CI-000..CI-013 appears in MUT_CASES of 30-mutation.sh" "" "$(missing_mut_ids "$SUITE/parts/30-mutation.sh")"
expect "94.2 the id list holds 14 ids" "14" "${#CI_RULE_IDS[@]}"

# Self-check: the same function sees a gap.
grep -v '^  "CI-007|' "$SUITE/parts/30-mutation.sh" > "$WORK/mut-gap.sh"
expect "94.s a MUT_CASES copy without CI-007 is reported missing" "CI-007" "$(missing_mut_ids "$WORK/mut-gap.sh")"
sed 's/^  "CI-013|/  "CI-013 |/' "$SUITE/parts/30-mutation.sh" > "$WORK/mut-gap2.sh"
expect "94.s2 a malformed CI-013 entry is reported missing" "CI-013" "$(missing_mut_ids "$WORK/mut-gap2.sh")"
