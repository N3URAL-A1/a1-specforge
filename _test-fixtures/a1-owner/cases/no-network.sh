#!/usr/bin/env bash
# a1-owner case: no network, no stray child process (spec 040 FR-016, SC-006, wave 6). Runs fixtures/no-network-checks.cjs with the
# fake orchestrator (private tmux socket); works standalone and sourced by run-tests.sh.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_orch_run no-network no-network-checks.cjs
