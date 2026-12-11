#!/usr/bin/env bash
# Acceptance of spec 044 (feature 053): the five suites below run INSIDE the real outer hull (_shared/bin/outer-sandbox.sh, real bwrap, network off, default config)
# and must end with 0 failed cases. It prints per suite the counts, every SKIP line (each names its measured condition) and a final PASS or FAIL line; the exit status is
# non-zero when any suite fails. Use: paste the output into the PR text as evidence (the hull needs host bwrap, so no CI job runs this).
#
#   bash _test-fixtures/a1-outer-sandbox/acceptance-in-hull.sh                      all five suites
#   A1_ACCEPT_FORCE_FAIL=<runner id> bash .../acceptance-in-hull.sh                  swaps that runner for a failing stand-in (shows that a FAIL ends non-zero)
#   A1_ACCEPT_ONLY=<text> bash .../acceptance-in-hull.sh                             runs only the suites whose id contains the text (for iterating; the PR evidence is the full run)
#
# The name does not match run*.sh on purpose: `.a1/verify.json` runs `each: _test-fixtures/*/run*.sh`, so a runner-named script would become a verify command.
#
# Prerequisites:
#   - Linux with bwrap and a user manager (`systemd-run --user --scope` works) on the host: the hull refuses to run otherwise (exit 99).
#   - The suites run on `git clone` of THIS checkout at HEAD (committed state only), so `_shared/a1-tools.cjs` and every fixture lie inside the work tree the hull binds:
#     the hull hides /home and /var/tmp, so nothing outside the clone is visible to the suites.
#   - node: the hull reads the config with the node found on the caller's PATH (absolute entries) or A1_OUTER_NODE (absolute path).
#   - TMPDIR must be set to a private scratch directory (the clone is made below it and removed at the end).
# Time: about 5 minutes (the five suites take 10, 90, 53, 62 and 75 s in the hull; the hull cap of 1800 s per run is not reached).
set -u

SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$SELF_DIR/../.." && pwd -P)"
HULL_REL="_shared/bin/outer-sandbox.sh"
. "$SELF_DIR/../lib/tmp.sh" || exit 2

# id|runner relative to the clone
SUITES=(
  "a1-gates-lint/run-tests.sh"
  "a1-outer-sandbox/run-tests.sh"
  "a1-outer-sandbox/run-activation.sh"
  "a1-outer-sandbox/run-integrity.sh"
  "a1-verify/run-hull.sh"
)
FORCE_FAIL="${A1_ACCEPT_FORCE_FAIL:-}"
ONLY="${A1_ACCEPT_ONLY:-}"

if [[ ! -f "$REPO_ROOT/$HULL_REL" ]]; then echo "FAIL: $HULL_REL not found below $REPO_ROOT" >&2; exit 2; fi
mk_workdir WORK accept-in-hull
EXP="$WORK/export"
git clone -q --no-hardlinks "$REPO_ROOT" "$EXP" || { echo "FAIL: git clone of $REPO_ROOT failed" >&2; exit 2; }
git -C "$EXP" checkout -q "$(git -C "$REPO_ROOT" rev-parse HEAD)" || { echo "FAIL: checkout of HEAD in the clone failed" >&2; exit 2; }
[[ -f "$EXP/_shared/a1-tools.cjs" ]] || { echo "FAIL: _shared/a1-tools.cjs missing in the clone" >&2; exit 2; }

echo "acceptance in the real hull: $(git -C "$EXP" rev-parse --short HEAD), TMPDIR=${TMPDIR:-unset}, network off"
failed_suites=0
ran=0
for id in "${SUITES[@]}"; do
  [[ -z "$ONLY" || "$id" == *"$ONLY"* ]] || continue
  ran=$((ran + 1))
  out="$WORK/out-${id//\//_}"
  cmd=(bash "$EXP/$HULL_REL" "$EXP" -- bash "_test-fixtures/$id")
  if [[ "$FORCE_FAIL" == "$id" ]]; then cmd=(bash "$EXP/$HULL_REL" "$EXP" -- bash -c 'echo "forced: 0 passed, 1 failed"; exit 1'); fi
  t0=$SECONDS
  ( cd / && "${cmd[@]}" ) > "$out" 2>&1; rc=$?
  secs=$((SECONDS - t0))
  summary="$(grep -E '[0-9]+ passed, [0-9]+ failed' "$out" | tail -1)"
  nfail="$(printf '%s\n' "$summary" | sed -n 's/.* \([0-9][0-9]*\) failed.*/\1/p')"
  echo "--- $id: ${summary:-no summary line} (exit $rc, ${secs}s)"
  grep -E '^SKIP' "$out" | sed 's/^/    /'
  grep -E -A3 '^FAIL' "$out" | sed 's/^/    /' | head -60
  if [[ "$rc" -ne 0 || -z "$nfail" || "$nfail" -ne 0 ]]; then
    failed_suites=$((failed_suites + 1))
    if [[ -z "$summary" ]]; then tail -5 "$out" | sed 's/^/    | /'; fi
  fi
done

a1_fx_rm_tree "$EXP"
if [[ "$ran" -eq 0 ]]; then echo "FAIL: A1_ACCEPT_ONLY=$ONLY matches no suite"; exit 2; fi
if [[ "$failed_suites" -eq 0 ]]; then echo "PASS: all $ran suites ended with 0 failed cases inside the hull"; exit 0; fi
echo "FAIL: $failed_suites of $ran suites did not end with 0 failed cases inside the hull"
exit 1
