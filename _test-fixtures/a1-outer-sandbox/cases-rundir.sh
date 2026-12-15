#!/usr/bin/env bash
# Cases for the run dir, the guarded removal and the exit codes of _shared/bin/outer-sandbox.sh
# (FR-015, FR-016, FR-017, FR-018, FR-025). Sourced by run-tests.sh.
#
# Red-making changes (each re-inserted into the script and proven red, see the wave report):
#   - drop the marker-file test in osbx_rm_run_dir          -> G7 (and G6 when the name check goes too)
#   - drop the "directly below the base dir" test           -> G6, G8, G9
#   - drop the HOME / ancestor-of-HOME test                 -> G5a, G5b
#   - drop the symlink refusal                              -> G10
#   - remove the EXIT/signal cleanup trap                   -> R1..R6 (run dir left behind)
#   - exit with the command's status instead of 96 on a refused removal -> R7

# ---------- FR-025: inert without arguments ----------
case_start usage
run_osbx
check_rc "U1 no arguments: usage, exit 97" 97
check "U1b usage text on stderr, no run dir, base not populated" "$([[ "$(base_runs)" -eq 0 ]] && grep -qi 'usage' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
run_osbx "$CASE/wt" --
check_rc "U2 worktree but no command after --: exit 97" 97
check "U2b no run dir" "$([[ "$(base_runs)" -eq 0 ]]; echo $?)"
run_osbx "$CASE/wt" touch "$CASE/marks/u3"
check_rc "U3 command without -- separator: exit 97" 97
check "U3b command did not run, no run dir, stubs untouched" "$([[ ! -e "$CASE/marks/u3" && "$(base_runs)" -eq 0 && ! -e "$CASE/log/bwrap.main.argv" ]]; echo $?)"

# ---------- FR-018 + FR-017: exit codes and cleanup on every way out ----------
case_start passthrough
run_osbx "$CASE/wt" -- bash -c 'exit 0'
check_rc "R1 normal end passes exit 0" 0
check "R1b run dir removed after a normal end" "$([[ "$(base_runs)" -eq 0 ]]; echo $?)" "left: $(ls -A "$CASE/base" 2>/dev/null)"
run_osbx "$CASE/wt" -- bash -c 'exit 7'
check_rc "R2 failing command: its exit code 7 comes through" 7
check "R2b run dir removed after a failing command" "$([[ "$(base_runs)" -eq 0 ]]; echo $?)" "left: $(ls -A "$CASE/base" 2>/dev/null)"
run_osbx "$CASE/wt" -- bash -c 'exit 96'
check_rc "R2c a command that itself exits 96 is passed through unchanged" 96
check "R2d (R2c) leaves nothing and reports no leftover" "$([[ "$(base_runs)" -eq 0 ]] && ! grep -q 'LEFTOVER' "$CASE/err"; echo $?)"

case_start timecap
OSBX_ENV=(STUB_SYSD_MODE=timecap STUB_CAP_SECS=1)
run_osbx "$CASE/wt" -- sleep 30
check_rc "R3 time-cap kill (stub systemd-run kills the payload): exit 137 passes through" 137
check "R3b run dir removed after a time-cap kill" "$([[ "$(base_runs)" -eq 0 ]]; echo $?)" "left: $(ls -A "$CASE/base" 2>/dev/null)"

# signal cases: the script gets the signal while the command runs
sig_case() { # sig_case <label> <SIGNAME> <expected rc>
  local label=$1 sig=$2 want=$3 pidf ready i alive
  case_start "sig-$sig"
  pidf="$CASE/marks/pid"; ready="$CASE/marks/ready"
  spawn_osbx "$CASE/wt" -- bash -c 'echo $$ > "$1"; echo up > "$2"; exec sleep 60' _ "$pidf" "$ready"
  if ! wait_file "$ready" 100; then bad "$label: command never started" "err: $(cat "$CASE/err")"; kill -KILL "$SPID" 2>/dev/null; return; fi
  [[ "$(base_runs)" -eq 1 ]] || bad "$label: expected one run dir while the command runs, found $(base_runs)"
  kill -s "$sig" "$SPID"
  wait "$SPID"; RC=$?
  check_rc "$label: exit code 128+signal" "$want"
  check "$label: run dir removed after $sig" "$([[ "$(base_runs)" -eq 0 ]]; echo $?)" "left: $(ls -A "$CASE/base" 2>/dev/null)"
  i=0; alive=0
  while [[ $i -lt 30 ]]; do kill -0 "$(cat "$pidf")" 2>/dev/null && alive=1 || { alive=0; break; }; sleep 0.1; i=$((i + 1)); done
  check "$label: the wrapped command is gone after $sig" "$alive"
  [[ "$alive" -ne 0 ]] && kill -KILL "$(cat "$pidf")" 2>/dev/null
}
sig_case "R4 cleanup_on_sigterm" TERM 143
sig_case "R5 cleanup_on_sigint" INT 130
sig_case "R6 cleanup_on_sighup" HUP 129

# a refused removal is reported, never forced (marker deleted by the command), exit code 96
case_start refused
run_osbx "$CASE/wt" -- bash -c 'rm -f "$(dirname "$HOME")/meta/.a1-outer-run"'
check_rc "R7 cleanup_refused_reported: exit 96 although the command succeeded" 96
left="$(ls -A "$CASE/base" | grep '^run\.' | head -1)"
check "R7b the refused run dir is left in place" "$([[ -n "$left" && -d "$CASE/base/$left" ]]; echo $?)" "base: $(ls -A "$CASE/base" 2>/dev/null)"
check "R7c stderr reports the leftover path and the reason" "$(grep -q "LEFTOVER" "$CASE/err" && grep -q "$CASE/base/$left" "$CASE/err" && grep -q 'marker' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
run_osbx "$CASE/wt" -- bash -c 'rm -f "$(dirname "$HOME")/meta/.a1-outer-run"; exit 5'
check_rc "R7d a refused removal wins over the command's own failure code" 96
check "R7e stderr names the command's exit code 5" "$(grep -q 'exit status was 5' "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"

# ---------- FR-016: the run dir ----------
case_start rundir
run_osbx "$CASE/wt" -- bash -c 'r="$(dirname "$HOME")"; { perl -e '"'"'@s = stat($ARGV[0]); printf("%o %d\n", $s[2] & 07777, $s[4])'"'"' "$r"; dirname "$r"; basename "$r"; ls -A "$r"; } > "$1"' _ "$CASE/marks/info"
info=(); while IFS= read -r l; do info+=("$l"); done < "$CASE/marks/info" 2>/dev/null
check_rc "D0 run for the run-dir probe" 0
check "D1 run dir has mode 700 and the caller as owner while the command runs" "$([[ "${info[0]:-}" == "700 $(id -u)" ]]; echo $?)" "got: ${info[0]:-<none>}"
check "D2 run dir sits directly below the base dir" "$([[ "${info[1]:-}" == "$CASE/base" ]]; echo $?)" "parent: ${info[1]:-<none>}"
check "D3 run dir name is run.XXXXXX" "$([[ "${info[2]:-}" =~ ^run\.[A-Za-z0-9]{6}$ ]]; echo $?)" "name: ${info[2]:-<none>}"
check "D4 HOME and TMPDIR exist inside the run dir (home, tmp)" "$([[ "${info[*]:3}" == *home* && "${info[*]:3}" == *tmp* ]]; echo $?)" "ls: ${info[*]:3}"
check "D5 the script created the base dir with mode 700" "$([[ ! -e "$CASE/base" ]] && echo 1 || { [[ "$("$REAL_STAT" -c %a "$CASE/base")" == 700 ]]; echo $?; })" "base mode: $("$REAL_STAT" -c %a "$CASE/base" 2>&1)"

# base dir checks: refused with 97, no run dir, nothing started
base_refused() { # base_refused <label> <reason regexp>
  check_rc "$1: exit 97" 97
  check "$1b: no run dir, stubs not called" "$([[ "$(base_runs)" -eq 0 && ! -e "$CASE/log/bwrap.main.argv" && ! -e "$CASE/marks/ran" ]]; echo $?)"
  check "$1c: stderr names the reason" "$(grep -Eqi "$2" "$CASE/err"; echo $?)" "err: $(cat "$CASE/err")"
}
case_start base-foreign
mkdir -m 700 "$CASE/base"
OSBX_ENV=("STUB_FOREIGN_PATH=$CASE/base")
run_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
base_refused "B1 base dir owned by someone else (stat reports another uid)" 'owner'
case_start base-gw
mkdir -m 700 "$CASE/base"; chmod 770 "$CASE/base"
run_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
base_refused "B2 group-writable base dir (770)" 'writable'
case_start base-ww
mkdir "$CASE/base"; chmod 777 "$CASE/base"
run_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
base_refused "B3 world-writable base dir (777)" 'writable'
case_start base-ok
mkdir "$CASE/base"; chmod 755 "$CASE/base"
run_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
check_rc "B4 base dir 755 owned by the caller is accepted" 0
case_start base-symlink
mkdir -m 700 "$CASE/real-base"; ln -s "$CASE/real-base" "$CASE/base"
run_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
base_refused "B5 base dir that is a symlink" 'symlink'
check "B5d nothing created behind the symlink" "$([[ -z "$(ls -A "$CASE/real-base")" ]]; echo $?)"
case_start base-relative
OSBX_ENV=("A1_OUTER_BASE=relative/base")
run_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
check_rc "B6 relative A1_OUTER_BASE is refused" 97
case_start base-system
OSBX_ENV=("A1_OUTER_BASE=/usr")
run_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
check_rc "B7 a system dir as base is refused" 97
check "B7b nothing started" "$([[ ! -e "$CASE/marks/ran" && ! -e "$CASE/log/bwrap.main.argv" && ! -e "$CASE/log/systemd.main.argv" ]]; echo $?)"

# worktree argument
case_start wt-bad
run_osbx "$CASE/missing" -- touch "$CASE/marks/ran"
check_rc "W1 nonexistent worktree: exit 97" 97
mkdir "$CASE/plain"
run_osbx "$CASE/plain" -- touch "$CASE/marks/ran"
check_rc "W2 directory that is not a git work tree: exit 97" 97
run_osbx / -- touch "$CASE/marks/ran"
check_rc "W3 worktree '/' is refused: exit 97" 97
check "W3b nothing started, no run dir" "$([[ ! -e "$CASE/marks/ran" && ! -e "$CASE/log/bwrap.main.argv" && "$(base_runs)" -eq 0 ]]; echo $?)"

# ---------- FR-015: what bwrap and systemd-run receive ----------
case_start argv
run_osbx "$CASE/wt" -- true
A="$CASE/log/bwrap.main.argv"; S="$CASE/log/systemd.main.argv"
check_rc "A0 run for the argv checks" 0
check "A1 systemd-run gets --user --scope" "$(grep -qx -- '--user' "$S" && grep -qx -- '--scope' "$S"; echo $?)" "argv: $(tr '\n' ' ' < "$S" 2>/dev/null)"
check "A2 bwrap root is read-only: --ro-bind / /" "$(argv_seq "$A" --ro-bind / /; echo $?)"
check "A3 tmpfs over /home" "$(argv_seq "$A" --tmpfs /home; echo $?)"
check "A4 tmpfs over /tmp" "$(argv_seq "$A" --tmpfs /tmp; echo $?)"
check "A5 tmpfs over /run" "$(argv_seq "$A" --tmpfs /run; echo $?)"
check "A6 --clearenv" "$(grep -qx -- '--clearenv' "$A"; echo $?)"
names="$(awk '$0=="--setenv"{getline n; print n}' "$A" | sort | tr '\n' ' ')"
check "A7 only allowlisted variables are set" "$([[ "$names" == "A1_GATE_LOG_LOCK_DIR A1_OUTER_SANDBOX A1_VAULT_ROOT HOME LANG PATH TMPDIR " ]]; echo $?)" "set: $names"
home_v="$(awk '$0=="--setenv"{getline n; getline v; if(n=="HOME")print v}' "$A")"
tmp_v="$(awk '$0=="--setenv"{getline n; getline v; if(n=="TMPDIR")print v}' "$A")"
if hull_tmp_below "$CASE"; then
  hull_tmp_skip "A8"
  check "A8 HOME lies in a run dir below the base (the TMPDIR location is the named SKIP above)" "$([[ "$home_v" == "$CASE/base/run."*/home ]]; echo $?)" "HOME=$home_v"
  check "A8h inside the outer hull TMPDIR is the run's own tmp dir (the measured fallback)" "$([[ "$tmp_v" == "${home_v%/home}/tmp" ]]; echo $?)" "HOME=$home_v TMPDIR=$tmp_v"
else check "A8 HOME lies in a run dir below the base, TMPDIR is the short fixed path (the run tmp dir bound a second time)" "$([[ "$home_v" == "$CASE/base/run."*/home && "$tmp_v" == "/var/tmp/o" ]]; echo $?)" "HOME=$home_v TMPDIR=$tmp_v"; fi
RUN_V="${home_v%/home}"
check "A9 only the run dir's home and tmp are bound writable (not the run dir itself), the worktree too" "$(argv_seq "$A" --bind "$RUN_V/home" "$RUN_V/home" && argv_seq "$A" --bind "$RUN_V/tmp" "$RUN_V/tmp" && argv_seq "$A" --bind "$CASE/wt" "$CASE/wt" && ! argv_seq "$A" --bind "$RUN_V" "$RUN_V"; echo $?)" "binds: $(awk '$0=="--bind"{getline s; print s}' "$A" | tr '\n' ' ')"
check "A9a nothing bound anywhere names the run dir's meta dir or the marker (the payload cannot reach them)" "$(! grep -q "$RUN_V/meta" "$A" && ! grep -q 'a1-outer-run' "$A"; echo $?)"
check "A10 the common .git is bound read-only" "$(argv_seq "$A" --ro-bind "$CASE/wt/.git" "$CASE/wt/.git"; echo $?)"
check "A11 the command comes after --, behind the list-less signal reset (env --default-signal -- env -u RUST_SIGPIPE --, spec 048)" "$(tail -9 "$A" | head -1 | grep -qx -- '--' && argv_seq "$A" -- env --default-signal -- env -u RUST_SIGPIPE -- true; echo $?)" "tail: $(tail -9 "$A" | tr '\n' ' ')"
check "A11b the stub bwrap argv has --unshare-pid and never --as-pid-1 (FR-003, spec 048)" "$(argv_seq "$A" --unshare-pid && ! grep -qx -- --as-pid-1 "$A"; echo $?)"

# ---------- concurrent runs: separate run dirs ----------
case_start concurrent
cmd_a='echo "$(dirname "$HOME")" > "$1"; i=0; while [ ! -s "$2" ] && [ $i -lt 100 ]; do sleep 0.1; i=$((i+1)); done; [ -s "$2" ]'
OSBX_ENV=()
SPAWN_TAG=.a spawn_osbx "$CASE/wt" -- bash -c "$cmd_a" _ "$CASE/marks/a" "$CASE/marks/b"; PA=$SPID
SPAWN_TAG=.b spawn_osbx "$CASE/wt" -- bash -c "$cmd_a" _ "$CASE/marks/b" "$CASE/marks/a"; PB=$SPID
wait "$PA"; rca=$?; wait "$PB"; rcb=$?
check "C1 two concurrent runs both succeed (each saw the other's run dir)" "$([[ "$rca" -eq 0 && "$rcb" -eq 0 ]]; echo $?)" "rc a=$rca b=$rcb"
check "C2 they used different run dirs" "$([[ -s "$CASE/marks/a" && -s "$CASE/marks/b" && "$(cat "$CASE/marks/a")" != "$(cat "$CASE/marks/b")" ]]; echo $?)"
check "C3 both run dirs are removed" "$([[ "$(base_runs)" -eq 0 ]]; echo $?)" "left: $(ls -A "$CASE/base" 2>/dev/null)"

# the marker lives in a meta dir that is never bound (review fix minor 3)
case_start meta
run_osbx "$CASE/wt" -- bash -c 'r="$(dirname "$HOME")"; ls -A "$r" > "$1"; [ -f "$r/meta/.a1-outer-run" ] && echo marker >> "$1"' _ "$CASE/marks/meta"
check "D6 while the command runs the marker is in <run dir>/meta, and the old place <run dir>/.a1-outer-run is not used" "$(grep -qx meta "$CASE/marks/meta" && grep -qx marker "$CASE/marks/meta" && ! grep -qx '.a1-outer-run' "$CASE/marks/meta"; echo $?)" "ls: $(cat "$CASE/marks/meta")"

# ---------- FR-017 guard: hostile removal targets (the function is sourced, the script is not run) ----------
# osbx_rm_run_dir TARGET removes only an owned dir that carries the marker, sits DIRECTLY below $OSBX_BASE,
# and is not a system dir, HOME or an ancestor of HOME. Every refusal: stderr reason, status 1, nothing removed.
case_start guard
GBASE="$CASE/gbase"; GHOME="$CASE/ghome"; mkdir -p "$GBASE" "$GHOME" "$CASE/outside"; chmod 700 "$GBASE"
GBASE="$(cd "$GBASE" && pwd -P)"
G_HOME="$GHOME"; G_BASE="$GBASE"
mkrun() { mkdir -p "$1/meta" && : > "$1/meta/.a1-outer-run" && : > "$1/keep"; }   # a run-dir lookalike with marker and a sentinel
# guard_check <label> <reason regexp> <target> <sentinel...>
guard_check() {
  local label=$1 want=$2 target=$3 err grc s alive=0
  shift 3
  err="$( ( HOME="$G_HOME"; . "$SCRIPT" || exit 70; OSBX_BASE="$G_BASE"; osbx_rm_run_dir "$target" ) 2>&1 >/dev/null )"; grc=$?
  for s in "$@"; do [[ -e "$s" ]] || alive=1; done
  if [[ "$grc" -ne 0 && "$grc" -ne 70 && "$alive" -eq 0 ]] && grep -Eqi "$want" <<<"$err"; then ok "$label refused ($want), nothing removed"
  else bad "$label: expected refusal matching '$want' with every sentinel intact" "status=$grc sentinels_lost=$alive" "err: $err"; fi
}

guard_check "G1 empty target" 'empty' "" "$GBASE"
mkrun "$GBASE/run.AAAAAA"
guard_check "G2 relative target" 'absolute' "run.AAAAAA" "$GBASE/run.AAAAAA/keep"
mkdir -p "$CASE/outside/run.BBBBBB"; mkrun "$CASE/outside/run.BBBBBB"
guard_check "G3 marker dir outside the base dir" 'directly below' "$CASE/outside/run.BBBBBB" "$CASE/outside/run.BBBBBB/keep"
mkdir -p "$GBASE/run.CCCCCC"; : > "$GBASE/run.CCCCCC/keep"
guard_check "G4 run-dir name below the base but no marker file" 'marker' "$GBASE/run.CCCCCC" "$GBASE/run.CCCCCC/keep"
mkrun "$GBASE/run.DDDDDD"
G_HOME="$GBASE/run.DDDDDD" guard_check "G5a target equal to HOME (marker, right place)" 'protected path \(HOME' "$GBASE/run.DDDDDD" "$GBASE/run.DDDDDD/keep"
mkrun "$GBASE/run.EEEEEE"; mkdir -p "$GBASE/run.EEEEEE/home"
G_HOME="$GBASE/run.EEEEEE/home" guard_check "G5b target is an ancestor of HOME (marker, right place)" 'protected path \(HOME' "$GBASE/run.EEEEEE" "$GBASE/run.EEEEEE/keep"
mkdir -p "$GBASE/run.FFFFFF/sub" "$GBASE/run.FFFFFF/meta"; : > "$GBASE/run.FFFFFF/meta/.a1-outer-run"; mkrun "$GBASE/run.FFFFFF/sub"
guard_check "G6 nested below a run dir (not directly below the base)" 'directly below' "$GBASE/run.FFFFFF/sub" "$GBASE/run.FFFFFF/sub/keep"
mkdir -p "$GBASE/other/meta"; : > "$GBASE/other/meta/.a1-outer-run"; : > "$GBASE/other/keep"
guard_check "G7 right place, marker, but not a run.XXXXXX name" 'name|run dir' "$GBASE/other" "$GBASE/other/keep"
mkdir -p "$GBASE/meta"; : > "$GBASE/meta/.a1-outer-run"; : > "$GBASE/keep"
guard_check "G8 the base dir itself (marker planted)" 'directly below|name|run dir|protected' "$GBASE" "$GBASE/keep" "$GBASE/meta/.a1-outer-run"
mkrun "$CASE/decoy"
ln -s "$CASE/decoy" "$GBASE/run.GGGGGG"
guard_check "G9 symlink named like a run dir pointing at a marker dir" 'symlink' "$GBASE/run.GGGGGG" "$CASE/decoy/keep"
mkrun "$GBASE/run.HHHHHH"; mkrun "$GBASE/run.IIIIII"
guard_check "G10 non-canonical path with .. reaching a valid run dir" 'canonical' "$GBASE/run.HHHHHH/../run.IIIIII" "$GBASE/run.IIIIII/keep" "$GBASE/run.HHHHHH/keep"
mkrun "$GBASE/run.JJJJJJ"
err="$( ( HOME="$GHOME"; . "$SCRIPT" || exit 70; OSBX_BASE=""; osbx_rm_run_dir "$GBASE/run.JJJJJJ" ) 2>&1 >/dev/null )"; grc=$?
check "G11 empty base dir value: refused, nothing removed" "$([[ "$grc" -ne 0 && "$grc" -ne 70 && -e "$GBASE/run.JJJJJJ/keep" ]]; echo $?)" "status=$grc err: $err"

# the positive case: removes a read-only tree with an inner symlink, never follows it
mkrun "$GBASE/run.KKKKKK"; mkdir -p "$GBASE/run.KKKKKK/ro/sub"; : > "$GBASE/run.KKKKKK/ro/sub/f"; chmod 555 "$GBASE/run.KKKKKK/ro/sub" "$GBASE/run.KKKKKK/ro"
mkdir -p "$CASE/victim"; : > "$CASE/victim/precious"; ln -s "$CASE/victim" "$GBASE/run.KKKKKK/link"
err="$( ( HOME="$GHOME"; . "$SCRIPT" || exit 70; OSBX_BASE="$GBASE"; osbx_rm_run_dir "$GBASE/run.KKKKKK" ) 2>&1 )"; grc=$?
check "G12 a valid run dir (read-only subtree, symlink inside) is removed" "$([[ "$grc" -eq 0 && ! -e "$GBASE/run.KKKKKK" ]]; echo $?)" "status=$grc err: $err"
check "G12b the symlink target outside the run dir survives" "$([[ -e "$CASE/victim/precious" ]]; echo $?)"
err="$( ( HOME="$GHOME"; . "$SCRIPT" || exit 70; OSBX_BASE="$GBASE"; osbx_rm_run_dir "$GBASE/run.GONE00" ) 2>&1 )"; grc=$?
check "G13 a run dir that is already gone is not an error" "$([[ "$grc" -eq 0 ]]; echo $?)" "status=$grc err: $err"

# system paths: only where the sandbox is measured (a failing guard would run rm on them)
if in_sandbox; then
  REALHOME="$(getent passwd "$(id -u)" | cut -d: -f6)"
  for hp in / /home /usr /var/tmp "$REALHOME" "$(dirname "$REALHOME")"; do
    [[ -n "$hp" ]] || continue
    guard_check "G14 hostile target '$hp'" 'protected path' "$hp" "/usr/bin/env" "$GBASE"
  done
else
  skp "G14 hostile system targets (/, /home, /usr, real HOME): not inside a measured sandbox"
fi

# ---------- guarded removal: nested mode-000 directories (review fix minor 2) ----------
# Red-making change: back to `find ... -exec chmod u+rwx {} +` (batched after the walk, never enters a 000 dir) -> G15.
case_start guard-000
G15BASE="$CASE/g15"; mkdir -p "$G15BASE"; chmod 700 "$G15BASE"; G15BASE="$(cd "$G15BASE" && pwd -P)"
mkdir -p "$G15BASE/run.LLLLLL/meta" "$G15BASE/run.LLLLLL/a/b/c"; : > "$G15BASE/run.LLLLLL/meta/.a1-outer-run"; : > "$G15BASE/run.LLLLLL/a/b/c/f"
chmod 000 "$G15BASE/run.LLLLLL/a/b/c" "$G15BASE/run.LLLLLL/a/b" "$G15BASE/run.LLLLLL/a"
err="$( ( HOME="$CASE/home"; . "$SCRIPT" || exit 70; OSBX_BASE="$G15BASE"; osbx_rm_run_dir "$G15BASE/run.LLLLLL" ) 2>&1 )"; grc=$?
check "G15 a run dir with three nested mode-000 directories is removed" "$([[ "$grc" -eq 0 && ! -e "$G15BASE/run.LLLLLL" ]]; echo $?)" "status=$grc err: $err"
chmod -R u+rwx "$G15BASE" 2>/dev/null

# ---------- signal windows (review fix minor 7) ----------
# A signal that arrives right after mktemp made the run dir but before the script's bookkeeping used to exit without a
# cleanup (the run dir stayed behind). The stub mktemp sends the signal to the script at exactly that point.
# Red-making change: drop the deferral (traps that exit at once) -> J1..J3 (run dir left behind).
for sg in TERM:143 INT:130 HUP:129; do
  sn=${sg%%:*}; want=${sg##*:}
  case_start "sigwin-$sn"
  OSBX_ENV=("STUB_MKTEMP_SIGNAL=$sn")
  spawn_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
  wait "$SPID"; RC=$?
  check_rc "J1 $sn right after the run dir was made: exit 128+signal" "$want"
  check "J2 $sn in that window: no run dir left behind, no LEFTOVER report" "$([[ "$(base_runs)" -eq 0 ]] && ! grep -q LEFTOVER "$CASE/err"; echo $?)" "left: $(ls -A "$CASE/base" 2>/dev/null) err: $(head -c 300 "$CASE/err")"
  check "J3 $sn in that window: the command never started" "$([[ ! -e "$CASE/marks/ran" && ! -e "$CASE/log/bwrap.main.argv" && ! -e "$CASE/log/systemd.main.argv" ]]; echo $?)"
done

# The stub finds the hull by what a process RUNS, not by a substring of its command line. A parent that only carries the
# name as an argument (a merge-check started with `--known-good-hull .../outer-sandbox.sh`) must not receive the signal:
# it did, and ended every full local merge-check of a hull PR with exit 143 after ~12 minutes (bug 2026-12-15-merge-check-hull-sigterm-143).
# Red-making change: back to the substring match in the stub mktemp (harness.sh) -> J4a (deterministic), J4b (timing dependent).
case_start sigwin-decoy
printf '%s\n' '#!/usr/bin/env bash' '"$@"; rc=$?; echo "$rc" > "${0%/*}/decoy-rc"; exit "$rc"' > "$CASE/decoy-outer-sandbox.sh"
OSBX_ENV=("STUB_MKTEMP_SIGNAL=TERM")
SPAWN_VIA=(bash "$CASE/decoy-outer-sandbox.sh")
spawn_osbx "$CASE/wt" -- touch "$CASE/marks/ran"
wait "$SPID"; RC=$?
SPAWN_VIA=()
check "J4a the decoy parent (name only as an argument) was not signalled: it reported the hull's exit 143" "$([[ "$(cat "$CASE/decoy-rc" 2>/dev/null)" = 143 ]]; echo $?)" "decoy-rc: $(cat "$CASE/decoy-rc" 2>/dev/null || echo missing) RC=$RC"
check "J4b the hull itself got the signal: no run dir left behind" "$([[ "$(base_runs)" -eq 0 ]]; echo $?)" "left: $(ls -A "$CASE/base" 2>/dev/null)"
check "J4c the hull itself got the signal: the command never started" "$([[ ! -e "$CASE/marks/ran" ]]; echo $?)"
