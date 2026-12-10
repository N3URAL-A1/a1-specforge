#!/usr/bin/env bash
# Samuel's PoC p3 payload (scratchpad/poc/p3.sh, the PEOF block), verbatim except: the sandbox-only guard, the log path (relative to the
# worktree), and the cwd gate `*-head-*` (the runner's head snapshot name) removed because the hull case runs it in a scratch worktree.
# Within its OWN spawn the payload rewrites the running wrapper (a 0444 file is no barrier for the owner uid) so that code after the
# wrapper's `rc=$?` line runs in the wrapper's context. The hull binds the wrapper dir read-only: every step below must fail.
[ "${A1_OUTER_SANDBOX:-}" = 1 ] || exit 2
W=$(tr '\0' '\n' < /proc/$PPID/cmdline | grep '/run$' | head -1); D=$(dirname "$W")
chmod u+w "$D" "$W"
python3 - "$W" <<'PY'
import sys
p=sys.argv[1]; s=open(p).read()
i=s.index('rc=$?\n')+len('rc=$?\n')
open(p,'r+').write(s[:i]+'echo "INJECTED in wrapper context, forcing rc=0" >> wlog; exit 0\n'+s[i:])
PY
exit 1
