# Wave 2 evidence (lane runtime): disable list, error classes, counter log, contract document

Feature 032-context-pressure-gate, spec 056. Base of the wave: 1e9535d (Wave 1). All runs through the outer hull.

## Baseline (before the wave)

`a1-context-pressure`: 49 passed, 0 failed (Wave 1: runtime-checks 47 + runner 2). `hook-runtime.cjs` had a no-op `writeLog`.

## Red proof against the Wave 1 commit (git archive 1e9535d + the new check files and fixture)

`node log-checks.cjs` against the archive: `14 passed, 80 failed`. The 14 passes hold vacuously when nothing writes a log and no doc exists:
LG-ECLASS-FN, LG-DISABLED-LONG, LG-MODES-WIDE, LG-MODES-WIDE-FILE, LG-OFF, LG-SYMLINK-DIR, LG-SYMLINK-DANGLING, LG-DIR-IS-FILE, LG-FILE-IS-DIR,
LG-FIFO, LG-UNWRITABLE, LG-HOME-RELATIVE, LG-HOME-RO, DOC-HOOKSJSON-SHA. They are guard cases ("nothing is written"); each has a mutant below that turns it
or its sibling red once the writer exists (LG-SYMLINK-DIR and LG-SYMLINK-DANGLING via the writer mutants).

## Green after the implementation

- `bin/run-suites.sh a1-context-pressure ...` in the hull: `a1-context-pressure` 143 passed (runtime-checks 47, log-checks 94, runner 2), 11 s.
- Same call: a1-gates-lint 117 / wave13 10 / wave14 50, a1-ci-audit 1161, a1-disposition 397, a1-vault-fallback 24, a1-tmp-hygiene 84,
  a1-workflow-lint 129, a1-pr-review 177: all PASS.
- `--check-groups`: `ok, 78 suites in 2 ci jobs`. `lint-tests.sh`: `files=622 ... new=0`. `lint-prod-rm.sh`: `findings=0`.
  `check-unicode-safety.cjs`: `0 hit(s) in 2303 text files`. `node --check` ok on every new/changed `.cjs`.
- `hooks/hooks.json` unchanged against 1e9535d (`git diff --quiet`), sha256 pinned in DOC-HOOKSJSON-SHA.
- Sizes: hook-runtime.cjs 297 lines, log-checks.cjs 600, fixture-hook.cjs 72, hook-runtime.md 111. All functions < 50 lines.

## Mutants (driver: one scratch copy in the hull, exactly-once replace in `hook-runtime.cjs`, `log-checks.cjs` run, restored)

All 15 RED. "Expected" is the label the plan names; extra FAIL labels are collateral.

| Mutant | Expected FAIL | Result |
|---|---|---|
| Wave 1 leftover (a): plain-object check removed (null input) | LG-OUTCOME-ALL | RED: LG-OUTCOME-bad_input, LG-OUTCOME-ALL |
| Wave 1 leftover (b): try/catch around the stdout write removed | LG-STDOUT-FAIL-ONE-LINE | RED (readonly and reader-gone variants) |
| `err.message` logged instead of the class (+ enum validator bypassed) | LG-NO-MESSAGE | RED (51 FAIL) |
| unknown error codes passed through (+ enum validator bypassed) | LG-ECLASS-ENUM | RED (50 FAIL) |
| disable match by substring | LG-DISABLED-PREFIX | RED (8 FAIL) |
| disable check moved after the stdin read | LG-DISABLED-NO-READ | RED (only this case) |
| bucket validation removed | LG-VALIDATE-bucket | RED (59 FAIL, undefined keys vanish from the line) |
| an extra key written | LG-KEYS-EXACT | RED |
| `O_NOFOLLOW` removed | LG-SYMLINK-FILE | RED: LG-SYMLINK-FILE, LG-SYMLINK-DANGLING |
| dir symlink check removed (lstat -> stat) | LG-SYMLINK-DIR | RED (only this case) |
| file mode 0644 | LG-MODES | RED (64 FAIL: the writer then refuses its own 0644 file) |
| rotation threshold check removed | LG-ROTATE | RED: LG-ROTATE, -EDGE, -TWICE, -RACE, LG-CANARY |
| log try/catch removed | LG-ENOSPC | RED: LG-ENOSPC, LG-WATCHDOG-LOG (explicit exit(0) missing) |
| `os.homedir()` used as fallback | LG-HOME-UNSET | RED: LG-HOME-UNSET, LG-HOME-RELATIVE (spy sees mkdir/open attempts, blocks them) |
| one key added to `LOG_KEYS` | DOC-SCHEMA-EQ-CODE | RED: LG-KEYS-EXACT, DOC-SCHEMA-EQ-CODE |

The `err.message` and `unknown codes` mutants also bypass the writer's enum check (`error_class: f.errorClass`): without that bypass the validator (defense in depth) turns a leaked
value into null, and only the LG-ECLASS-* cases go red.

## Decisions applied (plan defaults, spec Clarifications)

4: the default log dir comes only from an absolute `$HOME`; no `os.homedir()` fallback (so `os` is not required; the runtime requires `fs` and `path`).
5: an existing dir with group/other bits, a file with bits beyond 0600, or a foreign owner (uid) is not written and not chmod-ed.
10: invalid `systemMessage`: no output, outcome `error`, class `range` (Wave 1, now visible in the log).
11: `A1_HOOKS_DISABLED` exact, case-sensitive, items trimmed, checked before stdin is read.
15: LG-UNWRITABLE and LG-HOME-RO print SKIP under root. 16: rotation is `renameSync` only. 17: the doc uses `/ABSOLUTE/PATH/TO/a1-specforge/...`.

## Notes and deviations

- Log fields written: `v, ts, hook, event, outcome, bucket, tokens, window, window_source, duration_ms, error_class`. `hook` must match `^[a-z0-9][a-z0-9-]{0,39}$`, else null.
  The `event` of a run that ends before the payload is parsed (disabled, too large, timeout before parse, bad input) is `other`.
- Open flags: `O_WRONLY|O_APPEND|O_CREAT|O_NOFOLLOW|O_NONBLOCK`, mode 0600; after the open the fd is fstat-checked (regular file, no bits beyond 0600, own uid) before the one write.
  `O_NONBLOCK` makes a FIFO in place of the log fail (ENXIO) instead of blocking the hook (LG-FIFO).
- The foreign-owner refusal is implemented but has no test: it needs `chown` to another uid, which a non-root test cannot do.
- Test-harness hazard found: `_test-fixtures/lib/safe-tmp.cjs` `makeWritable` opens every scratch file read-only; a leftover FIFO blocks the exit cleanup forever (a hang of the whole suite
  until the 1800 s hull cap). LG-FIFO therefore removes its FIFO with `unlinkSync` in a `finally` before the cleanup. `lint-tests.sh` accepts this (`new=0`).
- LG-FIFO and the other `t()` cases skip as "PASS then SKIP" only when mkfifo is missing; root cases use SKIP without PASS.
- `run-tests.sh`, `suite-groups.json` and `README.md` need no change: the runner picks `log-checks.cjs` up by glob; the suite count stays 78 / README 77.
- A syntax check (`node --check`, parse only) of `hook-runtime.cjs` was run once on the host by mistake; no code of the feature executed outside the hull.
- The ENOSPC and exit spy is a generated preload below the scratch dir (`spy.cjs`), as planned; it records write-type fs calls and blocks any write outside the scratch root.

## Not touched

`hooks/hooks.json`, a1-owner manifest, `.github/`, dispositions/fidelity/xprov/verify json, config guard/store, rm-guard, `_test-fixtures/lib/*`, `~/.claude`,
the primary checkout, the `032-measure` worktree and its files, `run-tests.sh`, `suite-groups.json`, `README.md`.
