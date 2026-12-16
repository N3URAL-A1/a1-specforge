#!/usr/bin/env bash
# Fixture: the fail-open hook runtime and the context-pressure gate (spec 056-context-pressure-gate).
#
# Each *-checks.cjs file of this directory is a self-contained node test that starts the real hook (or the
# fixture entry built on the runtime) as a child process. This runner executes them in sorted order, counts their
# PASS / FAIL / SKIP lines and checks that nothing touched ~/.claude. Large inputs are generated at run time inside
# the scratch tree; nothing above 1 MB is committed. The log dir of every case is a scratch dir (A1_HOOK_LOG_DIR).
#
# The exact list of check files is pinned below (Wave 4): runtime (W1), log (W2), measure (W3), gate and attack (W4).
# fs-spy.cjs, proc-lib.cjs, gen-transcript.cjs and fixture-hook.cjs are helpers, not check files.
set -u

SUITE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FX_DIR="$(cd "$SUITE_DIR/.." && pwd)"
. "$FX_DIR/lib/tmp.sh" || exit 2
export LC_ALL=C

pass=0
fail=0
skipped=0

mk_workdir WORK a1-context-pressure
mkdir -p "$WORK/home" "$WORK/tmp" || exit 2
export HOME="$WORK/home"
export TMPDIR="$WORK/tmp"

files=()
for f in "$SUITE_DIR"/*-checks.cjs; do
  [[ -f "$f" ]] && files+=("$f")
done

EXPECTED_FILES="attack-checks.cjs gate-checks.cjs log-checks.cjs measure-checks.cjs runtime-checks.cjs"
found_names=""
for f in "${files[@]}"; do
  found_names="${found_names:+$found_names }$(basename "$f")"
done
if [[ "$found_names" == "$EXPECTED_FILES" ]]; then
  echo "PASS  RT-CHECK-FILES the exact check-file list: $found_names"
  pass=$((pass + 1))
else
  echo "FAIL  RT-CHECK-FILES want [$EXPECTED_FILES] found [$found_names] in $SUITE_DIR"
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
  echo "PASS  RT-NO-HOME-CLAUDE the scratch HOME holds no .claude dir after the run"
  pass=$((pass + 1))
else
  echo "FAIL  RT-NO-HOME-CLAUDE $HOME/.claude exists"
  fail=$((fail + 1))
fi

echo "skipped: $skipped"
echo "a1-context-pressure: $pass passed, $fail failed"
[[ $fail -eq 0 ]]
