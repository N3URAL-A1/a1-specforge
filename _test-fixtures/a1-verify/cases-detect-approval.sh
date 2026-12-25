# Sourced by run-tests.sh: a changed .a1/verify.json and the autodetected commands (verify-detect-binding.cjs). One block per branch of
# selectBasePlan: every approval below covers verify.json AND the detected commands, so a later swap of scripts.test needs a new one.
# Uses newproj, seal, cfg, vrun, check, g, ok, bad. Not named run*.sh on purpose.
#
# Red-making changes (re-inserted in a throwaway copy):
#   bindDetected(): returns the change as is                              -> DT1b, DT2b, DT3b, DT4b, DT5b
#   selectBasePlan compare branch: `...bind(...)` -> guard.change         -> DT1b, DT4b, DT5b
#   selectBasePlan base-without-command branch: guard.change unbound      -> DT2b
#   selectBasePlan bootstrap branch: guard.change unbound                 -> DT3b
#   bindDetected(): only the base decides (head source ignored)           -> DT2b, DT5b
#   bindDetected(): only the head decides (basePlan ignored)              -> DT4b
#   bindDetected(): empty-detection shortcut removed                      -> DT7
#   bindDetected(): text without BINDING_TAG (no leading NUL)             -> DT9, DT10

dt_pkg() { printf '{"scripts":{"test":"%s"}}\n' "$1" > "$P/package.json"; }
dt_suite() { printf '#!/usr/bin/env bash\nexit %s\n' "$1" > "$P/suite.sh"; }
dt_commit() { g "$P" add -A; g "$P" commit -q -m "$1"; }
dt_new() { newproj "$1"; dt_suite 0; }
dt_fp() { js 'j.config_changed.fingerprint'; }
dt_approve() { # <fingerprint>: recorded, upheld by a second reviewer, committed
  (cd "$P" && node "$TOOLS" disposition add --kind config_change --fingerprint "$1" --reason "fixture" --by fx >/dev/null 2>&1) || bad "dt_approve: add $1"
  (cd "$P" && node "$TOOLS" disposition review "$1" --verdict upheld --reason "fixture" --by reviewer >/dev/null 2>&1) || bad "dt_approve: review $1"
  dt_commit approval
}
dt_holds() { check "$1" 0 'j.verdict+"/"+j.config_changed.dispositioned' "pass/true"; }
dt_refused() { check "$1" 1 'j.verdict+"/"+j.reason.startsWith("verify_config_")+"/"+j.config_changed.dispositioned' "fail/true/false"; }
# dt_cycle <label>: the head of $P is red for a config change -> approve -> passes -> swap scripts.test to true -> must be refused
dt_cycle() {
  vrun "$P" --base main; DTFP="$(dt_fp)"; dt_approve "$DTFP"; vrun "$P" --base main
  dt_holds "$1 approved config change passes"
  dt_suite 1; dt_pkg true; dt_commit swap; vrun "$P" --base main
  dt_refused "$1b a later scripts.test swap is not covered by that approval"
}

# compare branch: the base detects from package.json, the head adds a verify.json without commands
dt_new dt1; dt_pkg "bash suite.sh"; seal; cfg '{"timeout_ms":600000}'; dt_commit head
dt_cycle DT1

# base without any command: the head brings package.json and a verify.json without commands
dt_new dt2; seal; dt_pkg "bash suite.sh"; cfg '{"timeout_ms":600000}'; dt_commit head
dt_cycle DT2

# bootstrap: the head declares a wrapper and takes its commands from the detection
dt_new dt3; dt_pkg "bash suite.sh"; seal; cfg '{"wrapper":{"argv":["env"]}}'; dt_commit head
dt_cycle DT3

# base from detection, head moves to its own commands: the base argv (npm run test) still runs the head's script
dt_new dt4; dt_pkg "bash suite.sh"; seal; cfg '{"commands":[{"id":"unit","argv":["bash","suite.sh"]}]}'; dt_commit head
dt_cycle DT4

# base with its own commands, head moves to the detection
dt_new dt5; cfg '{"commands":[{"id":"unit","argv":["bash","suite.sh"]}]}'; seal; dt_pkg "bash suite.sh"; cfg '{"timeout_ms":600000}'; dt_commit head
dt_cycle DT5

# counter tests: the approval stays valid while the detected commands stay the same
dt_new dt6; dt_pkg "bash suite.sh"; seal; cfg '{"timeout_ms":600000}'; dt_commit head
vrun "$P" --base main; DTFP="$(dt_fp)"; dt_approve "$DTFP"
printf 'module.exports = 2;\n' > "$P/src/app.js"; dt_commit more; vrun "$P" --base main
dt_holds "DT6 a further commit that touches neither file keeps the approval"
printf '{"name":"x","scripts":{"test":"bash suite.sh","lint":"true"}}\n' > "$P/package.json"; dt_commit pkg-other; vrun "$P" --base main
check "DT6b a package.json change outside the detected commands keeps the value and the approval" 0 'j.verdict+"/"+j.config_changed.dispositioned+"/"+j.config_changed.fingerprint' "pass/true/$DTFP"

# commands in verify.json on both sides, package.json next to it: the value is the verify.json-only one, as before
dt_new dt7; cfg '{"no_tests_reason":"none yet"}'; seal; cfg '{"no_tests_reason":"still none"}'; dt_commit head; vrun "$P" --base main
check "DT7 no command and nothing detected: fields and value of verify.json alone" 1 'j.config_changed.fields.join()+"/"+j.config_changed.fingerprint' "no_tests_reason/$(node -e 'console.log(require(process.argv[1]).configChange({no_tests_reason:"none yet"},{no_tests_reason:"still none"}).fingerprint)' "$REPO_ROOT/_shared/lib/verify-base.cjs")"
DT8_BASE='{"commands":[{"id":"unit","argv":["bash","suite.sh"]}]}'; DT8_HEAD='{"timeout_ms":600000,"commands":[{"id":"unit","argv":["bash","suite.sh"]}]}'
dt_new dt8; dt_pkg "bash suite.sh"; cfg "$DT8_BASE"; seal; cfg "$DT8_HEAD"; dt_pkg true; dt_commit head; vrun "$P" --base main
check "DT8 own commands on both sides: fields and value of verify.json alone, whatever package.json says" 1 'j.config_changed.fields.join()+"/"+j.config_changed.fingerprint' "timeout_ms/$(node -e 'console.log(require(process.argv[1]).configChange(JSON.parse(process.argv[2]),JSON.parse(process.argv[3])).fingerprint)' "$REPO_ROOT/_shared/lib/verify-base.cjs" "$DT8_BASE" "$DT8_HEAD")"

# whitespace is part of the bound command: U+00A0 and a second space give another value than one space
dt_ws() { # <label> <new scripts.test>: approve "bash suite.sh", then swap only the whitespace
  dt_new "$1"; dt_pkg "bash suite.sh"; seal; cfg '{"timeout_ms":600000}'; dt_commit head
  vrun "$P" --base main; DTFP="$(dt_fp)"; dt_approve "$DTFP"; dt_pkg "$2"; dt_commit whitespace; vrun "$P" --base main
}
dt_ws dt9 "bash$(printf '\302\240')suite.sh"
check "DT9 U+00A0 instead of the space: a new value, the approval does not cover it" 1 'j.config_changed.dispositioned+"/"+(j.config_changed.fingerprint!=="'"$DTFP"'")' "false/true"
dt_ws dt10 "bash  suite.sh"
check "DT10 two spaces instead of one: a new value, the approval does not cover it" 1 'j.config_changed.dispositioned+"/"+(j.config_changed.fingerprint!=="'"$DTFP"'")' "false/true"

# an unreadable package.json at the merge-base stops the run (exit 2) once the detection is bound; repair it in a PR of its own
dt_new dt11; cfg '{"commands":[{"id":"unit","argv":["bash","suite.sh"]}]}'; printf '{broken\n' > "$P/package.json"; seal
cfg '{"timeout_ms":600000}'; dt_pkg "bash suite.sh"; dt_commit head; vrun "$P" --base main
[[ "$RC|$(printf '%s%s' "$OUT" "$ERR" | grep -c 'package.json at [0-9a-f]* is not valid JSON')" == 2\|[1-9]* ]] && ok "DT11 unreadable package.json at the merge-base: exit 2 naming the file" || bad "DT11 (rc=$RC out=$OUT err=$ERR)"
