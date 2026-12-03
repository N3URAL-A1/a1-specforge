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
