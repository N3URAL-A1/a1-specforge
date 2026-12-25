# Sourced by run-tests.sh (bug huelle-reboot-oomguard-rot, step 1: a red command keeps the end of its output). Not named run*.sh on purpose.
#
# RED-proof (scratch copy): verify-run.cjs runCommand(): drop `...redOutput(...)` -> RO1, RO2, RO3 red; verify-red-output.cjs: drop the `red` test -> RO4; skip filterOutput -> RO5; drop envSecrets -> RO6; cut before mask -> RO7; verify-cli.cjs writeOut: keep output_tail -> RO9.
# verify-base.cjs settle(): drop first_run_output_tail -> RO15, RO17, RO18; add the key on every record -> RO16; verify-cli.cjs writeOut: keep first_run_output_tail -> RO18.
# settle(): drop the `retried` condition -> RO19. verify-red-output.cjs: spellings() without the LF form -> RO20; no second redact() of the joined fail lines -> RO24;
# escape sequences removed from the text before masking (in redTail() and failLines()) -> RO22, RO25.

# RO1: a red command (exit 1) keeps the end of stdout and stderr, bounded to 60 lines
newproj ro1; stub bad 'i=0; while [ $i -lt 200 ]; do echo "out-line-$i"; i=$((i+1)); done; echo "boom on stderr" >&2; exit 1'
cfg '{"commands":[{"id":"bad","argv":["./bin/bad"]}]}'; seal
vrun "$P" --no-cache
check "RO1 red command: output_tail has the last stdout line, the stderr line, at most 60 stdout lines" 1 \
  'const t=j.commands[0].output_tail; t.stdout.endsWith("out-line-199")+"/"+t.stderr.includes("boom on stderr")+"/"+(t.stdout.split("\n").length<=60)' "true/true/true"

# RO2: a timeout keeps the output written so far
newproj ro2; stub hang 'echo "before-hang"; sleep 30'
cfg '{"commands":[{"id":"hang","argv":["./bin/hang"],"timeout_ms":1000}]}'; seal
vrun "$P" --no-cache
check "RO2 timed-out command: timed_out and output_tail.stdout names before-hang" 1 \
  'const c=j.commands[0]; c.timed_out+"/"+(c.output_tail&&c.output_tail.stdout.includes("before-hang"))' "true/true"

# RO3: a signal exit keeps the output as well
newproj ro3; stub sig 'echo "about-to-die"; kill -KILL $$'
cfg '{"commands":[{"id":"sig","argv":["./bin/sig"]}]}'; seal
vrun "$P" --no-cache
check "RO3 killed command: signal set and output_tail.stdout names about-to-die" 1 \
  'const c=j.commands[0]; (c.signal!==null)+"/"+(c.output_tail&&c.output_tail.stdout.includes("about-to-die"))' "true/true"

# RO4: a green command carries no output_tail (the record stays small)
newproj ro4; stub ok 'echo "all fine"; echo "warn" >&2; exit 0'
cfg '{"commands":[{"id":"ok","argv":["./bin/ok"]}]}'; seal
vrun "$P" --no-cache
check "RO4 green command: no output_tail key" 0 'Object.prototype.hasOwnProperty.call(j.commands[0],"output_tail")' "false"

# RO5: a secret-shaped value in the output is masked
newproj ro5; stub leak 'echo "token=ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD"; exit 1'
cfg '{"commands":[{"id":"leak","argv":["./bin/leak"]}]}'; seal
vrun "$P" --no-cache
check "RO5 secret in the output: masked in output_tail" 1 \
  'const s=j.commands[0].output_tail.stdout; s.includes("ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD")+"/"+s.includes("[REDACTED")' "false/true"

# RO6: the exact value of a secret-named env variable is masked even when no pattern matches it
newproj ro6; stub envleak 'echo "auth failed with key $MY_API_KEY"; exit 1'
cfg '{"commands":[{"id":"envleak","argv":["./bin/envleak"]}]}'; seal
MY_API_KEY=plainvalue0123456789 vrun "$P" --no-cache
check "RO6 env secret value: masked in output_tail" 1 \
  'const s=j.commands[0].output_tail.stdout; s.includes("plainvalue0123456789")+"/"+s.includes("[REDACTED")' "false/true"

# RO7: masking happens before the 6 KiB cut (a token that starts before the cut is not left half visible), and cut is reported
newproj ro7; stub longline 'head -c 7000 /dev/zero | tr "\0" "a"; echo " ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD"; exit 1'
cfg '{"commands":[{"id":"longline","argv":["./bin/longline"]}]}'; seal
vrun "$P" --no-cache
check "RO7 token after a 7000-byte line: masked, at most 6144 bytes, cut true" 1 \
  'const t=j.commands[0].output_tail; (t.stdout.includes("ghp_")||t.stdout.includes("abcdefghijklmnop"))+"/"+(Buffer.byteLength(t.stdout)<=6144)+"/"+t.cut' "false/true/true"

# RO8: a red command with no output carries no output_tail; --out evidence never carries output_tail
newproj ro8; stub quiet 'exit 1'
cfg '{"commands":[{"id":"quiet","argv":["./bin/quiet"]}]}'; seal
vrun "$P" --no-cache
check "RO8 red without output: no output_tail key" 1 'Object.prototype.hasOwnProperty.call(j.commands[0],"output_tail")' "false"

# RO9: the evidence file written with --out never carries output_tail, the stdout JSON still does
newproj ro9; stub bad9 'echo "visible-in-json"; exit 1'
cfg '{"commands":[{"id":"bad9","argv":["./bin/bad9"]}]}'; seal
vrun "$P" --no-cache --out "$P/.a1/phases/ro9/VERIFICATION.md"
check "RO9 --out file has no output_tail, stdout JSON has" 1 \
  'const f=require("fs").readFileSync(j.out,"utf8"); f.includes("output_tail")+"/"+j.commands[0].output_tail.stdout.includes("visible-in-json")' "false/true"

# RO10: a short output is not cut; a path variable such as PWD is not masked
newproj ro10; stub shortpath 'echo "Error at $PWD/src/a.js:3"; exit 1'
cfg '{"commands":[{"id":"shortpath","argv":["./bin/shortpath"]}]}'; seal
vrun "$P" --no-cache
check "RO10 short output: cut false, PWD path not masked" 1 \
  'const t=j.commands[0].output_tail; t.cut+"/"+t.stdout.includes("/src/a.js:3")+"/"+t.stdout.includes("[REDACTED")' "false/true/false"

# RO11: a failure line far before the tail is kept in fail_lines (tail alone shows only the last 60 lines), masked, bounded to 40 lines
newproj ro11; stub manyfail 'i=0; while [ $i -lt 300 ]; do echo "  ok check-$i"; i=$((i+1)); done; echo "  FAIL the-bad-check token=ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD"; i=0; while [ $i -lt 300 ]; do echo "  ok later-$i"; i=$((i+1)); done; i=0; while [ $i -lt 60 ]; do echo "  FAIL extra-$i"; i=$((i+1)); done; exit 1'
cfg '{"commands":[{"id":"manyfail","argv":["./bin/manyfail"]}]}'; seal
vrun "$P" --no-cache
check "RO11 fail_lines: early FAIL kept and masked, at most 40 lines, absent from the 60-line tail" 1 \
  'const t=j.commands[0].output_tail; const f=t.fail_lines; f.includes("the-bad-check")+"/"+f.includes("ghp_abcdef")+"/"+(f.split("\n").length<=40)+"/"+t.stdout.includes("the-bad-check")' "true/false/true/false"

# RO12: a red command without any failure line has no fail_lines key
newproj ro12; stub nofail 'echo "something odd"; exit 1'
cfg '{"commands":[{"id":"nofail","argv":["./bin/nofail"]}]}'; seal
vrun "$P" --no-cache
check "RO12 no failure line: no fail_lines key" 1 'Object.prototype.hasOwnProperty.call(j.commands[0].output_tail,"fail_lines")' "false"

# RO13: a secret that starts before the 300-character line cut is masked (RED-proof: old code showed "x gh"/"x pl") in fail_lines (mask before cut), env value included, 4 KiB byte bound
newproj ro13; stub longfail 'pad=$(head -c 290 /dev/zero | tr "\0" "x"); echo "  FAIL $pad ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD"; echo "  FAIL $pad $MY_API_KEY"; i=0; while [ $i -lt 40 ]; do echo "  FAIL $pad-$i"; i=$((i+1)); done; exit 1'
cfg '{"commands":[{"id":"longfail","argv":["./bin/longfail"]}]}'; seal
MY_API_KEY=plainvalue0123456789 vrun "$P" --no-cache
check "RO13 fail_lines: no secret prefix after the 300-char cut, at most 4096 bytes" 1 \
  'const f=j.commands[0].output_tail.fail_lines; f.split("\n").slice(0,2).map((l)=>l.slice(-4)).join("|")+"/"+(Buffer.byteLength(f)<=4096)' "x [R|x [R/true"

# RO14: the partial last line at the 4 MiB scan bound is dropped (its first characters would show a secret that the bound cut)
newproj ro14; stub bigfail 'echo "  FAIL first"; head -c 4194276 /dev/zero | tr "\0" "y"; echo; echo "  FAIL $MY_API_KEY"; exit 1'
cfg '{"commands":[{"id":"bigfail","argv":["./bin/bigfail"]}]}'; seal
MY_API_KEY=plainvalue0123456789 vrun "$P" --no-cache
check "RO14 4 MiB bound: first FAIL kept, no prefix of the cut secret" 1 \
  'const f=j.commands[0].output_tail.fail_lines; f.includes("first")+"/"+f.includes("plain")' "true/false"

# RO15: red first run, green retry (new_flaky): the name of the first run stays, masked; the green retry adds no output_tail; flaky entries keep their shape
newproj ro15; stub flips "if [ -e '$WORK/ro15.mark' ]; then echo fine; exit 0; fi; : > '$WORK/ro15.mark'; echo 'FAIL fake flaky check name token=ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD'; exit 1"
cfg '{"commands":[{"id":"flips","argv":["./bin/flips"]}]}'; seal
vrun "$P" --no-cache
check "RO15 flaky command: first_run_output_tail names the check, masked, no output_tail" 1 \
  'const c=j.commands[0]; const f=c.first_run_output_tail.fail_lines; [c.reason,f.includes("FAIL fake flaky check name"),f.includes("ghp_"),"output_tail" in c,Object.keys(j.flaky[0]).join()].join("/")' "new_flaky/true/false/false/command,id"

# RO16: a green command run once has no new key
newproj ro16; stub ok16 'echo "FAIL is only a word here"; exit 0'
cfg '{"commands":[{"id":"ok16","argv":["./bin/ok16"]}]}'; seal
vrun "$P" --no-cache
check "RO16 green command: neither output_tail nor first_run_output_tail" 0 \
  'const c=j.commands[0]; c.retried+"/"+("output_tail" in c)+"/"+("first_run_output_tail" in c)' "false/false/false"

# RO17: red twice keeps both runs
newproj ro17; stub twice "if [ -e '$WORK/ro17.mark' ]; then echo 'FAIL second run'; exit 1; fi; : > '$WORK/ro17.mark'; echo 'FAIL first run'; exit 1"
cfg '{"commands":[{"id":"twice","argv":["./bin/twice"]}]}'; seal
vrun "$P" --no-cache
check "RO17 red twice: output_tail is the second run, first_run_output_tail the first" 1 \
  'const c=j.commands[0]; c.output_tail.fail_lines+"|"+c.first_run_output_tail.fail_lines' "FAIL second run|FAIL first run"

# RO18: the --out evidence file holds neither key, the stdout JSON holds the first run
newproj ro18; stub flips18 "if [ -e '$WORK/ro18.mark' ]; then exit 0; fi; : > '$WORK/ro18.mark'; echo 'FAIL only-on-the-first-run'; exit 1"
cfg '{"commands":[{"id":"flips18","argv":["./bin/flips18"]}]}'; seal
vrun "$P" --no-cache --out "$P/.a1/phases/ro18/VERIFICATION.md"
check "RO18 --out file has no first_run_output_tail and no first-run text, stdout JSON has" 1 \
  'const f=require("fs").readFileSync(j.out,"utf8"); [f.includes("output_tail"),f.includes("only-on-the-first-run"),j.commands[0].first_run_output_tail.fail_lines].join("/")' "false/false/FAIL only-on-the-first-run"

# RO19: red on base and head is not retried: no first-run key
newproj ro19; stub always 'echo "FAIL always"; exit 1'
cfg '{"commands":[{"id":"always","argv":["./bin/always"]}]}'; seal
vrun "$P" --no-cache --base main
check "RO19 red on base and head: not retried, no first_run_output_tail" 0 \
  'const c=j.commands[0]; [c.retried,"first_run_output_tail" in c,"output_tail" in c].join("/")' "false/false/true"

# RO20: an env secret with CRLF line ends is masked in the LF text
newproj ro20; stub crlf 'printf "%s\n" "$MY_API_KEY"; exit 1'
cfg '{"commands":[{"id":"crlf","argv":["./bin/crlf"]}]}'; seal
MY_API_KEY=$'first-half-0123\r\nsecond-half-4567' vrun "$P" --no-cache
check "RO20 CRLF env secret: masked" 1 'const s=j.commands[0].output_tail.stdout; /first-half|second-half/.test(s)+"/"+s.includes("[REDACTED")' "false/true"

# RO21: an env secret that itself holds ANSI sequences is masked as printed
newproj ro21; stub ansienv 'printf "%s\n" "$MY_API_KEY"; exit 1'
cfg '{"commands":[{"id":"ansienv","argv":["./bin/ansienv"]}]}'; seal
MY_API_KEY=$'colored\x1b[31msecret0123' vrun "$P" --no-cache
check "RO21 env secret with ANSI: masked" 1 'const s=j.commands[0].output_tail.stdout; s.includes("secret0123")+"/"+s.includes("[REDACTED")' "false/true"

# RO22: coloured output is masked as before: an env value inside colour codes is masked, a token glued to a code is not matched (named limit)
RO_NPM=npm_abcdefghijklmnopqrstuvwxyz0123456789
newproj ro22; stub ansi "printf 'FAIL \\033[32m$RO_NPM\\033[0m \\033[1m%s\\033[0m\\n' \"\$MY_API_KEY\"; exit 1"
cfg '{"commands":[{"id":"ansi","argv":["./bin/ansi"]}]}'; seal
MY_API_KEY=plainvalue0123456789 vrun "$P" --no-cache
check "RO22 coloured output: env value masked, glued token as printed, in stdout tail and fail_lines" 1 \
  'const t=j.commands[0].output_tail; [t.stdout,t.fail_lines].map((s)=>s.includes("plainvalue0123456789")+","+s.includes("npm_abc")).join("/")' "false,true/false,true"

# RO23: a token behind an OSC sequence is masked
newproj ro23; stub osc "printf 'abc\\033]0;title\\007$RO_NPM\\n'; exit 1"
cfg '{"commands":[{"id":"osc","argv":["./bin/osc"]}]}'; seal
vrun "$P" --no-cache
check "RO23 token behind an OSC sequence after a word: masked" 1 'j.commands[0].output_tail.stdout.includes("npm_abc")' "false"

# RO25: an incomplete escape sequence before a secret does not uncover it (token pattern and env value, stdout tail and fail_lines)
newproj ro25; stub incomplete "printf 'FAIL \\033[%s \\033[%s\\n' '$RO_NPM' \"\$MY_API_KEY\"; exit 1"
cfg '{"commands":[{"id":"incomplete","argv":["./bin/incomplete"]}]}'; seal
MY_API_KEY=plainvalue0123456789 vrun "$P" --no-cache
check "RO25 incomplete escape before a secret: masked" 1 \
  'const t=j.commands[0].output_tail; [t.stdout,t.fail_lines].map((s)=>/pm_abc|lainvalue0123/.test(s)+","+s.includes("[REDACTED")).join("/")' "false,true/false,true"

# RO24: a key on stdout and its value on stderr are masked in the joined fail_lines
newproj ro24; stub split 'echo "FAIL api_key ="; echo "hunter2hunter2 ERROR" >&2; exit 1'
cfg '{"commands":[{"id":"split","argv":["./bin/split"]}]}'; seal
vrun "$P" --no-cache
check "RO24 joined fail_lines masked" 1 'const f=j.commands[0].output_tail.fail_lines; f.includes("hunter2")+"/"+f.includes("[REDACTED")' "false/true"
