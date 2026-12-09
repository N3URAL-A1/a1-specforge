#!/usr/bin/env bash
# a1-owner case: audit (spec 040 FR-018): append-only log with sha, no question text.
set -u
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_setup
node "$FIXTURES/audit.test.cjs"
rc=$?
if [[ $rc -eq 0 ]]; then echo "OK    a1-owner audit"; else echo "FAIL  a1-owner audit (exit $rc)"; fi
exit $rc
