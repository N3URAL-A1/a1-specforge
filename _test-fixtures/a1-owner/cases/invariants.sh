#!/usr/bin/env bash
# a1-owner case: invariants of the consent path (spec 040 FR-015, wave 6). Runs fixtures/invariants-checks.cjs; works standalone and sourced by run-tests.sh.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_orch_run invariants invariants-checks.cjs
