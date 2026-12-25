# Wave 2 evidence: wiring in runVerify, refusal reason, preflight subcommand, integration and parity cases

Feature 065-destructive-test-sandbox-gate (spec 058). Branch feature/065-destructive-test-sandbox-gate. Test commit 9317942, feat commit 1268929 (this file is committed after them).
Every suite and measurement ran inside the known-good outer-sandbox hull (`--ro-path` for the read-only measurement); no network, no real deletion path, no `.a1/verify.json` change, no `verify run --affected`.
Decisions applied: Q1 = A (`--pr <n>`, `ciDecision` exported, export line only), Q3 as Wave 1, one `isBareRun`, the reason prefix is printed once.

## What changed
- `_shared/lib/verify-run.cjs`: one `require`, the gate call directly after `W.assertSource` (before `configChangeRecord`, the lock, the tmp dir and every spawn), the `destructiveOnly` stop, the refusal `throw new VerifyError(reason, message minus "<reason>: ")`, and the exports `isBareRun` and `destructiveGate`. `isBareRun` is passed to the gate as `deps.isBareRun`, so the run has ONE bare-ness decision. `localIsBareRun` stays in `verify-destructive.cjs` only as the fallback of the unit cases (a module cycle prevents requiring verify-run there); case DG-BARE proves it equal to the real one on 20 command/env arms.
- `_shared/lib/verify-cli.cjs`: `verify destructive-check [--base <ref>] [--project <dir>] [--pr <n>]` (own flag table, so `verify run --pr` is not accepted), usage string, `ciFor` (calls the exported `ciDecision` only with `--pr` and only when a refusal is at hand). Output JSON: `ok, would_refuse, active, reason, findings, unscannable, message, sides{base,head}{scanned,why,files,filtered,findings,unscannable}, ci_evidence{checked,used,why}`. Exit 0 / 1 (findings) / 2 (usage, earlier verify reason, unscannable while active).
- `_shared/lib/help-verify.cjs`: the gate paragraph (reason, five rules, fail-closed causes, file set, the two known limits) and the subcommand entry.
- `_shared/lib/pr-merge-check.cjs`: `ciDecision` added to `module.exports` (the only change).
- `_shared/lib/verify-destructive.cjs` (Wave 1 file, outside the listed write set, see Deviations): a plan with `head === null` (no git commit) returns `active: true`, nothing scanned, `why: no_git`.
- `_test-fixtures/a1-pr-merge-check/cases-destructive-gate.sh`: DG1, DG1b, DG2, DG3, DG3b, DG4..DG13, DG-BARE, DG-HELP, DG-USAGE, P1..P9, mutant arms W2-m0..m7.

## RED proof
- Red on the branch head with the Wave 1 modules and no wiring (the real before-state of this wave): `a1-pr-merge-check` 572 passed, 46 failed. Red labels: DG0, DG1, DG2, DG7, DG8 (second run), DG9a/b/c, DG10 premise, DG11 (unguarded), DG-BARE, DG-HELP, DG-USAGE, P1, P2 and P3 (the preflight half), P4, P4b, P5, P6 (4 of 5), P7, P8, P9 and the 4 mutant arms whose needle is not there. Controls green there (they test "unchanged"): DG3, DG3b, DG4, DG5, DG6 (their reference is the same code until the wiring exists), DG12.
- The brief's `git archive origin/main` run with `A1_FX_TOOLS` gives the SAME counts (572 / 46): `cases-hull.sh` MH1 calls `mh_tools "$REPO_ROOT/_shared"`, which rebinds the global `TOOLS` to a copy of the worktree `_shared` for every later case file. So `A1_FX_TOOLS` only reaches the cases before `cases-hull.sh`; the branch-head run above is the effective red proof. Pre-existing behaviour, not changed here.
- A first debug round showed that a case must not change `TMPDIR`: the hull's rm-guard derives its roots from it (`FAIL rm-guard ... root-protected`). The cases leave `TMPDIR` alone and count new `a1-verify-*` dirs before and after instead.

## GREEN
- `a1-pr-merge-check` (hull): 624 passed, 0 failed, about 100 s (Wave 1 left 531; 9 more are Wave 3 doc cases, 84 are the new Wave 2 cases and mutant arms).
- Byte-identical (FR-007), compared with the W2-m0 copy of `_shared` (gate call removed) after the golden normalizer `a1-feature-verify/normalize-run.cjs`: DG3b (flag alone), DG4 (guarded, bare), DG5 (wrapper), DG6 (bootstrap): exit code and normalized stdout equal.
- Nothing started on a refusal (DG1, DG2, DG7, DG9a, DG12, P1, P4): spawn log 0 lines, lock dir 0 entries, new `a1-verify-*` dirs 0, verify cache entries 0. DG1b: with an unusable lock dir the refusal is still `destructive_tests_bare` (the gate is before `acquireVerifyLock`). DG12: `wrapper_required` still wins. DG8: hulled run writes the cache entry (miss), the bare run on the same sha is refused, the hulled run hits the cache again. DG10: the ci_evidence path with the fault seam armed is not refused (the reader never runs); the same scene with `--no-ci-evidence` is refused. DG11: `--bug` clears a shared red on a guarded fixture and does not clear the refusal.
- Preflight parity (P1..P5, P8): preflight exit 1 exactly when the real merge-check refuses with `destructive_tests_bare` over findings (P1); exit 0 and not refused for hulled (P2), wrapper (P3), ci_evidence with `--pr` (P4), bootstrap (P5); exit 2 on unscannable and the real run refuses (P8). P4b: without `--pr` the shortcut counts as not used (conservative, exit 1). P6 usage errors exit 2. P7 `--phase` through the facade. DG13: no git commit, runs as before, preflight says `no_git`.

## Mutants (each killed, in the suite)
| Arm | Change | Killed by |
|---|---|---|
| W2-m0 | gate call replaced by an inactive stub (also the byte-identical reference copy) | DG1, DG2 |
| W2-m1 | refusal `throw` disabled, the scan still runs | DG1, DG2 |
| W2-m2 | refusal moved after `acquireVerifyLock` | DG1b (lock_unusable comes first) |
| W2-m3 | `isBareRun` returns true (env flag and hull ignored, gate always active) | DG3b, P2 |
| W2-m4 | reason string changed | DG1 |
| W2-m5 | preflight never asks `ciDecision` | P4 |
| W2-m6 | the scanner spawns a shell (DS-X, open from Wave 1) | DS-X |
| W2-m7 | the `no_git` branch removed | DG13 |
W2-m3 replaces the brief's "preflight ignores `active`": the gate returns empty sides when inactive, so an `active` check alone cannot be made to turn P2 red; forcing the one bare-ness decision to "always bare" does, and it also proves that the gate and the run share it.

## Other suites (hull, one at a time)
| Suite | Result |
|---|---|
| `a1-verify` | 775 passed, 0 failed, hulled and with `A1_OUTER_SANDBOX` unset inside the hull (bare arm of the gate) |
| `a1-exit2-audit` | 36 passed, 0 failed (hulled and bare) |
| `a1-tmp-hygiene` | 84 passed, 0 failed |
| `a1-gates-lint` | 117 passed, 0 failed |
| `lint-tests.sh` | LINT-RAN files=650 class_count=0, new=0 stale=0 |
| `a1-feature-verify` | 379 passed, 2 failed (hulled and bare, identical). Golden C2, C2n x2 and C2l pass (unchanged). The 2 failures (P-all-pass, P-current) are one cause: the committed feature map `.a1/verify/feature-map.json` lacks `_shared/lib/verify-destructive.cjs` in the `verify` group (`verify map check` reports `missing`). It is a Wave 1 leftover (the module came with Wave 1) and not touched here; see Open questions. |
A first bare run of `a1-verify` failed TC2b (a project with no git commit was refused as unscannable); that is the reason for the `no_git` rule above, after which the suite is 775 / 0 in both arms.

## Live measurement (SC-002 end to end, SC-004), `verify destructive-check`, A1_OUTER_SANDBOX unset (bare arm), no gate log (the CLI was called through `verify-cli.cjs`)
| Project and base | Exit | active | files base/head | findings | time |
|---|---|---|---|---|---|
| a1-specforge, `--base origin/main` (branch head 1268929 incl. the Wave 1 to 3 files) | 0 | true | 641 / 644 | 0, unscannable 0 | 0.52 s, 0.53 s, 0.53 s (whole process, `/usr/bin/time`) |
| a1-specforge, `A1_OUTER_SANDBOX=1` | 0 | false | not scanned (inactive) | 0 | n/a |
| ai-harness main e6acf66, `--base main~1` | 1, would_refuse true | true | 508 / 508 | 301 per side, 602 total: rm-rf-var 564, rmtree 30, find-delete 4, mktemp-d 4 | 0.30 s |
| ai-harness, `A1_OUTER_SANDBOX=1` | 0 | false | not scanned (inactive) | 0 | n/a |
SC-004 limit 2 s: met (0.53 s for the whole process). The ai-harness number per side (301) equals the Wave 1 scan-level number. Nothing was softened for it; Q2 decides what it means for the ai-harness merge path (hulled merge-check: inactive, 0 refusals).

## Deviations
1. `verify-destructive.cjs` edited (3 lines) although it is not in the Wave 2 write set: needed for the no-git case (a1-verify TC2b). The spec and plan are silent on a project without a commit; the choice (not scanned, `why: no_git`, documented in help, proven by DG13 and W2-m7) is mine. Wave 1 cases are unchanged and green.
2. Mutant W2-m3 differs from the brief (see above). W2-m6 was added (DS-X mutant) as allowed.
3. DG11: `--bug` is covered, an "upheld disposition" variant is not (the gate runs before every disposition read, and the bootstrap disposition scene cannot reach an active gate because every head command there is wrapped).
4. DG6 and P5 (bootstrap): in a real bootstrap every head command is wrapped, so the gate is inactive; the base-skip itself is proven by the Wave 1 unit case DG-U7 and mutant W1-m3. The integration case proves "not refused, byte-equal to the no-gate copy".
5. DG3 uses the per-command hull path (stub hull as in `cases-hull.sh`), DG3b the env flag alone (the "flag is a declaration" limit); both pass unchanged.
6. The `--pr` preflight needs `--base` (usage error otherwise). With a merge-base sha as `--base` (as the Wave 3 call site passes), `ciDecision` compares the base evidence at that sha, not at the tip of the base branch; with the branch name (`origin/main`) it is the same call as the real merge-check.

## Open questions
- Q-a: add `_shared/lib/verify-destructive.cjs` to the `verify` group of `.a1/verify/feature-map.json` (`a1-tools verify map sync`, or one path line) to turn `a1-feature-verify` P-all-pass and P-current green. Not done: the file is outside this wave's write set (decision for the owner or the Wave 1 owner).
- Q-b: confirm the `no_git` rule (a project without a commit is not scanned).
- Q-c: the Wave 3 call site passes `--base "$(git merge-base origin/<base> HEAD)"` together with `--pr`; exact parity of the ci_evidence arm needs the branch name there (see Deviation 6). Wave 3 owns the text.
