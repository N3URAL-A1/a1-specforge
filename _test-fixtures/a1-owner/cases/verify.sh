#!/usr/bin/env bash
# a1-owner case: owner verify core (spec 040 FR-007/FR-008, wave 4). Runs fixtures/verify-checks.cjs; the end-to-end
# chain through the fake orchestrator lives in verify-e2e (answer inside Oskar's tree, verify from outside).
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_run verify verify-checks.cjs
