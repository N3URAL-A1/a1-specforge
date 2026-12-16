#!/usr/bin/env bash
# Fixture suite for `a1-tools pr findings` (spec 054-review-dedupe-verify, roadmap 033): reviewer-block validation,
# BLOCKER evidence check against git objects, cross-source merge, atomic findings.json v2, findings-summary.
#
# Layout: this file sets up the harness and sources lib.sh, then every cases-*.sh of this directory in
# LC_ALL=C sorted glob order. A later wave adds one cases-*.sh and never edits this file.
#
# Wave 1 (this scaffold): cases-lib.sh (helper self-checks), cases-norm.sh (normalisation), cases-validate.sh V1-V14.
# Wave 2: cases-evidence.sh E0-E27 and the SC-003 sweep (evidence check against git objects); V4/V6/V16 follow decision 1
#   (file or line null counts as absent).
#
# Wave 3: cases-merge.sh M1-M23, SC-001, SC-004a (seeded sweep) and SC-004b (every recorded merge run replayed through assert_no_loss).
# Wave 4: cases-cli.sh C1-C16 (check/write command, exits, atomic write, refusals), cases-summary.sh S1-S7 (findings-summary),
#   cases-perf.sh P1 (SC-005, 200 findings under 2 s).
#
# Red proof (Wave 1): on main 4432a6a the modules _shared/lib/pr-findings-norm.cjs and pr-findings-validate.cjs do not
# exist; the whole suite except the helper self-checks is red there (see .a1/phases/033-review-dedupe-verify/evidence/wave-1.md).
#
# Measured red (one production line changed in a scratch copy, suite run in the outer hull; labels from the run):
#   Wave 1, validate: line check removed -> V3, V4, V14 red; line check weakened to ">= 1" -> V4 red;
#           evidence limit 20 -> 21 -> V12 red.
#   Wave 1, norm:     ".." segment check removed in normalizePath -> N3 red;
#           trailing-only trim in normalizeLine (open decision 1, rejected) -> N9, N12, N14, N15 red.
#   Wave 2, validate: null no longer absent for file/line -> V4, V6, V16 red.
#   Wave 2, evidence: tolerance 3 -> 4 -> E10, E18 red; mode check dropped -> E19 red; rename treated as delete (status R, or
#           rename detection off with --no-renames) -> E16 red; base blob read at --base instead of the merge-base -> E15 red;
#           blank-quote guard dropped -> E9b red; first occurrence only -> E17 red; git redirect env kept -> E27 red;
#           theoretical mark dropped -> E12, E13 red; line bound +1 -> E7, E15c, E21 red; commit pre-check dropped -> E25 red;
#           sha shape check dropped -> E26 red; null file no longer absent -> E1, E6 red; entry mutated in place -> E23 red;
#           CRLF/whitespace class narrowed to blank and tab in normalizeLine -> SC-003b red (plus N10, N11, N14, N15).
#           Not observable: GIT_LITERAL_PATHSPECS (ls-tree does not glob; the E5 lookalike paths stay green without it).
#   Wave 3, merge: class guard dropped -> M4, M6, M22 red; placed at Reinhard's severity -> M13, M13b, SC-004a, SC-004b red;
#           Reinhard entries may take Reinhard entries (same source) -> M10, M12, M23, SC-004a red; last match instead of first -> M11 red;
#           invalid paths merge on the raw string -> M8 red; quote compared raw -> M3 red; blank quote counts as evidence -> M7b red;
#           null line equals null line -> M7b red; used flag not set -> 15 cases red; reason union without de-duplication -> M17 red;
#           verified needs every BLOCKER contributor -> M16 red; verification not stripped from MAJOR/MINOR -> M16, M18 red;
#           no deep copy (input objects shared, also a shallow copy) -> M20 red; merged_count not counted -> 18 cases red;
#           merged_from order Samuel first -> M11, M12, M15, M17, M19b, M23, SC-001, SC-004a red.
#   Wave 4, cli:  check exits 0 on an unverified BLOCKER -> C2, C2b red; directory created before validation -> C3, C3c, C4f, C11, C11b,
#           C11c red; findings.json symlink not refused -> C12, C12b red; .gitignore symlink not refused -> C11b red; .a1-review
#           symlink not refused -> C11 red; source_counts taken after the merge -> C8 red; head binding dropped -> C14 red; input size
#           cap x4 -> C4c red; lstat -> stat plus no O_NOFOLLOW -> C4b, C4f red (either alone is covered by the other: not observable);
#           verification_reasons kept on verified -> C1 red; in-place write instead of tmp+rename -> C15 red; merge fed unannotated
#           blocks -> C1, C2, C2b, C8 red; summary order swapped -> C10 red; Samuel BLOCKERs not checked -> C2b red; duplicate flag
#           allowed -> C5, C5k red.
#   Wave 4, summary: counts include merged_from -> S1, S7 red; legacy file reported as schema 2 -> S5c, S6, S6b red; source label
#           always appended -> S5a red; unverified line for any verification -> S4 red.
#   Wave 4, red proof: with pr-findings.cjs absent and pr.cjs at Wave 3, 122 passed, 83 failed (cases-cli, -summary, -perf added).
#   P1 (SC-005) prints its measured wall time ("P1 measured: N ms").

set -u
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2

export LC_ALL=C
SUITE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SUITE_DIR/../.." && pwd)"
TOOLS="$REPO_ROOT/_shared/a1-tools.cjs"

mk_workdir WORK work

pass=0
fail=0

pass_case() { echo "  PASS - $1"; pass=$((pass + 1)); }
fail_case() { echo "  FAIL - $1"; fail=$((fail + 1)); }

# shellcheck source=lib.sh
. "$SUITE_DIR/lib.sh"

sourced=0
for cases_file in "$SUITE_DIR"/cases-*.sh; do
  [[ -f "$cases_file" ]] || continue
  # shellcheck source=/dev/null
  . "$cases_file"
  sourced=$((sourced + 1))
done

echo "== suite shape: at least one cases file sourced"
if [[ "$sourced" -ge 1 ]]; then pass_case "sourced $sourced cases file(s)"; else fail_case "no cases-*.sh found"; fi

echo "a1-pr-findings: $pass passed, $fail failed"
[[ $fail -eq 0 ]]
