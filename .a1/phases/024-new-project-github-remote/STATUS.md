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

## Wave 2 (remote step in Phase 1), done 2026-12-24

Commits: d80e39d (red), 153c09a, 9db17f9.

FR-001: step 1i is last, the question shows the fields and four choices, no answer means local -> part 63 cases T1, T2 to T2d, T3, T4, T5, T6 to T6c, B3, B3b
FR-006: 1b creates the repo on main and leaves an existing repo alone -> B1, B2
FR-007 AC4: the workflow says a refused or failed remote step does not stop Phase 1 -> T5b

The remote step is not tested against GitHub: gh is a fake in every case.

## Review round 1, 2026-12-24

Findings of both reviews fixed: git-lfs server settings, filter programs, lazy fetch, committer identity, account and host rechecked, printed commands with the project path, credential file names, debug variables, large JSON, origin message, amend hint on retry, missing cases, two workflow nits. Cases in part 64 and in part 63.

Measured: part 50 helpers plus parts 63 and 64 in the outer sandbox, 654 passed, 1 failed; the one failure is the harness line "only 3 parts loaded" of this extract. 35 mutants, each red. Full suites not run in this round.

Differs from the spec text: create takes --host (FR-003); new reasons committer_differs and host_mismatch, more refused key families and .lfsconfig (FR-004); the repeat push is git -C <root> push origin <commit>:refs/heads/main (FR-007 AC3); more file names (FR-005).

Remaining: a pre-push hook (also the git-lfs one) runs after the last check; not tested against GitHub.

## Review rounds 2 and 3, 2026-12-24

Round 2 had one MAJOR: a reused scaffold commit could carry another identity than the one shown. Fixed in 0045659 (cases I2 to I4, S8b in 81e095d). Round 3: no BLOCKER, no MAJOR by both reviewers.

## Run against GitHub, 2026-12-25

One run on a throwaway project, confirmed by the owner before it: check exit 0; create exit 0 with a private repository in the organisation. Read back from GitHub: private, branch main, the pushed commit id equals the local one, exactly the 3 scaffold files, author and committer as shown by check, no token in the remote URL, 0 workflow runs. A second create stops with origin_exists.

Not covered by this run: a public repository, a personal account as owner, an SSH remote, a push that contains a workflow file, a failed create or push.

Open, all MINOR: the confirmed name and email are not passed to create; an old address in a Signed-off-by line survives the printed repair command; handcrafted commit headers; a git name stored in Latin-1 is refused with an unclear text; the repair text does not name a hook as the cause.
