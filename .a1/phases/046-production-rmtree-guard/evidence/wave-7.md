# Wave 7 evidence: intent group and both `git worktree remove` calls (spec 046)

Agent: a1-walter-web-developer. Code and test commit: `00b4173`; test follow-up `ef7ef54`. Hull: `_shared/bin/outer-sandbox.sh` of the main checkout, every run.

## Findings of the lint on the 9 files

Before: `PROD-RM-LINT files=9 findings=25`. After: `findings=0` (the remaining output is `STALE-BASELINE` for the same files: the baseline is shrunk once by the orchestrator, not in this wave).

## Roots per site (final expression)

| File:line (old) | Primitive then | Guard call now, root |
|---|---|---|
| intent-agent 330 `writeTmp` | rmSync | `guard.rmFile(tmp, {roots:[root], force})`; `writeTmp(file, text, root)` gets the root from `installNew`/`installReplace` = `plistDir(d)` |
| intent-agent 382, 386, 399, 400, 405 | rmSync | `dropPlistFile(d, p)` = `guard.rmFile(p, {roots:[plistDir(d)], force:true})` |
| intent-agent 451 | unlinkSync | `guard.rmFile(file, {roots:[plistDir(d)]})` |
| intent-approve 124 | `unlink: fs.unlinkSync` | `removeFile: (p, roots) => guard.rmFile(p, {roots})` (M5) |
| intent-approve 298, 302 | unlinkSync(tmp) | `d.removeFile(tmp, [path.dirname(dest)])` |
| intent-approve 303 | `d.unlink(source)` | `d.removeFile(source, [path.dirname(path.dirname(dest))])` (deviation, below) |
| intent-child 467 | unlinkSync | `guard.rmFile(lockPath(d), {roots:[path.join(d.passwdHome(), INTENTS_DIR)]})` |
| intent-ledger 193, 196, 197, 250 | unlinkSync | `dropLockFile(file)` = `guard.rmFile(file, {roots:[path.dirname(file)]})` (deviation, below) |
| intent-run 171, 172 | rmSync, rmdirSync | `guard.rmFile(.., {roots:[runsRoot(d)], force})`, `guard.rmDir(dir, {roots:[runsRoot(d)]})` |
| intent-run 301 | rmSync | `guard.rmFile(cancelPath, {roots:[<home>/.a1-intents], force})`, no-op when `.a1-intents` is absent (M4) |
| intent-seal 188 | rmSync recursive | `removeTree(dir, root)`: `guard.rmTree(dir, {roots:[root], force})`, callers pass the realpath'd seal root |
| intent-tick 210, 219, 231 | rmSync | `dropMarkerFile(file, d)`: `guard.rmFile(file, {roots:[<home>/.a1-intents], force})`, no-op when `.a1-intents` is absent (M4) |
| intent-worktree 244 | git worktree remove | `guard.gitRemovalArgv('worktree-remove', folder, {roots:[<dirname(projectReal)>/a1-worktrees], flags:['--force']})`; refusal: FAIL line, step `worktree_remove` counts as failed, git not run |
| worktree 414 | git worktree remove | `guard.gitRemovalArgv('worktree-remove', entry.worktree_path, {roots:[repoParentWorktreeDir(entry.repo_root)], flags})`; refusal: stderr error, exit 1, git not run |

## Deviations from the register (all toward a stricter or an equal check)

1. intent-approve 303: the source lies in `rejected/`, the destination in `queued/`; root `path.dirname(dest)` would refuse every real publish. Root for the source is the intent folder holding both.
2. intent-tick and intent-run 301: root is `<home>/.a1-intents`, not `<home>/.a1-intents/runs`. With `runs` as the root, a `runs` that is a link to an outside dir resolves the root to that dir and the check passes. The plan's own test (b) needs the stricter root to refuse.
3. intent-run 171: root is `runsRoot(d)` (not the run `dir`) for the same reason (a run dir that is a link).
4. intent-ledger: root `path.dirname(file)`: `reclaim`/`releaseLedgerLock` receive only the lock file; `ledgerPath(deps.homedir)` is not available there. Wrong-root mutant proven red; no out-of-root case can be driven through the public input.
5. intent-worktree: the worktrees root is `path.join(path.dirname(projectReal), 'a1-worktrees')` (as `runnerEnv(.., path.dirname(projectReal))` already assumes), not recomputed from `d.passwdHome()`, so `removeWorktreeAndBranch(projectReal, folder, id, env, d)` keeps its signature and the golden driver is unchanged.
6. Private signature changes (driver adapted in `rm-char-intent.cjs`, golden text unchanged): `writeTmp(file, text, root)`, `markerHolds(file, noteSha, d)`, `removeTree(dir, root)`, `publishNoClobber` dep `unlink` renamed `removeFile` (driver uses `lifecycleDeps({link})`). In the seal section HOME is set outside the scene dir because a root above the fake HOME is refused as `root-protected`.

## Red first

New block "wave7" at the end of `_test-fixtures/a1-lib-units/cases/rm-char-intent.cjs` (25 checks: worktree remove x2 with a git stub recording calls, tick markers via a `runs` link, run dir and cancel via links, seal root, approve source, agent plist). On the unmigrated code: `a1-lib-units` case run `15 passed, 19 failed` (the 19 new hostile checks red, the stub controls and the 10 golden checks green). After the migration: `34 passed, 0 failed`. Case run alone: `bash .w7-run-one.sh` (a copy of `a1-lib-units/run-tests.sh` restricted to this case, untracked, not committed).

## Mutants (production file edited, case run, file restored from the working copy)

All 19 RED after the test follow-up: wrong root (nonexistent sibling) for agent x3, approve, child, ledger, run 171/172/301, seal, tick, intent-worktree, worktree; too wide root for approve source, run 171, seal, tick (`runs` as root), intent-worktree, worktree. A first run showed `seal-wide` GREEN: the hostile case ran with the root above the fake HOME, so the guard refused for `root-protected`. Fixed (HOME outside the scene) and the refusal check now requires `reason=target-outside-root`; the re-run is RED.

## Green runs

- Lint on the 9 files: `findings=0` (before: 25).
- `a1-lib-units` full: `2247 passed, 1 failed`; the one failure is `vault-tooling ux-gate.cjs run (227)` of Wave 8 (that agent is mid-migration), none of this wave.
- `lint-tests.sh` (test deletion lint): `class_count=0`.
- `bin/run-suites.sh a1-intent a1-worktree`: before (main checkout, hull) `1132` and `166` passing; after (worktree, hull) `1132` and `166`. Equal (SC-004). The full `bin/run-suites.sh` was not run (batch rule).
- Goldens `rm-char-golden/*.txt` unchanged (`git diff` empty).
