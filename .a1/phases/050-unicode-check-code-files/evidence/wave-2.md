# Wave 2 evidence: suite cases first

Hull form: `bash /home/rob/claude-projects/a1-specforge/_shared/bin/outer-sandbox.sh <worktree> -- bash _test-fixtures/unicode-safety/run-tests.sh`
(TMPDIR=/var/tmp/ai-harness-10/w2, 20512 MiB available before the run). Base check unchanged (Wave 3 not applied).

Result: 12 passed, 7 failed. Red exactly as the plan expects: U5, U10, U12, U13, U14, U16, U19. Green controls: U15, U17, U18. U1-U4, U6-U9, U11 green.

```
FAIL  U5  rc=0 (want 0), output: unicode-safety: 0 hit(s) in 1 text files   (want 3)
FAIL  U10 rc=0 (want 0), output: unicode-safety: 0 hit(s) in 1 text files   (want 3)
FAIL  U12 rc=0 (want 1), output: unicode-safety: 0 hit(s) in 0 text files
FAIL  U13 rc=0 (want 1), output: unicode-safety: 0 hit(s) in 0 text files
FAIL  U14 rc=0 (want 1), output: unicode-safety: 0 hit(s) in 0 text files
FAIL  U16 rc=0 (want 1), output: unicode-safety: 0 hit(s) in 0 text files
FAIL  U19 rc=0 (want 1), output: unicode-safety: 0 hit(s) in 0 text files
PASS  U15 U17 U18 (controls)
```

`bash _test-fixtures/lib/lint-tests.sh` in the hull: LINT-RAN files=598 rules=8 class_count=0, new=0 stale=0.
No raw non-ASCII character in the suite file: all plants are printf byte escapes.
Controls U15/U17/U18 bind only through the Wave 4 mutations (as planned).
