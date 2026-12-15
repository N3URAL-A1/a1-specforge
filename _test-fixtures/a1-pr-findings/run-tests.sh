#!/usr/bin/env bash
# Fixture suite for `a1-tools pr findings` (spec 054-review-dedupe-verify, roadmap 033): reviewer-block validation,
# BLOCKER evidence check against git objects, cross-source merge, atomic findings.json v2, findings-summary.
#
# Layout: this file sets up the harness and sources lib.sh, then every cases-*.sh of this directory in
# LC_ALL=C sorted glob order. A later wave adds one cases-*.sh and never edits this file.
#
# Wave 1 (this scaffold): cases-lib.sh (helper self-checks), cases-norm.sh (normalisation), cases-validate.sh V1-V14.
#
# Red proof (Wave 1): on main 4432a6a the modules _shared/lib/pr-findings-norm.cjs and pr-findings-validate.cjs do not
# exist; the whole suite except the helper self-checks is red there (see .a1/phases/033-review-dedupe-verify/evidence/wave-1.md).
#
# Measured red (one production line changed in a scratch copy, suite run in the outer hull; labels from the run):
#   Wave 1, validate: line check removed -> V3, V4, V14 red; line check weakened to ">= 1" -> V4 red;
#           evidence limit 20 -> 21 -> V12 red.
#   Wave 1, norm:     ".." segment check removed in normalizePath -> N3 red;
#           trailing-only trim in normalizeLine (open decision 1, rejected) -> N9, N12, N14, N15 red.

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
