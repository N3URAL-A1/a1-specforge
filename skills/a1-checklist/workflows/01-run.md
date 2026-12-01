# Run Checklist — Pre-Flight Readiness Gate

**Goal:** Run the 8 deterministic readiness checks for a feature's wave-plan
and translate the structured result into a user-facing report with a
concrete next-step suggestion.

**Sub-agent:** none. All logic is in the CLI.

## Step 1 — Collect input

You need ONE value: a target string in either form:

- `<project-slug>/<feature-id>` — exact, e.g. `my-project/003-login` or `my-project/003`
- `<project-slug>` only — latest spec is auto-resolved

If the user did not provide a target, ask **one** question:

> "Which feature should the pre-flight checklist run for?
> (project slug or slug/feature-id, e.g. `my-project/003-login`)"

Do not enumerate features from disk unless the user explicitly asks.

## Step 2 — Run the gate

Use the **Bash** tool to call the CLI in human format:

```bash
node <repo>/_shared/a1-tools.cjs checklist run <target> --format human
```

Capture stdout AND the exit code. Stdout already contains the report;
the exit code drives what comes next.

If the user explicitly asked you to save the audit trail, add `--save`:

```bash
node <repo>/_shared/a1-tools.cjs checklist run <target> --format human --save
```

If a vault override is needed (`$A1_VAULT_ROOT` not set, or user gave
`--vault <path>`), forward it. Default is the repo-local `.a1/learnings/` store.

## Step 2b — CI cost guard

Run the audit against the git top-level of the current directory. Rules and enforcement:
`_shared/ci-cost-guard.md` (owner). Use the resolved `<slug>-<feature>` as the phase.

```bash
node <repo>/_shared/a1-tools.cjs ci audit --json --phase <slug>-<feature>; CI_RC=$?
echo "ci audit exit=$CI_RC"
```

- Exit 0: no unwaived error. List the warnings from `findings[]` in the report (severity `warn`, not waived).
- Exit 1: add a **BLOCKER** `ci_cost_guard` to the Step 3 report with the error findings (id, file:line,
  message). Do not give the "ready for implementation" verdict, whatever the checklist result was.
- Exit 2: report a setup error with the stderr text. Also no ready verdict (fail-closed).

## Step 3 — Branch on exit code

### Exit 0 — PASS or PASS_WITH_WARNINGS

Show the user the stdout verbatim. Then re-run the CLI with
`--format json` to read the structured `status` field:

```bash
node <repo>/_shared/a1-tools.cjs checklist run <target> --format json
```

Parse the JSON.

- If `status == "PASS"`:
  > "All green. The wave plan is ready for implementation. Would you like to
  > start the implementation now?"

- If `status == "PASS_WITH_WARNINGS"`:
  List the failed MAJOR/MINOR checks (from `.checks[]` where
  `result == "FAIL"`), then:
  > "The plan is essentially ready for implementation, but there are
  > {N} MAJOR and {M} MINOR notes. Should I address these before starting,
  > or begin implementation directly?"

### Exit 1 — FAIL (one or more BLOCKER)

Show the user the stdout verbatim. Re-run with `--format json`,
parse, find the failed BLOCKER checks (`severity == "BLOCKER"` AND
`result == "FAIL"`).

Map each failed BLOCKER to a fix-path suggestion:

| Failed Check | Suggestion |
|---|---|
| `spec_status_clarified` | "The spec is not yet in status `clarified`. Should I trigger `a1-rene-requirement-engineer` to clarify it?" |
| `wave_plan_exists` | "There is no wave plan under `project/<slug>/plans/`. Should I trigger `a1-vincente-vibe-optimizer` to create the plan — or start `a1-new-feature` Phase 4?" |
| `wave_dependencies_dag` | "The wave dependencies contain a cycle. This must be resolved manually — would you like me to trigger `a1-vincente-vibe-optimizer` for a plan revision?" |
| `fr_coverage_bijective` | FRs missing from every wave → "Should I re-enter `a1-new-feature` Phase 4 (Plan) to redistribute the FRs?" · phantom FRs → "Re-enter Phase 3 (Clarify) to add them to the spec, or edit the wave-plan to drop them?" · FR in multiple waves → "Plan revision via `a1-vincente-vibe-optimizer`?" |
| `plan_spec_path_link` | "The plan frontmatter's `spec_path` does not point at the spec — a targeted edit of that one field fixes it (no phase re-run needed)." |
| `spec_roadmap_status_coherent` | "The spec and its roadmap feature disagree terminally (the detail names both statuses). Should I run the reconciling command the detail names (`product stage --by <id> --set done` in the project repo, or `spec update-status <path> <status>`)?" |

Then stop. Do not auto-trigger the suggested agent — wait for user consent.

**Before treating a phantom FR as a real gap, check whether it is a prose
cross-reference.** The coverage check matches `FR-\d{3,}` as a bare token
anywhere in the spec outside a fenced code block — including narrative
mentions of ANOTHER feature's requirement ("see Feature 008's FR-010") in
Discovery or Out-of-Scope sections. Those produce a phantom-FR BLOCKER that
no plan edit can legitimately resolve (observed 3× — pro-orc 009, n3ural 043,
maison 009). If the token belongs to a different feature, the fix is in the
spec's prose: name the other requirement without the `FR-NNN` token (e.g.
"documented there as a deferred requirement"), then re-run. Only tokens that
genuinely belong to THIS spec are real coverage gaps.

Fenced code blocks are skipped since 2026-10-29: a plan that quoted this
parser's own sample output produced a phantom FR and a false "FR in two waves"
on an otherwise clean plan. So a token inside ``` is already invisible to the
gate — but where the sentence is prose, rewriting the prose is the better fix
than fencing it. Only a CLOSED fence is skipped: a fence without its closing
line is read as plain text, so a forgotten closer shows up as missing or
phantom FRs instead of silently hiding the rest of the document.

### Exit 2 — ERROR (setup)

Show the user the stdout verbatim. Then:

> "The checklist could not run because artifacts are missing or the
> frontmatter is not parseable. Please check and repair the listed paths,
> then call it again."

Stop. Do not propose any agent re-entry — the problem is below that level.

## Hard rules for this workflow

- Never edit any file from this workflow. The gate is read-only.
- Always pass `--format human` first for user display, then re-run with
  `--format json` only when you need the structured fields to drive the
  follow-up question.
- Never combine multiple gate invocations in one command line. One target
  per run.
- If the user provided a `--vault <path>` override (or `$A1_VAULT_ROOT`
  is set), forward it.

## When this workflow ends

- After PASS confirmation and user decision on implementation start, or
- After FAIL with the user's decision on whether to invoke a fix-path
  agent, or
- After ERROR with the user acknowledging the setup issue.

The skill does not maintain state between invocations.

## Retro (mandatory, every run)

Write one retro entry exactly as defined in `_shared/retro-template.md`
(entry format + write targets: learning store first, dev cache best-effort),
with skill = `a1-checklist`.

- task wording: pre-flight checklist for <feature-target>
- issue tags: [<relevant tags: spec-not-clarified, missing-wave-plan, dep-cycle, missing-claude-md, frontmatter-incomplete, setup-error, ...>]

