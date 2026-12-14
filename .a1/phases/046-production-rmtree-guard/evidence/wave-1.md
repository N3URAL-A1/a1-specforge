# Wave 1 evidence: node guard `rm-guard.cjs`

Commits: `5709553` (1.1 red cases), `c0a19a2` (1.2 guard, plus a test-side fix, see below), `51a5b12` (1.3 PD-1 move). Hull: `bash /home/rob/claude-projects/a1-specforge/_shared/bin/outer-sandbox.sh <worktree> -- <cmd>` for every run.

## 1.1 Red run (module missing)

`bash _test-fixtures/a1-lib-units/run-tests.sh` on commit `5709553` (guard not written yet):

```
FAIL  G0 rm-guard.cjs loads: Cannot find module '.../_shared/lib/rm-guard.cjs'
a1-lib-units: 1251 passed, 1 failed
```

## 1.2 Green run

Same command after the guard: `a1-lib-units: 1727 passed, 0 failed` (the tree then also held the Wave 3 and Wave 4 files of the parallel batch, so the delta to 1251 is not only this case). The `rm-guard` case alone: 463 checks (`UNITS 463 0`).

## Defect proofs (negative controls)

Each defect was re-inserted into a COPY of `rm-guard.cjs` under the hull's tmpfs and the case file was run against that copy (`node cases/rm-guard.cjs <copy> <work>`); the repo files were not touched. Every hostile target of the case is a scene path (own scratch dir, fake account home via an `os.userInfo` preload, `/` only behind the root dummy `fs-root-dummy.cjs`). `git rev-parse --short HEAD` before: `5709553`, `git status --short | sha256sum | cut -c1-12` before: `1fe9c80f4ac6`.

| Defect re-inserted | Result |
|---|---|
| `rmTree` follows the final symlink (`fs.rmSync(physical(candidate) \|\| candidate`) | 8 FAIL: `S symlink-out` outside canary deleted |
| account-database home forgotten (`realHomes: []`) | 8 FAIL: `R real-home`, `F root = the account home` |
| ancestors of a fake `$HOME` below tmp protected (R-1 regression) | 8 FAIL: `F fake-home-under-tmp` refused |
| `..` check removed | 2 FAIL: `T dotdot` got `target-outside-root` |
| refusal does not write the stderr line | 75 FAIL (every refusal case: no FAIL line) |
| target equal to root accepted (`insideLexically` instead of strictly below) | 3 FAIL: `T root-itself` deleted the scene root |
| protected list emptied | 6 FAIL: `R /home` etc. |
| `force` always on | 1 FAIL: `P missing without force` |
| `rmFile` accepts a directory | 2 FAIL: `F2 a directory` |
| prefix check removed | 3 FAIL: `X child without the prefix` |
| dangling-link ancestor accepted | 2 FAIL: `T dangling-ancestor` |
| missing root accepted | 2 FAIL: `R missing-root` |
| `$HOME` itself not protected | 13 FAIL |
| top-level `fs.existsSync` at require time | 1 FAIL: `G3 no I/O at require time` |
| extra `require('crypto')` | 1 FAIL: `G3 requires only node core` |

## Edge cases (plan list) and where they are proven

- symlink-out: `S symlink-out` (link removed, outside canary kept; defect row 1 red).
- fake-home-under-tmp: `F ...` (root = tmpdir and root = ancestor of the fake HOME below tmp accepted; root = ancestor of / equal to the stubbed account home and `$HOME` itself refused).
- root-symlink: `R root-symlink-to-HOME` refused, `S root is a symlink to a good dir` accepted.
- missing: `P missing + force` no-op, without force `ENOENT` with no guard line.
- root-dot: `T root-dot`, `T root-slash` give `target-is-root`; roots with a trailing `/` or `/.` normalized (`Y`).
- tmp-root: `X` (tmpdir itself refused, child without prefix refused, `a1-` child removed).
- empty-root: `R empty-root` (`['']`), win-path: `R win-path`, `T win-path`.

## 1.3 PD-1 and the feature map

`fs-safe.cjs` no longer defines `lexists`/`nearestExistingAncestor`/`insideLexically`; it requires them from `rm-guard.cjs`, re-exports `nearestExistingAncestor` and adds `insideLexically`. `cases/fs-safe.cjs` is unchanged and green. The case `G2` asserts function identity (`fsSafe.insideLexically === guard.insideLexically`).

`node _shared/a1-tools.cjs verify map check --project .` in the hull: `"ok":true`, `"missing":[]`; `_shared/lib/rm-guard.cjs` is only in the report-only `uncovered` list (PD-6).

## Suite counts

Before: tree of `2bd20d4` (git archive, run through the hull with `--config-repo`), `bin/run-suites.sh` full run: 76 suites discovered, all PASS, 20246 cases summed over the 75 suites that print a count (`a1-schema-check/parser` prints `n/a`).
After: see the next section.

### Full run `bin/run-suites.sh` through the hull

Before (tree of `2bd20d4`): 76 suites, 76 PASS, 0 FAIL, 20246 cases (sum over 75 suites with a count). `a1-lib-units` 1252 (run-tests.sh summary: 1251 passed + 1 failed on the red tree; the before-run of the clean tree is the line in the log).
After (worktree at `4b46c34` plus the uncommitted Wave 4 case files of the parallel batch): 76 suites, 74 PASS, 2 FAIL.
- Equal counts for every suite except `a1-tmp-hygiene` 83 to 84 (Wave 3 self-test hook).
- `a1-verify/run-hull.sh` FAIL `DC2`/`DC3`: `_test-fixtures/a1-verify/cases-outer-sandbox.sh:67` pins the sha256 of the three existing `.a1/verify.json` commands; Wave 3 (`8045a7d`) added the lint entry to `commands[]`. Not caused by Wave 1 (this wave touches no verify config).
- `a1-lib-units` FAIL `intent: golden has no section the case did not run` and `intent-ledger.cjs ... section missing in golden`: the Wave 4 intent case file and golden were still being written (untracked) during the run. Not Wave 1: the `rm-guard` and `fs-safe` cases pass in that run.
