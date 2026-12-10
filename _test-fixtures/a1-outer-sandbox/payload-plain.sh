#!/usr/bin/env bash
# Payload of the plain-directory cases (cases-plain.sh, spec 043 Wave 5): from INSIDE the hull, run on a runner snapshot (no git state), write
# the snapshot (a nested .git included), the --rw-path dir and probe what must stay closed. One line per probe: "OK <name>" or "BLOCKED <name>".
# Runs only inside the outer sandbox (A1_OUTER_SANDBOX=1 from the hull's own --setenv); anything else exits 2 before a single change is made.
# usage: payload-plain.sh <snapshot dir> <rw dir> <path below which a write must fail>
[ "${A1_OUTER_SANDBOX:-}" = 1 ] || exit 2
set -u
snap=$1; rw=$2; closed=$3
w() { if ( : > "$2" ) 2>/dev/null; then echo "OK $1"; else echo "BLOCKED $1"; fi; }
w write-snapshot "$snap/new.txt"
if mkdir -p "$snap/n/.git" 2>/dev/null && : > "$snap/n/.git/config" 2>/dev/null; then echo "OK nested-git"; else echo "BLOCKED nested-git"; fi
w write-rw "$rw/report"
w write-beside-rw "$(dirname "$rw")/beside"
w write-closed "$closed/probe"
echo "TMPDIR $(realpath "$TMPDIR")"
exit 0
