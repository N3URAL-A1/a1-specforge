#!/usr/bin/env bash
# Gate plan-major-coverage: `a1-tools plan major-coverage` (engine _shared/lib/major-coverage.cjs, spec 036).
# Every case runs the real CLI on fixture files under fixtures/. Their shapes are copied from real
# files: AUDIT.md follows Adam's Step 7 template (`agents/a1-adam-auditor.md`); PLAN.md follows
# Pablo's `## Wave N` / `### Task N.N` template, with an action line `**[M1] ...` (real: obsidian-lumen
# M1-P2 PLAN.md `**[M4] ...`), `## Known Issues` entries `- **[M2]** ...` (real: vf-knowledgebase
# M1-P3 PLAN.md) and a `## Revision Notes` paragraph. Expected results are literals in this file,
# never computed with the engine's parser (independent self-test). The suite needs no `.git` of this
# checkout (the gate-log case builds its own throwaway repo), so it also passes on a `git archive`
# snapshot.
#
# ## RED proof (case -> named mutation in _shared/lib/major-coverage.cjs)
# Each mutation was applied alone to a `git archive` snapshot without .git (mutate.sh in this
# directory) and the suite run there. Measured red 2026-12-03 (a-l), 2026-12-04 (m-t and the re-run of a-l):
# | id | mutation | cases that went red |
# |----|----------|---------------------|
# | a | delete `if (t.fenced) continue;` in planCoveredIds() (fenced ids count) | MC4, MC22 |
# | b | planCoveredIds(): the section test becomes `if (true)` (any mention counts) | MC5, MC23, MC21b, MC21c |
# | c | ID_RE gets the `i` flag (case-insensitive) | MC6 |
# | d | ID_RE drops the closing `\]` (prefix match) | MC7c |
# | e | checkMajorCoverage(): the `majors:` cross-check becomes `if (false)` | MC10, MC25 |
# | f | auditMajorIds(): `### Prior findings` is read like `### MAJOR` | MC8, MC8b |
# | g | checkMajorCoverage(): the zero-ids check becomes `if (false)` | MC12 |
# | h | checkMajorCoverage(): the duplicate check becomes `if (false)` | MC13 |
# | i | checkMajorCoverage(): the verdict gate becomes `if (false)` (PASS/FAIL checked like PASS-WITH-MAJORS) | MC9, MC9c, MC18c |
# | j | checkMajorCoverage(): `missing` is cut to its first id (`.slice(0, 1)`) | MC3 |
# | k | planCoveredIds(): the `## Known Issues` section no longer counts | MC1, MC1b, MC6, MC7, MC8, MC17, MC20, MC24 |
# | l | normalise(): BOM and CRLF are no longer stripped | MC17 |
# | m | checkMajorCoverage(): unknown verdicts return not_applicable again (pre-#178 behaviour) | MC18, MC18b |
# | n | checkMajorCoverage(): the repeated-key check becomes `if (false)` | MC19 |
# | o | AUDIT_ID_RE loses its list-head anchor (every [M<n>] on a MAJOR line counts) | MC20 |
# | p | tagLines(): stripComments() is bypassed (the raw line is kept) | MC21, MC21b, MC21c |
# | q | tagLines(): the fence regex is back to `^ {0,3}` | MC22 |
# | r | planCoveredIds(): a `###` under Known Issues no longer ends coverage | MC23 |
# | s | tagLines(): the heading is matched on the raw line again (comment state ignored) | MC21b, MC21c |
# | t | duplicates(): back to the quadratic `filter`/`indexOf` form | MC25 |

set -u
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CLI="$ROOT/_shared/a1-tools.cjs"
FX="$ROOT/_test-fixtures/a1-plan-major-coverage/fixtures"

unset A1_VAULT_ROOT
unset A1_GATE_LOG_SKIP_ROOT
pass=0
fail=0
pass_case() { echo "  PASS — $1"; pass=$((pass + 1)); }
fail_case() { echo "  FAIL — $1"; fail=$((fail + 1)); }

mk_workdir CWD cwd   # the gate log of an un-phased call lands here, never in the checkout
OUT=""
RC=0
mc() { # mc <plan> <audit> [extra args]: one CLI call; sets OUT (stdout) and RC
  local plan="$1" audit="$2"; shift 2
  OUT="$(cd "$CWD" && node "$CLI" plan major-coverage --plan "$plan" --audit "$audit" "$@" 2>/dev/null)"; RC=$?
}
field() { # field <json-key>: JSON-stringified value of one key of OUT
  node -e 'try{process.stdout.write(JSON.stringify(JSON.parse(process.argv[1])[process.argv[2]]))}catch(e){process.stdout.write("unparsable")}' "$OUT" "$1"
}
expect() { # expect <case> <rc> <status> [missing-json]
  local st mi; st="$(field status)"; mi="$(field missing)"
  if [ "$RC" != "$2" ] || [ "$st" != "\"$3\"" ]; then fail_case "$1: want exit $2 status $3, got exit $RC status $st out=$OUT"; return; fi
  if [ $# -ge 4 ] && [ "$mi" != "$4" ]; then fail_case "$1: want missing $4, got $mi"; return; fi
  pass_case "$1 (exit $RC, status $3${4:+, missing $4})"
}

echo "== covered / uncovered"
mc "$FX/plan-ok.md" "$FX/audit-2majors.md"
expect "MC1 task [M1] + Known Issues [M2] cover both ids" 0 pass '[]'
[ "$(field majors)" = '["M1","M2"]' ] && [ "$(field covered)" = '["M1","M2"]' ] \
  && pass_case "MC1b majors and covered list both ids in AUDIT order" || fail_case "MC1b majors=$(field majors) covered=$(field covered)"
mc "$FX/plan-missing-m2.md" "$FX/audit-2majors.md"
expect "MC2 one of two ids missing names exactly it" 1 fail '["M2"]'
[ "$(field covered)" = '["M1"]' ] && pass_case "MC2b covered holds only M1" || fail_case "MC2b covered=$(field covered)"
mc "$FX/plan-missing-m2.md" "$FX/audit-3majors.md"
expect "MC3 every missing id is listed, not only the first" 1 fail '["M2","M3"]'
mc "$FX/plan-fenced-only.md" "$FX/audit-2majors.md"
expect "MC4 id only inside fenced code is not covered" 1 fail '["M2"]'
mc "$FX/plan-revision-notes-only.md" "$FX/audit-2majors.md"
expect "MC5 id only in ## Revision Notes is not covered" 1 fail '["M2"]'
mc "$FX/plan-lower-m.md" "$FX/audit-2majors.md"
expect "MC6 [m1] (MINOR) does not cover [M1]" 1 fail '["M1"]'
mc "$FX/plan-m10.md" "$FX/audit-2majors.md"
expect "MC7 [M10] does not cover [M1]" 1 fail '["M1"]'
mc "$FX/plan-m2-prefix.md" "$FX/audit-2majors.md"
expect "MC7b [M20] does not cover [M2]" 1 fail '["M2"]'
mc "$FX/plan-m2-suffix.md" "$FX/audit-2majors.md"
expect "MC7c [M2a] does not cover [M2] (closing bracket is part of the token)" 1 fail '["M2"]'

echo "== audit section rules"
mc "$FX/plan-ok.md" "$FX/audit-prior-findings.md"
expect "MC8 ### Prior findings [M3] is ignored (majors: 2, M1+M2 covered)" 0 pass '[]'
[ "$(field majors)" = '["M1","M2"]' ] && pass_case "MC8b majors excludes the prior id" || fail_case "MC8b majors=$(field majors)"
mc "$FX/plan-ok.md" "$FX/audit-pass.md"
expect "MC9 verdict PASS is not applicable" 0 not_applicable
# negative control: the same plan WITHOUT coverage under PASS-WITH-MAJORS fails, so MC9 is not green by construction
mc "$FX/plan-missing-m2.md" "$FX/audit-2majors.md"
[ "$RC" = "1" ] && pass_case "MC9b negative control: PASS-WITH-MAJORS on the same plan exits 1" || fail_case "MC9b exit $RC"
mc "$FX/plan-missing-m2.md" "$FX/audit-pass.md"
expect "MC9c verdict PASS never inspects the plan (uncovered plan still exits 0)" 0 not_applicable

echo "== fail closed (exit 2)"
mc "$FX/plan-ok.md" "$FX/audit-count-mismatch.md"
expect "MC10 majors: 2 but one id parsed" 2 error
mc "$FX/plan-ok.md" "$FX/audit-m1-only.md"
expect "MC10b control: majors: 1 with one id and covered plan passes" 0 pass '[]'
mc "$FX/plan-ok.md" "$FX/audit-legacy.md"
expect "MC11 legacy **M-1** shape is not parsed: count mismatch" 2 error
mc "$FX/plan-ok.md" "$FX/audit-zero.md"
expect "MC12 PASS-WITH-MAJORS with zero ids and majors: 0" 2 error
mc "$FX/plan-ok.md" "$FX/audit-zero-m1.md"
expect "MC12b PASS-WITH-MAJORS with zero ids and majors: 1" 2 error
mc "$FX/plan-ok.md" "$FX/audit-dup.md"
expect "MC13 duplicate id" 2 error
mc "$CWD/does-not-exist.md" "$FX/audit-2majors.md"
expect "MC14 missing PLAN file" 2 error
mc "$FX/plan-ok.md" "$CWD/does-not-exist.md"
expect "MC14b missing AUDIT file" 2 error
printf 'no frontmatter here\n' > "$CWD/audit-nofm.md"
mc "$FX/plan-ok.md" "$CWD/audit-nofm.md"
expect "MC15 AUDIT.md without verdict: frontmatter" 2 error
OUT="$(cd "$CWD" && node "$CLI" plan major-coverage --plan "$FX/plan-ok.md" 2>/dev/null)"; RC=$?
[ "$RC" = "2" ] && pass_case "MC16 missing --audit is a usage error" || fail_case "MC16 exit $RC"
OUT="$(cd "$CWD" && node "$CLI" plan major-coverage --plan "$FX/../fixtures/../fixtures/plan-ok.md" --audit "$FX/../fixtures/../audit.md" 2>/dev/null)"; RC=$?
[ "$RC" = "2" ] && pass_case "MC16b a .. segment in a path is refused" || fail_case "MC16b exit $RC"

echo "== review round 1 (PR #178): verdict, cross-reference, non-content text, linear heading parse"
# Derived from the real-shaped fixtures above with sed; expected results are literals.
sed 's/^verdict: PASS-WITH-MAJORS$/verdict: PASS-WITH-MAJOR/' "$FX/audit-2majors.md" > "$CWD/audit-typo.md"
mc "$FX/plan-missing-m2.md" "$CWD/audit-typo.md"
expect "MC18 misspelled verdict PASS-WITH-MAJOR on an uncovered plan is exit 2, not not_applicable" 2 error
sed 's/^verdict: PASS-WITH-MAJORS$/verdict: pass-with-majors/' "$FX/audit-2majors.md" > "$CWD/audit-lower.md"
mc "$FX/plan-missing-m2.md" "$CWD/audit-lower.md"
expect "MC18b lower-case verdict is exit 2" 2 error
sed 's/^verdict: PASS-WITH-MAJORS$/verdict: FAIL/' "$FX/audit-2majors.md" > "$CWD/audit-fail.md"
mc "$FX/plan-missing-m2.md" "$CWD/audit-fail.md"
expect "MC18c verdict FAIL stays not_applicable" 0 not_applicable
sed 's/^mode: full$/verdict: PASS/' "$FX/audit-2majors.md" > "$CWD/audit-dupverdict.md"
mc "$FX/plan-missing-m2.md" "$CWD/audit-dupverdict.md"
expect "MC19 a second verdict: key (last would win) is exit 2" 2 error
sed 's/^  > Fix: record it as a Known Issue\.$/  > Fix: same root as [M1]; record it as a Known Issue./' "$FX/audit-2majors.md" > "$CWD/audit-xref.md"
grep -q 'same root as \[M1\]' "$CWD/audit-xref.md" || fail_case "MC20 setup: cross-reference line not written"
mc "$FX/plan-ok.md" "$CWD/audit-xref.md"
expect "MC20 a cross-reference [M1] inside the M2 finding is not a second id" 0 pass '[]'
sed 's/^1\. Add the build script\.$/1. Add the build script. <!-- TODO [M2] not done -->/' "$FX/plan-missing-m2.md" > "$CWD/plan-comment.md"
grep -q 'TODO \[M2\]' "$CWD/plan-comment.md" || fail_case "MC21 setup: comment line not written"
mc "$CWD/plan-comment.md" "$FX/audit-2majors.md"
expect "MC21 [M2] only inside an HTML comment is not covered" 1 fail '["M2"]'
awk '{print} /^1\. Add the build script\.$/{print "   Example:"; print "    ```"; print "    [M2] example only"; print "    ```"}' "$FX/plan-missing-m2.md" > "$CWD/plan-listfence.md"
grep -q '^    \[M2\] example only' "$CWD/plan-listfence.md" || fail_case "MC22 setup: list fence not written"
mc "$CWD/plan-listfence.md" "$FX/audit-2majors.md"
expect "MC22 [M2] only inside a list-indented fence is not covered" 1 fail '["M2"]'
printf '\n### Revision Notes\n- [M2] was discussed, not planned.\n' | cat "$FX/plan-missing-m2.md" - > "$CWD/plan-known-sub.md"
mc "$CWD/plan-known-sub.md" "$FX/audit-2majors.md"
expect "MC23 [M2] under a ### sub-heading of ## Known Issues is not covered" 1 fail '["M2"]'
node -e 'const fs=require("fs");const s=fs.readFileSync(process.argv[1],"utf8");fs.writeFileSync(process.argv[2],s.replace("## Goal\n","# x"+" ".repeat(200000)+"y\n## Goal\n"))' "$FX/plan-ok.md" "$CWD/plan-longhead.md"
T0=$(date +%s%N); mc "$CWD/plan-longhead.md" "$FX/audit-2majors.md"; MS=$(( ($(date +%s%N) - T0) / 1000000 ))
if [ "$RC" = "0" ] && [ "$MS" -lt 3000 ]; then pass_case "MC24 a heading with 200k spaces parses in linear time (${MS} ms)"; else fail_case "MC24 exit $RC in ${MS} ms"; fi

echo "== review round 2 (PR #178): headings inside comments, linear duplicate check"
awk '{print} /^## Revision Notes$/{print "<!--"; print "## Known Issues"; print "-->"; print "- [M2] noted here only."}' "$FX/plan-missing-m2.md" > "$CWD/plan-comment-known.md"
grep -q '^- \[M2\] noted here only' "$CWD/plan-comment-known.md" || fail_case "MC21b setup: line not written"
mc "$CWD/plan-comment-known.md" "$FX/audit-2majors.md"
expect "MC21b a '## Known Issues' heading inside a multi-line comment opens no coverage" 1 fail '["M2"]'
awk '{print} /^## Revision Notes$/{print "<!--"; print "## Wave 9"; print "### Task 9.1"; print "-->"; print "- [M2] noted here only."}' "$FX/plan-missing-m2.md" > "$CWD/plan-comment-task.md"
mc "$CWD/plan-comment-task.md" "$FX/audit-2majors.md"
expect "MC21c a commented-out Wave/Task heading opens no coverage" 1 fail '["M2"]'
node -e 'const fs=require("fs");const s=fs.readFileSync(process.argv[1],"utf8");const many=Array.from({length:100000},(_,i)=>"- **[M"+(i+3)+"]** x").join("\n");fs.writeFileSync(process.argv[2],s.replace("- **[M2]**",many+"\n- **[M2]**"))' "$FX/audit-2majors.md" "$CWD/audit-many.md"
T0=$(date +%s%N); mc "$FX/plan-ok.md" "$CWD/audit-many.md"; MS=$(( ($(date +%s%N) - T0) / 1000000 ))
if [ "$RC" = "2" ] && [ "$MS" -lt 2000 ]; then pass_case "MC25 100k distinct ids (count mismatch) end in exit 2 in linear time (${MS} ms)"; else fail_case "MC25 exit $RC in ${MS} ms"; fi

echo "== line endings and BOM"
node -e '
const fs=require("fs");const [fx,out]=process.argv.slice(1);
for (const n of ["plan-ok.md","audit-2majors.md"]) {
  const t=fs.readFileSync(fx+"/"+n,"utf8").replace(/\n/g,"\r\n");
  fs.writeFileSync(out+"/crlf-"+n, "\ufeff"+t);
}' "$FX" "$CWD"
mc "$CWD/crlf-plan-ok.md" "$CWD/crlf-audit-2majors.md"
expect "MC17 CRLF + BOM copy of the green case parses the same" 0 pass '[]'

echo "== gate log (--phase)"
mk_workdir REPO repo
git -C "$REPO" init -q -b main 2>/dev/null || git -C "$REPO" init -q
git -C "$REPO" -c user.name=fx -c user.email=fx@example.invalid -c commit.gpgsign=false -c core.hooksPath=/dev/null commit -q --allow-empty -m base
( cd "$REPO" && node "$CLI" plan major-coverage --plan "$FX/plan-missing-m2.md" --audit "$FX/audit-2majors.md" --phase p1 >/dev/null 2>&1 ); RC=$?
LOG="$REPO/.a1/phases/p1/gate-log.jsonl"
if [ "$RC" = "1" ] && [ -f "$LOG" ] && [ "$(wc -l < "$LOG" | tr -d ' ')" = "1" ] \
  && node -e 'const l=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8").trim());process.exit(l.gate==="plan-major-coverage"&&l.verdict==="fail"&&l.exit===1&&l.scope==="p1"?0:1)' "$LOG"; then
  pass_case "MC18 --phase appends one gate-log line: gate plan-major-coverage, verdict fail, exit 1"
else
  fail_case "MC18 exit $RC, log: $(cat "$LOG" 2>/dev/null)"
fi

echo "== wiring"
W="$ROOT/skills/a1-plan/workflows/04-audit.md"
[ "$(grep -c "check that every id of AUDIT.md appears in PLAN.md" "$W")" = "0" ] && pass_case "MW1 the prose-only check is gone from 04-audit.md" || fail_case "MW1 prose check still present"
[ "$(grep -c "plan major-coverage" "$W")" -ge 1 ] && pass_case "MW2 04-audit.md runs plan major-coverage" || fail_case "MW2 command missing"
grep -q "plan-major-coverage" "$ROOT/_shared/gates-registry.md" && pass_case "MW3 gates registry has the row" || fail_case "MW3 registry row missing"
grep -q "'plan major-coverage'" "$ROOT/_shared/lib/intent-sandbox.cjs" && pass_case "MW4 intent allowlist carries plan major-coverage" || fail_case "MW4 allowlist entry missing"
grep -q '^### Prior findings' "$ROOT/agents/a1-adam-auditor.md" && pass_case "MW5 Adam's template has ### Prior findings" || fail_case "MW5 template heading missing"

echo "plan-major-coverage: $pass passed, $fail failed"
[[ $fail -eq 0 ]]
