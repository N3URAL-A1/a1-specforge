#!/usr/bin/env bash
# Fixture of the ai-server style TMPDIR check (spec 043 SC-004): the same shape as ai-server deploy/k3s/tests/run-all.sh (TMPDIR must be
# under the repo's own prefix, exit 3 otherwise; a scratch dir is made below it) and setup/k3s/tests/sandbox.test.sh (realpath of TMPDIR is
# below the prefix). The prefix is a fixture argument below the suite scratch root, never the real /var/tmp/ai-server.
# Runs only inside the outer sandbox (A1_OUTER_SANDBOX=1 from the hull's own --setenv).
#
# usage: payload-aiserver.sh <prefix>
[ "${A1_OUTER_SANDBOX:-}" = 1 ] || exit 2
set -u
PFX=$1
BASE="${TMPDIR:-$PFX}"
case "$(realpath "$BASE")/" in
  "$PFX"/*) ;;
  *) echo "ABBRUCH - TMPDIR $BASE is not under $PFX" >&2; exit 3 ;;
esac
T="$(realpath "$BASE")/k3s-manifest-tests.$$"
mkdir -m 700 -- "$T" || exit 3   # ai-server makes it with the system temp tool; the suite lint forbids that tool in fixtures, the effect is the same
echo hello > "$T/f" || exit 3
[[ "$(realpath "$TMPDIR")/" == "$PFX"/* ]] || exit 3
echo "AISERVER-CHECK-PASSED $T"
