# Fix: local full merge-check of a hull PR ended with exit 143 (stub mktemp signalled the merge-check)

Bug report (vault): `project/a1-specforge/fixes/2026-12-15-merge-check-hull-sigterm-143.md`.

## Cause (measured, 4 of 4 runs with a signal-sender wrapper as the hull's main process)
`_test-fixtures/a1-outer-sandbox/harness.sh` (stub `mktemp`, case J1/J2/J3 `sigwin-TERM|INT|HUP` in `cases-rundir.sh`) must signal the
TOPMOST `outer-sandbox.sh` process (the hull under test). It took every ancestor whose command line contained the text
`outer-sandbox.sh` anywhere, so also a parent that carries it only as an argument: `pr merge-check --known-good-hull <kg>/outer-sandbox.sh`
(required for a hull-changing PR). That merge-check was the topmost match and got the SIGTERM: exit 143, no JSON, about 12 minutes in
(when the group runner reaches `a1-outer-sandbox/run-tests.sh`). Sender seen by `sigtimedwait`: `si_pid` 190732..190749, `si_code` 0, command line
`env bash <run>/osbx.*/stubs/mktemp -d <run>/sigwin-TERM.*/base/run.XXXXXX`, child of the hull under test, in the suite's process group.
Control: the same run with `origin/main` as head died the same way (the defect is in main's harness).

## Fix
The stub identifies the hull by what a process runs: argv[0] is `outer-sandbox.sh`, or argv[0] is `bash`/`sh` and argv[1] is `outer-sandbox.sh`.
`spawn_osbx` gets an optional `SPAWN_VIA` prefix (empty by default).

## Counter-test
`cases-rundir.sh` J4a/J4b/J4c: a decoy parent whose script name contains `outer-sandbox.sh` runs the J1 setup; it must not be signalled
(J4a: the decoy reports the hull's exit 143), the hull gets the signal (J4b no run dir left, J4c command never started).
- old stub: J4a is the deterministic red proof (the decoy dies on the TERM, so it never writes its exit file); J4b was also red in the measured run but depends on timing (the orphaned hull keeps running) (pass=100 fail=2); with `--known-good-hull .../outer-sandbox.sh` in the driver's argv the old stub ends the whole driver with exit 143
- new stub: pass=102 fail=0 skip=2 (cases-rundir only); full `a1-outer-sandbox/run-tests.sh`: 1013 passed, 0 failed, 11 skipped (was 1010)
- `lint-tests.sh`: exit 0, new=0 stale=0

## Class sweep (every place that finds a process by its command line)
26 sites in code and tests (`pgrep -f`, `/proc/*/cmdline`, `ps -o command|args`), counted by grep over `*.sh *.cjs *.js *.py`:
- 1 finds its signal target ONLY by a command-line substring: the stub above (fixed).
- 2 signal after a substring match but with a pid/pgid as the primary key and a unique token (older than this fix, not changed here; follow-ups): `bin/run-suites-proc.sh:569-571 rs_group_is_fixture` (index of `_test-fixtures/` guards `rs_lock_reap_groups` against pgid reuse; a reused foreign group with that text in an argument would be signalled) and `_test-fixtures/a1-intent/cases/99-suite-meta.sh:90-100 m6_leaks` (error path only, `$WORK` is unique).
- 23 do not signal: 9 count tokenised `sleep` processes (`pgrep -f "sleep $TOKEN"`, `/proc/*/cmdline` scans in cases-activation, cases-signals,
  cases-integrity, cases-hull-integrity, cases-escapes, payload-escapes, 07-bounds b9), 9 wait for a named holder by pid
  (`ps -o command= -p <pid>` in a1-verify, a1-pr-merge-check, a1-suite-runner), 3 prove pid ownership or reuse by pid
  (`rs_lock_is_runner`, `xprov-approve.cjs processInfo`, `cases-hull-integrity.sh:98`), 1 finds a child of a known pid by a unique file name
  (`w_node_child`), 1 mock input (10-doctor-approve), 2 are patterns the workflow lint looks for (not run).
No other site walks ancestors, and none signals a process found only by its command line.
