#!/usr/bin/env bash
# a1-owner case: lifecycle (spec 040 wave 3: status, list, remind with the fake clock A1_OWNER_NOW).
# Runs fixtures/lifecycle-checks.cjs; works standalone and sourced by run-tests.sh.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_run lifecycle lifecycle-checks.cjs
