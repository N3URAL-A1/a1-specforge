# CI Cost Guard (cross-skill rule)

> Owner of the CI cost rules: the rule table, severities, waiver syntax, template tailoring and
> where the audit is enforced. Skills and `_shared/push-cadence.md` reference this file and do not
> restate it. Spec `032-ci-cost-guard` (roadmap feature 036). The rule table below must equal
> `RULES` in `_shared/lib/ci-audit-rules.cjs`; fixture part `_test-fixtures/a1-ci-audit/parts/60-rule-table.sh`
> compares both in both directions.

## Why

CI minutes are billed, and one badly shaped workflow burns them fast. Measured for the organisation
N3URAL-A1 on 2026-12-01 (vault note `record/2026-12-01-ci-minuten-organisation`, GitHub billing API,
billed minutes): 15,110 in October, 33,038 in November. The private repo `lomberg-duesseldorf` used
2,710 minutes in November and 941 minutes on 2026-12-01 alone (61 % of that day). Cause there: trigger
`on: push` (every branch) together with `pull_request` (each push to a PR branch ran twice), no
`concurrency`, no docs filter, one job of 22 to 26 minutes. Push discipline for agents is in
`_shared/push-cadence.md`; this file covers the workflow files themselves.

## Tools

```bash
node <repo>/_shared/a1-tools.cjs ci audit [--repo-root <abs>] [--json] [--fail-on error|warn]
node <repo>/_shared/a1-tools.cjs ci template [--default-branch <name>] [--write <path>]
node <repo>/_shared/a1-tools.cjs ci docs-paths [--repo-root <abs>] [--json] <path-or-glob>...
```

`ci audit` reads only `<repo-root>/.github/workflows/*.yml` and `*.yaml` (not recursive) and makes no
network call; the audit module itself spawns no process. The `a1-tools` facade wraps the registered gate
`ci-audit` in the gate-log hook, which runs git and appends one line to
`.a1/phases/<phase>/gate-log.jsonl` of the repository in the current directory (`_unscoped` without
`--phase`): call it from the repo or a temp directory, never from an unrelated checkout. Exit 0: no unwaived finding at or above `--fail-on` (default
`error`). Exit 1: at least one. Exit 2: usage error, hostile value, bad root or internal error.
A repo without workflow files exits 0 with status `no_workflows` (CI-009, info).

## Rule table

Heavy job = `timeout-minutes` of 15 or more, or absent, or not a number (an expression counts as heavy).
Cheap job = a numeric `timeout-minutes` below 15 (constant `HEAVY_TIMEOUT_MINUTES`).
A PR trigger is `pull_request` or `pull_request_target`.

| id | severity | condition |
|---|---|---|
| CI-000 | error | file unparseable, unsupported or ambiguous YAML (anchor, alias, tag, merge key `<<`, second document, multi-line flow collection, flow indicator glued to a key colon such as `{a:[]}`, tab after a sequence dash, `- ` or an indicator character where a scalar should start, control character or BOM inside the file, lone CR), unreadable, symlink leaving the repo, larger than 1 MiB, or a root or job that is not a mapping |
| CI-001 | error | `push` trigger that runs for every branch push and a PR trigger: `branches-ignore`, `*`, `**`, an empty `branches`, or none of `branches`, `tags`, `tags-ignore`. A `push` with only `tags` or `tags-ignore` is not a branch push and is not flagged |
| CI-002 | error | PR trigger and no `concurrency` (workflow level, or on every job) whose `cancel-in-progress` is `true` or a whole `${{ }}` expression that is true for a PR event: after removing every positive `github.event_name == 'pull_request'` comparison (either order, either quote style, `pull_request_target` too; the compared event must be a trigger of the workflow, and every PR event the workflow triggers on needs its own comparison: `pull_request` alone is not met by a `pull_request_target` comparison, nor the other way round), further positive `github.event_name == '<literal>'` comparisons and `true`, only `||`, parentheses and whitespace may remain. `${{ true }}` also counts. Anything wrapped around or after a comparison (`!`, `== false`, `!= true`, `&&`, function calls) does not count. An expression such as `github.ref != 'refs/heads/main'` is not recognised: it is a known conservative false positive and needs a file waiver with a reason |
| CI-003 | error | PR trigger and a heavy job without a docs-only skip. Reported per heavy job. The job carries the skip itself or inherits a job-level skip from a `needs` ancestor under the CI-006 inheritance rule. A job-level skip is an own `if` that reads `needs.<job>.outputs`, with every job it reads listed in the job's own `needs` (otherwise GitHub evaluates the output as empty and the job always runs). The job's OWN `dorny/paths-filter` step with an `id` whose `steps.<id>.outputs` appear in a later step's `if` also counts, but only for that job: a step gate only gates later steps of the same job, the job still succeeds, so it is never passed down `needs`. A skip on another job only, or a `paths-filter` step that nothing reads, does not count (`paths` or `paths-ignore` on the trigger alone does not count either) |
| CI-004 | warn | `paths` or `paths-ignore` on a PR trigger (a required check stays pending when the workflow is filtered out) |
| CI-005 | error | job without `timeout-minutes` (a job with `uses:` is exempt) |
| CI-006 | error | PR trigger and a heavy job without a draft gate: its own `if`, or the `if` of a transitive `needs` ancestor, must read `github.event.pull_request.draft`. An own `if` containing any status function (`always()`, `cancelled()`, `failure()`, `success()`, any case) does not inherit |
| CI-007 | error | a draft gate exists and a PR trigger's `types` is missing or lacks `ready_for_review` |
| CI-008 | warn | heavy job with empty `needs` while the same workflow has a cheap job |
| CI-009 | info | no workflow files found (status `no_workflows`) |
| CI-010 | error | waiver comment without a reason of at least 10 characters (it waives nothing) |
| CI-011 | warn | waiver names an unknown rule id |
| CI-012 | warn | the file contains `A1_CI_PLACEHOLDER` |
| CI-013 | warn | blanket docs pattern (`*.md`, `**/*.md`, `docs/**`, `**/docs/**`, `LICENSE`) in `paths`/`paths-ignore`, or as an item of a list value, or in a scalar or block-scalar value split on whitespace and commas, of an `env`/`with` key whose name contains `docs` or `ignore` (any case) |

Scope: CI-001, 002, 003, 006, 007 and 008 apply only to a workflow with a `push` or PR trigger. A
workflow with only `schedule`, `workflow_dispatch` or `workflow_call` gets CI-000, 004, 005, 010, 011,
012 and 013 only. Notes on how the detectors read a file:

- The `on` key accepts a scalar, a list or a map. A scalar `on: push` has no PR trigger, so it never
  raises CI-001 (that rule needs both).
- A `timeout-minutes` that is not a number (for example an expression) counts as heavy, and CI-005 does
  not fire for it because the key exists.
- A heavy job in a workflow with a PR trigger and no draft gate is CI-006; the draft gate also needs
  `ready_for_review` in `types` (CI-007), otherwise a PR marked ready never starts the skipped jobs.
- The audit cannot see branch protection (no network). CI-004 therefore warns even where no check is
  required; waive it with a reason there.

## Waivers

A real YAML comment anywhere in the workflow file waives the named rules for that file:

```yaml
# ci-audit-waive: CI-004, CI-013 reason: no branch protection on this repo, paths-ignore is verified with ci docs-paths
```

- Ids are separated by commas or spaces and are case-sensitive: `ci-004` is an unknown id (CI-011).
- The reason must be at least 10 characters. Without it nothing is waived and CI-010 is raised.
- Text inside a quoted value or a block scalar is not a comment and waives nothing.
- A waived finding stays in the output with `waived: true` and `waiver_reason`; it is counted in
  `counts.waived` and never changes the exit code.
- CI-000, CI-010 and CI-011 cannot be waived.

## Template and tailoring

`ci template` renders `_shared/templates/ci/ci.yml.template`. `--write <path>` creates the file only
when it does not exist (exit 1 and nothing changed otherwise); `--default-branch` must match
`^[A-Za-z0-9._/-]{1,100}$` without `..`, else exit 2. What the render contains:

- `push` only on the default branch; `pull_request` with `opened, synchronize, reopened, ready_for_review`.
- `concurrency`: PR runs cancel their predecessor; a default-branch push gets one group per commit.
- `permissions: contents: read` and `timeout-minutes` on every job.
- A classifier job `changes` (no checkout, no third-party action, `gh api` file list) that outputs
  `docs_only`. It is fail-closed: an API error, a truncated list, an unknown path, a path under
  `.github/workflows/`, a path containing `..`, a base branch other than the default branch and every
  non-PR event give `docs_only=false` (full run). The file list is read as one entry per file with
  `filename` and `previous_filename`: a docs-only verdict needs every touched path, the new AND the
  previous name of a rename, to be a docs path. A rename counts once in `changed_files`, so the truncation
  check compares entries, not lines. A name with a control character (newline, tab, ESC) is a full run.
- A cheap job `lint` (`needs: [changes]`) and a heavy job `test` (`needs: [changes, lint]`) whose `if`
  skips it on a docs-only or draft PR. No `paths` or `paths-ignore` is used.
- Command lines carry `A1_CI_PLACEHOLDER` (CI-012) until the project sets real commands. The
  placeholder commands exit 1 on purpose: a passing no-op job would be a gate that cannot fail.

Tailoring steps for a project:

1. Replace every `A1_CI_PLACEHOLDER` command with the project's lint and test commands; adjust job
   names and timeouts (keep a timeout on every job, a heavy job stays at 15 or more).
2. Keep the `DOCS_PATHS` list short. Extend it only with paths that `ci docs-paths` reports `unread`.
   Never add a blanket pattern (CI-013) and never add `.github/workflows/**`.
3. Run `ci audit`; it must exit 0 before the PR is opened.

## Required checks and the limit of the classifier

- Make all three jobs required status checks in branch protection: `changes`, `lint` and `test`. Never
  `test` alone. A failed or cancelled `changes` or `lint` job skips `test` (it `needs` both), and a skipped
  required check counts as success: with only `test` required, a PR with a red `lint` can merge. The template
  has exactly these three jobs (spec FR-004), so no extra job guards this; the setting does. The same comment
  sits at the `test` job in the template.
- On `pull_request` GitHub runs the workflow file of the PR itself. The docs-only classifier therefore
  protects against honest mistakes (a PR that touches only docs is cheap), not against a malicious author, who
  can change the classifier in the same PR. Protection against that is branch protection plus review of any
  change under `.github/workflows/`, which the classifier never treats as docs.

## `ci docs-paths`

`ci docs-paths <path-or-glob>...` answers "may a PR touching only these paths skip CI?". Each glob is
expanded over `git ls-files`. A candidate is `read` when its full path, its basename or an ancestor
directory path (at least two segments) occurs in any other tracked non-Markdown text file, or when its
first path segment occurs as `seg/` followed by a character that cannot continue a name, or as a whole token
bounded by quotes or whitespace (`glob('content/**/*.md')`, `docs_dir: docs`, `for f in docs/*.md`). The
exact forms are in the header of `_shared/lib/ci-docs-paths.cjs`. Exit 0: all
`unread`; 1: at least one `read` (readers listed as `file:line`, at most 5); 2: usage error, not a git
work tree, a pattern matching no tracked file, or a hostile value.

- Not a reader: a workflow file's own definition of a skip. In `.github/workflows/<name>.yml|.yaml` (regular file,
  at most 1 MiB, parses with the audit's YAML reader) these lines are dropped: the value lines of `DOCS_PATHS` in the
  ROOT `env` (the template's position; block scalar body, block sequence items, or the key line of a single-line scalar
  or flow list), the value lines of `on.<event>.paths-ignore`, and full-line `# ci-audit-waive:` comments (whatever the
  reason). Without this the classifier list of the template, or a waiver reason that names a path, made that path
  `read` and the docs set could not be re-verified after a rollout. Everything else in a workflow stays a reader:
  `env` of a job, a step or a service (a step there may pass `$DOCS_PATHS` to a tool such as `npx markdownlint`),
  every line of a value that contains `${{` on any line, `on.<event>.paths`, a trailing waiver on a code line, ordinary comments,
  waiver-looking text inside a quoted value, and every other key.
  The key set is narrow on purpose: `ignore-file: .trivyignore` or `DOCS_INDEX: CHANGELOG.md` name a file an
  action or script reads, so a wider key match (CI-013 looks at `docs|ignore`) would under-report. Fail-safe: a
  file that is a symlink, over 1 MiB, not UTF-8 or not parseable drops nothing, and a line shared with another
  entry (`env: { DOCS_PATHS: a, X: b }`) is kept. A later real reader line of the same workflow still counts with its own line.
  Accepted limit: a root-level `DOCS_PATHS` that a step of another job reads through `$DOCS_PATHS` in a `run:` cannot
  be told apart from the classifier, so its value lines are dropped; the template's classifier is the intended consumer.
  Review a workflow that uses the value elsewhere by hand.
- `read` over-reports on purpose: any tracked non-Markdown file naming the path counts, even a JSON
  log that only mentions `CLAUDE.md`. That is the safe direction; the owner may then decide by hand.
- The first-segment forms over-report too: a quoted component such as `join(cwd, '.a1', 'runbooks')` makes
  every path below `.a1/` read. On the repo that motivated the spec, `.a1/phases/**` reads that way.
  Decide by hand for such a path, with the readers listed in the output.
- `unread` is necessary evidence, not proof. Not caught: a segment glued to other characters
  (`dir=content`), a path assembled from parts or built at run time, and `seg/name` for a file `seg/name.ext`.
  Review the candidate list before adding it.
- The two `git grep` runs cost what git costs per pattern (needles times tracked tree size); the module does not batch or index them.
- Candidate and reader names with control, bidi, zero-width or separator characters are printed with each such
  character as `\uXXXX` in text and JSON; the reader still counts.

## Enforcement

| Place | When | On exit 1 | On exit 2 |
|---|---|---|---|
| a1-new-project, bootstrap step 1h | after a missing workflow was rendered from the template, or an existing one found | stops Phase 1 until the finding is fixed or waived with a reason | stops Phase 1 (setup error) |
| a1-checklist, step 2b | every run in a repo | BLOCKER, no "ready to implement" verdict; warnings are listed | setup error, no ready verdict (fail-closed) |
| a1-pr-review, step 3.2a | PR draft, on the worktree | never blocks; the PR body gets a `## CI cost guard` section listing error and warn findings and the waived count, or "clean" | the section says the audit did not run |
| `.github/workflows/test.yml` | every CI run of a1-specforge | step fails | step fails |

Gate id `ci-audit` (`_shared/gates-registry.md`).

## Limits

- No branch protection visibility and no network: the audit reads files only.
- The YAML reader is a restricted subset; anything else is CI-000, never a silent pass.
- The rules find known cost patterns. A passing audit does not mean cheap CI.
- `unread` from `ci docs-paths` is necessary evidence, not proof (see above).
- The CI-003 check of the job's own `if` is presence-only: it looks for a read of `needs.<job>.outputs` of a job in `needs` and does not evaluate the expression, so `needs.changes.outputs.docs_only != 'true' || true` is not detected.
