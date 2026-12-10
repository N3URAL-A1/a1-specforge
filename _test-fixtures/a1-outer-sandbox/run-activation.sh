#!/usr/bin/env bash
# Runner of the cases that start the REAL runner and the REAL hull with a real bwrap (spec 043 Wave 6: verify run through the hull, the ai-server style
# TMPDIR check, the cleanup of four kinds of run). Split from run-tests.sh to keep every runner of this suite under the 120 s budget (timing risk of
# the wave plan). Shares the harness with run-tests.sh. Where no usable bwrap exists the cases print a named SKIP.
set -u

SUITE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$SUITE_DIR/../.." && pwd -P)"
SCRIPT="$REPO_ROOT/_shared/bin/outer-sandbox.sh"
. "$SUITE_DIR/../lib/tmp.sh" || exit 2
. "$SUITE_DIR/harness.sh" || exit 2

if [[ ! -f "$SCRIPT" ]]; then
  bad "S0 the script exists: _shared/bin/outer-sandbox.sh"
fi

. "$SUITE_DIR/real-hull.sh"
. "$SUITE_DIR/cases-activation.sh"

echo "a1-outer-sandbox (activation): $pass passed, $fail failed, $skip skipped"
[[ $fail -eq 0 ]]
