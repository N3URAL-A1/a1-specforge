# Review round 4 (PR-4, waves 5 + 6): fix evidence

Finding class: single-sample absolute wall-clock budget over a 1 MiB input (MAJOR, test only). A quadratic blow-up on 1 MiB costs
seconds (the old failing input took 7 s); a budget of 100 ms catches nothing more than 500 ms does, but flakes under CPU load.

## Class sweep: every wall-clock assertion in `_test-fixtures/a1-review-verlauf/*.cjs`

Rule applied to all: warm up the exact call, MIN of 3 samples, budget >= 500 ms for 1 MiB work, hang detectors 5 s (the real defect costs 10 s to 60 s).
Shared helper: `timing.cjs` (`minMs`, `LINEAR_BUDGET_MS` 500, `HANG_BUDGET_MS` 5000; not a `*-checks.cjs` file, so the runner skips it).

| # | Check (file) | What is timed | Before | Max seen under load (32x yes) | After |
|---|---|---|---|---|---|
| 1 | CLASS-LINEAR (verlauf-class-checks) | parseBody and spliceBody, 11 inputs | 100 ms, 1 sample, splice not warmed | 121.4 ms (flake) | 500 ms, min of 3, both calls warmed; failures collected so later labels still run |
| 2 | VP-LINEAR (verlauf-parse-checks) | parseBody, 6 inputs | 250 ms, 1 sample | 37 ms | 500 ms, min of 3 |
| 3 | FX4-DUP-LINEAR (fix4-checks) | duplicateKey, 6 inputs | 100 ms, 1 sample, no warm-up | 34 ms | 500 ms, min of 3 after warm-up |
| 4 | VC-BODY-FILE FIFO (verlauf-cli-checks) | CLI refusal of link/dir/FIFO | 20 s (over-loose) | n/a | 5 s |
| 5 | RD-PATH-FIFO (round-checks) | CLI refusal of a FIFO findings file | 1500 x 4 = 6 s | n/a | 5 s (one constant) |
| 6 | RW-FIFO (rows-checks) | in-process refusal of a FIFO | 1500 ms | n/a | 5 s |
| 7 | FAST_NEXT_CALL (fix1-checks) | next CLI call after a failed append (lock left = 10 s) | 2 s | n/a | 5 s |
| 8 | SLOW_BUDGET (fix3-checks) | CLI call (two retries = 20 s) | 15 s | n/a | unchanged (not a 1 MiB budget; the defect costs 20 s) |
| 9 | FX4-LOCK-ERROR (fix4-checks) | CLI call, "must not wait the retry time" | 5 s | n/a | unchanged |

Class size: 9 wall-clock assertions (3 linear-time budgets over 1 MiB inputs, 5 hang detectors tightened or normalised, 2 left as they were).

## Budget machinery goes red for a quadratic defect

`CLASS-LINEAR-MUTANT` re-inserts the defect of round 2 input C as a function (a marks copy per item, 70000 items) and requires it to take
>= 500 ms in one sample, while the linear pass stays under 500 ms. A budget that can no longer be reached by the quadratic function fails the case.

## Minor findings

- m1 `no_log_with_rows`: `loadModel` refuses exit 2 before `assertPinned` when the log is absent and the rows file is not empty; the documented repair of
  `rows_untrusted` (cut the stray rows) would have destroyed the evidence. Tests VC-NOLOG-WITH-ROWS, VC-NOLOG-ROWS-EMPTY. The doubled
  `rows_untrusted: rows_untrusted:` prefix is dropped in `reportUsage` (VC-MSG-NO-DOUBLE-PREFIX).
- m2 `05-merge.md` 5.2b: separate tests for the edit and the re-view ("repaired, re-check skipped (gh pr view failed)"), `unverified` line when check says `verifiable:false`.
  Tests WR-MERGE-RECHECK-SKIPPED, WR-MERGE-EDIT-FAILED, WR-MERGE-UNVERIFIED. Default path of a1-pr-review stays 1058 (budget 1058, no raise).
- m3 `03-draft.md`: Known Issues and Samuel bullets say a mention of the block is written `Verlauf-Block`; step 3.4 runs `review verlauf check` on the draft; `--out` path quoted.
- m4 feature-map `review-verlauf-cli`: the reach runs `review round --blockers 0 --majors 0` first and expects `rounds=1`.
- m5 `splice` resolves `--out` last, so a refused call (`no_gate_log`, `body_file_untrusted`) creates nothing (VC-REFUSED-WRITES-NOTHING).
- m6 ino/dev re-check after open: `readBodyFile` is exported and tested with a patched `fs.fstatSync` (VC-BODY-FILE-INODE), so mutant X2 no longer survives.

## Load run (hull, one call): 3 x `a1-review-verlauf` with 32 `yes >/dev/null &` (load 34.8 on 24 cores, killed in the same call)

Run 1, 2, 3: 0 FAIL, 601 passed each. Worst measured (min of 3): CLASS-LINEAR round 2 input C parse 31.5 ms, splice 36.4 ms (budget 500 ms);
VP-LINEAR max 25.4 ms. Red proof (git archive of HEAD plus the new tests, one hull call): 7 FAIL of the new cases
(VC-NOLOG-WITH-ROWS, VC-MSG-NO-DOUBLE-PREFIX, VC-REFUSED-WRITES-NOTHING, VC-BODY-FILE-INODE, WR-DRAFT-STEP, WR-MERGE-RECHECK-SKIPPED, WR-MERGE-UNVERIFIED); all green after the fix.
