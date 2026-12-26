#!/usr/bin/env bash
# Fixture: _shared/bin/outer-sandbox.sh (spec 037, FR-015..FR-025), exercised ONLY with stub bwrap,
# stub systemd-run and stub stat on a PATH this suite controls. The shipped script is never run for real here.
#
# The run base dir (A1_OUTER_BASE) always lies below this suite's own scratch dir (_test-fixtures/lib/tmp.sh).
# Cases that point the removal guard at hostile system paths ("/", "/home", "/usr", the real HOME) run only
# when the sandbox is measured (a write to /var/tmp fails); outside a sandbox they print SKIP.
#
# Red-making changes are listed at the top of each cases-*.sh file.
set -u

SUITE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$SUITE_DIR/../.." && pwd -P)"
SCRIPT="$REPO_ROOT/_shared/bin/outer-sandbox.sh"
. "$SUITE_DIR/../lib/tmp.sh" || exit 2

. "$SUITE_DIR/harness.sh" || exit 2

if [[ ! -f "$SCRIPT" ]]; then
  bad "S0 the script exists: _shared/bin/outer-sandbox.sh"
fi

# shellcheck source=/dev/null
. "$SUITE_DIR/cases-rundir.sh"
[[ -f "$SUITE_DIR/cases-guards.sh" ]] && . "$SUITE_DIR/cases-guards.sh"
. "$SUITE_DIR/cases-worktree.sh"
. "$SUITE_DIR/real-hull.sh"
. "$SUITE_DIR/cases-signals.sh"
. "$SUITE_DIR/cases-gitmeta.sh"
. "$SUITE_DIR/cases-escapes.sh"
. "$SUITE_DIR/cases-nested.sh"
. "$SUITE_DIR/cases-gatelog.sh"
. "$SUITE_DIR/cases-network.sh"
. "$SUITE_DIR/cases-prefix.sh"
. "$SUITE_DIR/cases-prefix-real.sh"
. "$SUITE_DIR/cases-helper.sh"
. "$SUITE_DIR/cases-plain.sh"
. "$SUITE_DIR/cases-help.sh"
. "$SUITE_DIR/cases-guardlint.sh"
. "$SUITE_DIR/cases-hardening.sh"
. "$SUITE_DIR/cases-report-file.sh"
. "$SUITE_DIR/cases-path-trust.sh"
. "$SUITE_DIR/cases-report-hull.sh"

echo "a1-outer-sandbox: $pass passed, $fail failed, $skip skipped"
[[ $fail -eq 0 ]]
