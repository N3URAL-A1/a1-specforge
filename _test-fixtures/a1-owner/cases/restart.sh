#!/usr/bin/env bash
# a1-owner case: an Oskar restart while a question is open (spec 040 FR-014, wave 5). Runs fixtures/restart-checks.cjs with the fake orchestrator.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_orch_run restart restart-checks.cjs
