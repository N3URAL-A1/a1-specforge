#!/usr/bin/env bash
# Cases for the signal handling of the hull (spec 048-hull-init-process, roadmap feature 059): the command starts with every signal at its
# default, and a HUP, INT or TERM sent to the hull reaches the command itself (namespace PID 2) as the same signal. Sourced by run-tests.sh
# right after real-hull.sh (uses rh_case, rh_run, rh_skip, case_start, check, check_rc, gm_mutant, skp). Not named run*.sh on purpose:
# the `each` glob of .a1/verify.json would make it a suite of its own. The payload is payload-sigsuite.sh (sandbox-only guard first).
#
# Real-hull cases (a real bwrap, RH_MODE bwrap or full; a named SKIP otherwise):
#   SG1  the ai-harness-like signal suite, started by a caller that ignores HUP (nohup), is green        SG2  every disposition of a child is default
#   SG3  exit pass-through (7, self-TERM 143), SG3b stdin passes                                          SG4  TERM reaches the command's trap, hull 143
#   SG5  HUP (129) and INT (130) the same                                                                 SG6  a stubborn command dies by the grace SIGKILL
#   SG7  PID layout: the command is 2, its parent 1                                                       SG8  --help documents the signal behaviour
#   SG9  a look-alike process outside the command tree gets no signal                                     SG10 a nohup hull ignores HUP, still forwards TERM
#   SG11 no RUST_SIGPIPE leaks into the command (uutils env exports it with a list-less reset; the hull strips it)
# Unit cases (a fake proc root below the case dir, a recording `kill` function, PIDs above 4194304 = the kernel's PID_MAX_LIMIT, so no
# call can reach a real process): SGU1..SGU17.
#
# Mutant arms (a hull copy with one change; the named label must go red), at the end of this file (sg_arms):
#   a  signal list back to =INT,QUIT -> SG1, SG2             b  forward removed (SIGTERM to the sandbox pid again) -> SG4, SG5
#   c  --as-pid-1 added -> SG7, SG3 (self-TERM half)         d  the search takes NSpid last field 1 instead of 2 -> SG4, SGU1
#   e  re-check removed -> SGU10          f  reaper NSpid-ends-in-1 check removed -> SGU3        g  "at least two NSpid fields" removed -> SGU4
#   h  descendant restriction removed -> SGU5                i  zombie exclusion removed -> SGU9       j  fallback removed -> SGU8
#   k  "exactly one candidate" removed -> SGU7                l  re-check without the start time -> SGU10     m  re-check without the shape -> SGU10b
#   n  reaper's parent no longer required to be the sandbox pid -> SGU6, SGU6b   o  reaper NSpid needs only one field -> SGU3b
#   p  proc root taken from the environment -> SGU14
#   q  a second grace killer per signal -> SGU12              r  the RUST_SIGPIPE strip removed -> SG11
#   s  the forward before the grace killer again -> SGU16      t  stat comm cut at the first ") " -> SGU17
# RED proof (git archive of origin/main af8dfe4, hull files equal 17ed694, run inside the known-good hull, 2026-12-15, RH_MODE bwrap): 950 passed, 29 failed, 11 skipped.
#   FAIL: A11, SG1, SG2, SG4, SG5 (HUP, INT), SG6, SG8 (five phrases), SG9b, SG10 (TERM half), SGU1..SGU12 (SGU6b, SGU10b included), SGU14.
#   PASS (controls): SG3, SG3b, SG7, SG9 (the look-alike is never signalled), SGU13, SGU15 and every other pre-existing case.
#   The SGU cases fail there because osbx_fwd_signal and the constant OSBX_PROC_ROOT do not exist on the base. Evidence: .a1/phases/048-hull-init-process/evidence/wave-1.md.

SG_CHILD=4200000            # the fake OSBX_CHILD of the unit cases
SG_PID_MAX=4194304          # PID_MAX_LIMIT: the kernel cannot allocate a pid above this
SG_SUITE_CHECKS=7           # the number of checks payload-sigsuite.sh reports
SG_DEFAULTS='$SIG{INT}="DEFAULT"; $SIG{QUIT}="DEFAULT"; $SIG{HUP}="DEFAULT"; $SIG{TERM}="DEFAULT"; $SIG{PIPE}="DEFAULT";'
SG_NOHUP='$SIG{INT}="DEFAULT"; $SIG{QUIT}="DEFAULT"; $SIG{HUP}="IGNORE"; $SIG{TERM}="DEFAULT"; $SIG{PIPE}="DEFAULT";'
SG_IGNORING='$SIG{INT}="DEFAULT"; $SIG{QUIT}="DEFAULT"; $SIG{HUP}="IGNORE"; $SIG{TERM}="IGNORE"; $SIG{PIPE}="IGNORE";'
SG_ROOT=""; SG_PID=""; SG_PIDS=(); SG_COMM="fake cmd"   # SG_COMM: the comm field of the fake stat files

# ---------- gates and helpers ----------
# sg_gate <label>: the sandbox-only guard in the skip form of a sourced case file (an exit 2 would end the whole run-tests.sh where suites run bare)
sg_gate() { [[ "${A1_OUTER_SANDBOX:-}" = 1 ]] && return 0; skp "$1: signal case, runs only with A1_OUTER_SANDBOX=1 (start the suite inside the sandbox)"; return 1; }
# sg_gate_rh <label>: the guard plus a usable bwrap and perl (the starter that gives the hull its dispositions)
sg_gate_rh() {
  sg_gate "$1" || return 1
  if [[ "$RH_MODE" = none ]]; then rh_skip "$1"; return 1; fi
  command -v perl >/dev/null 2>&1 || { skp "$1: no perl to start the hull with chosen signal dispositions"; return 1; }
  return 0
}
sg_stage() { cp "$SUITE_DIR/payload-sigsuite.sh" "$CASE/wt/payload-sigsuite.sh" || exit 2; }

# sg_hull <perl prelude> <fg|bg> <hull args...>: the real hull (SCRIPT), real bwrap, a cleared environment, started by perl so that the caller's
# dispositions are exactly the prelude's (a bash `&` job ignores INT and QUIT, nohup ignores HUP: an ignored signal cannot be trapped).
# fg: status in RC; bg: pid in SG_PID. stdout/stderr in $CASE/out, $CASE/err; stdin from $SG_STDIN (default /dev/null).
sg_hull() {
  local prelude=$1 mode=$2; shift 2
  local starter=(perl -e "$prelude"' exec @ARGV or die "exec: $!";')
  local e=(env -i PATH="$RH_PATH" ${RH_HOSTP:+A1_OUTER_HOST_PATH="$RH_HOSTP"} XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-}" DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-}" HOME="$CASE/home" LANG=C.UTF-8
           A1_OUTER_BASE="$CASE/base" ${RH_ENV[@]+"${RH_ENV[@]}"})
  if [[ "$mode" = bg ]]; then
    "${starter[@]}" "${e[@]}" bash "$SCRIPT" "$@" >"$CASE/out" 2>"$CASE/err" </dev/null &
    SG_PID=$!
  else
    "${starter[@]}" "${e[@]}" bash "$SCRIPT" "$@" >"$CASE/out" 2>"$CASE/err" <"${SG_STDIN:-/dev/null}"
    RC=$?
  fi
}
# sg_marker_wait <file> <text> <tenths>: success when the file holds exactly <text> within the time
sg_marker_wait() { local i=0; while [[ $i -lt $3 ]]; do [[ "$(cat "$1" 2>/dev/null)" == "$2" ]] && return 0; sleep 0.1; i=$((i + 1)); done; return 1; }
# sg_reap <seconds>: waits for the background hull (a job of this shell, by its own pid); a hull still alive after the time is killed (RC 137)
sg_reap() {
  local dog
  ( sleep "$1"; kill -KILL "$SG_PID" 2>/dev/null ) >/dev/null 2>&1 &
  dog=$!
  wait "$SG_PID"; RC=$?
  kill "$dog" 2>/dev/null; wait "$dog" 2>/dev/null
  return 0
}
sg_abort() { kill -KILL "$SG_PID" 2>/dev/null; wait "$SG_PID" 2>/dev/null; return 0; }

# sg_trap_run <label> <payload signals> <signal to send> <expected hull rc> <perl prelude> [<hook>]: the payload traps <payload signals> and writes "got <SIG>" to the
# marker; the hull gets <signal>; the marker must say it within 2 s, the hull ends with <expected rc>, no run dir is left. <hook> is called "before" the hull starts.
sg_trap_run() {
  local label=$1 psigs=$2 sig=$3 want=$4 prelude=$5 hook=${6:-}
  rh_case "sg-${label//[^A-Za-z0-9]/-}"; sg_stage
  [[ -z "$hook" ]] || "$hook" before
  sg_hull "$prelude" bg "$CASE/wt" -- bash ./payload-sigsuite.sh trap "$psigs" m 42
  if ! sg_marker_wait "$CASE/wt/m" started 150; then
    bad "$label: the payload never started" "marker: $(cat "$CASE/wt/m" 2>/dev/null) err: $(head -c 300 "$CASE/err")"; sg_abort; [[ -z "$hook" ]] || "$hook" after; return 0
  fi
  kill -s "$sig" "$SG_PID"
  sg_marker_wait "$CASE/wt/m" "got $sig" 20; SG_GOT=$?
  sg_reap 20
  check "$label: the payload's trap ran: marker says 'got $sig' within 2 s" "$SG_GOT" "marker: $(cat "$CASE/wt/m" 2>/dev/null)"
  check_rc "$label: the hull exits 128+N" "$want"
  check "$label: the run dir is removed" "$([[ "$(base_runs)" -eq 0 ]]; echo $?)" "left: $(ls -A "$CASE/base" 2>/dev/null)"
  [[ -z "$hook" ]] || "$hook" after
}

# ---------- real-hull cases ----------
sg_case_SG1() { # S1: the ai-harness-like suite as a direct hull command under a caller that ignores HUP
  sg_gate_rh SG1 || return 0
  rh_case sg1; sg_stage
  sg_hull "$SG_NOHUP" fg "$CASE/wt" -- bash ./payload-sigsuite.sh suite
  if grep -q '^SKIP ' "$CASE/out"; then skp "SG1 signal suite: a check was skipped by the payload ($(grep -m1 '^SKIP ' "$CASE/out"))"; return 0; fi
  check "SG1 the signal suite under a caller that ignores HUP: exit 0 and all $SG_SUITE_CHECKS checks OK" \
    "$([[ "$RC" -eq 0 && "$(grep -c '^OK ' "$CASE/out")" -eq "$SG_SUITE_CHECKS" && "$(grep -c '^BAD ' "$CASE/out")" -eq 0 ]]; echo $?)" "rc=$RC out: $(head -c 900 "$CASE/out") err: $(head -c 300 "$CASE/err")"
}
sg_case_SG2() { # S2: a caller that ignores HUP, TERM and PIPE: the command's child has every signal at its default
  sg_gate_rh SG2 || return 0
  rh_case sg2
  sg_hull "$SG_IGNORING" fg "$CASE/wt" -- bash -c 'grep ^SigIgn /proc/self/status'
  check "SG2 a caller that ignores HUP, TERM and PIPE: SigIgn of a child of the command is 0000000000000000" "$([[ "$RC" -eq 0 && "$(awk '/^SigIgn/{print $2}' "$CASE/out")" = 0000000000000000 ]]; echo $?)" "rc=$RC out: $(head -c 200 "$CASE/out")"
}
sg_case_SG3() { # S3: exit pass-through (a control: green on origin/main too)
  sg_gate_rh SG3 || return 0
  rh_case sg3
  sg_hull "$SG_DEFAULTS" fg "$CASE/wt" -- bash -c 'exit 7'
  check_rc "SG3 the command exits 7: the hull exits 7" 7
  sg_hull "$SG_DEFAULTS" fg "$CASE/wt" -- bash -c 'kill -TERM $$; exit 3'
  check_rc "SG3 the command dies by its own SIGTERM: the hull exits 143" 143
  printf 'x\n' > "$CASE/stdin"
  SG_STDIN="$CASE/stdin" sg_hull "$SG_DEFAULTS" fg "$CASE/wt" -- cat
  check "SG3b stdin passes through to the command (cat prints x)" "$([[ "$RC" -eq 0 && "$(cat "$CASE/out")" = x ]]; echo $?)" "rc=$RC out: $(head -c 100 "$CASE/out")"
}
sg_case_SG4() { sg_gate_rh SG4 || return 0; sg_trap_run "SG4 TERM to the hull" TERM TERM 143 "$SG_DEFAULTS"; } # S4
sg_case_SG5() { # S5: HUP and INT. The INT run needs the default dispositions of the starter (a bare `&` would ignore INT)
  sg_gate_rh SG5 || return 0
  sg_trap_run "SG5 HUP to the hull" HUP HUP 129 "$SG_DEFAULTS"
  sg_trap_run "SG5 INT to the hull" INT INT 130 "$SG_DEFAULTS"
}
sg_hull_copy() { # sg_hull_copy <dir>: a copy of the hull whose grace period is 1 s (the repo file stays untouched); SCRIPT is set by the caller
  local d=$1 h=${SCRIPT%/*} f
  mkdir -m 755 "$d" || exit 2
  for f in outer-sandbox-prefix.sh rm-guard.sh; do cp "$h/$f" "$d/$f" || exit 2; done
  sed 's/^OSBX_KILL_GRACE_SECS=10$/OSBX_KILL_GRACE_SECS=1/' "$h/outer-sandbox.sh" > "$d/outer-sandbox.sh" || exit 2
  grep -qx 'OSBX_KILL_GRACE_SECS=1' "$d/outer-sandbox.sh" || { echo "cases-signals.sh: the grace line of the hull copy was not rewritten" >&2; exit 2; }
}
sg_case_SG6() { # S6: a stubborn command: its trap runs, the grace SIGKILL ends the sandbox, nothing of it is left
  sg_gate_rh SG6 || return 0
  rh_case sg6; sg_stage
  local token="6$(( (RANDOM % 90) + 10 )).$(( RANDOM % 1000 ))" i=0 left
  local SCRIPT=$SCRIPT; sg_hull_copy "$CASE/hullcopy"; SCRIPT="$CASE/hullcopy/outer-sandbox.sh"
  sg_hull "$SG_DEFAULTS" bg "$CASE/wt" -- bash ./payload-sigsuite.sh stubborn m "$token"
  if ! sg_marker_wait "$CASE/wt/m" started 150; then bad "SG6: the payload never started" "err: $(head -c 300 "$CASE/err")"; sg_abort; return 0; fi
  kill -TERM "$SG_PID"
  sg_marker_wait "$CASE/wt/m" "got TERM" 20; SG_GOT=$?
  sg_reap 30
  while [[ "$(pgrep -f -- "sleep $token" | wc -l)" -gt 0 && $i -lt 30 ]]; do sleep 0.1; i=$((i + 1)); done
  left="$(pgrep -f -- "sleep $token" | wc -l | tr -d ' ')"
  check "SG6 stubborn command: its TERM trap ran (marker 'got TERM')" "$SG_GOT" "marker: $(cat "$CASE/wt/m" 2>/dev/null)"
  check_rc "SG6 stubborn command: the hull exits 143 after the grace period" 143
  check "SG6 stubborn command: run dir removed, no process of it left" "$([[ "$(base_runs)" -eq 0 && "$left" = 0 ]]; echo $?)" "runs: $(base_runs) left: $left"
}
sg_case_SG7() { # S7: the PID layout
  sg_gate_rh SG7 || return 0
  rh_case sg7; sg_stage
  sg_hull "$SG_DEFAULTS" fg "$CASE/wt" -- bash ./payload-sigsuite.sh pid
  check "SG7 PID layout: the command is PID 2, its parent (bwrap's reaper) PID 1" "$([[ "$RC" -eq 0 && "$(cat "$CASE/out")" = "2 1" ]]; echo $?)" "rc=$RC out: $(head -c 100 "$CASE/out")"
}
sg_case_SG8() { # SC-005: --help states what happens to HUP, INT and TERM
  sg_gate SG8 || return 0
  case_start sg8
  run_osbx --help
  local p
  for p in 'every signal at its default' 'forwarded as the same signal' 'namespace PID 2' '--as-pid-1' 'nohup'; do
    check "SG8 --help names '$p'" "$(cat "$CASE/out" "$CASE/err" | grep -qF -- "$p"; echo $?)" "help (head): $(head -c 300 "$CASE/out")"
  done
}
sg_case_SG11() { # uutils env exports RUST_SIGPIPE=default when SIGPIPE is in the reset: the hull takes it out again (E1 pins the whole allowlist)
  sg_gate_rh SG11 || return 0
  rh_case sg11
  sg_hull "$SG_DEFAULTS" fg "$CASE/wt" -- bash -c 'printf "RUST_SIGPIPE=[%s]\n" "${RUST_SIGPIPE-unset}"'
  check "SG11 the signal reset leaves no RUST_SIGPIPE in the command's environment" "$([[ "$RC" -eq 0 && "$(cat "$CASE/out")" = 'RUST_SIGPIPE=[unset]' ]]; echo $?)" "rc=$RC out: $(head -c 100 "$CASE/out")"
}
sg_decoy() { # hook of SG9: a look-alike (NSpid 2 under 1) that is not below the hull's sandbox: a second bwrap of this test
  if [[ "$1" = after ]]; then kill -KILL "$SG_DECOY" 2>/dev/null; wait "$SG_DECOY" 2>/dev/null; return 0; fi
  mkdir -m 700 "$CASE/decoy" || exit 2
  bwrap --ro-bind / / --dev /dev --proc /proc --bind "$CASE/decoy" "$CASE/decoy" --unshare-pid --die-with-parent --new-session -- \
    bash -c 'trap "echo hit > \"$1/hit\"; exit 0" HUP TERM INT; echo up > "$1/ready"; while :; do sleep 0.2; done' _ "$CASE/decoy" >/dev/null 2>&1 </dev/null &
  SG_DECOY=$!
  sg_marker_wait "$CASE/decoy/ready" up 100 || bad "SG9: the decoy did not start"
}
sg_case_SG9() { # N5: a foreign process with the NSpid pattern of the command is never signalled
  sg_gate_rh SG9 || return 0
  sg_trap_run "SG9b TERM with a look-alike outside the command tree" TERM TERM 143 "$SG_DEFAULTS" sg_decoy_run
}
sg_decoy_run() { # hook: before = start the decoy; after = judge it, then stop it by its own pid
  if [[ "$1" = before ]]; then sg_decoy before; return 0; fi
  local alive=1; kill -0 "$SG_DECOY" 2>/dev/null && alive=0
  check "SG9 the look-alike outside the command tree got no signal: marker empty, still running" "$([[ ! -e "$CASE/decoy/hit" && "$alive" -eq 0 ]]; echo $?)" "hit: $(cat "$CASE/decoy/hit" 2>/dev/null) alive=$alive"
  sg_decoy after
}
sg_case_SG10() { # decision 6: a nohup hull ignores HUP (not forwarded), a TERM still reaches the command
  sg_gate_rh SG10 || return 0
  rh_case sg10; sg_stage
  sg_hull "$SG_NOHUP" bg "$CASE/wt" -- bash ./payload-sigsuite.sh trap HUP,TERM m 42
  if ! sg_marker_wait "$CASE/wt/m" started 150; then bad "SG10: the payload never started" "err: $(head -c 300 "$CASE/err")"; sg_abort; return 0; fi
  kill -HUP "$SG_PID"; sleep 1
  check "SG10 a nohup hull: a HUP to the hull is ignored: the marker still says started, the hull still runs" "$([[ "$(cat "$CASE/wt/m")" = started ]] && kill -0 "$SG_PID" 2>/dev/null; echo $?)" "marker: $(cat "$CASE/wt/m")"
  kill -TERM "$SG_PID"
  sg_marker_wait "$CASE/wt/m" "got TERM" 20; SG_GOT=$?
  sg_reap 20
  check "SG10 a nohup hull: a TERM is still forwarded (marker 'got TERM')" "$SG_GOT" "marker: $(cat "$CASE/wt/m")"
  check_rc "SG10 a nohup hull: the hull exits 143" 143
}

# ---------- unit cases: a fake proc root, a recording kill, fake pids ----------
SG_ZEROS="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0"   # fields 5 to 21 of /proc/<pid>/stat
# sg_fp <pid> <ppid> <nspid words> <state letter> <start time>: one fake process below SG_ROOT (status and stat), pid recorded for SGU15
sg_fp() {
  local d="$SG_ROOT/$1" ns=${3// /$'\t'}
  mkdir -p "$d" || exit 2
  printf 'Name:\tfake\nState:\t%s (x)\nTgid:\t%s\nPid:\t%s\nPPid:\t%s\nNSpid:\t%s\nNSsid:\t1\n' "$4" "$1" "$1" "$2" "$ns" > "$d/status" || exit 2
  printf '%s (%s) %s %s %s %s 0\n' "$1" "$SG_COMM" "$4" "$2" "$SG_ZEROS" "$5" > "$d/stat" || exit 2   # field 2 holds a space (and in SGU17 a ")"): a parser must cut at the last ") "
  SG_PIDS+=("$1")
}
sg_tree_ok() { sg_fp "$SG_CHILD" 4200900 "$SG_CHILD" S 100; sg_fp 4200001 "$SG_CHILD" "4200001 1" S 101; sg_fp 4200002 4200001 "4200002 2" S 102; }
sg_ucase() { mk_workdir CASE "sgu-$1"; mkdir -p "$CASE/proc" || exit 2; SG_ROOT="$CASE/proc"; : > "$CASE/kills"; }
# sg_unit <function>: runs it in a subshell with the hull sourced, the fake proc root and a `kill` that only records; status in SG_URC
sg_unit() {
  ( . "$SCRIPT" >/dev/null 2>&1 || exit 97
    OSBX_PROC_ROOT="$SG_ROOT"
    kill() { printf '%s\n' "$*" >> "$CASE/kills"; }
    "$1" ) >"$CASE/u.out" 2>"$CASE/u.err"
  SG_URC=$?
}
# sg_kills: what the recorder saw, signal names turned into numbers
sg_kills() { sed -e 's/^-SIG/-/;s/^-HUP /-1 /;s/^-INT /-2 /;s/^-KILL /-9 /;s/^-TERM /-15 /' "$CASE/kills"; }
# sg_expect <label> <expected kills, one per line>: the recorder holds exactly these lines and the function wrote nothing to stderr
sg_expect() {
  local want=$2
  check "$1" "$([[ "$(sg_kills)" == "$want" && ! -s "$CASE/u.err" ]]; echo $?)" "kills: $(sg_kills | tr '\n' ' ') (wanted: $(printf '%s' "$want" | tr '\n' ' ')) stderr: $(head -c 300 "$CASE/u.err")"
}
sg_fallback() { sg_expect "$1" "-15 $SG_CHILD"; }   # no valid target: only today's SIGTERM to the sandbox pid

sgf_fwd15() { osbx_fwd_signal 15 "$SG_CHILD"; }
sgf_fwd_all() { osbx_fwd_signal 1 "$SG_CHILD"; osbx_fwd_signal 2 "$SG_CHILD"; osbx_fwd_signal 15 "$SG_CHILD"; }
sgf_reuse_start() {
  eval "sg_orig_$(declare -f osbx_fwd_find)"
  osbx_fwd_find() { sg_orig_osbx_fwd_find "$@"; local rc=$?; sg_fp 4200002 4200001 "4200002 2" S 999; return $rc; }
  osbx_fwd_signal 15 "$SG_CHILD"
}
sgf_reuse_shape() {
  eval "sg_orig_$(declare -f osbx_fwd_find)"
  osbx_fwd_find() { sg_orig_osbx_fwd_find "$@"; local rc=$?; sg_fp 4200002 4200001 "4200002 5" S 102; return $rc; }
  osbx_fwd_signal 15 "$SG_CHILD"
}
sgf_twice() { OSBX_CHILD=$SG_CHILD; OSBX_KILL_GRACE_SECS=0; osbx_on_signal 15; osbx_on_signal 15; wait "$OSBX_KILLER"; }
sgf_deferred() { OSBX_CHILD=""; osbx_on_signal 15; }
sgf_order() { osbx_fwd_signal() { printf 'killer=%s\n' "${OSBX_KILLER:+set}" >> "$CASE/order"; }; OSBX_CHILD=$SG_CHILD; OSBX_KILL_GRACE_SECS=0; osbx_on_signal 15; wait "$OSBX_KILLER"; }
sgf_find() { osbx_fwd_find "$SG_CHILD"; }
sgf_probe() { kill -TERM "$SG_CHILD"; }

sg_case_SGU1() { # a valid tree: exactly one signal, to the command, none to the sandbox pid
  sg_gate SGU1 || return 0
  sg_ucase 1; sg_tree_ok; sg_unit sgf_fwd15
  sg_expect "SGU1 one match (sandbox pid -> reaper NSpid 1 -> command NSpid 2): the command alone gets the signal" "-15 4200002"
}
sg_case_SGU2() { # the same number goes through
  sg_gate SGU2 || return 0
  sg_ucase 2; sg_tree_ok; sg_unit sgf_fwd_all
  sg_expect "SGU2 HUP, INT and TERM are forwarded as the same signal number" "-1 4200002
-2 4200002
-15 4200002"
}
sg_case_SGU3() { sg_gate SGU3 || return 0; sg_ucase 3; sg_tree_ok; sg_fp 4200001 "$SG_CHILD" "4200001 7" S 101; sg_unit sgf_fwd15
  sg_fallback "SGU3 the parent's NSpid does not end in 1: no target, fallback to the sandbox pid, stderr empty"; }
sg_case_SGU3b() { sg_gate SGU3b || return 0; sg_ucase 31; sg_tree_ok; sg_fp 4200001 "$SG_CHILD" "1" S 101; sg_unit sgf_fwd15
  sg_fallback "SGU3b the reaper's NSpid has a single field (1): not bwrap's reaper, no target, fallback, stderr empty"; }
sg_case_SGU4() { sg_gate SGU4 || return 0; sg_ucase 4; sg_tree_ok; sg_fp 4200002 4200001 "2" S 102; sg_unit sgf_fwd15
  sg_fallback "SGU4 a single-field NSpid 2 is no target: fallback, stderr empty"; }
sg_case_SGU5() { # a look-alike tree whose parent chain never reaches the sandbox pid
  sg_gate SGU5 || return 0
  sg_ucase 5; sg_fp "$SG_CHILD" 4200900 "$SG_CHILD" S 100
  sg_fp 4200010 4200200 "4200010 1" S 110; sg_fp 4200011 4200010 "4200011 2" S 111
  sg_unit sgf_fwd15
  sg_fallback "SGU5 not a descendant of the sandbox pid: no target, fallback; the foreign pid is never signalled"
  check "SGU5 the foreign pid 4200011 never appears in the recorder" "$(! grep -q 4200011 "$CASE/kills"; echo $?)"
}
sg_case_SGU6() { # target -> reaper -> sandbox pid is the measured chain: one more level is no target; a bait under an orphan "reaper" never counts
  sg_gate SGU6 || return 0
  sg_ucase 6; sg_fp "$SG_CHILD" 4200900 "$SG_CHILD" S 100
  sg_fp 4200001 "$SG_CHILD" 4200001 S 101; sg_fp 4200004 4200001 "4200004 1" S 104; sg_fp 4200005 4200004 "4200005 2" S 105
  sg_unit sgf_fwd15
  sg_fallback "SGU6 the match is 3 levels below the sandbox pid (one level more than the measured chain): no target, fallback"
  sg_ucase 61; sg_tree_ok
  sg_fp 4200020 4200001 "4200020 1" S 120; sg_fp 4200021 4200020 "4200021 2" S 121   # an orphan with NSpid ...1 under the reaper (nested unshare), and a Y with NSpid ...2 under it
  sg_unit sgf_fwd15
  sg_expect "SGU6b a bait Y under an orphan X (NSpid ...1) under the reaper does not count: the real command alone gets the signal" "-15 4200002"
  sg_ucase 62; sg_fp "$SG_CHILD" 4200900 "$SG_CHILD" S 100; sg_fp 4200001 "$SG_CHILD" "4200001 1" S 101
  sg_fp 4200020 4200001 "4200020 1" S 120; sg_fp 4200021 4200020 "4200021 2" S 121
  sg_unit sgf_fwd15
  sg_fallback "SGU6c only the bait under the orphan exists (the command is gone): no target, fallback"
}
sg_case_SGU7() { # two candidates: no target
  sg_gate SGU7 || return 0
  sg_ucase 7; sg_tree_ok; sg_fp 4200011 "$SG_CHILD" "4200011 1" S 111; sg_fp 4200012 4200011 "4200012 2" S 112
  sg_unit sgf_fwd15
  sg_fallback "SGU7 two candidates below the sandbox pid: no target, fallback"
}
sg_case_SGU8() { sg_gate SGU8 || return 0; sg_ucase 8; sg_tree_ok; mkdir -p "$CASE/proc.gone" && mv "$SG_ROOT/4200002" "$CASE/proc.gone/" || exit 2; sg_unit sgf_fwd15
  sg_fallback "SGU8 the command is gone (no status file): fallback, stderr empty"; }
sg_case_SGU9() { sg_gate SGU9 || return 0; sg_ucase 9; sg_tree_ok; sg_fp 4200002 4200001 "4200002 2" Z 102; sg_unit sgf_fwd15
  sg_fallback "SGU9 the command is a zombie (State Z): no signal to it, fallback"; }
sg_case_SGU10() { # the pid is reused between the search and the kill
  sg_gate SGU10 || return 0
  sg_ucase 10; sg_tree_ok; sg_unit sgf_reuse_start
  sg_fallback "SGU10 another start time at the re-check (pid reused): no signal to that pid, fallback, stderr empty"
  sg_ucase 101; sg_tree_ok; sg_unit sgf_reuse_shape
  sg_fallback "SGU10b another NSpid at the re-check: no signal to that pid, fallback, stderr empty"
}
sg_case_SGU11() { sg_gate SGU11 || return 0; sg_ucase 11; sg_tree_ok; SG_ROOT="$CASE/no-such-proc"; sg_unit sgf_fwd15
  sg_fallback "SGU11 the proc root is unreadable: fallback, stderr empty"; }
sg_case_SGU12() { # a second signal: another forward, one killer only
  sg_gate SGU12 || return 0
  sg_ucase 12; sg_tree_ok; sg_unit sgf_twice
  check "SGU12 two signals: two forwards to the command, exactly one SIGKILL of the sandbox pid, nothing else" \
    "$([[ "$(sg_kills | grep -cx -- '-15 4200002')" -eq 2 && "$(sg_kills | grep -cx -- "-9 $SG_CHILD")" -eq 1 && "$(sg_kills | wc -l | tr -d ' ')" -eq 3 ]]; echo $?)" "kills: $(sg_kills | tr '\n' ' ') stderr: $(head -c 200 "$CASE/u.err")"
}
sg_case_SGU13() { # the deferred window: no sandbox pid yet: exit 128+N, nothing signalled (a control)
  sg_gate SGU13 || return 0
  sg_ucase 13; sg_tree_ok; sg_unit sgf_deferred
  check "SGU13 a signal before the sandbox pid exists: exit 143, no signal sent" "$([[ "$SG_URC" -eq 143 && ! -s "$CASE/kills" ]]; echo $?)" "rc=$SG_URC kills: $(sg_kills | tr '\n' ' ')"
}
sg_case_SGU16() { # the grace killer is started BEFORE the forward: its 10 s clock starts at the signal, not after the /proc scan
  sg_gate SGU16 || return 0
  sg_ucase 16; sg_unit sgf_order
  check "SGU16 osbx_on_signal starts the grace killer before it calls osbx_fwd_signal" "$([[ "$(cat "$CASE/order" 2>/dev/null)" = killer=set ]]; echo $?)" "order file: $(cat "$CASE/order" 2>/dev/null) stderr: $(head -c 200 "$CASE/u.err")"
}
sg_case_SGU17() { # a comm field holding a ")" must not shift the start time (field 22): the parse cuts at the LAST ") "
  sg_gate SGU17 || return 0
  sg_ucase 17; sg_tree_ok; SG_COMM="(a) b"; sg_fp 4200002 4200001 "4200002 2" S 102; SG_COMM="fake cmd"
  sg_unit sgf_find
  check "SGU17 comm '(a) b' in stat: the start time is still field 22 (find prints '4200002 102')" "$([[ "$(cat "$CASE/u.out")" = '4200002 102' ]]; echo $?)" "out: $(head -c 100 "$CASE/u.out") stderr: $(head -c 200 "$CASE/u.err")"
}
sg_case_SGU14() { # no environment variable steers the search
  sg_gate SGU14 || return 0
  sg_ucase 14
  check "SGU14 the proc root is a constant of the script: an environment value is overwritten when it is sourced" \
    "$([[ "$(OSBX_PROC_ROOT=/nonexistent bash -c '. "$1" >/dev/null 2>&1; printf %s "$OSBX_PROC_ROOT"' _ "$SCRIPT")" = /proc ]]; echo $?)"
}
sg_case_SGU15() { # the kit itself: every fake pid out of the kernel's range, the recorder catches a kill
  sg_gate SGU15 || return 0
  local p low=0
  for p in ${SG_PIDS[@]+"${SG_PIDS[@]}"}; do [[ "$p" -le "$SG_PID_MAX" ]] && low=$((low + 1)); done
  check "SGU15 every fake pid of the unit cases (${#SG_PIDS[@]} written) is above $SG_PID_MAX, so no call can reach a real process" "$([[ "$low" -eq 0 && "${#SG_PIDS[@]}" -gt 0 && "$SG_CHILD" -gt "$SG_PID_MAX" ]]; echo $?)" "low=$low"
  sg_ucase 15; sg_unit sgf_probe
  check "SGU15 the recording kill catches a call instead of sending it" "$([[ "$(sg_kills)" == "-15 $SG_CHILD" ]]; echo $?)" "kills: $(sg_kills | tr '\n' ' ')"
}

sg_run_all() {
  local c
  for c in SG1 SG2 SG3 SG4 SG5 SG6 SG7 SG8 SG9 SG10 SG11 SGU1 SGU2 SGU3 SGU3b SGU4 SGU5 SGU6 SGU7 SGU8 SGU9 SGU10 SGU11 SGU12 SGU13 SGU14 SGU15 SGU16 SGU17; do "sg_case_$c"; done
}
sg_run_all

# ---------- mutant arms: one change in a copy of the hull, the named case must go red ----------
sg_arms() {
  local pf='osbx_fwd_last "$OSBX_F_NSPID"'
  gm_mutant "a signal reset back to =INT,QUIT"           sg_case_SG1   SG1   'env --default-signal -- env -u RUST_SIGPIPE -- "$@")' 'env --default-signal=INT,QUIT -- "$@")'
  gm_mutant "a signal reset back to =INT,QUIT"           sg_case_SG2   SG2   'env --default-signal -- env -u RUST_SIGPIPE -- "$@")' 'env --default-signal=INT,QUIT -- "$@")'
  gm_mutant "b forward removed (SIGTERM to the sandbox pid)" sg_case_SG4 SG4 'osbx_fwd_signal "$1" "$OSBX_CHILD"' 'kill -TERM "$OSBX_CHILD" 2>/dev/null'
  gm_mutant "b forward removed (SIGTERM to the sandbox pid)" sg_case_SG5 SG5 'osbx_fwd_signal "$1" "$OSBX_CHILD"' 'kill -TERM "$OSBX_CHILD" 2>/dev/null'
  gm_mutant "c --as-pid-1 added"                         sg_case_SG7   SG7   '--unshare-pid --unshare-ipc' '--unshare-pid --as-pid-1 --unshare-ipc'
  gm_mutant "c --as-pid-1 added"                         sg_case_SG3   'SG3 the command dies by its own SIGTERM' '--unshare-pid --unshare-ipc' '--unshare-pid --as-pid-1 --unshare-ipc'
  gm_mutant "d the search takes NSpid last field 1"      sg_case_SG4   SG4   "$pf 2 2 || return 1" "$pf 2 1 || return 1"
  gm_mutant "d the search takes NSpid last field 1"      sg_case_SGU1  SGU1  "$pf 2 2 || return 1" "$pf 2 1 || return 1"
  gm_mutant "e re-check removed"                         sg_case_SGU10 "SGU10 another start" '&& osbx_fwd_recheck "$pid" "$start" "$child" 2>/dev/null; then' '; then'
  gm_mutant "f reaper-NSpid-ends-in-1 check removed"     sg_case_SGU3  SGU3  'osbx_fwd_last "$OSBX_F_NSPID" 2 1 || return 1' ':'
  gm_mutant "g at-least-two-NSpid-fields check removed"  sg_case_SGU4  SGU4  "$pf 2 2 || return 1" "$pf 1 2 || return 1"
  gm_mutant "h descendant restriction removed"           sg_case_SGU5  SGU5  '[ "$OSBX_F_PPID" = "$2" ]' 'true'
  gm_mutant "i zombie exclusion removed"                 sg_case_SGU9  SGU9  'Z|X|"") return 1' '"") return 1'
  gm_mutant "j fallback removed"                         sg_case_SGU8  SGU8  'kill -TERM "$child" 2>/dev/null' ':'
  gm_mutant "k exactly-one-candidate check removed"      sg_case_SGU7  SGU7  '[ "$n" = 1 ] || return 1' '[ "$n" -ge 1 ] || return 1'
  gm_mutant "l re-check without the start time"          sg_case_SGU10 "SGU10 another start" 'osbx_fwd_start "$1" && [ "$OSBX_F_START" = "$2" ]' 'osbx_fwd_start "$1"'
  gm_mutant "m re-check without the shape"               sg_case_SGU10 SGU10b 'osbx_fwd_shape "$1" "$3" && osbx_fwd_start "$1"' 'osbx_fwd_start "$1"'
  gm_mutant "n reaper's parent not the sandbox pid (chain depth)" sg_case_SGU6 "SGU6 the match is 3" '[ "$OSBX_F_PPID" = "$2" ]' 'true'
  gm_mutant "n reaper's parent not the sandbox pid (bait)" sg_case_SGU6 SGU6b '[ "$OSBX_F_PPID" = "$2" ]' 'true'
  gm_mutant "o reaper NSpid needs only one field"        sg_case_SGU3b SGU3b 'osbx_fwd_last "$OSBX_F_NSPID" 2 1 || return 1' 'osbx_fwd_last "$OSBX_F_NSPID" 1 1 || return 1'
  gm_mutant "p proc root taken from the environment"     sg_case_SGU14 SGU14 'OSBX_PROC_ROOT=/proc' 'OSBX_PROC_ROOT=${OSBX_PROC_ROOT:-/proc}'
  gm_mutant "q a second grace killer per signal"         sg_case_SGU12 SGU12 'if [ -z "$OSBX_KILLER" ]; then' 'if true; then'
  gm_mutant "s the forward before the grace killer again" sg_case_SGU16 SGU16 '    osbx_fwd_signal "$1" "$OSBX_CHILD"
' '' '  if [ -n "$OSBX_CHILD" ]; then
    if [ -z "$OSBX_KILLER" ]; then' '  if [ -n "$OSBX_CHILD" ]; then
    osbx_fwd_signal "$1" "$OSBX_CHILD"
    if [ -z "$OSBX_KILLER" ]; then'
  gm_mutant "t stat comm cut at the first \") \""        sg_case_SGU17 SGU17 '${line##*) }' '${line#*) }'
  gm_mutant "r the RUST_SIGPIPE strip removed"           sg_case_SG11  SG11  'env --default-signal -- env -u RUST_SIGPIPE -- "$@")' 'env --default-signal -- "$@")'
}
sg_arms

# ---------- gm_mutant and a case that skips itself under its id (CI runs the suite outside the hull: the signal cases SKIP) ----------
# A case skips as "SKIP  SGU99: ..." while the arm names a sub-case ("SGU99b") or a longer text ("SGU99 a long text"): that is a named SKIP, not a
# red arm that "did not go red". Red-making change: look the SKIP up by the whole $want again (harness.sh gm_mutant) -> GMS1, GMS2 (six arms of the
# signal cases went red in the CI of PR 243: SG3, SGU10 x2, SGU10b, SGU6, SGU6b).
gms_probe() { echo "SKIP  SGU99: signal case, runs only with A1_OUTER_SANDBOX=1"; }
gms_probe_partial() { echo "SKIP  SGU99 TMPDIR location: partial skip"; echo "PASS  SGU99b the case ran and passed under the mutant"; }
gms_probe_sibling() { echo "SKIP  SGU99 TMPDIR location: partial skip"; echo "PASS  SGU99h the fallback case passes under the mutant by design"; }
gms_probe_colon() { echo "SKIP  SGU99 TMPDIR location: partial skip"; echo "PASS  SGU99 the hull exits: 143 (exit 143)"; }
gms_probe_failsib() { echo "FAIL  SGU99h the sibling fails, the target does not run"; }
gms_probe_pass() { echo "PASS  SGU99b the case ran and passed under the mutant"; }
gms_arm() { # gms_arm <want> [probe fn]: runs gm_mutant on the probe in a subshell and prints its verdict line
  ( pass=0; fail=0; skip=0; GM_MUT_N=0
    gm_mutant "probe" "${2:-gms_probe}" "$1" 'OSBX_SD_EXPANDS=0   # 1 when' 'OSBX_SD_EXPANDS=0   # 1 when'
    echo "counts pass=$pass fail=$fail skip=$skip" ) 2>&1
}
gms_out="$(gms_arm 'SGU99b')"
check "GMS1 an arm naming a sub-case (SGU99b) of a case that skips as SGU99 counts as a named SKIP, not as a failure" "$([[ "$gms_out" = *"counts pass=0 fail=0 skip=1"* ]]; echo $?)" "$gms_out"
gms_out="$(gms_arm 'SGU99 a long text')"
check "GMS2 an arm naming a long text (SGU99 a long text) counts as a named SKIP, not as a failure" "$([[ "$gms_out" = *"counts pass=0 fail=0 skip=1"* ]]; echo $?)" "$gms_out"
gms_out="$(gms_arm 'SGU99b' gms_probe_partial)"
check "GMS3 a partial SKIP of the same id does not hide an arm whose case PASSED under the mutant (fail, not a named SKIP)" "$([[ "$gms_out" = *"counts pass=0 fail=1 skip=0"* ]]; echo $?)" "$gms_out"
gms_out="$(gms_arm 'SGU99b' gms_probe_pass)"
check "GMS4 an arm whose case only PASSED under the mutant still says 'did not go red'" "$([[ "$gms_out" = *"counts pass=0 fail=1 skip=0"* && "$gms_out" = *"passed under the mutant"* ]]; echo $?)" "$gms_out"
gms_out="$(gms_arm 'SGU99' gms_probe_sibling)"
check "GMS5 a sibling case that passes by design (SGU99h next to the partial SKIP of SGU99, the shape of SK1 and SK1h) does not count as the target passing" "$([[ "$gms_out" = *"counts pass=0 fail=0 skip=1"* ]]; echo $?)" "$gms_out"
gms_out="$(gms_arm 'SGU99 the hull exits' gms_probe_colon)"
check "GMS6 a PASS line whose id text is followed by a colon (the shape of SG3) still counts as the target passing" "$([[ "$gms_out" = *"counts pass=0 fail=1 skip=0"* && "$gms_out" = *"passed under the mutant"* ]]; echo $?)" "$gms_out"
gms_out="$(gms_arm 'SGU99' gms_probe_failsib)"
check "GMS7 a FAIL of a sibling (SGU99h) is not a red arm for SGU99" "$([[ "$gms_out" = *"counts pass=0 fail=1 skip=0"* && "$gms_out" != *"goes red"* ]]; echo $?)" "$gms_out"
