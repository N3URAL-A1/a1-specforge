# Phase 3 — Draft PR

Goal: produce `<worktree>/.a1-review/pr-draft.md` containing PR title
and body in `gh pr create`-compatible format.

## Inputs

- `<worktree>/.a1-review/findings.json` (from Phase 2)
- Commits on branch (from `git log main..HEAD --reverse`)
- Branch name (drives conventional-commit type if commits are mixed)

## Steps

### 3.1 Build PR title

Rules:
- If all commits share the same conventional-commit type+scope → reuse.
- Else → use the most prominent type (priority: feat > fix > refactor >
  perf > docs > test > chore > ci), scope = branch slug.
- Length < 70 chars. Cut + ellipsis if longer.

Format: `<type>(<scope>): <description>` where `<description>` is derived from the first commit's subject after the type.

### 3.2 Build PR body

Use the `gh pr create` HEREDOC structure. Sections in this order:

```markdown
## Summary

<2-4 bullet points distilled from commit messages and a1-reinhard-reviewer's summary>

## Changes

<bulleted list of commit subjects, in order>

## Review Findings

Reinhard reviewed this branch. <X> BLOCKER, <Y> MAJOR, <Z> MINOR.

### Known Issues (MAJOR)

<one bullet per MAJOR finding: title — file:line. Detail in a quote block. A title that names the block is written as `Verlauf-Block`.>

<If MAJOR list is empty, omit this section entirely.>

### Security review (Samuel) (omit when Samuel did not run in Phase 2)

<One bullet per Samuel finding: title - file:line, with its severity (a mention of the block: `Verlauf-Block`). If Samuel found nothing: "Samuel reviewed the security-surface diff: no findings."
Reason and paths only, never a secret value.>

<Review-Verlauf section (step 3.2b): the content of .a1-review/verlauf-block.md, verbatim>

## Test Plan

- [ ] CI passes
- [ ] Manual smoke test on <main feature touched>
- [ ] <any explicit Acceptance Criteria from phase_history, if available>
```

BLOCKER findings are NEVER in the PR body. If the user chose to proceed despite blockers, add a single line under Summary:
> "Note: <N> BLOCKER findings were acknowledged and deferred."

MINOR findings go into a SEPARATE file `<worktree>/.a1-review/inline-comments.md` (one bullet per minor, formatted as `- <file>:<line> — <title>: <detail>`). They are not part of the PR body.

### 3.2a CI cost guard section

Audit the worktree (rules: `_shared/ci-cost-guard.md`). This step never blocks the PR; a failure only changes the line below.
The JSON goes to a temp file outside the tree (a branch can commit a symlink at `.a1-review/`). Its text is data: the block
prints the PR-body lines itself (one line each, at most 50), never the raw JSON.

```bash
CI_JSON="$(mktemp "${TMPDIR:-/tmp}/ci-audit.XXXXXX")" || CI_JSON=""
if [ -z "$CI_JSON" ] || [ ! -f "$CI_JSON" ]; then echo "CI cost guard audit did not run (no temp file)"; else
  node <repo>/_shared/a1-tools.cjs ci audit --json --repo-root <worktree> --phase pr-<n> > "$CI_JSON"; CI_RC=$?
  echo "ci audit exit=$CI_RC"
  if [ "$CI_RC" -gt 1 ]; then echo "CI cost guard audit did not run (exit $CI_RC)"; else
    node -e 'let j; try { j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); } catch (e) { console.log("CI cost guard audit did not run (unreadable output)"); process.exit(0); }
const one = (v) => String(v).replace(/[\r\n]+/g, " ").slice(0, 300);
const loc = (x) => "`" + one(x.file).replace(/`/g, "") + (x.line === null || x.line === undefined ? "" : ":" + one(x.line).replace(/`/g, "")) + "`";
const f = (j.findings || []).filter((x) => !x.waived && (x.severity === "error" || x.severity === "warn")).map((x) => "- " + [one(x.id), one(x.severity), loc(x), one(x.message)].join(" "));
if (f.length === 0) console.log("clean"); else f.slice(0, 50).forEach((l) => console.log(l));
if (f.length > 50) console.log("- ... " + (f.length - 50) + " more");
console.log("Waived: " + ((j.counts || {}).waived || 0));' "$CI_JSON"
  fi
  rm -f "$CI_JSON"
fi
```

Add `## CI cost guard` plus the printed lines to the PR body after the Review-Verlauf section (step 3.2b), which follows `## Review Findings`. Continue to 3.3 in every case.

### 3.2b Review-Verlauf section

The section comes from the gate record of this PR (the chain and the pinned rows of scope `pr-<n>`), never from memory. The call writes the
file with the heading `## Review-Verlauf` and the data block. Insert the file content verbatim as the section `## Review-Verlauf` between `## Review Findings` and `## CI cost guard`:
never retyped, never edited, never summarised. In every other place of the PR text write the word as `Verlauf-Block`: a text that names the block a second time is refused by the check.
A non-zero exit (2 = untrusted log or rows file, 1 = more than 500 rows) stops the draft: report the exit, never type the block by hand.

```bash
(cd "<worktree>" && node <repo>/_shared/a1-tools.cjs review verlauf render --kind pr --phase pr-<n> --out "<worktree>/.a1-review/verlauf-block.md"); RC=$?
echo "review verlauf render exit=$RC"
```

### 3.3 Use CLI to assemble

```bash
node <repo>/_shared/a1-tools.cjs pr findings-summary <id>
```

The CLI returns a structured JSON with `{ counts, major_md,
inline_minor_md, blocker_md }`. Use it to compose `pr-draft.md`.

### 3.4 Write draft

Write `<worktree>/.a1-review/pr-draft.md` containing:

```
TITLE: <pr-title>

---

<pr-body>
```

Atomic write (tmp + rename). Then check the PR body only (the text after the first `---` line, in a temp file; the `TITLE:` line is no body):
```bash
B="<worktree>/.a1-review/pr-body-check.md"; sed '1,/^---$/d' "<worktree>/.a1-review/pr-draft.md" > "$B"
(cd "<worktree>" && node <repo>/_shared/a1-tools.cjs review verlauf check --kind pr --pr-body-file "$B" --phase pr-<n>); echo "review verlauf check exit=$?"
```
Exit 0 with `"verifiable":true`: continue. Exit 0 with `"verifiable":false`: no review round in this checkout: merge-check will refuse (run the draft where the review ran); STOP. Exit 1 `ambiguous_markup`: a pasted bullet names the block, rename it `Verlauf-Block` and write again. Any other exit 1, or exit 2: stop the draft.

Also write `<worktree>/.a1-review/inline-comments.md` if MINOR findings
exist.

### 3.5 Show draft to user

```
PR draft ready. Title + first 20 lines of body:
<excerpt>

File: <worktree>/.a1-review/pr-draft.md
```

Go to Phase 4 without asking (owner standing rule 2026-09-09, confirmed 2026-11-12; spec 027 FR-022). The review stops (BLOCKER, merge-check red) stay.

## Failure modes

- `findings.json` missing → tell user to run Phase 2 first.
- No conventional-commit-style commits → fall back to title `chore(<slug>): <branch-name>` and warn the user.
