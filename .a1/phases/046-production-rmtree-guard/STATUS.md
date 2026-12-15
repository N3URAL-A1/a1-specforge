# Status: 046-production-rmtree-guard

## Batch A (waves 1, 3, 4) — done 2026-12-14
gate0: lint-prod-rm.sh through the hull → rc 0, PROD-RM-LINT findings=110 excepted=110 new=0 stale=0
gate0: lint-tests.sh through the hull → rc 0, class_count=0
gate0: a1-lib-units through the hull → rc 0, 1753 passed, 0 failed
gate0: a1-tmp-hygiene through the hull → rc 0, 84 passed, 0 failed
gate0: rm-guard.cjs requires only fs, os, path → _shared/lib/rm-guard.cjs:24-26
gate0: wave checks 1, 3, 4 → exit 0 (realpath 0, test-fidelity 0, schema n/a)
gate0: SKIPPED full bin/run-suites.sh after batch A (the Wave 1 agent ran it: 74 of 76 PASS, both FAILs routed: DC2/DC3 pin, golden written concurrently); re-run after Wave 2

## Batch B (waves 2, 5, 6, 7, 8) — done 2026-12-15
gate0: full bin/run-suites.sh through the hull → 4 suites red (a1-owner no-network scan, a1-verify DC2, a1-outer-sandbox activation + integrity): all four fixed in follow-up commits, each re-run green in the hull
gate0: a1-owner → exit 0 (1090 passed); a1-verify hull → exit 0 (178 passed)
gate0: a1-outer-sandbox activation → exit 0 (18 passed, 4 skipped); integrity → exit 0 (8 passed)
gate0: lint-prod-rm.sh → PROD-RM-LINT files=327 findings=8 excepted=8 new=0 stale=0 baseline_sum=8 (shell group = wave 9)
gate0: wave checks 2, 5, 6, 7, 8 → exit 0
gate0: SKIPPED shell twin mutant proofs of wave 2 (the permission check refused the sed mutation; no other route taken): the counter-test stand-in pass is red, 343 twin cases green; Reinhard judges the gap
gate0: wave 8 found and closed a real hole: pack import with manifest name ../../../outside removed a folder outside the packs dir
decision: the byte pins of six consent files (a1-xprov X3, a1-owner consent-base.json) were re-pinned on purpose after the wave 6 migration; Samuel reviews
