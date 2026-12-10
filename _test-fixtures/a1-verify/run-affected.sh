#!/usr/bin/env bash
# Runner of the affected-map cases of `verify run` (spec 027 slice 2: tracer parser, map generator, staleness check, bin/affected-trace.sh). Split from run-tests.sh in spec 043
# to keep every runner of this suite under the 120 s budget (these cases hold real sleeps for the suite-timeout and background-child checks). Shares the harness with run-tests.sh.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/harness.sh" || exit 2

. "$(dirname "${BASH_SOURCE[0]}")/cases-affected-map.sh"

echo "a1-verify (affected map): $pass passed, $fail failed"
[[ $fail -eq 0 ]]
