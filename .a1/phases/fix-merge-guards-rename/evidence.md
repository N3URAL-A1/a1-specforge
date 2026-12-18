# Evidence: fix merge-guards-rename-origin-hidden

Bug: `statusPaths` in `_shared/lib/pr-merge-guards.cjs` kept the target of a staged R/C entry and skipped its origin, then applied
`OWN_OUTPUT` to the target alone. `git mv src/app.js .a1/phases/p/review-rows.jsonl` hid the deletion of a tracked file
(`dirty_tree` missing). Class: an allow-list is applied to one side of a two-path status entry.

## Class sweep

### Consumers of the porcelain parse and `statusPaths` (grep `statusPaths|porcelain|name-status|--name-only` in `_shared/lib`)

| Site | Form | Verdict |
|---|---|---|
| `pr-merge-guards.cjs` `headReasons` (via `statusPaths`) | -z porcelain, origin skipped, allow-list on target | BUG, fixed: `statusEntries` + `dirtyPathsOf` (whole-entry rule) |
| `pr-merge-guards.cjs` `statusPaths` export | no other consumer of this export (grep) | kept, now returns target and origin |
| `verify-run.cjs` `statusPaths` (l. 378) | pushes target AND origin of R/C; `tree_status_failed` on git failure | not affected; `vb.dirtyPaths` tests every path |
| `verify-reuse.cjs`, `verify-feature-run.cjs`, `verify-affected.cjs` | consume `verify-run.statusPaths` | not affected (both paths listed) |
| `verify-base.cjs` `dirtyPaths`/`isCodeForReuse` | per-path filter over the full path list | not affected (origin is in the list) |
| `disposition-stale.cjs` `isDirty` | `status --porcelain --untracked-files=no`, non-empty output = dirty | not affected (no allow-list) |
| `reuse-hash.cjs` l. 104 | status output `=== ''` | not affected |
| `quick.cjs`, `worktree.cjs`, `worktree-registry.cjs` | non-empty status = dirty, no allow-list | not affected |
| `xprov-run.cjs`, `xprov-snapshot.cjs` | status text compared before/after | not affected |
| `pr-findings-evidence.cjs` `parseDeleted` (l. 84) | `diff -M --name-status -z`: R/C record skips two tokens, only `D` collected | same skip-the-origin shape, other class: no allow-list, no merge guard. A finding on a renamed-away path is not found as deleted, so no evidence is read (fails to "no evidence", not to "clean"). Left unchanged, reported |
| `pr-merge-check.cjs` | no porcelain or name-status parse (grep) | not affected |
| `verify-wrapper.cjs` | `diff --name-only --no-renames -z` (both sides become D + A) | not affected |

### `OWN_OUTPUT` targets (one counter-test each, case I9b/I9a)

| Regex | Counter-test |
|---|---|
| `^\.a1/verify-cache(/\|$)` | I9b `.a1/verify-cache/x.json` (rename from `src/b.js`) |
| `^\.a1/phases/[^/]+/gate-log\.jsonl$` | I9a (`.a1/phases/q/gate-log.jsonl`), I9b (`.a1/phases/r/gate-log.jsonl`) |
| `^\.a1/phases/[^/]+/review-rows\.jsonl$` | I9a (minimal input of the report), I9b, I9c (RM) |
| `^\.a1-review(/\|$)` | I9b `.a1-review/x.md` |
| `.a1/dispositions.json` (path exemption, own reason) | same whole-entry rule; a rename of it onto a non-ignorable path is dirty (no extra case) |

### Porcelain v1 status pairs considered (X,Y; `-z`, `--untracked-files=all`)

Count: 14 forms; 11 reachable and exercised in the fixture, 3 covered by reasoning.

| XY | Meaning | Handling | Case |
|---|---|---|---|
| `R ` | staged rename (origin = next token) | whole entry | I9a, I9b x4, I9i (legit), I9j, I9k |
| `RM` | staged rename + worktree change | whole entry | I9c |
| `RD` | staged rename, target deleted in worktree | whole entry (same token layout as `RM`) | by reasoning (same regex branch as RM) |
| `C ` | staged copy (origin = next token) | whole entry | I9d (real `statusEntries` unit) |
| `CM` | copy + worktree change | whole entry | by reasoning (same branch) |
| ` R` / ` C` | Y position R/C (intent-to-add form) | regex tests X and Y | I9l (real status code ` R` measured, git 2.53: `mv src/app.js .a1/phases/p/review-rows.jsonl; git add -N <target>` gives ` R target\0src/app.js\0`) |
| ` D` | unstaged delete | single path, dirty | I9e |
| `D ` | staged delete | single path, dirty | I9f |
| `D` + `??` at an own-output target | tracked deletion next to an untracked own-output file | the `D` entry is judged alone: dirty; `??` filtered as before | I9e, I9f |
| ` T` / `T ` | type change | single path, dirty | I9g (` T`) |
| `UU` (also `AA`, `DD`, ...) | unmerged | single path, dirty | I9h (`UU`) |
| `M `, ` M`, `A `, `??` | ordinary | unchanged | I3, I4, I5, I7, I8 |
| rename own -> own | legit | clean | I9i |
| rename own -> non-own | target dirty | dirty | I9j |

Other paths of the parse: a rename record without its origin token, or a token shorter than 4 characters that is not the trailing empty
token, now returns `null` (the caller turns it into exit 2, "an unreadable status is not a clean one"). Before, such a token was skipped silently.
The parse is the pure exported `parseStatus(raw)` (seam under `statusEntries`); I9m asserts null for `R  a\0` and `M\0`, and that valid input
(rename, Y-position rename, plain entry, empty) still parses. The exit-2 mapping (git_failed) is unchanged.
I9d is a regression guard, not a red-then-green case: git emits `C` only when the origin is itself modified (then the origin is its own `M`
entry), so its behavioural assertion passes before the fix; the `statusEntries` unit assertion pins the copy entry.
Follow-up only (not changed here): `verify-run.cjs` `statusPaths` is a sibling parser of the same porcelain output; it already keeps both paths.
Names: `-z` output is unquoted; I9k covers a name with space + non-ASCII and a name with a newline.

## Tests

`_test-fixtures/a1-pr-merge-check/run-tests.sh`, cases I9a .. I9k, premises read the real `git status` codes of the scratch repo. Red proof
against HEAD (git archive of the pre-fix commit, one hull call), green, and mutants: see the commit message and the final report.
