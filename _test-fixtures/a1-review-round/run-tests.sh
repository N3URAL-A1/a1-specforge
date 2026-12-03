#!/usr/bin/env bash
# Gate review-round-limit: `a1-tools review round` (engine _shared/lib/review-round.cjs) and its wiring in
# a1-plan 04-audit.md, a1-pr-review 02-review.md and the a1-adam-auditor verdict rule.
# Every case runs the real CLI in a fresh throwaway git repo (no .git of this checkout is needed, so the
# suite also passes on a `git archive` snapshot). What makes it red: see _test-fixtures/CONVENTIONS.md.

set -u
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CLI="$ROOT/_shared/a1-tools.cjs"
pass=0
fail=0
pass_case() { echo "  PASS — $1"; pass=$((pass + 1)); }
fail_case() { echo "  FAIL — $1"; fail=$((fail + 1)); }

new_repo() { # new_repo <VAR> <label>: fresh git repo with one commit
  mk_workdir "$1" "$2"
  local d="${!1}"
  git -C "$d" init -q -b main 2>/dev/null || git -C "$d" init -q
  git -C "$d" -c user.name=fx -c user.email=fx@example.invalid -c commit.gpgsign=false -c core.hooksPath=/dev/null commit -q --allow-empty -m base
}
OUT=""
RC=0
rr() { # rr <repo> <args...>: one CLI call; sets OUT (stdout) and RC
  local d="$1"; shift
  OUT="$(cd "$d" && node "$CLI" review round "$@" 2>/dev/null)"; RC=$?
}
field() { node -e 'try{const v=JSON.parse(process.argv[1])[process.argv[2]];process.stdout.write(String(v))}catch(e){process.stdout.write("unparsable")}' "$OUT" "$1"; }
expect() { # expect <case> <rc> <state>
  local st; st="$(field state)"
  if [ "$RC" = "$2" ] && [ "$st" = "$3" ]; then pass_case "$1 (exit $RC, state $st)"; else fail_case "$1: want exit $2 state $3, got exit $RC state $st out=$OUT"; fi
}

echo "== engine: cumulative plan rounds"
new_repo A plan
rr "$A" --kind plan --blockers 2 --majors 1 --size 100 --phase p1; expect "RR1 first FAIL round revises" 0 revise
rr "$A" --kind plan --blockers 1 --majors 0 --size 110 --phase p1; expect "RR2 second FAIL round in a NEW invocation stops for the owner" 1 owner_decision
rr "$A" --kind plan --blockers 0 --majors 0 --phase p1; expect "RR3 any round while a decision is pending is refused" 1 owner_decision_pending
rr "$A" --kind plan --blockers 0 --majors 0 --phase p1; expect "RR3b a refused round does not count as a pass (still pending)" 1 owner_decision_pending
rr "$A" --kind plan --decision split --phase p1
if [ "$RC" = "0" ] && [ "$(field state)" = "decided" ]; then pass_case "RR4 the owner decision is accepted while pending"; else fail_case "RR4 decision: exit $RC out=$OUT"; fi
rr "$A" --kind plan --blockers 1 --majors 0 --phase p1; expect "RR5 after split the count restarts (first FAIL revises)" 0 revise

echo "== engine: verdict rule"
new_repo B verdict
rr "$B" --kind plan --blockers 3 --majors 0 --phase p2; expect "RR6 setup FAIL" 0 revise
rr "$B" --kind plan --blockers 0 --majors 4 --phase p2; expect "RR6 0 BLOCKER + MAJORs is a plan pass" 0 proceed
if [ "$(field verdict)" = "pass-with-majors" ]; then pass_case "RR6b verdict pass-with-majors"; else fail_case "RR6b verdict $(field verdict)"; fi
rr "$B" --kind plan --blockers 1 --majors 0 --phase p2; expect "RR7 a pass resets the streak (next FAIL revises, not stops)" 0 revise
rr "$B" --kind pr --blockers 0 --majors 2 --phase p2; expect "RR8 pr: 0 BLOCKER + MAJOR is not a pass; kinds count apart" 0 revise
rr "$B" --kind pr --blockers 0 --majors 0 --phase p2; expect "RR9 pr: 0/0 passes" 0 proceed

echo "== engine: pr accept guard"
new_repo D pracc
rr "$D" --kind pr --blockers 0 --majors 2 --phase pr-1
if [ "$(field verdict)" = "fail" ]; then pass_case "RR16 pr: 0 BLOCKER + MAJOR is labelled fail, not pass-with-majors"; else fail_case "RR16 verdict $(field verdict)"; fi
rr "$D" --kind pr --blockers 1 --majors 0 --phase pr-1; expect "RR17 setup: second pr round stops" 1 owner_decision
rr "$D" --kind pr --decision accept --phase pr-1
if [ "$RC" = "2" ] && [ "$(field reason)" = "blocker_not_acceptable" ]; then pass_case "RR17 pr accept with an open BLOCKER is refused (exit 2)"; else fail_case "RR17 exit $RC out=$OUT"; fi
rr "$D" --kind pr --decision split --phase pr-1
if [ "$RC" = "0" ]; then pass_case "RR17b split stays possible with an open BLOCKER"; else fail_case "RR17b exit $RC out=$OUT"; fi
new_repo F pracc3
rr "$F" --kind pr --blockers 0 --majors 2 --phase pr-3
rr "$F" --kind pr --blockers 0 --majors 1 --phase pr-3
rr "$F" --kind pr --blockers 1 --majors 0 --phase pr-3; expect "RR17c setup: a BLOCKER round while the decision is pending is refused" 1 owner_decision_pending
rr "$F" --kind pr --decision accept --phase pr-3
if [ "$RC" = "2" ] && [ "$(field reason)" = "blocker_not_acceptable" ]; then pass_case "RR17c a BLOCKER found in a refused round still blocks accept (review round 2 of PR #171)"; else fail_case "RR17c exit $RC out=$OUT"; fi
new_repo E pracc2
rr "$E" --kind pr --blockers 0 --majors 2 --phase pr-2
rr "$E" --kind pr --blockers 0 --majors 1 --phase pr-2
rr "$E" --kind pr --decision accept --phase pr-2
if [ "$RC" = "0" ] && [ "$(field state)" = "decided" ]; then pass_case "RR18 pr accept with open MAJORs only is accepted"; else fail_case "RR18 exit $RC out=$OUT"; fi

echo "== engine: decision guard, growth, scope, tamper"
new_repo C guard
rr "$C" --kind plan --decision accept --phase p3
if [ "$RC" = "2" ] && [ "$(field reason)" = "no_decision_pending" ]; then pass_case "RR10 a decision without a pending stop is refused (exit 2)"; else fail_case "RR10 exit $RC out=$OUT"; fi
rr "$C" --kind plan --blockers 1 --majors 0 --size 100 --phase p3
rr "$C" --kind plan --blockers 1 --majors 0 --size 130 --phase p3
if [ "$(field split_candidate)" = "true" ] && [ "$(field growth_pct)" = "30" ]; then pass_case "RR11 a plan grown 30 % is a split candidate"; else fail_case "RR11 split=$(field split_candidate) growth=$(field growth_pct)"; fi
rr "$C" --kind plan --decision accept --phase p3
rr "$C" --kind plan --blockers 1 --majors 0 --size 200 --phase p3
if [ "$RC" = "0" ] && [ "$(field split_candidate)" = "false" ]; then pass_case "RR12 accept ends the streak; the growth reference restarts"; else fail_case "RR12 exit $RC out=$OUT"; fi
rr "$C" --kind plan --blockers 1 --majors 0
if [ "$RC" = "2" ] && [ "$(field reason)" = "phase_required" ]; then pass_case "RR13 no --phase: exit 2 phase_required"; else fail_case "RR13 exit $RC out=$OUT"; fi
rr "$C" --kind plan --blockers x --majors 0 --phase p3
if [ "$RC" = "2" ]; then pass_case "RR14 a non-integer count is a usage error"; else fail_case "RR14 exit $RC"; fi
LOG="$C/.a1/phases/p3/gate-log.jsonl"
node -e 'const fs=require("fs");const f=process.argv[1];const l=fs.readFileSync(f,"utf8").split("\n");const i=l.findIndex((x)=>x.includes("\"round_blockers\":1"));if(i<0)process.exit(3);l[i]=l[i].replace("\"round_blockers\":1","\"round_blockers\":0");fs.writeFileSync(f,l.join("\n"))' "$LOG"
rr "$C" --kind plan --blockers 1 --majors 0 --phase p3
if [ "$RC" = "2" ] && [ "$(field reason)" = "untrusted_log" ]; then pass_case "RR15 an edited gate log is untrusted (exit 2), the count is not reset"; else fail_case "RR15 exit $RC out=$OUT"; fi

echo "== wiring"
AUD="$ROOT/skills/a1-plan/workflows/04-audit.md"
AUDC="$ROOT/skills/a1-plan/workflows/04c-round-limit.md"
REV="$ROOT/skills/a1-pr-review/workflows/02-review.md"
REVC="$ROOT/skills/a1-pr-review/workflows/02c-round-limit.md"
ADAM="$ROOT/agents/a1-adam-auditor.md"
fenced() { node -e 'const t=require("fs").readFileSync(process.argv[1],"utf8");const re=/```bash\n([\s\S]*?)```/g;let m,o="";while((m=re.exec(t)))o+=m[1];process.stdout.write(o)' "$1"; }
if fenced "$AUD" | grep -qF 'review round --kind plan --blockers <blockers> --majors <majors>' && fenced "$AUD" | grep -qF -- '--phase <phase_name>'; then
  pass_case "RW1 04-audit.md records every audit round in a fenced block with --phase <phase_name>"
else fail_case "RW1 04-audit.md has no fenced review round --kind plan call"; fi
if fenced "$AUDC" | grep -qF 'review round --kind plan --decision' && grep -qF 'simplify/split: the count restarts at 0; run the Snapshot step' "$AUDC" && head -1 "$AUDC" | grep -qxF '<!-- load: conditional trigger=review round -->' && grep -qF '04c-round-limit.md' "$AUD"; then
  pass_case "RW2 04c-round-limit.md (conditional on review round, named by 04-audit.md) records the owner decision"
else fail_case "RW2 no decision call in 04c-round-limit.md, or header/reference missing"; fi
if fenced "$REV" | grep -qF 'review round --kind pr --blockers <blockers> --majors <majors>' && fenced "$REV" | grep -qF -- '--phase pr-<n>'; then
  pass_case "RW3 02-review.md records every review round with --phase pr-<n>"
else fail_case "RW3 02-review.md has no fenced review round --kind pr call"; fi
if grep -qF 'PASS-WITH-MAJORS if 0 BLOCKER and at least one MAJOR' "$ADAM" && grep -qF 'A MAJOR never makes the verdict FAIL' "$ADAM"; then
  pass_case "RW4 Adam's verdict rule defines 0 BLOCKER + MAJOR as PASS-WITH-MAJORS"
else fail_case "RW4 Adam's verdict rule lacks PASS-WITH-MAJORS"; fi
if grep -qF 'Mode: RE-AUDIT' "$ADAM" && grep -qF 'Mode: RE-AUDIT (delta)' "$AUDC" && grep -qF 'rounds/PLAN-<N>.md' "$AUDC" && fenced "$AUDC" | grep -qF 'rounds/AUDIT-$N.md'; then
  pass_case "RW5 the re-audit is a delta audit (Adam mode + 04-audit prompt with the round snapshot diff)"
else fail_case "RW5 delta re-audit wiring missing"; fi

if fenced "$REVC" | grep -qF 'review round --kind pr --decision' && grep -qF 'delta review' "$REVC" && head -1 "$REVC" | grep -qxF '<!-- load: conditional trigger=review round -->' && grep -qF '02c-round-limit.md' "$REV"; then
  pass_case "RW6 02c-round-limit.md: delta re-review and the pr owner decision, conditional and named by 02-review.md"
else fail_case "RW6 02c-round-limit.md wiring missing"; fi

echo ""
echo "a1-review-round: $pass passed, $fail failed"
[[ $fail -eq 0 ]]
