# STATUS 049-owner-questions-via-oskar
g1_record: record/2026-12-09-spec-040-g1-forge-test-from.md (passed, 4/4, observer Oskar)
## Wave 1 (done 2026-12-09)
gate0: owner suite `TMPDIR=/var/tmp/ai-harness-7 bash _test-fixtures/a1-owner/run-tests.sh` → exit 0 (131 passed, 0 failed)
gate0: lint-tests.sh → exit 0 (class_count=0, baseline_entries=0, allowlist_entries=8)
gate0: gates lint → exit 0 (findings: [])
gate0: no hardcoded /var/tmp/ai-harness-7 in _shared/lib/owner-*.cjs or _test-fixtures/a1-owner → grep empty
gate0: SKIPPED bash 3.2 / BSD awk run (no such host here)
note: 2 leftover a1-fx-root.* dirs under TMPDIR from a killed first run; not deleted (cleanup only with open-process and age check)
gate0: wave checks 1 → ok (realpath PASS, test-fidelity clean after renaming fixtures *.test.cjs → *-checks.cjs and rewording a SQL-shaped test name)
gate1: verify run --affected → exit 1 before fix: a1-feature-verify red (REAL regression: new `owner` group, 41→42; fixed in 7499a70, suite 381/0 and `verify map check` ok:true, stale=[] missing=[]); a1-suite-runner red (known, issue #186, red on main too); a1-xprov timeout 427.5 s (known, sandbox, red on base, see record 2026-12-08-a1-specforge-045-merge-auf-ci-beleg)
gate0: SKIPPED re-run of full `verify run --affected` after 7499a70 (43 min, runs once at PR via CI evidence)
## Waves 2+3 (done 2026-12-09)
gate0: owner suite → exit 0 (383 passed, 0 failed); a1-feature-verify → 381/0 after feature map and corpus cover all nine owner modules; lint-tests → class_count=0; gates lint → findings []; wave checks 3 → ok
ci: run 48256050623 (head dbb2b67) RED: a1-vault-fallback L1b (own defect, GNU-only `stat -c` in cases/ask.sh) → fixed 28d1b4b
ci: run 48254349729 cancelled by the next push; earlier red `checks` "Fixture group coverage" (own defect: a1-owner not declared in suite-groups.json ci_jobs) → fixed 1955136
ci: run 48259244311 (head 28d1b4b, PR #198) → success, 9/9 jobs green (checks, fixtures-rest, fixtures-xprov, 4x snapshot-locale + heavy)
note: orchestrator decision 2026-12-09 (option a): gate-1 via CI evidence per wave; known local reds a1-suite-runner (#186) and a1-xprov timeout; any third unknown red = stop and report
note: orchestrator additions for W4/W5: audit lines for pin and remind; pin binds pane pid + process start time, route=oskar only with a matching pin, else dialog (FR-004, FR-018 updated in spec)
## Wave 6 (invariants and corpus, 2026-12-09)
gate0: owner suite `TMPDIR=/var/tmp/ai-harness-7 bash _test-fixtures/a1-owner/run-tests.sh` → exit 0 (631 passed, 0 failed); same suite under `unshare -rn` → exit 0 (631 passed)
SC-006: unshare -rn available in the sandbox (control: connect fails inside the namespace); battery of every owner subcommand under the net spy = 0 network attempts, only tmux has-session/list-panes spawns, same exit codes in and out of the namespace; static require-graph evidence on top. No host-level run.
FR-015: hooks/* and 18 consent files byte-equal to base d683f76 (manifest fixtures/consent-base.json plus `git show | cmp` when the base commit is present; a shallow clone runs the manifest only and prints an INFO line); planted-change controls red; consent marker store snapshot identical after all owner subcommands
SC-004: corpus T1-T12 plus D-1 and free-text rows, 43 refusal rows, accepted=0; L1 same-uid hostile shell listed as `not tested (L1)`
mutations (tree copies outside the repo, each turned its case red): touched consent hook, changed hooks.json matcher, child_process send-keys in owner-ask, route has-session→send-keys, require('https') in owner-ask, TEST_MODE from env, dropped sha guard (T8), dropped source guard (T7), dropped consent-kind guard (T12)
gate0: a1-feature-verify 381/0, a1-vault-fallback 24/0, lint-tests class_count=0, gates lint findings [], --check-groups ok (70 suites); existing xprov consent suites not re-run locally (a1-xprov times out in the sandbox, known); their sources are covered by the byte compare and run in CI group fixtures-xprov
## Wave 4 CI + Waves 5-7 (2026-12-09)
ci: run 48264296519 (head 017022e, wave 4, PR #198) → success, 9/9 jobs green
gate0: waves 5-7 → a1-owner 631/0, run-routing-doc 7/0, a1-feature-verify 381/0, a1-vault-fallback 24/0, a1-gates-lint 117/0, a1-workflow-lint 129/0, lint-tests class_count=0, check-groups ok (70 suites), wave checks ok
note: W5 verify compares pin to the lineage in the answer, no live tmux probe in verify (answer written before an Oskar restart stays valid until re-pin); for Samuel at W8
## Wave 8 review rounds + CI (2026-12-09)
ci: run 48272962249 (head d03724a, waves 5-7) → failure: a1-kritis-profile golden prompts (own defect: pointer edits in 03-clarify.md and the Rene agent); fixed in 639b97e by restoring both byte-identical to base d683f76
review round 1: Reinhard REQUEST CHANGES (2 MAJOR), Samuel no BLOCKER (2 MAJOR, 5 MINOR); all fixed in 9 commits (head 07388ea): repeated single-valued flags rejected, routing doc honest about the dialog-only list, source hardened (qid in record, mtime >= created, robert time window, vault_root pinned in the answer record), consume marker u-<qid>, live pane check via /proc, list-panes -s, shared tmux binary and clean env
review round 2: Samuel PASS (0 BLOCKER/MAJOR); Reinhard 1 MAJOR (byte pin read git history, red in shallow clone and git archive). Round limit reached: owner decision via Oskar (Robert chose "small round 3", record 2026-12-09-spec-040-review-round-limit-runde-3)
review round 3 (fix diff 639b97e..8276a0b only): Reinhard APPROVE (0 BLOCKER/MAJOR/MINOR, 2 NITs: closeSync branch not injected, missing hash tool message)
ci: run 48280246154 (head 8276a0b, PR #198) → success, 9/9 jobs green (checks, fixtures-rest, fixtures-xprov, 4x snapshot-locale-xprov/heavy/rest)
gate0 (round 3): a1-owner 725/0, run-routing-doc 17/0 (also green in a clone --depth 1 and a git archive extract), a1-kritis-profile 228/0, a1-feature-verify 381/0, a1-workflow-lint 129/0, a1-gates-lint 117/0, lint-tests new=0, gates lint [], check-groups ok (70 suites), wave checks ok
acceptance: SC-001 corpus 43 refusal rows accepted=0; SC-004 route=dialog rc=3 32 ms 0 files; SC-006 static require-graph plus spy case (no host-level unshare run, per Oskar)
