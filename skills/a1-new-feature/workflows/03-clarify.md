# Phase 3 — Clarify

**Goal:** Resolve every blocking `[NEEDS CLARIFICATION]` marker AND proactively surface hidden
scope assumptions that would otherwise cause rework during implementation.

**Sub-agent:** Rene (`a1-specforge:a1-rene-requirement-engineer`).
**Model: the pinned reasoning-tier model** — Clarify is the highest-leverage phase: wrong decisions here
cascade into multiple fix cycles. Use the reasoning tier for deeper analysis.

**Status transition:** `draft` → `clarified`.

## Precondition

Spec exists with status `draft`. Run even if no `[NEEDS CLARIFICATION]` markers exist —
the proactive scope scan (Step 1) always runs.

## Step 1 — Enumerate markers + proactive scope scan

```bash
grep -n "\[NEEDS CLARIFICATION" <spec-path>
```

Then read the full spec and identify implicit scope gaps in these categories. Each gap
gets added to the question queue alongside the explicit markers:

| Category | What to look for |
|---|---|
| **UI: elements in/out** | Does the feature touch an existing screen? Which existing columns/buttons/links stay, which go? |
| **Navigation & routing** | How does the user reach the new screen? Where do they go after saving/completing an action? |
| **State after action** | After save/delete/submit — same page, redirect, toast, modal close? |
| **Empty & error states** | What does the user see when there's no data? When an API fails? |
| **Permissions / roles** | All tenant users, owner only, superadmin only? |
| **Mobile vs Desktop** | Does the spec mention responsive behavior? Is mobile parity required? |
| **Out of scope gaps** | Is there anything users will *expect* to work that is not explicitly excluded? |
| **Data / existing records** | Does the feature change existing data? What happens to records created before the feature exists? |
| **Duplicate submit** | What happens if the user submits the same data twice (double-tap, back-and-resubmit, concurrent session)? Is there duplicate detection? If yes: what does the UI show, and what happens when the user confirms "save anyway"? |
| **Navigation context carry** | When navigating from screen A to screen B via a link or button: what context does B need from A (IDs, date range, plan reference)? How is it passed (route param, query param, global state)? What does B show if the context is missing or stale? |
| **CRUD completeness** | Which operations are in scope — Create, Read, Update, Delete? Is edit mode explicitly planned? Are there operations users will expect that aren't listed? What happens to records that existed before this feature ships? |
| **Architecture constraints / ADRs** | Does the project have ADRs that apply to this feature (multi-tenant isolation, data retention, food safety, compliance rules)? List applicable ADR numbers and confirm the spec satisfies each constraint before planning starts. |

Add any discovered gaps as `[NEEDS CLARIFICATION: <question>]` inline in the spec before
spawning Rene, so Rene has a complete list in one pass.

**Size-S fast path:** when the spec frontmatter says `size: S`, do not run
all 12 categories — pick the **3 sharpest for this feature** (for a
UI-touching change typically: UI elements in/out, state after action,
navigation context carry) and scan only those. Skip Step 2b (UX mockups)
unless the user asks for variants. Steps 3, 3.5 (Gate C) and 4 run
**unchanged** — Gate C is cheap and catches the nav/context bug class
regardless of size.
On S the one Rene spawn of `01-discover.md` Step 3b already ran this 3-category scan: skip Step 2 (no second Rene spawn); Gate C's 3.5-1 dispatch and every jump back to Step 2 (the Step 3 marker loop, a 3.5-2 loop-back, the kritis jumps) resume that Rene via `SendMessage` (spec 027 FR-025).

## Step 2 — Spawn Rene with the Clarify brief (model: the pinned reasoning-tier model)

Use the **Agent** tool with `subagent_type: "a1-specforge:a1-rene-requirement-engineer"` and
`model: "opus"` to spawn Rene with this brief:

> You are Rene. The spec at `<spec-path>` has N open `[NEEDS CLARIFICATION]` markers —
> both from the Specify step and freshly identified scope gaps.
> Your task: clarify every marker. **Maximum 2 questions per turn**.
>
> **Approach per marker:**
>
> 1. Read the location including context (story, FR, SC, edge case, scope-gap category).
> 2. Ask the user the concrete question. Where useful, offer 2–3 options with a clear
>    recommendation (1-sentence reasoning). Rule of thumb: if the answer significantly
>    changes the implementation → ask; if there is a sensible default → recommend and just
>    confirm.
> 3. Once the answer is in:
>    - Replace the marker with the concrete value/decision.
>    - Append under `## Clarifications`:
>      ```
>      - **YYYY-MM-DD** — <Category>: <Decision>. Reason: <1-sentence>.
>      ```
> 4. Next marker.
>
> **Scope-gap questions** (category tags in the markers): additionally prioritize by
> rework risk. A wrong assumption about "Navigation after save" costs 2 fixes; a wrong
> default for "Mobile" costs 0 if we build desktop-first. Prioritize accordingly.
>
> **Hard rules:**
> - Never overwrite markers without asking.
> - If a new ambiguity emerges while clarifying: immediately add it as a marker and
>   resolve it in this session — no deferring.
> - If the user says "just do it": document the chosen default as a Clarification entry
>   with "Default adopted:" and close the marker.
> - Phase 3 ends only when ALL markers are gone (0 remaining).
> - If `AskUserQuestion` is unavailable in this run: return a numbered question queue and stop; the orchestrator asks and
>   resumes you (`01-discover.md` Step 3, question relay).
>
> When done: report "Clarify complete. N clarifications saved. Spec is
> implementation-ready." and briefly list the decisions.

## Step 2b — UX Mockups (frontend features only)

**Skip this step if** the feature has no user-facing UI (pure API, background job, migration, etc.).

**Trigger:** feature spec mentions screens, pages, components, modals, forms, tables, or UI state changes.

### 2b-1 — Identify screens

Read the (now clarified) spec and list every screen that is **new** or **significantly changed**:

```
Screen 1: <name> — <what it shows / what user does here>
Screen 2: …
```

### 2b-2 — Determine design system skill

Check target project CLAUDE.md. Use the mapping from SKILL.md → `Design-System Skill per Project`.
Fallback if no design system is specified: `frontend-design`.

### 2b-2a — Rendered options via a1-ux-studio (size M/L)

Read `size:` from the spec frontmatter. A missing or unclear value counts as M
(the size triage rule "any doubt → M").

| `size:` | What happens |
|---|---|
| M or L | Run the studio for every screen from 2b-1 (this sub-step). |
| S | Size S only on request: skip this sub-step and go to 2b-3 (ASCII wireframes), unless the user asks for rendered variants. Then run it like M. |

For each screen from 2b-1, the main session (this orchestrator) uses the
Skill tool to invoke `a1-specforge:a1-ux-studio`. Pass the spec id, the project
slug, the screen name, the design-system skill from 2b-2 and the relevant FRs.
The studio runs in this session with the user, one run folder per screen.

After the studio's step 6 (handoff check exit 0), the main session appends to
`## Clarifications` in `<spec-path>`, one entry per screen:

```
- **YYYY-MM-DD** — UX/<screen-name>: Variant <X> chosen. Reason: <1-sentence>.
  Run: <link to the run folder's run.md>
```

Write no entry for a screen whose handoff stays blocked; ask the user how to proceed.

**Effect on 2b-3:** when 2b-2a ran for a screen, Uwe receives the chosen
direction (the entry above and the run link) and writes the UX Decision instead
of drawing ASCII variants: he confirms the entry matches the chosen variant and
adds his handoff notes beneath it, without a second `UX/` line. Screens the
studio did not cover go through 2b-3 unchanged.

**Fallback:** if the studio is unavailable (skill not installed, or it stops
because `A1_VAULT_ROOT` is unset), tell the user why and run 2b-3 with ASCII
wireframes as before.

### 2b-3 — Spawn Uwe

Use the **Agent** tool with `subagent_type: "a1-specforge:a1-uwe-ux-expert"` and this brief:

> You are Uwe. We are in Phase 3 (Clarify) of the a1-new-feature flow for the feature
> `<feature-name>`.
>
> **Your task:** Build **at least 2–3 mockup variants** for each of the following screens
> (ASCII wireframe style, clearly labeled) and present them to the user for approval.
>
> **Screens:**
> <list from 2b-1>
>
> **Design system:** Project `<project-name>`. Load the skill `<design-system-skill>` and
> keep all mockups strictly within it: color palette, spacing system, typography, component
> names (buttons, badges, cards, tables, modals) exactly as defined in the design system.
>
> **Approach per screen:**
> 1. Build 2–3 variants (different layouts / interaction patterns — not just cosmetic
>    differences). Each variant gets a name and a 1-sentence rationale.
> 2. Recommend one variant with max. 2 sentences of reasoning.
> 3. Present the variants to the user and ask for a selection or feedback.
> 4. After selection: document the decision as a `UX Decision` (format below).
>
> **UX Decision format:**
> ```
> - **YYYY-MM-DD** — UX/<screen-name>: Variant <X> chosen. Reason: <1-sentence>.
> ```
> Append all UX Decisions under `## Clarifications` in the spec:
> `<spec-path>`
>
> **Hard rules:**
> - Never present a variant that doesn't comply with the design system.
> - If the user says "just do it": take the recommended variant, document as "Default adopted:".
> - If the user brings their own idea: add it as Variant 0 and compare it with the others.
> - If the screen must be responsive: show Desktop + Mobile for each variant.
>
> When all screens are approved: report "UX Mockups approved. N screens, N decisions saved."
> and briefly list the chosen variants.

### 2b-4 — Verify UX decisions written

After Uwe finishes:

```bash
grep -c "UX/" <spec-path>
```

Must return ≥ 1 per screen identified in 2b-1.

<!-- a1-profile:kritis -->
**KRITIS profile only** — skip this block unless the run profile is `kritis`.

## Step 2c — Stakeholder simulation (only with `--simulate`)

Runs only when `--simulate <csv>` was given. Render the role cards, brief Rene, then check:

```bash
node <repo>/_shared/a1-tools.cjs profile simulate-roles --roles <csv>
```

Spawn Rene (`subagent_type: "a1-specforge:a1-rene-requirement-engineer"`, no `name`) with: the role cards,
the spec path, and the instruction to write `## Stakeholder Simulation` with one `### <role-id>`
block per role, each with an `Assumption challenged:` line. Append this clause to the brief:

> Blank slate for this run: do not read `.claude/agent-memory/`, the learning store
> (`pattern/a1-learnings/`, `.a1/learnings/`) or any `_learning.md` file.

```bash
node <repo>/_shared/a1-tools.cjs profile simulate-check --spec <spec-path> --roles <csv>
```

Exit 1 names the roles without a block: send them back to Rene. Every gap that remains becomes a
`[NEEDS CLARIFICATION: ...]` marker, then loop back to Step 2. Exit 2 is an error: show it and stop.
<!-- /a1-profile:kritis -->
## Step 3 — Verify all markers resolved

```bash
grep -c "\[NEEDS CLARIFICATION" <spec-path>
```

Must return `0` before proceeding. If not, repeat Step 2.

## Step 3.5 — Gate C: AC dry-run walkthrough (HARD GATE)

**Runs last in Phase 3, before status flips to `clarified`.** This is the missing
spec-level gate: today the earliest gate fires *after* planning, so spec-level nav/context
omissions ride through untouched. **Rationale:** 15+ escaped bugs across 2 runs came from
spec-level nav/context gaps (forensics-batch, meal-swap 2026-05) — every downstream gate
faithfully verified the wrong thing. One cheap dispatch here catches the entire meal-swap
class for the cost of a text walkthrough instead of a full failed run.

**Boundary (explicit):** this is a **text walkthrough only** — the agent reads the current
app's real routes/nav components **read-only**. **No build, no browser, no live actions.**
Live verification is Gate 3's job (Phase 5, per-wave smoke). Gate C proves the spec's ACs
map onto the app that actually exists; Gate 3 proves the built code works.

### 3.5-1 — Dispatch the dry-run pass

One cheap agent dispatch — either Rene (`subagent_type: "a1-specforge:a1-rene-requirement-engineer"`)
in a second pass, or the clarify agent itself. Brief:

> You are running Gate C — the AC dry-run walkthrough for the spec at `<spec-path>`.
>
> **Read-only.** Locate the target app's real navigation and routing in the codebase
> (route definitions, nav/menu/layout components). Do NOT build, do NOT open a browser,
> do NOT run anything — just read the actual routes and components that exist today.
>
> **For EACH FR-AC in the spec**, narrate the concrete user path step-by-step against the
> app's CURRENT real navigation/layout:
>
> > "User starts at `<real route>`, clicks `<real nav element>`, lands on `<real route>`,
> > … completes the AC."
>
> **Every step must name a real, existing route or component** — OR explicitly flag the gap
> as `NEW: <what must be created>`. Never invent an unnamed element to bridge a step.
>
> **FAIL an AC (blocks `clarified`) if any of:**
> 1. The path cannot be narrated without inventing an unnamed element (a step with no real
>    route/component behind it and no explicit `NEW:` flag).
> 2. The AC operates on **ambiguous context** — e.g. "the plan" when multiple plans exist,
>    "the item" without a resolved selection (the meal-swap class).
> 3. The AC's entry point is **unreachable** from the app's real nav (no path from an
>    existing screen to where the AC begins).
>
> **Output:** append a `## AC Dry-Run` section to `<spec-path>` — **one line per AC**:
> ```
> - <FR-AC-id>: PASS — <one-line narrated path>
> - <FR-AC-id>: FAIL — <reason: which of the 3 conditions, and what is missing>
> ```
> A `NEW:`-flagged step is **PASS** (it's an honestly-declared build item, not a gap) as
> long as the surrounding path is real and the context is unambiguous.

### 3.5-2 — Feed FAILs back as clarification questions (do NOT silently fix)

For every `FAIL` line, add it back into the spec through the **existing Clarify mechanics** —
one `[NEEDS CLARIFICATION: <the FAIL reason as a concrete question>]` marker inline at the
relevant FR/AC. Then **loop back to Step 2** (spawn the clarify agent) to resolve them with
the user. Re-run Step 3 (0 markers) and this gate until the `## AC Dry-Run` section is
**all PASS**. Findings are surfaced as questions, never patched silently.

### 3.5-3 — Gate verdict

```bash
grep -c "FAIL" <spec-path>   # within the ## AC Dry-Run section
```

The gate **PASSES** only when every AC line reads `PASS`. Do not proceed to Step 4 while any
`FAIL` remains.

<!-- a1-profile:kritis -->
**KRITIS profile only** — skip this block unless the run profile is `kritis`.

### 3.5-4 — KRITIS threat model (STRIDE pass)

Runs after the AC dry-run is all PASS and before Step 4.

1. Require `docs/product/`. If it is absent, use the on-touch adopt offer of `SKILL.md`. If the
   user declines, stop with: "KRITIS profile needs docs/product for the threat model".
2. Spawn `a1-samuel-security` by `subagent_type: "a1-specforge:a1-samuel-security"` without `name`. Brief: use
   `_shared/profiles/kritis/threat-model-template.md`, cover all six STRIDE categories, write to
   `docs/product/features/<id>/threat-model.md` (create the folder; `product feature-init` runs
   later and only refuses an existing `feature.md`). Append this clause to the brief:

   > Blank slate for this run: do not read `.claude/agent-memory/`, the learning store
   > (`pattern/a1-learnings/`, `.a1/learnings/`) or any `_learning.md` file.

3. Check the result:

   ```bash
   node <repo>/_shared/a1-tools.cjs profile threat-model-check --id <id> --repo-root <project_root> --phase <spec-id>
   ```

   Exit 1 lists the findings: send them back to Samuel in a revision brief (at most 2). Exit 2
   is an error: show it and stop. A high risk that stays open becomes a
   `[NEEDS CLARIFICATION: ...]` marker until it is mitigated or accepted by name under
   `## Accepted risks`; then loop back to Step 2.
<!-- /a1-profile:kritis -->
## Step 4 — Status update

```bash
node <repo>/_shared/a1-tools.cjs spec update-status \
  <spec-path> clarified
```

Helper appends `phase: specify, completed: <iso>` and `phase: clarify, completed: <iso>` to
`phase_history` if not already present.

## Hand-off to Phase 4

Tell the user: "Spec is clarified. Should Vincente build the wave plan now (Phase 4)?"

On yes: load `workflows/04-plan.md`.
On hold: stop. The spec sits at status `clarified` and can be picked up later without rework.
