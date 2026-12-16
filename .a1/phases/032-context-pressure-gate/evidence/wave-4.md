# Wave 4 evidence: gate entry, registry row, fail-open attack list, canary, timing, a1-owner pin

Feature 032-context-pressure-gate, spec 056. Base of the wave: 4e175a7 (Waves 1-3 combined, on origin/main 595ca45).
Every run inside the outer hull (`_shared/bin/outer-sandbox.sh`). SC-006 (live smoke) is NOT part of this evidence: the main
session runs it on the host (open decision 12).

## Baseline (before the wave, hull)
- `ls _test-fixtures/*/run*.sh | wc -l` = 77 (README already says 77).
- `a1-context-pressure` 186 passed (runtime 47, log 94, measure 43, runner 2), `a1-owner` 1106, `a1-gates-lint` 117 + 10 + 50.
- `hooks/hooks.json` sha256 `3487a06f4b20eac83a5e4e779e1a9f40a0ac2ee011a4a7a73f9d8c84b562150f`.

## Red proof against the base (`git archive 4e175a7` + the new test files, hull scratch)
- `gate-checks.cjs`: 0 passed, 28 failed (no hook file, no registry row).
- `attack-checks.cjs`: 3 passed, 64 failed. The 3 passes are ATK-13, ATK-14, ATK-47: they drive the fixture entry on the
  existing runtime (handler throws, handler returns `decision: block`, floated rejection), so they prove the runtime, not the new hook.
- First drafts of the five matrix cases GT-TRANSCRIPT-UNCHANGED, GT-SPY-WRITES, GT-SPY-NO-NET, GT-SKIP-NO-OPEN and the lint case were
  green at the base (guards that hold when nothing runs). They now require that the hook ran (one gate log line) and that the lint saw the row.
- `a1-owner` red before the pin: `1105 passed, 1 failed` (`hooks.json, the consent hook files ... byte-identical to the base commit manifest`,
  reason `added: hooks/context-pressure-hook.cjs`). Green after the pin: `1106 passed, 0 failed`.

## Green
- `a1-context-pressure`: 327 passed, 0 failed (runtime 82, log 102, measure 44, gate 30, attack 67, runner 2; counts after the review round, which added GT-LIB-MISSING; the 282 of the first
  Wave 4 run was measured before the runtime and log suites of the merged waves 1-3 were counted in full).
  gate-checks 29 (before the review round) = 6 matrix runs + 4 shared guards (GT-TRANSCRIPT-UNCHANGED, GT-SPY-WRITES, GT-NO-CONTEXT, GT-SPY-NO-NET) + 3 event + 3 shape + 1 repeat
  + 3 static + 2 registry + 5 canary + 2 timing; attack-checks 67 = ATK-01..50 plus the sub-variants (34a-d, 35a-h, 48a-c, 48d, 49a-c, 31x, 47b);
  ATK-11 runs (the hull is not root).
- Attack list: all 50 inputs (S01..S18 included) exit 0, empty stderr, stdout empty or one `systemMessage`-only line, at most one valid log line, wall time < 1500 ms.
- Canary (CAN-*): the canary string, every transcript path and the cwd occur 0 times in `hook-log.jsonl`, `hook-log.jsonl.1` (rotation proven by the
  existing `.1`), stdout and stderr, for ok, warn, high, unknown and the `Stop<canary>` event variant.
- Timing (TIME-100MB): 100 MB transcript generated in 40 ms; 5 runs, wall 18, 16, 15, 16, 16 ms, logged `duration_ms` 3, 4, 4, 3, 3, outcome `advised`.
  TIME-OPEN (stdin never closed): exit 0, empty stdout, log `timeout`, within 1500 ms.
- Spy (GT-SPY-*): in the ok, warn, high, unknown and inferred runs the only write-opens are below `A1_HOOK_LOG_DIR`, no `fetch`/`WebSocket` call, the only loaded
  modules are `fs`, `path`, the entry and the two repo modules.

## Mutants (hull scratch copy, exactly-once replacements, driver kept outside the repo; `RED` = the named label FAILs)
| Mutant | Named label | Result |
|---|---|---|
| entry requires `child_process` | GT-REQUIRE-SCAN | RED (also GT-TOKEN-SCAN, GT-SPY-NO-NET) |
| entry calls `fetch('http://127.0.0.1:9')` | GT-TOKEN-SCAN, GT-SPY-NO-NET | RED |
| event check removed | GT-EVENT-SKIP, GT-SKIP-NO-OPEN | RED |
| warn advice text one word changed | GT-S-WARN (plan: GT-S1-WARN) | RED |
| `ok` mapped to advise (bucket check removed, formatter fed `warn`) | GT-S-OK | RED |
| payload window ignored (always inferred) | GT-S-WARN (log `window_source`) | RED |
| debug file written to `payload.cwd` | GT-SPY-WRITES | RED (also GT-TRANSCRIPT-UNCHANGED) |
| transcript path appended to the log `hook` field (runtime copy: id validator bypassed, 3 edits) | CAN-PATH | RED (also CAN-CANARY) |
| registry `warning` -> `blocking` | GT-GATES-LINT | RED (also GT-REGISTRY-ROW) |
| output filter bypassed in the runtime copy | ATK-14 | RED |
| `SIGTERM` removed from the end signals | ATK-45 | RED (only this case) |
| `unhandledRejection` handler removed (single) | ATK-47 | NOT RED: equivalent mutant, see Findings |
| `uncaughtException` AND `unhandledRejection` handlers removed | ATK-47 | RED: ATK-47b (the preload-floated rejection) |
| `O_NONBLOCK` removed from the transcript open | ATK-25 | RED (blocking open of the swapped FIFO, killed at 5 s) |
| `O_NOFOLLOW` removed from the log open | ATK-38 | RED (only this case; needs a private 0600 link target, else the mode check hides it) |
| log dir `lstat` -> `stat` | ATK-16 | RED |
| `A1_HOOK_LOG=off` ignored | ATK-18 | RED |
| disable list item not trimmed | ATK-48a | RED |
| relative `A1_HOOK_LOG_DIR` accepted | ATK-49a, ATK-49b | RED |
| rotation never happens | ATK-41 | RED |
| log try/catch removed | ATK-46 | RED (hang until killed: see Findings) |

## Final verification (hull, no edit in flight)
- `bin/run-suites.sh a1-context-pressure a1-owner a1-gates-lint a1-ci-audit a1-disposition a1-workflow-lint a1-retro-validate a1-vault-fallback a1-tmp-hygiene unicode-safety a1-pr-review`:
  all PASS (a1-owner 1106 + routing-doc 132, a1-context-pressure 282, a1-gates-lint 117/50/10, a1-ci-audit 1161, a1-disposition 397, a1-workflow-lint 129,
  a1-retro-validate 120, a1-vault-fallback 24, a1-tmp-hygiene 84, unicode-safety 25, a1-pr-review 177).
- `--check-groups`: `ok, 78 suites in 2 ci jobs`. `lint-tests.sh`: `files=627 ... new=0 stale=0`. `lint-prod-rm.sh`: `findings=0`.
  `check-unicode-safety.cjs`: `0 hit(s) in 2312 text files`; the changed files are pure ASCII (`grep -P '[^\x00-\x7F]'` = 0 hits).
  `node --check` ok on the new `.cjs` files. `git diff --quiet 4e175a7 -- hooks/hooks.json`: unchanged, sha256 as above.
- Full hull run `bash bin/run-suites.sh`: 78 suites, all PASS, 0 FAIL, exit 0, 569 s, `.a1/learnings` and `.a1/phases` unchanged during the run.
- Sizes: hooks/context-pressure-hook.cjs 24 lines, fs-spy.cjs 118, gate-checks.cjs 465, attack-checks.cjs 433; every function below 50 lines.
- a1-owner pin: `hooks/context-pressure-hook.cjs` sha256 `96ce909a7e515e8714c9936e1b302f16947af1eba7fb0dcf6a7ab83848c58422` (re-pinned in the review round to `b6dd686fb652d1a2f2932f02b019a38f4e68aa2b96f4aa0b6b6207f50318b540`) in `consent-base.json`
  (note sentence "Updated by spec 056"), `ADDED_BY_056` and the count `18 + ADDED_BY_041.length + ADDED_BY_056.length` in `invariants-checks.cjs`. Samuel reviews this diff.
  Any later edit of the hook entry must re-pin.

## Findings for the main session
1. RESOLVED (the spec example US-056-1-S1 is now corrected to 500k in the spec and the plan; "spec not edited" below is outdated). Spec defect found in this wave: US-056-1-S1 and the FR-015 AC say 640 000 tokens at a 1M window is `warn`.
   FR-013 gives high = min(80 % x 1M, 600k) = 600k, and Wave 3 pins 600000 as `high` (MS-BOUND-1M). So 640k is `high`; the "warn, 64% of 1M (640k tokens)"
   line cannot be produced. This wave follows FR-013: GT-S-WARN uses 500k (`warn, 50% of 1M (500k tokens)`), GT-S-S1-640K documents the literal S1 input as
   `high, 64% of 1M (640k tokens)`, GT-S-HIGH keeps 650k. The same holds for 150k without `context_window`: inferred window 200k puts 150k in `warn`
   (75%), not `ok` as US-056-1-S2 reads for the 1M payload; GT-S-OK (150k, 1M payload) is `ok` and GT-S-INFERRED (150k, no window) is `warn`.
   SC-006 (live) is unaffected (a fresh session is `ok`). Fix options: change the S1 example to <= 599999 tokens, or the thresholds.
2. Equivalent mutant: removing only the `unhandledRejection` handler changes nothing in Node 24, because the default for an unhandled rejection is to raise
   it as an uncaught exception, which the `uncaughtException` handler already ends with exit 0. ATK-47/47b stay green; removing both handlers turns ATK-47b red.
3. Runtime hazard, not changed (runtime is outside the Wave 4 write set): `finish()` sets `done = true` first. If anything after that throws (the mutant
   "log try/catch removed" does), the uncaught handler calls `finish` again, which returns at once, and the process never exits while stdin stays open;
   it lives until Claude Code's own timeout. With the current try/catch around the log and stdout writes nothing throws there (ATK-46 guards it).
   A hardening for the runtime lane: `try { ... } finally { exitZero(); }` inside `finish`.
4. ATK-44 (SIGPIPE) has no mutant that turns it red: Node ignores SIGPIPE by default and the held-open run ends at the watchdog with exit 0 either way.
5. The scratch cleaner `safe-tmp.cjs` blocks at exit on a FIFO left in a `mkWork` tree: ATK-24 and ATK-25 remove their FIFOs in a `finally`.

## Review round (Samuel + Reinhard on 9d4a0b7: no BLOCKER, no MAJOR)
Red proof: `git archive 9d4a0b7` + the new test files, one hull call: `a1-context-pressure` 326 passed, 1 failed (GT-LIB-MISSING: exit 1, `Cannot find module`
stack trace on stderr). Green after the fix: 327 passed, 0 failed.
1. SEC-1 (MINOR) `hooks/context-pressure-hook.cjs`: the two requires sit in a try/catch; a load failure leaves `libs = null`, the hook does nothing and ends with
   exit 0, empty stderr, empty stdout (no `process.exit`). 30 lines, ASCII. New case GT-LIB-MISSING (copy of the hook in a scratch tree without `_shared/`).
   Re-pinned in `consent-base.json`: `b6dd686fb652d1a2f2932f02b019a38f4e68aa2b96f4aa0b6b6207f50318b540`; the pin note names no hash, so it is unchanged. a1-owner 1106 passed.
2. NIT `consent-base.json`: the space after the colon of the `hooks/hooks.json` line is back; the diff against origin/main shows only the new entry and the note.
3. MINOR `gate-checks.cjs` canary: `prefillLog` writes 1 MiB minus 2 lines, so runs 1-3 append to the old file and run 4 rotates it into `.1`. CAN-RUNS asserts
   both files hold `context-pressure` lines and 5 hook lines in total; CAN-CANARY asserts `.1` holds a hook line and zero canary hits. Mutant (runtime copy writes
   the prompt into the log line of the `ok` run only, which rotates into `.1`): CAN-CANARY RED with "canary in .1".
4. MINOR `attack-checks.cjs` ATK-41: each run asserts `r.ms < MAX_MS`; the `context-pressure` lines over both files are between 1 and 20 with valid values.
   Mutant (every log line written twice): ATK-41 RED with "context-pressure lines 40".
5. NITs: comment at GT-TOKEN-SCAN (literal scan, the fs spy is the second layer); comment at ATK-38 and ATK-49c (`logDir` is a missing folder, the generic
   "at most 1 line" assert is trivially true, each case asserts non-writing itself); ATK-49c now also asserts no log dir was created and `/dev/null` is still a device.
6. This evidence: counts, finding 1 and the pin updated.
## SC-006 live smoke (main session, host, 2026-12-16 14:55 UTC)

Scratch `settings.json` holding only the Stop hook `node --disable-sigusr1 <WT>/hooks/context-pressure-hook.cjs || exit 0` (timeout 5),
`A1_HOOK_LOG_DIR=<scratch>/log`, `claude -p "reply with ok" --settings <scratch>/settings.json --output-format stream-json --verbose --include-hook-events`
(Claude Code 2.1.347, session persistence on).

- Exit 0, result `subtype: success`, `is_error: false`.
- Two `hook_response` events for `Stop` (the host's global Stop hook and this one), both `exit_code: 0`, `outcome: success`.
- `<scratch>/log/hook-log.jsonl` holds exactly one line: `hook: context-pressure`, `event: Stop`, `outcome: silent`, `bucket: ok`,
  `tokens: 59473`, `window: 1000000`, `window_source: payload`, `duration_ms: 3`, `error_class: null`. Real payload, real transcript.
- `sha256` of `~/.claude/settings.json` identical before and after (the scratch file was the only settings file written).
- The `hook_response` events carry no command text, so the assignment to this hook rests on the log line (written only by this hook).
