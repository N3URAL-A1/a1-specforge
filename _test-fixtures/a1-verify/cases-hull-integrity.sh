# Sourced by run-hull.sh after cases-hull-bootstrap.sh (spec 043 fix round 1, Samuel SEC-1): what the runner does with the hull's integrity exits. Exit 95 (the git state of the work tree is
# not what it was) and exit 96 (a run dir could not be removed) of a hull spawn end the run with the reason `outer_sandbox_integrity` (exit 2 like the other outer_sandbox reasons): never
# retried, never a verdict, never cached, the hull's own lines (INTEGRITY, LEFTOVER) copied into the message even when the payload filled stderr before them. On the runner's timeout the
# hull gets SIGTERM first (it forwards it and runs its post-check); SIGKILL only after a grace period, and a hull that never finished its post-check is an integrity error as well.
# The hull here is a STUB that plays the hull's endings (placed in a copy of _shared like hr_tools); the real hull is exercised by a1-outer-sandbox/cases-activation.sh (VRI).
# Uses or_proj, or_ran, or_mutant, hr_tools, hr_calls, hr_proj of cases-outer-sandbox.sh and cases-hull-run.sh.
#
# Mutant arms (a copy of _shared with one change; the named label must go red):
#   exit 95/96 not mapped                      -> HI1, HI2        stderr tail not read (the INTEGRITY line is lost)   -> HI1
#   hull killed at once on the timeout         -> HI4             hard kill not an integrity error                    -> HI5
#   signal to the runner kills the hull at once -> HI8
#   own exit 95 of a payload taken for the hull's -> HI3          exit 97 without a hull line taken for the hull's    -> HI7

# hi_tools: hr_tools, then the stub hull that plays the endings named by STUB_MODE (see the case list)
hi_tools() {
  hr_tools
  cat > "$(dirname "$TOOLS")/bin/outer-sandbox.sh" <<'STUB'
#!/usr/bin/env bash
log=${HR_LOG:?}; echo "ARGV $*" >> "$log"
echo "SEAM ${A1_OUTER_HOST_PATH-unset} NODE ${A1_OUTER_NODE-unset}" >> "$log"   # what the runner leaves in the hull's environment
[ -z "${HI_GPID:-}" ] || echo "$PPID" > "$HI_GPID"   # the hull is a direct child of the runner's group runner
dir=$1; shift; while [ "$#" -gt 0 ] && [ "$1" != -- ]; do shift; done; shift
noise() { head -c 20000 /dev/zero | tr '\0' x >&2; echo >&2; }
case "${STUB_MODE:-}" in
  int95) (cd "$dir" && "$@"); noise
         echo "outer-sandbox: INTEGRITY: nested git state changed by the sandboxed command: sub/.git (a gitlink could make git run code outside the sandbox)" >&2
         echo "outer-sandbox: exit 95: the git state of the worktree is not what it was before the run" >&2; exit 95;;
  int96) (cd "$dir" && "$@"); noise; echo "outer-sandbox: LEFTOVER run dir '/x/run' was not removed; inspect it and remove it by hand" >&2; exit 96;;
  term|termok|ignore)
    cd "$dir"; "$@" & pid=$!
    if [ "$STUB_MODE" = ignore ]; then trap '' TERM; while :; do sleep 1; done; fi
    trap 'echo post >> "${HI_MARK:?}"; kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
          if [ "$STUB_MODE" = term ]; then echo "outer-sandbox: INTEGRITY: nested git state changed by the sandboxed command: sub/.git" >&2; echo "outer-sandbox: exit 95: not what it was" >&2; exit 95; fi; exit 143' TERM
    while kill -0 "$pid" 2>/dev/null; do wait "$pid"; done; exit 0;;
esac
cd "$dir" && exec "$@"
STUB
  chmod 755 "$(dirname "$TOOLS")/bin/outer-sandbox.sh"
}
# hi_proj <label> <command body>: required hull, one command `bin/ok` with that body committed on the branch (a run without --base: the head side only)
hi_proj() { or_proj "$1" '{"required":true}'; stub ok "$2"; g "$P" add -A; g "$P" commit -q -m "command"; hi_tools; HI_MARK="$WORK/hi-mark-$1"; : > "$HI_MARK"; export HI_MARK; }
hi_msg() { printf '%s' "$OUT" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8")); process.stdout.write(String(j.error)+"/"+j.message)' 2>/dev/null; }
HI_TOKEN="7$(( (RANDOM % 90) + 10 )).$(( RANDOM % 1000 ))"
hi_procs() { pgrep -f -- "^sleep ${HI_TOKEN//./\\.}\$" | wc -l | tr -d ' '; }   # the payload itself (exec sleep TOKEN); anchored, so a hull argv that carries the text is not counted (class of the sc7d bug)

hi_exits() {
  hi_proj hi1 'exit 0'
  STUB_MODE=int95 vrun "$P"
  check "HI1 hull exit 95 behind 20 KB of payload noise: outer_sandbox_integrity, the INTEGRITY line is in the message" 2 'j.error+"/"+/INTEGRITY: nested git state/.test(j.message)' "outer_sandbox_integrity/true"
  [[ "$(hr_calls)" -eq 1 ]] && ok "HI1b one spawn only: no retry, no second side" || bad "HI1b hull calls: $(hr_calls)"
  vrun "$P" --no-cache
  check "HI1c the next run (hull healthy) is a fresh real run: pass, the failure left nothing in the cache" 0 'j.verdict+"/"+j.cache.head' "pass/off"
  hi_proj hi2 'exit 0'
  STUB_MODE=int96 vrun "$P"
  check "HI2 hull exit 96 (run dir not removed): outer_sandbox_integrity naming the leftover" 2 'j.error+"/"+/LEFTOVER run dir/.test(j.message)' "outer_sandbox_integrity/true"
  [[ "$(hr_calls)" -eq 1 ]] && ok "HI2b one spawn only" || bad "HI2b hull calls: $(hr_calls)"
}
hi_exits

hi_own() {
  hi_proj hi3 'exit 95'
  vrun "$P"
  check "HI3 a payload that exits 95 itself (no hull line on stderr) is an ordinary red command, not an integrity error" 1 'j.verdict+"/"+j.error' "fail/undefined"
  hi_proj hi7 'exit 97'
  vrun "$P"
  check "HI7 a payload that exits 97 itself (no hull line, no wrapper) is an ordinary red command, not outer_sandbox_unavailable" 1 'j.verdict+"/"+j.error' "fail/undefined"
}
hi_own

hi_timeout() {
  local t0; export A1_VERIFY_HULL_GRACE_MS=3000
  hi_proj hi4 "exec sleep $HI_TOKEN"; t0=$SECONDS
  STUB_MODE=term vrun "$P" --timeout-ms 1500
  check "HI4 timeout: the hull got SIGTERM first and ran its post-check; the post-check found a change: outer_sandbox_integrity" 2 'j.error+"/"+/INTEGRITY/.test(j.message)' "outer_sandbox_integrity/true"
  [[ "$(wc -l < "$HI_MARK" | tr -d ' ')" = 1 ]] && ok "HI4b the stub hull saw SIGTERM (post-check ran) before any SIGKILL" || bad "HI4b marker: $(cat "$HI_MARK")"
  [[ "$(hi_procs)" = 0 && $((SECONDS - t0)) -lt 40 ]] && ok "HI4c no payload process left, back within the grace period" || bad "HI4c procs=$(hi_procs) elapsed=$((SECONDS - t0))"
  hi_proj hi5 "exec sleep $HI_TOKEN"; t0=$SECONDS
  STUB_MODE=ignore vrun "$P" --timeout-ms 1500
  check "HI5 a hull that ignores SIGTERM is killed after the grace period; no post-check means outer_sandbox_integrity" 2 'j.error+"/"+/post-check/.test(j.message)' "outer_sandbox_integrity/true"
  [[ "$(hi_procs)" = 0 && $((SECONDS - t0)) -lt 40 ]] && ok "HI5b the hard kill took the whole group: no payload process left" || bad "HI5b procs=$(hi_procs) elapsed=$((SECONDS - t0))"
  hi_proj hi6 "exec sleep $HI_TOKEN"
  STUB_MODE=termok vrun "$P" --timeout-ms 1500
  check "HI6 control: timeout and a clean post-check (hull exit 143): the ordinary timeout verdict" 1 'j.verdict+"/"+j.reason+"/"+j.error' "fail/timeout/undefined"
  [[ -s "$HI_MARK" ]] && ok "HI6b the hull got SIGTERM on the timeout" || bad "HI6b no SIGTERM seen by the hull"
  unset A1_VERIFY_HULL_GRACE_MS
}
hi_timeout

# HI8 (Samuel R2-6): a SIGINT to the runner's group runner is handled like the timeout for a hull: SIGTERM first (the hull runs its post-check), SIGKILL only after the grace period.
# The stub hull writes its parent pid (the group runner) to HI_GPID; the test checks that pid's command line before it signals it.
hi_signal() {
  local rp gp n=0; export A1_VERIFY_HULL_GRACE_MS=3000
  hi_proj hi8 "[ -e \"$WORK/hi8-once\" ] && exit 0; : > \"$WORK/hi8-once\"; exec sleep $HI_TOKEN"; HI_GPID="$WORK/hi8-gpid"; : > "$HI_GPID"; export HI_GPID
  ( cd "$P" && STUB_MODE=termok exec node "$TOOLS" verify run --project "$P" --phase fx --timeout-ms 60000 >"$WORK/hi8.out" 2>/dev/null ) &
  rp=$!
  while [[ $n -lt 150 && "$(hi_procs)" -lt 1 ]]; do sleep 0.2; n=$((n + 1)); done
  [[ $n -lt 150 ]] || bad "HI8 setup: the payload was never counted by hi_procs (the leak counters of HI4c/HI5b/HI8b would pass vacuously)"
  sleep 0.5; gp="$(cat "$HI_GPID")"
  if [[ "$gp" =~ ^[0-9]+$ ]] && tr '\0' ' ' < "/proc/$gp/cmdline" 2>/dev/null | grep -q -- '--group-runner'; then   # gp is the $PPID of the stub hull (HI_GPID); the text check only narrows the signal that goes to that pid
    kill -INT "$gp"; wait "$rp" 2>/dev/null
    [[ "$(wc -l < "$HI_MARK" | tr -d ' ')" = 1 ]] && ok "HI8 SIGINT to the group runner: the hull got SIGTERM first and ran its post-check (no SIGKILL at once)" || bad "HI8 marker: '$(cat "$HI_MARK")'"
  else
    bad "HI8 setup: the hull's parent '$gp' is not the group runner"; kill "$rp" 2>/dev/null; wait "$rp" 2>/dev/null
  fi
  [[ "$(hi_procs)" = 0 ]] && ok "HI8b no payload process left after the signal" || bad "HI8b procs=$(hi_procs)"
  unset A1_VERIFY_HULL_GRACE_MS HI_GPID
}
hi_signal

# HI9 (Samuel R3-2): the hull's test seam A1_OUTER_HOST_PATH of the runner's own environment never reaches a hull spawn
hi_seam() {
  export A1_OUTER_HOST_PATH=/tmp/not-a-tool-dir
  hi_proj hi9 'exit 0'
  vrun "$P"
  unset A1_OUTER_HOST_PATH
  grep -q '^SEAM unset NODE ' "$HR_LOG" && ok "HI9 A1_OUTER_HOST_PATH set in the runner's environment: the hull spawn does not see it" || bad "HI9 hull log: $(grep SEAM "$HR_LOG" | tr '\n' ' ')"
}
hi_seam

# HI10 (CI shape): the runner hands the hull the node that runs the runner (A1_OUTER_NODE = process.execPath): the hull's fixed PATH has no node on every host
hi_node() {
  hi_proj hi10 'exit 0'
  vrun "$P"
  local want; want="$(node -p process.execPath)"
  grep -q "^SEAM unset NODE $want\$" "$HR_LOG" && ok "HI10 the hull spawn carries A1_OUTER_NODE = the runner's own node" || bad "HI10 hull log: $(grep SEAM "$HR_LOG" | tr '\n' ' ')"
}
hi_node

hi_mutant() { or_mutant "$@"; }
hi_mutant "exit 95/96 not mapped" hi_exits HI1 verify-wrapper.cjs "HULL_INTEGRITY_EXITS.includes(r.status) && " "false && "
hi_mutant "stderr tail not read" hi_exits HI1 verify-wrapper.cjs "const tailFrom = Math.max(size - HULL_HEAD_BYTES, HULL_HEAD_BYTES);" "const tailFrom = size;"
hi_mutant "hull killed at once on the timeout" hi_timeout HI4b verify-run.cjs "if (spec.termGraceMs > 0) {" "if (false) {"
hi_mutant "hard kill not an integrity error" hi_timeout HI5 verify-wrapper.cjs "if (r.hardKilled === true || (typeof r.signal === 'string' && r.signal !== ''))" "if (false)"
hi_mutant "own exit 95 taken for the hull's" hi_own HI3 verify-wrapper.cjs "HULL_INTEGRITY_EXITS.includes(r.status) && HULL_MESSAGE_RE.test(stderrHead)" "HULL_INTEGRITY_EXITS.includes(r.status)"
hi_mutant "exit 97 without a hull line taken for the hull's" hi_own HI7 verify-wrapper.cjs "HULL_EXITS.includes(r.status) && HULL_MESSAGE_RE.test(stderrHead)" "HULL_EXITS.includes(r.status)"
hi_mutant "signal to the runner kills the hull at once" hi_signal HI8 verify-run.cjs "if (spec.termGraceMs > 0 && child.pid && child.exitCode === null) {" "if (false) {"
hi_mutant "seam passed on to the hull" hi_seam HI9 verify-wrapper.cjs "'A1_OUTER_GH_DIR', 'A1_OUTER_HOST_PATH']" "'A1_OUTER_GH_DIR']"
hi_mutant "node not handed to the hull" hi_node HI10 verify-wrapper.cjs ", A1_OUTER_NODE: process.execPath }" " }"
