# Wave 1 evidence (lane runtime): hook runtime core and suite scaffold

Feature 032-context-pressure-gate, spec 056. Base b21a42d. All runs through the outer hull.

## Baseline (before the wave)

- `ls _test-fixtures/*/run*.sh | wc -l` = 76. `bash bin/run-suites.sh --check-groups` = `ok, 77 suites in 2 ci jobs` (76 runners + the nested parser runner).
- `a1-gates-lint/run-tests.sh`: 117 passed (11 s), wave13 10, wave14 50.

## Red proof against the base (git archive b21a42d + the new check files)

`run-tests.sh` against the archive: exit 1, `a1-context-pressure: 3 passed, 46 failed`. All 46 RT-* cases are red (module absent, the child
process dies). The 3 passes are properties that hold vacuously when nothing runs: RT-CHECK-FILES, RT-NO-HOME-CLAUDE-CASES, RT-NO-HOME-CLAUDE
(the runner checks that no `.claude` dir appears; a crashed child never creates one). They are not red-able against a missing module.

Registration red proof (new runner present, before the edits):
- `check-groups: a1-context-pressure/run-tests.sh: in no ci job (list it in exactly one ci_jobs entry)`
- `FAIL  N1 README says '76', real count 77` (a1-gates-lint: 116 passed, 1 failed)

## Green after the implementation

- `a1-context-pressure: 49 passed, 0 failed` (runtime-checks 47 + runner 2), run twice, 6 s.
- `bin/run-suites.sh a1-context-pressure a1-gates-lint a1-vault-fallback a1-tmp-hygiene a1-ci-audit a1-disposition`: all PASS
  (context-pressure 49, gates-lint 117 / wave13 10 / wave14 50, vault-fallback 24, tmp-hygiene 84, ci-audit 1161, disposition 397).
- `--check-groups`: `ok, 78 suites in 2 ci jobs` (plan said 77: the plan counted the 76 runners + nested runner; the new runner makes 78).
  README count 76 -> 77 (runner count `ls _test-fixtures/*/run*.sh | wc -l` = 77, N1 green).
- `lint-tests.sh`: `files=621 rules=8 class_count=0`, new=0. `lint-prod-rm.sh`: `findings=0`. Unicode check: `0 hit(s) in 2297 text files`.
- `node --check` ok on all 4 new `.cjs` and the runtime. Sizes: hook-runtime.cjs 177, runtime-checks.cjs 212, proc-lib.cjs 137, fixture-hook.cjs 44,
  run-tests.sh 72 lines. All functions < 50 lines.

## Mutants (driver: one scratch copy in the hull, exactly-once replace, `runtime-checks.cjs` run, original restored)

| Mutant | Result | FAIL labels |
|---|---|---|
| async read replaced by a sync stdin read | RED | RT-STDIN-OPEN, RT-TIMEOUT-EXIT, RT-SIGTERM, RT-CAP, RT-CAP-PLUS1, RT-NO-SYNC-STDIN |
| cap comparison removed | RED | RT-CAP, RT-CAP-PLUS1 |
| plain-object check removed (event check kept) | NOT RED, see below | none |
| plain-object and event checks removed | RED | RT-BAD-ARRAY, RT-BAD-ARRAY-OBJ, RT-BAD-SCALAR, RT-BAD-SCALAR-NUM, RT-BAD-EVENT* |
| event type check removed | RED | RT-BAD-EVENT, RT-BAD-EVENT-NUM, -NULL, -OBJ |
| watchdog `setTimeout` removed | RED | RT-STDIN-OPEN, RT-TIMEOUT-EXIT |
| watchdog exit 0 -> 1 | RED | RT-TIMEOUT-EXIT, RT-STDIN-OPEN, RT-NEVER, RT-EXIT0-SCAN |
| elapsed check removed | RED | RT-SYNC-OVERRUN |
| output filter bypassed (result serialised as is) | RED | RT-BLOCK-KEYS |
| length limit removed | RED | RT-LONG-MSG |
| control-char check removed | RED | RT-MULTILINE, RT-MULTILINE-{LF,CR,NUL,TAB,ESC,DEL,C1,LS,PS} |
| try/catch around the stdout write removed | NOT RED, see below | none |

Two plan mutants stay green in Wave 1. Both are equivalent on stdout and exit code, because exit 0 holds on three layers (the guarded call,
the unhandledRejection/uncaughtException handlers, natural exit):
1. plain-object check removed: a JSON array or scalar has no `hook_event_name`, so the event check rejects it anyway. Only `null` differs
   (TypeError -> outcome `error` instead of `bad_input`). That is visible only in the log, so Wave 2's LG-OUTCOME-ALL must assert `null` -> `bad_input`.
   The combined mutant (both checks removed) is red.
2. stdout write try/catch removed: the exception escapes `finish`, the handlers swallow it and the process ends 0 with the same stdout. The difference
   is that the log line and the explicit exit are skipped. Wave 2 must add a case "EPIPE / read-only stdout still writes exactly one log line"
   (it turns this mutant red). Not worked around by an in-code test seam.

## Deviations and notes

- The runtime does not touch `process.stdout` at all (only `fs.writeSync(1)`), so no stdout `error` listener is installed; the EPIPE path is the guarded write.
- An empty `systemMessage` string is treated as "no message" (outcome `silent`), not as an error. Non-string, over 300 chars, or any control character
  (C0, DEL, C1, U+2028, U+2029) gives outcome `error`, class `range`, no stdout (open decision 10).
- SIGHUP and SIGINT end the run with exit 0 as well (plan lists SIGTERM and SIGPIPE).
- Runtime exports `runHook`, `OUTCOMES`, `ERROR_CLASSES`, `errorClassOf` already in Wave 1; `LOG_KEYS`, `EVENTS`, `writeLogLine` come with Wave 2.
  `writeLog` is a no-op placeholder for Wave 2.
- The runner prints a `skipped: N` line before the summary so the summary stays `a1-context-pressure: N passed, 0 failed`.
- `check-groups` now says 78 suites, not 77 (see above).
- Static scans in runtime-checks strip full-line `//` comments (the header holds a usage example with a `require(` text).
- RT-STDOUT-CLOSED uses fd 1 opened read-only (every write fails with EBADF); a literally closed fd 1 is reopened to /dev/null by Node at start-up and
  cannot fail, so that variant (RT-STDOUT-CLOSED-FD) only proves exit 0.

## Not touched

`hooks/hooks.json`, a1-owner manifest, `.github/`, dispositions/fidelity/xprov/verify json, config guard/store, rm-guard, `_test-fixtures/lib/*`, `~/.claude`,
the primary checkout, the `032-measure` worktree.
