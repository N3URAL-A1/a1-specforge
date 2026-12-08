# Sourced by run-tests.sh (spec 037-test-sandbox-wrapper, Wave 2: FR-004, FR-005, FR-006, FR-011). Fail closed on every spawn path.
# Uses the suite helpers (newproj, stub, cfg, seal, check, g, vrun, ok, bad, WORK, REPO_ROOT) and wrapper-lib.sh.
# Not named run*.sh on purpose: .a1/verify.json expands `each: _test-fixtures/*/run*.sh`.
#
# Counter-test: every command stub appends its name to $A1_FX_CLOG when it really runs, the wrapper stub appends a line to
# $A1_FX_WLOG before it execs the command. Executions == wrapper lines means no command ran bare; a bare run makes CLOG longer.
. "$REPO_ROOT/_test-fixtures/a1-verify/wrapper-lib.sh"

wl_stubs() { wlstub ok 0; wlstub ok2 0; }
# wcs <label> <config json>: project with logging command stubs; sets A1_FX_CLOG and A1_FX_WLOG (both empty)
wcs() { WSETUP_HOOK="${WCS_HOOK:-wl_stubs}" wsetup "$1" "$2"; export A1_FX_CLOG="$WORK/clog-$1"; : > "$A1_FX_CLOG"; }
nothing_ran() { [[ -z "$(wlog)" && -z "$(clog)" ]]; }
lines() { wc -l < "$1" | tr -d ' '; }
CMDS='[{"id":"a","argv":["./bin/ok"]},{"id":"b","argv":["./bin/ok2"]}]'

# wv_run <project> <label> <runVerify opts json>: runVerify in process, own lock dirs; a VerifyError becomes {error,message}. Sets OUT, RC, ERR.
wv_run() {
  mkdir -p "$WORK/wv-$2"
  OUT="$(cd "$1" && env -u A1_VERIFY_LOCK_TOKEN A1_VERIFY_LOCK_DIR="$WORK/wv-$2/vlock" A1_SUITE_LOCK_DIR="$WORK/wv-$2/rlock" A1_VERIFY_LOCK_WAIT_MS=5000 node -e '
      const r = require(process.argv[1]);
      try { process.stdout.write(JSON.stringify(r.runVerify({ project: process.argv[2], ...JSON.parse(process.argv[3]) }))); }
      catch (e) { if (!(e instanceof r.VerifyError)) throw e; process.exitCode = 2; process.stdout.write(JSON.stringify({ error: e.reason, message: e.message })); }' \
    "$REPO_ROOT/_shared/lib/verify-run.cjs" "$1" "$3" 2>"$WORK/err")"; RC=$?
  ERR="$(cat "$WORK/err")"
}
LAZY='{"base":"main","noCache":true,"lazyBase":true}'

# ---------- FR-004: wrapper_missing ----------
wcs cl1 "{\"commands\":[{\"id\":\"a\",\"argv\":[\"./bin/ok\"],\"wrapper\":$WAP},{\"id\":\"b\",\"argv\":[\"./bin/ok2\"]}]}"
wcommit_head
vrun "$P" --base main
check "CL1 mixed repo, command b has no wrapper: exit 2 wrapper_missing naming b" 2 'j.error+"/"+/"b"/.test(j.message)' "wrapper_missing/true"
nothing_ran && ok "CL1b nothing ran (wrapper log and command log empty)" || bad "CL1b wlog=$(wlog) clog=$(clog)"
vrun "$P"
check "CL1c the same without --base (working-tree file): wrapper_missing" 2 'j.error' "wrapper_missing"
wv_run "$P" cl1d "$LAZY"
check "CL1d lazy merge-check order: wrapper_missing, nothing ran" 2 'j.error' "wrapper_missing"
nothing_ran && ok "CL1e lazy path: nothing ran" || bad "CL1e wlog=$(wlog) clog=$(clog)"

mk_suite_s1() { mkdir -p "$P/suites/s1"; printf 'exit 0\n' > "$P/suites/s1/run.sh"; }
WCS_HOOK="wl_stubs; mk_suite_s1" wcs cl1f "{\"each\":\"suites/*/run.sh\",\"argv_prefix\":[\"bash\"],\"commands\":[{\"id\":\"a\",\"argv\":[\"./bin/ok\"],\"wrapper\":$WAP}]}"
vrun "$P" --base main
check "CL1f each suites with only a per-command wrapper elsewhere: wrapper_missing names suites/s1/run.sh" 2 'j.error+"/"+/suites\/s1\/run.sh/.test(j.message)' "wrapper_missing/true"
nothing_ran && ok "CL1g nothing ran" || bad "CL1g wlog=$(wlog) clog=$(clog)"
unset WCS_HOOK

# ---------- FR-006: wrapper exit mapping, never a bare retry ----------
exit_wrapper() { printf '#!/usr/bin/env bash\necho call >> "${A1_FX_WLOG:?}"\nexit %s\n' "$WL_N" > "$P/bin/wrap"; chmod +x "$P/bin/wrap"; }
for N in 99 98 97; do
  want=wrapper_unavailable; [[ $N -ne 99 ]] && want=wrapper_refused
  WL_N=$N WCS_HOOK="wl_stubs; exit_wrapper" wcs "cl2-$N" "{\"wrapper\":$WAP,\"commands\":$CMDS}"; unset WCS_HOOK
  wcommit_head
  vrun "$P" --base main
  check "CL2 wrapper exits $N: exit 2 $want naming the code" 2 "j.error+\"/\"+/exit(ed)? $N/.test(j.message)" "$want/true"
  [[ "$(wlog)" == "call;" && -z "$(clog)" ]] && ok "CL2 $N: the wrapper was called once, no retry, no bare command" || bad "CL2 $N: wlog=$(wlog) clog=$(clog)"
  : > "$A1_FX_WLOG"
  wv_run "$P" "cl2l-$N" "$LAZY"
  check "CL2 $N lazy order: $want" 2 'j.error' "$want"
  [[ "$(wlog)" == "call;" && -z "$(clog)" ]] && ok "CL2 $N lazy: one wrapper call, nothing bare" || bad "CL2 $N lazy: wlog=$(wlog) clog=$(clog)"
done

# an ordinary failing command through a working wrapper stays a normal red (the wrapper codes are only 97/98/99)
one_exit() { printf '#!/usr/bin/env bash\necho call >> "${A1_FX_WLOG:?}"\nexit 1\n' > "$P/bin/wrap"; chmod +x "$P/bin/wrap"; }
WCS_HOOK="wl_stubs; one_exit" wcs cl2x "{\"wrapper\":$WAP,\"commands\":[{\"id\":\"a\",\"argv\":[\"./bin/ok\"]}]}"; unset WCS_HOOK
vrun "$P"
check "CL2x wrapper exit 1: an ordinary red (command_failed), not a wrapper reason" 1 'j.verdict+"/"+j.reason' "fail/command_failed"

# wrapper_missing_in_snapshot: the declared wrapper file is not in the tree
wcs cl3 "{\"wrapper\":{\"dir\":\"bin\",\"argv\":[\"{wrapper_dir}/no-such-wrapper\"]},\"commands\":$CMDS}"
vrun "$P" --base main
check "CL3 wrapper_missing_in_snapshot: exit 2 wrapper_unavailable (never the bare command)" 2 'j.error' "wrapper_unavailable"
[[ -z "$(clog)" ]] && ok "CL3b no command ran bare" || bad "CL3b clog=$(clog)"
wv_run "$P" cl3c "$LAZY"
check "CL3c lazy order: wrapper_unavailable" 2 'j.error' "wrapper_unavailable"
[[ -z "$(clog)" ]] && ok "CL3d lazy: no command ran bare" || bad "CL3d clog=$(clog)"
noexec_wrapper() { chmod -x "$P/bin/wrap"; }
WCS_HOOK="wl_stubs; noexec_wrapper" wcs cl3e "{\"wrapper\":$WAP,\"commands\":$CMDS}"; unset WCS_HOOK
vrun "$P" --base main
check "CL3e wrapper committed without the exec bit: wrapper_unavailable" 2 'j.error' "wrapper_unavailable"
[[ -z "$(clog)" ]] && ok "CL3f no command ran bare" || bad "CL3f clog=$(clog)"

# ---------- FR-011: destructive_tests needs a wrapper ----------
wcs cl4 "{\"destructive_tests\":true,\"commands\":$CMDS}"
vrun "$P" --base main
check "CL4 destructive_tests without a wrapper: exit 2 wrapper_required" 2 'j.error' "wrapper_required"
nothing_ran && ok "CL4b nothing ran" || bad "CL4b wlog=$(wlog) clog=$(clog)"
vrun "$P"
check "CL4c the same without --base: wrapper_required" 2 'j.error' "wrapper_required"
wcs cl4d "{\"destructive_tests\":true,\"wrapper\":$WAP,\"commands\":$CMDS}"
vrun "$P" --base main
check "CL4d destructive_tests with a wrapper: pass" 0 'j.verdict' "pass"
wcs cl4e "{\"destructive_tests\":false,\"commands\":$CMDS}"
vrun "$P" --base main
check "CL4e destructive_tests false and no wrapper: pass (FR-010 unchanged)" 0 'j.verdict' "pass"

# ---------- FR-005: every spawn path, base and head ----------
wcs cl5a "{\"wrapper\":$WAP,\"commands\":$CMDS}"
wcommit_head
vrun "$P" --base main
[[ "$(lines "$A1_FX_CLOG")" == "4" && "$(lines "$A1_FX_WLOG")" == "4" ]] && ok "CL5a per-command path, base and head: 4 executions, 4 wrapper lines" || bad "CL5a clog=$(clog) wlog=$(wlog)"

# lazy order with a retry: c2 is red on head only -> head c1, head c2, base c2, retry c2
WCS_HOOK="wlstub c1 0; stub c2 'echo c2 >> \"\${A1_FX_CLOG:?}\"; [ -e src/red ] && exit 1; exit 0'" wcs cl5b "{\"wrapper\":$WAP,\"commands\":[{\"id\":\"c1\",\"argv\":[\"./bin/c1\"]},{\"id\":\"c2\",\"argv\":[\"./bin/c2\"]}]}"; unset WCS_HOOK
# c2 turns red on head through a file outside the wrapper's directory (bin/ is guarded: the wrapper's neighbours are part of it)
printf 'module.exports = 2;\n' > "$P/src/app.js"; : > "$P/src/red"; g "$P" add -A; g "$P" commit -q -m "head: c2 red"
wv_run "$P" cl5b "$LAZY"
check "CL5b lazy order: c2 red on head only -> command_failed" 0 'j.verdict+"/"+j.reason' "fail/command_failed"
[[ "$(lines "$A1_FX_CLOG")" == "4" && "$(lines "$A1_FX_WLOG")" == "4" ]] && ok "CL5b lazy head, base and retry paths: 4 executions, 4 wrapper lines" || bad "CL5b clog=$(clog) wlog=$(wlog)"

# runner path: the base runner is bypassed (serial fallback, why wrapper_declared); a bare runner run would log BARE-RUNNER
runner_hook() {
  mkdir -p "$P/_test-fixtures/s1" "$P/_test-fixtures/s2"
  for s in s1 s2; do printf '#!/usr/bin/env bash\necho %s >> "${A1_FX_CLOG:?}"\necho "s: 1 passed, 0 failed"\nexit 0\n' "$s" > "$P/_test-fixtures/$s/run-tests.sh"; done
  for f in run-suites.sh run-suites-proc.sh run-suites-report.sh; do
    { head -n 1 "$REPO_ROOT/bin/$f"; echo 'echo BARE-RUNNER >> "${A1_FX_WLOG:-/dev/null}"'; tail -n +2 "$REPO_ROOT/bin/$f"; } > "$P/bin/$f"; chmod +x "$P/bin/$f"
  done
  printf '%s\n' '{"serial":[],"no_count":[],"ci_jobs":{},"timings":{}}' > "$P/_test-fixtures/suite-groups.json"
}
WCS_HOOK=runner_hook wcs cl5c "{\"wrapper\":$WAP,\"each\":\"_test-fixtures/*/run*.sh\",\"argv_prefix\":[\"bash\"],\"timeout_ms\":60000}"; unset WCS_HOOK
printf 'module.exports = 3;\n' > "$P/src/app.js"; g "$P" commit -q -am head
wv_run "$P" cl5c '{"base":"main","noCache":true,"lazyBase":true,"runner":true}'
check "CL5c runner requested with a wrapper declared: serial fallback not_eligible, why wrapper_declared, pass" 0 'j.verdict+"|"+j.runner_source+"|"+j.runner.fallback+"|"+j.runner.why' "pass|none|not_eligible|wrapper_declared"
[[ "$(grep -c BARE-RUNNER "$A1_FX_WLOG")" == "0" ]] && ok "CL5d the base runner never ran (no BARE-RUNNER line)" || bad "CL5d runner ran bare: $(wlog)"
[[ "$(lines "$A1_FX_CLOG")" == "2" && "$(grep -c -- ' -- bash _test-fixtures/' "$A1_FX_WLOG")" == "2" ]] && ok "CL5e both suites ran, each behind the wrapper" || bad "CL5e clog=$(clog) wlog=$(wlog)"
