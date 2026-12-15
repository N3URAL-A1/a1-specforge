# Wave 4 evidence (033-review-dedupe-verify, spec 054): command `pr findings --check|--write`, atomic findings.json v2, findings-summary

Base: Wave 3 commit 5229ed4. Every command ran in the outer hull
(`bash /home/rob/claude-projects/a1-specforge/_shared/bin/outer-sandbox.sh <worktree> -- <cmd>`). Inside the hull `TMPDIR` is `/var/tmp/o`;
the scratch copies of the mutants live there. The dispatch line, help block, registry row, gate-log extras and feature map are Wave 6:
the tests call `cmdPrFindings` through the `pf` helper (`node -e require`), as the plan says.

## Decisions applied (main session)

Flags exactly as the plan; `verification_reasons` omitted on verified entries; `--head` must equal `git rev-parse HEAD` of the worktree
(exit 2 `head_mismatch`); hostile or unreadable input (symlink, directory, FIFO, > 1 MiB, missing, unreadable) exit 2; invalid JSON or an
invalid block exit 1 (retry path), nothing written in write mode on exit 1 and 2; `source_counts` taken BEFORE `mergeBlocks`; the entries
annotated by `checkBlockers` go into the merge.

Small choices of this wave: a repeated flag (`--head` twice, `--check` twice) is a usage error `duplicate_flag` / `mode_conflict`;
`--phase` is NOT parsed here (the Wave 6 facade strips it before the call); all refusals of the write happen before `ensurePrReviewDir`
(`.a1-review` symlink or non-directory, `.gitignore` or `findings.json` symlink or non-regular file), so nothing is created on a refusal;
the `.gitignore` symlink guard closes a hole in `ensurePrReviewDir` (its `existsSync` + `writeFileSync` would write through a dangling link);
the source label sits after the location on BLOCKER/MAJOR lines and after the title on inline MINOR lines.

## Red proof (tests first)

`cases-cli.sh` (C1-C16 with sub-cases), `cases-summary.sh` (S1-S7), `cases-perf.sh` (P1) written first. With `pr-findings.cjs` absent and
`pr.cjs` at Wave 3: `a1-pr-findings: 122 passed, 83 failed`. The 122 passes are the 103 earlier cases plus negative cases that pass for
the wrong reason without the module (nothing written, exit 1) and the legacy markdown golden S5a/S5b, which must stay green. The mutants
below prove those negative cases.

## Green

| Command | Result |
|---|---|
| `bash bin/run-suites.sh a1-pr-findings` | PASS, 206 cases (`a1-pr-findings: 206 passed, 0 failed`), 7-8 s wall in the hull |
| `bash bin/run-suites.sh a1-pr-review` | PASS 139 (unchanged; Tests 3 and 9 of findings-summary stay green) |
| `bash bin/run-suites.sh a1-vault-fallback` | PASS 24 (its GNU-idiom lint L1b caught `stat -c` in a first draft; replaced by a node call) |
| `bash bin/run-suites.sh --check-groups` | `check-groups: ok, 77 suites in 2 ci jobs` |
| `node bin/check-unicode-safety.cjs` | `0 hit(s) in 2271 text files` |
| `bash _test-fixtures/lib/lint-tests.sh` | exit 0, `LINT-RAN files=610`, `new=0 stale=0` |

`suite-groups.json`: timing of `a1-pr-findings/run-tests.sh` refreshed from 1 to 8 s (measured 7, 7, 8 s).

## P1 (SC-005): 200 BLOCKERs over 25 files of 200 lines, check mode

Measured in the hull, wall time of `pf --check` including node start and git: 74, 75, 81, 85 ms (limit 2000 ms). 200 of 200 verified.
The end stamp carries one extra node start (about 40 ms), so the figure overestimates.

## Mutants (one production line changed in a scratch copy inside the hull; the worktree is never mutated)

| Rule | Mutation | Red labels |
|---|---|---|
| check is advisory in exit code only for verified | check exits 0 on an unverified BLOCKER | C2, C2b |
| validate before any write | `.a1-review` created before validation | C3, C3c, C4f, C11, C11b, C11c |
| symlinked `findings.json` refused | guard dropped | C12, C12b |
| symlinked `.gitignore` refused | guard dropped | C11b |
| symlinked `.a1-review` refused | guard dropped | C11 |
| `source_counts` before the merge | counts taken from the merged result | C8 (first draft of C8 did NOT catch it; C8 now merges a Reinhard MAJOR with a Samuel BLOCKER) |
| head binding | check dropped | C14 |
| input guard | `lstat` -> `stat` AND no `O_NOFOLLOW` | C4b, C4f (either change alone stays green: the other still refuses) |
| input size cap | cap x4 | C4c |
| verified entries carry no reasons | reasons kept | C1 |
| atomic write | `fs.writeFileSync` in place instead of tmp + rename | C15 (inode check) |
| annotated entries go into the merge | merge gets the unannotated block | C1, C2, C2b, C8 |
| summary order | Samuel first | C10 |
| Samuel BLOCKERs are checked | Samuel block not annotated | C2b |
| strict flags | duplicate flag allowed | C5, C5k |
| summary counts merged findings once | counts include `merged_from` | S1, S7 |
| legacy file | reported as schema 2 | S5c, S6, S6b |
| legacy markdown byte-identical | source label always appended | S5a |
| unverified line only for unverified | printed for any `verification` | S4 |

## Not touched / blocked

No command was blocked. Nothing outside the Wave 4 scope was edited (`_shared/a1-tools.cjs`, `help.cjs`, gates registry, gate-log,
feature map are Wave 6).
