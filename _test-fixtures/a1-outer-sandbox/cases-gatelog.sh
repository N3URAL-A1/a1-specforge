#!/usr/bin/env bash
# Cases for the gate-log lock location of _shared/bin/outer-sandbox.sh (spec 037, FR-021): inside the sandbox
# A1_GATE_LOG_LOCK_DIR points at <run dir>/gate-log.lock.d (never pre-created), the whole common .git stays
# read-only, concurrent runs get separate lock dirs, --help names the known limit. Sourced by run-tests.sh.
#
# Red-making changes (each re-inserted into the script and proven red, see the wave report):
#   - do not pass A1_GATE_LOG_LOCK_DIR into the sandbox                 -> L1, L1b, L1c
#   - point it outside the run dir (for example into the common .git)   -> L1a
#   - mkdir the lock dir before the command starts                      -> L2
#   - bind the common .git read-write                                   -> L3, L3a
#   - one fixed lock dir for all runs                                   -> L5
#   - drop the known-limit sentence from --help                         -> L6

lock_of() { awk '$0=="--setenv"{getline n; getline v; if(n=="A1_GATE_LOG_LOCK_DIR")print v}' "$1"; }
home_of() { awk '$0=="--setenv"{getline n; getline v; if(n=="HOME")print v}' "$1"; }

case_start gl
OSBX_ENV=("A1_GATE_LOG_LOCK_DIR=/host/preset/lock.d")
run_osbx "$CASE/wt" -- env
A="$CASE/log/bwrap.main.argv"
HOME_IN="$(home_of "$A")"; RUN_IN="${HOME_IN%/home}"; LOCK="$(lock_of "$A")"
check_rc "L0 run printing its environment" 0
check "L1 argv: A1_GATE_LOG_LOCK_DIR is set by --setenv (once)" "$([[ -n "$LOCK" && "$(grep -c '^A1_GATE_LOG_LOCK_DIR$' "$A")" -eq 1 ]]; echo $?)"
check "L1a the lock dir is <run dir>/gate-log.lock.d, inside the mode-700 run dir" "$([[ "$LOCK" == "$RUN_IN/gate-log.lock.d" && "${RUN_IN%/*}" == "$CASE/base" ]]; echo $?)" "lock=$LOCK run=$RUN_IN"
check "L1b inside the command sees the same value" "$(grep -qx "A1_GATE_LOG_LOCK_DIR=$LOCK" "$CASE/out"; echo $?)" "$(grep A1_GATE "$CASE/out")"
check "L1c the caller's own A1_GATE_LOG_LOCK_DIR does not reach the sandbox" "$(! grep -q '/host/preset' "$A" "$CASE/out"; echo $?)"

# L2 no_precreated_lock_dir: while the command runs the lock path does not exist, its parent (the run dir) is writable
case_start gl-nopre
run_osbx "$CASE/wt" -- bash -c '[ -n "$A1_GATE_LOG_LOCK_DIR" ] && [ ! -e "$A1_GATE_LOG_LOCK_DIR" ] && [ ! -L "$A1_GATE_LOG_LOCK_DIR" ] && [ -w "$(dirname "$A1_GATE_LOG_LOCK_DIR")" ] && touch "$1"' _ "$CASE/marks/ok"
check_rc "L2 no_precreated_lock_dir: the lock path is absent, its parent writable, when the command starts" 0
check "L2a the marker proves the command ran its checks" "$([[ -e "$CASE/marks/ok" ]]; echo $?)"
check "L2b the lock dir is not left behind in the base dir" "$([[ "$(base_runs)" -eq 0 ]]; echo $?)"

# L3 common_git_readonly: the whole common .git is bound read-only, never read-write
case_start gl-ro
run_osbx "$CASE/wt" -- true
A="$CASE/log/bwrap.main.argv"
COMMON="$CASE/wt/.git"
check "L3 common_git_readonly: --ro-bind <common .git> <common .git>" "$(argv_seq "$A" --ro-bind "$COMMON" "$COMMON"; echo $?)"
check "L3a no read-write bind of the common .git or anything below it" "$(! awk '$0=="--bind"{getline s; if (index(s, c)==1) bad=1} END{exit bad?0:1}' c="$COMMON" "$A"; echo $?)" "binds: $(awk '$0=="--bind"{getline s; print s}' "$A" | tr '\n' ' ')"
check "L3b the lock dir lies outside the common .git" "$([[ "$(lock_of "$A")" != "$COMMON"* ]]; echo $?)"

# L5 concurrent_runs_separate_lock_dirs: two overlapping runs, two run dirs, two lock dirs
case_start gl-conc
mk="$CASE/marks"
waiter() { # waiter <me> <other>: record own lock dir and run dir, wait for the other run to start, then end
  echo "bash -c 'echo \"\$A1_GATE_LOG_LOCK_DIR\" > \"$mk/lock.$1\"; echo \"\$HOME\" > \"$mk/home.$1\"; touch \"$mk/up.$1\"; i=0; while [ ! -e \"$mk/up.$2\" ] && [ \$i -lt 100 ]; do sleep 0.1; i=\$((i+1)); done; [ -e \"$mk/up.$2\" ]'"
}
SPAWN_TAG=.a; spawn_osbx "$CASE/wt" -- bash -c "$(waiter a b)"; PID_A=$SPID
SPAWN_TAG=.b; spawn_osbx "$CASE/wt" -- bash -c "$(waiter b a)"; PID_B=$SPID
wait "$PID_A"; RC_A=$?; wait "$PID_B"; RC_B=$?
LA="$(cat "$mk/lock.a" 2>/dev/null)"; LB="$(cat "$mk/lock.b" 2>/dev/null)"
check "L5 concurrent_runs_separate_lock_dirs: both runs overlapped and ended 0" "$([[ $RC_A -eq 0 && $RC_B -eq 0 ]]; echo $?)" "rc a=$RC_A b=$RC_B"
check "L5a the two lock dirs differ" "$([[ -n "$LA" && -n "$LB" && "$LA" != "$LB" ]]; echo $?)" "a=$LA b=$LB"
check "L5b each lock dir lies in its own run dir (two different run dirs)" "$([[ "$(dirname "$LA")" != "$(dirname "$LB")" && "$(dirname "$LA")" == "$(dirname "$(cat "$mk/home.a")")" && "$(dirname "$LB")" == "$(dirname "$(cat "$mk/home.b")")" ]]; echo $?)"
check "L5c both run dirs are gone afterwards" "$([[ "$(base_runs)" -eq 0 ]]; echo $?)"

# L6 --help names the known limit
case_start gl-help
run_osbx --help
check "L6 --help states the known limit: no exclusion against a writer outside the sandbox on the same worktree log" "$(tr '\n' ' ' < "$CASE/out" | tr -s ' ' | grep -qi 'does not exclude a writer outside the sandbox'; echo $?)"
check "L6a --help names A1_GATE_LOG_LOCK_DIR" "$(grep -q 'A1_GATE_LOG_LOCK_DIR' "$CASE/out"; echo $?)"
