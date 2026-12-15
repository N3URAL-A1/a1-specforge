# Wave 1 evidence (033-review-dedupe-verify, spec 054): normalisation, block validation, suite scaffold

Base: main 4432a6a. Every command ran in the outer hull from the primary checkout path
(`bash /home/rob/claude-projects/a1-specforge/_shared/bin/outer-sandbox.sh <worktree> -- <cmd>`), TMPDIR below `/var/tmp/ai-harness-10/`.

## Decision applied

Spec Clarifications 2026-12-15 (planning): `normalizeLine` trims BOTH ends of each line, then collapses inner whitespace runs
(one function, `_shared/lib/pr-findings-norm.cjs`).

## Red proof (modules absent, as on main 4432a6a)

`bash _test-fixtures/a1-pr-findings/run-tests.sh` with `pr-findings-norm.cjs` and `pr-findings-validate.cjs` missing:
`a1-pr-findings: 7 passed, 31 failed`. The 7 passes are the helper self-checks (L1-L6) and the suite-shape check; all 31
module cases (N1-N16, V1-V15) fail.

## Green

| Command | Result |
|---|---|
| `bash bin/run-suites.sh a1-pr-findings` | PASS, 38 cases (`a1-pr-findings: 38 passed, 0 failed`): L1-L6, N1-N16, V1-V15, shape |
| `bash bin/run-suites.sh --check-groups` | `check-groups: ok, 77 suites in 2 ci jobs` (was 76) |
| `bash _test-fixtures/lib/lint-tests.sh` | exit 0, `LINT-RAN files=605`, `new=0 stale=0` |
| `node bin/check-unicode-safety.cjs` | `0 hit(s) in 2257 text files` |
| `bash bin/run-suites.sh a1-pr-review` | PASS 139 (unchanged, before and after) |
| `bash bin/run-suites.sh a1-vault-fallback` | PASS 24 (portability lint of fixture scripts) |

`a1-pr-findings/run-tests.sh` sits in exactly one ci job (`fixtures-rest`) and has one timing entry (1 s, measured).

## Mutants (one production line changed in a scratch git copy, hull run; scratch copy only, never the worktree)

| Rule | Mutation | Red labels |
|---|---|---|
| line is a positive safe integer | check weakened to `entry.line >= 1` | V4 |
| line is a positive safe integer | check removed | V3, V4, V14 |
| evidence 1-20 lines | upper limit 21 | V12 |
| path without `..` | segment check removed in `normalizePath` | N3 |
| trim both ends (decision) | `trimEnd` instead of `trim` in `normalizeLine` | N9, N12, N14, N15 |

## Notes for later waves

- Reason names are fixed in the header of `cases-validate.sh` (14 names). `validateBlock` returns the input object itself when valid, `null` otherwise.
- `blobLines`/`evidenceLines` return `[]` for empty text; a final LF gives no phantom line.
- `lib.sh` holds `fx_*`, `node_lib`, `jscase`, `pf`, `assert_no_loss` (keys: title, file, line; reads `merged_from[].severity` of value `blocker`).
