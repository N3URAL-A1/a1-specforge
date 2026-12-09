#!/usr/bin/env bash
# a1-owner case: owner verify takes no asker input (spec 040 FR-011, wave 4). Runs fixtures/verify-no-input-checks.cjs.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_run verify-no-input verify-no-input-checks.cjs
