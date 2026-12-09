#!/usr/bin/env bash
# a1-owner case: the forged-case corpus T1 to T12 of the threat table (spec 040 SC-004, wave 6). Runs fixtures/corpus-checks.cjs with the
# fake orchestrator (private tmux socket); works standalone and sourced by run-tests.sh.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_orch_run corpus corpus-checks.cjs
