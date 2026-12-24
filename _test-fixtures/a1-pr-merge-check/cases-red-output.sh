# Sourced by run-tests.sh (backlog "merge-check loses the red output of a flaky suite"). Uses the suite helpers: new_pr, mc, js, expect, g, WORK.
# Not named run*.sh on purpose. The report of merge-check names the failing check: reasons[].failed[] and suites.flaky[] carry fail_lines.
#
# RED-proof (scratch copy): pr-merge-check.cjs: drop redNames(c.output_tail) from failed[] -> RN1, RN3, RN4; report `flaky: record.flaky` -> RN2, RN5;
# verify-base.cjs settle(): drop first_run_output_tail -> RN2, RN5; verify-red-output.cjs redNames(): no tail fallback -> RN3, RN4, RN5;
# no line bound -> RN3; no byte bound -> RN4; verify-red-output.cjs redTail()/failLines(): no filterOutput -> RN1b, RN2b.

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

rn_pr rn2 "$rn_once; echo 'FAIL fake flaky check name token=$RN_TOKEN'; exit 1"
expect "RN2 flaky: suites.flaky[] names the check of the first run" "1|unit|true" "$RC|$(js 'j.suites.flaky[0].command+"|"+j.suites.flaky[0].fail_lines.includes("FAIL fake flaky check name")')"
expect "RN2b the secret of the first run is masked in the whole report" "false|true" "$(js 'JSON.stringify(j).includes("ghp_")+"|"+j.suites.flaky[0].fail_lines.includes("[REDACTED")')"

rn_pr rn3 'i=1; while [ $i -le 30 ]; do echo "line-$i"; i=$((i+1)); done; echo "on stderr" >&2; exit 1'
expect "RN3 no failure line: the last 10 lines of each stream" "line-21|line-30|on stderr|11" "$(js 'const l=j.reasons[0].failed[0].fail_lines.split("\n"); [l[0],l[9],l[10],l.length].join("|")')"

rn_pr rn4 'head -c 5000 /dev/zero | tr "\0" "a"; echo " last-words"; exit 1'
expect "RN4 no failure line, one long line: at most 2048 bytes, the end kept" "2048|true" "$(js 'const f=j.reasons[0].failed[0].fail_lines; Buffer.byteLength(f)+"|"+f.endsWith("last-words")')"

rn_pr rn5 "$rn_once; echo 'something odd'; exit 1"
expect "RN5 flaky without a failure line: the tail of the first run" "something odd" "$(js 'j.suites.flaky[0].fail_lines')"
