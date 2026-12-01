# Part 20 (Wave 2) — waivers (FR-008, AC-032-2.3): valid, short reason -> CI-010, unknown id -> CI-011,
# multi-id, waived findings stay listed, file scope. Sourced by run-tests.sh.
C="$CASES/20-waiver"
BASE="$CASES/19-ci013/green.yml"      # exactly one finding: CI-004 (warn)
# wv <head-text> [base] — writes a workflow with <head-text> prepended, prints its path.
wv() { local f="$WORK/wv-$RANDOM-$RANDOM.yml"; { printf '%s\n' "$1"; cat "${2:-$BASE}"; } > "$f"; printf '%s' "$f"; }

ci_run "$BASE" --fail-on warn
expect "20.0 baseline without a waiver: CI-004 only, exit 1 under --fail-on warn" "CI-004|1" "$IDS|$RC"

ci_run "$(wv '# ci-audit-waive: CI-004 reason: public repo without branch protection')" --fail-on warn
expect "20.1 valid waiver (ci004-waived): exit 0 even under --fail-on warn" "0" "$RC"
expect "20.1b the finding stays listed as waived with its reason" "CI-004|true|public repo without branch protection" "$(jx "$OUT" 'j.findings[0].id + "|" + j.findings[0].waived + "|" + j.findings[0].waiver_reason')"
expect "20.1c counts: waived 1, warn 0" '{"error":0,"warn":0,"info":0,"waived":1}' "$(jx "$OUT" 'j.counts')"
expect "20.1d status clean (nothing unwaived left)" "clean" "$(jx "$OUT" 'j.status')"
expect "20.1e the waived finding keeps its line" "true" "$(jx "$OUT" 'Number.isInteger(j.findings[0].line)')"

ci_run "$(wv '# ci-audit-waive: CI-004 reason: 0123456789')" --fail-on warn
expect "20.2 a reason of exactly 10 characters waives" "0|true" "$RC|$(jx "$OUT" 'j.findings[0].waived')"
ci_run "$(wv '# ci-audit-waive: CI-004 reason: 012345678')"
expect "20.3 a reason of 9 characters waives nothing: CI-010 and CI-004 unwaived" "CI-004,CI-010" "$IDS"
expect "20.3b CI-010 is an error: exit 1" "1" "$RC"
expect "20.3c CI-010 is reported on the comment line (line 1)" "1" "$(ci_field CI-010 line)"
expect "20.3d CI-004 has no waived flag" "none" "$(ci_field CI-004 waived)"
ci_run "$(wv '# ci-audit-waive: CI-004 reason:')"
expect "20.4 empty reason (AC-032-2.3): CI-010, finding stays unwaived" "CI-004,CI-010|1" "$IDS|$RC"
ci_run "$(wv '# ci-audit-waive: CI-004')"
expect "20.4b no reason keyword at all: CI-010" "CI-004,CI-010" "$IDS"
ci_run "$(wv '# ci-audit-waive: CI-004 reason:       ')"
expect "20.4c a whitespace-only reason: CI-010" "CI-004,CI-010" "$IDS"

ci_run "$(wv '# ci-audit-waive: CI-099 reason: this id does not exist at all')"
expect "20.5 unknown id: CI-011 (warn), CI-004 unwaived" "CI-004,CI-011" "$IDS"
expect "20.5b CI-011 severity warn" "warn" "$(ci_field CI-011 severity)"
ci_run "$(wv '# ci-audit-waive: ci-004 reason: lower case is not an id here')"
expect "20.5c ids are case-sensitive: lower case is unknown" "CI-004,CI-011" "$IDS"
ci_run "$(wv '# ci-audit-waive: CI-004, CI-099 reason: one known and one unknown id')"
expect "20.5d known id waived, unknown id reported" "CI-004,CI-011|true" "$IDS|$(ci_field CI-004 waived)"

ci_run "$(wv '# ci-audit-waive: CI-099 reason: x
# ci-audit-waive: CI-004 reason: second comment has a proper reason')"
expect "20.6 two comments: short one raises CI-010 (and CI-011 for its id), the other still waives" "CI-004,CI-010,CI-011|true" "$IDS|$(ci_field CI-004 waived)"

ci_run "$(wv '# ci-audit-waive: CI-004 reason: waived here but CI-010 cannot be waived
# ci-audit-waive: CI-010 reason: pretend the bad waiver below is fine
# ci-audit-waive: CI-004 reason: short')"
expect "20.7 CI-010 itself cannot be waived" "CI-004,CI-010|none" "$IDS|$(ci_field CI-010 waived)"

ci_run "$(wv '# ci-audit-waive: CI-001, CI-002 reason: lomberg shape kept on purpose
# ci-audit-waive: CI-003 CI-005 reason: whitespace separated ids also work' "$CASES/21-lomberg/red.yml")"
expect "20.8 multi-id comments: CI-006 stays unwaived, exit 1" "1|CI-006" "$RC|$(jx "$OUT" 'j.findings.filter(f => f.waived !== true).map(f => f.id).join(",")')"
expect "20.8b four findings waived and counted" "4" "$(jx "$OUT" 'j.counts.waived')"
expect "20.8c waived findings stay in the list" "CI-001,CI-002,CI-003,CI-005,CI-006" "$IDS"

ci_run "$(wv '# ci-audit-waive: CI-004 reason: waiver for a finding that does not exist' "$CASES/13-ci003/cheap-only.yml")"
expect "20.9 a waiver without a matching finding is harmless: clean, exit 0" "clean|0|0" "$(jx "$OUT" 'j.status')|$RC|$(jx "$OUT" 'j.counts.waived')"

# quoted text and block scalars are not comments
F="$WORK/wv-quoted.yml"
sed 's|^name: CI$|name: "# ci-audit-waive: CI-004 reason: inside a quoted string only"|' "$BASE" > "$F"
ci_run "$F"
expect "20.10 a waiver text inside a quoted value is not a comment: not honored" "CI-004|none" "$IDS|$(ci_field CI-004 waived)"
F="$WORK/wv-block.yml"
{ cat "$BASE"; printf '      - run: |\n          # ci-audit-waive: CI-004 reason: inside a block scalar only\n          echo hi\n'; } > "$F"
ci_run "$F"
expect "20.11 a waiver text inside a block scalar is not a comment: not honored" "CI-004|none" "$IDS|$(ci_field CI-004 waived)"
F="$WORK/wv-trailing.yml"
sed 's|^name: CI$|name: CI  # ci-audit-waive: CI-004 reason: trailing comment on the name line|' "$BASE" > "$F"
ci_run "$F"
expect "20.12 a trailing comment counts, anywhere in the file" "true" "$(ci_field CI-004 waived)"

# file scope: a waiver in one file never reaches another file
mk_repo WV wv-scope
{ printf '# ci-audit-waive: CI-004 reason: scoped to this file only\n'; cat "$BASE"; } > "$WV/.github/workflows/a.yml"
cp "$BASE" "$WV/.github/workflows/b.yml"
audit "$WV" --json
expect "20.13 file scope: a.yml waived, b.yml not" "a.yml:true,b.yml:undefined" "$(jx "$OUT" 'j.findings.map(f => f.file.split("/").pop() + ":" + f.waived).join(",")')"
expect "20.13b counts: one waived, one warn" '{"error":0,"warn":1,"info":0,"waived":1}' "$(jx "$OUT" 'j.counts')"

# text output marks the waiver
audit "$WV"
expect_has "20.14 text output shows the waiver reason" "(waived: scoped to this file only)" "$OUT"

# --- Fix round A: CI-000 raised by the rules (a root or job that is not a mapping) cannot be waived ---
ci_run "$(wv '# ci-audit-waive: CI-000 reason: pretend the broken job is fine' "$CASES/28-misc/ci000-job-scalar.yml")"
expect "20.15 CI-000 stays unwaived and fails: exit 1" "1|none" "$RC|$(ci_field CI-000 waived)"
expect "20.15b counts: the error is counted, nothing waived" "1|0" "$(jx "$OUT" 'j.counts.error')|$(jx "$OUT" 'j.counts.waived')"
ci_run "$(wv '# ci-audit-waive: CI-000 reason: pretend the list root is fine' "$CASES/28-misc/ci000-root-list.yml")"
expect "20.15c a waiver does not turn a list root clean either: exit 1" "1|none" "$RC|$(ci_field CI-000 waived)"
# RED proof: in ci-audit-waiver.cjs drop 'CI-000' from UNWAIVABLE: 20.15, 20.15b, 20.15c red (exit 0, waived true).
