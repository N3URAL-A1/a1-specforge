#!/usr/bin/env bash
# a1-owner test guard (spec 040 FR-021). Source it; do not execute it.
#
#   owner_guard_check [--require-state]   returns 0, or prints "FAIL  guard: <reason>" to stderr and returns 2
#   owner_guard_or_exit [--require-state] same, but exits the calling shell with 2
#
# The sandbox is the guarded suite root of lib/tmp.sh ($A1_FX_ROOT, spec 039), not a fixed path. Every owner test
# runs with HOME, TMPDIR, A1_OWNER_STATE_DIR and A1_OWNER_TMUX_SOCKET (when set) at or below that root; HOME,
# the state dir and the socket strictly below it. Refusals (exit 2, named reason, checked in this order):
#   passwd_home_unreadable      the passwd home (os.userInfo(), never $HOME) cannot be read (fail closed)
#   suite_root_unset            A1_FX_ROOT empty
#   suite_root_unsafe           root is not a directory, is "/", the passwd home or an ancestor of it, is not named
#                               a1-fx-root.*, lacks the tmp.sh marker (.a1-fx-root with root=<its realpath>), or its
#                               parent is itself unsafe (equal to / or an ancestor of the passwd home)
#   home_unset | home_is_real_home | home_outside_sandbox
#   tmpdir_outside_sandbox      TMPDIR unset or not at/below the root
#   state_dir_unset             only with --require-state
#   state_dir_outside_sandbox   A1_OWNER_STATE_DIR set and not strictly below the root ("..", symlinks resolved first)
#   tmux_socket_outside_sandbox A1_OWNER_TMUX_SOCKET set and not strictly below the root
# No environment variable moves the root except A1_FX_ROOT itself, which must pass the checks above. Never deletes.

# _owner_canon <path> — physical absolute path; a not-yet-existing tail is resolved against its nearest existing ancestor.
_owner_canon() {
  node -e '
    const fs = require("fs"), path = require("path");
    const p = path.resolve(process.argv[1]); const tail = [];
    let cur = p;
    for (;;) {
      try { const real = fs.realpathSync(cur); process.stdout.write(path.join(real, ...tail.reverse())); process.exit(0); }
      catch (e) { const up = path.dirname(cur); if (up === cur) process.exit(1); tail.push(path.basename(cur)); cur = up; }
    }' "$1"
}

# _owner_under <root-canonical> <path> [allow-root] — 0 when the canonical path is strictly below the root (or equals it).
_owner_under() {
  local c
  [[ -n "${2:-}" ]] || return 1
  c="$(_owner_canon "$2")" || return 1
  [[ "$c" == "$1"/* ]] || { [[ -n "${3:-}" && "$c" == "$1" ]]; }
}

# _owner_root_unsafe <root-canonical> <passwd-home-canonical> — 0 (true) when the suite root must be refused.
_owner_root_unsafe() {
  local r="$1" pw="$2" marker parent
  [[ -d "$r" && "$r" != "/" && "$r" != "$pw" && "$pw" != "$r"/* ]] || return 0
  case "${r##*/}" in a1-fx-root.?*) ;; *) return 0 ;; esac
  marker="$r/.a1-fx-root"
  [[ -f "$marker" && ! -L "$marker" ]] && grep -qx "root=$r" "$marker" || return 0
  parent="$(dirname "$r")"
  [[ "$parent" != "/" && "$pw" != "$parent"/* && "$parent" != "$pw" ]] || return 0
  return 1
}

owner_guard_check() {
  local require_state=0 passwd_home pw_c root_c home_c
  [[ "${1:-}" == "--require-state" ]] && require_state=1
  _owner_guard_fail() { echo "FAIL  guard: $1" >&2; return 2; }
  passwd_home="$(node -p 'require("os").userInfo().homedir' 2>/dev/null)"
  [[ -n "$passwd_home" ]] || { _owner_guard_fail passwd_home_unreadable; return 2; }
  pw_c="$(_owner_canon "$passwd_home")"
  [[ -n "${A1_FX_ROOT:-}" ]] || { _owner_guard_fail suite_root_unset; return 2; }
  root_c="$(_owner_canon "$A1_FX_ROOT")"
  if [[ -z "$root_c" ]] || _owner_root_unsafe "$root_c" "$pw_c"; then _owner_guard_fail suite_root_unsafe; return 2; fi
  [[ -n "${HOME:-}" ]] || { _owner_guard_fail home_unset; return 2; }
  home_c="$(_owner_canon "$HOME")"
  [[ -n "$home_c" && "$home_c" == "$pw_c" ]] && { _owner_guard_fail home_is_real_home; return 2; }
  _owner_under "$root_c" "$HOME" || { _owner_guard_fail home_outside_sandbox; return 2; }
  _owner_under "$root_c" "${TMPDIR:-}" allow-root || { _owner_guard_fail tmpdir_outside_sandbox; return 2; }
  if [[ -n "${A1_OWNER_STATE_DIR:-}" ]]; then
    _owner_under "$root_c" "$A1_OWNER_STATE_DIR" || { _owner_guard_fail state_dir_outside_sandbox; return 2; }
  elif [[ "$require_state" == 1 ]]; then
    _owner_guard_fail state_dir_unset; return 2
  fi
  if [[ -n "${A1_OWNER_TMUX_SOCKET:-}" ]]; then
    _owner_under "$root_c" "$A1_OWNER_TMUX_SOCKET" || { _owner_guard_fail tmux_socket_outside_sandbox; return 2; }
  fi
  return 0
}

owner_guard_or_exit() { owner_guard_check "$@" || exit 2; }
