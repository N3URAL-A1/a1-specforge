# Wave 4 evidence: characterization golden transcripts (spec 046, FR-016)

Agent: a1-walter-web-developer. Case commit: `ad1ac6e`. No production file was changed in this wave.

## What was built

Five a1-lib-units cases drive the REAL code of each site group with in-root scene targets (present, missing, refused, read-only, failure paths) and write a normalized transcript (scene path to `<W>`, hex ids, pid, mkdtemp tails normalized; exit codes, messages, files left on disk). Each case compares it with `rm-char-golden/<group>.txt`, one PASS/FAIL per section plus one check that the golden holds no section the case did not run.

| Group | Case file | Golden | Sections (= golden cases) | Checks |
|---|---|---|---|---|
| state | `cases/rm-char-state.cjs` | `rm-char-golden/state.txt` | 16 | 17 |
| xprov | `cases/xprov-rm-char.cjs` | `rm-char-golden/xprov.txt` | 12 | 13 |
| intent (with both `git worktree remove`) | `cases/rm-char-intent.cjs` | `rm-char-golden/intent.txt` | 9 | 10 |
| vault, pack, dashboard, tooling | `cases/rm-char-vault.cjs` | `rm-char-golden/vault-tooling.txt` | 8 | 9 |
| shell | `cases/rm-char-shell.cjs` | `rm-char-golden/shell.txt` | 6 | 7 |
| total | 5 files | 5 files | 51 | 56 |

Golden sha256 (first 16): state `50dfa5038ef5c61e`, xprov `557d267f1535c89c`, intent `72a16323c77d2a1a`, vault-tooling `a932a92392128154`, shell `0a3f0c6d64191ca8`.

How a case is read: a section name lists the site lines it covers. The file lines of each case use the kit (same text in all five files; the write set is closed, so no shared helper file). `A1_RM_CHAR_WRITE=1` writes the golden instead of comparing. The hull scrubs the environment, so the variable must be given inside the hull command: `bash "$HULL" "$WT" -- env A1_RM_CHAR_WRITE=1 bash _test-fixtures/a1-lib-units/run-tests.sh` (done once per group by the agent, never in CI or `verify.json`).

## Golden recorded on the unmigrated production tree

The worktree HEAD already holds Wave 1 (`fs-safe.cjs` edit, new `rm-guard.cjs`). To prove the goldens come from the ac8b001 production code, a scratch clone (outside the worktree, `git clone --local`) was reset to `ac8b001` for `_shared`, `bin`, `skills` (`git diff ac8b001 --stat -- _shared bin skills` empty; `rm-guard.cjs` removed), the goldens were deleted and rewritten there with `A1_RM_CHAR_WRITE=1` in the hull: all five files are byte-identical (`cmp`) to the committed ones. The case run on the worktree (Wave 1 `fs-safe.cjs`) is green against the same files, so Wave 1's `fs-safe.cjs` change did not move `fs-safe.cjs:75`.

## Green runs

- `bash "$HULL" "$WT" -- bash _test-fixtures/a1-lib-units/run-tests.sh`, twice in a row, after the final edit: `a1-lib-units: 1753 passed, 0 failed` both times (56 of them are the new checks; the rest includes the Wave 1 and Wave 3 cases already in HEAD; 1753 - 56 = 1697 before this wave's cases).
- `bash "$HULL" "$WT" -- bash _test-fixtures/lib/lint-tests.sh` (the test deletion lint): `class_count=0 new=0` with the new files. First run found 22 raw `fs.rmSync`/`rmdirSync` calls and one `rmtree` label in the cases; all test-side deletes now go through `safe-tmp.cjs` `rmTree`, the label was renamed, the golden was rewritten and re-proven on ac8b001 (above).
- The full `bin/run-suites.sh` was not run (the batch instruction forbids it; two other agents work in the same worktree). The plan's "counts: before + the new cases only" line is therefore shown for `a1-lib-units` only.

## Red proofs: mutants in a scratch clone

Scratch clone `.../scratchpad/mut` (a plain clone, not a worktree; production tree at ac8b001; `run-tests.sh` there loops only over `*rm-char*.cjs`). One mutant at a time was applied, the five cases run in the hull, the mutant reverted. Final-file results:

| Mutant | Group | Result |
|---|---|---|
| state-A drop `force: true` in `verify-base.cjs rmTree` | state | RED (rmTree section stopped: ENOENT on the missing target) |
| state-B skip the `unlinkSync` in `locks.cjs releaseReservationsLock` | state | RED (4 sections: release, acquire, rollback, refused target) |
| state-C `disposition-store.cjs releaseLock` removes only the owner file | state | RED |
| state-D `owner-store.cjs dropQuietly` does nothing | state | RED (golden diff, tmp file left) |
| xprov-A drop `force: true` in `xprov-delta.cjs cleanup` | xprov | RED (second cleanup of a missing dir throws) |
| xprov-B `stripRepoLocal` stops deleting | xprov | RED |
| xprov-C `removePlugins` deletes the home instead of `plugins` | xprov | RED (wrong thing deleted) |
| xprov-D `revertSnapshot` skips `git clean -fdq` | xprov | RED |
| intent-A drop `force: true` in `intent-tick.cjs dropMarker` | intent | RED |
| intent-B `removeRunDir` skips `rmdirSync` | intent | RED |
| intent-C `removeWorktreeAndBranch` drops `--force` | intent | RED (dirty worktree stays) |
| vault-A `dashboard.cjs writeAtomic` keeps the tmp file | vault-tooling | RED |
| vault-B `vault-mirror.cjs` prune skips the unlink | vault-tooling | RED (2 sections: mirror and sync) |
| vault-C `vault-sync.cjs guardedUnlink` deletes conflict copies | vault-tooling | RED |
| shell-A `rs_rm_below` `rm -rf` to `rm -f` | shell | RED |
| shell-B `at_rm_below` deletes `$t/f` only | shell | RED |
| shell-C `osbx_wipe` skips the removal | shell | RED |
| equivalent-1 drop `force: true` in `pack.cjs rmDirRecursive` | vault-tooling | GREEN (not observable) |
| equivalent-2 `rm -rf` to `rm -r` in `rs_rm_below` | shell | GREEN (not observable) |

The brief asks for a dropped `force: true` per group. State, xprov and intent have such a site that every case reaches with a missing target (RED). In the vault-tooling and shell groups no `force` flag matters for a driven case: `pack.cjs:249` and `check-unicode-safety.cjs:110` / `ux-gate.cjs:227` delete a target that always exists, and `rm -r` against `rm -rf` differs only for a missing target, which the function tests with `[ -e ]` first. The two dropped-force mutants there are equivalent mutants (shown GREEN above). The skip-delete and wrong-thing mutants in the same groups are RED and carry the discrimination claim.

## Site coverage (inventory `/var/tmp/ai-harness-10/rm-sites.tsv` plus the 8 blind-spot lines)

Driven means: a section deletes through the site (or reaches its failure branch) and the transcript records the outcome.

- state, 27 of 27: all driven. Private functions reached through the test-side loader: `owner-store dropQuietly` (220), `pr-merge-guards attrKeyOf` (159).
- xprov, 30 of 34 plus `xprov-run.cjs:355` `git clean`: driven. Not driven: `xprov-consent-decline.cjs:134` (error branch after a recorded owner yes; the claim needs the full marker chain), `xprov-gate.cjs:512` (inside a full gate run), `xprov-run.cjs:877` (inside a full runner call), `xprov-snapshot.cjs:538` (needs a gitleaks binary). Wave 6 must cover these four through the existing xprov suites and the site-level tests it writes.
- intent, 21 of 21 plus both `git worktree remove` (`intent-worktree.cjs:244` through `removeWorktreeAndBranch`; `worktree.cjs:414` through the public `cmdWorktreeExit`) and the two blind-spot lines (`intent-approve.cjs:124` dep alias and `:303` through `publishNoClobber`): driven. `intent-ledger.cjs:193` runs through `reclaim` with a doctored judged lock.
- vault-tooling, 10 of 11 plus `vault-sync.cjs:312` injected key: driven. Not driven: `skills/a1-ux-studio/scripts/run/run.cjs:223` (`rmdirSync` after `createRunDir`, reachable only when the freshly made dir resolves outside the vault right after the inside check passed: a race, no scene produces it).
- shell, 5 of 6 plus the register's `rs_lock_drop_dir` and `rs_lock_restore` lines (444, 446, 582): driven. Not driven: `affected-trace.sh:105` (`rm -f "$rcf"` inside `trace_one`, which runs real suites under strace). The case prints one `SKIP` line when strace is missing; the transcript does not depend on it.

## Things the migration waves must know

1. Private functions. Sections reach 26 private functions by loading the module source with one export line appended (`loadPriv`, test side only). A wave that changes a private signature (register line 157: `dropQuietly` gains a root argument; M5: `removeFile(p, roots)`) adapts the DRIVER call in the case; the golden text must stay byte-identical. List: owner-store `dropQuietly`; pr-merge-guards `attrKeyOf`; xprov-consent-asked `dropFreshMarker`; xprov-run `resetSystemSkills`, `removeRunDir`, `revertSnapshot`; xprov-snapshot `stripRepoLocal`, `runnerLikeGit`, `gitleaksBlobs`; intent-agent `writeTmp`, `installNew`, `installReplace`, `uninstall`, `plistPath`; intent-approve `publishNoClobber`; intent-ledger `reclaim`; intent-run `removeRunDir`, `dropCancel`; intent-seal `removeTree`; intent-tick `dropMarker`, `markerHolds`, `claimApply`; intent-worktree `removeWorktreeAndBranch`; dashboard `writeAtomic`; vault-sync `guardedUnlink`; vault-writer `renameIfUnchanged`.
2. `emitExit` ends the process, so `pack import` runs in a child node. `ux-gate.cjs` writes its store to the PASSWD home (`os.userInfo()`), not `$HOME`: the vault case runs it with a node preload that stubs `os.userInfo` and a `npx` stub on PATH (no network). Any future test of ux-gate must do the same.
3. The xprov case runs on the runner's tree copy with the fixture owner home (`HOME` based), so the xprov stores of every scene live below the scene `HOME`.
4. Test-side deletes in cases use `safe-tmp.cjs rmTree` (the test lint flags raw `rmSync`). Migrated sites do not change this.
5. In the vault-tooling group `force` never decides a driven outcome (see the equivalent mutants).
6. A section that throws inside the harness is reported as its own FAIL (`the section stopped early`) and a harness error can never be written into a golden (WRITE mode refuses).

## Isolation facts

Every scene lives below the case's own `mkWork` root (below the suite TMPDIR); `HOME`, `TMPDIR`, `CODEX_HOME` variables are per scene and restored after it; no path outside the scratch dir is a delete target; `/` is never handed to any function. The real home registry and `~/.a1-ux-studio` were checked after the runs: untouched (`gate-store.jsonl` mtime 2026-12-12, no `char-*` entry in `~/.a1-worktrees-registry.json`).
