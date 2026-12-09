#!/usr/bin/env bash
# a1-owner case: owner verify end to end (spec 040 wave 4). Runs fixtures/verify-e2e-checks.cjs with the fake orchestrator.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_orch_run verify-e2e verify-e2e-checks.cjs
