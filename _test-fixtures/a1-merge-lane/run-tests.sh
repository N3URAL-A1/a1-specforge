#!/usr/bin/env bash
# Fixture: merge-queue relief (spec 059, roadmap 066). Wave 1 holds the branch-delete guard (`pr branch-delete`) and the lint rule
# `branch_delete_chained`; wave 12 (guard-lease-checks.cjs) holds the lease push of `pr branch-delete` and the skill-text pins BL-SKILL-*; later waves add the lane classifier, the merge-check lane, the regeneration and the carry-over.
#
# Each *-checks.cjs file of this directory is a self-contained node test; this runner executes them in LC_ALL=C order and counts
# their PASS / FAIL / SKIP lines. lane-lib.cjs is a helper, not a check file. At least one check file must exist (a runner that finds
# none would be green over nothing); Wave 8 pins the exact list.
set -u

SUITE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FX_DIR="$(cd "$SUITE_DIR/.." && pwd)"
. "$FX_DIR/lib/tmp.sh" || exit 2
export LC_ALL=C

pass=0
fail=0
skipped=0

mk_workdir WORK a1-merge-lane
mkdir -p "$WORK/home" "$WORK/tmp" || exit 2
export HOME="$WORK/home"
export TMPDIR="$WORK/tmp"

files=()
for f in "$SUITE_DIR"/*-checks.cjs; do
  [[ -f "$f" ]] && files+=("$f")
done

if [[ ${#files[@]} -ge 1 ]]; then
  echo "PASS  ML-CHECK-FILES ${#files[@]} check file(s) found"
  pass=$((pass + 1))
else
  echo "FAIL  ML-CHECK-FILES no *-checks.cjs file in $SUITE_DIR"
  fail=$((fail + 1))
fi

count_lines() { # <prefix> <text>: number of lines that start with the prefix
  local n
  n="$(printf '%s\n' "$2" | grep -c "^$1  ")" || true
  printf '%s' "${n:-0}"
}

for f in "${files[@]}"; do
  name="$(basename "$f")"
  out="$(node "$f" 2>&1)"
  rc=$?
  printf '%s\n' "$out"
  p="$(count_lines PASS "$out")"
  b="$(count_lines FAIL "$out")"
  s="$(count_lines SKIP "$out")"
  pass=$((pass + p))
  fail=$((fail + b))
  skipped=$((skipped + s))
  if [[ $rc -ne 0 && $b -eq 0 ]]; then
    echo "FAIL  harness $name exit $rc"
    fail=$((fail + 1))
  fi
done

if [[ ! -e "$HOME/.claude" ]]; then
  echo "PASS  ML-NO-HOME-CLAUDE the scratch HOME holds no .claude dir after the run"
  pass=$((pass + 1))
else
  echo "FAIL  ML-NO-HOME-CLAUDE $HOME/.claude exists"
  fail=$((fail + 1))
fi

echo "skipped: $skipped"
echo "a1-merge-lane: $pass passed, $fail failed"
[[ $fail -eq 0 ]]
