# Wave 6 evidence: xprov group (spec 046)

Agent: a1-walter-web-developer. Commit: `018d012` (17 xprov files + `cases/xprov-rm-char.cjs`). No baseline edit, no pin edit (see "Blocked").

## Findings of the lint on the 17 files

Before: 35 (34 sites + `git clean`; per-file as in the xprov section of the baseline). After: 0 (`lint-prod-rm.sh --no-baseline --paths <17 files>`: `findings=0`). The `git clean` argv is built by `gitRemovalArgv(GIT_CLEAN_KIND, ...)`; the kind name is a constant, so the lint sees no quoted `'clean'` in the spawn statement.

## Final root expression per site (all `G = require('./rm-guard.cjs')`)

| File:line (after) | Call | Roots / prefix |
|---|---|---|
| xprov-artifacts `sweepDirs` | rmTree | `[dir]`, prefix = the sweep prefix |
| xprov-audit (6 sites: guard rmDir x2, moved rmFile x2, mine, release lock) | rmDir / rmFile | `lockRoots(x)` = `[path.dirname(x)]`: the lock's own directory (NOT the xprov home as in the register: `withLock` is shared with the ux-gate store, `gate-store.cjs:111`) |
| xprov-consent-asked `dropFreshMarker` | rmFile | `[M.markerDir()]`, skipped when that dir is absent (M4) |
| xprov-consent-marker `dropMarkers` | rmFile | `[markerDir()]` |
| xprov-consent-hits `writeHits` | rmFile | `[hitsDir()]` |
| xprov-consent-decline, xprov-decline | rmTree | `[base]` = `X.artifactsDir(slug)`, prefix `DIR_PREFIX`, skipped when base is absent (M4) |
| xprov-consent-request `writeRecords` | rmTree | `[path.dirname(written.dir)]`, prefix `RS.DIR_PREFIX` |
| xprov-request-store `write` | rmTree | `[base]`, prefix `DIR_PREFIX` |
| xprov-consent-record `revokeConsent` | rmFile | `[path.join(path.resolve(o.root), '.a1')]` |
| xprov-delta `cleanup` | rmTree | `[os.tmpdir()]`, prefix `a1-xprov-delta-` |
| xprov-gate finally | rmTree | `[os.tmpdir()]`, prefix `a1-xprov-feedback-` (the mkdtemp base of `writeFeedback`, confirmed: `os.tmpdir()`) |
| xprov-recover `removePlugins` | rmTree | `[home]` |
| xprov-run `removeRunHome` | rmTree | `[X.xprovHome()]`, prefix `RUN_HOME_PREFIX`, existing checks kept, skipped when home absent |
| xprov-run `resetSystemSkills` | rmTree | `[home]`, skipped when home absent |
| xprov-run `removeRunDir` | rmTree | `[artifactsDir]`, prefix `RUN_DIR_PREFIX` |
| xprov-run `writeBaseline` cleanup | rmTree | `[os.tmpdir()]`, prefix `a1-xprov-baseline-` |
| xprov-run `revertSnapshot` | assertRemovable + gitRemovalArgv | `[base]`, base defaults to `X.snapshotsDir()`; the guard check runs BEFORE `git checkout` |
| xprov-scan-records (3) | rmFile | `[scanRecordsDir()]` / `[root]` |
| xprov-snapshot-exclude 85, 89, 104, 139 | rmFile / rmTree | `[packDir]`, `[objects]`, `[dir]`, `[os.tmpdir()]` + prefix `a1-xprov-excl-` |
| xprov-snapshot `removeDir(dir, base)` | rmTree | `[base]`, default `X.snapshotsDir()`; skipped when the root is absent |
| xprov-snapshot gitleaksScan, runnerLikeGit, gitleaksBlobs | rmTree | `[os.tmpdir()]` + prefix `a1-xprov-gl-`, `a1-xprov-githome-`, `a1-xprov-base-` |
| xprov-snapshot `stripRepoLocal` | rmTree | `[dir]` |

## Signature changes (private or optional, driver call adapted)

`removeDir(dir, base?)` and `revertSnapshot(snapshot, base?)` gained an optional root (default: the snapshots root). Production callers: `cloneSnapshot` and `cloneOnly` pass `root`; the rest use the default. The golden `xprov.txt` is byte-unchanged (`git diff` empty). Driver changes in `cases/xprov-rm-char.cjs` only: scene dirs for `removeDir`, `revertSnapshot` and the delta dir moved below the scene `tmp` (the guard refuses a root that is an ancestor of the fake owner HOME, the scene dir was one), plus one extra unreachable loose object in the exclude scene (the transcript text is unchanged: loose dirs left 0).

## Tests

Site tests are plain `check` lines appended before `finish()` (not golden sections): a real exported or loaded-private function, hostile root (the fake owner HOME, `TMPDIR` = the fake HOME) or out-of-root target, expect one `FAIL rm-guard:` line with the reason id, `E_RM_GUARD` thrown where the site does not swallow, canary kept. About 45 checks over: delta cleanup, removeDir, revertSnapshot (also: tracked edits kept), removeRunDir, resetSystemSkills, removePlugins, sweepDirs, stripRepoLocal, withLock and takeoverStale in the protected HOME, noteInputs cleanup, runnerLikeGit, gitleaksBlobs, gitleaksScan (stub `gitleaks`, no network), plus 3 in-root checks (declineLocked failed write removes the run dir; a lock dir outside the xprov home still locks and releases).

- Red first: HEAD production code of the 17 files + the new case in a scratch clone: `a1-lib-units: 13 passed, 42 failed` (all 42 are site tests, golden sections green). Then green: `a1-lib-units: 2251 passed, 0 failed` (full suite, hull).
- Wrong-root mutants (each guard-call root replaced by a missing dir, one at a time, xprov case only): every site goes red except the three listed below. 31 mutants, per-line result in the report text. Survivors: `xprov-artifacts.cjs:80` and `xprov-snapshot.cjs:554` are not guard calls (matcher false positives: `const roots = [repoRoot()]`, `const roots = [dir, ...]`); `xprov-gate.cjs:512` and `xprov-run.cjs:877` sit inside a full gate or runner call: proven red through the `a1-xprov` suite (R6c, DP1, DP4a for the gate site; R2c, R3b, R6a for the run site: wrong root in a scratch clone, 7 minutes each).
- `a1-xprov` suite (hull): 290 passed, 1 failed (X3 pin, see Blocked); same 291/1534/1605/1865 check counts as before the wave (suite files untouched). `a1-ux-studio`: 408 passed, 0 failed (after the lock-root fix).
- Lint of the test tree `lint-tests.sh`: `class_count=0`.

## Blocked / outside the write set

Two byte pins name migrated files; they are not in the Wave 6 write set, so they stay red until the coordinator updates them:
1. `_test-fixtures/a1-xprov/parts/58-oskar-adversarial.sh:57` (X3): `xprov-consent-marker.cjs` new sha256 `a281424c0e28472e8d756b85c073cc169f25deb71c291e216225985a3ef3c4c3`.
2. `_test-fixtures/a1-owner/fixtures/consent-base.json` (read by `invariants-checks.cjs`, suite `a1-owner`): new sha256 for six files: asked `4f811900538469c3f17313ff92915e682458e07c5fdb0ff0a2228b97c7fc95aa`, decline `bd5926202e2361964c966a13f3d6820fb5d9b9c0f3aabdca0ab968127b70b52d`, hits `751eaf17bfacbeee4a721b5e49e5c3915b7288cf2568ba07f5940d2a98d72eba`, marker (as above), record `7644c82847f483980ae659f9c8942855d95ddcd9e91947a11733da7aa31f41e6`, request `c69fd313de7e6e500770fcf2423e4d40e414a23e30f05e11179f842d98c10c78`. The note field of that manifest asks for a note on a deliberate change.

The full `bin/run-suites.sh` was not run (batch rule).
