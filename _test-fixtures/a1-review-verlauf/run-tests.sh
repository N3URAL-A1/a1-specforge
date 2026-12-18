#!/usr/bin/env bash
# Fixture: the review-rounds class sweep (spec 057-review-rounds-class-sweep, roadmap 062): gate-log extras and the pinned
# rows library, `review round --findings`, `review sweep`, the Review-Verlauf block parser and the merge-check reasons.
#
# Each *-checks.cjs file of this directory is a self-contained node test; this runner executes them in LC_ALL=C order and
# counts their PASS / FAIL / SKIP lines. gate-lib.cjs is a helper, not a check file. Large inputs are generated at run
# time inside the scratch tree; nothing above 1 MB is committed. The exact list of check files is pinned below (Wave 7).
set -u

SUITE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FX_DIR="$(cd "$SUITE_DIR/.." && pwd)"
. "$FX_DIR/lib/tmp.sh" || exit 2
export LC_ALL=C

pass=0
fail=0
skipped=0

mk_workdir WORK a1-review-verlauf
mkdir -p "$WORK/home" "$WORK/tmp" || exit 2
export HOME="$WORK/home"
export TMPDIR="$WORK/tmp"

# The exact list of check files (LC_ALL=C order). A file on disk that is not listed, or a listed file that is missing, is a FAIL:
# a check file nobody registered would silently not run, a deleted one would silently shrink the suite.
EXPECTED_FILES="compat-checks.cjs fix1-checks.cjs fix2-checks.cjs fix3-checks.cjs fix4-checks.cjs merge-checks.cjs pin-checks.cjs round-checks.cjs rows-checks.cjs sweep-checks.cjs verlauf-class-checks.cjs verlauf-cli-checks.cjs verlauf-parse-checks.cjs wiring-checks.cjs"
files=()
for name in $EXPECTED_FILES; do
  [[ -f "$SUITE_DIR/$name" ]] && files+=("$SUITE_DIR/$name")
done
on_disk=""
for f in "$SUITE_DIR"/*-checks.cjs; do
  [[ -f "$f" ]] && on_disk="${on_disk:+$on_disk }$(basename "$f")"
done

if [[ "$on_disk" == "$EXPECTED_FILES" ]]; then
  echo "PASS  RV-CHECK-FILES ${#files[@]} check file(s), the exact list"
  pass=$((pass + 1))
else
  echo "FAIL  RV-CHECK-FILES on disk [$on_disk] differs from the pinned list [$EXPECTED_FILES]"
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
  echo "PASS  RV-NO-HOME-CLAUDE the scratch HOME holds no .claude dir after the run"
  pass=$((pass + 1))
else
  echo "FAIL  RV-NO-HOME-CLAUDE $HOME/.claude exists"
  fail=$((fail + 1))
fi

echo "skipped: $skipped"
echo "a1-review-verlauf: $pass passed, $fail failed"
[[ $fail -eq 0 ]]
