#!/usr/bin/env bash
# a1-owner case: the owner question class `round-limit` and the proof of a review-round decision (gate review-round-limit).
# Node checks: fixtures/round-limit-checks.cjs. The fake orchestrator (private tmux socket below the suite root) runs for the
# route=oskar cases (`owner ask`, the dialog refusal and the answer written inside Oskar's tree).
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/guard.sh" || exit 2
owner_guard_or_exit --require-state
if declare -F bad >/dev/null 2>&1 && [[ -n "${OWNER_TOOLS:-}" ]]; then
  . "$SUITE_DIR/lib/fake-orchestrator.sh"
  owner_fake_orch_start || { echo "FAIL  a1-owner round-limit: fake orchestrator did not start" >&2; exit 2; }
  owner_case_run round-limit round-limit-checks.cjs
  owner_fake_orch_stop
else
  owner_case_orch_run round-limit round-limit-checks.cjs
fi
