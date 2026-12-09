#!/usr/bin/env bash
# a1-owner case: store (spec 040 wave 1). Runs fixtures/store-checks.cjs; works standalone and sourced by run-tests.sh.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_run store store-checks.cjs
