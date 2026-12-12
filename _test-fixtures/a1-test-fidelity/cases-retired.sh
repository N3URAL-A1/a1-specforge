#!/usr/bin/env bash
# Sourced by run-tests.sh (spec 045-stale-dispositions, Wave 2: FR-006, FR-009 on the test-fidelity side). Uses the suite helpers
# new_repo, plant, head_commit, run_tf, js, fcount, expect, G, R, WORK, TOOLS, QUOTE_AFTER.
# Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
# A finding whose fingerprint belongs to a retired fidelity entry is reported again, stays in `findings` and carries
# retired_disposition {retired_by, retired_at, retired_reason}; the exit code is that of a store without the entry.

rdis() { OUT_D="$(cd "$R" && node "$TOOLS" disposition "$@" 2>"$WORK/err-d")"; RC_D=$?; }

new_repo; plant "$QUOTE_AFTER" "$R/tests/q.test.ts" skip; head_commit; run_tf
expect "RT1 planted it.skip: one skipped-test finding, exit 1 (count)" "1|1" "$RC|$(fcount skipped-test)"
FPT="$(js "j.findings.find(f=>f.rule==='skipped-test').fingerprint")"; NALL="$(js 'j.findings.length')"
rdis add --kind fidelity --fingerprint "$FPT" --reason "fixture: reviewed skip" --by fx
run_tf
expect "RT1 control (not retired): the disposition clears the finding: exit 0, 0 findings, dispositioned 1 (count)" "0|0|1" "$RC|$(js 'j.findings.length')|$(js 'j.dispositioned')"
rdis retire "$FPT" --reason "PR merged" --by walter
expect "RT1 retire exits 0" 0 "$RC_D"
run_tf
expect "RT1 retired: the finding is back, exit 1 (same findings count as without any entry)" "1|$NALL" "$RC|$(js 'j.findings.length')"
expect "RT1 retired: nothing counts as dispositioned (count 0), status findings" "0|findings" "$(js 'j.dispositioned')|$(js 'j.status')"
expect "RT1 the finding carries retired_disposition with exactly retired_at, retired_by, retired_reason (values from the entry)" "retired_at,retired_by,retired_reason|walter|PR merged" "$(js "const r=j.findings.find(f=>f.fingerprint==='$FPT').retired_disposition; Object.keys(r).sort().join(',')+'|'+r.retired_by+'|'+r.retired_reason")"
expect "RT1 exactly one finding carries the key (count 1)" 1 "$(js "j.findings.filter(f=>'retired_disposition' in f).length")"
new_repo; plant "$QUOTE_AFTER" "$R/tests/q.test.ts" skip; head_commit; run_tf
expect "RT2 control: findings of a store without any entry carry no retired_disposition key (count 0)" 0 "$(js "j.findings.filter(f=>'retired_disposition' in f).length")"
new_repo; plant "$QUOTE_AFTER" "$R/tests/q.test.ts" skip; head_commit
rdis add --kind fidelity --fingerprint "$FPT" --reason "fixture: reviewed skip" --by fx
rdis add --kind fidelity --fingerprint "skipped-test:tests/other.test.ts:0123456789abcdef" --reason "fixture: other" --by fx
rdis retire "skipped-test:tests/other.test.ts:0123456789abcdef" --reason "PR merged" --by walter; run_tf
expect "RT3 a retired entry for ANOTHER fingerprint changes nothing: the finding stays cleared by its own entry (exit 0, dispositioned 1)" "0|1" "$RC|$(js 'j.dispositioned')"
