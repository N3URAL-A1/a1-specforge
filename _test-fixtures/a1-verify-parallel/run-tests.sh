#!/usr/bin/env bash
# Fixture suite: a1-verify-parallel (spec 059-merge-queue-relief, wave 19, FR-033..FR-036): parallel first runs of the lazy merge-check path.
#
# What it proves, black-box through the real runVerify of the tree under test (the way `pr merge-check` calls it, inside the hull):
#   settings-checks.cjs  the settings come from the BASE commit, a bad key gives a serial run with a reason (VP-SET-*, VP-HEAD-IGNORED, VP-NEWSUITE-ALONE)
#   pool-checks.cjs      worker limit, start order, rest alone after the pool, pair and same-command rules, gates first, a dead pool, serial paths
#                        (VP-MAX, VP-ORDER-START, VP-ALONE-AFTER, VP-PAIR, VP-SAMECMD, VP-ONCE, VP-POOLDEAD, VP-GATES-FIRST, VP-PATHS-SERIAL)
#   settle-checks.cjs    the report equals the serial report, base and retry alone, red stays red, kill switches (VP-EQUAL-*, VP-FLAKY-RED, VP-BASERED,
#                        VP-BASE-ALONE, VP-RETRY-ALONE, VP-REAL-RED-10, VP-KILL-*, VP-ROLLBACK-1LINE, VP-LINES)
#   harden-checks.cjs    hardening of the pool, backlog of wave 19 (VP-HARD-STALL, VP-HARD-EXIT-STATUS, VP-HARD-EXIT-SIGNAL, VP-HARD-ORPHAN, VP-HARD-SPAWNERR-FIRST, VP-HARD-REFREEZE, VP-HARD-STALL-COLUMNS, VP-HARD-FIFO, VP-HARD-SYMLINK, VP-HARD-BIGFILE):
#                        a stopped pool, the pool exit status, an orphaned pool, a spawnError entry of a living pool; they signal only processes they started
# scene.cjs holds the shared helpers: a git scene with stub commands that write start and end times (no real suite is started), the child that calls
# runVerify, the timeline maths. The four programs run side by side; the timing cases use long stub times and compare relative durations (VP-HARD-* also check an upper bound, set well above what a loaded host needs), so a loaded host does not turn them red.
#
# Red against the base archive: A1_FX_SHARED=<git archive of the base>/_shared bash run-tests.sh (the tests are the new ones, the tree is the old one):
# the library files are missing and no report has a `parallel` field, so every case that needs the pool or the field goes red.
#
# Mutants: M1..M27 (M1..M15 of the plan step 4, M16/M17 of the review round, M18..M21 of the hardening: M18 no SIGCONT -> VP-HARD-STALL, M19 exit status unchecked -> VP-HARD-EXIT-*, M20 no ppid interval -> VP-HARD-ORPHAN, M21 spawnError of a living pool ignored -> VP-HARD-SPAWNERR-FIRST, M22 no SIGKILL of the suite group -> VP-HARD-REFREEZE, M23 plain sum as pool limit -> VP-HARD-STALL, M24 pid file opened blocking -> VP-HARD-FIFO, M25 ps without -ww -> VP-HARD-STALL-COLUMNS, M26 symlink followed -> VP-HARD-SYMLINK, M27 no file/size check -> VP-HARD-BIGFILE), one edit each on a copy of _shared, see mutants.cjs for the table (needle, edit, the case that must go red):
#   A1_VP_MUTANTS=1 bash _test-fixtures/a1-verify-parallel/run-tests.sh [M1 M2 ...]      (about 15 minutes for all, not part of the normal run)
#   M1 head settings -> VP-HEAD-IGNORED | M2 invalid settings parallel -> VP-SET-UNKNOWNID | M3 retry in pool -> VP-RETRY-ALONE | M4 base in pool -> VP-BASE-ALONE
#   M5 green retry replaces red -> VP-FLAKY-RED | M6 missing result passes -> VP-POOLDEAD | M7 finish order -> VP-EQUAL-GREEN | M8 unnamed joins pool -> VP-NEWSUITE-ALONE
#   M9 pair rule gone -> VP-PAIR | M10 pool before gates -> VP-GATES-FIRST | M11 constant ignored -> VP-KILL-CONST | M12 worker limit ignored -> VP-MAX
#   M13 same-command rule gone -> VP-SAMECMD | M14 rest with the pool -> VP-ALONE-AFTER | M15 bare path uses the pool -> VP-PATHS-SERIAL
#   M16 serialSuites not passed on by pr-merge-check.cjs -> VP-KILL-CLI | M17 `parallel` dropped from suites -> VP-KILL-CLI
# M12..M15 guard cases that are green on the base too (everything is serial there), M11 is red on the base only through the missing file.
#
# Not named run*.sh siblings on purpose: scene.cjs, *-checks.cjs and mutants.cjs are helpers, the runner picks only this file.

unset A1_VAULT_ROOT A1_VAULT_WRITER_HOST A1_HOST_ID
set -u
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../.." && pwd)"
export GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0
export A1_FX_SHARED="${A1_FX_SHARED:-$REPO_ROOT/_shared}"

if [[ "${A1_VP_MUTANTS:-}" == "1" ]]; then
  exec node "$HERE/mutants.cjs" "$@"
fi

mk_workdir WORK a1-verify-parallel
pass=0; fail=0
ok()  { echo "PASS  $1"; pass=$((pass + 1)); }
bad() { echo "FAIL  $1"; fail=$((fail + 1)); }

PARTS="settings-checks pool-checks settle-checks harden-checks"
pids=""
for part in $PARTS; do
  node "$HERE/$part.cjs" > "$WORK/$part.out" 2>&1 &
  pids="$pids $!"
done
i=0
for part in $PARTS; do
  i=$((i + 1))
  pid="$(echo "$pids" | awk -v n="$i" '{print $n}')"
  wait "$pid"; rc=$?
  n=0
  while IFS= read -r line; do
    case "$line" in
      "PASS  "*) ok "${line#PASS  }"; n=$((n + 1)) ;;
      "FAIL  "*) bad "${line#FAIL  }"; n=$((n + 1)) ;;
    esac
  done < "$WORK/$part.out"
  if (( n == 0 )); then bad "$part printed no case line (rc $rc): $(head -c 300 "$WORK/$part.out")"; fi
  if (( rc != 0 )) && ! grep -q '^FAIL  ' "$WORK/$part.out"; then bad "$part exited $rc without a FAIL line: $(tail -c 300 "$WORK/$part.out")"; fi
done

echo "a1-verify-parallel: $pass passed, $fail failed"
[[ $fail -eq 0 ]]
