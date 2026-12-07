#!/usr/bin/env bash
# outer-sandbox.sh <worktree> -- <command...>
#
# Runs <command> inside bwrap (read-only root, tmpfs over /home, /tmp and /run, cleared environment) under a
# systemd user scope. Linux only (bwrap, systemd-run, GNU coreutils). Spec 037, FR-015..FR-025.
#
# The script owns one private run dir (mode 700, directly below its base dir) and removes it on every way out
# (normal end, failure, time-cap kill, SIGINT/SIGTERM/SIGHUP) with a guarded removal in the style of ai-harness
# testlib/safe-tmp.sh t_rm_tree. A removal the guard refuses is reported and never forced.
#
# Sourcing this file defines the functions only (the tests call osbx_rm_run_dir directly); it runs main
# only when executed.
#
# Exit codes: the command's own status; 97 setup failure; 99 no usable sandbox; 96 cleanup refused (the
# leftover run dir is named on stderr); 128+N when the script itself got signal N.

OSBX_MARKER=.a1-outer-run
OSBX_EXIT_CLEANUP=96
OSBX_EXIT_SETUP=97
OSBX_EXIT_NOSANDBOX=99
OSBX_KILL_GRACE_SECS=10

OSBX_BASE=""     # canonical base dir (set by osbx_main, read by the removal guard)
OSBX_RUN=""      # the run dir this process created and must remove
OSBX_CHILD=""    # pid of the running sandbox
OSBX_KILLER=""   # pid of the grace-period killer after a signal
OSBX_SIG=""      # number of the signal that reached this script

osbx_err() { echo "outer-sandbox: $*" >&2; }
osbx_canon() { realpath -m -- "$1" 2>/dev/null; }
osbx_passwd_home() { getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6; }

# 0 when $1 (canonical) is HOME (the environment's or the passwd entry's) or an ancestor of it.
osbx_home_or_above() {
  local p=$1 h
  for h in "${HOME:-}" "$(osbx_passwd_home)"; do
    [ -n "$h" ] || continue
    h=$(osbx_canon "$h"); [ -n "$h" ] || continue
    case "$h/" in "$p/"*) return 0;; esac
  done
  return 1
}

# 0 when $1 (canonical) must never be removed or used as a base; the reason is left in OSBX_WHY.
osbx_forbidden() {
  OSBX_WHY=""
  case "$1" in
    ""|/|/bin|/boot|/dev|/etc|/home|/lib|/lib32|/lib64|/media|/mnt|/opt|/proc|/root|/run|/sbin|/srv|/sys|/tmp|/usr|/var|/var/tmp|/var/lib|/var/log)
      OSBX_WHY="protected path"; return 0;;
  esac
  if osbx_home_or_above "$1"; then OSBX_WHY="protected path (HOME or an ancestor of HOME)"; return 0; fi
  return 1
}

osbx_refuse() { osbx_err "refusing to remove '$1': $2"; return 1; }

# osbx_rm_run_dir PATH: removes PATH only if it is a run dir this script could have made: absolute, not a
# symlink, canonical, not protected, directly below $OSBX_BASE, named run.XXXXXX, owned by the caller and
# carrying the marker file. Anything else: reason on stderr, return 1, nothing removed.
osbx_rm_run_dir() {
  local p=${1:-} c name parent
  [ -n "$p" ] || { osbx_refuse "" "empty path"; return 1; }
  case "$p" in /*) ;; *) osbx_refuse "$p" "not an absolute path"; return 1;; esac
  if [ -L "$p" ]; then osbx_refuse "$p" "it is a symlink"; return 1; fi
  c=$(osbx_canon "$p")
  [ -n "$c" ] || { osbx_refuse "$p" "cannot resolve it"; return 1; }
  if osbx_forbidden "$c"; then osbx_refuse "$p" "$OSBX_WHY"; return 1; fi
  [ "$c" = "$p" ] || { osbx_refuse "$p" "not canonical (resolves to '$c')"; return 1; }
  [ -n "$OSBX_BASE" ] || { osbx_refuse "$p" "no base dir is set"; return 1; }
  if osbx_forbidden "$OSBX_BASE"; then osbx_refuse "$p" "the base dir '$OSBX_BASE' is a $OSBX_WHY"; return 1; fi
  parent=${c%/*}; name=${c##*/}
  [ "$parent" = "$OSBX_BASE" ] || { osbx_refuse "$p" "not directly below the base dir '$OSBX_BASE'"; return 1; }
  case "$name" in
    run.??????) case "${name#run.}" in *[!A-Za-z0-9]*) osbx_refuse "$p" "name is not a run dir name"; return 1;; esac;;
    *) osbx_refuse "$p" "name is not a run dir name (run.XXXXXX)"; return 1;;
  esac
  [ -e "$c" ] || return 0
  [ -d "$c" ] || { osbx_refuse "$p" "not a directory"; return 1; }
  [ -f "$c/$OSBX_MARKER" ] || { osbx_refuse "$p" "no marker file ($OSBX_MARKER) in it"; return 1; }
  [ "$(stat -c %u -- "$c" 2>/dev/null)" = "$(id -u)" ] || { osbx_refuse "$p" "not owned by this user"; return 1; }
  # the sandboxed command may have made read-only or mode-000 dirs: restore access first (never follows symlinks)
  find "$c" -type d -exec chmod u+rwx {} + 2>/dev/null || true
  rm -rf --one-file-system -- "$c" || { osbx_err "removal of '$c' failed"; return 1; }
  [ ! -e "$c" ] || { osbx_err "'$c' is still there after removal"; return 1; }
  return 0
}

osbx_usage() {
  echo "Usage: outer-sandbox.sh <worktree> -- <command...>" >&2
  echo "       outer-sandbox.sh --help" >&2
}

# EXIT trap: remove the run dir, turn a refused removal into exit 96 (never silent, never forced).
osbx_on_exit() {
  local rc=$?
  trap - EXIT
  [ -z "$OSBX_KILLER" ] || kill "$OSBX_KILLER" 2>/dev/null
  if [ -n "$OSBX_RUN" ]; then
    if ! osbx_rm_run_dir "$OSBX_RUN"; then
      osbx_err "LEFTOVER run dir '$OSBX_RUN' was not removed; inspect it and remove it by hand (command exit status was $rc)"
      rc=$OSBX_EXIT_CLEANUP
    fi
  fi
  exit "$rc"
}

# Signal trap (HUP, INT, TERM): stop the sandbox and let the main flow run the cleanup. After the grace
# period a stubborn payload gets SIGKILL. Before the sandbox started: exit at once (the EXIT trap cleans up).
osbx_on_signal() {
  OSBX_SIG=$1
  if [ -n "$OSBX_CHILD" ]; then
    kill -TERM "$OSBX_CHILD" 2>/dev/null
    if [ -z "$OSBX_KILLER" ]; then
      ( sleep "$OSBX_KILL_GRACE_SECS"; kill -KILL "$OSBX_CHILD" 2>/dev/null ) >/dev/null 2>&1 </dev/null &
      OSBX_KILLER=$!
    fi
  else
    exit $((128 + $1))
  fi
}

# osbx_prepare_base: validates or creates the base dir; sets OSBX_BASE (canonical). Returns 1 with a message.
osbx_prepare_base() {
  local raw=${A1_OUTER_BASE:-/var/tmp/a1-outer-$(id -u)} mode g o
  case "$raw" in /*) ;; *) osbx_err "base dir '$raw' is not an absolute path"; return 1;; esac
  if [ -L "$raw" ]; then osbx_err "base dir '$raw' is a symlink"; return 1; fi
  if [ ! -e "$raw" ]; then
    # a concurrent run may create it between the test and the mkdir: accept an existing dir, it is checked below
    ( umask 077; mkdir -m 700 -- "$raw" ) 2>/dev/null || [ -d "$raw" ] || { osbx_err "cannot create base dir '$raw' (its parent must exist)"; return 1; }
  fi
  [ -d "$raw" ] || { osbx_err "base dir '$raw' is not a directory"; return 1; }
  OSBX_BASE=$(osbx_canon "$raw")
  if osbx_forbidden "$OSBX_BASE"; then osbx_err "base dir '$raw' is a $OSBX_WHY"; OSBX_BASE=""; return 1; fi
  [ "$(stat -c %u -- "$OSBX_BASE" 2>/dev/null)" = "$(id -u)" ] || { osbx_err "base dir '$OSBX_BASE' has another owner"; OSBX_BASE=""; return 1; }
  mode=$(stat -c %a -- "$OSBX_BASE" 2>/dev/null)
  g=${mode%?}; g=${g: -1}; o=${mode: -1}
  case "$g$o" in
    [2367]?|?[2367]) osbx_err "base dir '$OSBX_BASE' is group or world writable (mode $mode)"; OSBX_BASE=""; return 1;;
  esac
  return 0
}

# osbx_make_run_dir: fresh, empty, owned, mode 700 dir directly below the base; sets OSBX_RUN only when every check holds.
osbx_make_run_dir() {
  local raw c
  raw=$( umask 077; mktemp -d "$OSBX_BASE/run.XXXXXX" ) || { osbx_err "cannot create a run dir below '$OSBX_BASE'"; return 1; }
  [ -n "$raw" ] || { osbx_err "mktemp printed nothing"; return 1; }
  c=$(osbx_canon "$raw")
  if [ "$c" != "$raw" ] || [ "${c%/*}" != "$OSBX_BASE" ] || [ ! -d "$c" ]; then
    osbx_err "run dir '$raw' is not directly below '$OSBX_BASE'; leaving it alone"; return 1
  fi
  case "${c##*/}" in run.??????) ;; *) osbx_err "run dir '$raw' has an unexpected name; leaving it alone"; return 1;; esac
  [ "$(stat -c '%a %u' -- "$c" 2>/dev/null)" = "700 $(id -u)" ] || { osbx_err "run dir '$c' is not mode 700 and owned by this user; leaving it alone"; return 1; }
  [ -z "$(ls -A -- "$c" 2>/dev/null)" ] || { osbx_err "run dir '$c' is not empty; leaving it alone"; return 1; }
  : > "$c/$OSBX_MARKER" || { osbx_err "cannot write the marker file in '$c'"; return 1; }
  OSBX_RUN=$c
  mkdir -m 700 -- "$c/home" "$c/tmp" || { osbx_err "cannot create home and tmp in '$c'"; return 1; }
  return 0
}

osbx_main() {
  set -u
  local wt_arg wt top common gitdir rc
  if [ $# -lt 3 ] || [ -z "${1:-}" ]; then osbx_usage; return $OSBX_EXIT_SETUP; fi
  wt_arg=$1; shift
  [ "$1" = -- ] || { osbx_usage; return $OSBX_EXIT_SETUP; }
  shift
  [ $# -ge 1 ] && [ -n "$1" ] || { osbx_usage; return $OSBX_EXIT_SETUP; }

  wt=$(realpath -- "$wt_arg" 2>/dev/null)
  [ -n "$wt" ] && [ -d "$wt" ] || { osbx_err "worktree '$wt_arg' is not a directory"; return $OSBX_EXIT_SETUP; }
  if osbx_forbidden "$wt"; then osbx_err "worktree '$wt_arg' is a $OSBX_WHY and would be writable inside the sandbox"; return $OSBX_EXIT_SETUP; fi
  top=$(git -C "$wt" rev-parse --show-toplevel 2>/dev/null)
  [ -n "$top" ] && [ "$(realpath -- "$top")" = "$wt" ] || { osbx_err "'$wt' is not the top level of a git work tree"; return $OSBX_EXIT_SETUP; }
  common=$(cd "$wt" && realpath -- "$(git rev-parse --git-common-dir)") || return $OSBX_EXIT_SETUP
  gitdir=$(cd "$wt" && realpath -- "$(git rev-parse --git-dir)") || return $OSBX_EXIT_SETUP

  osbx_prepare_base || return $OSBX_EXIT_SETUP

  trap osbx_on_exit EXIT
  trap 'osbx_on_signal 1' HUP
  trap 'osbx_on_signal 2' INT
  trap 'osbx_on_signal 15' TERM
  osbx_make_run_dir || return $OSBX_EXIT_SETUP

  local bw=(bwrap --ro-bind / / --dev /dev --proc /proc --tmpfs /tmp --tmpfs /run)
  [ -d /run/systemd/resolve ] && bw+=(--ro-bind /run/systemd/resolve /run/systemd/resolve)
  # tmpfs over the base dir hides the other run dirs; only this run's dir is bound back
  bw+=(--tmpfs /home --tmpfs "$OSBX_BASE" --bind "$OSBX_RUN" "$OSBX_RUN" --bind "$wt" "$wt" --ro-bind "$common" "$common")
  [ "$gitdir" = "$common" ] || bw+=(--bind "$gitdir" "$gitdir")
  bw+=(--unshare-pid --unshare-ipc --unshare-uts --die-with-parent --new-session
       --clearenv --setenv PATH "$PATH" --setenv HOME "$OSBX_RUN/home" --setenv TMPDIR "$OSBX_RUN/tmp"
       --setenv LANG "${LANG:-C.UTF-8}" --setenv A1_VAULT_ROOT "$wt/.a1/learnings" --setenv A1_OUTER_SANDBOX 1
       --chdir "$wt" -- "$@")

  systemd-run --user --scope --quiet -p MemoryMax=4G -p MemorySwapMax=0 -p RuntimeMaxSec=1800 -- "${bw[@]}" &
  OSBX_CHILD=$!
  wait "$OSBX_CHILD"; rc=$?
  # a trapped signal ends the wait early: wait for the payload to be really gone
  while [ -n "$OSBX_SIG" ] && kill -0 "$OSBX_CHILD" 2>/dev/null; do wait "$OSBX_CHILD"; rc=$?; done
  [ -z "$OSBX_SIG" ] || rc=$((128 + OSBX_SIG))
  return "$rc"
}

# Run main only when executed (not when sourced by the tests).
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  osbx_main "$@"
  exit $?
fi
