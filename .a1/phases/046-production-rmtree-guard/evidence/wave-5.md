# Wave 5 evidence: state group (spec 046, FR-015)

Agent: a1-walter-web-developer. Files: `locks.cjs`, `disposition-store.cjs`, `gate-log.cjs`, `owner-store.cjs`, `pr-merge-guards.cjs`, `verify-base.cjs`, `verify-feature-run.cjs`, `verify-lock.cjs`, `verify-reuse.cjs`, `verify-runner-path.cjs`, `verify-wrapper.cjs` (all `_shared/lib`), case `_test-fixtures/a1-lib-units/cases/rm-char-state.cjs`.
All runs through the hull (`outer-sandbox.sh`, main checkout). The baseline file was not touched (batch rule); the full `bin/run-suites.sh` was not run (batch rule).

## Lint findings of the 11 files

Before (unmigrated copy of HEAD, `lint-prod-rm.sh --no-baseline --paths ...`): `findings=29` (equal to the state section of the baseline: 2+3+7+1+1+4+1+5+3+1+1).
After: `PROD-RM-LINT files=11 findings=0`. (`STALE-BASELINE` lines for the 11 files are expected until the lead shrinks the baseline.)
`lint-tests.sh` (test deletion lint): `class_count=0`.

## Site test: red then green

Site-level tests (75 checks, 33 scenes) are appended to `rm-char-state.cjs` as plain `check` calls (not golden sections). Each scene stubs the account database home (`os.userInfo`) to a scene dir, or moves/fakes the temp dir (`TMPDIR` switch, `fs.mkdtempSync` stub), then points a real module at it and asserts the `FAIL rm-guard:` line, `E_RM_GUARD` where the site does not swallow, and the surviving canary/leftover.
- Red on the unmigrated HEAD `_shared` (`git archive HEAD`): `17 passed` (the 16 golden sections plus "no extra section") and `75 failed` (every site check).
- Green on the migrated tree: `UNITS 92 0`. Golden `state.txt` unchanged.
- `a1-lib-units/run-tests.sh` full: `2247 passed, 1 failed`. The one failure is `vault-tooling ux-gate.cjs run (227)` of Wave 8 (another agent was mid-migration); not a state file.

## Mutants (34), each one re-inserting a defect in a scratch copy of the migrated `_shared`, case run in the hull

Every mutant ended RED (fail >= 1): raw primitive in place of each guard call (locks 196, 219, 365, 366, 403, 410, 413; disposition 206, 236; gate-log 196, 223 file, 223 dir; owner 220; pr-merge 159; verify-base 116 (guarded call), 148, 331; feature-run 152; runner-path 133; verify-lock 110, 120, 139, 144, 155 (each caller of `rmLockTree`); verify-reuse 89, 122, 123 (each caller of `dropReportFile`); verify-wrapper 577), the prefix dropped (pr-merge 159, verify-base 116 and 331, feature-run 152, runner-path 133), and `verify-base.rmTree` letting a refusal fall into `makeWritable` (chmod of a hostile target).
One mutant (the second guarded call of the `makeWritable` retry) was an equivalent mutant (same target, same roots as the first call, cannot be refused alone); the retry was folded into one loop with a single guard call, then re-proven.

## Root per site (final expression)

| File:line | Root |
|---|---|
| locks 196 (tmp lock, rmFile) | `path.dirname(path.resolve(lockPath))` |
| locks 219 release | `path.dirname(path.resolve(lockPath))`; no-op when that dir is absent (M4, was ENOENT) |
| locks 365 delete, 366 rmdir, 403 rollback unlink | `s.root` = `opRoot(w)` = `path.resolve(w.within)` when set, else `path.dirname(path.resolve(w.target))`, stored on the staged op |
| locks 410 (tmp) | `path.dirname(path.resolve(s.tmp))` |
| locks 413 (created dir) | `path.dirname(path.resolve(d))` |
| disposition-store 206, 236 | `path.dirname(lockDir)` |
| gate-log 196 | `path.dirname(lockDir)`; 223 owner file `lock.dir`; 223 dir `path.dirname(lock.dir)` |
| owner-store 220 `dropQuietly(p, root)` | `dir` (putFile, claim) / `d.dir` (transition): the owner store dir |
| pr-merge-guards 159 | `vb.tmpRoot()` (realpath of `os.tmpdir()`), prefix `a1-attr-` |
| verify-base 116 `rmTree(p, parent)` | `path.resolve(parent)` when given (plus the old direct-child check); else `tmpRoot()` with the prefix found in the path among `a1-fx-verify-`, `a1-verify-`, `a1-fx-feature-` (see deviations) |
| verify-base 148 | the snapshot `dir` |
| verify-base 331 | `tmpRoot()`, prefix `a1-fx-verify-` |
| verify-feature-run 152 | `vb.tmpRoot()`, prefix `a1-fx-feature-` |
| verify-lock 110, 120, 139, 144, 155 via `rmLockTree(p)` | `path.dirname(path.resolve(p))`; no-op when that dir is absent (M4) |
| verify-reuse 89, 122, 123 via `dropReportFile(dir, file)` | the reports `dir`; no-op when it is absent (M4) |
| verify-runner-path 133 | `vb.tmpRoot()`, prefix `a1-verify-runner-` |
| verify-wrapper 577 | `path.dirname(path.resolve(file))` |

## Deviations

1. `verify-base.rmTree` without `parent`: the register names prefix `a1-fx-verify-` only. Real callers also remove `a1-verify-*` (verify-run.cjs:741, outside the write set) and the exit hook removes dirs registered by verify-run, feature-run, runner-path and the wrapper (`wx-`/`hx-` children of `a1-verify-*`). The prefix is therefore picked from the path among the three known prefixes; the guard still checks the first name below the temp dir against it. A target that is already gone returns before the guard (what `force` did), so the exit hook does not refuse dirs that no longer exist after a TMPDIR change.
2. New export `tmpRoot` of `verify-base.cjs` (one more name, used by four files).
3. Golden driver calls adapted (text of the golden unchanged): `VB.rmTree(<scene child>)` now passes `s.dir` as parent (3 calls, because a scene dir has no `a1-*verify-` name); `dropQuietly(p)` now passes `s.dir` (4 calls, new root argument).
4. A directory handed to a file removal (4 golden sections: lock path that is a directory, `dropQuietly` of a dir, report target that is a dir, `readHead` of a dir) used to fail silently with EISDIR; the guard refuses a directory and now also leaves one `FAIL rm-guard: ... reason=is-directory` line on stderr. Outcome (nothing removed, no throw) is the same; the golden transcript does not capture that stderr.
