# Status 065-destructive-test-sandbox-gate

## Wave 1 (2026-12-20)
gate0: new modules export the surface scanText/isTestPath/binPathsOf/scanGitTree/scanLiveTree and destructiveGate → _shared/lib/destructive-scan.cjs:479, _shared/lib/verify-destructive.cjs:88
gate0: scanner starts only git, no shell → destructive-scan.cjs:350/373/429 spawnSync('git', ..., {shell:false})
gate0: a1-pr-merge-check suite in the known-good hull → 531 passed, 0 failed (re-run by the orchestrator, not only the agent)
gate0.6-0.8: wave checks → realpath pass, test-fidelity pass, schema-check not applicable (no migrations)
gate1-build: SKIPPED verify run --affected (hull cap A1_TEST_SECS=1700 reached after ~28 min with no result and no output; not a red verdict). Covered instead by the full a1-pr-merge-check suite 531/0 and lint-tests new=0 stale=0; the full verify run belongs to Phase 6 and to pr merge-check
gate2: SKIPPED preview deploy (library, no deploy target)
gate3: SKIPPED smoke against a URL (no UI/API); FR-AC checks live in check-destructive-scan.cjs (42 cases green)

## Waves 2 and 3 (2026-12-20)
gate0: a1-pr-merge-check suite in the known-good hull → 624 passed, 0 failed (re-run by the orchestrator after the fixes)
gate0: a1-feature-verify → 381 passed, 0 failed (was 379/2: feature-map.json lacked verify-destructive.cjs, fixed)
gate0: preflight and run share one bare-ness decision → verify-run.cjs exports isBareRun, passed to destructiveGate as deps.isBareRun; DG-BARE proves the unit fallback equal on 20 arms
gate0: gates lint, workflow lint, workflow budget --base 2ae6fc5 → 0 findings each (budgets raised 1058→1062, 95→96 with budget-raise trailers, owner decision Oskar 2026-12-20)
gate0: lint-tests.sh → LINT-RAN files=650 new=0 stale=0
gate0: live measurement (agent, bare CLI, scan only) a1-specforge origin/main → exit 0, 0 findings; ai-harness main e6acf66 → exit 1, 301 findings per side; both with A1_OUTER_SANDBOX=1 → active false
gate0: Wave 3 call site → 05-merge.md:115 `verify destructive-check --base origin/<base> --pr <n> --phase pr-<n>` (fixed from a merge-base sha for ci_evidence parity)
gate0.6-0.8: wave checks wave 2 → see gate log (realpath, test-fidelity)
gate1-build: other suites in the hull per agent and orchestrator: a1-verify 775/0, a1-exit2-audit 36/0, a1-tmp-hygiene 84/0, a1-gates-lint 117/0; verify run --affected not run (hull time cap, see wave 1); full verify belongs to Phase 6 / pr merge-check
gate2: SKIPPED preview deploy (library)
gate3: SKIPPED URL smoke (no UI/API); FR-ACs covered by DG*/P*/DG-DOC* cases
