#!/usr/bin/env bash
# a1-owner case: owner answer (spec 040 FR-006, wave 3). Runs fixtures/answer-checks.cjs with the fake orchestrator.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_orch_run answer answer-checks.cjs
