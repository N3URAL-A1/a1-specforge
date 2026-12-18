#!/usr/bin/env bash
# Sourced by run-tests.sh. Spec 057 Wave 7 (FR-018, FR-019): the Review-Verlauf reasons through the stub of this suite
# (A1_FX_PR_CREATED, A1_FX_PR_BODY_FILE). The full matrix (real chain, canary, epoch pin) lives in a1-review-verlauf/merge-checks.cjs.
echo "== VZ: Review-Verlauf block"
VZ_EPOCH="$(node -e 'process.stdout.write(require(process.argv[1]).VERLAUF_REQUIRED_FROM)' "$REPO_ROOT/_shared/lib/pr-merge-verlauf.cjs")"
VZ_AFTER="$(node -e 'process.stdout.write(new Date(Date.parse(process.argv[1]) + 1000).toISOString().replace(".000Z", "Z"))' "$VZ_EPOCH")"

# SEC-R5-1: the exemption of a PR from before the constant is tested through the library seam `now` (inside the window), never the host clock.
VZ_LIB="$REPO_ROOT/_shared/lib/pr-merge-verlauf.cjs"
VZ_UNTIL="$(node -e 'process.stdout.write(require(process.argv[1]).VERLAUF_EXEMPT_UNTIL)' "$VZ_LIB")"
vz_lib() { # <createdAt> <now-ms> -> "required|reasons"
  node -e 'const L=require(process.argv[1]);const r=L.verlaufReasons({pr:"7",project:process.cwd(),now:Number(process.argv[3]),runGh:()=>({status:0,stdout:JSON.stringify({body:"",createdAt:process.argv[2]}),stderr:""})});process.stdout.write(r.required+"|"+r.reasons.map(x=>x.reason).join(","))' "$VZ_LIB" "$1" "$2"
}
VZ_INSIDE="$(node -e 'process.stdout.write(String(Date.parse(process.argv[1]) - 1000))' "$VZ_UNTIL")"
VZ_PAST="$(node -e 'process.stdout.write(String(Date.parse(process.argv[1]) + 1000))' "$VZ_UNTIL")"
expect "VZ1 a stub PR from before the constant, clock inside the window (seam): not required, no reason" "false|" "$(vz_lib 2026-01-01T00:00:00Z "$VZ_INSIDE")"
expect "VZ1 the same PR with the clock at or after exempt_until (seam): required, verlauf_missing" "true|verlauf_missing" "$(vz_lib 2026-01-01T00:00:00Z "$VZ_PAST")"
new_pr vz1 0 0; mc
expect "VZ1 CLI with the clock-pin preload: default stub is not checked, exit 0" "0|false|$VZ_EPOCH" "$RC|$(js 'j.verlauf.required')|$(js 'j.verlauf.required_from')"

printf 'no block here\n' > "$WORK/vz-body.md"
new_pr vz2 0 0; A1_FX_PR_CREATED="$VZ_AFTER" A1_FX_PR_BODY_FILE="$WORK/vz-body.md" mc --phase pr-7
expect "VZ2 a PR created after the constant without a block: exit 1, verlauf_missing only" "1|verlauf_missing" "$RC|$(reasons)"
expect "VZ2 the reason carries a fixed hint and no line of the body (count)" "1|0" "$(js 'j.reasons[0].hint.includes("review verlauf splice") ? 1 : 0')|$(printf '%s%s' "$OUT" "$ERR" | grep -c 'no block here')"

new_pr vz3 0 0; A1_FX_PR_CREATED="not-a-date" mc
expect "VZ3 an unreadable createdAt is exit 2, never 'not required'" 2 "$RC"

# SEC-R5-1 counter-test: a clone whose VERLAUF_EXEMPT_UNTIL lies in the past is a host clock after the window. Without the preload the
# default stub is a required PR (the time bomb, control); with it the suite logic stays green. The full suites are measured in evidence/review-round-6.md.
VZ_CLONE="$WORK/vz-clone"; a1_fx_rm_tree "${VZ_CLONE:?}"; mkdir -p "$VZ_CLONE"; cp -R "$REPO_ROOT/_shared" "$VZ_CLONE/_shared"
sed "s/^const VERLAUF_EXEMPT_UNTIL = '[0-9T:Z-]*';/const VERLAUF_EXEMPT_UNTIL = '2026-01-02T00:00:00Z';/" "$VZ_CLONE/_shared/lib/pr-merge-verlauf.cjs" > "$VZ_CLONE/pmv.tmp" && mv "$VZ_CLONE/pmv.tmp" "$VZ_CLONE/_shared/lib/pr-merge-verlauf.cjs"
expect "VZ5 the clone has the constant in the past (the simulated clock after the window)" "1" "$(grep -c "^const VERLAUF_EXEMPT_UNTIL = '2026-01-02T00:00:00Z';" "$VZ_CLONE/_shared/lib/pr-merge-verlauf.cjs" | tr -d ' ')"
VZ_SAVE_TOOLS="$TOOLS"; TOOLS="$VZ_CLONE/_shared/a1-tools.cjs"
new_pr vz5 0 0; NODE_OPTIONS= mc
expect "VZ5 control: without the preload the default stub of a clone after the window is a required PR (exit 2 phase_pr_mismatch, not green)" "2" "$RC"
new_pr vz6 0 0; mc
expect "VZ5 with the preload the suite logic stays green for a clone after the window: exit 0, not required" "0|false" "$RC|$(js 'j.verlauf.required')"
TOOLS="$VZ_SAVE_TOOLS"
