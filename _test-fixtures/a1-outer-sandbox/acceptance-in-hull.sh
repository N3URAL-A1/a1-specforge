#!/usr/bin/env bash
# Acceptance of spec 044 (feature 053): the nine suites below run INSIDE the real outer hull (_shared/bin/outer-sandbox.sh, real bwrap, network off, default config)
# and must end with 0 failed cases. It prints per suite the counts, every SKIP line (each names its measured condition) and a final PASS or FAIL line; the exit status is
# non-zero when any suite fails. Use: paste the output into the PR text as evidence (the hull needs host bwrap, so no CI job runs this).
#
#   bash _test-fixtures/a1-outer-sandbox/acceptance-in-hull.sh                      all nine suites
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
#   - The hull is the one of the merge-base with origin/main of this checkout: the script REFUSES (exit 2) when the hull files differ between the merge-base and HEAD (a PR that
#     changes the hull must be run with a known-good hull by hand), and it passes --config-ref <merge-base sha> explicitly, so the config read is the trusted base config.
#     `git fetch origin` first when origin/main is stale; without an origin/main the script refuses.
#   - The caller's A1_OUTER_* variables are NOT passed on (env -u ... for NETWORK, GH, GH_DIR, HOST_PATH, OFFLINE): a run is always network off. Any `outer-sandbox: WARNING`
#     line on the hull's stderr counts as a FAIL of that suite.
#   - TMPDIR must be set to a private scratch directory (the clone is made below it and removed at the end).
# Time: about 13 minutes (nine suites; in the hull: gates-lint 10 s, outer-sandbox 100/66/68 s, verify hull 80 s, a1-owner 54 s, a1-feature-verify 75 s, a1-xprov shard d 75 s and the whole
# a1-xprov run about 340 s; the hull cap of 1800 s per run is not reached).
# The last four suites need the passwd home inside the hull: they call a1_fx_ensure_passwd_home of _test-fixtures/lib/tmp.sh (spec 044, family D).
set -u

SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd "$SELF_DIR/../.." && pwd -P)"
HULL_REL="_shared/bin/outer-sandbox.sh"
# every file of the hull as the runner exports it (HULL_PATHS of _shared/lib/verify-wrapper.cjs; spec 065 wave 1 added the report helper and its modules)
HULL_FILES=(_shared/bin/outer-sandbox.sh _shared/bin/outer-sandbox-prefix.sh _shared/bin/rm-guard.sh _shared/bin/outer-sandbox-report.sh _shared/bin/outer-bug-report.cjs
  _shared/lib/bug-report-file.cjs _shared/lib/bug-report-git.cjs _shared/lib/path-trust.cjs _shared/lib/io-frontmatter.cjs _shared/lib/io-nested-frontmatter.cjs
  _shared/lib/io-scalar.cjs _shared/lib/fs-safe.cjs _shared/lib/rm-guard.cjs)
. "$SELF_DIR/../lib/tmp.sh" || exit 2

# runners, relative to the clone
SUITES=(
  "a1-gates-lint/run-tests.sh"
  "a1-outer-sandbox/run-tests.sh"
  "a1-outer-sandbox/run-activation.sh"
  "a1-outer-sandbox/run-integrity.sh"
  "a1-verify/run-hull.sh"
  "a1-owner/run-tests.sh"
  "a1-feature-verify/run-tests.sh"
  "a1-xprov/run-tests-d.sh"
  "a1-xprov/run-tests.sh"
)
FORCE_FAIL="${A1_ACCEPT_FORCE_FAIL:-}"
ONLY="${A1_ACCEPT_ONLY:-}"

if [[ ! -f "$REPO_ROOT/$HULL_REL" ]]; then echo "FAIL: $HULL_REL not found below $REPO_ROOT" >&2; exit 2; fi
mk_workdir WORK accept-in-hull
EXP="$WORK/export"
git clone -q --no-hardlinks "$REPO_ROOT" "$EXP" || { echo "FAIL: git clone of $REPO_ROOT failed" >&2; exit 2; }
git -C "$EXP" checkout -q "$(git -C "$REPO_ROOT" rev-parse HEAD)" || { echo "FAIL: checkout of HEAD in the clone failed" >&2; exit 2; }
# the trusted base: merge-base of HEAD with origin/main of the source repo; the hull files must be the same at both (else refuse)
MB="$(git -C "$REPO_ROOT" merge-base origin/main HEAD 2>/dev/null)" || MB=""
if [[ -z "$MB" ]]; then echo "FAIL: no origin/main merge-base in $REPO_ROOT (git fetch origin first)" >&2; exit 2; fi
if ! git -C "$REPO_ROOT" diff --quiet "$MB" HEAD -- "${HULL_FILES[@]}"; then
  echo "FAIL: the hull files differ between the merge-base ($MB) and HEAD; this script runs only with the base hull. Run the suites by hand with a known-good hull." >&2; exit 2
fi
[[ -f "$EXP/_shared/a1-tools.cjs" ]] || { echo "FAIL: _shared/a1-tools.cjs missing in the clone" >&2; exit 2; }

echo "acceptance in the real hull: $(git -C "$EXP" rev-parse --short HEAD), TMPDIR=${TMPDIR:-unset}, network off"
failed_suites=0
ran=0
for id in "${SUITES[@]}"; do
  [[ -z "$ONLY" || "$id" == *"$ONLY"* ]] || continue
  ran=$((ran + 1))
  out="$WORK/out-${id//\//_}"
  inner=(bash "_test-fixtures/$id")
  if [[ "$FORCE_FAIL" == "$id" ]]; then inner=(bash -c 'echo "forced: 0 passed, 1 failed"; exit 1'); fi
  cmd=(env -u A1_OUTER_NETWORK -u A1_OUTER_GH -u A1_OUTER_GH_DIR -u A1_OUTER_HOST_PATH -u A1_OUTER_OFFLINE bash "$EXP/$HULL_REL" "$EXP" --config-ref "$MB" -- "${inner[@]}")
  t0=$SECONDS
  ( cd / && "${cmd[@]}" ) > "$out" 2> "$out.err"; rc=$?
  warned="$(grep -c 'outer-sandbox: WARNING' "$out.err" || true)"
  cat "$out.err" >> "$out"
  secs=$((SECONDS - t0))
  summary="$(grep -E '[0-9]+ passed, [0-9]+ failed' "$out" | tail -1)"
  nfail="$(printf '%s\n' "$summary" | sed -n 's/.* \([0-9][0-9]*\) failed.*/\1/p')"
  echo "--- $id: ${summary:-no summary line} (exit $rc, ${secs}s)"
  grep -E '^SKIP' "$out" | sed 's/^/    /'
  grep -E -A3 '^FAIL' "$out" | sed 's/^/    /' | head -60
  [[ "${warned:-0}" -eq 0 ]] || echo "    FAIL  the hull printed $warned WARNING line(s) on stderr (network or gh token exposed): $(grep -m1 'outer-sandbox: WARNING' "$out.err" | cut -c1-160)"
  if [[ "$rc" -ne 0 || -z "$nfail" || "$nfail" -ne 0 || "${warned:-0}" -ne 0 ]]; then
    failed_suites=$((failed_suites + 1))
    if [[ -z "$summary" ]]; then tail -5 "$out" | sed 's/^/    | /'; fi
  fi
done

a1_fx_rm_tree "$EXP"
if [[ "$ran" -eq 0 ]]; then echo "FAIL: A1_ACCEPT_ONLY=$ONLY matches no suite"; exit 2; fi
if [[ "$failed_suites" -eq 0 ]]; then echo "PASS: all $ran suites ended with 0 failed cases inside the hull"; exit 0; fi
echo "FAIL: $failed_suites of $ran suites did not end with 0 failed cases inside the hull"
exit 1
