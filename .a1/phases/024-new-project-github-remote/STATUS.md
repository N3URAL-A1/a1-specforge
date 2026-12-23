# Status: 024-new-project-github-remote

## Wave 1 (script and tests), done 2026-12-23

Commits: c568d67 (red), 9398fb7, 8064f7a, 6a56779.

gate0: only the two owned files changed -> git diff --stat 14d24ca HEAD: part 63 (554 lines), github-remote.cjs (567 lines), plus phase files
gate0: suite green -> own rerun in the outer sandbox, a1-ci-audit/run-tests.sh exit 0, 1580 passed, 0 failed
gate0: script read in full against D1 to D7 -> scan A, commit, scan B, second origin and config test, repo create, push of the scanned id, in this order
gate0: no real names or whole tokens in the two files -> grep for token prefixes and account names, only pattern names found
gate0: SKIPPED mutant list (taken from the executor report, not repeated)
wave checks: exit 0 (realpath pass, schema skipped without migrations, test-fidelity not applicable)
gate-2-preview: not applicable, no deployable surface

gate3: FR-002 PASS @wave1 2026-12-23
gate3: FR-003 PASS @wave1 2026-12-23
gate3: FR-004 PASS @wave1 2026-12-23
gate3: FR-005 PASS @wave1 2026-12-23
gate3: FR-007 PASS @wave1 2026-12-23 (AC4 is text and belongs to wave 2)

Open for the review: a JSON file above one 5 MiB window is scanned as raw text only; user.useConfigOnly has no red case on this host; nothing was tested against GitHub.
