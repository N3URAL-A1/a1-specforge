# Wave 3 evidence (033-review-dedupe-verify, spec 054): cross-source merge by evidence

Base: Wave 2 commit 0a1105e. Every command ran in the outer hull
(`bash /home/rob/claude-projects/a1-specforge/_shared/bin/outer-sandbox.sh <worktree> -- <cmd>`). Inside the hull `TMPDIR` is `/var/tmp/o`
(the sandbox's own tmpfs); the scratch dir of the mutants lives there and is removed by the hull.

## Decisions applied (main session)

Reinhard is the outer loop (first match in array order: blocker, major, minor, then index); invalid paths (after `normalizePath`) never merge;
merging loses nothing (both originals in `merged_from`, stricter severity wins, Reinhard on a tie, source `reinhard+samuel`);
match = same normalised file and (same line, or both a non-blank quote equal after normalisation); both a non-blank class and the classes
differ (trim, lower-case) blocks the merge (FR-008); merging only between the two sources, never inside one.

## Module contract (fixed here for Wave 4)

`mergeBlocks(reinhard, samuelOrNull) -> {blocker, major, minor, merged_count}` in `_shared/lib/pr-findings-merge.cjs`. Pure, deep-copies
every entry (no shared object with the input). Entries may carry the Wave 2 annotation. Output order: Reinhard's entries in merge order
(each at its final array), then unmerged Samuel entries. Every entry gets `source` (`reinhard` | `samuel` | `reinhard+samuel`).
A merged entry: top fields from the stricter entry; `merged_from` = `[reinhard original, samuel original]`, each with its own fields plus
`source` and `severity` (`"blocker"|"major"|"minor"`, lower case; the field name `lib.sh` `assert_no_loss` already reads, no lib.sh change).
Verification of a merged BLOCKER: `verified` (no `verification_reasons`) when a BLOCKER contributor is verified, else `unverified` with the
de-duplicated union of the BLOCKER contributors' reasons; omitted when no BLOCKER contributor carries a `verification` (unannotated input).
MAJOR/MINOR results (merged or not) carry no `verification`/`verification_reasons`; `merged_from` keeps them. `source_counts` is Wave 4
(counts of the final blocks before merging).

## Red proof (tests first)

`bash _test-fixtures/a1-pr-findings/run-tests.sh` with `pr-findings-merge.cjs` absent: `a1-pr-findings: 73 passed, 30 failed`
(M1-M23 incl. M7b, M13b, M18b, M19b; SC-001; SC-004a; SC-004b, which finds 0 recorded runs).

## Green

| Command | Result |
|---|---|
| `bash bin/run-suites.sh a1-pr-findings` | PASS, 103 cases (`a1-pr-findings: 103 passed, 0 failed`), 5 s wall in the hull (was 1-2 s; the SC-004b replay starts 200+ node processes) |
| `bash bin/run-suites.sh --check-groups` | `check-groups: ok, 77 suites in 2 ci jobs` |
| `bash _test-fixtures/lib/lint-tests.sh` | exit 0, `LINT-RAN files=607`, `new=0 stale=0` |
| `node bin/check-unicode-safety.cjs` | `0 hit(s) in 2268 text files` |
| `bash bin/run-suites.sh a1-pr-review` | PASS 139 (unchanged) |
| `bash bin/run-suites.sh a1-vault-fallback` | PASS 24 |

SC-004: SC-004a runs 200 seeded generated pairs (fixed seed 54033) and checks, per pair, that entries are conserved
(`inputs = written + merged_count`), that no merged finding with a BLOCKER contributor sits outside `blocker`, that every merge joins one
Reinhard and one Samuel original, and that Samuel `null` merges nothing. SC-004b replays EVERY merge run recorded by M1-M23, SC-001 and the
sweep (at least 200 runs, here more) through `assert_no_loss` from `lib.sh` (inputs against the written result, key title/file/line, reads
`merged_from[].severity`).

## Mutants (one production line changed in a scratch copy inside the hull; the worktree is never mutated)

| Rule | Mutation | Red labels |
|---|---|---|
| class guard (FR-008) | `classesClash` check dropped | M4, M6, M22 |
| stricter severity wins | placed at Reinhard's severity | M13, M13b, SC-004a, SC-004b |
| only across sources | Reinhard entries may also take other Reinhard entries | M10, M12, M23, SC-004a |
| first match in array order | last match instead | M11 |
| invalid paths never merge | invalid path compared as raw string | M8 |
| quote compared after normalisation | raw quote | M3 |
| blank quote is no evidence | guard weakened to `lines.length > 0` | M7b |
| null line is not equal to null | `Number.isInteger` guard dropped | M7b |
| each entry merges once | `used` flag not set | M1 M2 M5 M11 M12 M13 M13b M14 M18 M19b M21 M22 M23 SC-001 SC-004a |
| union without duplicates | duplicates kept | M17 |
| verified when one BLOCKER contributor is | `every` instead of `some` | M16 |
| MAJOR/MINOR carry no verification | strip removed | M16, M18 |
| purity, no shared objects | no copy, and a shallow copy | M20 (both) |
| merged count | counter not incremented | 18 cases (M1 M2 M3 M5 M6 M9 M12 M13 M13b M14 M15 M18 M19b M21 M22 M23 SC-001 SC-004a) |
| `merged_from` order Reinhard first | order swapped | M11 M12 M15 M17 M19b M23 SC-001 SC-004a |

First pass left two survivors, both fixed in the cases (not the module): blank quotes written as `"  "` vs `"\n"` never reached the blank-quote
rule (M7b now also uses equal-line-free blank pairs `"   "`/`"\t"`, `" \n "`/`"\t\n"`), and M20 only compared top-level arrays, so a shared
`verification_reasons` array inside `merged_from` went unseen (M20 now walks the whole result graph for any object shared with the input).
Both are red under their mutants in the table above.

No red label (reported, not hidden): none after the fix. The module has no hook for the `[THEORETICAL]` or evidence reasons (Wave 2).

## Notes for later waves

- `suite-groups.json` timing entry for `a1-pr-findings/run-tests.sh` still says 1 s; measured 4.6-5 s now. Not touched here (not in the Wave 3 write set); `--check-groups` is green. Wave 4 or 6 may refresh it.
- Wave 4 builds `verification`/`verification_reasons` with `checkBlockers` and passes the annotated entries into `mergeBlocks`; `source_counts` must be taken before the merge.
