#!/usr/bin/env bash
# a1-owner case: owner verify, pin bound to the pane and the transcript envelope (spec 040 wave 5). Runs fixtures/verify-envelope-checks.cjs.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_run verify-envelope verify-envelope-checks.cjs
