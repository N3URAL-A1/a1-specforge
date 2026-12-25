# Wave 1 evidence: scanner, destructiveGate, unit counter-tests, scan-level measurement

Feature 065-destructive-test-sandbox-gate (spec 058). Branch feature/065-destructive-test-sandbox-gate on main 2ae6fc5.
Red commit: 9ce6ff8. All runs inside the outer-sandbox hull (known-good hull, `--ro-path` for the read-only measurements). Feature id in this path is 065 (the plan text says 058).

## RED proof (git archive origin/main 2ae6fc5, A1_FX_TOOLS seam, hull)
- `check-destructive-scan.cjs` alone: 0 passed, 42 failed (every DS and DG case; module missing).
- Full `run-tests.sh` of a1-pr-merge-check: 531 total, 484 passed (all pre-existing cases), 47 failed (42 check cases + 5 mutant arms W1-m1..m5, needle not applied because the module is missing).

## GREEN
- `check-destructive-scan.cjs`: 42 passed, 0 failed. Corpus oracle (lint-selftest-cases.txt, 177 labelled lines): rm-rf-var 51/51, find-delete 3/3, rmtree 2/2, rmsync 18/18, mktemp-d 10/10, clean (G lines and rm-rf-literal lines) 93/93, 0 disagreements.
- Full a1-pr-merge-check suite: 531 passed, 0 failed (484 pre-existing + 47 new), 70 s.
- Mutant arms (killed): W1-m1 (rm-rf-var rule off) -> DS-C rm-rf-var; W1-m2 (symlink check removed) -> DS-F1; W1-m3 (bootstrap skip removed) -> DG-U7; W1-m4 (active forced false) -> DG-U4; W1-m5 (size check removed) -> DS-F2.
- `bash _test-fixtures/lib/lint-tests.sh`: LINT-RAN files=650 class_count=0, new=0 stale=0 (PD-9 counter-test, the new files hold no finding).
- 039 verdict cross-check (real lint on scratch files): allow-data + single-quoted data text: no finding; allow-data + code mktemp: finding; here-doc body: finding at the body line; git rm and comment lines: none. These match DS-U3, DS-U3c.

## SC-002 scan level (scanGitTree(project, sha, []), read only)
| Tree | files scanned | findings | unscannable | per rule |
|---|---|---|---|---|
| a1-specforge origin/main 2ae6fc5 | 641 | 0 | 0 | none |
| a1-specforge branch tree 08ab589 (staged tree of the feat commit; the 3 new files add 3 scanned files) | 644 | 0 | 0 | none |
| ai-harness main e6acf66 | 508 | 301 in 132 files | 0 | rm-rf-var 282, rmtree 15, find-delete 2, mktemp-d 2, rmsync 0 |

ai-harness by top directory (findings / files): skills 229/101, blackbox 32/12, jobs 15/7 (all .py rmtree calls, 15), ollama 12/6, rc 9/5, testlib 4/1 (testlib/tests/test-guard.sh, prose and payload strings of the ai-harness lint self-test; the 039 matcher reads them the same way). By extension: sh 286, py 15. Scan time (scanGitTree only): a1-specforge about 250 ms, ai-harness about 130 ms.
The number is the measured number. The scanner was not softened for it. Q2 decides what it means for SC-002.
