#!/usr/bin/env bash
# Payloads of the real-hull cases of --bug-report (cases-report-hull.sh, spec 065 wave 2). Runs only inside the outer sandbox (A1_OUTER_SANDBOX=1 from the
# hull own --setenv); anything else exits 2 before a single change is made. cwd = the worktree. Every result is one line "<WORD> <text>".
[ "${A1_OUTER_SANDBOX:-}" = 1 ] || exit 2
set -u
# rev_word <word>: the word backwards, with shell built-ins only (no process: the word is in no argument list that a logger of command lines could write down)
rev_word() { local s=$1 o="" i; for ((i = ${#s} - 1; i >= 0; i--)); do o+=${s:i:1}; done; printf '%s' "$o"; }
# scan: the readable text files below the trees a vault or a report could sit in (the same list for the tokens and for the control word). The words come on the standard
# input as the pattern list of grep (-f -), never as an argument. RH_SCAN_ROOTS and RH_CONTROL_FILE are hooks of the case RH-5d only; the hull starts this payload with a clean
# environment, so inside it the defaults below always hold.
scan() { grep -rIl -f - ${RH_SCAN_ROOTS:-/run /tmp /var /home /etc /opt /srv /mnt /media /root} "$PWD" 2>/dev/null; }
mode=${1:-}; shift
case "$mode" in
  extract)   # what the command sees of the extract and what it can do to it
    echo "ENV ${A1_OUTER_BUG_REPORT:-unset}"
    if [ -f /run/a1-bug-report.json ]; then echo "FILE present"; sed 's/^/JSON /' /run/a1-bug-report.json; else echo "FILE absent"; fi
    # a writable bind of the 0400 file lets the owner chmod it and then write: the chmod must fail too (the read-only bind), else append and truncation below would prove nothing
    if ( chmod u+w /run/a1-bug-report.json ) 2>/dev/null; then echo "CHMOD wrote"; else echo "CHMOD blocked"; fi
    if ( : >> /run/a1-bug-report.json ) 2>/dev/null; then echo "APPEND wrote"; else echo "APPEND blocked"; fi
    if ( printf x > /run/a1-bug-report.json ) 2>/dev/null; then echo "TRUNC wrote"; else echo "TRUNC blocked"; fi
    if ( printf x > /run/swap.new && mv -f /run/swap.new /run/a1-bug-report.json ) 2>/dev/null; then echo "REPLACE wrote"; else echo "REPLACE blocked"; fi
    if ( mv -f /run/a1-bug-report.json /run/moved.json ) 2>/dev/null && [ ! -e /run/a1-bug-report.json ]; then echo "MOVE wrote"; else echo "MOVE blocked"; fi;;
  search)    # $1 and $2 = two dummy tokens of the report bodies, $4 = the control word, all three BACKWARDS; $3 = the vault root of the host: nowhere readable, not in the environment, not in mountinfo;
             # $4 = a control word that IS in the extract: the same file search must find the extract, else a search that finds nothing proves nothing
    # the words arrive backwards (the case cannot name them in clear text in an argument list): turned back here, and never an empty word, which would match every line
    t1=$(rev_word "$1"); t2=$(rev_word "$2"); t4=$(rev_word "${4:-}")
    if [ -z "$t1" ] || [ -z "$t2" ] || [ -z "$t4" ]; then echo "SEARCHERR an empty word: nothing was searched"; exit 65; fi
    n=0; while IFS= read -r l; do case "$l" in *"$t1"*|*"$t2"*) n=$((n + 1));; esac; done < <(env)
    echo "ENVTOKEN $n"
    echo "MOUNTTOKEN $(printf '%s\n%s\n' "$t1" "$t2" | grep -c -f - /proc/self/mountinfo)"
    # every readable file outside the system trees (they hold no vault and cost minutes): the tmpfs trees, /var, /etc, /opt, /srv, /mnt, /media, /root and the worktree
    echo "FILETOKEN $(printf '%s\n%s\n' "$t1" "$t2" | scan | wc -l)"
    if printf '%s\n' "$t4" | scan | grep -qx "${RH_CONTROL_FILE:-/run/a1-bug-report.json}"; then echo "CONTROL found"; else echo "CONTROL missing"; fi
    if [ -e "$3" ]; then echo "VAULT visible"; else echo "VAULT absent"; fi
    if [ -e "$3/project" ]; then echo "PROJECTS visible"; else echo "PROJECTS absent"; fi;;
  *) echo "payload-report-hull: unknown mode" >&2; exit 64;;
esac
