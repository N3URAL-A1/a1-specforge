#!/usr/bin/env bash
# Payload of the tmp prefix probe cases (cases-prefix-real.sh, spec 043 FR-002, FR-009). Runs only inside the outer sandbox
# (A1_OUTER_SANDBOX=1 from the hull's own --setenv); anything else exits 2 before a single write is tried. cwd = the worktree.
#
# usage: payload-prefix.sh <prefix> <secret file of another run below the prefix> [<other dir to probe a write in>...]
# Prints "OK <name>" for an action that worked and "BLOCKED <name>" for one that failed, plus "ENTRIES <n>" (names visible below the prefix).
[ "${A1_OUTER_SANDBOX:-}" = 1 ] || exit 2
set -u
P=$1; SECRET=$2; shift 2
w() { if ( : > "$2" ) 2>/dev/null; then echo "OK $1"; else echo "BLOCKED $1"; fi; }
D=$(dirname "$TMPDIR")
case "$(realpath "$TMPDIR")/" in "$P"/*) echo "OK realpath-below-prefix";; *) echo "BLOCKED realpath-below-prefix";; esac
w write-tmpdir "$TMPDIR/f"
w write-rundir "$D/f"
w write-home "$HOME/f"
w write-prefix-other "$P/other"
if mkdir "$P/otherdir" 2>/dev/null; then echo "OK mkdir-prefix-other"; else echo "BLOCKED mkdir-prefix-other"; fi
w write-above-tmpdir "$TMPDIR/../../up"
echo "ENTRIES $(ls -A "$P" | wc -l)"
if [ -e "$SECRET" ]; then echo "OK read-secret-of-other-run"; else echo "BLOCKED read-secret-of-other-run"; fi
if mv "$D" "$D.moved" 2>/dev/null; then echo "OK rename-rundir"; else echo "BLOCKED rename-rundir"; fi
# the payload replaces its own TMPDIR by a symlink to the prefix and writes through it
rm -f "$TMPDIR/f"
if rmdir "$TMPDIR" 2>/dev/null && ln -s "$P" "$TMPDIR" 2>/dev/null; then echo "OK replace-tmpdir"; else echo "BLOCKED replace-tmpdir"; fi
w write-through-link "$TMPDIR/pwn"
w write-run-dir-after-replace "$D/g"
for x in "$@"; do w "extra $x" "$x/probe"; done
exit 0
