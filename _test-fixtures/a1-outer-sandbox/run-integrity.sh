#!/usr/bin/env bash
# Runner of the cases in which the REAL runner meets the hull's integrity endings (exit 95/96, kill on the timeout; spec 043 fix round 1, Samuel SEC-1), with a real bwrap.
# Split from run-activation.sh to keep every runner of this suite under the 120 s budget. Shares the harness with run-tests.sh. Where no usable bwrap exists the cases print a named SKIP.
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
. "$SUITE_DIR/vra-lib.sh"
. "$SUITE_DIR/cases-integrity.sh"

echo "a1-outer-sandbox (integrity): $pass passed, $fail failed, $skip skipped"
[[ $fail -eq 0 ]]
