#!/usr/bin/env bash
# Payload of the PH cases (cases-prefix-real.sh): runs INSIDE the real hull. Sources the tmp.sh copy ./tmp.sh, calls a1_fx_ensure_passwd_home in a subshell
# and prints what happened: "RC <n>" and "HOME_EXISTS <dir>" or "HOME_MISSING <dir>". PH_FAKE=<value> puts a node stub printing that value first on PATH;
# PH_MOUNTINFO=<file> is handed to the helper as its mountinfo; PH_NOSANDBOX=1 unsets A1_OUTER_SANDBOX first (the host case).
[ "${A1_OUTER_SANDBOX:-}" = 1 ] || exit 2
[ "${PH_NOSANDBOX:-}" = 1 ] && unset A1_OUTER_SANDBOX
if [ -n "${PH_FAKE:-}" ]; then mkdir -p ./stubbin && printf '#!/bin/sh\necho "%s"\n' "$PH_FAKE" > ./stubbin/node && chmod +x ./stubbin/node && PATH="$PWD/stubbin:$PATH"; fi
. ./tmp.sh || exit 2
( a1_fx_ensure_passwd_home ${PH_MOUNTINFO:+"$PH_MOUNTINFO"} ) 2>&1; echo "RC $?"
h="$(node -p 'require("os").userInfo().homedir')"
if [ -d "$h" ]; then echo "HOME_EXISTS $h"; else echo "HOME_MISSING $h"; fi
