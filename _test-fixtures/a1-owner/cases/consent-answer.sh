#!/usr/bin/env bash
# a1-owner case: the consent-request question class, Oskar's answer with the pinned delegation, the verify refusal (spec 041, feature 051).
# Wave 0 skeleton: the sandbox guard runs FIRST (exit 2 with a named reason when HOME, TMPDIR, A1_OWNER_STATE_DIR or the tmux socket lie
# outside the guarded suite root); the node checks (fixtures/consent-answer-checks.cjs) grow in waves 2 and 4.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/guard.sh" || exit 2
owner_guard_or_exit --require-state
# the guard refuses an unsafe environment (child shell, explicit env; nothing here deletes a path)
_ca_probe() { env "$@" bash -c '. "$0"; owner_guard_check --require-state' "$SUITE_DIR/lib/guard.sh" 2>&1; }
_ca_out="$(_ca_probe A1_FX_ROOT="$A1_FX_ROOT" HOME="$HOME" TMPDIR="$A1_FX_ROOT" A1_OWNER_STATE_DIR="$(dirname "$A1_FX_ROOT")/state")"; _ca_rc=$?
if declare -F bad >/dev/null 2>&1; then
  assert_rc "consent-answer: a state dir outside the suite root aborts the case file" 2 "$_ca_rc" "$_ca_out"
  assert_contains "consent-answer: the abort names state_dir_outside_sandbox" "$_ca_out" "guard: state_dir_outside_sandbox"
fi
owner_case_run consent-answer consent-answer-checks.cjs
