# Wave 6 evidence (033-review-dedupe-verify, spec 054): wiring, dispatch, help, registry row `pr-blocker-evidence`, gate-log extras, feature map

Base: branch rebased onto origin/main 9698c22 (unchanged on `git fetch` at the end of the wave), Waves 1-5 plus the budget/README commit 40d5d60.
Every command ran in the outer hull (`bash /home/rob/claude-projects/a1-specforge/_shared/bin/outer-sandbox.sh <worktree> -- <cmd>`); inside the hull `TMPDIR`
is `/var/tmp/o`, the mutant scratch copies were made there.

## Edits (each as small as possible)

- `_shared/a1-tools.cjs`: one line in the `pr` branch, lazy `require`, `cmdPrFindings(rest); return;`.
- `_shared/lib/help.cjs`: a `pr findings` block (modes, flags, exits 0/1/2) after `findings-summary`.
- `_shared/gates-registry.md`: row `pr-blocker-evidence` directly after `pr-reinhard`: deterministic, cheap, `warning`, skill `a1-pr-review (02-review 2.3e)`, invoke `` `pr findings --check` @ a1-pr-review ``. Notes name the real enforcement (2.3a `pr-reinhard`, 05-merge precondition), the extras, the retro attribution and the RED proof directory.
- `_shared/lib/gate-log.cjs`: `blockers_checked` and `unverified` (non-negative integers) in `EXTRA_RULES` and in the readback key loop of `shapeProblem`.
- `_shared/lib/pr-findings.cjs`: `setRecordExtra({blockers_checked, unverified})` in `cmdPrFindings` when the payload mode is `check` (also on the `invalid` result: 0/0, equal to the payload).
  Write mode never reaches the hook (the invoke needs `--check`), so `setRecordExtra` is a no-op there and is not called.
- `.a1/verify/feature-map.json`: the five `pr-findings*.cjs` modules go under `load_only` of the `pr` entry (the reach command does not run them; `verify map check` reported them `missing` before).
- `_test-fixtures/a1-pr-findings/lib.sh`: `pf` is now `( cd "$REPO_ROOT" && node "$TOOLS" pr findings "$@" )`. The `cd` keeps the hook's gate-log call inside the tools checkout, where `A1_GATE_LOG_SKIP_ROOT` (exported by `tmp.sh`) skips it.
- `_test-fixtures/a1-pr-findings/cases-gate.sh` (new): G1-G8 with sub-cases (G1, G1b, G2, G2b-d, G3, G3b, G3c, G4, G5, G6, G7, G7b, G7c, G8, G8b = 16 cases).
  The gate cases run the facade from inside a fixture clone (cwd = the clone), so the line lands in `<clone>/.a1/phases/pr-<n>/gate-log.jsonl`.

## Red proof (tests first)

| State | Result |
|---|---|
| `cases-gate.sh` only, `pf` still the module call, nothing wired | `a1-pr-findings: 207 passed, 16 failed` (all G cases red except the first draft of G3c, which passed for the wrong reason; G3c now asserts trusted-before / untrusted-after and is red too) |
| `pf` switched to the facade, nothing wired | `136 passed, 87 failed` (every earlier case that calls `pf` red: `unknown pr subcommand: findings`) |
| All wired | `a1-pr-findings: 223 passed, 0 failed` (206 earlier cases through the real facade + 17 G assertions) |

## Mutants (one line changed in a scratch copy inside the hull; the worktree is never mutated)

| Mutation | Red labels |
|---|---|
| `EXTRA_RULES` without `blockers_checked`/`unverified` | G1 (extras), G2, G2c, G3, G3c, G6 |
| registry row removed | 16 cases: G1, G1b, G2, G2b-d, G3, G3b, G3c, G4, G5, G7, G7b, G7c, G8, G8b |
| readback key loop without the two keys | G3c |
| `setRecordExtra` call dropped in `cmdPrFindings` | G1 (extras), G2, G2c, G3, G3c |
| row enforcement `blocking` | G7 |
| row invoke `pr findings` (also matches `--write`) | G4, G7, G8b |
| `02-review.md` call site removed (scratch tree, real `gates lint`) | G8b: `unwired:pr-blocker-evidence` (this is the test itself, exit 1) |

## Green and repo-wide checks

| Command | Result |
|---|---|
| `bash bin/run-suites.sh a1-pr-findings` | PASS 223 |
| `a1-gates-lint` (3 runners), `a1-metrics`, `a1-exit2-audit`, `a1-feature-verify`, `a1-cli-output`, `a1-pr-review` | PASS (117+50+10, 698, 36, 381, 33, 166), inside the full run |
| `node _shared/a1-tools.cjs gates lint` | exit 0, 55 rows, `pr-blocker-evidence@a1-pr-review` wired, 0 findings |
| `node _shared/a1-tools.cjs verify map check --project .` | `ok: true`, `stale: [], missing: [], proposed: []` |
| `bash bin/run-suites.sh --check-groups` | `check-groups: ok, 77 suites in 2 ci jobs` |
| `node bin/check-unicode-safety.cjs` | `0 hit(s) in 2278 text files` |
| `bash _test-fixtures/lib/lint-tests.sh` | `LINT-RAN files=612`, `new=0 stale=0` |
| `checklist run a1-specforge/054-review-dedupe-verify --only 9,10,11 --phase 033-review-dedupe-verify` | status PASS, exit 0: #9 PASS (14 FRs map to exactly one wave), #10 PASS, #11 PASS (feature not on the roadmap, nothing to compare). The vault is not mounted in the hull, so the spec and plan were copied into a scratch `A1_VAULT_ROOT` inside the worktree (`.scratch-vault`, untracked, removed afterwards). |

## Full run (`bash bin/run-suites.sh` in the hull, 558 s wall, 124 GB free before)

77 runners, 21904 cases, 75 PASS, 2 FAIL.

| Red suite | Cause | origin/main (scratch copy via `git archive origin/main`, hull) |
|---|---|---|
| `a1-outer-sandbox/run-activation.sh` (18 passed, 1 failed, 3 skipped): `GM mutant long TMPDIR <run>/tmp restored: SK1 did not go red` | Not this branch: same single failure on origin/main 9698c22 in the same hull | RED the same way (18 passed, 1 failed, 3 skipped) |
| `a1-kritis-profile/run-tests.sh` (226 passed, 2 failed): `P a1-samuel-security.md: stripped current differs from golden, and no allowance is listed for it`, `D agents/a1-samuel-security.md: removed=0 added=15 vs golden` | **This branch, Wave 5**: `agents/a1-samuel-security.md` gained the 15-line JSON block section; the kritis suite keeps a frozen golden of that file (`_test-fixtures/a1-kritis-profile/golden/prompts/a1-samuel-security.md`, allowances in `golden/prompts.allowed-diff`) | GREEN (228 passed) |

The kritis failure is outside the Wave 6 write set and is not fixed here (needs a documented allowance in `golden/prompts.allowed-diff` for the 15 added lines, or a refreshed golden; decision for the main session).

## Not touched / blocked

- One command was blocked by the permission classifier: a bare host run of `checklist run` (I mistakenly omitted the hull wrapper). Not retried on the host; rerun in the hull with the scratch vault (above).
- Untouched: `_shared/bin/outer-sandbox*`, config guard/store, `.github/`, `.a1/dispositions.json`, `.a1/fidelity.json`, `.a1/xprov.json`, `rm-guard.cjs`, `_test-fixtures/lib/*`, `_test-fixtures/a1-pr-findings/run-tests.sh`, the primary checkout.
