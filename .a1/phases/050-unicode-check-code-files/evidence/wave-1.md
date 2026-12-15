# Wave 1 evidence: 19 raw characters in 14 files converted to escapes

Base e405633 (worktree HEAD c9c7a6b). All runs through the hull from the primary checkout:
`bash /home/rob/claude-projects/a1-specforge/_shared/bin/outer-sandbox.sh $WT -- <cmd>`, TMPDIR under /var/tmp/ai-harness-10, free memory above 6000 MiB before every run.
Commits: 2b572da (four lib files, mutate.sh, major-coverage run-tests.sh), 93c27c5 (eight fixture files).

## Red first
Full-line scan (every code point of every line against BAD_RANGES of the check, scratch script, stdin to `node -`): 19 lines on the base, among them
dashboard-read.cjs:159 (U+00AD U+200B U+200D U+2060 U+FEFF), :160 (6 code points), text-checks.cjs:10 (U+200B U+202E U+202C U+FEFF U+00AD U+200D U+061C), 03-hardening.sh:169 (U+200B twice).
After the wave: `lines: 0`.
Equivalence script negative control (planted `​-‌` instead of `​-‍`): 1 differing code point, so the script can fail.

## Regex equivalence (0..0x10FFFF, surrogates skipped, old literal from `git show e405633:<file>`)
| line | matched code points | differing |
|---|---|---|
| dashboard-read.cjs:159 INVISIBLE_RE | 6 | 0 |
| dashboard-read.cjs:160 BIDI_RE | 11 | 0 |
| depth-pass.cjs:69 | 1 | 0 |
| major-coverage.cjs:42 | 1 | 0 |
xprov-filter.cjs:116 is comment-only (`run<U+200B>curl`).

## Line identity for all 19 lines
Second script: old line with every listed code point replaced by lowercase `\uXXXX` equals the new line for all 19 lines (xprov-filter: `<U+200B>`). Output: 19 x OK.

## Mutation `l` (mutate.sh)
mutate.sh cannot run directly in the worktree through the hull: `git write-tree` fails with "Unable to create .../index.lock: Read-only file system" (the worktree git dir lives under the read-only primary .git). Not worked around in the hull. The same unchanged mutate.sh ran inside the hull in a scratch git repo (copy of the worktree, committed there):
- after: `l: rc=1 red: MC17`, no ANCHOR ERROR for any id, `control (unmutated): rc=0`.
- base e405633 in a scratch repo: `l: rc=1 red: MC17`, control rc 0. Same red label.
Other ids unchanged (a..t all red as listed, k: MC1 MC1b MC6 MC7 MC8 MC20 MC24 MC17).

## Hand mutations of the probes (scratch copy in the hull, the converted escape changed)
| file | mutation | result |
|---|---|---|
| a1-depth-pass/run-tests.sh:148 | `﻿` -> `﻾` | red `D11 CRLF + BOM` |
| a1-plan-major-coverage/run-tests.sh:179 | `﻿` -> `﻾` | red `MC17` |
| a1-xprov/parts/03-hardening.sh:169 (double-quoted node -e) | ZWSP pair -> `x` pair, shard b `A1_XPROV_ONLY=03` | red (61 passed, 1 failed; control 62/0) |
| a1-xprov/parts/33-handover-check.sh:236 | `‮` -> `x`, shard c `A1_XPROV_ONLY=33` | red (58/1; control 59/0). Neighbour U+202F stays green: the case binds to the listed set, not to one code point |
| a1-intent/cases/09-schema.sh:382 | `‮` -> ` ` (only case 09 kept) | red `K5i` (control 51/0) |
| a1-owner/fixtures/lifecycle-checks.cjs:176 | `‮` -> ` ` | red `list cleans the class field through owner-text...` |
| a1-owner/fixtures/text-checks.cjs:15 | `​` -> ` ` | red `cleanText replaces control...` |
| a1-owner/fixtures/text-checks.cjs:86 | `​` -> ` ` | red `refuseSecret sees a secret split...` |
| a1-owner/fixtures/lifecycle-checks.cjs:184 | `‮` -> ` ` | green: negative assertion (`!regex.test(out)`), a wrong escape only weakens it. Binding comes from :176 |
| a1-ci-audit/parts/53-segments-and-names.sh:91,99 | `‪-‮` -> `‰-‴` | green (1161/0, control 1161/0): negative assertion, same reason |
| a1-owner/fixtures/followup-lib.cjs:112 | `​` -> `x` | green (1095/0): hostile corpus, no case depends on the exact code point |
| a1-owner/fixtures/text-checks.cjs:10 (six escapes, each mutated alone) | one neighbour each | green: corpus compared against the other implementation, no single red case (plan R2) |
For the green rows the evidence is the 19-line identity check plus the unchanged suite counts.

## Suites (hull, `bin/run-suites.sh` directory selectors), after the change
a1-dashboard 420, a1-depth-pass 74, a1-plan-major-coverage 46, a1-owner/run-tests 1095, a1-owner/run-routing-doc 132, a1-xprov (a) 1534, (b) 1865, (c) 1605, (d) 291, a1-intent 1132, a1-ci-audit 1161, a1-lib-units 2301: all PASS, total wall-clock 379 s.
Base run of the same set was started first but the background shell ended after three suites (a1-owner x2, a1-ci-audit PASS); the lib-only intermediate state ran all 12 suites PASS with the same counts as the final state (a1-dashboard 420, a1-plan-major-coverage 46, a1-depth-pass 74, a1-lib-units 2301, a1-owner 1095, a1-ci-audit 1161).
`bash _test-fixtures/lib/lint-tests.sh`: LINT-RAN files=598 rules=8 class_count=0, new=0 stale=0.

## Method note
The Edit tool decodes a literal `\uXXXX` in new_string into the raw character. Escapes were written through a marker (`\QQ200b`, then replace_all `QQ` -> `u`), so no raw character was typed into any new text.
