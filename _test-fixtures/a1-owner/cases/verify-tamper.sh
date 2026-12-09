#!/usr/bin/env bash
# a1-owner case: owner verify tamper (spec 040 FR-010, wave 4). Runs fixtures/verify-tamper-checks.cjs.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_run verify-tamper verify-tamper-checks.cjs
