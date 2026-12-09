#!/usr/bin/env bash
# a1-owner case: owner withdraw (spec 040 FR-014, wave 5). Runs fixtures/withdraw-checks.cjs with the fake orchestrator.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_orch_run withdraw withdraw-checks.cjs
