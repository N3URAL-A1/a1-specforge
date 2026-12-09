#!/usr/bin/env bash
# a1-owner case: text (spec 040 FR-017): clean, clip, question sha, secret refusal.
set -u
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_setup
node "$FIXTURES/text.test.cjs"
rc=$?
if [[ $rc -eq 0 ]]; then echo "OK    a1-owner text"; else echo "FAIL  a1-owner text (exit $rc)"; fi
exit $rc
