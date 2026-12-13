# Sourced by run-tests.sh (bug huelle-reboot-oomguard-rot, step 1: a red command keeps the end of its output). Not named run*.sh on purpose.
#
# RED-proof (applied once on a scratch copy): verify-run.cjs runCommand(): drop `...redOutput(...)` -> RO1, RO2, RO3 red;
#   redOutput(): drop the `red` test (always attach) -> RO4 red; redTail(): skip filterOutput -> RO5 red.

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
