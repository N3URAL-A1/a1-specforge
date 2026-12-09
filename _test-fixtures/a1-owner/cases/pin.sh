#!/usr/bin/env bash
# a1-owner case: owner pin (spec 040 FR-012/FR-014, wave 3). Runs fixtures/pin-checks.cjs with the fake orchestrator.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_orch_run pin pin-checks.cjs
