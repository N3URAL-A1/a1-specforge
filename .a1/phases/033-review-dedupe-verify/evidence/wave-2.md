# Wave 2 evidence (033-review-dedupe-verify, spec 054): BLOCKER evidence check against git objects

Base: Wave 1 commit 1a1830b on main 4432a6a. Every command ran in the outer hull
(`bash /home/rob/claude-projects/a1-specforge/_shared/bin/outer-sandbox.sh <worktree> -- <cmd>`), TMPDIR below `/var/tmp/ai-harness-10/`.

## Decisions applied (main session)

1. In `pr-findings-validate.cjs` `file: null` and `line: null` count as absent (a whole-PR finding); only a present non-null wrong-typed value is invalid (V4, V6 changed, V16 added).
2. Evidence whose lines are all empty after normalisation (`"   "`, `""`, `"\n"`) gives `evidence_not_found` (E9b; a blank-line quote would match everywhere).
3. Confirmed: normalisation trims both ends; a deleted file is a path with status `D` in `git diff -M --name-status -z <merge-base> <head>`, read at the merge-base (not at `--base`).

## Module contract (fixed here for Wave 4)

`checkBlockers({worktree, headSha, baseSha}, entries)` returns new entry objects with `verification` (`verified|unverified`) and
`verification_reasons` (`[]` when verified; Wave 4 omits it for verified entries in the output shape). Throws `FindingsGitError`
(`code: "git_failure"` for a git failure including an unknown head or base commit, a missing directory or a non-repo; `code: "bad_argument"`
for a sha that is not 40 lowercase hex or a non-string worktree) -> exit 2 in Wave 4. Entries with `line: null`/absent: `line_missing`;
a non-integer or < 1 line is `line_out_of_range`.

## Red proof (module absent, validate decision not yet applied)

`bash _test-fixtures/a1-pr-findings/run-tests.sh` with `pr-findings-evidence.cjs` missing and the old validate module:
`a1-pr-findings: 37 passed, 36 failed` (33 evidence/sweep cases E1-E27 + SC-003a/b, plus V4, V6, V16 red for decision 1).
Before the evidence file: V4, V6, V16 red alone (`36 passed, 3 failed`).

## Green

| Command | Result |
|---|---|
| `bash bin/run-suites.sh a1-pr-findings` | PASS, 73 cases (`a1-pr-findings: 73 passed, 0 failed`) |
| `bash bin/run-suites.sh --check-groups` | `check-groups: ok, 77 suites in 2 ci jobs` |
| `bash _test-fixtures/lib/lint-tests.sh` | exit 0, `LINT-RAN files=606`, `new=0 stale=0` |
| `node bin/check-unicode-safety.cjs` | `0 hit(s) in 2265 text files` |
| `bash bin/run-suites.sh a1-pr-review` | PASS 139 (unchanged) |
| `bash bin/run-suites.sh a1-vault-fallback` | PASS 24 |

Suite wall time 2 s in the hull. Git objects are the oracle (`git show`, `git diff --name-only`, `ls-tree`) for line counts and diff membership.

## Mutants (one production line changed in a scratch git clone, hull run; never the worktree)

| Rule | Mutation | Red labels |
|---|---|---|
| tolerance +-3 | 3 -> 4 | E10, E18 |
| only blob modes 100644/100755 | mode check dropped | E19 |
| rename is not delete | status R also deleted | E16 |
| rename is not delete | rename detection off (`--no-renames`) | E16 |
| deleted file read at merge-base | read at `--base` instead | E15 |
| deleted-set check | check dropped (any absent path read at merge-base) | E16 |
| empty quote is no evidence (decision 2) | guard dropped | E9b |
| any occurrence within +-3 | first occurrence only | E17 |
| git redirect env dropped | `process.env` passed through | E27 |
| `[THEORETICAL]` reason | check removed | E12, E13 |
| line within 1..count | upper bound +1 | E7, E15c, E21 |
| head and base must be commits | pre-check removed | E25 |
| sha shape | validation removed | E26 |
| null file/line are absent | `absent` only for undefined | E1, E6 |
| immutability | entry mutated with `Object.assign(entry, ...)` | E23 |
| validate decision 1 | `isAbsent` back to `!has` | V4, V6, V16 |
| CRLF/whitespace normalisation | `\s+` -> `[ \t]+`, trim of spaces only | SC-003b, N10, N11, N14, N15 |

No red label (reported, not hidden):
- `GIT_LITERAL_PATHSPECS=1`: `git ls-tree` does not glob, so the pathspec lookalikes of E5 (`lib/*.cjs`, `:(top)...`) stay green without it. It is kept as defence in depth (plan item), no case can show it.
- A `rec.type === 'blob'` check beside the mode check was redundant (symlink 120000, gitlink 160000, tree 040000 all fail the mode set); the code uses the mode alone (mutant showed no red).
- Plan mutant "drop the CRLF strip in `blobLines`": `blobLines` has no separate CR strip, `normalizeLine` (`\s+` collapse + trim) removes the CR. The CRLF mutant above targets that function instead.
