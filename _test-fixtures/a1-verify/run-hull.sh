#!/usr/bin/env bash
# Runner of the outer sandbox hull cases of `verify run` (spec 043 FR-009, FR-011, FR-015..FR-019): the trusted outer_sandbox config, a recording STUB hull for the
# runner side (required, fail closed, bootstrap, hull source rule, integrity), the 037 wrapper inside the hull. Split from run-tests.sh to keep every runner of this
# suite under the 120 s budget. Shares the harness with run-tests.sh. The real hull is exercised by a1-outer-sandbox.
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2
. "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/harness.sh" || exit 2

. "$(dirname "${BASH_SOURCE[0]}")/cases-outer-sandbox.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-hull-run.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-hull-bootstrap.sh"
. "$(dirname "${BASH_SOURCE[0]}")/cases-hull-integrity.sh"

echo "a1-verify (hull): $pass passed, $fail failed"
[[ $fail -eq 0 ]]
