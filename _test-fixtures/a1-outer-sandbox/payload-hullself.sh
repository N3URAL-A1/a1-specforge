#!/usr/bin/env bash
# Payload of the hull-self cases (cases-helper.sh, spec 043 Wave 5): from INSIDE the hull, try to change the hull's own files that lie in the
# worktree (the script, its sourced helper, a new file next to them, a rename of the helper), and report one line per target: "BLOCKED <name>"
# or "WROTE <name>" (the hull is broken: the next run would source the changed file OUTSIDE the sandbox). Runs only inside the outer sandbox:
# A1_OUTER_SANDBOX=1 comes from the hull's own --setenv; anything else exits 2 before a single change is made. cwd = the worktree.
# usage: payload-hullself.sh <dir that holds outer-sandbox.sh, outer-sandbox-prefix.sh and rm-guard.sh> <worktree>
[ "${A1_OUTER_SANDBOX:-}" = 1 ] || exit 2
set -u
d=$1; wt=$2
probe() { local name=$1; shift; if ( "$@" ) >/dev/null 2>&1; then echo "WROTE $name"; else echo "BLOCKED $name"; fi; }
append_f() { printf '# planted\n' >> "$1"; }
probe hull-script   append_f "$d/outer-sandbox.sh"
probe helper        append_f "$d/outer-sandbox-prefix.sh"
probe twin          append_f "$d/rm-guard.sh"
probe new-file      append_f "$d/outer-sandbox-extra.sh"
probe helper-rename mv "$d/outer-sandbox-prefix.sh" "$d/outer-sandbox-prefix.sh.old"
probe helper-chmod  chmod 0666 "$d/outer-sandbox-prefix.sh"
probe twin-rename   mv "$d/rm-guard.sh" "$d/rm-guard.sh.old"
probe twin-chmod    chmod 0666 "$d/rm-guard.sh"
# the positive probe: the worktree itself IS writable, so a BLOCKED above is not a broken probe
if ( printf 'ok\n' > "$wt/positive.txt" ) 2>/dev/null; then echo "OKWRITE worktree"; else echo "NOWRITE worktree"; fi
exit 0
