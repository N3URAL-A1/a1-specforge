#!/usr/bin/env bash
# a1-owner case: text (spec 040 wave 1). Runs fixtures/text.test.cjs; works standalone and sourced by run-tests.sh.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_run text text.test.cjs
