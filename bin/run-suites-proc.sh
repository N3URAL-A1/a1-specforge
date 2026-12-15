#!/usr/bin/env bash
# bin/run-suites-proc.sh — process side of the fixture-suite runner (spec 026). Sourced by
# bin/run-suites.sh; defines functions and globals only, nothing runs at source time.
#
# Holds the worker pool (slots, process groups), the per-machine lock (rs_lock_*) and the signal part
# (rs_on_signal). rs_default_workers (part 02 sources it) and rs_is_posint stay pure.
#
# Portability: Bash 3.2 and GNU. Indexed arrays only, no `wait -n`, no `setsid`, no associative arrays.
# Never `pkill`/`killall`: only process groups this runner started are signalled.

# The deletion guard (spec 046): every removal below goes through the shell twin, found by the real location of this file.
# A missing twin makes the source fail with 2 before anything is defined that could delete.
RS_RMG="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." 2>/dev/null && pwd -P)/_shared/bin/rm-guard.sh"
[ -f "$RS_RMG" ] || { echo "run-suites: the deletion guard $RS_RMG is missing; refusing to run" >&2; return 2; }
# shellcheck disable=SC1090
. "$RS_RMG" || return 2

RS_WORKER_MIN=1
RS_WORKER_MAX=6
RS_WORKER_RESERVE=2
RS_CORES_FALLBACK=2
RS_POLL_INTERVAL=0.2
RS_KILL_GRACE_TICKS=50   # x 0.1 s between SIGTERM and SIGKILL of a worker group
RS_LEFTOVER_GRACE_TICKS=20   # x 0.1 s a finished suite's helpers get to end on their own before the first SIGTERM

# Worker slots (parallel indexed arrays, index = slot).
RS_N_SLOTS=0
RS_RUNNING=0
RS_SLOT_PID=()
RS_SLOT_ID=()
RS_SLOT_START=()
RS_SLOT_LOG=()
RS_SLOT_DIR=()
RS_SLOT_TIMED=()
RS_LAST_PGID=""
RS_LOCK_WAIT_MS=0        # --lock-wait: ceiling for waiting on a held runner lock (0 = refuse at once)
RS_SUITE_TIMEOUT_S=""    # --suite-timeout-ms as ceil seconds; empty = no watchdog
RS_LOCK_WAITED_MS=0
RS_LOCK_T0=0
RS_LOCK_DEADLINE=0

# Wire contract (spec 027 slice 3): option state and check states written into the --json-out file.
RS_JSON_OUT=""
RS_GROUPS_FILE=""
RS_CHECK_RECON="not_selected"
RS_CHECK_LEARN="not_selected"
RS_CHECK_PHASES="not_selected"

# rs_set_check <recon|learn|phases> <state> — records one post-check state for the --json-out file.
rs_set_check() {
  case "$1" in
    recon) RS_CHECK_RECON="$2" ;;
    learn) RS_CHECK_LEARN="$2" ;;
    phases) RS_CHECK_PHASES="$2" ;;
  esac
}

# rs_check_json_out <path> — empty is fine. Else: absolute, not existing (not even as a symlink), and the
# parent is a directory owned by the user and not group- or world-writable. Prints the reason, returns 1.
rs_check_json_out() {
  local f="${1:-}" parent
  [ -n "$f" ] || return 0
  case "$f" in /*) ;; *) echo "run-suites: --json-out must be an absolute path: $f" >&2; return 1 ;; esac
  if [ -e "$f" ] || [ -L "$f" ]; then echo "run-suites: --json-out target already exists: $f" >&2; return 1; fi
  parent="$(dirname "$f")"
  if [ ! -d "$parent" ] || [ -L "$parent" ] || [ ! -O "$parent" ]; then
    echo "run-suites: --json-out parent is not a directory owned by the current user: $parent" >&2; return 1
  fi
  if [ -n "$(find "$parent" -maxdepth 0 \( -perm -020 -o -perm -002 \) 2>/dev/null)" ]; then
    echo "run-suites: --json-out parent is group- or world-writable: $parent" >&2; return 1
  fi
  return 0
}

# rs_check_groups_file <path> — empty is fine. Else: not combined with --check-groups, absolute, a regular
# file, not a symlink. Prints the reason, returns 1.
rs_check_groups_file() {
  local f="${1:-}"
  [ -n "$f" ] || return 0
  if [ "${RS_CHECK_GROUPS:-0}" -eq 1 ]; then echo "run-suites: --groups-file cannot be combined with --check-groups" >&2; return 1; fi
  case "$f" in /*) ;; *) echo "run-suites: --groups-file must be an absolute path: $f" >&2; return 1 ;; esac
  if [ -L "$f" ] || [ ! -f "$f" ]; then echo "run-suites: --groups-file is not a regular file (or is a symlink): $f" >&2; return 1; fi
  return 0
}

# rs_is_posint <value> — 0 when value is a decimal integer >= 1 with at most 4 digits.
rs_is_posint() {
  case "${1:-}" in ''|*[!0-9]*) return 1 ;; esac
  [ "${#1}" -le 4 ] || return 1
  [ "$((10#$1))" -ge 1 ]
}

# rs_is_ms <value> <max> — 0 when value is a decimal integer 0..max with at most 8 digits.
rs_is_ms() {
  case "${1:-}" in ''|*[!0-9]*) return 1 ;; esac
  [ "${#1}" -le 8 ] && [ "$((10#$1))" -le "$2" ]
}

# rs_parse_ms <value> <min> <max> [div] — prints ceil(value/div) (div default 1); 1 = invalid or below min.
rs_parse_ms() {
  rs_is_ms "$1" "$3" && [ "$((10#$1))" -ge "$2" ] || return 1
  printf '%s\n' "$(( (10#$1 + ${4:-1} - 1) / ${4:-1} ))"
}

# rs_now_ms — wall clock in ms from node (no date +%N: BSD date lacks it).
rs_now_ms() { node -e 'process.stdout.write(String(Date.now()))'; }

# rs_default_workers <getconf-out> <sysctl-out> — pure. Online cores minus 2, clamped 1..6;
# getconf first, then sysctl, then 2 cores.
rs_default_workers() {
  local g="${1:-}" s="${2:-}" cores="$RS_CORES_FALLBACK" n
  if rs_is_posint "$g"; then cores=$((10#$g))
  elif rs_is_posint "$s"; then cores=$((10#$s)); fi
  n=$((cores - RS_WORKER_RESERVE))
  [ "$n" -ge "$RS_WORKER_MIN" ] || n="$RS_WORKER_MIN"
  [ "$n" -le "$RS_WORKER_MAX" ] || n="$RS_WORKER_MAX"
  printf '%s\n' "$n"
}

# rs_slots_reset <width> — empty pool of <width> slots.
rs_slots_reset() {
  local i=0
  RS_N_SLOTS="$1"
  RS_RUNNING=0
  while [ "$i" -lt "$RS_N_SLOTS" ]; do
    RS_SLOT_PID[$i]=""; RS_SLOT_ID[$i]=""; RS_SLOT_START[$i]=0; RS_SLOT_LOG[$i]=""; RS_SLOT_DIR[$i]=""; RS_SLOT_TIMED[$i]=""
    i=$((i + 1))
  done
}

# rs_spawn_worker <identity> <logfile> <home> <vault> — starts the suite in its own process group
# (job control in the subshell, no setsid) under the isolation environment. Sets RS_LAST_PGID
# (the group leader's pid, from $!); it cannot print it, because a command substitution would make
# the worker a child of a subshell and `wait` could no longer collect its status.
rs_spawn_worker() {
  local id="$1" log="$2" home="$3" vault="$4" drop_real="-u A1_SUITE_REAL_VAULT" vl=()
  # D12: without an outer verify token a worker gets its own verify lock dir under the slot dir.
  if [ -z "${A1_VERIFY_LOCK_TOKEN:-}" ]; then vl=("A1_VERIFY_LOCK_DIR=${home%/home}/vlock"); fi   # an array: one argument even when TMPDIR holds a space
  # Only the runner's own fixture reads the outer vault path (real-store guard, part 09); no other suite sees it.
  case "$id" in a1-suite-runner/run-tests.sh) drop_real="" ;; esac
  set -m
  # shellcheck disable=SC2086
  ( cd "$RS_ROOT" && exec env -u A1_VAULT_WRITER_HOST $drop_real A1_HOST_ID=leak A1_VAULT_ROOT="$vault" HOME="$home" ${vl[@]+"${vl[@]}"} \
      bash "_test-fixtures/$id" </dev/null >"$log" 2>&1 ) &
  RS_LAST_PGID=$!
  set +m
}

# rs_free_slot — prints the index of a free slot (empty output when none).
rs_free_slot() {
  local i=0
  while [ "$i" -lt "$RS_N_SLOTS" ]; do
    if [ -z "${RS_SLOT_PID[$i]:-}" ]; then printf '%s\n' "$i"; return 0; fi
    i=$((i + 1))
  done
  return 1
}

# rs_group_gone <pgid> — true when no process of the group is left.
rs_group_gone() { ! kill -0 -- "-$1" 2>/dev/null; }

# rs_drain_group <pgid> — a suite is done only when its whole process group is gone. SIGTERM the group,
# poll (bounded), SIGKILL what is left, poll again. 0 = the group was already empty, 1 = members were
# running and are gone now, 2 = members survived the SIGKILL. Only a group this runner (or, for the takeover,
# a dead run of it) started is ever signalled.
rs_drain_group() {
  local pgid="$1" tick=0
  rs_group_gone "$pgid" && return 0
  kill -TERM -- "-$pgid" 2>/dev/null
  while [ "$tick" -lt "$RS_KILL_GRACE_TICKS" ]; do
    rs_group_gone "$pgid" && return 1
    sleep 0.1
    tick=$((tick + 1))
  done
  kill -KILL -- "-$pgid" 2>/dev/null
  tick=0
  while [ "$tick" -lt "$RS_KILL_GRACE_TICKS" ]; do
    rs_group_gone "$pgid" && return 1
    sleep 0.1
    tick=$((tick + 1))
  done
  return 2
}

# rs_grace_group <pgid> — polls (bounded, RS_LEFTOVER_GRACE_TICKS) until the group is empty, so a helper that
# finishes right after its suite (a watchdog sleep) is not counted as a leftover.
rs_grace_group() {
  local tick=0
  while [ "$tick" -lt "$RS_LEFTOVER_GRACE_TICKS" ]; do
    rs_group_gone "$1" && return 0
    sleep 0.1
    tick=$((tick + 1))
  done
  return 1
}

# rs_reap — collects every finished worker: kill -0 polling on the group leader, `wait <pid>` for the
# status, a grace period (rs_grace_group), then rs_drain_group so grandchildren that outlive the leader end before the leak check and the
# slot-dir removal. Calls rs_on_suite_done <slot> <rc> <left> (defined by the entry script; left = 0 when
# the group emptied within the grace period, 1 = leftovers were ended, 2 = some survived SIGKILL). Sets RS_REAPED.
rs_reap() {
  local i=0 pid rc left
  RS_REAPED=0
  while [ "$i" -lt "$RS_N_SLOTS" ]; do
    pid="${RS_SLOT_PID[$i]:-}"
    if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then
      wait "$pid"; rc=$?
      left=0
      RS_LEFT_COUNT=0
      if ! rs_grace_group "$pid"; then
        RS_LEFT_COUNT="$(ps -eo pgid= 2>/dev/null | awk -v g="$pid" '$1 == g' | grep -c '')"
        rs_drain_group "$pid"; left=$?
      fi
      RS_SLOT_PID[$i]=""
      RS_RUNNING=$((RS_RUNNING - 1))
      RS_REAPED=$((RS_REAPED + 1))
      rs_lock_pgids_sync
      rs_on_suite_done "$i" "$rc" "$left"
    fi
    i=$((i + 1))
  done
}

# rs_watchdog — per-suite time limit (RS_SUITE_TIMEOUT_S, wall clock via SECONDS): SIGTERM to the whole
# group at the limit (slot marked timed), SIGKILL at limit + 5 s. Only groups recorded from `$!`.
rs_watchdog() {
  local i=0 pid age
  [ -n "$RS_SUITE_TIMEOUT_S" ] || return 0
  while [ "$i" -lt "$RS_N_SLOTS" ]; do
    pid="${RS_SLOT_PID[$i]:-}"
    if [ -n "$pid" ]; then
      age=$((SECONDS - ${RS_SLOT_START[$i]}))
      if [ "$age" -ge "$RS_SUITE_TIMEOUT_S" ] && [ -z "${RS_SLOT_TIMED[$i]:-}" ]; then
        RS_SLOT_TIMED[$i]=1; kill -TERM -- "-$pid" 2>/dev/null
      fi
      if [ "$age" -ge $((RS_SUITE_TIMEOUT_S + 5)) ]; then kill -KILL -- "-$pid" 2>/dev/null; fi
    fi
    i=$((i + 1))
  done
}

# rs_wait_any — one polling step: watchdog, reap, and sleep a tick when nothing finished.
rs_wait_any() {
  rs_watchdog
  rs_reap
  if [ "$RS_REAPED" -eq 0 ] && [ "$RS_RUNNING" -gt 0 ]; then sleep "$RS_POLL_INTERVAL"; fi
}

# rs_leader_settle <pid> — reaps a worker leader that already ended (a zombie still answers kill -0).
rs_leader_settle() {
  local st
  st="$(ps -o stat= -p "$1" 2>/dev/null)"
  case "$st" in Z*) wait "$1" 2>/dev/null ;; esac
  return 0
}

# rs_kill_workers — SIGTERM every recorded worker process group (never a bare pid, so grandchildren
# go too), poll until the groups are empty, then SIGKILL stragglers. Only groups recorded from `$!`
# in a slot are signalled; a slot is cleared once its group is empty.
rs_kill_workers() {
  local i tick alive pid
  i=0
  while [ "$i" -lt "$RS_N_SLOTS" ]; do
    pid="${RS_SLOT_PID[$i]:-}"
    [ -n "$pid" ] && kill -TERM -- "-$pid" 2>/dev/null
    i=$((i + 1))
  done
  tick=0
  while [ "$tick" -lt "$RS_KILL_GRACE_TICKS" ]; do
    alive=0; i=0
    while [ "$i" -lt "$RS_N_SLOTS" ]; do
      pid="${RS_SLOT_PID[$i]:-}"
      if [ -n "$pid" ]; then
        rs_leader_settle "$pid"
        if rs_group_gone "$pid"; then RS_SLOT_PID[$i]=""; else alive=1; fi
      fi
      i=$((i + 1))
    done
    [ "$alive" -eq 0 ] && break
    sleep 0.1
    tick=$((tick + 1))
  done
  i=0
  while [ "$i" -lt "$RS_N_SLOTS" ]; do
    pid="${RS_SLOT_PID[$i]:-}"
    if [ -n "$pid" ]; then
      kill -KILL -- "-$pid" 2>/dev/null
      rs_leader_settle "$pid"
      RS_SLOT_PID[$i]=""
    fi
    i=$((i + 1))
  done
  RS_RUNNING=0
  rs_lock_pgids_sync
}

# rs_on_signal <INT|TERM> — stop the workers, exit 130/143 (the EXIT trap releases the lock).
rs_on_signal() {
  trap '' INT TERM
  echo "run-suites: $1 received, stopping workers" >&2
  rs_kill_workers
  case "$1" in INT) exit 130 ;; *) exit 143 ;; esac
}

# ---- per-machine lock (FR-008, FR-009, FR-026) ----
RS_LOCK_RUNNER_NAME="run-suites.sh"
RS_LOCK_INIT_BOUND=10      # seconds a lock directory without any pid entry still counts as being written
RS_LOCK_ATTEMPTS=8
RS_GUARD_TICKS=50         # x 0.1 s to wait for another takeover
RS_LOCK_DIR=""
RS_LOCK_HELD=0
RS_RUN_ID=""

# rs_lock_path — the fixed per-user path (never from the temp-dir variable); the seam overrides it.
rs_lock_path() { printf '%s\n' "${A1_SUITE_LOCK_DIR:-/tmp/a1-suite-runner-$(id -u)}"; }

# rs_lock_is_runner <pid> — alive AND its command line contains the runner name (PID reuse proof).
rs_lock_is_runner() {
  local cmd
  case "${1:-}" in ''|*[!0-9]*) return 1 ;; esac
  kill -0 "$1" 2>/dev/null || return 1
  cmd="$(ps -o command= -p "$1" 2>/dev/null)"
  case "$cmd" in *"$RS_LOCK_RUNNER_NAME"*) return 0 ;; esac
  return 1
}

# rs_mkdir_excl <dir> — exclusive create: 0 only when this call created the directory, 1 when it already exists
# (EEXIST: contention), 3 for any other failure (read-only parent, no space, node unusable: retrying cannot help,
# callers refuse instead of looping). The lock and its guard are mutexes, so the create must be one atomic
# step: node's mkdirSync is a plain mkdir(2) (EEXIST is atomic), while an external mkdir may check first and
# create after (uutils coreutils does), which lets two runners both "win". node is already required by the
# runner (rs_dir_age). node reports EEXIST with its own exit code (17), so a node that fails by itself (exit 1,
# crash, missing) is never read as contention.
RS_EEXIST_RC=17
rs_mkdir_excl() {
  node -e 'try { require("fs").mkdirSync(process.argv[1]); }
    catch (e) { process.exit(e && e.code === "EEXIST" ? 17 : 3); }' "$1" 2>/dev/null
  case $? in 0) return 0 ;; "$RS_EEXIST_RC") return 1 ;; *) return 3 ;; esac
}

# rs_lock_file_line <file> — first line, at most 32 bytes. Only a regular file owned by the user and not a
# symlink is read, so a FIFO or a link swapped in cannot block or redirect the read.
rs_lock_file_line() {
  local v=""
  if [ -f "$1" ] && [ ! -L "$1" ] && [ -O "$1" ]; then v="$(head -c 32 "$1" 2>/dev/null | head -n 1)"; fi
  printf '%s\n' "$v"
}

# rs_dir_age <dir> — whole seconds since the directory's mtime (node, already required by the runner; stat flags
# differ between GNU and BSD); the bound itself when it cannot be read, so an unreadable mtime never holds a lock.
rs_dir_age() {
  local a
  a="$(node -e 'process.stdout.write(String(Math.floor((Date.now() - require("fs").statSync(process.argv[1]).mtimeMs) / 1000)))' "$1" 2>/dev/null)"
  case "$a" in ''|*[!0-9]*) a="$RS_LOCK_INIT_BOUND" ;; esac
  printf '%s\n' "$a"
}

# rs_lock_read_pid <lockdir> — the holder pid. A directory with no pid entry at all is a lock being written
# (mkdir comes before the pid file) and counts as held until its mtime is RS_LOCK_INIT_BOUND seconds old.
# A pid entry that exists but reads empty (link, FIFO, foreign owner, empty file) is not that and ends the wait.
rs_lock_read_pid() {
  local n=0 p="" max=0 age
  p="$(rs_lock_file_line "$1/pid")"
  if [ -z "$p" ] && [ ! -e "$1/pid" ] && [ ! -L "$1/pid" ]; then
    age="$(rs_dir_age "$1")"
    if [ "$age" -lt "$RS_LOCK_INIT_BOUND" ]; then max=$(( (RS_LOCK_INIT_BOUND - age) * 10 )); fi
  fi
  while [ -z "$p" ] && [ "$n" -lt "$max" ]; do
    [ -d "$1" ] || break   # the directory is gone (its owner finished): nothing left to wait for
    sleep 0.1
    n=$((n + 1))
    p="$(rs_lock_file_line "$1/pid")"
    if [ -e "$1/pid" ] || [ -L "$1/pid" ]; then break; fi
  done
  printf '%s\n' "$p"
}

# rs_pid_publish <dir> — writes this process's pid into <dir>/pid through a per-process temp name (atomic rename).
rs_pid_publish() {
  printf '%s\n' "$$" > "$1/pid.tmp.$$" || return 1
  mv "$1/pid.tmp.$$" "$1/pid"
}

# rs_lock_write <lockdir> — run id and runner first, the pid last (atomic rename; temp name per process).
rs_lock_write() {
  printf '%s\n' "$RS_RUN_ID" > "$1/run_id" || return 1
  printf '%s\n' "$RS_BIN_DIR/$RS_LOCK_RUNNER_NAME" > "$1/runner" || return 1
  rs_pid_publish "$1"
}

# rs_rm_below <root> <dir> <name-pattern>: rm -rf of <dir>, only when ALL hold: <dir> resolves (cd -P) strictly below <root>; its
# name matches <name-pattern> (a case pattern, e.g. a1-affected-*); it is no symlink; neither <root> nor <dir> is empty, "/",
# /home, /Users, /root, the account home (getent, macOS dscl; HOME only when both give nothing) or a directory above it; ".." is resolved
# before the check. A refusal prints one line on stderr and removes nothing. Bash 3.2 clean.
rs_rm_below() {
  local root="$1" p="$2" pat="$3" r t h h1 h2
  [ -n "$p" ] && [ -e "$p" ] || return 0
  if [ -z "$root" ] || [ -z "$pat" ] || [ -L "$p" ] || [ ! -d "$p" ]; then echo "run-suites: refusing to remove $p" >&2; return 0; fi
  r="$(cd "$root" 2>/dev/null && pwd -P)"; t="$(cd "$p" 2>/dev/null && pwd -P)"
  if [ -z "$r" ] || [ -z "$t" ]; then echo "run-suites: refusing to remove $p" >&2; return 0; fi
  case "$r" in /|/home|/Users|/root) echo "run-suites: refusing to remove $p (root $r is protected)" >&2; return 0 ;; esac
  case "$t" in /|/home|/Users|/root) echo "run-suites: refusing to remove $p (protected path)" >&2; return 0 ;; esac
  case "${t##*/}" in $pat) ;; *) echo "run-suites: refusing to remove $p (name does not match $pat)" >&2; return 0 ;; esac
  case "$t/" in "$r"/?*) ;; *) echo "run-suites: refusing to remove $p (not below $r)" >&2; return 0 ;; esac
  h1="$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6)"
  h2="$(dscl . -read "/Users/$(id -un)" NFSHomeDirectory 2>/dev/null | sed -n 's/^NFSHomeDirectory:[[:space:]]*//p' | head -n 1)"
  [ -n "$h1$h2" ] || h1="${HOME:-}"   # only when the account database gives nothing; a fake HOME below a temp dir is fine
  for h in "$h1" "$h2"; do
    [ -n "$h" ] || continue
    h="$(cd "$h" 2>/dev/null && pwd -P)" || continue
    case "$h/" in "$t"/*|"$r"/*) echo "run-suites: refusing to remove $p (home or above, or under a protected root)" >&2; return 0 ;; esac
  done
  a1_rm_guard_check "$t" "$r" || return 1   # the twin first: a refused target never reaches the chmod below
  find -P "$t" -xdev -type d -exec chmod u+rwx -- {} + 2>/dev/null || true   # read-only trees (a suite's own chmod) must still go; no link is followed, no mount point is crossed
  a1_rm_guard_tree "$t" "$r"
}

# rs_lock_dir_ok <dir> — a lock directory holds only lock files: never "/", the home (HOME or the account database) or a
# directory above it, and nothing that holds other entries (so a decoy "pid" or "runner" in an ordinary directory is never removed).
rs_lock_dir_ok() {
  local t h
  t="$(cd "$1" 2>/dev/null && pwd -P)" || return 1
  [ -n "$t" ] && [ "$t" != "/" ] || return 1
  for h in "${HOME:-}" "$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6)"; do
    [ -n "$h" ] || continue
    h="$(cd "$h" 2>/dev/null && pwd -P)" || continue
    case "$h/" in "$t"/*) return 1 ;; esac
  done
  [ -z "$(find "$t" -mindepth 1 -maxdepth 1 ! -name pid ! -name 'pid.tmp' ! -name 'pid.tmp.*' ! -name run_id ! -name runner ! -name pgids ! -name 'pgids.tmp' ! -name 'pgids.tmp.*' 2>/dev/null)" ]
}

# rs_rmdir_below <dir>: removes the EMPTY directory <dir> through the twin; the root is the real path of its parent. A refusal of the
# twin stays visible on stderr (its FAIL rm-guard line); the plain failures of rmdir (not empty, already gone) stay quiet, as before.
rs_rmdir_below() {
  local p="${1%/*}" n="${1##*/}" r e
  [ -n "$p" ] || p="/"
  r="$(cd "$p" 2>/dev/null && pwd -P)" || return 1
  e="$(a1_rm_guard_dir "$r/$n" "$r" 2>&1)" && return 0
  case "$e" in *"FAIL rm-guard:"*) printf '%s\n' "$e" >&2 ;; esac
  return 1
}

# rs_lock_drop_dir <dir> [expected-pid] — removes a lock directory this runner moved aside or created (flat files only).
# With an expected pid the files go only while the pid file still holds it when they are about to be removed.
# With "-" they go only while there is still no usable pid (missing, empty, link, not a regular file, not ours):
# a guard that was re-created and published its pid since it was judged is left alone. Without any pid entry the
# directory must also still be RS_LOCK_INIT_BOUND old, measured from inside it, so a guard re-created (and still
# being written) between the judgement and the removal is not taken for the crashed one.
# Acts only on a user-owned non-symlink directory, re-checked from inside it: cd, then pwd -P must equal
# the parent's real path plus the name, and the files go by relative name.
rs_lock_drop_dir() {
  local d="$1" exp="${2:-}" parent real here f failed
  [ -n "$d" ] && [ -d "$d" ] && [ ! -L "$d" ] && [ -O "$d" ] || return 0
  rs_lock_dir_ok "$d" || return 0
  parent="${d%/*}"; [ -n "$parent" ] || parent="/"
  real="$(cd "$parent" 2>/dev/null && pwd -P)" || return 0
  [ "$real" = "/" ] && real=""
  ( cd "$d" 2>/dev/null && [ "$(pwd -P)" = "$real/${d##*/}" ] && [ -O . ] \
    && { [ -z "$exp" ] \
      || { [ "$exp" = "-" ] && { [ ! -s pid ] || [ -L pid ] || [ ! -f pid ] || [ ! -O pid ]; } \
        && { [ -e pid ] || [ -L pid ] || [ "$(rs_dir_age .)" -ge "$RS_LOCK_INIT_BOUND" ]; }; } \
      || [ "$(head -c 32 pid 2>/dev/null | head -n 1)" = "$exp" ]; } \
    && { here="$(pwd -P)"; failed=0
         for f in pid pid.tmp pid.tmp.* run_id runner pgids pgids.tmp pgids.tmp.*; do
           { [ -e "$f" ] || [ -L "$f" ]; } || continue   # an unmatched glob stays literal; a name that is gone is nothing to do
           a1_rm_guard_file "$here/$f" "$here" || failed=1   # every expanded name is checked on its own, the lock dir is the root
         done
         [ "$failed" = 0 ]; } ) || return 0
  [ -d "$d" ] && [ ! -L "$d" ] && [ -O "$d" ] || return 0
  rs_rmdir_below "$d" || true
}

# rs_lock_foreign <dir> — true when the directory holds anything but the lock files (pid, run_id, runner, pgids).
rs_lock_foreign() {
  [ -n "$(find "$1" -mindepth 1 -maxdepth 1 ! -name pid ! -name pid.tmp ! -name 'pid.tmp.*' ! -name run_id ! -name runner ! -name pgids ! -name pgids.tmp ! -name 'pgids.tmp.*' 2>/dev/null)" ]
}

# rs_guard_live <guarddir> — 0 when waiting for the guard can help: a running runner holds it, a pid-less guard is
# younger than the write bound (being written), or it is gone. 1 = looks stuck (nobody live owns it, yet it stays).
# The reads are not atomic: the guard can vanish while its age is read (an unreadable mtime reads as the bound), or
# a live runner can publish its pid after the empty read. So the verdict "stuck" is only given after the
# existence and the pid are checked once more, last. rs_guard_take additionally wants two identical ticks.
rs_guard_live() {
  local p
  [ -e "$1" ] || [ -L "$1" ] || return 0
  p="$(rs_lock_file_line "$1/pid")"
  rs_lock_is_runner "$p" && return 0
  if [ -z "$p" ] && [ ! -e "$1/pid" ] && [ ! -L "$1/pid" ] && [ -d "$1" ] \
    && [ "$(rs_dir_age "$1")" -lt "$RS_LOCK_INIT_BOUND" ]; then return 0; fi
  [ -e "$1" ] || [ -L "$1" ] || return 0
  rs_lock_is_runner "$(rs_lock_file_line "$1/pid")" && return 0
  return 1
}

# rs_guard_sig <guarddir> — identity of a guard for the two-tick check: inode of the directory, type and inode of
# the pid entry, and its first line. Two equal signatures 0.1 s apart mean the same, unchanged guard.
rs_guard_sig() {
  printf '%s|%s|%s\n' "$(ls -di "$1" 2>/dev/null)" "$(ls -dil "$1/pid" 2>/dev/null)" "$(rs_lock_file_line "$1/pid")"
}

# rs_guard_take <guarddir> — serialises takeovers: only one runner at a time may rename a lock away.
# A guard is judged like the lock: a symlink or a path not owned by the user is refused (never deleted);
# a user-owned guard whose owner is not a running runner (crash) is removed.
# 0 = guard is ours, 1 = refused or unusable (message on stderr; includes a guard that no live runner owns and
# that could not be removed: waiting cannot help), 2 = a live runner (or a guard still being written) held it for
# the whole wait.
rs_guard_take() {
  local g="$1" n=0 p mrc sig prev=""
  while [ "$n" -lt "$RS_GUARD_TICKS" ]; do
    rs_mkdir_excl "$g"; mrc=$?
    if [ "$mrc" -eq 0 ]; then rs_pid_publish "$g" && return 0; rs_lock_drop_dir "$g"; return 1; fi
    if [ "$mrc" -ne 1 ]; then echo "run-suites: cannot create the takeover guard $g" >&2; return 1; fi
    if [ -L "$g" ]; then echo "run-suites: takeover guard $g is a symbolic link; refusing to use it" >&2; return 1; fi
    if [ ! -e "$g" ]; then sleep 0.1; n=$((n + 1)); continue; fi   # it vanished since the failed create: free, retry
    if [ ! -d "$g" ] || [ ! -O "$g" ]; then
      echo "run-suites: takeover guard $g is not a directory owned by the current user; refusing to use it" >&2; return 1
    fi
    if rs_lock_foreign "$g"; then echo "run-suites: takeover guard $g holds foreign files; refusing to use it" >&2; return 1; fi
    p="$(rs_lock_read_pid "$g")"
    if ! rs_lock_is_runner "$p"; then
      if [ -n "$p" ]; then
        rs_lock_drop_dir "$g" "$p"
      elif [ -e "$g/pid" ] || [ -L "$g/pid" ]; then
        rs_lock_drop_dir "$g" -   # a pid entry that reads empty (link, FIFO, foreign, empty): not "being written"
      elif [ -d "$g" ] && [ "$(rs_dir_age "$g")" -ge "$RS_LOCK_INIT_BOUND" ]; then
        rs_lock_drop_dir "$g" -   # no pid entry and older than the write bound: a crashed owner
      fi
      if rs_guard_live "$g"; then
        prev=""
      else   # stuck only when the next tick sees the very same guard (inode, pid entry) and still no live owner
        sig="$(rs_guard_sig "$g")"
        if [ "$sig" = "$prev" ] && ! rs_guard_live "$g"; then
          echo "run-suites: takeover guard $g could not be removed; refusing to wait for it" >&2; return 1
        fi
        prev="$sig"
      fi
    else
      prev=""
    fi
    sleep 0.1
    n=$((n + 1))
  done
  return 2
}
# The pid read here must still be ours when the files are removed (re-read inside rs_lock_drop_dir).
rs_guard_drop() {
  local p
  p="$(rs_lock_file_line "$1/pid")"
  [ "$p" = "$$" ] && rs_lock_drop_dir "$1" "$p"
  return 0
}

# ---- worker groups of a run (MAJOR-2): recorded in the lock, ended by the next run's takeover ----
# rs_lock_pgids_sync — writes the live worker group ids into <lock>/pgids (one line, atomic rename).
rs_lock_pgids_sync() {
  local i=0 line="" pid
  [ "$RS_LOCK_HELD" -eq 1 ] && [ -n "$RS_LOCK_DIR" ] && [ -d "$RS_LOCK_DIR" ] || return 0
  while [ "$i" -lt "$RS_N_SLOTS" ]; do
    pid="${RS_SLOT_PID[$i]:-}"
    if [ -n "$pid" ]; then line="$line${line:+ }$pid"; fi
    i=$((i + 1))
  done
  if printf '%s\n' "$line" > "$RS_LOCK_DIR/pgids.tmp.$$" 2>/dev/null; then mv -f "$RS_LOCK_DIR/pgids.tmp.$$" "$RS_LOCK_DIR/pgids" 2>/dev/null; fi
  return 0
}

# rs_group_is_fixture <pgid> — true when a member of the group runs a command line with _test-fixtures/
# (a recorded group id can have been reused by an unrelated process group since).
rs_group_is_fixture() {
  ps -eo pgid=,command= 2>/dev/null | awk -v g="$1" '$1 == g && index($0, "_test-fixtures/") { f = 1 } END { exit f ? 0 : 1 }'
}

# rs_lock_reap_groups <lockdir> — before a stale lock is replaced: end every recorded worker group of the dead
# holder that still runs fixture commands (SIGTERM, bounded wait, SIGKILL). 0 = none left, 1 = one survived.
rs_lock_reap_groups() {
  local f="$1/pgids" line g ended=""
  if [ -f "$f" ] && [ ! -L "$f" ] && [ -O "$f" ]; then line="$(head -c 4096 "$f" 2>/dev/null | head -n 1)"; else line=""; fi
  for g in $line; do
    case "$g" in ''|*[!0-9]*) continue ;; esac
    [ "$g" -gt 1 ] || continue
    rs_group_gone "$g" && continue
    rs_group_is_fixture "$g" || continue
    rs_drain_group "$g"
    if [ "$?" -ge 2 ]; then echo "run-suites: worker group $g of the dead holder survived SIGKILL" >&2; return 1; fi
    ended="$ended${ended:+ }$g"
  done
  if [ -n "$ended" ]; then echo "run-suites: ended worker group(s) $ended left by the dead holder"; fi
  return 0
}

# rs_lock_restore <moved> <lock> — puts a lock directory that was moved aside by mistake back (the judged lock was
# replaced by another runner's live lock): the path is claimed exclusively and the files go back one by one, the
# pid last. All or nothing: when any file cannot be moved, the files already moved go back to the copy and the
# claimed directory is removed, so a lock never shows pgids without its pid (a later takeover would reap a live
# runner's groups). A path someone else took meanwhile is not overwritten. 0 = restored; 1 = the complete copy
# stays where it is (the caller reports it).
rs_lock_restore() {
  local f g moved=""
  rs_mkdir_excl "$2" || return 1
  for f in run_id runner pgids pid; do
    [ -f "$1/$f" ] && [ ! -L "$1/$f" ] || continue
    if mv "$1/$f" "$2/$f" 2>/dev/null; then
      moved="$moved $f"
    else
      for g in $moved; do mv "$2/$g" "$1/$g" 2>/dev/null || true; done
      rs_rmdir_below "$2" || true
      return 1
    fi
  done
  rs_lock_drop_dir "$1"
}

# rs_lock_takeover <lockdir> <attempt> — under the takeover guard: re-judge, end the dead holder's worker groups
# while the lock still occupies the path (a runner starting meanwhile finds a lock and the guard, so it is refused
# or waits; it can never start a suite beside the old workers), then rename the directory away, verify what was
# moved, mkdir, write. 0 = held, 1 = try again, 2 = refused (guard unusable, foreign, group survived), 3 = held by a
# running runner, 4 = the takeover guard is held by a running runner (message on stderr; the caller waits under
# --lock-wait, and with --lock-wait 0 gives up). The judgement was made on the path and the rename can still
# pick up a different lock, so the pid and run id are compared with the judged holder before the reap and again
# on the moved copy before it is deleted. The only open window is rename -> mkdir (a few forks and one node
# start): a runner arriving there creates the lock first, and this takeover then gets 1 from mkdir and returns
# 1; the acquire loop re-judges that lock (a live runner is refused, nothing runs twice).
# Known limit: a lock directory whose creator stalls for more than RS_LOCK_INIT_BOUND seconds between its mkdir and
# the publication of its pid looks like a crashed writer and is taken over; closing that needs a build-then-rename
# lock (create the files in a private directory, rename it onto the path), which is not done here.
rs_lock_takeover() {
  local lock="$1" stale holder run mvd took=0 grc left
  if [ "$RS_LOCK_WAIT_MS" -gt 0 ]; then   # a guard wait never outlasts the --lock-wait deadline
    left=$(( (RS_LOCK_DEADLINE - $(rs_now_ms)) / 100 ))
    [ "$left" -ge 1 ] || left=1
    # A cap of 1 tick cannot reach the two-tick refusal in rs_guard_take; such a wait ends through rc 4 and the
    # "lock wait exceeded" message (bounded by the deadline, harmless).
    # local on purpose: rs_guard_take reads RS_GUARD_TICKS dynamically, so the shortened wait applies to it only
    [ "$left" -lt "$RS_GUARD_TICKS" ] && local RS_GUARD_TICKS="$left"
  fi
  rs_guard_take "$lock.takeover"; grc=$?
  if [ "$grc" -ne 0 ]; then
    if [ "$grc" -eq 2 ] && [ "$RS_LOCK_WAIT_MS" -gt 0 ]; then return 4; fi
    echo "run-suites: could not take the takeover guard for $lock" >&2
    return 2
  fi
  if [ -d "$lock" ] && [ ! -L "$lock" ]; then
    if [ ! -O "$lock" ] || rs_lock_foreign "$lock"; then
      rs_guard_drop "$lock.takeover"
      echo "run-suites: $lock is not a lock directory of this user (foreign owner or files); refusing to replace it" >&2
      return 2
    fi
    holder="$(rs_lock_read_pid "$lock")"; run="$(rs_lock_file_line "$lock/run_id")"
    if rs_lock_is_runner "$holder"; then
      rs_guard_drop "$lock.takeover"
      return 3   # held by a running runner; the caller words the refusal or waits
    fi
    if [ "$(rs_lock_file_line "$lock/pid")" != "$holder" ] || [ "$(rs_lock_file_line "$lock/run_id")" != "$run" ]; then
      rs_guard_drop "$lock.takeover"
      return 1   # the lock changed since it was judged: judge it again
    fi
    # pgids only ever exist next to a pid, so a lock without a readable pid has none to reap.
    if [ -n "$holder" ] && ! rs_lock_reap_groups "$lock"; then
      rs_guard_drop "$lock.takeover"
      echo "run-suites: a worker group of the dead holder of $lock is still running; no suite started" >&2
      return 2
    fi
    stale="$(mktemp -d "$lock.stale.XXXXXX" 2>/dev/null)"
    if [ -z "$stale" ] || [ ! -d "$stale" ]; then
      rs_guard_drop "$lock.takeover"
      echo "run-suites: cannot create a private directory next to the lock $lock" >&2
      return 2
    fi
    mvd="$stale/old"
    if mv "$lock" "$mvd" 2>/dev/null; then
      if [ "$(rs_lock_file_line "$mvd/pid")" != "$holder" ] || [ "$(rs_lock_file_line "$mvd/run_id")" != "$run" ]; then
        # Not the lock that was judged: leave it alone (no delete) and give it back.
        rs_lock_restore "$mvd" "$lock" || echo "run-suites: the lock at $lock changed during the takeover and could not be put back; its files are in $mvd" >&2
        rs_lock_drop_dir "$stale"
        rs_guard_drop "$lock.takeover"
        return 1
      fi
      rs_lock_drop_dir "$mvd"
      took=1
    fi
    rs_lock_drop_dir "$stale"
  fi
  if rs_mkdir_excl "$lock" && rs_lock_write "$lock" 2>/dev/null; then
    RS_LOCK_DIR="$lock"; RS_LOCK_HELD=1; rs_guard_drop "$lock.takeover"
    if [ "$took" -eq 1 ]; then echo "run-suites: took over a stale lock at $lock (holder PID ${holder:-unknown} is not a running runner)"; fi
    return 0
  fi
  rs_guard_drop "$lock.takeover"
  return 1
}

# rs_lock_waited — measured wait for our own lock in ms (D21 a), 0 without a wait.
rs_lock_waited() {
  RS_LOCK_WAITED_MS=0
  if [ "$RS_LOCK_WAIT_MS" -gt 0 ]; then RS_LOCK_WAITED_MS=$(( $(rs_now_ms) - RS_LOCK_T0 )); fi
}

# rs_lock_busy <lock> <holder> <run> — a running runner holds the lock. 0 = wait (and retry), 2 = give up
# (message on stderr). Without --lock-wait: the plain refusal; with it: wait until RS_LOCK_DEADLINE.
rs_lock_busy() {
  if [ "$RS_LOCK_WAIT_MS" -le 0 ]; then
    echo "run-suites: another run holds the lock $1 (holder PID $2, run $3); no suite started" >&2; return 2
  fi
  if [ "$(rs_now_ms)" -ge "$RS_LOCK_DEADLINE" ]; then
    echo "run-suites: lock wait of $RS_LOCK_WAIT_MS ms exceeded; another run holds the lock $1 (holder PID $2, run $3); no suite started" >&2; return 2
  fi
  if [ -z "${RS_LOCK_ANNOUNCED:-}" ]; then
    RS_LOCK_ANNOUNCED=1; echo "lock: waiting up to $RS_LOCK_WAIT_MS ms for holder PID ${2:-unknown}"
  fi
  sleep 0.5
}

# rs_lock_acquire — 0 = held. 2 = refused or unusable (message on stderr). A fresh path is taken with
# one atomic mkdir. An existing lock counts as held only when its PID is alive AND is the runner;
# otherwise it is stale and rs_lock_takeover replaces it.
rs_lock_acquire() {
  local lock holder run attempt=0 rc mrc
  lock="$(rs_lock_path)"
  case "$lock" in
    /*) [ -d "${lock%/*}/" ] || { echo "run-suites: the parent directory of the lock path $lock does not exist" >&2; return 2; } ;;
    *) echo "run-suites: the lock path $lock is not absolute (A1_SUITE_LOCK_DIR must be an absolute path)" >&2; return 2 ;;
  esac
  [ -n "${RS_RUN_ID:-}" ] || RS_RUN_ID="$(date +%Y%m%d-%H%M%S)-$$"
  RS_LOCK_WAITED_MS=0
  if [ "$RS_LOCK_WAIT_MS" -gt 0 ]; then RS_LOCK_T0="$(rs_now_ms)"; RS_LOCK_DEADLINE=$((RS_LOCK_T0 + RS_LOCK_WAIT_MS)); fi
  while [ "$attempt" -lt "$RS_LOCK_ATTEMPTS" ]; do
    attempt=$((attempt + 1))
    if [ -L "$lock" ]; then
      echo "run-suites: lock path $lock is a symbolic link; refusing to use it" >&2; return 2
    fi
    rs_mkdir_excl "$lock"; mrc=$?
    if [ "$mrc" -eq 0 ]; then
      if rs_lock_write "$lock" 2>/dev/null; then RS_LOCK_DIR="$lock"; RS_LOCK_HELD=1; rs_lock_waited; return 0; fi
      continue   # never delete here: the path may already hold another runner's lock
    fi
    if [ "$mrc" -ne 1 ]; then   # not "it exists": the create itself failed, a retry cannot help
      echo "run-suites: cannot create the lock directory $lock" >&2; return 2
    fi
    # The holder released between the failed create and this check: the path is free, try again (one attempt used).
    if [ ! -e "$lock" ] && [ ! -L "$lock" ]; then continue; fi
    if [ ! -d "$lock" ]; then
      echo "run-suites: cannot create the lock directory $lock" >&2; return 2
    fi
    if [ ! -O "$lock" ]; then
      echo "run-suites: lock $lock is not owned by the current user; refusing to use it" >&2; return 2
    fi
    holder="$(rs_lock_read_pid "$lock")"; run="$(rs_lock_file_line "$lock/run_id")"
    if rs_lock_is_runner "$holder"; then
      rs_lock_busy "$lock" "$holder" "$run" || return 2
      attempt=$((attempt - 1)); continue
    fi
    rs_lock_takeover "$lock" "$attempt"; rc=$?
    if [ "$rc" -eq 3 ]; then
      holder="$(rs_lock_read_pid "$lock")"; run="$(rs_lock_file_line "$lock/run_id")"
      rs_lock_busy "$lock" "$holder" "$run" || return 2
      attempt=$((attempt - 1)); continue
    fi
    if [ "$rc" -eq 4 ]; then   # a running runner holds the takeover guard: busy, like a held lock
      # the holder named is the guard's, read without waiting
      rs_lock_busy "$lock.takeover" "$(rs_lock_file_line "$lock.takeover/pid")" "takeover-guard" || return 2
      attempt=$((attempt - 1)); continue
    fi
    [ "$rc" -eq 1 ] || { [ "$rc" -ne 0 ] || rs_lock_waited; return "$rc"; }
  done
  echo "run-suites: could not take the lock $lock after $RS_LOCK_ATTEMPTS attempts" >&2
  return 2
}

# rs_lock_release — EXIT path: stop workers still recorded (normal exit has none), then remove the
# lock only while it is still ours (pid and run id match).
rs_lock_release() {
  local lock="$RS_LOCK_DIR"
  if [ "${RS_RUNNING:-0}" -gt 0 ]; then rs_kill_workers; fi
  [ "$RS_LOCK_HELD" -eq 1 ] || return 0
  RS_LOCK_HELD=0
  [ -n "$lock" ] && [ -d "$lock" ] && [ ! -L "$lock" ] || return 0
  [ "$(rs_lock_file_line "$lock/run_id")" = "$RS_RUN_ID" ] || return 0
  [ "$(rs_lock_file_line "$lock/pid")" = "$$" ] || return 0
  rs_lock_drop_dir "$lock"
  return 0
}
