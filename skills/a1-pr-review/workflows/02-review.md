# Phase 2 — Review (a1-reinhard-reviewer sub-agent)

Goal: run a structured code review via `a1-reinhard-reviewer` (and `a1-samuel-security` when the diff has a security surface). Output:
`<worktree>/.a1-review/findings.json` with BLOCKER / MAJOR / MINOR
arrays.

## Inputs (from Phase 1)

- `repo_root` (the main checkout, NOT the worktree)
- `worktree_path` (the isolated checkout a1-reinhard-reviewer reads)
- `branch` (the feature branch)
- `phase_history` (last entry, used as scope hint)
- `caller_spec_id` (a1-new-feature hands over its spec id; any other caller: `none`). Read by 2.3d and by 05-merge.md.
- `issue_tags` (problems of the run that the caller or the owner names in chat as comma-separated tags a-z 0-9 _ -; default `none`). Read by 05-merge.md items 1 and 3; the orchestrator strips all newlines first.

## Steps

### 2.1 Compute diff range

Determine the base branch (default `main`; allow override if registry
entry has `base`). Then:

```bash
git -C "<worktree_path>" rev-parse --abbrev-ref HEAD
git -C "<worktree_path>" log --oneline main..HEAD
git -C "<worktree_path>" diff --stat main...HEAD
```

If `main..HEAD` is empty: BLOCKER, no commits to review. Abort.

### 2.1b Review evidence

Reinhard reviews one head sha once (spec 027 FR-019). Ask whether a `pass` is already recorded for the current head:

```bash
HEAD_SHA="$(env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE git -C "<worktree_path>" rev-parse HEAD)"; RC=$?
if [ "$RC" -ne 0 ]; then echo "STOP: rev-parse exit=$RC"; exit "$RC"; fi
echo "head_sha=$HEAD_SHA"
(cd "<worktree_path>" && node <repo>/_shared/a1-tools.cjs pr review-evidence --head "$HEAD_SHA" --phase pr-<n>); EV=$?
echo "review-evidence exit=$EV"
FH=""
if [ -d "<worktree_path>/.a1-review" ] && [ ! -L "<worktree_path>/.a1-review" ] \
   && [ -f "<worktree_path>/.a1-review/findings.json" ] && [ ! -L "<worktree_path>/.a1-review/findings.json" ] \
   && env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE git -C "<worktree_path>" ls-files -o -- .a1-review/findings.json | grep -qx '.a1-review/findings.json' \
   && ! env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE git -C "<worktree_path>" ls-files --error-unmatch -- ':(icase).a1-review/findings.json' >/dev/null 2>&1; then
  FH="$(node -e 'try{process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).head_sha||""))}catch(e){}' "<worktree_path>/.a1-review/findings.json")"
fi
if [ "$FH" = "$HEAD_SHA" ]; then echo "findings_head=match"; else echo "findings_head=stale-or-missing"; fi
```

The git calls of the block run with `env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE`, so an inherited repo-location variable cannot point them at another repository or index (the gate-log reader drops the same variables).

Note the printed `head_sha` value as `<head_sha>` for 2.3a and 2.4. Exit 0 **and** `findings_head=match` (the `findings.json` exists, `.a1-review` and the file are real (no symlink, no submodule), `git ls-files -o` lists the file as untracked, no case-insensitive spelling of it is tracked, and it carries this head's `head_sha`, written by 2.4; a PR branch can commit a findings file, a symlink or a submodule at `.a1-review`, so none of those ever counts): skip 2.2, 2.3e, 2.3f and 2.3a for this head (no check, no re-prompt), reuse the findings, and run 2.3d. Exit 0 with `findings_head=stale-or-missing` (a restart between 2.3a and 2.4, or a reset to an earlier reviewed head): the saved findings belong to another head, so go on to 2.2 and review this head again. 2.2b still runs; Samuel's spawn is not skipped by this. Exit 1: go on to 2.2 as today. Exit 2: STOP (usage).

### 2.2 Spawn a1-reinhard-reviewer via Agent tool

Run the 2.2b scope check FIRST (it only reads git, no spawn), then spawn Reinhard here and, when the surface is hit, Samuel in the same
turn, so both review in parallel.

Use the `Agent` tool with `subagent_type: "a1-specforge:a1-reinhard-reviewer"`. The brief MUST
include:

```
Worktree path: <worktree_path>
Branch: <branch>
Diff range: main...HEAD (run from worktree_path)
Last phase note: <last phase_history entry, if any>

Deliverable: review findings ONLY as a single JSON block at the end of
your response, fenced with ```json. Schema:

{
  "summary": "<one-paragraph English summary>",
  "blocker": [{"file": "...", "line": 42, "title": "...", "detail": "...", "evidence": "...", "class": "..."}],
  "major":   [{"file": "...", "line": 42, "title": "...", "detail": "..."}],
  "minor":   [{"file": "...", "line": 42, "title": "...", "detail": "..."}]
}

`evidence` and `class` are optional on every entry. `evidence`: the cited lines copied verbatim from the file at head (1-20 lines,
starting within 3 lines of `line`). `class`: the field or path class of the finding (at most 80 characters).
Every BLOCKER needs `evidence`; an unverifiable BLOCKER is sent back to you once.

Dispositions changed between base and head (step 2.3b): <list of fingerprints, or none>.

Focus areas: security, immutability, multi-tenant correctness, error
handling, input validation. Use the project's CLAUDE.md and rules as the
review baseline.
```

The spawn of a1-reinhard-reviewer is issued together with the 2.2b one; wait for the responses of both in 2.3.

### 2.2b Security-surface check -> a1-samuel-security

Reinhard (2.2) reviews every PR. This step adds a second reviewer when the diff touches a security surface. The detector is the
code `xprov scope` (`_shared/lib/xprov-scope.cjs`); it reads git only and sends nothing to a third party. Remote base sha:
`gh pr view <n> --json baseRefOid`.

This call is the registered gate `pr-security-surface` (spec 027 FR-033): the facade hook appends one line to `.a1/phases/pr-<n>/gate-log.jsonl` of the worktree, so the call runs inside the worktree (`cd`) and carries `--phase pr-<n>`.

```bash
git -C "<worktree_path>" fetch origin
BASE_SHA="$(gh pr view <n> --json baseRefOid --jq .baseRefOid)"; RC=$?
if [ "$RC" -ne 0 ]; then echo "STOP: gh pr view exit=$RC"; exit "$RC"; fi
SURF="$(cd "<worktree_path>" && node <repo>/_shared/a1-tools.cjs xprov scope --repo "<worktree_path>" --base "$BASE_SHA" --head HEAD --phase pr-<n>)"; RC=$?
if [ "$RC" -ne 0 ]; then echo "STOP: xprov scope exit=$RC"; exit "$RC"; fi
node -e 'console.log("security_surface=" + JSON.parse(process.argv[1]).security_surface)' "$SURF"
```

Read the JSON field `security_surface`:

- `true`: spawn the `Agent` tool with `subagent_type: "a1-specforge:a1-samuel-security"` and no `name` (the model comes from the agent
  frontmatter). Start it in the same turn as the 2.2 spawn so both review in parallel. Brief: worktree path, branch, diff range
  `<BASE_SHA>...HEAD` (run from the worktree), the `matched` paths of the scope output, and "return one JSON block at the end of your
  response, fenced with ```json, with the arrays `blocker`, `major`, `minor`; each entry `{file, line, title, detail}` plus the optional
  `evidence` (the cited lines verbatim at head, 1-20 lines; for a CVE the lockfile or manifest line, the CVE id stays in `detail`) and
  `class` (at most 80 characters). Every BLOCKER needs `evidence`. Add a one-paragraph `summary`".
  Parse the fenced block like 2.3 once the response is in. STOP when the Samuel spawn fails or the response holds no JSON block:
  print `STOP: samuel review missing (spawn failed or no JSON block), no merge`, report it to the user, and do not go to Phase 3 or 5.
  A silent skip is not allowed: the detector fired.
- `false`: no Samuel spawn, unless the PR closes a security finding, deletes data/branches/refs, changes a sandbox or
  permission rule, or changes a validator of untrusted input (the detector matches paths only). Then spawn Samuel as in
  `true` with the reason instead of `matched` paths, and note `security surface: by judgement` for the PR body.
  Otherwise Reinhard-only. Note `security surface: none` for the PR body (03-draft omits the Samuel section).

An intent run (headless child) that cannot spawn the agent takes the STOP branch.

### 2.3 Extract JSON block

Parse the fenced ```json block from a1-reinhard-reviewer's response (and, in 2.2b, from Samuel's). If parsing
fails, tell the user and re-prompt a1-reinhard-reviewer with a stricter
"JSON only, no prose" directive (max one retry).

Write each parsed block, unchanged, to `<worktree_path>/.a1-review/input-<source>-<head_sha>.json` (`<source>` is `reinhard` or `samuel`;
`.a1-review` must be a real directory, never a symlink). A block of an earlier head is never read: the head is in the file name.

### 2.3e Check BLOCKER evidence (gate pr-blocker-evidence)

`pr findings --check` validates each block and checks every BLOCKER (file, line and quoted `evidence`) against the git objects of
the worktree. It reads git only. `<head_sha>` and `<BASE_SHA>` are substituted literally, as in 2.3a and 2.2b. `<samuel_args>` is
`--samuel "<worktree_path>/.a1-review/input-samuel-<head_sha>.json"` when 2.2b spawned Samuel for this head, else empty. `<previous_args>` is empty until 2.3f
replaced a block; then it is `--previous-<source> "<worktree_path>/.a1-review/input-<source>-<head_sha>.prev.json"` for each replaced source. Every input file sits directly in `<worktree_path>/.a1-review`.

```bash
(cd "<worktree_path>" && node <repo>/_shared/a1-tools.cjs pr findings --check --worktree "<worktree_path>" --head <head_sha> --base <BASE_SHA> --reinhard "<worktree_path>/.a1-review/input-reinhard-<head_sha>.json" <samuel_args> <previous_args> --phase pr-<n>); RC=$?
echo "pr findings --check exit=$RC"
case "$RC" in
  0) echo "all BLOCKERs verified: go to 2.3a" ;;
  1) echo "read status in the JSON above: invalid -> 2.3 retry, unverified -> 2.3f (when not yet sent for this head), else 2.3a" ;;
  *) echo "STOP: pr findings --check exit=$RC (usage, hostile input file, head moved, git failure)"; exit "$RC" ;;
esac
```

- Exit 1, `status: "invalid"`: `reasons[]` names source, array, index and field. Send the 2.3 "JSON only" retry to that reviewer (max one), overwrite its input file with the new block, run 2.3e again.
  When 2.3f already ran (a `.prev.json` of that source exists) and the replacement is still invalid after the one 2.3 retry, RESTORE the previous block (copy `.prev.json` over the input file); 2.6 reports it.
- Exit 1, `status: "unverified"`: `unverified_list[]` names each BLOCKER with its reasons. Go to 2.3f when not yet sent for this head, else to 2.3a.

The check is advisory. No automatic step removes, lowers, accepts or waives a BLOCKER. An unverified BLOCKER blocks like any other.

### 2.3f Re-prompt the reporting reviewer

Runs only when 2.3e reported `status: "unverified"`. Each reporting reviewer (Reinhard, Samuel) is re-prompted at most once per reviewer per head sha, and only about
the unverified BLOCKERs of his own block. Resume the agent of the 2.2 or 2.2b spawn by its agent id via `SendMessage` (`_shared/spawn-policy.md` S1); no new spawn.
Send exactly this template, filled from `unverified_list[]` (`<title>` and `<file>` with newlines and backticks removed, cut to 200 characters):

```text
Evidence check on your review of <head_sha>. These BLOCKERs of your block failed the check against the files at head:
- <title> (<file>:<line>): <reasons>
Answer with one full replacement JSON block (same schema, fenced with ```json, JSON only). For each BLOCKER above it holds one of:
corrected (fixed file, line and verbatim evidence), kept (unchanged, you re-checked it), withdrawn (removed), or lower severity (moved to major or minor).
Every entry not listed above stays exactly as in your previous block.
```

Before the replacement overwrites the input file, copy that file to `input-<source>-<head_sha>.prev.json` (the previous block). Then overwrite the input file with the replacement
and run 2.3e once more with `<previous_args>` set (`--previous-<source>`); 2.4 takes the same `<previous_args>`. The command compares the two blocks: `dropped_blockers[]`
lists a verified BLOCKER the replacement lost (`--write` restores it into `findings.json` with `restored: true`), `withdrawn_blockers[]` an unverified one the reviewer withdrew (reported only).
A replacement that stays invalid after the one 2.3 retry: RESTORE the `.prev.json` over the input file (2.3e). No second re-prompt for the same head: 2.3e then goes to 2.3a with the BLOCKER still
`verification: "unverified"`, and 2.6 lists it. Only the reviewer who raised a BLOCKER can withdraw or lower it, in his replacement block. A reviewer that cannot be resumed is not replaced: his block stays as it is and 2.6 reports it.

### 2.3a Record the verdict

After 2.3e (and 2.3f when it ran) settled, record one verdict for this head (the registered gate `pr-reinhard`). `<head_sha>` is the value 2.1b printed, substituted by the orchestrator like `<BASE_SHA>` in 2.2b; it is never a shell variable, because 2.1b ran in an earlier Bash call. The verdict is `fail` when the final `blocker` array of Reinhard's block (his replacement block when he sent one; an unverified BLOCKER stays in it) is non-empty or the last 2.3e run reported a `dropped_blockers[]` entry with `source: "reinhard"`, else `pass`.

```bash
(cd "<worktree_path>" && node <repo>/_shared/a1-tools.cjs pr review-record --head <head_sha> --verdict <pass|fail> --phase pr-<n>); RC=$?
echo "review-record exit=$RC"
```

Exit 2: STOP (the head moved since 2.1b: re-run 2.1b and 2.2). Exit 1 is the recorded fail and does not stop here (the BLOCKER flow of 2.6 applies).

### 2.3b Disposition review (spec 017, FR-025)

Reinhard reviews every disposition added or changed in the diff: `git -C "<worktree_path>" diff main...HEAD -- .a1/dispositions.json`
(list the fingerprints for the 2.2 brief before spawning). Each gets a verdict: `upheld` (the reason justifies it) or
`overturned` (the reason does not justify it, or the finding is real). Record each one. `disposition` takes no `--phase`.
An entry that carries `retired_at` (merge check: `retired_dispositions[]`) gets no verdict and no `disposition review`
(the command refuses it with `error: retired`); Reinhard reads only the retire reason and flags a retire that hides a real finding.
No changed disposition: nothing to record, go to 2.4.

```bash
node <repo>/_shared/a1-tools.cjs disposition review <fingerprint> --verdict <upheld|overturned> --reason "<why>" --by a1-reinhard-reviewer; RC=$?
if [ "$RC" -ne 0 ]; then echo "STOP: disposition review exit=$RC"; exit "$RC"; fi
```

After the last verdict, commit and push the file, then run the merge check again (`workflows/05-merge.md` 5.3): it reads verdicts from
the committed `HEAD` only and refuses `dispositions_uncommitted`. Use `--by a1-reinhard-reviewer` on every review; the author of an entry never
reviews it (`disposition_self_reviewed`). Push once per review round (`_shared/push-cadence.md` P1).

```bash
git commit -m "chore(review): disposition verdicts for pr <n>" -- .a1/dispositions.json; RC=$?
if [ "$RC" -ne 0 ]; then echo "STOP: commit of .a1/dispositions.json exit=$RC"; exit "$RC"; fi
git push; RC=$?
if [ "$RC" -ne 0 ]; then echo "STOP: push exit=$RC"; exit "$RC"; fi
```

An `overturned` verdict is a MAJOR finding in `findings.json` (title `disposition overturned: <fingerprint>`) and blocks the
merge check of `workflows/05-merge.md` until the finding is fixed.

### 2.3c Workflow lint (`workflow-pipeline-exit`)

The linter reads the `skills/*/workflows/*.md` of the a1-tools installation, so this step guards a PR that changes those files:
a fenced bash block must not test a pipeline's status where `$?` reads the last command instead of the parser.

```bash
node <repo>/_shared/a1-tools.cjs workflow lint --phase pr-<n>; RC=$?
if [ "$RC" -ne 0 ]; then echo "STOP: workflow lint exit=$RC, findings[] on stdout"; exit "$RC"; fi
```

Exit 1 is a MAJOR finding in `findings.json` until the block is fixed.

### 2.3d Lifecycle stages

Runs after a 2.3a exit 0 (`pass`) **and** after a 2.1b exit 0 (the same-head skip path). Never after a recorded `fail`. Only when the caller handed over a `caller_spec_id` that holds a `code_scope` reservation does it advance `review` and then `verify`; each target is skipped when the current stage is at or past it, so a fix round or a restart never tries a backward move.

```bash
{ IFS= read -r PHASE; if IFS= read -r EXTRA; then echo "STOP: bad spec id (more than one line)"; exit 2; fi; } <<'A1_PHASE_EOF'
<caller_spec_id>
A1_PHASE_EOF
case "$PHASE" in ""|none|"<"*) echo "SKIP: lifecycle stages, no caller spec id"; exit 0 ;; esac
case "$PHASE" in [!A-Za-z0-9_]*|*[!A-Za-z0-9._-]*) echo "STOP: bad spec id"; exit 2 ;; esac
SCOPES="$(cd "<repo_root>" && node <repo>/_shared/a1-tools.cjs code-scope list)"; RC=$?
if [ "$RC" -ne 0 ]; then echo "STOP: code-scope list exit=$RC"; exit "$RC"; fi
NEED="$(node -e 'const d=JSON.parse(process.argv[1]);const r=(d.reservations||[]).find((x)=>x.by===process.argv[2]);const O=["started","complete","review","verify","merge","origin-cleanup","done"];let p=-1;try{const m=require("fs").readFileSync(process.argv[3],"utf8").split("\n  - id: "+process.argv[2]+"\n")[1];const s=m&&/\n? *stage: (\S+)/.exec(m.split("\n  - ")[0]);if(s)p=O.indexOf(s[1])}catch(e){}const i=r?Math.max(O.indexOf(r.stage),p):-1;console.log(i<0?"none":(["review","verify"].filter((t)=>O.indexOf(t)>i).join(" ")||"none"))' "$SCOPES" "$PHASE" "<repo_root>/docs/product/ROADMAP.md")"; RC=$?
if [ "$RC" -ne 0 ]; then echo "STOP: stage lookup exit=$RC"; exit "$RC"; fi
for S in $NEED; do [ "$S" = none ] && break; if grep -qxF "  - id: $PHASE" "<repo_root>/docs/product/ROADMAP.md" 2>/dev/null; then SC=(product stage --dir "<repo_root>/docs/product"); else SC=(code-scope stage); fi; (cd "<repo_root>" && node <repo>/_shared/a1-tools.cjs "${SC[@]}" --by "$PHASE" --set "$S"); RC=$?; if [ "$RC" -ne 0 ]; then echo "STOP: ${SC[*]} $S exit=$RC"; exit "$RC"; fi; done
```

The block reads `caller_spec_id` through a quoted heredoc (`A1_PHASE_EOF`), as `02-execute.md` does for the phase name: single quotes
would let a value holding a quote (`x'$(...)'`) run at the assignment. The orchestrator strips all newlines from the id and checks it
against `^[A-Za-z0-9_][A-Za-z0-9._-]*$` before it substitutes it; the block repeats that check (`none` and an unreplaced `<...>` are a
SKIP, decided first; anything else that fails the check is `STOP: bad spec id`, exit 2).

Without a reservation (a1-execute phase, a1-fix, a standalone review) the block prints SKIP or runs no stage call. When the block ran a stage call and `.a1/reservations.json` is tracked and differs from HEAD (or `product stage` changed docs/product), commit them together on the primary checkout's `main` at once and push with this session step (`_shared/push-cadence.md` P3, "committed immediately, so the tree is never dirty"); `feature close`'s `reservations_commit_pending` covers only its own later changes.

### 2.4 Persist findings

`pr findings --write` validates, checks and merges the final blocks of both reviewers (the input files of 2.3, replaced by 2.3f when it ran) and writes ONE
`<worktree_path>/.a1-review/findings.json` atomically (`schema_version: 2`, `head_sha`, the three arrays, `source_counts`, `merged_count`). It runs after 2.3a.

```bash
(cd "<worktree_path>" && node <repo>/_shared/a1-tools.cjs pr findings --write --worktree "<worktree_path>" --head <head_sha> --base <BASE_SHA> --reinhard "<worktree_path>/.a1-review/input-reinhard-<head_sha>.json" <samuel_args> <previous_args>); RC=$?
echo "pr findings --write exit=$RC"
if [ "$RC" -ne 0 ]; then echo "STOP: pr findings --write exit=$RC"; exit "$RC"; fi
```

Exit 0: written (also with unverified BLOCKERs). Exit 1 or 2: STOP, nothing was written (exit 2 after a moved head: re-run 2.1b and 2.2). 2.1b reuses the file only when its `head_sha` equals the current head.
Every finding carries a `source` field: `"reinhard"` or `"samuel"`; findings of the two reviewers that cite the same file and the same line or quoted code are merged into one entry
with `"source": "reinhard+samuel"` at the stricter severity, both originals kept in `merged_from`. A BLOCKER is never dropped or lowered by the merge. What must be fixed before the merge: `workflows/05-merge.md`.

### 2.5 Update registry status

```bash
node <repo>/_shared/a1-tools.cjs pr mark-status <id> reviewed
```

### 2.6 Report to user

Show counts per source from `source_counts` of `findings.json`: "Reinhard reviewed: X BLOCKER, Y MAJOR, Z MINOR." (add "Samuel reviewed: ..." when 2.2b ran), then `merged_count` ("N findings cited by both reviewers were merged").
Name each BLOCKER that stayed unverified (title, file:line, reasons); `pr findings-summary --worktree-path <worktree_path>` shows `unverified_blocker_count` and the lines. Then name what the 2.4 output lists, without judging it yourself: each `dropped_blockers[]` entry (restored into `findings.json`) and each `withdrawn_blockers[]` entry. Then:

- If BLOCKER count > 0: list each BLOCKER (title + file:line), unverified ones included. Ask
  the user explicitly:
  > "There are BLOCKERs. Draft the PR anyway (Phase 3), or fix them
  > in the worktree first?"

  - Answer "anyway" / "continue" → Phase 3.
  - Answer "fix first" / "stop" → exit skill. User edits worktree, re-
    runs Phase 2 later.

- If only MAJOR/MINOR or zero findings: proceed to Phase 3 automatically.

### 2.6b Fix rounds

**Round record (gate `review-round-limit`)** after every review round, with both reviewers' counts (a pr round passes only with 0 BLOCKER and 0 MAJOR; the count is cumulative per PR). The counts are those of the written `findings.json`: an unverified BLOCKER counts as a BLOCKER:
```bash
(cd "<worktree_path>" && node <repo>/_shared/a1-tools.cjs review round --kind pr --findings <head_sha> --phase pr-<n>); RC=$?  # only for a chain that already holds counts-only rounds: review round --kind pr --blockers <blockers> --majors <majors> --minors <minors> --phase pr-<n>
echo "review round exit=$RC"
```
Exit 0 `proceed`: go on to 2.6 / Phase 3. Exit 0 `revise` or exit 1: load `02c-round-limit.md` (delta re-review, owner decision); exit 2: fix the call or the gate log.

Every fix commit for a BLOCKER or MAJOR gets a re-review of the fix diff (spawn as in 2.2, range = fix commits) that
re-runs every probe and red-before test of the earlier rounds against the new head, and checks every caller of a changed
shared predicate, not only the path of the finding. A fix the reviewer suggested is tested like any other fix.
A fix commit makes a new head, so 2.1b exits 1 and Reinhard runs again.
An empty fix hand-back or a "flaky / pre-existing" claim: Gate 0 in `a1-new-feature/workflows/05-implement.md` applies first.
Before fixing a finding, list its whole class and fix the class, not the instance: the class sweep step of `02c-round-limit.md` is a gate.
Second round on the same symptom: stop patching; the author writes down the state model (which value each path or view
holds, and when it changes), the reviewer checks the model, then one fix replaces the patches. If the symptom is a spec question, take it to the spec owner instead.

## Failure modes

- Reinhard returns no JSON → one retry, then escalate to user.
- A BLOCKER is still unverified after 2.3f → the rule of 2.3e applies (2.3a `fail`, 2.6 lists it).
- Reinhard times out → tell user, do not change registry status.
- Empty diff → BLOCKER, halt.
- `xprov scope` fails (exit non-zero) or the Samuel review is missing after a surface hit -> STOP, no merge (2.2b).
