# Phase 3 — Exit (Cleanup / Handoff)

**Goal:** End the lifecycle of an active worktree. Three modes:

| Mode | Worktree | Branch | Registry status |
|---|---|---|---|
| `keep` | removed | kept | `cleaned` |
| `discard` | removed | deleted | `cleaned` |
| `handoff` | kept | kept | `handoff` |

**Sub-agent:** none.

## Step 1 — Identify the worktree

The user can name the worktree by `id`, by `slug`, or implicitly ("the
worktree we just made" → take the most recent `active`
entry).

If ambiguous, list candidates:

```bash
node <repo>/_shared/a1-tools.cjs worktree list --status=active
```

Ask the user:

> "Which worktree should be ended? Active: `<id-1>` (`<slug-1>`),
> `<id-2>` (`<slug-2>`), ..."

## Step 2 — Determine the mode

If the user did not specify, ask:

> "How should I end the worktree?
> - `keep` — worktree removed, branch kept for later use
> - `discard` — worktree gone, branch deleted (only if no unmerged commits)
> - `handoff` — worktree stays, marked for `a1-pr-review`"

## Step 3 — Status snapshot before action

```bash
node <repo>/_shared/a1-tools.cjs worktree status <id>
```

Show the user:

- `commit_count` — number of commits since base branch
- `has_uncommitted` — uncommitted changes still present?
- `branch_ahead` — number of commits ahead of base

If `has_uncommitted=true`:

> "Warning: The worktree still has uncommitted changes. With `discard` they
> will be lost. With `keep` and `handoff` the worktree content is preserved —
> would you like to commit first?"

For `keep` and `discard`, also list `ls <path>/.a1/phases/*/gate-log.jsonl <path>/.a1-review 2>/dev/null`.
Gate logs and review state are never committed and go with the worktree: if a retro that reads them
is not written yet, stop and write it first.

## Step 4 — Run exit

```bash
node <repo>/_shared/a1-tools.cjs worktree exit <id> --mode <keep|discard|handoff>
```

The CLI:

- `keep`: `git worktree remove <path>`, leave branch alone. Registry → `cleaned`.
- `discard`: refuse if `branch_ahead > 0` unless `--force-discard` or the branch content is already on
  `origin/<base>` (squash-merged, Step 4). Else
  `git worktree remove <path>` + `git branch -D <branch>`. Registry → `cleaned`.
- `handoff`: leave both worktree and branch alone. Registry → `handoff`.
  Sets `agent_brief: null` so a1-pr-review can pick it up.

JSON on success:

```json
{
  "id": "...",
  "exit_mode": "keep",
  "status": "cleaned",
  "removed": true,
  "branch_kept": true
}
```

Exit 0 on success, 1 on user/usage error (e.g. discard with unmerged commits
and no `--force-discard`), 2 on internal error.

**After a squash merge (owner decision 2026-11-04, evolve run 9; mechanical since evolve run 10):** a squash leaves the
feature commits unmerged by SHA, so `rev-list <base>..<branch>` stays above 0. The CLI therefore checks the content
itself: after `git fetch origin <base>` it runs `git merge-tree --write-tree origin/<base> <branch>`. When the merged
tree equals the tree of `origin/<base>`, the branch adds nothing (also after the base moved on with unrelated commits),
and when the worktree is clean (`git status --porcelain` empty), a plain `discard` succeeds and deletes the branch with `-D`.
A merge conflict, a differing tree (real unmerged change, or a base that dropped part of the feature), a dirty
worktree, a detached HEAD or a rebase/merge in progress, or a missing `origin/<base>` still refuse with exit 1, naming the reason. The clean check counts untracked files whatever `status.showUntrackedFiles` says. The exit deletes ignored files too (local `.env`, `.a1-review/`, gate logs), so retros and gate-log backups happen before it. Measured on git 2.50.1 (`--write-tree` needs >= 2.38).

The PR-merged condition stays with the caller:

1. The PR is merged: `gh pr view <n> --json state,mergedAt` shows MERGED.
2. Run `worktree exit <id> --mode discard` WITHOUT `--force-discard`. Exit 0 means the content is on the base and the tree was clean.

Exit 0 after a merged PR: Step 4.5 deletes the remote branch through `pr branch-delete` WITHOUT asking (owner decision, same day).
Exit 1 (refused): the unmerged-commits hard rule below applies in full (confirmation required before
`--force-discard`, which also deletes modified and untracked files via `worktree remove --force`).

## Step 4.5 — Origin cleanup (remote branch deletion, `discard`/`handoff`→merged only)

This is the third leg of "Origin cleanup" alongside local `git branch -D` and
`git worktree remove` (see FR-012 in the roadmap-gate-parallel-features spec):
a feature's lifecycle is not fully torn down until its **remote** branch is
also gone, not just the local one.

Run this step only for `discard` (after Step 4 succeeds) or when the user
explicitly asks to finish origin cleanup for a branch that has already been
merged to `main` (e.g. after `a1-new-feature` Phase 6 merges and the worktree
is being torn down). Never run it for plain `keep` or an unmerged `handoff` —
those modes intentionally preserve the branch.

One call deletes the remote branch: the helper `pr branch-delete` (spec 059 FR-026, FR-032), the only delete path of a skill. It proves with GitHub
that the PR is MERGED and from this repository, refuses the base and the default branch, reads the branch tip and deletes with a lease on the merged head.
No question comes first at all (this step never asks), and an already gone branch is a success, so no existence check comes first either. `<project_root>` here is the `repo_root` of this registry entry, as `worktree status <id>` prints it (Step 3; it still prints after exit), never the current directory and never the a1-specforge install:

```bash
node <repo>/_shared/a1-tools.cjs pr branch-delete --pr <n> --project <project_root>
```

`<n>` is the merged PR of the branch. Read the exit code and the one JSON line (enums only):

- Exit 0, `deleted` or `already_gone`: success. Report it.
- Exit 1, reason `fork` or `branch_moved`: the branch stays on the remote (a fork head, or new commits after the merge). Report it; do not retry and do not force.
- Exit 2, `delete_failed`: the outcome is unknown (the delete call failed, or GitHub still shows the branch). Look at the remote before a retry; do not fall back to a hand-made delete.
- Any other exit 1 (`not_merged`, `merge_unproven`, `protected_branch`) or exit 2 (`repo_invalid`, `gh_failed`, ...): nothing was deleted. Report the reason; do not retry silently and do not fall back to a hand-made delete.
- Exit 77: an intent child never deletes a remote branch (owner-side only). Report that and stop.

No merged PR (the branch was never merged, or `<n>` is unknown): this step does not delete. Say that `origin/<branch>` may still exist and was left,
and that the user can delete it by hand or open a PR for the new commits.

## Step 5 — Confirm to user

- `keep`: > "Worktree removed. Branch `<branch>` is kept."
- `discard` (origin cleanup ran): > "Worktree, local branch, and remote
  branch `origin/<branch>` are all gone." (or, if the remote was already
  gone / left on the remote (fork, branch_moved, no merged PR): "Worktree and local branch `<branch>` are gone.
  Remote branch `origin/<branch>` was already deleted." / "... is left on the remote; the user can delete it by hand.")
- `handoff`: > "Worktree stays at `<path>`. Status `handoff` — ready for
  `a1-pr-review`."

## Hard rules

- Never run `git worktree remove --force` without user confirmation (the CLI does it only under `--force-discard`; a squash-merged clean branch needs neither).
- `discard` with unmerged commits requires `--force-discard` AND explicit
  user confirmation. Default: refuse and suggest `handoff` instead.
  Exception: a merged PR whose plain `discard` passed (the CLI checked content on
  `origin/<base>` and a clean tree, Step 4) needs no `--force-discard` and no confirmation.
  `--force-discard` would delete uncommitted work.
- Never delete a branch outside the CLI (local). A remote branch goes only through `pr branch-delete` (Step 4.5), after a merged PR.
  Registry must stay consistent.
- Never delete a remote branch by a raw git or `gh api` call, and never one without a merged PR. `already_gone` is a success, never
  an error to retry or force through.
- After `handoff`, this skill is done. Do not call `a1-pr-review` directly —
  inform the user and let them invoke it.

## Retro (mandatory, every run)

Write one retro entry exactly as defined in `_shared/retro-template.md`
(entry format + write target: learning store only),
with skill = `a1-worktree`.

- task wording: <short description, e.g. "worktree for auth-rework, exit handoff">
- issue tags: [<relevant tags, e.g. prepare-blocker, dirty-tree, branch-collision, handoff-clean>]

