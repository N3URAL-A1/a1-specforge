#!/usr/bin/env bash
# stub-wrapper.sh -- <command...>
#
# Reference for the inner test wrapper (spec 037, FR-027; the real change is the separate ai-harness PR).
# Inside the outer sandbox `systemd-run --user --scope` does not work, so the wrapper skips its own scope
# EXACTLY when it proves the cap itself from the cgroup of its own process (cgroup v2 only):
#   - /proc/self/cgroup is one v2 line `0::/<path>` (absolute, no '..'),
#   - <cgroup root><path>/memory.max is a finite positive number, and
#   - <cgroup root><path>/memory.swap.max is exactly 0.
# It then runs the command under `timeout` (default 900 s, never 1800 s or more: the outer RuntimeMaxSec is
# 1800 s, so the wrapper ends cleanly and is never hard-killed). Every other case, including any read or parse
# error and cgroup v1, exits 99 and runs nothing (fail closed, no bare fallback).
#
# Test inputs (default to the real files): A1_PROC_SELF_CGROUP, A1_CGROUP_ROOT. A1_WRAPPER_SECS lowers the cap.
# A1_PROC_SELF_CGROUP and A1_CGROUP_ROOT are a TEST SEAM of this stub only. The real wrapper must NOT copy them: it
# reads /proc/self/cgroup and /sys/fs/cgroup and nothing else, because an environment variable that moves those
# paths would let the code under test fake a proven cap.
# Exit codes: the command's own status (124 when the time cap ended it); 97 usage; 99 cap not proven.

WRAP_EXIT_SETUP=97
WRAP_EXIT_NOCAP=99
WRAP_MAX_SECS=1800     # the outer sandbox's RuntimeMaxSec: the wrapper's cap must stay below it
WRAP_DEFAULT_SECS=900

wrap_no_cap() { echo "stub-wrapper: $* ; refusing to run (no proven memory cap)" >&2; exit "$WRAP_EXIT_NOCAP"; }

# wrap_read <file>: prints the first line of the file or returns 1 (missing, unreadable).
wrap_read() {
  local line
  [ -f "$1" ] && [ -r "$1" ] || return 1
  IFS= read -r line < "$1" || [ -n "$line" ] || return 1
  printf '%s' "$line"
}

if [ "${1:-}" != -- ] || [ $# -lt 2 ]; then
  echo "Usage: stub-wrapper.sh -- <command...>" >&2
  exit "$WRAP_EXIT_SETUP"
fi
shift

proc=${A1_PROC_SELF_CGROUP:-/proc/self/cgroup}
root=${A1_CGROUP_ROOT:-/sys/fs/cgroup}

[ -f "$proc" ] && [ -r "$proc" ] || wrap_no_cap "cannot read '$proc'"
lines=()
while IFS= read -r l || [ -n "$l" ]; do [ -n "$l" ] && lines+=("$l"); done < "$proc"
[ "${#lines[@]}" -eq 1 ] || wrap_no_cap "'$proc' is not a single cgroup v2 line (cgroup v1 or unparsable)"
case "${lines[0]}" in 0::/*) cg=${lines[0]#0::};; *) wrap_no_cap "'$proc' has no cgroup v2 line (0::/<path>)";; esac
case "$cg/" in */../*|*/./*|*//*) wrap_no_cap "cgroup path '$cg' is not a plain path";; esac
[ "$cg" != / ] || wrap_no_cap "the process sits in the root cgroup"
cg=${cg%/}

mem=$(wrap_read "$root$cg/memory.max") || wrap_no_cap "cannot read $root$cg/memory.max"
case "$mem" in ''|*[!0-9]*|0*) wrap_no_cap "memory.max is '$mem', not a finite cap";; esac
swap=$(wrap_read "$root$cg/memory.swap.max") || wrap_no_cap "cannot read $root$cg/memory.swap.max"
[ "$swap" = 0 ] || wrap_no_cap "memory.swap.max is '$swap', not 0"

secs=${A1_WRAPPER_SECS:-$WRAP_DEFAULT_SECS}
case "$secs" in ''|*[!0-9]*|0*) wrap_no_cap "invalid A1_WRAPPER_SECS '$secs'";; esac
[ "${#secs}" -le 4 ] && [ "$secs" -lt "$WRAP_MAX_SECS" ] || wrap_no_cap "A1_WRAPPER_SECS '$secs' is not below $WRAP_MAX_SECS"

exec timeout "$secs" "$@"
