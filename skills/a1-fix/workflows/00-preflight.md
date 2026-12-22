# Phase 00 — Pre-Flight

Run this before Phase 01 (Report) on every new bug. Four checks in sequence
plus a non-blocking scope-overlap check.
Total time: ~30 seconds. Do not skip.

## Check 1 — Integrity Check

Compare agent and skill files with this host's lock (the check writes nothing):

```bash
node <repo>/_shared/a1-tools.cjs fix integrity-check --phase fix-<bug-slug>
```

Exit 0: proceed, and show the user every entry of `agent_refreshes`. Continue only after a plain check with exit 0.
Exit 1 (changed, added, removed, unreadable or no baseline) or exit 2 (unusable lock or audit file, refused
refresh): **STOP**, show the lists or `reason`, write nothing.
Exception, exit 1 only: one changed entry whose cause is known may be refreshed with
`fix integrity-check --refresh <entry key> --reason "<cause>" --phase fix-<bug-slug>`,
never for a file this run changed. It ends with exit 3 (recorded); run the plain check again. Send `notify.message`
unchanged: route `oskar` with SendMessage; route `report`, or a failed send, in the final report to the owner.
The first baseline and a mass approval (`--refresh-all`) are an owner action, in a terminal:
`node <repo>/_shared/a1-tools.cjs fix integrity-check --refresh-all --reason "<why>"`.

## Check 2 — Bug Patterns Lookup

Load project-specific patterns into context for Falk:

```bash
# Learning store: defaults to repo-local .a1/learnings/; set A1_VAULT_ROOT for an external vault (e.g. Obsidian)
VAULT="${A1_VAULT_ROOT:-$(git rev-parse --show-toplevel)/.a1/learnings}"
# Read the project's pattern file if it exists
cat "$VAULT/project/<project-slug>/bug-patterns.md"
cat "$VAULT/pattern/a1-learnings/bug-patterns/_cross-cutting.md"
```

If either file doesn't exist: skip silently. Do not create it here.

Hold this content in context. When spawning Falk in Phase 01 Step 2, include
a summary of the 2–3 most relevant patterns based on the symptom keywords.
Add to Falk's brief:

> **Known patterns for <project>:** <2-3 sentence summary of relevant patterns>
> Use this to cross-check during diagnosis — is this a known recurrence?

## Check 3 — Postmortem Search

Search for similar past bugs:

```bash
node <repo>/_shared/a1-tools.cjs fix find-duplicates <project-slug> <kw1> <kw2> [<kw3>]
```

Also search postmortems directly:

```bash
grep -l "<symptom-keyword>" "$VAULT/project/<project-slug>/postmortems/"
```

If postmortems found with the same keyword: tell the user:
> "Similar bugs in the postmortem database:
> - <file> — <one_line_learning>
>
> Is this a recurrence of the same problem?"

If yes → note it on the new bug report as `related_postmortem`.
If no → proceed normally.

## Check 4 — Scope Overlap Check (non-blocking — never stops the fix)

Once the target files for the fix are roughly known (even a first guess from
the bug symptom is enough — this check can be re-run once Falk's diagnosis
narrows the file list), compare them against every in-flight feature's
declared code scope:

```bash
node <repo>/_shared/a1-tools.cjs code-scope check \
  --by fix-<bug-slug> --scope <target-file-paths-comma-separated>
```

- **Exit 1 (CONFLICT)** — the fix's files overlap an in-flight feature. **Do
  NOT block.** Print a warning naming the overlapping feature id(s) (from
  stderr) to the user, e.g.:

  > "⚠️ Heads up: this fix touches files also claimed by in-flight feature
  > `<feature-id>` (currently at stage `<stage>` per `code-scope list`).
  > Proceeding anyway — a1-fix never blocks on feature scope, but expect a
  > possible merge conflict with that feature later."

  Then continue to Phase 01 (Report) normally.
- **Exit 0 (OK)** — no overlap. Proceed silently, no warning.

**Never call `code-scope claim` for a hotfix** — only the dry-run `check`
subcommand. The fix's files are never reserved; this check exists purely to
surface a heads-up warning, not to gate anything.

## Hand-off

Pre-Flight complete. Proceed to `01-report.md`.

Context to carry forward into Phase 01:
- Project slug (confirmed)
- Bug-patterns summary (for Falk's brief)
- Any related postmortem files found
