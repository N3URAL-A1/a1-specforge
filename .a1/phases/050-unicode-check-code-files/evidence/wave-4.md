# Wave 4 evidence: mutation table, full and snapshot runs

Hull form for every run (from the primary checkout, worktree as root):
`bash /home/rob/claude-projects/a1-specforge/_shared/bin/outer-sandbox.sh /home/rob/claude-projects/a1-worktrees/035-unicode-check-code-files -- <cmd>`
Base for the mutations: HEAD a2f3933 (wave 3). Date 2026-12-15, aiserver.

## Hand mutations (scratch copy: `git archive HEAD` extracted in the hull tmp, `git init` + commit there, one patch, `bash bin/run-suites.sh unicode-safety`)

Control (no patch): PASS, 19 cases.

| # | Mutation of `scan()` | Result | Red cases (first failing text) |
|---|---|---|---|
| 1 | restore an extension filter (`files.filter(md/json/yml/yaml/txt)`) | 11 passed, 8 failed | U1, U5, U10, U12, U13, U14, U16, U19 (U12: `rc=0 (want 1)`, `0 hit(s) in 0 text files`) |
| 2 | drop the NUL check (`if (false) continue;`) | 16 passed, 3 failed | U1, U2, U15 (U2: 9 hits in the tracked woff2 fonts, e.g. `ibm-plex-mono-latin-700-normal.woff2:45: U+061C`; U15: `blob.dat:1: U+202E`) |
| 3 | count a NUL file but still skip it (`{ scanned += 1; continue; }`) | 17 passed, 2 failed | U1, U15 (U15: `0 hit(s) in 4 text files (want ... 3 text files)`) |
| 4 | skip extensionless files (`path.extname(file) === ''`) | 17 passed, 2 failed | U1, U14 (`rc=0 (want 1)`) |

All four mutations turn at least one case red; rows 1 to 4 are in the CONVENTIONS `unicode-safety` row (U1-U19). Mutation 2 is red in U2 as well as U1 and U15 (the plan expected U1, U15 only): the measured list is the one recorded. Copies were discarded with the hull tmp.

## Full run, checkout path

`bash bin/run-suites.sh` (no selector) in the hull: 76 suites, 76 PASS, 0 FAIL, wall-clock 564 s (`real 9m24s`), learnings and phases unchanged.
Counts of the twelve wave 1 baseline suites, identical to wave 1 evidence: a1-dashboard 420, a1-depth-pass 74, a1-plan-major-coverage 46, a1-owner/run-tests 1095, a1-owner/run-routing-doc 132, a1-xprov (a) 1534, (b) 1865, (c) 1605, (d) 291, a1-intent 1132, a1-ci-audit 1161, a1-lib-units 2301. unicode-safety: 19.

## Snapshot path (`git archive HEAD`, no `.git`, R1)

- `node bin/check-unicode-safety.cjs` in the snapshot: `unicode-safety: 0 hit(s) in 2244 text files` (walk path, same count as the git path).
- `bash bin/run-suites.sh unicode-safety` in the snapshot: PASS, 19 cases (U2 walks the folder, 0 hits).
- Full runner in the snapshot, run 1: 75 PASS, 1 FAIL `a1-verify/run-affected.sh` (46 cases); the log was lost with the hull tmp and the failing case was not captured (the grep filtered the detail lines). The same suite run alone in a snapshot of HEAD: PASS 46. Run alone in a snapshot of the base (merge-base c9c7a6b): PASS 46. Unicode-safety was PASS in that run (19).
- Full runner in the snapshot, run 2: rc=0, 76 PASS, 0 FAIL, wall-clock 558 s; unicode-safety PASS 19. So no stray file produced a hit (R1 not triggered); the one red in run 1 did not reproduce and is not tied to this change (unicode-safety green there, suite also green on the base).

## Timing (SC-005, limit 2 s)

`time node bin/check-unicode-safety.cjs` in the hull, three runs: 0.338 s, 0.345 s, 0.343 s; each `unicode-safety: 0 hit(s) in 2244 text files`.

## Lint

`bash _test-fixtures/lib/lint-tests.sh` in the hull: `LINT-RAN files=598 rules=8 class_count=0`, `excepted=0 new=0 stale=0`.

## Review round 1 (Reinhard MAJOR: one NUL hides a listed character)

Rule now (spec 050 FR-002): binary = NUL within the first 8000 bytes; the five formerly scanned formats (.md .json .yml .yaml .txt, case-insensitive, same regex as the old check) are always scanned, NUL or not. Also: the utf8 decode sits in the same try block as the read (a huge file gives exit 2 with the file name). The label `--self-test (110)` in `rm-char-vault.cjs` and the golden is now `(125)`: it named the `guard.rmTree` line, which is line 125 of the check (it was 111 on the base, so the old number was already stale).

Red on the previous check (cases written first): U20 (NUL after byte 8000 in a .cjs), U21 (NUL in line 3 of a .md, listed character in line 4) and U23 (NUL at byte 4 in NOTE.MD) FAIL with rc=0 and `0 hit(s) in 3 text files`; U22 (control, .cjs with NUL at byte 4 stays skipped) green. Result 20 passed, 3 failed.
Green after the change: unicode-safety 23 passed, 0 failed; `--self-test` prints `self-test ok (36 planted characters ...also behind a NUL byte...)`, 7 files scanned (new plants nul.md and late.cjs).

Hand mutations, hull scratch copies (suite run from the copy), red lists:
- NUL anywhere in the file = binary: U1, U20 red.
- no always-scan for the old formats: U1, U21, U23 red.
- always-scan regex made case-sensitive: U23 red.
- NUL probe removed (nothing binary): U1, U15, U22 red.

Golden line 39 of vault-tooling.txt edited by hand again (plus the label on line 38); the golden was not regenerated.
Hull runs: unicode-safety 23 PASS; a1-lib-units PASS; lint-tests.sh rc 0; full `bin/run-suites.sh`: 76 PASS, 0 FAIL, 560 s wall clock.

Note on the "NUL probe removed" mutation: U2 stayed green in the scratch copy because the copy holds no woff2 fonts (the binaries that become findings); on the real tree U2 goes red for this mutation (measured in wave 4, mutation 2).

Boundary cases (review re-check): U24 puts a NUL at index 8000 in a .cjs followed by a listed character (scanned, exit 1 with file:line); U25 puts a NUL at index 7999 (binary, skipped, summary equals the base summary). Hand mutations on hull copies: probe widened to 8001 bytes turns only U24 red; probe shrunk to 7999 bytes turns only U25 red (24 passed, 1 failed each). Unmutated: 25 passed, 0 failed.
