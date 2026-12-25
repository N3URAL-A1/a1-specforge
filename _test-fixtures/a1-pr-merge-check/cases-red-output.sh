# Sourced by run-tests.sh (backlog "merge-check loses the red output of a flaky suite"). Uses the suite helpers: new_pr, mc, js, expect, g, WORK.
# Not named run*.sh on purpose. The report of merge-check names the failing check: reasons[].failed[] and suites.flaky[] carry fail_lines.
#
# RED-proof (scratch copy): pr-merge-check.cjs: drop redNames(c.output_tail) from failed[] -> RN1, RN3, RN4; report `flaky: record.flaky` -> RN2, RN5;
# failed[] falls back to first_run_output_tail -> RN2c; namedFlaky() names every entry -> RN7; namedFlaky() takes record.commands[0] -> RN8;
# verify-base.cjs settle(): drop first_run_output_tail -> RN2, RN5; verify-red-output.cjs redNames(): no tail fallback -> RN3, RN4, RN5;
# no line bound -> RN3; no byte bound -> RN4; no source mark -> RN1c, RN3b; no printable() -> RN6 (named), RN6b (tail); no redact() of the joined tail -> RN9;
# verify-red-output.cjs: no filterOutput in redTail()/failLines() AND no redact() of the joined fail lines -> RN1b, RN2b (either layer alone keeps them green).

RN_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD
# rn_pr <label> <suite body>: a green base, a head whose suite is <body> ($RN_MARK: a fresh path for a body that is red only once).
rn_pr() {
  new_pr "$1" 0 0
  { printf '#!/usr/bin/env bash\nRN_MARK=%q\n' "$WORK/$1.mark"; printf '%s\n' "$2"; } > "$P/suite.sh"
  g "$P" add -A; g "$P" commit -q -m suite
  mc
}
rn_once='if [ -e "$RN_MARK" ]; then exit 0; fi; : > "$RN_MARK"'

rn_pr rn1 "echo 'FAIL fake always-red check token=$RN_TOKEN'; exit 1"
expect "RN1 always red: failed[] names the check" "1|true" "$RC|$(js 'j.reasons[0].failed[0].fail_lines.includes("FAIL fake always-red check")')"
expect "RN1b the secret is masked in the whole report" "false|true" "$(js 'JSON.stringify(j).includes("ghp_")+"|"+j.reasons[0].failed[0].fail_lines.includes("[REDACTED")')"

expect "RN1c the lines are marked as named" "named" "$(js 'j.reasons[0].failed[0].fail_lines_source')"

rn_pr rn2 "$rn_once; echo 'FAIL fake flaky check name token=$RN_TOKEN'; exit 1"
expect "RN2 flaky: suites.flaky[] names the check of the first run" "1|unit|true" "$RC|$(js 'j.suites.flaky[0].command+"|"+j.suites.flaky[0].fail_lines.includes("FAIL fake flaky check name")')"
expect "RN2b the secret of the first run is masked in the whole report" "false|true" "$(js 'JSON.stringify(j).includes("ghp_")+"|"+j.suites.flaky[0].fail_lines.includes("[REDACTED")')"

expect "RN2c after a green retry failed[] repeats no names" "new_flaky|false" "$(js 'const f=j.reasons[0].failed[0]; f.cause+"|"+("fail_lines" in f)')"

rn_pr rn3 'i=1; while [ $i -le 30 ]; do echo "line-$i"; i=$((i+1)); done; echo "on stderr" >&2; exit 1'
expect "RN3 no failure line: the last 10 lines of each stream" "line-21|line-30|on stderr|11" "$(js 'const l=j.reasons[0].failed[0].fail_lines.split("\n"); [l[0],l[9],l[10],l.length].join("|")')"

expect "RN3b plain output is marked as tail" "tail" "$(js 'j.reasons[0].failed[0].fail_lines_source')"

rn_pr rn4 'head -c 5000 /dev/zero | tr "\0" "a"; echo " last-words"; exit 1'
expect "RN4 no failure line, one long line: at most 2048 bytes, the end kept" "2048|true" "$(js 'const f=j.reasons[0].failed[0].fail_lines; Buffer.byteLength(f)+"|"+f.endsWith("last-words")')"

rn_pr rn5 "$rn_once; echo 'something odd'; exit 1"
expect "RN5 flaky without a failure line: the tail of the first run" "something odd" "$(js 'j.suites.flaky[0].fail_lines')"

# Control, DEL, C1, bidi and line-separator characters, each between two dots; tab stays.
rn_bad='\000.\007.\013.\014.\015.\037.\177.\302\200.\302\205.\302\237.\342\200\252.\342\200\253.\342\200\254.\342\200\255.\342\200\256.\342\201\246.\342\201\247.\342\201\250.\342\201\251.\342\200\216.\342\200\217.\330\234.\342\200\250.\342\200\251'
rn_want="$(printf '?.%.0s' 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23)?"
rn_pr rn6 "printf 'FAIL\t$rn_bad\n'; exit 1"
expect "RN6 named lines: unprintable characters become ?, tab stays" "true" "$(RN_W="$rn_want" js 'j.reasons[0].failed[0].fail_lines===("FAIL"+String.fromCharCode(9)+process.env.RN_W)')"
rn_pr rn6b "printf 'odd\t$rn_bad\n'; exit 1"
expect "RN6b tail lines: the same" "true" "$(RN_W="$rn_want" js 'j.reasons[0].failed[0].fail_lines===("odd"+String.fromCharCode(9)+process.env.RN_W)')"

# RN7: one command with 30 flaky test ids (node-test reporter): the text appears once
rn_nt() { printf 'require("node:test");\n' > "$1/mt.test.js"; printf '{"commands":[{"id":"unit","reporter":"node-test","argv":["node","--test","mt.test.js"]}]}\n' > "$1/.a1/verify.json"; }
BASE_HOOK=rn_nt; new_pr rn7 0 0; BASE_HOOK=
printf 'const fs=require("fs"),test=require("node:test");const m=%s;const first=!fs.existsSync(m);fs.writeFileSync(m,"x");\nfor(let i=0;i<30;i++)test("case-"+i+"-end",()=>{if(first)throw new Error("boom")});\n' "\"$WORK/rn7.mark\"" > "$P/mt.test.js"
g "$P" add -A; g "$P" commit -q -m suite; mc
expect "RN7 30 flaky ids: one entry carries the lines, the text appears once, suites.flaky stays below 8000 bytes" "true|1|1|true" \
  "$(js 'const f=j.suites.flaky; const s=JSON.stringify(f); [f.length>=30, f.filter((x)=>"fail_lines" in x).length, s.split("not ok 1 - case-0-end").length-1, s.length<8000].join("|")')"

# RN8: two flaky commands: each entry carries its own line
rn_two() { printf 'exit 0\n' > "$1/s1.sh"; printf 'exit 0\n' > "$1/s2.sh"; printf '{"commands":[{"id":"one","argv":["bash","s1.sh"]},{"id":"two","argv":["bash","s2.sh"]}]}\n' > "$1/.a1/verify.json"; }
BASE_HOOK=rn_two; new_pr rn8 0 0; BASE_HOOK=
for n in 1 2; do printf 'if [ -e %q ]; then exit 0; fi; : > %q; echo "FAIL only-in-%s"; exit 1\n' "$WORK/rn8-$n.mark" "$WORK/rn8-$n.mark" "s$n" > "$P/s$n.sh"; done
g "$P" add -A; g "$P" commit -q -m suite; mc
expect "RN8 two flaky commands: each its own line" "one=FAIL only-in-s1|two=FAIL only-in-s2" "$(js 'j.suites.flaky.map((f)=>f.command+"="+f.fail_lines).join("|")')"

rn_pr rn9 'echo "api_key ="; echo "hunter2hunter2" >&2; exit 1'
expect "RN9 a key on stdout and its value on stderr: masked in the joined tail" "false|true" "$(js 'const f=j.reasons[0].failed[0].fail_lines; f.includes("hunter2")+"|"+f.includes("[REDACTED")')"
