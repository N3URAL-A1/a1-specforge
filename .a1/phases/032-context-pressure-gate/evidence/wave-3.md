# Wave 3 evidence (lane measure, spec 056-context-pressure-gate, roadmap 032-context-pressure-gate)

Base: origin/main b21a42d. Worktree: a1-worktrees/032-measure, branch feature/032-measure. All runs inside the hull
(`_shared/bin/outer-sandbox.sh`).

## Baseline
- `_shared/lib/context-pressure.cjs` absent at the base (git archive b21a42d), `_test-fixtures/a1-context-pressure/` absent.
- Module count of `_shared/lib/*.cjs` before: see `ls` at base; after: +1.

## Red proof against the base (`git archive b21a42d` plus the new check files)
`node measure-checks.cjs` -> `measure-checks: 0 passed, 43 failed, 0 skipped` (every case FAIL: `module missing: MODULE_NOT_FOUND`).

## Green (hull)
`node _test-fixtures/a1-context-pressure/measure-checks.cjs` -> `measure-checks: 43 passed, 0 failed, 0 skipped`.
- 100 MB generation: 34-106 ms (writeSync in 1 MiB blocks); 5 reads of the record 512 KB before the end: 0-1 ms each.
- MS-MEMORY (fresh child process, 100 MB file plus a file whose window holds two 4 MB lines): peak RSS 74-98 MiB
  (node baseline 46 MiB, limit 128 MiB; a whole-file read would exceed 146 MiB).

## Mutants (one exact-once replacement in a hull scratch copy of `_shared/lib/context-pressure.cjs`)
| Mutant | Red cases |
|---|---|
| forward scan, first match wins | MS-LAST-WINS, MS-COMPACT |
| sidechain filter removed | MS-SIDECHAIN |
| non-integer field counted as 0 | MS-NONINT-SKIP (first attempt stayed green: all bad records had one field, sum 0 was dropped by the synthetic rule; companion field added to the cases) |
| chunk carry dropped | MS-CHUNK-SPAN, MS-HUGE-LINE, MS-512K, MS-MEMORY |
| partial first line parsed | MS-PARTIAL-FIRST |
| first line always skipped | MS-FIRST-LINE-AT-0 (+ nine more cases that use line 1) |
| `>=` to `>` | MS-BOUND-200K, MS-BOUND-1M, MS-CAP-2M, MS-ODD-WINDOW |
| caps removed | MS-BOUND-1M, MS-CAP-2M, MS-COMPACT |
| floor arithmetic instead of cross-multiplication | MS-ODD-WINDOW |
| window minimum 1000 -> 999 | MS-WIN-RANGE |
| synthetic (sum 0) filter removed | MS-SYNTHETIC |
| percent rounded instead of floored | MS-FORMAT |
| k floored instead of rounded | MS-FORMAT |
| payload window ignored | MS-WIN-PAYLOAD, MS-WIN-RANGE, MS-SWITCH |
| lstat check removed and O_NONBLOCK removed | MS-REASON-SYMLINK red; the FIFO case hangs in the blocking open (run killed by `timeout 25`, rc 124) |

Note: removing only the `lstat` check keeps the FIFO case green (the `fstat` check after the open catches it); removing
only `O_NONBLOCK` keeps it green (the `lstat` check catches it first). Both layers are needed to reach the hang.

## Gates (hull)
- `bash bin/run-suites.sh a1-gates-lint a1-ci-audit` -> PASS (a1-ci-audit 1161, a1-gates-lint 117 + wave14 50 + wave13 10).
- `bash bin/run-suites.sh --check-groups` -> `check-groups: ok, 77 suites in 2 ci jobs`.
- `bash _test-fixtures/lib/lint-tests.sh` -> `new=0 stale=0`; `lint-prod-rm.sh` -> `findings=0`.
- `node bin/check-unicode-safety.cjs` -> `0 hit(s) in 2297 text files`; files pure ASCII (`LC_ALL=C grep -P '[^\x00-\x7F]'` = 0).
- `node --check` of the three new `.cjs`: ok. Sizes: context-pressure.cjs 208 lines, gen-transcript.cjs 133, measure-checks.cjs 442; every function below 50 lines.

## Findings worth the main session's attention
- The scratch cleaner `_test-fixtures/lib/safe-tmp.cjs` (`chmodNoFollow`) opens every entry with `O_RDONLY|O_NOFOLLOW` and no
  `O_NONBLOCK`: a FIFO left in a `mkWork` tree blocks the process at exit forever (`wait_for_partner`). MS-REASON-FIFO removes its
  FIFO itself with `fs.unlinkSync` in a `finally`. Wave 4 cases that create a FIFO (ATK-24, ATK-25) must do the same. `_test-fixtures/lib/*` was not touched.
