# Wave 9 evidence: shell group, hull loader, test-lint allowlist (spec 046)

Agent: a1-walter-web-developer. Commits: `492af24` (tests, red), `826e3bd` (bin scripts), `84c5c1d` (hull and hull tests), `5f8b8c0` (allowlist chain and baseline). All runs through the unedited hull of the primary checkout (`HULL=/home/rob/claude-projects/a1-specforge/_shared/bin/outer-sandbox.sh`).

## Site register: the final root expression per line

| File:line | Primitive to call | Root |
|---|---|---|
| `bin/run-suites-proc.sh:414` `rs_rm_below` | `a1_rm_guard_tree "$t" "$r"` | `$r`, the resolved root (`cd -P`) of the call |
| `bin/affected-trace.sh:83` `at_rm_below` | `a1_rm_guard_tree "$t" "$r"` | `$r` |
| `bin/ci-install-gitleaks.sh:57` `gl_rm_below` | `a1_rm_guard_tree "$t" "$r"` | `$r` |
| `bin/affected-trace.sh:112` `rm -f "$rcf"` | `a1_rm_guard_file "$rcf" "$WORKDIR"` | `$WORKDIR` |
| `bin/run-suites-proc.sh:465` lock file glob | `a1_rm_guard_file "$here/$f" "$here"` once per existing expanded name | `$here` = `pwd -P` of the lock dir (the dir is the root) |
| `bin/run-suites-proc.sh:469` (was 446) | `rs_rmdir_below "$d"` = `a1_rm_guard_dir "$r/$n" "$r"` | `$r` = real path of the parent of `$d` |
| `bin/run-suites-proc.sh:605` (was 582) | `rs_rmdir_below "$2"` | real path of the parent of `$2` |
| `_shared/bin/outer-sandbox-prefix.sh:27` `osbx_wipe` | `a1_rm_guard_tree --one-file-system "$1" "${2:-}"` | callers: `$OSBX_BASE` (`:50`, run dir), `$pfx` (`:68`, registered prefix dir) |

New helper `rs_rmdir_below` (run-suites-proc.sh:433): runs the twin in `$(...)`, passes its `FAIL rm-guard:` line on to stderr and stays quiet for the plain rmdir failures (not empty, gone), because the old code silenced rmdir with `2>/dev/null || true`. A refusal stays visible, a race stays quiet.

Twin loading: each script finds the twin by its own real location (`bin/../_shared/bin/rm-guard.sh`) and refuses a missing twin with exit 2 before anything runs (`affected-trace.sh:33-36`, `ci-install-gitleaks.sh:30-33`, `run-suites-proc.sh:13-16` as `return 2`). The hull loader is generalised: `osbx_load_helper NAME` (`outer-sandbox.sh:67`) with all five checks, called for `outer-sandbox-prefix.sh` and `rm-guard.sh` (`:81`); `OSBX_HELPER_NAME` is gone.

## Red then green

Red first (`492af24`, run on the unmigrated code, `a1-lib-units`): 16 of the 21 new checks red: spy checks for `at_rm_below`, `gl_rm_below`, `rs_rm_below`, the lock files (444), the lock dir (446), `rs_lock_restore` (582) and both `osbx_wipe` callers; the three "root above $HOME but not above the account home" checks (the old code deleted the in-root target: it asks only the account database); "lock-glob (directory name)"; the twin-missing checks for `ci-install-gitleaks.sh`, `affected-trace.sh`, `run-suites-proc.sh`. Five were green on the old code and stay as regression checks (`$FAKE_PW_HOME/..` root x3, lock-glob symlink name, "with its twin next to it" for the gitleaks script).
Green after the migration: `a1-lib-units: 2272 passed, 0 failed` (2251 before, +21 new checks). `rm-char-golden/shell.txt` is byte-unchanged (`git diff` empty); the six golden sections pass.

Mutants (scratch clone, hull run against the clone, one per run, `mutate.py`; every one RED):
skip-twin x6 (`rs_rm_below`, `at_rm_below`, `gl_rm_below`, lock files, lock dir, `osbx_wipe`), wrong-root x7 (the three `*_rm_below`, lock files, lock dir, both `osbx_wipe` callers), glob-symlink x2 (name resolved before the twin sees it: "lock-glob (symlink name)" red; raw `rm -f "$(readlink -f ...)"`: canary deleted, three checks red), glob not expanded (4 red), twin not loaded in `run-suites-proc.sh` (1 red). 17 of 17.
Hull loader mutants (`gm_mutant`): "twin sourced without the helper checks" -> HP7e red; "twin not required" -> HP7c red; the existing HP2/HP3/HP4/HP5 mutants were re-anchored to the generalised loader and stay red.

## lock-glob: what the case really asserts (deviation from the plan wording)

The plan says the migrated `rs_lock_drop_dir` must "refuse" a symlink named `pid.tmp.x`. The guard removes a symlink as a link (FR-004, wave 2 evidence: `symlink-out` is green-only) and never touches its target, and removing such a link is needed so a lock dir with a link named `pid` can still be dropped. So the case asserts: symlink name: canary kept, link and lock dir removed, no stderr; the red witness for "each expanded name is checked" is the spy check (one twin call per existing name, root = lock dir) and the DIRECTORY name `pid.tmp.x` holding a canary: the old `rm -f` failed silently, the migrated function prints `FAIL rm-guard: ... reason=is-directory` and keeps canary and lock dir.

## Lint

`lint-prod-rm.sh --paths` on my four files: before 8 findings (baseline 1+2+1+4), after `findings=0`; `--shrink-baseline` removed 8; the shell section of the baseline is empty. Whole tree: `PROD-RM-LINT files=327 findings=0 excepted=0 new=0 stale=0 baseline_sum=0 baseline_max=110`. `lint-tests.sh`: `class_count=0 ... allowlist_entries=5 allowlist_used=5`.

## Allowlist re-hash (R-2)

The three `rm-rf-var` entries are removed, `ALLOWLIST_COUNT=5` (`lint-tests.sh:62`, that line only). The five `mktemp-d` entries re-hashed with `lint-tests.sh --helper-hash`:

| Entry | old | new |
|---|---|---|
| run-suites.sh RS_TMP | `d3e38a9c6abb...` | `8e0d07af8284bfe30c9f8f42ae4df370574be5f7676272c53befcc76de05fdc5` |
| affected-trace WORKDIR | `35864a853edb...` | `30f7365229757e0467cc5d506243f3124630f1b3bb0f5afbbe62b57014b76468` |
| affected-trace home | `fc81c99bcd13...` | `b3b19148bfb12793c8a959e1093efcc6e738e279ebdf013839232bd66d092f5f` |
| ci-install-gitleaks WORK | `82d71b5ef91d...` | `d3b51719390dd57764e3fe6ff5b9a6305a2b04897be18f0936e86061c42fc65d` |
| run-suites-proc stale dir | `97e0d4147084...` | `6b6c8c0ada821ccacab37127b7a7315880bcd0b6e3c384a0e0c0094fb441ee09` (helper list gains `rs_rmdir_below`, the remover of the dir) |

`allowlist-guard-test.sh` sources the real twin in every child bash that runs extracted function text (`TWIN`, line 71) and gains one case (a lock dir whose parent lies above the account home: the twin refuses the dir). Its control "removes a real lock dir" now sits below `$S/own` because the twin rightly refuses a parent that is an ancestor of the account home. In the hull: `allowlist-guard-test: 119 passed, 0 failed` (110 on the old code, 8 failed before the source line).

## Suites (hull)

Before wave 9 (full run, HEAD `c1e6f91`): 76 suites, 21264 cases, 0 failed. After (HEAD `5f8b8c0`): 76 suites, 21298 cases, 3 suites red (see open items). Counts that moved: `a1-lib-units` 2251 -> 2272 (+21 new checks), `a1-outer-sandbox/run-tests.sh` 914 -> 928 (+14: HP7 twin cases and two mutants), `a1-verify/run-tests.sh` 775 -> 774 (crash of the contract driver, see below). `a1-outer-sandbox` activation 18 and integrity 8 unchanged; `a1-suite-runner` 707 unchanged. The N4 case of `a1-outer-sandbox` failed once in one of three runs: its `grep -q 'gh'` matches a random run dir name (flake, not related, green on rerun).

## Edited hull

Through the primary hull: `bash "$WT/_shared/bin/outer-sandbox.sh" --help` exits 0 and prints the usage; sourcing it defines `a1_rm_guard_tree` and `osbx_wipe` (both helpers loaded). `bash "$WT/_shared/bin/outer-sandbox.sh" "$WT" -- true` inside the primary hull exits 99 ("systemd-run --user --scope probe failed"), i.e. it passes the loader (a loader refusal is 97) and stops at the sandbox probe, which cannot work inside a sandbox. The plan's exit-0 run on the host was NOT done (instruction: never run the edited hull on the host).

## Not driven

`affected-trace.sh:112` (`rm -f "$rcf"` inside `trace_one`): only reached with strace and real suites; `allowlist-guard-test.sh` runs `trace_one` with a strace pass-through and sources the twin there, so the call executes, but no assertion can see a wrong root (the file never exists before). Same as wave 4.

## Open items for the orchestrator (outside the wave 9 write set, not edited)

1. `a1-tmp-hygiene` B1 to B3 ("`*_rm_below` control: the own dir is still there"): `_test-fixtures/a1-tmp-hygiene/run-tests.sh` cuts the three functions out as text and runs them without the twin. Fix: source the twin in `b_run` (patch below).
2. `a1-verify` (RC2, RP1 to RP19, RR2 to RR6) and `a1-pr-merge-check` MR1: the base runner copy (`verify-runner-path.cjs` `RUNNER_FILES`, four files copied from the base sha into `a1-verify-runner-*`) no longer works: `run-suites-proc.sh` now needs `<dir>/_shared/bin/rm-guard.sh`, so `run-suites.sh --contract` exits 2, `prepareRunner` returns `no_contract` and `runner_source` is `none`. This is a production effect, not only a fixture one: once this PR is on the base, `verify run` loses the runner path. Fix: add `_shared/bin/rm-guard.sh` as a fifth RUNNER_FILE (blob from the base sha, hash-checked like the others) and let the fixtures that build a fake base add the twin.
3. `verify-wrapper.cjs:428` `HULL_PATHS` lists the two hull files that make a PR a "hull change" (bootstrap rule, known-good hull). The hull now sources a third file; a PR that changes only `rm-guard.sh` is not treated as a hull change. Samuel should decide; not edited.

A tested patch for 1 and 2 (clone run in the hull: `a1-tmp-hygiene` 84 green, `a1-verify` 775 green, `a1-pr-merge-check` 364 green, `a1-verify/run-hull.sh` 178 and `run-affected.sh` 46 green) is at `/var/tmp/ai-harness-10/claude-1000/s/608623490125/scratchpad/w9-mut/w9-followup.patch` (`git apply --check` clean on `5f8b8c0`): `RUNNER_FILES` + 5th entry, twin copied in `cases-runner-path.sh`, `a1-pr-merge-check/cases-runner.sh`, `check-runner-contract.cjs` (mkdir `_shared/bin` and two file maps), and `b_run` in `a1-tmp-hygiene/run-tests.sh`.

## Claims to spot-check

- `git diff c1e6f91 HEAD -- _test-fixtures/a1-lib-units/rm-char-golden/shell.txt` is empty.
- `rm-char-shell.cjs`: the only edits to the old sections are the twin sourced first in `bash()` and `rs_rmdir_below` added to the two extracted function lists (plus `extractOr`).
- Hull mutants: `cases-helper.sh` last two lines; the PXG4 mutant in `cases-prefix.sh:315` gained a second anchor (`osbx_wipe "$c" "$pfx"` to `"${c%/*}"`), because the twin refuses an empty root on its own, which made the old mutant equivalent.
- Hull test copies carry the twin: `harness.sh` (gm_mutant), `cases-escapes.sh:172`, `cases-hardening.sh:69`, `cases-helper.sh` `hp_case` and `hp_self`; `payload-hullself.sh` probes the twin too.
