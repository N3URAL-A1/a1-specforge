#!/usr/bin/env bash
# a1-owner test guard (spec 040 FR-021). Source it; do not execute it.
#
#   owner_guard_check [--require-state]   returns 0, or prints "FAIL  guard: <reason>" to stderr and returns 2
#   owner_guard_or_exit [--require-state] same, but exits the calling shell with 2
#
# Every owner test runs with HOME, TMPDIR and A1_OWNER_STATE_DIR below the sandbox root. The guard refuses (exit 2,
# named reason) when:
#   passwd_home_unreadable      the passwd home cannot be read (fail closed)
#   home_unset | home_is_real_home | home_outside_sandbox
#   tmpdir_outside_sandbox      TMPDIR unset or not below the root
#   state_dir_unset             only with --require-state
#   state_dir_outside_sandbox   A1_OWNER_STATE_DIR set and not below the root (".." and symlinks are resolved first)
# The root is a constant here: no environment variable moves it. The guard never deletes anything.

readonly A1_OWNER_SANDBOX_ROOT="/var/tmp/ai-harness-7"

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

# _owner_under_sandbox <path> [allow-root] — 0 when the canonical path is strictly below the canonical sandbox root
# (or is the root itself, with a second argument: TMPDIR may be the root).
_owner_under_sandbox() {
  local c r
  [[ -n "${1:-}" ]] || return 1
  c="$(_owner_canon "$1")" || return 1
  r="$(_owner_canon "$A1_OWNER_SANDBOX_ROOT")" || return 1
  [[ "$c" == "$r"/* ]] || { [[ -n "${2:-}" && "$c" == "$r" ]]; }
}

owner_guard_check() {
  local require_state=0 passwd_home home_c pw_c
  [[ "${1:-}" == "--require-state" ]] && require_state=1
  _owner_guard_fail() { echo "FAIL  guard: $1" >&2; return 2; }
  passwd_home="$(node -p 'require("os").userInfo().homedir' 2>/dev/null)"
  [[ -n "$passwd_home" ]] || { _owner_guard_fail passwd_home_unreadable; return 2; }
  [[ -n "${HOME:-}" ]] || { _owner_guard_fail home_unset; return 2; }
  home_c="$(_owner_canon "$HOME")"; pw_c="$(_owner_canon "$passwd_home")"
  [[ -n "$home_c" && "$home_c" == "$pw_c" ]] && { _owner_guard_fail home_is_real_home; return 2; }
  _owner_under_sandbox "$HOME" || { _owner_guard_fail home_outside_sandbox; return 2; }
  _owner_under_sandbox "${TMPDIR:-}" allow-root || { _owner_guard_fail tmpdir_outside_sandbox; return 2; }
  if [[ -n "${A1_OWNER_STATE_DIR:-}" ]]; then
    _owner_under_sandbox "$A1_OWNER_STATE_DIR" || { _owner_guard_fail state_dir_outside_sandbox; return 2; }
  elif [[ "$require_state" == 1 ]]; then
    _owner_guard_fail state_dir_unset; return 2
  fi
  return 0
}

owner_guard_or_exit() { owner_guard_check "$@" || exit 2; }
