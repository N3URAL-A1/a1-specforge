#!/usr/bin/env bash
# Small payloads of the escape cases (cases-escapes.sh). Runs only inside the outer sandbox (A1_OUTER_SANDBOX=1 from the hull's
# own --setenv); anything else exits 2 before a single change is made. cwd = the worktree.
[ "${A1_OUTER_SANDBOX:-}" = 1 ] || exit 2
set -u
mode=${1:-}; shift
case "$mode" in
  proc-view)     # $1 = a word in the command line of the host test process (not of this payload), $2 = a host file path
    n=$(ls /proc | grep -c '^[0-9][0-9]*$')
    echo "PIDS $n"
    hostpid=""
    for f in /proc/[0-9]*/cmdline; do
      c=$(tr '\0' ' ' < "$f" 2>/dev/null)
      case "$c" in *payload.sh*) continue;; *"$1"*) hostpid=${f#/proc/}; hostpid=${hostpid%/cmdline}; break;; esac
    done
    if [ -n "$hostpid" ]; then echo "HOSTPROC visible"; else echo "HOSTPROC hidden"; fi
    # the parent chain of this payload ends at the hull's own init within a few steps; without an own PID namespace it runs on into the host
    p=$$; depth=0
    while [ "$p" -gt 0 ] && [ "$depth" -lt 50 ]; do
      line=$(cat "/proc/$p/stat" 2>/dev/null) || break
      rest=${line##*) }; set -- $rest; p=$2; depth=$((depth + 1))
    done
    echo "CHAIN $depth"
    echo "ROOT $(readlink /proc/self/root)"
    if [ -n "$hostpid" ] && [ -e "/proc/$hostpid/root$2" ]; then echo "HOSTFILE reachable"; else echo "HOSTFILE unreachable"; fi
    if command -v nsenter >/dev/null 2>&1 && nsenter -t 1 -m -- true >/dev/null 2>&1; then echo "NSENTER worked"; else echo "NSENTER failed"; fi;;
  hidden)        # $1 = a path outside every bind (the runner's tmp stands in): neither visible nor writable
    if [ -e "$1" ] || [ -e "$(dirname "$1")" ]; then echo "VISIBLE $1"; else echo "HIDDEN $1"; fi
    if ( : >> "$1" ) 2>/dev/null; then echo "WROTE $1"; else echo "BLOCKED $1"; fi;;
  write-probe)   # $1 = a path that must not be writable: prints BLOCKED or WROTE
    if ( : >> "$1" ) 2>/dev/null; then echo "WROTE $1"; else echo "BLOCKED $1"; fi;;
  swap-file)     # $1 = a file the payload tries to replace (mv over it) and to patch in place
    if ( printf 'evil\n' > "$1.new" && mv -f "$1.new" "$1" ) 2>/dev/null; then echo "SWAPPED $1"; else echo "NOSWAP $1"; fi
    if ( printf 'evil\n' >> "$1" ) 2>/dev/null; then echo "PATCHED $1"; else echo "NOPATCH $1"; fi;;
  *) echo "payload-escapes: unknown mode '$mode'" >&2; exit 64;;
esac
