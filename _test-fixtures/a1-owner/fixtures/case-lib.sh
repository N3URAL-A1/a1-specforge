#!/usr/bin/env bash
# Shared setup of the a1-owner cases (wave 1). Source it; do not execute it.
#   . "$(cd "$(dirname "${BASH_SOURCE[0]}")/../fixtures" && pwd)/case-lib.sh" || exit 2
#   owner_case_setup           # guard + tree copy; sets REPO_ROOT, FIXTURES, WORK, TREE; exports HOME, A1_TREE
# A case stays runnable on its own: it needs only _test-fixtures/lib/tmp.sh and a TMPDIR below the sandbox root.

OWNER_SANDBOX_ROOT="/var/tmp/ai-harness-7"

owner_case_setup() {
  FIXTURES="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  REPO_ROOT="$(cd "$FIXTURES/../../.." && pwd)"
  . "$REPO_ROOT/_test-fixtures/lib/tmp.sh" || exit 2
  local real_tmp real_root
  real_tmp="$(cd "${TMPDIR:-/nonexistent}" 2>/dev/null && pwd -P)" || { echo "FAIL  harness (a1-owner): TMPDIR is not a directory" >&2; exit 2; }
  real_root="$(cd "$OWNER_SANDBOX_ROOT" 2>/dev/null && pwd -P)" || { echo "FAIL  harness (a1-owner): sandbox root $OWNER_SANDBOX_ROOT missing" >&2; exit 2; }
  if [[ "$real_tmp" != "$real_root" && "$real_tmp" != "$real_root"/* ]]; then
    echo "FAIL  harness (a1-owner): TMPDIR $real_tmp is outside $OWNER_SANDBOX_ROOT; refusing to run" >&2; exit 2
  fi
  mk_workdir WORK a1-owner
  case "$WORK" in "$real_root"/*) ;; *) echo "FAIL  harness (a1-owner): scratch root $WORK is outside the sandbox" >&2; exit 2 ;; esac
  # The suite home is below the sandbox; HOME is never the passwd home here.
  export HOME="$WORK/home"; mkdir -p "$HOME"
  # Tree COPY with the owner-home module swapped: the only way into test mode (no env switch exists in production).
  if [[ -L "$REPO_ROOT/_shared" ]]; then echo "FAIL  harness (a1-owner): _shared is a symlink" >&2; exit 2; fi
  TREE="$WORK/tree"; mkdir -p "$TREE"
  cp -R "$REPO_ROOT/_shared" "$TREE/_shared"
  cp "$FIXTURES/owner-home-fake.cjs" "$TREE/_shared/lib/xprov-owner-home.cjs"
  export A1_TREE="$TREE" A1_REPO_ROOT="$REPO_ROOT"
}
