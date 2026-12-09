#!/usr/bin/env bash
# a1-owner case: process-tree lineage check (spec 040 FR-006 F1, wave 3). Fake orchestrator on the private socket; works
# standalone and sourced by run-tests.sh. The node test kills the private tmux server itself on exit (idempotent with stop).
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_orch_run proctree proctree-checks.cjs
