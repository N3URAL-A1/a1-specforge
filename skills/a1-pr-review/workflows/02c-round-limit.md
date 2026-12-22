<!-- load: conditional trigger=review round -->
# Phase 2c: Fix round and round limit

Loaded by `02-review.md` 2.6b when `review round --kind pr` returns `state` `revise` (exit 0) or exit 1 (`owner_decision`,
`owner_decision_pending`, `sweep_required`). The count is cumulative per PR in the worktree's `pr-<n>` gate log (gate `review-round-limit`).

## Fix round (state `revise`, or `sweep_required`)

Do these steps in this order. The class sweep is the gate: without it recorded, `review round` exits 1 `sweep_required` and no
re-review is spawned.

1. Fix every BLOCKER and MAJOR finding of the round; before each fix list the whole class (sibling forms, the same field or path in the diff and in the touched code).
2. Write the sweep file `.a1-review/sweep-<n>.json` (n = the round just reviewed) in the worktree: `entries` with one object per BLOCKER and MAJOR key (`key`, `class` as in `findings.json`, `fixed`, `instances`, `forms` as 1 to 20 short labels, `counter_tests` at least the number of forms, `probe` as ASCII text, never executed) and `fix_diff_rechecked: true`. A finding not fixed carries `key`, `class` and `fixed: false` only.
3. Record it with `review sweep --file` (call 1 below). Exit 2 names the rule and the keys: fix the file, call again.
4. Run `review sweep --check` (call 2 below) and continue only on exit 0 (`sweep_complete`); exit 1 means a sweep is still owed.
5. Spawn the delta re-review with the briefs below, then record the round again (2.6b).

```bash
(cd "<worktree_path>" && node <repo>/_shared/a1-tools.cjs review sweep --file sweep-<n>.json --kind pr --round <n> --phase pr-<n>); RC=$?
echo "review sweep exit=$RC"
```

```bash
(cd "<worktree_path>" && node <repo>/_shared/a1-tools.cjs review sweep --check --kind pr --phase pr-<n>); RC=$?
echo "review sweep --check exit=$RC"
```

The re-review is a **delta review**: the brief names the open BLOCKER and MAJOR findings of the previous round
and the fix range; Reinhard (and Samuel, when 2.2b ran) checks those findings and the fix diff only, not the
unchanged PR diff again. A new finding outside the fix diff is at most MINOR, marked `out-of-delta`. The rest of
2.6b (probes, callers of a changed predicate) applies to the fix diff. Each brief adds the sweep and one question:

- Brief to Reinhard: the sweep summary (counts and keys, the path of the sweep file `.a1-review/sweep-<n>.json`, no pasted text); re-run the class probe against the fix diff; answer "Did the fix itself create a new fail-open path?"; set `caused_by_fix` on every finding the previous fix caused.
- Brief to Samuel (only when 2.2b ran): the same sweep summary and sweep file path; re-run the class probe against the fix diff; answer "Did the fix itself create a new fail-open path?"; set `caused_by_fix` on every finding the previous fix caused.

## Round limit reached (exit 1)

Two review rounds without a clean result (`owner_decision`), or a round while that stop is open
(`owner_decision_pending`). Stop fixing. Ask the owner (one question) through `owner ask --class round-limit` with `--kind pr --scope pr-<n>`, run from the worktree
(command shape: `_shared/owner-question-routing.md` section `Round limit question`). On `route=dialog` ask with AskUserQuestion (neutral header such as "PR review"). Name the PR, the open findings in one line each and the round count
(the `--question` context of `owner ask` holds under 150 characters, a longer one is refused: summarize there, list in full in your message):

1. **Simplify**: cut the change to its core, then one more round (count restarts).
2. **Split**: move the open part into a follow-up PR or spec.
3. **Accept**: merge with the open MAJORs under "Known Issues" in the PR body. A BLOCKER is never accepted; it is
   fixed or split off (accept exits 2 `blocker_not_acceptable` while the last round has a BLOCKER).

Record the answer. With `route=oskar`: send the question, wait for the answer and call with its qid (do not call `owner verify` first, that uses the qid up).
`--transcript <path>` as in the routing doc. The decision is the verified label:

```bash
(cd "<worktree_path>" && node <repo>/_shared/a1-tools.cjs review round --kind pr --qid <qid> --transcript <path> --phase pr-<n>); RC=$?
echo "review round decision exit=$RC"
```

With `route=dialog` only (the call exits 2 `qid_required` while the orchestrator answers):

```bash
(cd "<worktree_path>" && node <repo>/_shared/a1-tools.cjs review round --kind pr --decision <simplify|split|accept> --dialog-unverified --phase pr-<n>); RC=$?
echo "review round decision exit=$RC"
```

A `dialog-unverified` decision is named as such, with the label, in the PR body (the Review-Verlauf block shows it; write it in prose as `Verlauf-Block`) and in the retro of this run.

No answer: no merge; report the open findings. Never record a decision the owner did not give.

The exit-1 line is a blocking `fail` in the `pr-<n>` gate log: a retro of this run names it, `{id: review-round-limit,
verdict: <verdict of the last review-round-limit log line>, caught: true}` (`retro validate` checks it).
