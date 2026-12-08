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

## Wave 2 block D (task 2D)

P-a is met: PR #185 (4a449c8) is an ancestor of this branch, 043 is released, 045 holds `a1-verify/` and `a1-pr-merge-check/`. Sandbox: `outer-sbx.sh`. Counts are PASS/ok and FAIL lines of each suite log (`ok=` / `fail=`) plus the number of `harness (tmp.sh)` lines (a1_fx_die output, not counted by the suites), identical before and after for all 17 entry scripts (`product-milestone-cancel/cases.sh` is sourced by product-modules/run.sh; product-modules has 5 entry scripts).

| Entry script | rc (before = after) | counts (before = after) |
|---|---|---|
| a1-pr-merge-check/run-tests.sh | 0 | ok=290 fail=0 harness FAIL lines 0 |
| a1-verify/run-tests.sh | 0 | ok=794 fail=0 harness FAIL lines 0 |
| a1-worktree/run-tests.sh | 0 | ok=166 fail=0 harness FAIL lines 0 |
| install-sync/run-tests.sh | 0 | ok=12 fail=0 harness FAIL lines 0 |
| lib-split/run-tests.sh | 0 | ok=24 fail=0 harness FAIL lines 0 |
| product-adopt/run-tests.sh | 0 | ok=26 fail=0 harness FAIL lines 0 |
| product-audit-mirror/run.sh | 0 | ok=23 fail=0 harness FAIL lines 0 |
| product-docs/run-tests.sh | 0 | ok=91 fail=0 harness FAIL lines 0 |
| product-import/run-tests.sh | 0 | ok=30 fail=0 harness FAIL lines 0 |
| product-modules/run-derive.sh | 0 | ok=29 fail=0 harness FAIL lines 0 |
| product-modules/run-files.sh | 0 | ok=174 fail=0 harness FAIL lines 0 |
| product-modules/run-help.sh | 0 | ok=24 fail=0 harness FAIL lines 0 |
| product-modules/run-index.sh | 0 | ok=59 fail=0 harness FAIL lines 0 |
| product-modules/run.sh | 0 | ok=191 fail=0 harness FAIL lines 0 |
| product-schema-v11/run.sh | 0 | ok=97 fail=0 harness FAIL lines 0 |
| roadmap-gate/run-tests.sh | 0 | ok=14 fail=0 harness FAIL lines 0 |
| unicode-safety/run-tests.sh | 0 | ok=11 fail=0 harness FAIL lines 0 |

Lint `--paths` on the 14 dirs plus 4 bin scripts: class_count 91 before, 22 after (10 of them in the 4 bin scripts). Baseline 290 -> 221 entries (`--shrink-baseline` removed 69). Whole tree class_count 221, of which xprov (Wave 4): see the residual table for the non-xprov rest (77).
Migrated: `rm -rf` to `a1_fx_rm_tree` in 15 files; guard sourced in lib-split, install-sync (`make_repo_copy` uses `mk_workdir`, safe in `$(...)`), product-modules run-derive and run-help (own traps dropped, the guard trap cleans up); a1-verify cases-affected-unit:91 got a payload marker.
Bin scripts: NOT migrated, class 6 (production tooling with its own roots and path-pattern guards; see table). Not run: nothing in bin was edited.
No-.git copy run (method as in block B): lib-split, install-sync, product-adopt, roadmap-gate, unicode-safety, a1-worktree, a1-pr-merge-check green with equal counts.

## Residual sites (non-xprov tree, after blocks A to D)

Source: `lint-tests.sh --verbose` excepted entries outside `a1-xprov`/`xprov-*` (Wave 4). Classes: 1 rm in `$(...)`/subshell, 2 rm in a child process or `node -e` (other PID), 3 target outside the suite root, 4 payload or text in heredoc/YAML/data, 5 `.cjs` site (Wave 3), 6 other (find -delete, glob target, tooling under `bin/`). No guard change was made; all stay in the baseline until decided.

| Site | Class | Cause | Proposal |
|---|---|---|---|
| _test-fixtures/a1-feature-verify/corpus/pilot-mutation.cjs:24 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-feature-verify/fixture-run.sh:14 | 2 | separate process, target under caller WORKDIR, not its own guard root | guard rule: accept a root handed in by env, or the caller deletes |
| _test-fixtures/a1-intent/cases/05b-child-seal.sh:97 | 1 | `w5b_tools` is called as `$(...)` | return the path via `printf -v` instead of command substitution, or allow a1_fx_rm_tree in subshells of the owning pid |
| _test-fixtures/a1-intent/cases/05b-child-seal.sh:214 | 2 | fs.rmSync inside `node -e` (other process) | require safe-tmp.cjs rmTree in the snippet |
| _test-fixtures/a1-intent/cases/05b-child-seal.sh:1167 | 2 | `rm -rf "$SEAL_DIR"` inside a string run by `g2_case` in a child | guard-aware helper in the child, or let children inherit the root marker |
| _test-fixtures/a1-intent/cases/06a-entry.sh:120 | 2 | fs.rmSync / rmdirSync inside `node -e` snippet | require safe-tmp.cjs rmTree in the snippet |
| _test-fixtures/a1-intent/cases/06a-entry.sh:453 | 2 | fs.rmSync / rmdirSync inside `node -e` snippet | require safe-tmp.cjs rmTree in the snippet |
| _test-fixtures/a1-intent/cases/06a-entry.sh:504 | 2 | fs.rmSync / rmdirSync inside `node -e` snippet | require safe-tmp.cjs rmTree in the snippet |
| _test-fixtures/a1-intent/cases/06a-entry.sh:534 | 2 | fs.rmSync / rmdirSync inside `node -e` snippet | require safe-tmp.cjs rmTree in the snippet |
| _test-fixtures/a1-intent/stub/tick-lib.cjs:51 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-intent/stub/tick-lib.cjs:77 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-intent/stub/trace.cjs:71 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-lib-units/cases/feature-close-retro.cjs:191 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-lib-units/cases/feature-close.cjs:223 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-lib-units/cases/feature-close.cjs:247 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-lib-units/cases/feature-close.cjs:380 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-lib-units/cases/feature-close.cjs:394 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-lib-units/cases/git-safe.cjs:28 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-lib-units/cases/git-safe.cjs:28 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-lib-units/cases/intent-worktree.cjs:138 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-lib-units/cases/intent-worktree.cjs:148 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-lib-units/cases/io-frontmatter-rewritten.cjs:85 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-lib-units/cases/io-frontmatter-rewritten.cjs:152 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-lib-units/cases/reuse-hash.cjs:297 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-lib-units/cases/s-path-text.cjs:75 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-lib-units/cases/trusted-log.cjs:148 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-lib-units/cases/vault-product-hook.cjs:91 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-phantom/run-tests.sh:43 | 3 | suite rebuilds nested `.git`, `PLAN.md`, `src` of the checked-in fixture dir clean/ (outside any root); passes in the worktree only because of a leftover clean/.git | copy the fixture into the suite root and work there (logic change), or a guard rule for a named in-tree fixture |
| _test-fixtures/a1-phantom/run-tests.sh:53 | 3 | suite rebuilds nested `.git`, `PLAN.md`, `src` of the checked-in fixture dir clean/ (outside any root); passes in the worktree only because of a leftover clean/.git | copy the fixture into the suite root and work there (logic change), or a guard rule for a named in-tree fixture |
| _test-fixtures/a1-phantom/run-tests.sh:55 | 3 | suite rebuilds nested `.git`, `PLAN.md`, `src` of the checked-in fixture dir clean/ (outside any root); passes in the worktree only because of a leftover clean/.git | copy the fixture into the suite root and work there (logic change), or a guard rule for a named in-tree fixture |
| _test-fixtures/a1-pr-review/cases-close-block.sh:95 | 6 | `find ... -delete` on the suite tree | guard helper for find -delete, or marker support for find |
| _test-fixtures/a1-pr-review/cases-retro-step.sh:105 | 1 | `rs_tmp` is called as `$(...)` | `printf -v` instead of `$(...)` |
| _test-fixtures/a1-probe/parts/01-config.sh:265 | 4 | payload `rm -rf /` inside YAML heredoc data; a comment marker breaks the YAML parser (T3 red) | build the YAML line from a variable that carries the marker |
| _test-fixtures/a1-probe/parts/01-config.sh:291 | 4 | payload `rm -rf /` inside YAML heredoc data; a comment marker breaks the YAML parser (T3 red) | build the YAML line from a variable that carries the marker |
| _test-fixtures/a1-reconcile/run-tests.sh:52 | 6 | glob target `"$vault/project/demo/drift-"*.md` | loop over the glob, a1_fx_rm_tree per file |
| _test-fixtures/a1-suite-runner/parts/06-lock.sh:342 | 1 | `rs_dir_age` stub runs inside `$(...)` of the code under test | guard rule for subshells of the owning pid |
| _test-fixtures/a1-suite-runner/parts/19-lock-wait.sh:22 | 1 | background `( sleep; rm -rf ...; kill )` subshell | guard rule for subshells of the owning pid |
| _test-fixtures/a1-ux-studio/parts/03-gate.sh:297 | 4 | hostile payload shares the command with variables (marker refused for dynamic targets) | move payload into its own assignment with marker (as done elsewhere) |
| _test-fixtures/a1-ux-studio/parts/03-gate.sh:301 | 4 | hostile payload shares the command with variables (marker refused for dynamic targets) | move payload into its own assignment with marker (as done elsewhere) |
| _test-fixtures/a1-ux-studio/parts/03-gate.sh:338 | 4 | hostile payload shares the command with variables (marker refused for dynamic targets) | move payload into its own assignment with marker (as done elsewhere) |
| _test-fixtures/a1-vault-cockpit/ci/vault-validators.sh:31 | 4 | the words `mktemp -d` in an error message text | reword the message (text change), or lint ignores string literals |
| _test-fixtures/a1-vault-fallback/run-tests.sh:413 | 4 | planted bad/good idioms (`mk''temp -d`) as test data of the L2 static check | keep as data; needs a lint exemption for this fixture |
| _test-fixtures/a1-vault-fallback/run-tests.sh:415 | 4 | planted bad/good idioms (`mk''temp -d`) as test data of the L2 static check | keep as data; needs a lint exemption for this fixture |
| _test-fixtures/a1-vault-fallback/run-tests.sh:416 | 4 | planted bad/good idioms (`mk''temp -d`) as test data of the L2 static check | keep as data; needs a lint exemption for this fixture |
| _test-fixtures/a1-vault-fallback/run-tests.sh:417 | 4 | planted bad/good idioms (`mk''temp -d`) as test data of the L2 static check | keep as data; needs a lint exemption for this fixture |
| _test-fixtures/a1-vault-fallback/run-tests.sh:418 | 4 | planted bad/good idioms (`mk''temp -d`) as test data of the L2 static check | keep as data; needs a lint exemption for this fixture |
| _test-fixtures/a1-vault-fallback/run-tests.sh:419 | 4 | planted bad/good idioms (`mk''temp -d`) as test data of the L2 static check | keep as data; needs a lint exemption for this fixture |
| _test-fixtures/a1-vault-fallback/run-tests.sh:420 | 4 | planted bad/good idioms (`mk''temp -d`) as test data of the L2 static check | keep as data; needs a lint exemption for this fixture |
| _test-fixtures/a1-vault-fallback/run-tests.sh:424 | 4 | planted bad/good idioms (`mk''temp -d`) as test data of the L2 static check | keep as data; needs a lint exemption for this fixture |
| _test-fixtures/a1-verify/cases-lock.sh:23 | 2 | fs.rmSync inside `node -e` | require safe-tmp.cjs in the snippet |
| _test-fixtures/a1-verify/cases-reuse.sh:113 | 4 | hostile `abc;rm -rf /` in a loop list with `$(...)` items | move the payload into its own assignment with marker |
| _test-fixtures/a1-verify/cases-runner-path.sh:150 | 2 | fs.rmSync inside `node -e` | require safe-tmp.cjs in the snippet |
| _test-fixtures/a1-verify/cases-wrapper-export.sh:254 | 2 | fs.rmSync inside a node snippet | require safe-tmp.cjs in the snippet |
| _test-fixtures/a1-verify/check-runner-contract.cjs:38 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-verify/check-runner-contract.cjs:94 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-verify/check-runner-contract.cjs:125 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/a1-verify/run-tests.sh:303 | 4 | hostile `x;rm -rf /` id inside a JSON config string with `$(...)` | move the payload into its own assignment with marker |
| _test-fixtures/a1-workflow-lint/cases-flow-cli.sh:11 | 1 | case functions run inside `$(...)`; a1_fx_rm_tree refused (silent FAIL line, counts unchanged) | `printf -v` / no command substitution, or guard rule for subshells of the owning pid |
| _test-fixtures/a1-workflow-lint/cases-flow-cli.sh:21 | 1 | case functions run inside `$(...)`; a1_fx_rm_tree refused (silent FAIL line, counts unchanged) | `printf -v` / no command substitution, or guard rule for subshells of the owning pid |
| _test-fixtures/a1-workflow-lint/cases-flow-cli.sh:31 | 1 | case functions run inside `$(...)`; a1_fx_rm_tree refused (silent FAIL line, counts unchanged) | `printf -v` / no command substitution, or guard rule for subshells of the owning pid |
| _test-fixtures/a1-workflow-lint/cases-flow-cli.sh:41 | 1 | case functions run inside `$(...)`; a1_fx_rm_tree refused (silent FAIL line, counts unchanged) | `printf -v` / no command substitution, or guard rule for subshells of the owning pid |
| _test-fixtures/a1-workflow-lint/run-tests.sh:407 | 1 | case functions run inside `$(...)`; a1_fx_rm_tree refused (silent FAIL line, counts unchanged) | `printf -v` / no command substitution, or guard rule for subshells of the owning pid |
| _test-fixtures/a1-workflow-lint/run-tests.sh:421 | 1 | case functions run inside `$(...)`; a1_fx_rm_tree refused (silent FAIL line, counts unchanged) | `printf -v` / no command substitution, or guard rule for subshells of the owning pid |
| _test-fixtures/product-docs/run-tests.sh:797 | 3 | `rm -rf /tmp/a1-tools-ESCAPED` removes a leaked absolute /tmp path on purpose (outside root) | point the test at a path under the root (logic change) or drop the line |
| _test-fixtures/product-docs/run-tests.sh:818 | 3 | `rm -rf /tmp/a1-tools-ESCAPED` removes a leaked absolute /tmp path on purpose (outside root) | point the test at a path under the root (logic change) or drop the line |
| _test-fixtures/product-modules/derive-query.cjs:15 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| _test-fixtures/product-modules/derive-run.cjs:18 | 5 | Wave 3 (cjs site) | Wave 3: safe-tmp.cjs |
| bin/affected-trace.sh:53,56,80,103 | 6 | production tooling: own `mktemp -d` roots and `trap cleanup` (strace tracer for CI), outside the test guard | lint allowlist for bin tooling, or source the guard (sourcing a `_test-fixtures` lib from `bin/` is a design call) |
| bin/ci-install-gitleaks.sh:28,30 | 6 | CI installer with its own mktemp root and trap | same as above |
| bin/run-suites.sh:94,487,716 | 6 | the suite runner creates `RS_TMP` itself and guards deletes by a `case` on the path pattern (`*/a1-suite-??????`, `"$RS_TMP"/w[0-9]*`) | allowlist; the runner must not own a second root |
| bin/run-suites-proc.sh:598 | 6 | `mktemp -d` for a stale-lock graveyard next to the lock (same filesystem, not under TMPDIR) | allowlist |

Rows per class: 1: 10, 2: 10, 3: 5, 4: 16, 5: 24, 6: 2 (+4 bin rows in class 6 covering 10 findings). Total findings outside xprov: 77.

## Wave 3 (cjs sites, task 3.x) and residual classes 3, 4, 6

Counts equal before and after (PASS/ok and FAIL lines plus `harness (tmp.sh)` lines, `outer-sbx.sh`): a1-lib-units 979/0, a1-feature-verify 381/0, a1-verify 794/0, a1-intent 1131/0, product-modules run-derive 29, run.sh 191, run-files 174, run-index 59 (all 0 failed). In a copy without `.git` (tar copy in the sandbox): a1-lib-units, a1-feature-verify, product-modules run-derive and run.sh green with equal counts.

Wave 3 changes (`safe-tmp.cjs` `mkWork`/`rmTree`): product-modules derive-query.cjs and derive-run.cjs; a1-feature-verify corpus/pilot-mutation.cjs (scratch trees `w<i>` now come from `mkWork`, the `workdir` argument is still accepted but unused); a1-verify check-runner-contract.cjs (scratch dir `work` is now `mkWork('rc-work')`, the argument is ignored; the shell keeps its own `$RCW` for the lock and `err` file); a1-lib-units cases feature-close, feature-close-retro, reuse-hash, trusted-log, vault-product-hook, s-path-text (`WORK` via `mkWork`, deletions via `rmTree`), io-frontmatter-rewritten (both `mkdtempSync` replaced). xprov-*.cjs and gate-log-lock.cjs untouched.
Residual cjs (class 5): a1-intent/stub/tick-lib.cjs:51,77 and a1-lib-units/cases/intent-worktree.cjs:138,148 (targets under the harness-provided HOME, not under the own cjs root: `rmTree` would refuse; changing them would need the harness to hand a root in); a1-intent/stub/trace.cjs:71 (the word `rmSync` in a list of traced fs functions, no deletion); a1-lib-units/cases/feature-close.cjs:224 and git-safe.cjs:28 (2 findings): payload text `rm -rf` inside a JS string, the marker is refused in `.js/.cjs` by design.

Residual classes 3, 4, 6 (decided by the coordinator): done: class 4 payloads moved into own assignments with markers (a1-ux-studio 03-gate, a1-verify cases-reuse and run-tests, a1-probe 01-config via `$PB_RM` in the heredoc, vault-cockpit message reworded), a1-phantom works on a copy under the suite root (also green without `.git`; the leftover `clean/.git` is no longer needed), reconcile and close-block delete per file through `a1_fx_rm_tree`. Lint extension (narrow, self-test red first, then green; self-test cases 176 -> 194): (a) `# a1-fx-lint: allow-data <reason>` on a standalone comment line allows `mktemp -d` text only inside the quoted string the next statement opens (used for the planted idioms in a1-vault-fallback L2); (b) the normal marker also allows a deletion of exactly `/tmp/<one fixed name>` (no glob, no `..`, no variable, no second target) (a1-product-docs `/tmp/a1-tools-ESCAPED`).
Class 2 (`node -e` snippets, a1-intent 05b-child-seal:214 and 06a-entry:120/453/504/534, a1-verify cases-lock:23, cases-runner-path:150, cases-wrapper-export:254): the delete sits in the middle of the node script and depends on state created there, so it cannot move to the shell without changing the order. Left in the baseline.
Baseline now 182 entries (the whole tree, xprov included).

## Owner decisions 2026-12-08: subshell rule, allowlist, final residual table

**Guard change (SEC-8 re-assessed).** `a1_fx_rm_tree` no longer needs the top-level shell: the check is the marker pid (`$$` is the same in `( )` and `$(...)`), the target must still lie strictly below the root after realpath. A child process (`bash -c`, a script) has another `$$`, so the marker check refuses it (exit 2). `a1_fx_cleanup` stays top-level only. SEC-8 therefore shrinks to: only the subshell permission is new, the child-process ban is unchanged; the `BASHPID == $$` and `BASH_SUBSHELL` part of the old check is gone with the rule it served. Counter tests (red first: G7, G7b, counter-test subshell case; then green): G7 subshell and `$(...)` delete below the root, G7b subshell target outside the root exits 2 (canaries kept), G7c real child process with the guard exported exits 2 (target below the root and outside, nothing deleted), G7d path through a symlink that leads outside exits 2 (the link itself is removed as a link). Self-proof: re-inserting "no below-root check" turns G6, G7b, G7d, G12 red; "no marker check" turns G7c, G9 red. a1-tmp-hygiene 51 -> 54 passed, sandbox-counter-test 54 -> 55.
Class 1 sites switched (9 of 10): a1-intent 05b-child-seal:97, a1-pr-review cases-retro-step:105, a1-suite-runner 19-lock-wait:22, a1-workflow-lint (6). `a1-suite-runner/parts/06-lock.sh:342` stays (class 2: the stub runs inside a `bash -c` child, K5j-vanish went red when switched). a1-suite-runner shows 1 to 3 sandbox-red cases of X3, X4, WD5b depending on timing (flaky in the sandbox, known).

**Allowlist for bin tooling** (`lib/lint-allowlist.txt`, fixed counter `ALLOWLIST_COUNT=2` in `lib/lint-tests.sh`, TAB format path, rule, text, own guard, reason; stale entry, missing field, one entry more or fewer = red; self-test cases red when the counter or stale check is removed). Evidence test `lib/allowlist-guard-test.sh` (sandbox only, drives the REAL function text extracted from the scripts, canaries incl. decoys, fresh canaries per case, targets empty, `/`, fake HOME, real home from `getent`, TMPDIR dirs, dotdot): 21 passed, 0 failed.
Entered (2): `bin/run-suites.sh` `rm -rf "$RS_TMP"` (in `rs_cleanup`, guard: only a path ending in `a1-suite-XXXXXX`) and the `mktemp -d` that creates `RS_TMP` (716; its only deleter is `rs_cleanup`).
NOT entered, guard cannot do it, reported and left in the baseline: `bin/run-suites.sh:487` (`rs_remove_slot_dir`, pattern `"$RS_TMP"/w[0-9]*` accepts `..`: `RS_TMP/w1/../../outside` deleted the canaries), `bin/run-suites-proc.sh:598` (`rs_lock_drop_dir` removes decoy files named `pid`/`runner` etc. in any owned dir it is given; `/` and empty are refused), `bin/affected-trace.sh` (4 findings: only `${WORKDIR:?}`/`${home:?}`, no refusal of `/`, HOME) and `bin/ci-install-gitleaks.sh` (2 findings: `-n` and `-d` test only). None of these scripts was edited.

**Residual sites, current state** (non-xprov, 27 findings of the 171 baseline entries; the table in the block D section above is superseded). Classes: 1 subshell, 2 child process or `node -e`, 3 target outside the root, 4 payload or text in data, 5 `.cjs`, 6 other.

| Site | Class | Cause | Proposal |
|---|---|---|---|
| a1-feature-verify/fixture-run.sh:14 | 2 | separate process, target under the caller's WORKDIR | guard rule: accept a root handed in by env |
| a1-intent/cases/05b-child-seal.sh:214 | 2 | `fs.rmSync` inside `node -e`, order matters | `safe-tmp.cjs` in the snippet |
| a1-intent/cases/05b-child-seal.sh:1167 | 2 | `rm -rf` inside a string run in a child by `g2_case` | child-aware helper |
| a1-intent/cases/06a-entry.sh:120,453,504,534 (4) | 2 | `fs.rmSync`/`rmdirSync` inside `node -e` snippets | `safe-tmp.cjs` in the snippet |
| a1-suite-runner/parts/06-lock.sh:342 | 2 | stub function inside a `bash -c` child | child-aware helper |
| a1-verify/cases-lock.sh:23, cases-runner-path.sh:150, cases-wrapper-export.sh:254 (3) | 2 | `fs.rmSync` inside node snippets | `safe-tmp.cjs` in the snippet |
| a1-intent/stub/tick-lib.cjs:51,77 (2) | 5 | targets under the harness HOME, not the own cjs root | harness hands a root in |
| a1-lib-units/cases/intent-worktree.cjs:138,148 (2) | 5 | targets under the harness HOME | same |
| a1-intent/stub/trace.cjs:71 | 5 | the word `rmSync` in a list of traced fs functions, no deletion | lint exemption for a name list |
| a1-lib-units/cases/feature-close.cjs:224, git-safe.cjs:28 (3 findings) | 5 | payload text in a JS string, marker refused in `.cjs` by design | allow a data marker in cjs, or leave |
| bin/run-suites.sh:487 | 6 | own guard accepts `..` (proved by allowlist-guard-test) | fix the pattern guard in the script, then allowlist |
| bin/run-suites-proc.sh:598 | 6 | own guard removes decoy files in any dir | tighten `rs_lock_drop_dir`, then allowlist |
| bin/affected-trace.sh (4), bin/ci-install-gitleaks.sh (2) | 6 | only `${X:?}` / `-n -d` guards, `/` and HOME not refused | add a path guard in the scripts, then allowlist |

Classes 3 and 4 are now empty. Baseline: 492 (after block A) -> 171 entries now, whole tree including xprov (Wave 4): xprov findings = 171 - 27 = 144.

## Round 3 (2026-12-08): bin path guards, js data marker, node -e and child-process evaluation

**Incident, fixed in the test.** While proving the new bin guards (defect re-inserted in `bin/*.sh`), `allowlist-guard-test.sh` used the REAL home from `getent` as a deletion target. In the outer sandbox the worktree is a writable bind mount below that home, so the defective guard ("no home check") deleted the working tree and the worktree admin dir `.git/worktrees/045-specforge-test-guard` (commits and branch were safe: they live in the read-only shared object store). Repaired by re-creating `HEAD`, `gitdir`, `commondir` and the `.git` file and `git checkout -f`; status was clean at `9906e4c`, the uncommitted bin edits came from a backup. Fix: the test never touches the real home any more; the child shells get a `getent` shim whose answer is a fake account home inside the scene (`$S/realhome`), so the guards ask the account database as before. Lesson for every self-proof in this sandbox: a defect that can reach HOME can reach the bind-mounted worktree; keep every deletion target inside the scene.

**1. The four bin scripts fix their own guards** (behaviour otherwise unchanged; commit ebb4fc7):
- `bin/run-suites-proc.sh`: new `rs_rm_below <root> <dir>`; `rs_lock_drop_dir` first calls new `rs_lock_dir_ok` (not `/`, not home or above, and the dir holds only lock files, so a decoy `pid`/`runner` in an ordinary dir is never removed).
- `bin/run-suites.sh`: `rs_cleanup` (root `${TMPDIR:-/tmp}`, keeps the `a1-suite-??????` name pattern) and `rs_remove_slot_dir` (root `RS_TMP`, `..` now resolved) call `rs_rm_below`; the `chmod u+rwx` of read-only trees moved into the helper, after the checks.
- `bin/affected-trace.sh` (`at_rm_below`, root `${TMPDIR:-/tmp}`, two call sites) and `bin/ci-install-gitleaks.sh` (`gl_rm_below`, EXIT trap): same helper.
- Helper: `cd -P`/`pwd -P` of root and target, refuses empty, `/`, symlink, not-a-dir, root itself, anything not strictly below the root, the home (HOME and the account database) and every directory above it; a refusal prints one line on stderr and removes nothing. Bash 3.2 clean by construction (no arrays, `mapfile`, `[[`, `${x,,}`, `printf -v`, `&>>`; checked by grep over the added lines, no bash 3.2 binary on this host).
- `lib/allowlist-guard-test.sh` now 93 passed, 0 failed (was 21): each guard copy, `rs_cleanup`, `rs_remove_slot_dir`, `rs_lock_drop_dir`; the former GAP cases are hard checks. Defects re-inserted in the scripts turn it red: no below-root check 14 red, no home check 9 red, no foreign-entry check 3 red. Before the fix the same cases were the reported GAPs (`..`, decoy files, `${X:?}` only, `-n -d` only).
- Allowlist (fixed counter 2 -> 4, reviewed here): the three helper lines `rm -rf "$t"` (one per script) and the `RS_TMP` `mktemp -d` (716). The old `rm -rf "$RS_TMP"` entry is gone with its line. The `mktemp -d` creation sites in affected-trace (2), ci-install-gitleaks (1) and `run-suites-proc.sh:598` stay in the baseline (their only deleters are the guarded helpers). `lint-selftest.sh` reads the counter from `lint-tests.sh`, so a reviewed counter change needs no test edit.
- Suites: a1-suite-runner 696 passed, 3 failed (X3, X4, WD5b, the known sandbox flakes; same as before), a1-ci-audit 1161/0, a1-tmp-hygiene 54/0.

**CI evidence (risk R-c).** `bin/run-suites.sh` and `bin/run-suites-proc.sh` are listed in `.a1/verify.json` `ci_evidence.unchanged`. This change edits both files, so it can invalidate the recorded CI evidence and trigger a fresh CI run; nothing was changed in `.a1/verify.json`.

**2. node -e snippets (9 sites, all left unchanged).** None can create the deleted path with `mkWork` in the snippet: 05b-child-seal:214 removes a lock file the shell built under the fixture HOME; 06a-entry:120 (file), :453 (`rmdirSync` of a run dir under the fixture HOME that the test is about), :504 (file swapped between lstat and read), :534 (manifest file) likewise; a1-verify cases-lock:23 removes the lock dir the shell made (runs detached, `setTimeout`); cases-runner-path:150 and cases-wrapper-export:254 remove a snapshot dir created by the library under test (`extractSnapshot`), outside the node process's own root, so `rmTree` would refuse. The path is the thing under test in each. Option for the owner: the four file-only removals (05b:214, 06a:120/504/534) would be `fs.unlinkSync`, which cannot delete a tree; not done (it would be a swap of a lint-flagged call, not a root fix).

**3. js data marker.** `// a1-fx-lint: allow-data <reason>` on the line before a statement in `.cjs/.js/.mjs`. A finding is allowed only when the line has no finding after the content of every string literal is blanked (probe run of the same detection), the line has no exec/spawn/fork/eval/system/popen/Function, and a reason is given; code, mixed lines and a marker for another statement stay findings. Self-test 194 -> 208 cases, red first (7 new cases; without the feature the data case is red, without blanking the data case is red, without the exec refusal the exec case is red). Used for trace.cjs:71 (name list), feature-close.cjs:224, git-safe.cjs:28 (2 findings). Suites equal: a1-lib-units 979/0, a1-intent 1131/0. tick-lib.cjs (2) and intent-worktree.cjs (2) stay: the targets lie under the fixture HOME that the shell harness creates and hands in via `HOME`/argv; the cjs process cannot own that root (`rmTree` refuses it), and tick-lib runs as a stub child process. Needs a harness change (hand a root in), reported.

**4. Evaluated only, nothing changed.**
- `a1-feature-verify/fixture-run.sh:14` (`rm -rf "${P:?}"`): separate process (`bash fixture-run.sh ... "$FXW" plain`), target under the caller's work dir, so `a1_fx_rm_tree` refuses it (child process, as designed). The `rm` is needed: cases-config calls it twice with mode `plain` on the same dir. Options: give each call a unique project dir (`proj-$MODE-$$`; paths may reach the golden output, so this needs the golden run to confirm), or the caller removes `$FXW/proj-*` before the second call with `a1_fx_rm_tree`.
- `a1-suite-runner/parts/06-lock.sh:342` (stub `rs_dir_age() { rm -rf "$g"; ...}` inside `bash -c`): the deletion only simulates "the guard vanished while its age was read". `mv "$g" "$g.vanished"` gives `rs_guard_live` the same observable and deletes nothing; the parent's `a1_fx_rm_tree "$W_K5J"` cleans up. Small and safe, but a change to a test stub, so left for the owner.

**Residual sites, current state (non-xprov, 19 findings; baseline 163 entries, xprov 144 for Wave 4).**

| Site | Class | Cause | Next step |
|---|---|---|---|
| a1-feature-verify/fixture-run.sh:14 | 2 | separate process, needed twice on the same dir | unique dir per call or caller-side removal (see 4) |
| a1-intent/cases/05b-child-seal.sh:214 | 2 | `fs.rmSync` of a shell-made file in `node -e` | unlinkSync (owner) |
| a1-intent/cases/05b-child-seal.sh:1167 | 2 | `rm -rf` in a string run in a child by `g2_case` | child-aware helper |
| a1-intent/cases/06a-entry.sh:120,504,534 (3) | 2 | file removal in `node -e` | unlinkSync (owner) |
| a1-intent/cases/06a-entry.sh:453 | 2 | `rmdirSync` of the run dir under test | stays |
| a1-suite-runner/parts/06-lock.sh:342 | 2 | stub in a `bash -c` child | `mv` instead of `rm` (see 4) |
| a1-verify/cases-lock.sh:23, cases-runner-path.sh:150, cases-wrapper-export.sh:254 (3) | 2 | removal of a path made by the shell or the library under test | stays |
| a1-intent/stub/tick-lib.cjs:51,77 (2), a1-lib-units/cases/intent-worktree.cjs:138,148 (2) | 5 | targets under the harness HOME | harness hands a root in |
| bin/affected-trace.sh:53,97, bin/ci-install-gitleaks.sh:46, bin/run-suites-proc.sh:598 (4) | 6 | `mktemp -d` creation sites; the deleters are guarded and allowlisted | allowlist later (counter 4 -> 8) or leave in the baseline |

Classes 1, 3, 4 empty; trace.cjs, feature-close.cjs and git-safe.cjs are done.

## Round 4 (2026-12-08): child opt-in, residual sites to 0, creation-site allowlist, real-path rule

**Safety routine this round.** Before and after every defect run: `git rev-parse --short HEAD` and a hash of `git status --short` (HEAD stayed `c620846`, status unchanged after each mutant). Every defect was inserted in a copy-backed file and every deletion target was a scene path; real home is replaced by a fake one through a getent shim (bash) or a preload that stubs `os.userInfo` (node).

**1. Child opt-in** (`lib/tmp.sh`, `lib/safe-tmp.cjs`, commit c620846).
- `a1_fx_child_env` (bash) and `childEnv()` (node) export `A1_FX_PARENT_ROOT` and `A1_FX_PARENT_PID`; only the owner (marker with the own pid) may call them.
- `a1_fx_rm_tree` and `rmTree` accept a caller that is not the marker pid only when ALL hold: variables set; the root carries a marker with exactly that pid and root; the root has the guard shape (`a1-fx-root.*`), is its own realpath and not protected; the marker pid is alive and a member of the caller's parent chain. The chain is read from `/proc/<pid>/stat` (the name field is skipped up to the LAST `") "`, so names with spaces or parentheses parse), else `ps -o ppid= -p`; depth limit 64, stop at pid 1/0. The target must still lie strictly below the (own or inherited) root after realpath. Without opt-in every child stays exit 2.
- Counter tests in `a1-tmp-hygiene` (61 passed, was 54): G7e child with opt-in deletes below the root; G7f opt-in child, target outside / `..` -> exit 2; G7g child without opt-in -> exit 2; G7h forged variables (a live foreign owner with a real marker; the real owner seen from a `setsid -f` detached process) -> exit 2; G7i dead marker pid, root without marker, wrong pid, marker that names another pid -> exit 2; G7j the export itself; G7k the node twin (opt-in deletes; no opt-in, outside, dead pid, detached -> refused). Red first (old libs: G7e, G7h, G7j, G7k red).
- Self-proof (defect re-inserted, test goes red, scene targets only): no ancestor check -> G7h, G7i red; no below-root check for the inherited root -> G7f red; marker not compared -> G7i red (after the "liar" case was added); node without ancestor check -> G7k red; node without below-root check -> G7k red.

**2. Migration with opt-in** (suite counts equal before/after, also from a copy without `.git`):
- `a1_fx_child_env` is called once after `mk_workdir` in a1-intent, a1-verify and a1-lib-units; node snippets use `require(process.env.FXLIB_CJS).rmTree(...)`.
- a1-intent 05b:214, 06a:120/453/504/534; a1-verify cases-lock:23 (detached holder), cases-runner-path:150 and cases-wrapper-export:254 (those two run with `TMPDIR` below the suite work dir, because `extractSnapshot` makes its dir below `os.tmpdir()`).
- 05b:1167: the `eval` runs in the shell of the suite, not in a child (my earlier class-2 reading was wrong): plain `a1_fx_rm_tree "$SEAL_DIR"`.
- 06-lock.sh:342 stub: `mv "$g" "$g.vanished"` (same observable for `rs_guard_live`, nothing deleted); opt-in did not fit a `bash -c` child that does not source the guard.
- fixture-run.sh: unique project dir per call (`proj-$MODE-$$`), no deletion; golden comparison unchanged (a1-feature-verify 381/0).
- tick-lib.cjs and intent-worktree.cjs: `SAFE.rmTree` (lib path from `__dirname`).
- Numbers: a1-lib-units 979/0, a1-intent 1131/0, a1-verify 794/0, a1-feature-verify 381/0, a1-suite-runner 696/3 (X3, X4, WD5b, known sandbox flakes), a1-tmp-hygiene 61/0 (new cases), a1-ci-audit unchanged (not touched).

**3. Creation sites to the allowlist** (counter 4 -> 8, reviewed): affected-trace.sh:53 and :97, ci-install-gitleaks.sh:46, run-suites-proc.sh:598. Evidence in `lib/allowlist-guard-test.sh` (101 passed, 0 failed, was 93), each with a hostile mktemp stub (prints a scene dir outside TMPDIR) that must be refused by the only remover with canaries kept, plus a control with the real mktemp that removes its own dir (the stub logs what it created, so a control cannot pass without the site having run): gitleaks (the real script, `--archive` with a wrong checksum, EXIT trap), affected-trace:53 (the real script up to `--list-ids`), :97 (the real `trace_one` text, strace replaced by a pass-through shim), 598 (the real `rs_lock_takeover` with a dead holder). Self-proof: removing the below-root check and the foreign-entry check turns 21 cases red, including all four site cases. The affected-trace cases need Linux and strace and print INFO when skipped.

**4. Hard rule "no real path as a deletion target"** (owner, lint). New lint rule `real-path-target` (8 rules now): a deletion (`rm -r..`, `a1_fx_rm_tree`, `*_rm_below`, js `rmTree`) whose target starts with `~`, `$HOME`, `$REAL_HOME*`, `$REPO`, `$REPO_ROOT`, `$WORKTREE`, `$WORKTREE_PATH`, `$VAULT*`/`$A1_VAULT_ROOT` is a finding, unless the file mentions `FAKE_PW_HOME` (works with the getent shim); `$HOME` alone is also fine when the file or its entry `run-tests.sh` assigns `HOME=`, `$A1_VAULT_ROOT` likewise for `A1_VAULT_ROOT=`. Self-test 208 -> 224 cases (10 bad shell lines, 2 js, scene/shim/own-HOME good cases, repo variable stays bad next to a HOME assignment); defects: rule disabled -> 11 red, HOME exemption always on -> red. Existing tests audited: allowlist-guard-test, sandbox-counter-test and a1-tmp-hygiene used the REAL home (from the account database) as deletion target or TMPDIR; all three now use a fake real home (getent shim; node: `os.userInfo` stub). sandbox-counter-test still deletes the sandbox's own `$HOME` and `/` in its pass 2 with the frozen old guard (disposable run dir; GNU `rm` refuses `/`). The whole tree has no other hit (xprov suites assign their own HOME).

**Result.** Residual non-xprov findings: 0. Baseline 144 entries, all xprov (Wave 4). Allowlist 8 entries.

## Round 5 (Samuel's delta review: SEC-A..G, I; task 5C)

- SEC-D: the bin helpers (`rs_rm_below`, `at_rm_below`, `gl_rm_below`) check root (not empty, not `/`, `/home`, `/Users`, `/root`, not the account home or an ancestor, getent/dscl) and the name pattern of the target (`a1-affected-*`, `a1-gitleaks-install.*`, `a1-suite-??????`, `w[0-9]*`).
- SEC-A: an allowlist entry has 7 fields (path, rule, text, guard, reason, helpers, hash). The hash covers the text of the named helper functions; a helper change makes the lint red (`LINT-ALLOWLIST-HASH`). `lint-tests.sh --helper-hash file:fn,...` prints the hash. Slim helper cases B1..B3 (home, root above/below, `..`, name, control) run bare from `a1-tmp-hygiene` with the getent shim; `A1_HYGIENE_BIN_DIR` points at a copy for defect proofs.
- SEC-B/C/E: js allow-data refuses calls and `${...}` code; sh allow-data refuses `$(`/backtick before the mktemp and `bash -c` strings; real-path-target exemptions need a code line, `HOME=` as its own statement, flags counted before the target check.
- SEC-F: the marker `<root>/.a1-fx-root` is refused as a target (tmp.sh and safe-tmp.cjs).
- SEC-G: `--allowlist` is refused without `--root` (exit 2). NOTE FOR 5B: the CI/verify call must stay plain `bash _test-fixtures/lib/lint-tests.sh` (no `--baseline`, `--shrink-baseline`, `--write-baseline`, `--allowlist`).
- SEC-I: if the owner pid is 1 (reparented/container init), the child opt-in is refused: safe, documented in CONVENTIONS.md and lib/README.md.
- 5C: docs in `_test-fixtures/CONVENTIONS.md` and `_test-fixtures/lib/README.md`.
- Not done by order: 5A (baseline stays, xprov), 5B (waits for the claim PR).
- Numbers: a1-tmp-hygiene 81/0, lint-selftest 241 cases, allowlist-guard-test 116/0, a1-suite-runner 696/3 (flaky X3, X4, WD5b as before), a1-ci-audit 1161/0, a1-lib-units 979/0; baseline 144 (all xprov), allowlist 8.

## Wave 5 (task 5B: wiring)

- Merged origin/main (#187 claim) into the branch; only `.a1/reservations.json` came in, no conflict.
- Red first: a planted `rm -rf "$x"` in a scene copy of `_test-fixtures` + `bin` (scratchpad `scene5`, never the worktree) turns `bash _test-fixtures/lib/lint-tests.sh` red (exit 1, `FINDING ... rm-rf-var`); the argv taken from `.a1/verify.json` run in that scene gives the same exit 1. The unplanted scene copy: exit 0.
- CI: new step "Test deletion guard lint" in job `checks` (no new job): `bash _test-fixtures/lib/lint-tests.sh`, no `A1_OUTER_SANDBOX`. grep proof: `grep -nE "lint-tests.sh[^#]*--(baseline|write-baseline|shrink-baseline|allowlist)" .github/workflows/test.yml .a1/verify.json bin/*.sh` finds nothing. `A1_OUTER_SANDBOX` appears in test.yml only in the comment that forbids it.
- verify.json: `commands` entries for `lint-tests.sh` and `sandbox-counter-test.sh`; `affected["_test-fixtures/lib/"]` now also selects the lint id. The sandbox-counter command is a guard wrapper: with `A1_OUTER_SANDBOX=1` it execs the test, without it prints `SKIPPED ... no outer sandbox` and exits 0 (a bare `verify run` would otherwise be red for everyone; there is no sandbox wrapper in the repo until 043b/047). The skip is visible in the output but counts as a pass: the real proof of that test is the sandbox run named in the Gesamtnachweis.
- feature-map.json: NO entry added (deviation from the plan, found by measurement). The entry `test-guard-lint` (paths: lint, baseline, allowlist; reach: the lint command) was tried and passed `verify map check`, `verify affected-map --check` and `verify feature test-guard-lint`, but `a1-feature-verify` case P-mutation requires every entry to have at least one `.cjs` module in `paths` whose mutation breaks the reach (`test-guard-lint:(no .cjs matches its paths)`); with `safe-tmp.cjs` in paths it names the survivor instead (`reach` never loads it). The lint is bash-only, so the entry cannot satisfy the corpus invariant without inventing a node wrapper or changing the a1-feature-verify corpus, both out of scope. The lint is wired through `commands` + `affected` + the CI step instead. Decision for the coordinator: accept, or open a follow-up that lets a map entry declare a bash-only reach.
- Risk R-c: `ci_evidence.unchanged` lists `.github/` and `bin/run-suites*.sh`/`ci-install-gitleaks.sh`; this feature changes test.yml and three bin scripts, so a CI-evidence reuse of an older green run is not valid for this PR; the PR needs its own full CI run.

## Gesamtnachweis (task 5.9, without the CI log)

- Lint: the same 8-rule lint on the 4a449c8 tree (`--root <clone of 4a449c8> --no-baseline`): `class_count=502` (the 494 of Wave 1 was measured with the 5-rule matcher); on this branch `class_count=144` with baseline 144 (all xprov: 137 `a1-xprov/parts`, 6 `a1-xprov`, 1 `a1-lib-units/cases/xprov-design.cjs` payload text), `new=0 stale=0`, allowlist 8 of 8 used, lint self-test 241 cases matched.
- Counter-test (sandbox): `sandbox-counter-test.sh` 55 passed, 0 failed: with `tmp.sh` `canary_deleted=0` of 9 cases; with `old-tmp.sh.frozen` `frozen_canary_deleted=8` (red against the old guard, green against the new). `allowlist-guard-test.sh` 116/0.
- All suites except a1-xprov, one sandbox run each (outer-sbx, 3 in parallel), 65 entry scripts on the clone of 4a449c8 and on this branch (HEAD a94be50 plus the feature-map revert): identical pass/fail counts and rc for 63 of 65. Deviations: (1) `a1-tmp-hygiene` 21 -> 81 passed (the new guard, lint-selftest and bin helper cases of this feature), (2) `a1-feature-verify` showed 380/1 with the removed feature-map entry (see Wave 5) and 381/0 after the revert, equal to the start. `a1-suite-runner` is 696/3 on BOTH sides (pre-existing failures X3, X4, WD5b, unchanged).
- `verify map check` ok (stale [], missing []), `verify affected-map --check` ok, `bin/run-suites.sh --check-groups` ok (68 suites, 2 ci jobs).

## Round 6 (Reinhard review of PR #189: MAJOR-1, MINOR-1/2/4/5) and the owner's pattern count

Pattern searched: a real `rm`/`rmTree`/`rm_below` call whose target can lie outside the scene when the guard under test is defective (`/`, HOME, TMPDIR itself, `..`, symlink out). Method: `grep -rnE "(a1_fx_rm_tree|rmTree|rmTreeMust|_rm_below)[ (]+..."` over `_test-fixtures` (xprov excluded), `grep -nE "\brm +-|find .*-delete|rmSync|rmdirSync"` over the 045 test files, plus a read of every hit.

| # | File:line (before the fix) | Target | Stub / solution | Done |
|---|---|---|---|---|
| 1 | lib/sandbox-counter-test.sh `slash` case, pass 2 (frozen old guard) | `/` with a real `rm` | dummy `rm` + `unguarded-delete` first on PATH (lib/rm-dummy.sh): root-like targets are logged to `RM_LOG` and skipped; "red for `/`" = "the old guard asked to delete `/`" | yes |
| 2 | lib/sandbox-counter-test.sh:86 `real-home` | `$HOME` of the sandbox (run dir) | fake sandbox HOME inside the scene area; `run_child` exits 2 unless the case target and HOME lie below this test's root (or are `/`, empty) | yes |
| 3 | lib/sandbox-counter-test.sh:34 `RM_CMD='rm -''rf'` | any, split on purpose before the lint | removed; the child calls `unguarded-delete` (dummy) | yes |
| 4 | lib/sandbox-counter-test.sh `rmTree("/")` probe (node) and `TMPDIR=/` unit case | `/` via `fs.rmSync` | node preload lib/fs-root-dummy.cjs wraps `rmSync/rmdirSync/unlinkSync/rm/promises.rm`; log must stay empty (`asked_root=0`) | yes |
| 5 | lib/allowlist-guard-test.sh:71-72, 104, 120, 136 (+ the `$S/own\|/` pairs) | `/` as root or target of the three bin guards, `rs_cleanup`, `rs_remove_slot_dir`, `rs_lock_drop_dir` | same dummy (children inherit PATH; the dummy has the real rm and the log path baked in, so `env -i` children work); `scene_only` precondition (exit 2) in every case runner; control that the dummy logs `/`, `//`, `/.`; last check: the log holds only the control lines | yes |
| 6 | a1-tmp-hygiene/run-tests.sh G*/C*/B* | `$G/outside`, `$G/home`, symlink to outside, `..` escapes, fake real home | all scene paths; HOME and the real home are fakes (getent shim / `os.userInfo` preload). `G_TMPDIR="/"` (line 271) is refused before anything is created or deleted | no change needed |
| 7 | a1-tmp-hygiene/lint-selftest.sh:68 `BS='rm -''rf'`, :230-231 | planted text | the text is only written into files the lint scans, never executed | no change needed |
| 8 | a1-glob-liveness/run-tests.sh:389 `a1_fx_rm_tree "$base/../$target"` | `ESCAPED_G11_*` next to the base dir | production use of the guard (refuses outside the root); `2>/dev/null` there hides a refusal but the target is a unique scene name | no change (noted) |
| 9 | a1-verify/cases-wrapper-export.sh:298 | unquoted glob, several args | loop with an existence test; `a1_fx_rm_tree` now exits 2 for more or fewer than one argument (case G6b, red first) | yes |
| 10 | my own defect proofs (mutants) | copies | ran in `git clone --local` copies under the scratchpad with scene targets, HEAD and `git status` hash noted before and after | n/a |
| 11 | a1-xprov suites and xprov-*.cjs | not examined | Wave 4 | open |

Count: 5 real findings (rows 1-5; row 9 is a related defect), 0 further suites with the pattern outside xprov.

- MAJOR-1: counter-test 69/0 (was 55), allowlist-guard-test 118/0 (was 116). Red proof for the new check: a copy of `rs_rm_below` without any check, run through the allowlist test, gives 24 failures including "no guard asked for a delete of /" (log 4 instead of 3); with the dummy the `/` request was only logged, nothing was deleted. Lint-selftest: +11 cases (a real `rm`, `find -delete` with `/`, `//`, `/.`, `-- /`, also with an allow marker, are bad): 252 cases.
- MINOR-1: the awk bracket expression is POSIX (`[]A-Za-z0-9_$)]`); the old text gave 2 selftest failures under busybox awk, the new one passes under busybox awk, mawk and gawk (252/252, lint exit 0).
- MINOR-2: `a1_fx_rm_tree` needs exactly one argument (a1-tmp-hygiene 83/0, G6b red before).
- MINOR-4: `BASELINE_MAX=144` in lint-tests.sh; a baseline of 145 lines is red (`LINT-BASELINE-COUNT`), selftest cases added (mutant without the check: red).
- MINOR-5: `rmTree` returns true (removed) / false (absent); new `rmTreeMust` throws for an absent path. Used at feature-close.cjs (2 sites), reuse-hash.cjs, vault-product-hook.cjs; tick-lib.cjs:53 already tests `existsSync` first. a1-lib-units 979/0.
- NIT pilot-mutation workdir argument: not done (callers not checked).

## Wave 4 (xprov migration, baseline 0, hardening)

- Merge of origin/main (044, #191): 6f7bbc5. Baseline re-measured on the post-044 state: 144 + 29 new/changed 044 lines, all migrated.
- Migration: all a1-xprov parts, run-tests.sh (suite root via `mk_workdir`, `TMPDIR=$A1_FX_ROOT`, child opt-in `a1_fx_child_env`, `FXLIB_CJS`), shards b/c (source the guard, no `exec`; harness check on the call lines adapted), xprov-*.cjs (rmTree / rmTreeMust, allow-data marker). Payload text `rm -rf` lives in `RMX`/`RMF` variables with the allow marker.
- Lint: `--no-baseline` and plain run both `LINT-RAN files=434 rules=8 class_count=0`; baseline empty, `BASELINE_MAX=0`; `LINT-DETAIL excepted=0 new=0 stale=0 allow_markers=39 baseline_entries=0 allowlist_entries=8 allowlist_used=8`. Selftest `LINT-SELFTEST cases=258 bad=189 good=68` (new: `rm -rf /..`, `/../`, `rm -r -f /..` with marker; `--baseline-max` without `--root` refused).
- Suite counts before (pre-migration clone 6f7bbc5) / after: a1-xprov a 1754+1 fail (EV14, known sandbox-red) / 1755+0 (EV14 green in this run, not touched); b 1812/0 / 1812/0; c 1437/0 / 1437/0; a1-lib-units 1154/0 / 1154/0. Totals equal.
- Fixes found by the first after-run (all in the harness, not in guarded code): `TMPDIR` must be below the guard root for the RQ4 path check; harness check for the b/c call lines; one payload quote in 24-chat-waiver.
- Hardening (Reinhard round 2): dummies resolve the path (`cd -P`/`pwd -P`, `fs.realpathSync`; Buffer, URL, rmdir/unlink, callback and promise forms); chmod/find pre-step uses `find -P -xdev` (tmp.sh, run-suites-proc.sh) and a no-follow fchmod in `safe-tmp.cjs makeWritable`; do-not-copy comment in allowlist-guard-test.sh; CONVENTIONS wording narrowed (child process with an absolute-path rm not covered). Counter test 69/0, allowlist test 118/0, a1-tmp-hygiene 83/0 (sandbox, HEAD 6f7bbc5 and 65 changed files before and after).
- Spec 039 (Vault) updated: FR-004, 008, 009, 012, 013, 019 text, new FR-022 (child opt-in) and FR-023 (root dummy), subshell edge case, child-process decision.
- Open: full all-suites comparison (`testlib/run-all.sh`) not run (memory); only the xprov suites and the three guard suites were compared.
