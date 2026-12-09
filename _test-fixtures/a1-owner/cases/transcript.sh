#!/usr/bin/env bash
# a1-owner case: transcript reader (spec 040 FR-012/FR-013, wave 5). Runs fixtures/transcript-checks.cjs.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
owner_case_run transcript transcript-checks.cjs
