#!/usr/bin/env bash
# a1-owner case: store (spec 040 FR-002, FR-021): no-follow opens, uid and mode checks, atomic transition, snapshot scope.
set -u
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_setup
node "$FIXTURES/store.test.cjs"
rc=$?
if [[ $rc -eq 0 ]]; then echo "OK    a1-owner store"; else echo "FAIL  a1-owner store (exit $rc)"; fi
exit $rc
