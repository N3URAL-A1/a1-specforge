# Review round 1 of waves 1-3 (spec 056-context-pressure-gate, roadmap 032-context-pressure-gate)

Base: 4e175a7. Branch feature/032-context-pressure-gate. Every run inside the hull (`_shared/bin/outer-sandbox.sh`).

## Findings and fixes
| Finding | Fix | Named red cases |
|---|---|---|
| MAJOR `errorClassOf` unguarded: a thrown value whose getter or Proxy trap throws again makes `fail()` throw inside the uncaughtException handler (Node exit 7, message and absolute path on stderr) | body of `errorClassOf` in try/catch returning `other`; `finish` body in try/finally so `exitZero()` always runs | RT-SELFTHROW, RT-SELFTHROW-PLAIN, RT-SELFTHROW-PROXY, RT-SELFTHROW-REJECT, LG-ECLASS-selfthrow-*, LG-ECLASS-HOSTILE, RT-FINISH-GUARD |
| MINOR 1 hard link as log file | `isPrivateFile` requires `st.nlink === 1` (also stops a rotation of a linked file) | LG-HARDLINK, LG-HARDLINK-FULL |
| MINOR 2 systemMessage filter | refuses U+200B-U+200F, U+2028-U+202E, U+2066-U+2069, U+FEFF and unpaired surrogates (outcome `error`, class `range`, no output); a valid surrogate pair and the neighbours U+200A, U+2030, U+2065, U+206A, U+FEFE, U+D7FF, U+E000 are printed | RT-CHAR-* (22 rejected), RT-CHAR-OK-* (8 allowed) |
| MINOR 3 watchdog overstated | doc: synchronous stalls are bounded only by the outer Claude Code `timeout`; the 5 s stays in the snippet | DOC-LIMITS |
| MINOR 4 functions over 50 lines in log-checks.cjs | `checkModes`, `checkSymlinks`, `checkBrokenFilesystems` split into `checkModes`/`checkSwitches`, `checkSymlinks`/`checkNonLinks`, `checkBrokenFilesystems`/`checkWriteFailures`; the hard-link cases are the new `checkHardlinks` | measured below |
| MINOR 5 SIGUSR1 | snippet is `node --disable-sigusr1 <path> \|\| exit 0`; doc names Node >= 22.14, the old-Node limit, SIGQUIT and the shell | DOC-SNIPPET, DOC-LIMITS |
| NIT stderr / `\|\| exit 0` / outer timeout | doc sentences in the fail-open contract | DOC-LIMITS |
| NIT `formatMessage` percentage | clamped to 999 (`MAX_PCT_SHOWN`) | MS-FORMAT-CLAMP (998 stays, 999 stays, 1000 clamps, tokens 9007199254740991 window 1M) |

Measured in the hull before the doc edit (Node v24.24.0): `node --bogus-flag` exits 9 ("bad option"); with `--disable-sigusr1` a SIGUSR1 leaves the
process running to its end (rc 0) and no inspector starts; without the flag a SIGUSR1 prints "Debugger listening on ws://127.0.0.1:9229"; SIGQUIT ends
the process (rc 131, core dumped) and `sh -c 'node ... || exit 0'` returns 0.

## Red proof against 4e175a7
One hull call: `git archive 4e175a7`, the new fixture files copied over, the three check files run. Result:
- runtime-checks: 55 passed, 27 failed (RT-SELFTHROW x4, RT-FINISH-GUARD, RT-CHAR-* x22).
- log-checks: 92 passed, 10 failed (LG-ECLASS-selfthrow-* x4, LG-ECLASS-ENUM, LG-ECLASS-HOSTILE, LG-HARDLINK, LG-HARDLINK-FULL, DOC-SNIPPET, DOC-LIMITS).
- measure-checks: MS-FORMAT-CLAMP failed (`got ... 1000% ... want ... 999%`).
The RT-SELFTHROW cases show the defect from the review: exit code 7 and the error text on stderr.

## Green (hull)
`bash _test-fixtures/a1-context-pressure/run-tests.sh` -> `a1-context-pressure: 230 passed, 0 failed` (skipped 0).

## Mutants (one exact-once replacement in a hull scratch copy)
| Mutant | Red cases |
|---|---|
| try/catch of `errorClassOf` turned into try/finally | RT-SELFTHROW, -PLAIN, -PROXY, -REJECT |
| `exitZero()` moved out of the `finally` | RT-FINISH-GUARD |
| range U+200B-U+200F removed | RT-CHAR-ZWSP, ZWNJ, ZWJ, LRM, RLM |
| range U+2028-U+202E cut to U+2028-U+2029 | RT-CHAR-LRE, RLE, PDF, LRO, RLO |
| range U+2066-U+2069 removed | RT-CHAR-LRI, RLI, FSI, PDI |
| U+FEFF removed | RT-CHAR-BOM |
| lone-surrogate rule removed | RT-CHAR-LONE-* x4, HIGH-HIGH, LOW-FIRST |
| valid pair not skipped | RT-CHAR-OK-VALID-PAIR |
| `st.nlink === 1` removed | LG-HARDLINK, LG-HARDLINK-FULL |
| clamp removed | MS-FORMAT-CLAMP |
| doc snippet without `--disable-sigusr1` | DOC-SNIPPET |
| doc without `127.0.0.1:9229` | DOC-LIMITS |
RT-FINISH-GUARD uses a preload that makes `clearTimeout` throw (the first call in `finish`) and notes every `process.exit`; without the `finally` no
`exit:0` note exists.

## Gates (hull)
- `bash bin/run-suites.sh a1-gates-lint a1-ci-audit a1-disposition a1-vault-fallback a1-workflow-lint a1-context-pressure` -> all PASS (ci-audit 1161, disposition 397, context-pressure 230, gates-lint 117 + 50 + 10, workflow-lint 129, vault-fallback 24).
- `--check-groups` -> `ok, 78 suites in 2 ci jobs`; `lint-tests.sh` -> `new=0 stale=0`; `lint-prod-rm.sh` -> `findings=0`; `check-unicode-safety.cjs` -> `0 hit(s) in 2312 text files`; the touched files are pure ASCII.
- Sizes: hook-runtime.cjs 298 lines (limit < 300; it was 297, the new guards were paid for by shortening comments and reflowing constants, no behaviour moved),
  context-pressure.cjs 209, log-checks.cjs 670, runtime-checks.cjs 278. No function in any touched file has 50 lines or more (awk over `function ... }` blocks, none printed).

## Not done on purpose, and known gaps
- Optional symlinked parent components (`fs.realpathSync(dir) !== dir`): not implemented. A HOME below a symlinked path (macOS `/var`, some `/home` layouts)
  would then lose its log without notice. The doc says that a symlink in a parent component is not detected.
- The uid branch of `ownedByUs` (a file or dir of another user) has no red test: it needs `chown` to another uid, which a non-root test cannot do. Known gap; the
  branch is a single comparison and is read in review only.
- A disqualified newest record (a record that is newer than the used one but fails the usage rules) is left as is: `latestUsage` takes the newest record that
  passes the rules, so a later record without valid usage never hides an earlier valid one. Behaviour unchanged and covered by the wave 3 cases.
- Wave 4 (other worktree): the opt-in snippet text changed (`node --disable-sigusr1 ...`). A Wave 4 case that pins the old command string must follow.
