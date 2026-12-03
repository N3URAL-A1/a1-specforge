# STATUS — 038-finding-to-gate

## Waves 1 and 2  ⟶ status: done

gate0: commits 6b162d5 (wave 2: fix.cjs, help-metrics, a1-tools header, 04-verify.md, a1-fix + a1-vault-fallback suites, a1-fix corpus) and 1bbd742 (wave 1: postmortem-fields.cjs, a1-metrics part 08, fixtures/remedy/base.md) exist → git show --stat; wave 1's "failed first commit" claim is wrong (6b162d5 holds only wave 2 files), harmless
gate0: suites re-run by orchestrator → a1-metrics 553/0, a1-fix 117/0, a1-vault-fallback 24/0 (all exit 0)
gate0: out-of-scope path _test-fixtures/a1-fix/corpus/legacy-postmortem.md → scope re-claimed with _test-fixtures/a1-fix/corpus/ (OK), plan code_scope updated
gate0.6-0.8: wave checks 1 and 2 (diff-base e8331a7) exit 0
gate1: verify run --affected → pass (selection full, reason runner_or_config_changed, 66/66, 0 red) 2026-12-03
gate2: n/a (CLI/plugin repo, no deploy)
gate3: FR-005 PASS @wave1 2026-12-03 (bare unregistered target exit 1 naming new:<id>; new:my-check valid; registered pr-security-surface valid)
gate3: FR-006 PASS @wave1 2026-12-03 (remedy_kind docs → invalid, exit 1)
gate3: FR-007 PASS @wave1 2026-12-03 (keyless 2026-11-01 legacy exit 0; keyless 2026-12-20 invalid "required from 2026-12-04", exit 1)
gate3: FR-009 PASS @wave2 2026-12-03 (--kind check writes suggestion, exit 0)
gate3: FR-010 PASS @wave2 2026-12-03 (--kind lesson without --no-check-reason exit 1)
gate3: FR-011 PASS @wave2 2026-12-03 (no --kind and --kind prose exit 1)
gate3: FR-016 PASS @wave2 2026-12-03 (count-postmortems-since on the real vault: 111 files, remedy breakdown, no throw)
gate3: FR-020 PASS @wave2 2026-12-03 (suite a1-fix WS4 cmp on keyless pre-merge suggestion, orchestrator re-run green)
note: REMEDY_CUTOFF is 2026-12-04, re-check against the real merge date in wave 4 / before merge

## Waves 3 and 5  ⟶ status: done

gate0: commits df3aca7 (wave 3) and acba9d8 (wave 5, budget-raise a1-evolve 625→639) exist; 12 changed files all inside the claimed scope; tree clean
gate0.6-0.8: wave checks 3 and 5 (diff-base 5c66259) exit 0
gate1: verify run --affected → pass (selection full, 66/66, 0 red) 2026-12-03 (covers a1-metrics, a1-fix, a1-intent B16/H7a, a1-workflow-lint)
gate2: n/a (CLI/plugin repo)
gate3: FR-001 PASS @wave3 2026-12-03 (--remedy-kind test --remedy-target writes remedy_kind/remedy_target, file validates)
gate3: FR-002 PASS @wave3 2026-12-03 (no kind / kind docs → exit 1, no file written: 0 md files)
gate3: FR-003 PASS @wave3 2026-12-03 (lint without target → exit 1)
gate3: FR-004 PASS @wave3 2026-12-03 (none with blank reason → exit 1)
gate3: FR-019 PASS @wave3 2026-12-03 (--date 2026-12-03 before cutoff, no kind → exit 1)
gate3: FR-014 PASS @wave5 2026-12-03 (03-propose.md: Mechanical check / Reason (prose-only) lines + rule, suite EV1)
gate3: FR-015 PASS @wave5 2026-12-03 (04-apply.md: prose-only — <reason> row, suite EV2)
gate3: FR-018 PASS @wave5 2026-12-03 (summary line + count command; suite EV3 asserts real CLI "2 of 5 (40%)")
note: missing --remedy-kind error prints `"undefined"`; cosmetic, fixed in wave 4
note: scope re-claimed with skills/a1-fix/SKILL.md and a1-gates-lint corpus a1-fix copies (other init-postmortem callers)

## Wave 4  ⟶ status: done

gate0: commit 733665d exists; 8 changed files all inside the claimed scope; tree clean; REMEDY_CUTOFF untouched (2026-12-04)
gate0: SKILL.md mentions init-postmortem without a call; gates-lint corpus is an older copy no test compares → both left unchanged (claimed only as a precaution)
gate0.6-0.8: wave checks 4 (diff-base e2b83b3) exit 0
gate1: first verify run killed by the harness for low host memory (not a failure, no leftover processes); re-run on owner OK → pass (selection full, 66/66, 0 red) 2026-12-03
gate2: n/a (CLI/plugin repo)
gate3: FR-008 PASS @wave4 2026-12-03 (init-postmortem output: ## Remedy at line 57 before ## Suggested Lesson at line 63)
gate3: FR-012 PASS @wave4 2026-12-03 (04-verify.md: remedy-first paragraph, --remedy-kind in the fenced call, fenced validate-postmortem call, "does not build" sentence; suite RW2)
gate3: FR-013 PASS @wave4 2026-12-03 (04-verify.md promote-lessons: one suggestion per group, --kind check | --kind lesson --no-check-reason; suite RW3)
gate3: FR-017 PASS @wave4 2026-12-03 (remedy cases in a1-metrics parts 08-11 and a1-fix run in bin/run-suites.sh via verify run, 66/66 green)
gate3: missing --remedy-kind now reads "--remedy-kind is missing (...)", target error names --remedy-target (checked by hand)
e2e (Step 5b): n/a — CLI/plugin repo without a web UI, no preview URL; golden paths are covered by the fixture suites above
