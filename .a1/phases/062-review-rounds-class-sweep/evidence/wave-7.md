# Wave 7 evidence (PR-5, enforcement): merge-check Review-Verlauf reasons, epoch, stubs, path check, PR-4 follow-ups f1-f6

Base e3e92d3 (main with waves 1-6). Everything ran in the outer hull (`outer-sandbox.sh <worktree> -- ...`). THIS PR IS NOT MERGED BY THE BUILD: the owner decides the merge date and the plugin release.

## Baseline (before the edits, base e3e92d3)
`a1-pr-merge-check` 447, `a1-probe` 978, `a1-review-verlauf` 592, `a1-exit2-audit` 36 (wave 6 evidence, same base). `workflow budget`: `a1-pr-review` 1058 (budget 1058), `a1-execute` 1065 (budget 1065).

## Epoch and the merge-time checklist (for whoever merges)
`VERLAUF_REQUIRED_FROM = '2026-12-19T00:00:00Z'` in `_shared/lib/pr-merge-verlauf.cjs`, set by the owner decision (vault record 2026-12-18-a1-specforge-plugin-release-062): first full UTC day after the plugin release; `VERLAUF_EXEMPT_UNTIL = '2027-01-18T00:00:00Z'` (+30 days). Pinned by `MC-EPOCH-PIN` (format `^....-..-..T00:00:00Z$`, parses and round-trips, later than 2026-12-17T23:59:59Z, report field `verlauf.required_from`, literal value). No test reads the clock.
Checklist at merge time (the merger, not this build):
1. DONE (step 1, release facts): release a1-specforge 1.27.0 merged to main 2026-12-18 07:48 UTC (PR #289), so the first full day after it is 2026-12-19T00:00:00Z. PRs created from 2026-12-19 00:00 UTC on are required; PRs created before stay exempt until 2027-01-18T00:00:00Z. Original rule: `date -u`. The constant must be the first UTC midnight that is at least 6 hours after the moment of the merge, AND not earlier than the day the plugin release carrying the skills (03-draft step 3.2b/3.4, 05-merge 5.2b) goes out. If either is later than 2026-12-19T00:00:00Z: edit the constant AND the literal in `MC-EPOCH-PIN` (`LITERAL_EPOCH` in `_test-fixtures/a1-review-verlauf/merge-checks.cjs`) in the same commit.
2. Release first, merge second: until the plugin release, other sessions run the old skill text and cannot produce the block.
3. `gh pr list --state open --json number,createdAt` in every repo that runs this tool: none may be at or after the constant (a PR created later and without a block is red).
4. Rollback: emergency one line `VERLAUF_REQUIRED_FROM = '2099-01-01T00:00:00Z'` (the pin test accepts a later UTC midnight only after its literal is changed on purpose); clean: `git revert` of this PR.
5. `pr merge-check` of this PR runs in the hull per `05-merge.md` (`A1_OUTER_GH=1` form); it passes because this PR was created before the constant.

## Class sweep before coding (counts and counter-tests)
| Class | Count | Sites | Counter-tests |
|---|---|---|---|
| (a) merge-check paths that read `createdAt` or the PR body | 1 new (`readPrView`, one `gh pr view --json body,createdAt` per run); the other 2 `gh pr view` calls of the file read `headRefOid` (2 call sites) and `baseRefName` and never body or createdAt; outside the file the body is read by `05-merge.md` 5.2b (2 `gh pr view --json body`), a repair step, not a gate | one parse of createdAt (strict ISO, round trip), one use for the epoch, none from the body | MC-PREEPOCH, MC-AT-EPOCH, MC-CREATEDAT-BAD (9 bad views + gh failure), MC-CREATEDAT-FROM-BODY, MC-MISSING-NULL |
| (b) stubs of `gh` that answer `pr view` for merge-check | 2 (`a1-pr-merge-check/run-tests.sh`, `a1-probe/parts/03-merge-guard.sh`); `feature-close` suites use their own seam, `a1-exit2-audit`/`a1-disposition` call the first stub | both get `*createdAt*)` BEFORE `*)` | MC-STUBS (order pinned), both suites run once before the stub edit (red, premise proven) and after (green) |
| (c) consumers of `verifiable` | 4: `review verlauf check` (3 emit sites: zero block, `unverifiable_mismatch`, verified), 05-merge 5.2b (one `case` on the text), help-lean (text), the new merge check (does not read the field: it uses `loadModel().noLog` in process) | f2: the `unverifiable_mismatch` emit lacked the field, so 5.2b missed it | VC-NOLOG-CHECK, VC-NOLOG-NONZERO (field), WR-MERGE-UNVERIFIED, WR-MERGE-UNVERIFIED-NONZERO |
| (d) call shapes that reach `assertPinned` | 6: `review round --findings`, `review round` counts (only through `owedFromChain`, only when a pin exists), `review sweep`, `review verlauf render/check/splice` (`loadModel`), `appendRows` (internal), `owedFromChain` without text | one shared check in `assertPinned`: non-empty rows and no pin record in the chain = `rows_without_pin` (exit 2, fixed text naming both causes); the special case in `loadModel` is removed | PIN-UNIT, PIN-UNIT-EMPTY, PIN-UNIT-PINNED, PIN-LOG-DELETED, PIN-NO-PIN-LINE, PIN-FIRST-ROUND-CRASH, PIN-COUNTS-BETWEEN (each of the five CLI shapes), VC-NOLOG-WITH-ROWS, RW-PIN-UNPINNED |
| (e) default-path budgets touched | 1 (`a1-pr-review`: 03-draft.md and 05-merge.md); `a1-execute` untouched | 03-draft step 3.4 grew +5 lines, three hard-wrapped paragraphs of the same file reflowed (5 lines saved, no wording change): net 0; 05-merge edits are inside existing lines | WR-BUDGET, `workflow budget --base`, no `budget-raise:` trailer |
| (f) single-sample wall-clock budgets | `cases-perf.sh` P1 (one sample, 403 ms of 2000 ms): moved to min of three samples (cheap: 3 x 0.4 s); `CLASS-LINEAR-MUTANT` N 70000 -> 35000 | | `a1-pr-findings` P1, CLASS-LINEAR-MUTANT |

## Decisions
- f1 (MC-NOLOG): the plan edge case names only the non-zero block. The review minor says the all-zero block with `verifiable:false` must not pass a required PR. Decision: with no gate log, EVERY block (zero or not) is `verlauf_mismatch` with `detail: unverifiable_mismatch`. A log that holds no review round (rounds 0, for instance the merge-check line the facade writes into scope `pr-<n>` on a first run) is unverifiable the same way, otherwise a second run would turn the log-less red into a pass (MC-NOLOG-ZERO runs the call twice). A real PR has at least one recorded review round, so no honest PR is refused. A non-zero block against a log of 0 rounds is `verlauf_mismatch` field `rounds`. Documented in the module header, help and registry row.
- Reason shapes: `verlauf_missing {hint}`, `verlauf_invalid {detail: malformed|ambiguous_markup|too_many_rows, cause?, hint}`, `verlauf_mismatch {field | detail: unverifiable_mismatch, hint}`; the hint is the constant `VERLAUF_HINT`. Untrusted chain, rows without pin, unreadable `createdAt`, bad body type, gh failure: exit 2 (`MergeCheckError`, fixed messages).
- Scope: the call's `--phase`, else `pr-<n>` (MC-NOPHASE).
- Pinned runner list holds 14 files (the plan listed 8; waves 3-6 added `fix1-4-checks.cjs` and `verlauf-class-checks.cjs`; this wave adds `merge-checks.cjs` and `pin-checks.cjs`). A file on disk that is not listed, or a listed one that is missing, is a FAIL (RV-CHECK-FILES, MC-RUNNER).
- `.a1/verify/feature-map.json` (group `pr`) lists the new lib file (a1-feature-verify P-current/P-all-pass were red without it).

## Red proof (git archive of base e3e92d3 + the new test files, one hull call)
`merge-checks.cjs`: 1 PASS, 21 FAIL (module `pr-merge-verlauf.cjs` absent, stubs without `*createdAt*)`, help/registry/runner not updated). `pin-checks.cjs`: 2 PASS (UNIT-EMPTY, UNIT-PINNED hold on the base by design), 5 FAIL (`rows_untrusted stray_tail` instead of `rows_without_pin`). `wiring-checks.cjs`: 3 FAIL (WR-MERGE-UNVERIFIED-NONZERO, WR-DRAFT-CHECK, WR-DRAFT-CHECK-BODY). `verlauf-cli-checks.cjs`: 2 FAIL (VC-NOLOG-NONZERO `verifiable`, VC-NOLOG-WITH-ROWS).
Stub premise (code in place, stubs NOT yet edited): `a1-pr-merge-check` 155 passed, 320 failed; `a1-probe` 906 passed, 72 failed (the default `pr view` answer has no `createdAt`: exit 2). After the stub edit: 479 passed, 0 failed; 978 passed, 0 failed.

## Mutants (scratch copy in the hull, one exact replace each, one hull call)
| Mutant | Red labels |
|---|---|
| M1 epoch comparison ignored (always required) | MC-PREEPOCH, MC-NOLOG-PREEPOCH |
| M2 epoch comparison inverted | MC-GREEN, MC-MISSING, MC-MISSING-NULL, MC-MALFORMED, MC-DOUBLE, MC-STALE, MC-STALE-ROWS, MC-PREEPOCH, MC-AT-EPOCH, MC-CREATEDAT-FROM-BODY, MC-NOPHASE, MC-CANARY, MC-NOLOG-NONZERO, MC-NOLOG-ZERO, MC-NOLOG-PREEPOCH |
| M3 unreadable createdAt treated as not required | MC-CREATEDAT-BAD |
| M4 createdAt read from the body | MC-CREATEDAT-FROM-BODY |
| M5 check skipped when no `--phase` | MC-NOPHASE |
| M6 body text echoed in a reason | MC-CANARY |
| M7 stale block accepted when only the header is compared | MC-STALE-ROWS |
| M8 hint removed from the reasons | MC-MISSING, MC-MALFORMED, MC-STALE (MC-HINT pins the constant itself) |
| f1a no-log block accepted | MC-NOLOG-NONZERO, MC-NOLOG-ZERO |
| f1b log without a review round accepted | MC-NOLOG-ZERO |
| f2a `verifiable:false` dropped from the `unverifiable_mismatch` emit | VC-NOLOG-NONZERO, WR-MERGE-UNVERIFIED-NONZERO |
| f2b `RC=0` dropped from the 5.2b `case` | WR-MERGE-UNVERIFIED-NONZERO |
| f3a step 3.4 checks the whole draft file | WR-DRAFT-CHECK, WR-DRAFT-CHECK-BODY |
| f3b "any other exit 1, or exit 2: stop" removed | WR-DRAFT-CHECK-BODY |
| f4a shared no-pin check removed | PIN-UNIT, PIN-LOG-DELETED, PIN-NO-PIN-LINE, PIN-FIRST-ROUND-CRASH, PIN-COUNTS-BETWEEN, VC-NOLOG-WITH-ROWS |
| f4b check only when the log has no record at all | PIN-LOG-DELETED, PIN-NO-PIN-LINE, PIN-FIRST-ROUND-CRASH, PIN-COUNTS-BETWEEN (the first refused call writes an error line into the log, so a later call sees a non-empty chain) |
f5 is a budget of a test (no mutant): the quadratic copy at N=35000 is still over the 500 ms budget (asserted by CLASS-LINEAR-MUTANT in every run). f6: min of three samples, no mutant.

## Green (hull)
`a1-review-verlauf` 633, `a1-review-round` 31, `a1-pr-findings` 275, `a1-pr-merge-check` 479, `a1-probe` 978, `a1-pr-review` 177, `a1-intent` 1132, `a1-gates-lint` 117 + 50 + 10, `a1-workflow-lint` 129, `a1-exit2-audit` 36, `a1-cli-output` 33, `a1-lib-units` 2301, `a1-glob-liveness` 11,
`a1-kritis-profile` 228, `a1-retro-validate` 120, `a1-vault-fallback` 24, `a1-tmp-hygiene` 84, `unicode-safety` 25, `a1-feature-verify` 381, `a1-ci-audit` 1161, `a1-disposition` 397, `a1-owner` 1106 + 132: all PASS.
`--check-groups` ok (79 suites, no new runner), `workflow budget --base $(git merge-base HEAD origin/main)` exit 0 (`a1-pr-review` 1058 = budget 1058, `a1-execute` 1065, `raised: []`, no `budget-raise:` trailer needed), `gates lint` findings [], `workflow lint` findings [], `lint-tests` `files=646 class_count=0 new=0`, `lint-prod-rm` `findings=0`, unicode 0 hits in 2393 files, `wave checks 057-review-rounds-class-sweep 7 --diff-base origin/main` realpath PASS, schema skipped (no migrations), test-fidelity clean (exit 0).
Sizes: `pr-merge-verlauf.cjs` 115, `pr-merge-check.cjs` 357, `review-rows.cjs` 257, `a1-pr-merge-check/run-tests.sh` 762 (new cases in the sourced `cases-verlauf.sh`), `merge-checks.cjs` 234; every function below 50 lines.
Transient: one run of `a1-review-verlauf` inside a parallel 5-suite batch had one FAIL, `FX-LOCK-RELEASED-LINK` (lock timing, earlier lane, the same class as the transient noted in wave 6); two runs of the suite alone were 633/0, the full 22-suite run before the last edit was green for the suite apart from RW-PIN-UNPINNED (fixed). Not caused by this diff (no lock code touched).

## FR-025 path check
`MC-PATHS` runs `git diff --name-only $(git merge-base HEAD origin/main)` plus untracked files: none of `outer-sandbox*`, `.github/`, `.a1/dispositions.json`, `.a1/fidelity.json`, `.a1/xprov.json`, `.a1/verify.json`, `rm-guard.cjs`, `_test-fixtures/lib/*`, `hooks/hooks.json`, `.claude-plugin/` (no plugin version file); the feature lib files hold no `codex` text. No Codex call was made. `.a1/verify/feature-map.json` (not `.a1/verify.json`) changed by one path line.

## Threats added in review round 5 (PR #288)
- T13 scope substitution: `--phase` was never tied to `--pr`, so `pr merge-check --pr 8 --phase pr-7` judged the PR 8 body against the chain of PR 7 (measured exit 0 by Samuel, SEC-1). Mitigation: for a required PR a given scope other than exactly `pr-<n>` is exit 2 `phase_pr_mismatch` (fixed message, value not echoed); MC-PHASE-OTHER, mutants M1 to M3 in `review-round-5.md`.
- T14 open-ended exemption: PRs from before the epoch stayed unchecked for good (SEC-3). Mitigation: `VERLAUF_EXEMPT_UNTIL` = epoch + 30 days; from then on every PR is required; no environment switch, test seam is a library argument only; MC-EPOCH-WINDOW, MC-EXEMPT-WINDOW.

## Not done by design
No push, no PR, no merge, no plugin release, no change of the epoch, no edit of the vault spec.

## Epoch set (owner decision 2026-12-18, after rebase on main with release 1.27.0)
`VERLAUF_REQUIRED_FROM = 2026-12-19T00:00:00Z`, `VERLAUF_EXEMPT_UNTIL = 2027-01-18T00:00:00Z` (+30 days). Hull green: `a1-review-verlauf` 640, `a1-pr-merge-check` 484, `a1-probe` 978, `a1-exit2-audit` 36, `a1-pr-review` 177, `a1-intent` 1132, `a1-gates-lint` 117, `a1-workflow-lint` 129, `a1-feature-verify` 381, `a1-ci-audit` 1161, `a1-lib-units` 2301, `a1-pr-findings` 275, `unicode-safety` 25; `--check-groups` ok (79 suites); `workflow budget` exit 0 (`a1-pr-review` 1058 = 1058, `a1-execute` 1065 = 1065, raised []); `lint-tests` files=647 new=0; `lint-prod-rm` findings=0; unicode 0 hits in 2401 files; `wave checks 7` realpath PASS, test-fidelity clean. Mutant (constant 2026-12-20): MC-EPOCH-PIN and MC-EPOCH-WINDOW red (2 FAIL, 638/2), reverted.
