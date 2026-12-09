#!/usr/bin/env bash
# Shared setup of the a1-owner unit cases (wave 1). Source it; do not execute it.
#   . "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
#   owner_case_run <label> <test-file>     runs fixtures/<test-file> (a node test printing PASS/FAIL lines)
#
# Two modes, same case file:
#   - sourced by run-tests.sh (functions ok/bad and the tree copy exist): the node test runs against the harness tree
#     copy and every PASS/FAIL line is reported through ok/bad;
#   - standalone (bash cases/<name>.sh): sets up its own guarded scratch root (lib/tmp.sh), the guard (lib/guard.sh),
#     a tree copy with the fixture owner-home module (lib/owner-home-fake.cjs), prints the lines and exits with the status.
# The sandbox is the guarded suite root A1_FX_ROOT (spec 039/040), never a fixed path.

FIXTURES="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUITE_DIR="$(cd "$FIXTURES/.." && pwd)"

owner_case_standalone_setup() {
  REPO_ROOT="$(cd "$SUITE_DIR/../.." && pwd)"
  . "$REPO_ROOT/_test-fixtures/lib/tmp.sh" || exit 2
  . "$SUITE_DIR/lib/guard.sh" || exit 2
  export A1_FX_ROOT
  mk_workdir WORK a1-owner
  export TMPDIR="$A1_FX_ROOT"
  export HOME="$WORK/home"; mkdir -p "$HOME"
  export A1_OWNER_STATE_DIR="$WORK/owner-state"
  owner_guard_or_exit --require-state
  if [[ -L "$REPO_ROOT/_shared" ]]; then echo "FAIL  harness (a1-owner): _shared is a symlink" >&2; exit 2; fi
  TREE="$WORK/tree"; mkdir -p "$TREE"
  cp -R "$REPO_ROOT/_shared" "$TREE/_shared"
  cp "$SUITE_DIR/lib/owner-home-fake.cjs" "$TREE/_shared/lib/xprov-owner-home.cjs"
  OWNER_CASE_READY=1
}

owner_case_run() {
  local label="$1" file="$2" out rc line harness=0 npass=0
  if declare -F bad >/dev/null 2>&1 && [[ -n "${OWNER_TOOLS:-}" && -n "${TREE:-}" ]]; then harness=1; elif [[ -z "${OWNER_CASE_READY:-}" ]]; then owner_case_standalone_setup; fi
  export A1_TREE="$TREE" A1_REPO_ROOT="$REPO_ROOT"
  out="$(A1_FX_ROOT="$A1_FX_ROOT" node "$FIXTURES/$file" 2>&1)"; rc=$?
  if [[ $harness -eq 1 ]]; then
    while IFS= read -r line; do
      case "$line" in
        "PASS  "*) npass=$((npass + 1)); ok "$label: ${line#PASS  }" ;;
        "FAIL  "*) bad "$label: ${line#FAIL  }" ;;
      esac
    done <<< "$out"
    [[ $rc -eq 0 ]] || { case "$out" in *"FAIL  "*) ;; *) bad "$label: test process exited $rc without a FAIL line (${out:0:200})" ;; esac; }
    # a test that exits 0 and printed no PASS line ran nothing (a crash swallowed by an exit code, an empty file): red, never green
    [[ $rc -ne 0 || $npass -gt 0 ]] || bad "$label: the test process exited 0 but printed no PASS line (nothing ran)"
    return 0
  fi
  printf '%s\n' "$out"
  if [[ $rc -eq 0 ]] && ! grep -q '^PASS  ' <<< "$out"; then echo "FAIL  a1-owner $label (exit 0 but no PASS line: nothing ran)"; exit 1; fi
  if [[ $rc -eq 0 ]]; then echo "OK    a1-owner $label"; else echo "FAIL  a1-owner $label (exit $rc)"; fi
  exit "$rc"
}

# owner_case_orch_run <label> <test-file> — like owner_case_run, with the fake orchestrator (private tmux socket,
# lib/fake-orchestrator.sh) running; the node test sees A1_OWNER_TMUX_SOCKET. Harness mode stops it afterwards;
# standalone mode exits inside owner_case_run, so the node test kills its private server itself.
owner_case_orch_run() {
  if ! declare -F bad >/dev/null 2>&1 || [[ -z "${OWNER_TOOLS:-}" ]]; then owner_case_standalone_setup; fi
  . "$SUITE_DIR/lib/fake-orchestrator.sh"
  owner_fake_orch_start || { echo "FAIL  a1-owner $1: fake orchestrator did not start" >&2; exit 2; }
  if declare -F bad >/dev/null 2>&1; then owner_case_run "$@"; owner_fake_orch_stop; else owner_case_run "$@"; fi
}
