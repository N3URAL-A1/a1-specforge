#!/usr/bin/env bash
# a1-owner case: owner verify race (spec 040 FR-008, wave 4). Runs fixtures/verify-race-checks.cjs: parallel verifies, one winner.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_run verify-race verify-race-checks.cjs
