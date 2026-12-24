<!-- load: conditional trigger=review round -->
# Phase 4c: Revision round and round limit

Loaded by `04-audit.md` when `review round` returns `state` `revise` (exit 0) or exit 1. The round
count is cumulative per phase (phase gate log, gate `review-round-limit`): a new a1-plan invocation or
a "revision N" does not reset it.

## Snapshot (before every revision)

Runs before Pablo revises, after a `revise` round and after a simplify or split decision alike, so the
delta re-audit always diffs against the round that just failed and names its findings:

```bash
mkdir -p .a1/phases/<phase_name>/rounds; RC=$?
if [ $RC -ne 0 ]; then echo "STOP: cannot create the rounds directory"; exit $RC; fi
N=1; while [ -e ".a1/phases/<phase_name>/rounds/AUDIT-$N.md" ]; do N=$((N+1)); done
cp .a1/phases/<phase_name>/PLAN.md ".a1/phases/<phase_name>/rounds/PLAN-$N.md" && cp .a1/phases/<phase_name>/AUDIT.md ".a1/phases/<phase_name>/rounds/AUDIT-$N.md"; RC=$?
if [ $RC -ne 0 ]; then echo "STOP: snapshot of round $N failed"; exit $RC; fi
echo "round snapshot N=$N"
```

## Revision round (state `revise`)
- Inform user: "Plan has <N> blocker(s):" and list each BLOCKER finding in one line.
- Run the Snapshot step, then route back to Phase 3 (revision mode).
- After Pablo returned and lane-split and depth-check passed, Adam re-audits with the RE-AUDIT
  prompt below (`<N>` from the snapshot), then the next `review round` call decides.

## Round limit reached (exit 1)
`review round` exited 1: two audit rounds without a pass since the last pass or owner decision.
Stop revising. Ask the owner (one question) through `owner ask --class round-limit` with `--kind plan --scope <phase_name>`
(command shape: `_shared/owner-question-routing.md` section `Round limit question`). On `route=dialog` ask with AskUserQuestion (header neutral, e.g. "Plan audit"). Name the phase, the open BLOCKERs in one line each, the round count, and `split_candidate` when set
(the `--question` context of `owner ask` holds under 150 characters, a longer one is refused: summarize there, list in full in your message):

1. **Simplify**: cut the plan to the spec's ACs; the open BLOCKERs guide the cut.
2. **Split**: move part of the scope into a follow-up phase (recommended when `split_candidate` is true).
3. **Accept**: continue with the open findings as Known Issues in PLAN.md (the owner carries the risk).

Record the answer, then act on it (simplify/split: the count restarts at 0; run the Snapshot step, then
revise and re-audit as in "Revision round"; accept: Pablo writes the open findings under `## Known Issues`, no re-audit):

With `route=oskar`: send the question, wait for the answer and call with its qid (do not call `owner verify` first, that uses the qid up;
`--transcript <path>` as in the routing doc). The decision is the verified label:

```bash
node <repo>/_shared/a1-tools.cjs review round --kind plan --qid <qid> --transcript <path> --phase <phase_name>; RC=$?
echo "review round decision exit=$RC"
```

With `route=dialog` only (the call exits 2 `qid_required` while the orchestrator answers):

```bash
node <repo>/_shared/a1-tools.cjs review round --kind plan --decision <simplify|split|accept> --dialog-unverified --phase <phase_name>; RC=$?
echo "review round decision exit=$RC"
```

A `dialog-unverified` decision is named as such, with the label, in the plan audit summary and in the retro of this run.

No answer: keep the status unchanged, record `revision-limit-reached` and end the run with the open
findings listed. Never record a decision the owner did not give.

Intent child (`review round` exit 77, headless): no count is kept. The second FAIL audit of this run is the
round limit; report the open findings and end with `revision-limit-reached` (no AskUserQuestion, no decision call).

---

## Re-audit prompt (delta only)

The re-audit checks the previous findings and the changed sections, never the whole plan again. `<N>` is the round number of the snapshot taken in
the Snapshot step above:

```
Re-audit this PLAN.md. Mode: RE-AUDIT (delta). Write AUDIT.md.

<files_to_read>
- .a1/phases/<phase_name>/PLAN.md
- .a1/phases/<phase_name>/rounds/AUDIT-<N>.md (previous findings)
- <spec_path> (if provided)
</files_to_read>

**Plan diff:** `diff -u .a1/phases/<phase_name>/rounds/PLAN-<N>.md .a1/phases/<phase_name>/PLAN.md`.
Check every previous BLOCKER and MAJOR (resolved / open) and audit only the changed hunks.
**Output path:** .a1/phases/<phase_name>/AUDIT.md
```
