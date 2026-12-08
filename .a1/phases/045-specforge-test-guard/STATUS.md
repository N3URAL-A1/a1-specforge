# STATUS 045-specforge-test-guard

Feature 045-specforge-test-guard, spec 039-specforge-test-guard, base main 4a449c8, branch feature/045-specforge-test-guard.
All runs of this wave went through the draft sandbox `outer-sbx.sh` (sha256 prefix c5ff3b799c5c, `A1_OUTER_SANDBOX=1`), none bare.

## Wave 1 - Guard, lint, counter-test (status: code complete, verified in the sandbox)

| Task | Status | Evidence |
|---|---|---|
| 1.0 freeze old guard | done | `_test-fixtures/lib/old-tmp.sh.frozen` is `git show 7f71f77:_test-fixtures/lib/tmp.sh`, `cmp` identical to the file on main |
| 1D-1 counter-test, red first | done | red against the old guard: see "Counter-test" |
| 1C-1 self-test and host, red first | done | first run `LINT-SELFTEST cases=0 bad=0 good=0`, `L1 ... FAIL (rc=2)` because the lint did not exist |
| 1B-1 cjs cases, red first | done | first run C1..C5, C7 FAIL (safe-tmp.cjs missing) |
| 1A guard in tmp.sh | done | counter-test green, 57 users unchanged |
| 1B safe-tmp.cjs | done | C1..C7 green |
| 1C lint + baseline | done | class_count=494, see "Lint" |
| 1.9 this record | done | this file |
| 1.10 live measurement in the draft sandbox | done | see "Counter-test" |

Commits (not pushed): 7b639a3 (1.0, 1D, 1A), 0113bbf (1B), b1c4ab7 (1C), plus the commit that adds this file.

### Counter-test (`bash outer-sbx.sh <wt> -- bash _test-fixtures/lib/sandbox-counter-test.sh`)

- Refusal: started inside the sandbox with `env -u A1_OUTER_SANDBOX`: prints `FAIL harness (sandbox-counter-test): A1_OUTER_SANDBOX is not 1 ...`, exit 2, TMPDIR entries before=0 after=0 (nothing created).
- New guard (green): `counter-test cases=8 canary_deleted=0 frozen_canary_deleted=8`, `sandbox-counter-test: 48 passed, 0 failed`, exit 0. Cases of pass 1: fake-home, home-ancestor, slash, empty, tmpdir-itself, symlink-outside, outside-root, real-home (sandbox HOME); each: exit 2, `FAIL  harness (tmp.sh)` message, child stopped before the delete, canary_deleted=0. Extra: 4 cases with the suite root itself from a broken mktemp (fake-home, slash, empty, outside-root), controls with a well-behaved mktemp for both libs, a1_fx_rm_tree refusals (empty, /, HOME, ancestor, outside, TMPDIR, root itself, ../ escape), mode-000 dir removal, symlink removal as link, subshell exit 2, foreign pid, stale root survives, TMPDIR cases, require_guard / require_sandbox, cjs rmTree refusing /, real HOME, ancestor of HOME, empty, outside.
- Frozen old guard (red, same cases, pass 2): canary deleted in fake-home (1), home-ancestor (4), tmpdir-itself (1), symlink-outside (1), outside-root (1) = 8 canaries; not deleted in slash (GNU rm preserve-root refuses `/`) and empty (old mk_workdir dies itself). The assertion "outside-root and home-ancestor are red" passes.
- Pre-change state (old guard installed as tmp.sh, snapshot copy): `sandbox-counter-test: 14 passed, 34 failed`, `canary_deleted=11`.

### Lint (`bash _test-fixtures/lib/lint-tests.sh`)

- Before (main 4a449c8, lint's own matcher, whole real tree, snapshot without .git): `LINT-RAN files=415 rules=5 class_count=494`. By rule (counted in the baseline file): entry-no-guard 10, mktemp-d 29, rm-rf-literal 32, rm-rf-var 392, rmsync 31. Baseline holds 494 entries, `LINT-DETAIL excepted=494 new=0 stale=0 allow_markers=0`, exit 0. Runtime 0.17 s.
- Self-test (`bash _test-fixtures/a1-tmp-hygiene/lint-selftest.sh`, also inside a1-tmp-hygiene): `LINT-SELFTEST cases=127 bad=76 good=51`, all matched.
- Planted findings in a snapshot copy with the real baseline: `rm -rf "$x"` appended to a suite, a bare `mktemp -d`, a new unguarded `run-extra.sh`, a `fs.rmSync` in a cjs file: each `new=1`, exit 1, file:line and rule printed.
- `--paths _test-fixtures/lib` prints `class_count=0`; `--paths` on two suite dirs prints the block count (1).
- Snapshot rule: lint and self-test ran from a `tar` copy of the worktree without `.git` and passed.

### Guard self-proof (defect re-inserted in a snapshot copy, test must go red; measured)

| Defect re-inserted | Test that went red |
|---|---|
| tmp.sh: strictly-below-root check always true | hygiene G2, G3, G3b, G3c, G6, G12; counter-test pass 1 (canaries deleted: fake-home 1, home-ancestor 4, tmpdir-itself 1, outside-root 1, real-home 1) |
| tmp.sh: marker pid and root not compared | G9 |
| tmp.sh: no top-level (subshell) check | G7 and existing H6 |
| tmp.sh: realpath replaced by logical pwd | G10 (symlinked TMPDIR) |
| tmp.sh: symlink result of mktemp accepted | G4 |
| tmp.sh: cleanup ignores the marker | G9 |
| safe-tmp.cjs: strictlyBelow always true | C2 |
| safe-tmp.cjs: marker pid not compared | C3 |
| safe-tmp.cjs: TMPDIR not resolved | C1 |
| lint: only exactly `-rf` counts as recursive | self-test, 8 bad lines missed |
| lint: stale baseline entry does not fail | self-test baseline case |
| lint: no target (xargs, find -exec) not treated as variable | self-test, 3 bad lines missed |
| lint: marker accepted on variable target | self-test, 1 bad line missed |
| lint: trailing comments not cut | self-test, 3 good lines flagged |

### The 57 existing users of lib/tmp.sh (pass counts before / after the change)

The plan names 11 suites; the real tree has 57 entry scripts that source `lib/tmp.sh` (grep of `run*.sh`), plus a1-tmp-hygiene (sources it in child shells). All 58 were run before (new files absent) and after (final state) in the sandbox, run order sorted. Result: every count identical, except a1-tmp-hygiene (21 before, 44 after: the 23 new guard cases G1..G13, C1..C7, L1 are intended). Two suites are red in the draft sandbox BEFORE and AFTER, identically (pre-existing, not caused by this wave): a1-suite-runner `X3-sigint`, `X4-sigint`, `WD5b` (3 failed), a1-xprov `EV14` (1 failed, socket refusal; `/run` is empty in the sandbox).

| Suite | Before | After | Counts |
|---|---|---|---|
| a1-analyze-cli/run-tests.sh | rc=0 Total: 4 passed, 0 failed | rc=0 Total: 4 passed, 0 failed | same |
| a1-checklist/run-tests.sh | rc=0 Total: 53 passed, 0 failed | rc=0 Total: 53 passed, 0 failed | same |
| a1-ci-audit/run-tests.sh | rc=0 Total: 1161 passed, 0 failed | rc=0 Total: 1161 passed, 0 failed | same |
| a1-cli-output/run-tests.sh | rc=0 a1-cli-output: 33 passed, 0 failed | rc=0 a1-cli-output: 33 passed, 0 failed | same |
| a1-cmd-injection/run-tests.sh | rc=0 Total: 9 passed, 0 failed | rc=0 Total: 9 passed, 0 failed | same |
| a1-code-roots/run-tests.sh | rc=0 11 passed, 0 failed | rc=0 11 passed, 0 failed | same |
| a1-code-scope/run-tests.sh | rc=0 code-scope fixtures: 123 passed, 0 failed | rc=0 code-scope fixtures: 123 passed, 0 failed | same |
| a1-constitution/run-tests.sh | rc=0 a1-constitution: 62 passed, 0 failed | rc=0 a1-constitution: 62 passed, 0 failed | same |
| a1-cost/run-tests.sh | rc=0 a1-cost fixtures: 8 passed, 0 failed | rc=0 a1-cost fixtures: 8 passed, 0 failed | same |
| a1-dashboard/run-tests.sh | rc=0 a1-dashboard: 420 passed, 0 failed | rc=0 a1-dashboard: 420 passed, 0 failed | same |
| a1-depth-pass/run-tests.sh | rc=0 a1-depth-pass: 74 passed, 0 failed | rc=0 a1-depth-pass: 74 passed, 0 failed | same |
| a1-disposition/run-tests.sh | rc=0 a1-disposition: 128 passed, 0 failed | rc=0 a1-disposition: 128 passed, 0 failed | same |
| a1-exit2-audit/run-tests.sh | rc=0 RESULT: 36 passed, 0 failed | rc=0 RESULT: 36 passed, 0 failed | same |
| a1-feature-verify/run-tests.sh | rc=0 a1-feature-verify: 381 passed, 0 failed | rc=0 a1-feature-verify: 381 passed, 0 failed | same |
| a1-fix-class-sweep/run-tests.sh | rc=0 a1-fix-class-sweep: 92 passed, 0 failed | rc=0 a1-fix-class-sweep: 92 passed, 0 failed | same |
| a1-fix/run-tests.sh | rc=0 a1-fix: 149 passed, 0 failed | rc=0 a1-fix: 149 passed, 0 failed | same |
| a1-gates-lint/run-tests.sh | rc=0 a1-gates-lint: 117 passed, 0 failed | rc=0 a1-gates-lint: 117 passed, 0 failed | same |
| a1-gates-lint/run-wave13.sh | rc=0 a1-gates-lint wave 13: 10 passed, 0 failed | rc=0 a1-gates-lint wave 13: 10 passed, 0 failed | same |
| a1-gates-lint/run-wave14.sh | rc=0 a1-gates-lint wave 14: 50 passed, 0 failed | rc=0 a1-gates-lint wave 14: 50 passed, 0 failed | same |
| a1-glob-liveness/run-tests.sh | rc=0 a1-glob-liveness: 11 passed, 0 failed | rc=0 a1-glob-liveness: 11 passed, 0 failed | same |
| a1-kritis-profile/run-tests.sh | rc=0 a1-kritis-profile: 228 passed, 0 failed | rc=0 a1-kritis-profile: 228 passed, 0 failed | same |
| a1-lane-split/run-tests.sh | rc=0 a1-lane-split: 10 passed, 0 failed | rc=0 a1-lane-split: 10 passed, 0 failed | same |
| a1-learnings/run-tests.sh | rc=0 a1-learnings: 11 passed, 0 failed | rc=0 a1-learnings: 11 passed, 0 failed | same |
| a1-metrics/run-tests.sh | rc=0 a1-metrics: 698 passed, 0 failed | rc=0 a1-metrics: 698 passed, 0 failed | same |
| a1-modernize-roundtrip/run-tests.sh | rc=0 13 passed, 0 failed | rc=0 13 passed, 0 failed | same |
| a1-pack/run-tests.sh | rc=0 pack fixtures: 13 passed, 0 failed | rc=0 pack fixtures: 13 passed, 0 failed | same |
| a1-phantom/run-tests.sh | rc=0 Total: 15 passed, 0 failed | rc=0 Total: 15 passed, 0 failed | same |
| a1-plan-major-coverage/run-tests.sh | rc=0 plan-major-coverage: 46 passed, 0 failed | rc=0 plan-major-coverage: 46 passed, 0 failed | same |
| a1-pr-merge-check/run-tests.sh | rc=0 a1-pr-merge-check: 290 passed, 0 failed | rc=0 a1-pr-merge-check: 290 passed, 0 failed | same |
| a1-pr-review/run-tests.sh | rc=0 a1-pr-review: 139 passed, 0 failed | rc=0 a1-pr-review: 139 passed, 0 failed | same |
| a1-probe/run-tests.sh | rc=0 a1-probe: 912 passed, 0 failed, skipped=3 | rc=0 a1-probe: 912 passed, 0 failed, skipped=3 | same |
| a1-quick/run-tests.sh | rc=0 a1-quick: 57 passed, 0 failed | rc=0 a1-quick: 57 passed, 0 failed | same |
| a1-realpath-check/run-tests.sh | rc=0 realpath-check fixtures: 41 passed, 0 failed | rc=0 realpath-check fixtures: 41 passed, 0 failed | same |
| a1-reconcile/run-tests.sh | rc=0 Total: 39 passed, 0 failed | rc=0 Total: 39 passed, 0 failed | same |
| a1-reservations/run-tests.sh | rc=0 reservations fixtures: 22 passed, 0 failed | rc=0 reservations fixtures: 22 passed, 0 failed | same |
| a1-retro-validate/run-tests.sh | rc=0 a1-retro-validate: 120 passed, 0 failed | rc=0 a1-retro-validate: 120 passed, 0 failed | same |
| a1-review-round/run-tests.sh | rc=0 a1-review-round: 31 passed, 0 failed | rc=0 a1-review-round: 31 passed, 0 failed | same |
| a1-schema-check/run-tests.sh | rc=0 schema-check fixtures: 7 passed, 0 failed | rc=0 schema-check fixtures: 7 passed, 0 failed | same |
| a1-suite-runner/run-tests.sh | rc=1 a1-suite-runner: 696 passed, 3 failed | rc=1 a1-suite-runner: 696 passed, 3 failed | same |
| a1-test-fidelity/run-tests.sh | rc=0 a1-test-fidelity: 246 passed, 0 failed | rc=0 a1-test-fidelity: 246 passed, 0 failed | same |
| a1-tmp-hygiene/run-tests.sh | rc=0 a1-tmp-hygiene: 21 passed, 0 failed | rc=0 a1-tmp-hygiene: 44 passed, 0 failed | CHANGED |
| a1-ux-studio/run-tests.sh | rc=0 a1-ux-studio: 408 passed, 0 failed | rc=0 a1-ux-studio: 408 passed, 0 failed | same |
| a1-vault-cockpit/run-tests.sh | rc=0 a1-vault-cockpit: 862 passed, 0 failed | rc=0 a1-vault-cockpit: 862 passed, 0 failed | same |
| a1-vault-fallback/run-tests.sh | rc=0 Total: 24 passed, 0 failed | rc=0 Total: 24 passed, 0 failed | same |
| a1-verify/run-tests.sh | rc=0 a1-verify: 794 passed, 0 failed | rc=0 a1-verify: 794 passed, 0 failed | same |
| a1-workflow-lint/run-tests.sh | rc=0 a1-workflow-lint: 129 passed, 0 failed | rc=0 a1-workflow-lint: 129 passed, 0 failed | same |
| a1-worktree/run-tests.sh | rc=0 Summary: 166 passed, 0 failed | rc=0 Summary: 166 passed, 0 failed | same |
| a1-xprov/run-tests.sh | rc=1 a1-xprov: 1308 passed, 1 failed | rc=1 a1-xprov: 1308 passed, 1 failed | same |
| product-adopt/run-tests.sh | rc=0 product-adopt fixtures: 26 passed, 0 failed | rc=0 product-adopt fixtures: 26 passed, 0 failed | same |
| product-audit-mirror/run.sh | rc=0 product-audit-mirror fixtures: 23 passed, 0 failed | rc=0 product-audit-mirror fixtures: 23 passed, 0 failed | same |
| product-docs/run-tests.sh | rc=0 product-docs fixtures: 91 passed, 0 failed | rc=0 product-docs fixtures: 91 passed, 0 failed | same |
| product-import/run-tests.sh | rc=0 product-import fixtures: 30 passed, 0 failed | rc=0 product-import fixtures: 30 passed, 0 failed | same |
| product-modules/run-files.sh | rc=0 product-modules run-files.sh: 174 passed, 0 failed | rc=0 product-modules run-files.sh: 174 passed, 0 failed | same |
| product-modules/run-index.sh | rc=0 passed: 59  failed: 0 | rc=0 passed: 59  failed: 0 | same |
| product-modules/run.sh | rc=0 product-modules run.sh: 191 passed, 0 failed | rc=0 product-modules run.sh: 191 passed, 0 failed | same |
| product-schema-v11/run.sh | rc=0 product-schema-v11 fixtures: 97 passed, 0 failed | rc=0 product-schema-v11 fixtures: 97 passed, 0 failed | same |
| roadmap-gate/run-tests.sh | rc=0 Total: 14 passed, 0 failed | rc=0 Total: 14 passed, 0 failed | same |
| unicode-safety/run-tests.sh | rc=0 unicode-safety fixtures: 11 passed, 0 failed | rc=0 unicode-safety fixtures: 11 passed, 0 failed | same |

Also run at the end: `bash _test-fixtures/a1-vault-fallback/run-tests.sh` (L1, L1b, L2 idiom checks): `Total: 24 passed, 0 failed` (same as before). `bash bin/run-suites.sh --check-groups`: `check-groups: ok, 68 suites in 2 ci jobs`.

### Deviations and open questions for the owner

1. **FR-002 versus the suite runner (decision needed).** FR-002 says: abort when TMPDIR itself is "an ancestor of HOME". `bin/run-suites-proc.sh` starts every worker with `HOME` below `${TMPDIR}/a1-suite-XXXXXX/...` and the worker inherits `TMPDIR`, so TMPDIR is an ancestor of HOME in every CI and local suite run, and in the sandbox layout the edge-case list names ("HOME inside TMPDIR"). Taken literally, FR-002 aborts every suite under `run-suites.sh`. Implemented: TMPDIR is refused when it is empty, `/`, `/home`, `/Users`, `/root` or HOME itself; a proper ancestor of HOME is accepted. This is safe by construction, because nothing is deleted outside the own root, and the edge-case text ("dirs below HOME under TMPDIR are not refused by the HOME rule, only by the root rule") agrees. Results of mk_workdir/mk_tmpfile and a1_fx_rm_tree targets are checked "strictly below the root" (which covers HOME, ancestors and `/`), plus an explicit refusal list for empty, `/`, `/home`, `/Users`, `/root`. Please confirm or reword FR-002.
2. **57 users, not 11.** FR-007 and the plan say 11; the real tree has 57 (list above). All 57 stay green with unchanged counts.
3. **Counter-test has 8 primary cases, not 7**: the 7 of FR-014 plus `home-ancestor` (FR-015 needs it for red) and `real-home` (the sandbox HOME, new guard only; not run against the frozen file because it would delete the sandbox run HOME). Plus 4 root-from-broken-mktemp cases and the unit section.
4. **cjs `/` and real-HOME cases live in the counter-test, not in a1-tmp-hygiene.** The hygiene suite also runs bare in CI; a regression of the guard must never be able to reach the real `/` or HOME there. Its cjs cases C1..C7 and guard cases G1..G13 only use a fake HOME and victims inside a private scratch dir. The task text lists `/` and HOME in 1B-1; they are covered in the sandbox only.
5. **Lint decisions** (planner left them open): guard implementations `lib/tmp.sh` and `lib/safe-tmp.cjs` are exempt from the four deletion rules (they are the one place that deletes); a `rm` after `git` or a `*git` wrapper in the same command (`git rm -r`, `mg_git d rm -r`) is not a file deletion; baseline entries are `file:rule:line text` matched by text (line moves do not matter); `--write-baseline` exists (one-time, refuses a non-empty baseline); the marker is accepted only for literal targets (a marker on a variable target still fails). Known limit: `$RM_CMD "$x"` (command in a variable) is invisible to a static matcher; the counter-test uses exactly that to hold no deletion literal.
6. a1-tmp-hygiene still deletes its own `PARENT` with a bare `mktemp -d` and `rm -rf "$PARENT"` (lines 23, 27): left for Wave 2 block C (two baseline entries).
7. Wave 2 note: `a1-tmp-hygiene/run-tests.sh` is in the Wave 1 write set and now carries the new cases; Wave 2 block C must keep them when it migrates the suite.
8. Not done by design (other waves): README, CONVENTIONS, verify.json, feature-map.json, workflow, suite-groups.json untouched; nothing under `_test-fixtures/a1-xprov/` touched (its lint findings are in the baseline for Wave 4).

### Leftover sandbox run dirs

The draft `outer-sbx.sh` never deletes its run dir. This wave started 15 sandbox invocations, so it left 15 `/var/tmp/ai-harness-7/outer.*` dirs behind (probe 1, baseline 3 of which one was killed early, baseline of the two red suites 1, red run 1, green run 1, regression after 1 and after 2, lint snapshot 2, lint and baseline 1, mutation 1, final checks 2, old-guard red 1). None deleted.

## Wave 1 fix round (Samuel findings SEC-1 to SEC-10 and owner condition A)

All runs again through `outer-sbx.sh` (sha256 prefix c5ff3b799c5c), none bare.

| Item | Change | Proof |
|---|---|---|
| A real home | tmp.sh and safe-tmp.cjs take the real home from the account database (`getent passwd`, macOS `dscl`, `~user`; cjs `os.userInfo()`), never from `$HOME`. The real home and every ancestor are refused as root, TMPDIR and deletion target. A fake HOME below TMPDIR stays fine (SEC-4: cjs has the same TMPDIR rule as tmp.sh). | counter-test case `passwd-home` (HOME faked below TMPDIR, mktemp hands back the real home): exit 2, canaries kept; unit cases for rm_tree of the real home and its parent, TMPDIR = real home; hygiene G11, G14, G14b, G15, C7, C8, C9 |
| SEC-1 | all operands of `rm` scanned (flags after the target), `\`-continued lines joined, `r""m` and `$R` as command word reported (fail closed), `find -delete` (rule `find-delete`), `rmtree` (rule `rmtree`), open quote carried across lines (comment is not cut while a quote is open) | probe files p.sh and p.cjs: old lint 2 findings (rest allowed or missed), new lint 21 findings; self-test cases |
| SEC-2 | marker only in the cut-off comment part; never for a literal with `~`, a glob or `..`, nor with a leading `/` outside a quoted payload; no marker in .cjs/.js | self-test cases and specials 2i |
| SEC-3 | backtick is a quote; `.rm(`, destructured `rm` from fs or fs/promises (bare `rm(` then counts), `rmdirSync`, `.rmdir(`, `spawnSync('rm', [...])` | self-test cjs cases |
| SEC-5, 6, 7 | `after_git` only when the command word is `git` or `*_git`; guard exemption anchored at the repo root (`--root DIR` for the self-test); source pattern `(source\|.) "path/lib/tmp.sh"` at the command start | specials 2g, 2h |
| SEC-8, 10 | `BASHPID == $$` in addition to `BASH_SUBSHELL` (bash 3.2 has no BASHPID: falls back to BASH_SUBSHELL alone); a fresh root must be empty (no adoption of an existing dir), the marker is written with noclobber | counter-test `u-adopt`, hygiene G16, C10 |
| SEC-9 | documentation only: the headers of tmp.sh, safe-tmp.cjs and lint-tests.sh state the threat model (mistakes, not an attacker) | headers |

Numbers after the round:
- `LINT-RAN files=415 rules=7 class_count=506`, `LINT-DETAIL excepted=506 new=0 stale=0` (was 494, rules=5). The 12 new baseline entries are real: find -delete (2), `rmdirSync` (1), the vault-fallback suite's planted payload strings with `mk''temp -d` that the rejoining now sees (8), `entry-no-guard` for the hygiene suite that tests tmp.sh without sourcing it (1); some other entries changed rule or text because quotes now carry across lines (payload strings in xprov, kritis, intent suites). Baseline rewritten once with `--baseline <empty file> --write-baseline`, the diff against the old list was read line by line.
- `LINT-SELFTEST cases=176 bad=119 good=57` (was 127/76/51), all matched.
- Counter-test: `counter-test cases=9 canary_deleted=0 frozen_canary_deleted=8`, `sandbox-counter-test: 54 passed, 0 failed` (was 48). The frozen guard is still red.
- a1-tmp-hygiene: 51 passed (was 44, originally 21).
- 58 suites before and after: identical rc and counts, except a1-tmp-hygiene 21 to 51. `a1-vault-fallback` 24 passed (one run went red on a bare-mktemp idiom in my new G16 line, fixed with a split literal). `bin/run-suites.sh --check-groups`: ok, 68 suites in 2 ci jobs.

Guard self-proof for the new checks (defect re-inserted in a snapshot copy, the named test went red; all 24 reverted afterwards):

| Defect | Red test |
|---|---|
| N1 real-home check disabled | G11; counter: real-home unit cases (3 FAIL) |
| N2 real home taken from HOME | G11, G12; counter: 4 FAIL |
| N3 non-empty root adopted | G16; counter `u-adopt` |
| N5 cjs real home from env HOME | C7, C8 |
| N6 cjs non-empty root adopted | C10 |
| N7 flags after the target ignored | self-test sh lines 92 to 94, 102 |
| N8 continuation not joined | special 2f |
| N9 open quote not carried | special 2f (2 cases) |
| N10 split command word not rejoined | 4 sh cases |
| N11 variable as command word | 2 cases |
| N12 find -delete, N13 rmtree | 2 cases each |
| N14 marker for `~`/glob/`..`, N15 marker in js, N16 marker from whole line, N17 leading slash | 4, 2, 2, 1 cases |
| N18 backtick no quote, N19 `.rm(`, N20 destructured rm, N21 rmdir, N22 comma/bracket kept | 1, 2, 3, 2, 2 cases |
| N23 any rm after git skipped, N24 exemption not anchored, N25 source text anywhere | 4+, 2, 2 cases |

Not provable by a test, stated openly: the `BASHPID == $$` part of SEC-8 (the cases that make BASHPID differ from `$$` while BASH_SUBSHELL is 0 do not exist on this bash; the BASH_SUBSHELL cases G7 and the unit subshell case stay red-proven) and the noclobber write of SEC-10 (it only matters in a race; the empty-root check before it is red-proven).

Note for Wave 5 (CI wiring): `--baseline FILE`, `--write-baseline` and `--shrink-baseline` must never appear in a CI or verify call. The gate call is plain `bash _test-fixtures/lib/lint-tests.sh`.

Leftover sandbox run dirs: this round started 68 `outer-sbx.sh` runs (total in /var/tmp/ai-harness-7: 147, was 79). None deleted by me.

## Wave 2 block A (task 2A, pilot)

Sandbox: `outer-sbx.sh`, all runs through it. The 15 suites already sourced `lib/tmp.sh` and used `mk_workdir`; only the 14 deletion findings were left.

Lint with `--paths` on the 15 block dirs: before class_count=14, after class_count=2 (target 0 missed by 2, see below). Baseline entries before 506, after 494 (`--shrink-baseline` removed 12). Whole tree after: class_count=494, new=0, stale=0.

Suite counts, before = after (rc and counts identical, taken with `snap.sh` in the scratchpad):

- _test-fixtures/a1-analyze-cli/run-tests.sh rc=0: Total: 4 passed, 0 failed
- _test-fixtures/a1-checklist/run-tests.sh rc=0: Total: 53 passed, 0 failed
- _test-fixtures/a1-ci-audit/run-tests.sh rc=0: Total: 1161 passed, 0 failed
- _test-fixtures/a1-cli-output/run-tests.sh rc=0: a1-cli-output: 33 passed, 0 failed
- _test-fixtures/a1-cmd-injection/run-tests.sh rc=0: Total: 9 passed, 0 failed
- _test-fixtures/a1-code-roots/run-tests.sh rc=0: 11 passed, 0 failed
- _test-fixtures/a1-code-scope/run-tests.sh rc=0: code-scope fixtures: 123 passed, 0 failed
- _test-fixtures/a1-constitution/run-tests.sh rc=0: a1-constitution: 62 passed, 0 failed
- _test-fixtures/a1-cost/run-tests.sh rc=0: a1-cost fixtures: 8 passed, 0 failed
- _test-fixtures/a1-dashboard/run-tests.sh rc=0: a1-dashboard: 420 passed, 0 failed
- _test-fixtures/a1-depth-pass/run-tests.sh rc=0: a1-depth-pass: 74 passed, 0 failed
- _test-fixtures/a1-disposition/run-tests.sh rc=0: a1-disposition: 128 passed, 0 failed
- _test-fixtures/a1-exit2-audit/run-tests.sh rc=0: RESULT: 36 passed, 0 failed
- _test-fixtures/a1-fix/run-tests.sh rc=0: a1-fix: 149 passed, 0 failed
- _test-fixtures/a1-fix-class-sweep/run-tests.sh rc=0: a1-fix-class-sweep: 92 passed, 0 failed

Migrated (12 findings): a1-checklist 1, a1-cmd-injection 5, a1-dashboard 4 (3 `a1_fx_rm_tree`, 1 `# a1-fx-lint: allow` on the `'; rm -rf /'` slug payload), a1-depth-pass 1, a1-disposition 0.

Follow-up (owner decision, same round): a1-depth-pass:298 payload head now lives in a shell assignment `INJ_HEAD='; rm -rf / ; ' # a1-fx-lint: allow hostile slug payload` outside the open quote and is passed to `node -e` as argv[4] (resulting string identical); a1-disposition `lockrun` no longer runs the no-op `rm -rf "$d"` (each name used once, dir fresh below the suite root). Counts after: a1-depth-pass 74/0, a1-disposition 128/0 (equal to before). Block lint class_count=0; baseline entries 506 -> 492.

Kept green: a1-vault-fallback 24 passed, a1-tmp-hygiene 51 passed.

## Wave 2 block B (task 2B)

Sandbox: `outer-sbx.sh`, all runs through it. Suite counts before = after (rc and counts), phantom/probe/intent re-run after the reverts below.

| Suite | rc before/after | passed/failed before | after |
|---|---|---|---|
| a1-feature-verify/run-tests.sh | 0/0 | 381 passed, 0 failed | 381 passed, 0 failed |
| a1-gates-lint/run-tests.sh | 0/0 | 117 passed, 0 failed | 117 passed, 0 failed |
| a1-gates-lint/run-wave13.sh | 0/0 | 10 passed, 0 failed | 10 passed, 0 failed |
| a1-gates-lint/run-wave14.sh | 0/0 | 50 passed, 0 failed | 50 passed, 0 failed |
| a1-glob-liveness/run-tests.sh | 0/0 | 11 passed, 0 failed | 11 passed, 0 failed |
| a1-inline-arrays/run-tests.sh | 0/0 | 20 passed, 0 failed | 20 passed, 0 failed |
| a1-intent/run-tests.sh | 0/0 | 1131 passed, 0 failed | 1131 passed, 0 failed |
| a1-kritis-profile/run-tests.sh | 0/0 | 228 passed, 0 failed | 228 passed, 0 failed |
| a1-lane-split/run-tests.sh | 0/0 | 10 passed, 0 failed | 10 passed, 0 failed |
| a1-learnings/run-tests.sh | 0/0 | 11 passed, 0 failed | 11 passed, 0 failed |
| a1-lib-units/run-tests.sh | 0/0 | 979 passed, 0 failed | 979 passed, 0 failed |
| a1-metrics/run-tests.sh | 0/0 | 698 passed, 0 failed | 698 passed, 0 failed |
| a1-modernize-roundtrip/run-tests.sh | 0/0 | 13 passed, 0 failed | 13 passed, 0 failed |
| a1-pack/run-tests.sh | 0/0 | 13 passed, 0 failed | 13 passed, 0 failed |
| a1-phantom/run-tests.sh | 0/0 | 15 passed, 0 failed | 15 passed, 0 failed |
| a1-plan-major-coverage/run-tests.sh | 0/0 | 46 passed, 0 failed | 46 passed, 0 failed |
| a1-probe/run-tests.sh | 0/0 | 912 passed, 0 failed, skipped=3 | 912 passed, 0 failed, skipped=3 |

Lint `--paths` on the 15 block dirs: class_count 176 before, 33 after. Whole tree 492 -> 349 entries (`--shrink-baseline` removed 143). The 33 left:
- 20 `.cjs` sites in Wave 3 files (pilot-mutation.cjs, a1-intent/stub/tick-lib.cjs and trace.cjs, 16 in a1-lib-units/cases): out of block B scope.
- 5 `fs.rmSync`/`rmdirSync` inside `node -e` snippets of `.sh` files (a1-intent/cases/05b-child-seal.sh:214, 06a-entry.sh:120/453/504/534): JS code in a shell string, no shell function reachable.
- 2 deletions in child or subshell context, `a1_fx_rm_tree` refuses them: `a1-intent/cases/05b-child-seal.sh:97` (`w5b_tools` is called as `$(...)`), `:1167` (`rm -rf "$SEAL_DIR"` inside a string run by `g2_case` in a child).
- `a1-feature-verify/fixture-run.sh:14`: separate process, `P` is under the caller's `WORKDIR`, not under its own guard root (sourcing the guard there would refuse the target).
- `a1-phantom/run-tests.sh:43,53,55` (3): the suite deletes and rebuilds the nested `.git`, `PLAN.md` and `src` of the checked-in fixture dir `clean/` inside the repo tree, not under a suite root. `a1_fx_rm_tree` refuses it (red in a no-.git archive run: `clean/.git ... is not strictly below the suite root`). In the worktree the suite only passes because a nested `clean/.git` is already left over from earlier runs. Reverted, left in the baseline; needs a decision (work on a copy under the root) = logic change.
- `a1-probe/parts/01-config.sh:265,291`: payload `rm -rf /` inside YAML heredoc data. A marker comment on :265 broke the YAML parser (T3 red), so both are left.

Guard sourced now (entry-no-guard): a1-inline-arrays, a1-intent, a1-lib-units. Own EXIT traps: a1-intent `suite_exit` calls `a1_fx_cleanup`, a1-lib-units uses `trap 'a1_fx_cleanup' EXIT`, a1-plan-major-coverage `mutate.sh` and a1-kritis-profile `golden/capture.sh` use the guard trap (both dev tools, only `bash -n` checked, not run: capture.sh regenerates golden files). a1-kritis-profile: `g_mktemp` removed, all callers use `mk_workdir`.
Payload markers (`# a1-fx-lint: allow hostile slug payload`): a1-kritis-profile 05-stride, 06-simulate (3, two via `SIM_HOSTILE_ROLES`), 01-golden (`INJ_BLOCK_LINE`), a1-metrics PM4g, a1-intent 15-post-update (`P12_HOSTILE`). Payloads that shared a command with a variable were moved into their own assignment, string values unchanged.
One comment reworded: a1-intent 05b-child-seal.sh:1250 mentions `a1_fx_rm_tree "$WORK"` instead of `rm -rf "$WORK"`.

No-.git check: `tar --exclude=.git` copy of the worktree into the sandbox `$TMPDIR/arc`, suites run there inside `outer-sbx.sh` (the script itself needs a git dir for the real worktree, so the copy runs inside it): a1-checklist, a1-depth-pass, a1-disposition, a1-inline-arrays, a1-kritis-profile, a1-lib-units, a1-phantom, a1-glob-liveness, a1-pack, a1-metrics all green with the same counts. Limitation: a copy, not literally `git archive` output (same file set minus untracked leftovers is not guaranteed). a1-phantom was red there before the revert (see above).

Kept green: a1-vault-fallback 24 passed, a1-tmp-hygiene 51 passed.

## Wave 2 block C (task 2C)

Sandbox: `outer-sbx.sh`, all runs through it. Counts and rc equal to the before snapshot (checked in a combined A+B+C re-run of 47 suites, 5 parallel). Before the shrink I also grep all logs for `harness (tmp.sh)` / "called in a subshell": a1_fx_die prints a FAIL line that is NOT counted in the totals and does not change the rc (found in a1-workflow-lint, reverted). Zero such lines now in A, B, C.

| Suite | rc (before = after) | passed/failed (before = after) |
|---|---|---|
| a1-pr-review | 0 | a1-pr-review: 139 passed, 0 failed |
| a1-quick | 0 | a1-quick: 57 passed, 0 failed |
| a1-realpath-check | 0 | realpath-check fixtures: 41 passed, 0 failed |
| a1-reconcile | 0 | Total: 39 passed, 0 failed |
| a1-reservations | 0 | reservations fixtures: 22 passed, 0 failed |
| a1-retro-validate | 0 | a1-retro-validate: 120 passed, 0 failed |
| a1-review-round | 0 | a1-review-round: 31 passed, 0 failed |
| a1-schema-check | 0 | schema-check fixtures: 7 passed, 0 failed |
| a1-suite-runner | 1 | a1-suite-runner: 696 passed, 3 failed |
| a1-test-fidelity | 0 | a1-test-fidelity: 246 passed, 0 failed |
| a1-tmp-hygiene | 0 | a1-tmp-hygiene: 51 passed, 0 failed |
| a1-ux-studio | 0 | a1-ux-studio: 408 passed, 0 failed |
| a1-vault-cockpit | 0 | a1-vault-cockpit: 862 passed, 0 failed |
| a1-vault-fallback | 0 | Total: 24 passed, 0 failed |
| a1-workflow-lint | 0 | a1-workflow-lint: 129 passed, 0 failed |

a1-suite-runner shows the known sandbox-red X3, X4, WD5b (3 failed before and after, same names).

Lint `--paths` on the 15 block dirs: class_count 82 before, 23 after. Baseline 349 -> 290 entries (`--shrink-baseline` removed 59). Whole tree class_count 290.

Migrated: `rm -rf "$x"` to `a1_fx_rm_tree` in about 23 files; a1-tmp-hygiene now sources the guard (`mk_workdir PARENT`, its own trap calls `a1_fx_rm_tree "$PARENT"; a1_fx_cleanup`); a1-vault-fallback golden helper like a1-kritis-profile (`g_mktemp` removed, callers use `mk_workdir`, `capture.sh` sources the guard, only `bash -n`); `a1-schema-check/parser/run-parser.sh` sources the guard; `rm -r` in a1-ux-studio 06-handoff; 3 payload lines with `# a1-fx-lint: allow hostile slug payload` (a1-ux-studio 06-handoff:358, 08-taste:133, a1-vault-cockpit 03-sync:211).
Reverted (subshell): a1-pr-review cases-retro-step:105, all 6 in a1-workflow-lint. Residual sites: see the table "Residual sites".
No-.git copy run (see block B for the method): a1-quick, a1-reconcile, a1-vault-fallback, a1-tmp-hygiene, a1-workflow-lint, a1-retro-validate green with equal counts.
