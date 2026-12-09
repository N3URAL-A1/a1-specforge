<!-- load: conditional trigger=review round -->
# Phase 2c: Fix round and round limit

Loaded by `02-review.md` 2.6b when `review round --kind pr` returns `state` `revise` (exit 0) or exit 1.
The count is cumulative per PR in the worktree's `pr-<n>` gate log (gate `review-round-limit`).

## Fix round (state `revise`)

The re-review is a **delta review**: the brief names the open BLOCKER and MAJOR findings of the previous round
and the fix range; Reinhard (and Samuel, when 2.2b ran) checks those findings and the fix diff only, not the
unchanged PR diff again. A new finding outside the fix diff is at most MINOR, marked `out-of-delta`. The rest of
2.6b (probes, callers of a changed predicate, class sweep) applies to the fix diff. Then record the round again.

## Round limit reached (exit 1)

Two review rounds without a clean result (`owner_decision`), or a round while that stop is open
(`owner_decision_pending`). Stop fixing. Ask the owner with AskUserQuestion (routable per `_shared/owner-question-routing.md`; one question, neutral header such
as "PR review"), naming the PR, the open findings in one line each and the round count:

1. **Simplify**: cut the change to its core, then one more round (count restarts).
2. **Split**: move the open part into a follow-up PR or spec.
3. **Accept**: merge with the open MAJORs under "Known Issues" in the PR body. A BLOCKER is never accepted; it is
   fixed or split off (`--decision accept` exits 2 `blocker_not_acceptable` while the last round has a BLOCKER).

Record the answer:

```bash
(cd "<worktree_path>" && node <repo>/_shared/a1-tools.cjs review round --kind pr --decision <simplify|split|accept> --phase pr-<n>); RC=$?
echo "review round decision exit=$RC"
```

No answer: no merge; report the open findings. Never record a decision the owner did not give.

The exit-1 line is a blocking `fail` in the `pr-<n>` gate log: a retro of this run names it, `{id: review-round-limit,
verdict: <verdict of the last review-round-limit log line>, caught: true}` (`retro validate` checks it).
