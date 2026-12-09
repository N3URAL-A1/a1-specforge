#!/usr/bin/env bash
# Fixture suite: a1-owner — owner questions via Oskar (spec 040).
#
# Harness (wave 1, group 1A). Cases live in cases/*.sh, sourced below in name order into THIS shell; each case file
# uses the helpers defined here: ok/bad/assert_rc/json_get-free plain asserts, owner_run, and the tree variables.
#
# Isolation (spec 040 FR-021, D-1):
#   - the guard (lib/guard.sh) aborts with exit 2 and a named reason before anything runs when TMPDIR is outside
#     /var/tmp/ai-harness-7, and again after the harness set HOME / A1_OWNER_STATE_DIR (HOME must not be the passwd home);
#   - every scratch dir comes from lib/tmp.sh (mk_workdir), removed by its guarded EXIT trap;
#   - test mode is a property of the TREE COPY, not of the environment: make_tree copies _shared/ and swaps the
#     owner-home module for lib/owner-home-fake.cjs (exports TEST_MODE: true), as the xprov suite does. The live tree
#     exports no such key, so no environment variable switches test mode on in production.
# Cases run `node "$OWNER_TOOLS" owner ...` against the tree copy with HOME, TMPDIR and A1_OWNER_STATE_DIR exported
# below the suite root.

set -u

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SUITE="$REPO_ROOT/_test-fixtures/a1-owner"
CASES="$SUITE/cases"
LIVE_TOOLS="$REPO_ROOT/_shared/a1-tools.cjs"   # REAL tree: static checks only

# shellcheck source=lib/guard.sh
. "$SUITE/lib/guard.sh" || exit 2
# First guard run: before the temp helper creates anything. TMPDIR must already lie in the sandbox; HOME is checked
# again below once the harness has set its own.
if [[ -z "${TMPDIR:-}" ]] || ! _owner_under_sandbox "$TMPDIR" allow-root; then
  echo "FAIL  guard: tmpdir_outside_sandbox (TMPDIR='${TMPDIR:-}' must lie below $A1_OWNER_SANDBOX_ROOT; run through the sandbox wrapper)" >&2
  exit 2
fi
. "$(cd "$SUITE/../lib" && pwd)/tmp.sh" || exit 2

if [[ -L "$REPO_ROOT/_shared" ]]; then echo "FAIL  harness: $REPO_ROOT/_shared is a symlink; refusing to run against a linked tree" >&2; exit 2; fi

mk_workdir SUITE_ROOT a1-owner-suite
export TMPDIR="$A1_FX_ROOT"
FXLIB_CJS="$(cd "$SUITE/../lib" && pwd)/safe-tmp.cjs"; export FXLIB_CJS
a1_fx_child_env
SUITE_ROOT_REAL="$(cd "$SUITE_ROOT" && pwd -P)" || exit 2
[[ "$SUITE_ROOT_REAL" == "$A1_FX_ROOT"/* ]] || { echo "FAIL  harness: the suite root is not inside the temp helper root" >&2; exit 2; }
cd "$SUITE_ROOT" || exit 2
export GIT_CEILING_DIRECTORIES="$(dirname "$SUITE_ROOT_REAL")"
export HOME="$SUITE_ROOT/home"; mkdir -p "$HOME"
export A1_OWNER_STATE_DIR="$SUITE_ROOT/owner-state"
owner_guard_or_exit --require-state

pass=0; fail=0; results=()
ok()  { results+=("PASS  $1"); pass=$((pass + 1)); }
bad() { results+=("FAIL  $1"); fail=$((fail + 1)); }

# assert_rc <name> <expected> <actual> [detail]
assert_rc() {
  local name="$1" expected="$2" actual="$3" detail="${4:-}"
  if [[ "$actual" -eq "$expected" ]]; then ok "$name (exit $actual)"
  else bad "$name: expected exit $expected, got $actual${detail:+ — $detail}"; fi
}
# assert_contains <name> <haystack> <needle>
assert_contains() {
  case "$2" in *"$3"*) ok "$1" ;; *) bad "$1: output lacks '$3' (got: ${2:0:200})" ;; esac
}

# make_tree — the temp copy of _shared/ with the fixture owner-home module (test mode). Sets TREE, OWNER_TOOLS.
make_tree() {
  mk_workdir TREE tree
  cp -R "$REPO_ROOT/_shared" "$TREE/_shared"
  cp "$SUITE/lib/owner-home-fake.cjs" "$TREE/_shared/lib/xprov-owner-home.cjs"
  OWNER_TOOLS="$TREE/_shared/a1-tools.cjs"
  [[ "$(node -p "require(process.argv[1]).TEST_MODE === true" "$TREE/_shared/lib/xprov-owner-home.cjs")" == "true" ]] \
    || { echo "FAIL  harness: the tree copy is not in test mode" >&2; exit 2; }
}
# owner_run <args...> — runs `a1-tools owner <args>` against the tree copy; stdout+stderr in OWNER_OUT, status in OWNER_RC.
owner_run() { OWNER_OUT="$(node "$OWNER_TOOLS" owner "$@" 2>&1)"; OWNER_RC=$?; }

make_tree

# A1_OWNER_ONLY="guard store" runs only those case files (a partial run is no gate result and fails in CI).
shopt -s nullglob
for case_file in "$CASES"/*.sh; do
  if [[ -n "${A1_OWNER_ONLY:-}" ]]; then case " $A1_OWNER_ONLY " in *" $(basename "$case_file" .sh) "*) ;; *) continue ;; esac; fi
  # shellcheck source=/dev/null
  . "$case_file"
done
shopt -u nullglob

printf '%s\n' "${results[@]}"
echo "----"
if [[ -n "${A1_OWNER_ONLY:-}" ]]; then
  echo "PARTIAL RUN (A1_OWNER_ONLY=$A1_OWNER_ONLY): not a gate result, the full suite is"
  if [[ -n "${CI:-}" ]]; then echo "FAIL  harness: A1_OWNER_ONLY is set in CI"; fail=$((fail + 1)); fi
fi
echo "a1-owner: $pass passed, $fail failed"
[[ $fail -eq 0 ]]
