# Status 065-destructive-test-sandbox-gate

## Wave 1 (2026-12-20)
gate0: new modules export the surface scanText/isTestPath/binPathsOf/scanGitTree/scanLiveTree and destructiveGate → _shared/lib/destructive-scan.cjs:479, _shared/lib/verify-destructive.cjs:88
gate0: scanner starts only git, no shell → destructive-scan.cjs:350/373/429 spawnSync('git', ..., {shell:false})
gate0: a1-pr-merge-check suite in the known-good hull → 531 passed, 0 failed (re-run by the orchestrator, not only the agent)
gate0.6-0.8: wave checks → realpath pass, test-fidelity pass, schema-check not applicable (no migrations)
gate1-build: SKIPPED verify run --affected (hull cap A1_TEST_SECS=1700 reached after ~28 min with no result and no output; not a red verdict). Covered instead by the full a1-pr-merge-check suite 531/0 and lint-tests new=0 stale=0; the full verify run belongs to Phase 6 and to pr merge-check
gate2: SKIPPED preview deploy (library, no deploy target)
gate3: SKIPPED smoke against a URL (no UI/API); FR-AC checks live in check-destructive-scan.cjs (42 cases green)
