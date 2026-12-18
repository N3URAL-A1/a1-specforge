#!/usr/bin/env bash
# Sourced by run-tests.sh. Spec 057 Wave 7 (FR-018, FR-019): the Review-Verlauf reasons through the stub of this suite
# (A1_FX_PR_CREATED, A1_FX_PR_BODY_FILE). The full matrix (real chain, canary, epoch pin) lives in a1-review-verlauf/merge-checks.cjs.
echo "== VZ: Review-Verlauf block"
VZ_EPOCH="$(node -e 'process.stdout.write(require(process.argv[1]).VERLAUF_REQUIRED_FROM)' "$REPO_ROOT/_shared/lib/pr-merge-verlauf.cjs")"
VZ_AFTER="$(node -e 'process.stdout.write(new Date(Date.parse(process.argv[1]) + 1000).toISOString().replace(".000Z", "Z"))' "$VZ_EPOCH")"

new_pr vz1 0 0; mc
expect "VZ1 the default stub is a PR from before the constant: not checked, exit 0" "0|false|$VZ_EPOCH" "$RC|$(js 'j.verlauf.required')|$(js 'j.verlauf.required_from')"

printf 'no block here\n' > "$WORK/vz-body.md"
new_pr vz2 0 0; A1_FX_PR_CREATED="$VZ_AFTER" A1_FX_PR_BODY_FILE="$WORK/vz-body.md" mc --phase pr-7
expect "VZ2 a PR created after the constant without a block: exit 1, verlauf_missing only" "1|verlauf_missing" "$RC|$(reasons)"
expect "VZ2 the reason carries a fixed hint and no line of the body (count)" "1|0" "$(js 'j.reasons[0].hint.includes("review verlauf splice") ? 1 : 0')|$(printf '%s%s' "$OUT" "$ERR" | grep -c 'no block here')"

new_pr vz3 0 0; A1_FX_PR_CREATED="not-a-date" mc
expect "VZ3 an unreadable createdAt is exit 2, never 'not required'" 2 "$RC"
