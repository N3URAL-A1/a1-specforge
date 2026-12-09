#!/usr/bin/env bash
# a1-owner case: owner verify expiry (spec 040 FR-009, wave 4). Runs fixtures/verify-expiry-checks.cjs with the fake clock.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_run verify-expiry verify-expiry-checks.cjs
