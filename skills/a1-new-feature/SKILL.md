---
name: a1-new-feature
description: >
  End-to-end pipeline for taking a new feature idea from raw concept to verified implementation.
  Seven phases: Discover → Specify → Clarify → Plan → Consistency Gate → Implement → Verify. State lives in the spec
  file's YAML frontmatter and progresses through: discovering → draft → clarified → planned →
  implementing → done (or cancelled). Every feature is size-triaged (S/M/L,
  spec frontmatter `size:`) at Discover: Size-S features run the same phases
  and ALL deterministic gates in compact form (mini-spec, 3-question clarify,
  single-wave plan, one checkpoint) — small changes stay cheap without
  skipping the pipeline. Specs are stored repo-local (external vault via
  `A1_VAULT_ROOT`, e.g. Obsidian) under project/<slug>/spec/<###>-<feature-slug>.md,
  wave plans under project/<slug>/plans/.
  MUST trigger when the user says: "new feature for <project>" (alias: "neues Feature für
  <projekt>"), "spec for <project>" (alias: "spec für <projekt>"), "feature pipeline",
  "a1-new-feature", "erstelle eine Spezifikation" (German alias for "spec for <project>"),
  "a1-new-feature", "create a new feature" (alias: "neues Feature anlegen"), "feature from
  idea to verify" (alias: "Feature von Idee bis Verify"), or any request to start a feature
  from scratch and walk it through requirements, planning, implementation, and verification. This skill orchestrates
  sub-agents (Rene for phases 1–3, Vincente for phase 4, code agents for phase 5); it does NOT
  replace them. Do not activate for: pure spec writing on an existing feature (use Rene
  directly), bug fixes (use a1-fix), or wave planning of an already-specified
  feature (use Vincente directly).
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
  - Glob
  - Grep
  - Agent
  - Skill
---

# a1-new-feature — Feature Pipeline (Discover → Verify)

Language: English-first; German trigger aliases supported. **Paths:** `<repo>` is the a1-specforge install: `${CLAUDE_PLUGIN_ROOT}`. If this shows a variable name instead of a path, use the output of `cd -P ~/.claude/skills/_shared/.. && pwd`. Put the absolute path in before you run a command or write a brief, also in files you read later. `_shared/...` means `<repo>/_shared/...`, `templates/...` means `<repo>/skills/<this skill>/templates/...`. `<project_root>` is the root of the project you work on. If `<repo>/_shared/a1-tools.cjs` does not exist, stop and report.

This skill is a thin orchestrator. The phase logic lives in `workflows/`. The shared CLI
helper (`<repo>/_shared/a1-tools.cjs`) handles deterministic file ops (sequence
numbers, status updates, listing) under the `spec` subcommand group. Sub-agents do the
actual thinking.

## When to use

Activate when the user wants to take a new feature **from idea to verified implementation**,
not just write a spec or plan a wave. If the feature is already specified or already planned,
delegate directly to the relevant agent (Rene / Vincente / code agents) and skip this skill.

## Spawn Policy (HARD RULE)

Spawn a1 agents by `subagent_type` without `name` (else pass `model` explicitly); briefs carry
paths, not documents. Details + self-check: `_shared/spawn-policy.md`.

## Phases

| # | Phase | Workflow | Model | Status after |
|---|---|---|---|---|
| 0 | Roadmap Gate | `workflows/00-roadmap-gate.md` | — (deterministic, no LLM) | (no status change; hard/soft gate) |
| 1 | Discover | `workflows/01-discover.md` | Sonnet | discovering |
| 2 | Specify | `workflows/02-specify.md` | Sonnet | draft |
| 3 | Clarify | `workflows/03-clarify.md` | **reasoning-tier** | clarified |
| 4 | Plan | `workflows/04-plan.md` | **reasoning-tier** | planned |
| 4.5 | Consistency Gate | `workflows/04.5-consistency-gate.md` | Sonnet (CLI only) | planned (PASS) / awaiting-consistency-fix (FAIL) |
| 5 | Implement | `workflows/05-implement.md` | Sonnet | implementing → done |
| 6 | Verify + Retro | `workflows/06-verify.md` | Sonnet | done (or implementing if failures) |

> **Consistency Gate (Phase 4.5)** is a deterministic CLI gate (no LLM) that
> verifies the wave-plan structurally covers the spec (bijective FR coverage,
> frontmatter link, no phantom FRs). It is a **hard gate**: Phase 5 does not
> start on FAIL. On FAIL the spec status moves to `awaiting-consistency-fix`
> and re-invocation routes back to Phase 4.5 automatically.

> **Clarify (Phase 3)** runs on the **pinned reasoning-tier model** and includes a **10-category proactive scope scan**
> (covering navigation context, duplicate submit, permissions, empty states, and more) plus
> — for frontend features — **UX Mockups from Uwe**: at least 2–3 variants per screen,
> based on the project-specific design-system skill, for user approval before the
> wave plan is built. Phase 3 ends with **Gate C — the AC dry-run walkthrough** (hard gate,
> before status flips to `clarified`): a cheap read-only agent pass narrates each FR-AC's
> user path against the app's *real* nav/routes and FAILs any AC that needs an invented
> element, operates on ambiguous context, or has an unreachable entry point — closing the
> spec-level blindness that let 15+ nav/context bugs escape. Text walkthrough only; live
> verification stays with Gate 3.

> **Plan (Phase 4)** runs on the **pinned reasoning-tier model** for deeper wave-dependency analysis.

A spec abandoned at any phase is moved to status `cancelled`; its sequence number is **not**
recycled.

## Size triage & fast path (S/M/L)

Every feature gets a size class at the end of Discover (Phase 1), written to
the spec frontmatter as `size: S|M|L` (Phase 2 writes it). **Phases are never
skipped — depth scales inside them.** Deterministic gates (Roadmap Gate,
Gate C, Gate 4.5, Scope-Claim, Isolation) run at every size: they are cheap
and they catch the bug classes this corpus actually shipped.

**S (small) — ALL criteria must hold; any doubt → M:**

- ≤ 2 FRs expected
- No new data model, no migration
- No new route/screen (changes to existing surfaces only)
- No auth / payment / tenant-boundary surface touched
- Expected change ≤ ~3 files

The user can override the triage in either direction at any point ("treat as
small" / "run the full pipeline") — say the class and its consequence out
loud when triaging.

At the end of triage (before Phase 1 for a clear S, otherwise after Discover)
run `node <repo>/_shared/a1-tools.cjs feature plan-steps <spec-path>` and
follow its `steps[]`. The list holds every fixed step and every conditional
step; a step with `when` runs when its phase workflow finds that condition
true. On S that is one Rene spawn on the reasoning tier (opus) for
Discover+Specify+Clarify, resumed via `SendMessage` for Gate C's dispatch and
for the single-wave plan (its `resume` list): no Vincente, no Diana, no Tobi.
Gate C, Gate 4.5, Scope-Claim, Isolation and the pr-review Reinhard run at
every size. When Rene's discovery shows the feature is not S, set
`spec set-size` and re-run `plan-steps`.

M and L both run the full structure; the distinction only calibrates the
Clarify question budget (M: focus on the categories the feature plausibly
touches; L: all 12).

## Roadmap Gate (HARD RULE — before Phase 1 Discover)

Every invocation of this skill runs `workflows/00-roadmap-gate.md` first —
before any Discover work starts. It deterministically (grep/parse, no LLM)
checks that a project roadmap exists — preferring `docs/product/ROADMAP.md`
(schema v1), falling back to the legacy `.a1/roadmap.md` — and, once the
feature's `roadmap_entry` is known, that it maps to a real roadmap entry. See
`workflows/00-roadmap-gate.md` for exact checks and outcomes:

- both roadmap files missing → **halt**, route to `a1-roadmap`
- roadmap file exists but unparseable → **halt** (treated as missing), but warn
  the user explicitly and get confirmation before routing to `a1-roadmap`
  (never silently overwrite an existing file)
- only `.a1/roadmap.md` (legacy) found → **pass** (fallback), but note the
  recommended on-touch migration to `docs/product/ROADMAP.md` (see "On-touch
  migration rule" below)
- roadmap parseable but the feature's `roadmap_entry` doesn't match any
  entry → **soft stop**, surface a mismatch notice, user confirms to continue

The linkage convention (`<!-- entry: <slug> -->` markers in the roadmap file,
`roadmap_entry:` frontmatter field in the spec) is defined in
`a1-roadmap`'s SKILL.md.

**Profile resolve (every run, before Phase 1).** Run `node <repo>/_shared/a1-tools.cjs profile resolve [--profile <name>] --repo-root <project_root> [--spec <path>]`; exit 1 or 2 stops the run. When the printed `profile` is `kritis`, the blocks marked `a1-profile:kritis` apply to this run; otherwise ignore them.
When it prints `kritis`, read `workflows/kritis.md` before Phase 1 and apply it to this run.

## docs/product Wiring (HARD RULE — CLI-only mutations)

When the project uses `docs/product/` (schema v1), all mutations to
`ROADMAP.md`, `NEXT.md`, `index.json`, and `features/<###>-<slug>/feature.md`
go through `node <repo>/_shared/a1-tools.cjs product ...` — **never**
hand-edited frontmatter (same rule as `spec update-status`, extended to the
product-docs layer). Concrete insertion points in this skill:

- **Phase 3 (Clarify) → status `clarified`:** create the feature's product-docs
  entry via the CLI, which writes `docs/product/features/<###>-<slug>/feature.md`
  and updates the matching `features[]` entry in `docs/product/ROADMAP.md`
  frontmatter in one call:

  ```bash
  node <repo>/_shared/a1-tools.cjs product feature-init \
    --id <###-feature-slug> \
    [--spec-path "project/<slug>/spec/<###>-<feature-slug>.md"] \
    [--plan-path "project/<slug>/plans/<###>-<feature-slug>-wave-plan.md"]
  ```

  Skip this call entirely if the project has no `docs/product/` directory yet
  (legacy-only project — see on-touch rule below).

- **Phase 5 (Implement) and Phase 6 (Verify) lifecycle transitions:** every
  `code-scope stage --by <spec-id> --set <stage>` call in the Lifecycle
  Completion Gate below is mirrored by `product stage` when `docs/product/`
  exists, so the feature's `stage` stays in sync across
  `reservations.json` / `feature.md` / `ROADMAP.md` in one invocation:

  ```bash
  node <repo>/_shared/a1-tools.cjs product stage --by <spec-id> --set <stage>
  ```

  This is one CLI call, not two — do not run `code-scope stage` and expect
  `docs/product/` to update on its own.

## On-touch Migration Rule (HARD RULE — never big-bang)

If this skill encounters a project that has only the legacy `.a1/roadmap.md`
(no `docs/product/` directory) — whether at the Roadmap Gate or at Phase 3's
`product feature-init` insertion point — it does **not** silently convert the
project. Offer adopt-mode migration instead:

> This project's roadmap is still on the legacy `.a1/roadmap.md` format.
> Want me to migrate it to `docs/product/ROADMAP.md` (schema v1) now via
> `a1-roadmap`'s adopt mode, or continue on the legacy path for this feature?

- **User accepts** → hand off to `a1-roadmap` in `adopt` mode (see `a1-roadmap`
  SKILL.md), then resume this feature once migration completes.
- **User declines / defers** → continue on the legacy `.a1/roadmap.md` path for
  this feature; do not force it. Re-offer on the next touch, don't nag mid-run.

Never migrate without asking. Never do a partial/silent conversion.

## Scope Claim Gate (HARD RULE — before Phase 5 Implement)

Before the first wave of Phase 5, the feature MUST claim its declared code
scope so parallel features cannot silently collide on the same files. The
claim runs in the primary checkout, right after the sync point of
`_shared/push-cadence.md` P3 (start step), because `code-scope` reads only
the local reservations file:

```bash
node <repo>/_shared/a1-tools.cjs code-scope claim \
  --by <spec-id> --scope <code_scope from wave-plan frontmatter> --phase <spec-id>
```

- **CONFLICT (exit 1)** → Implementation does NOT start. The CLI output names
  the in-flight feature(s) holding the overlapping path(s) — surface that to
  the user verbatim and ask how to proceed (wait for the holder to release,
  narrow this feature's scope, or escalate).
- **OK (exit 0)** → commit the claim and push it (or merge its chore PR) as
  the last action before the worktree is created and Wave 1 starts
  (`_shared/push-cadence.md` P3). The claim is idempotent if this feature
  re-claims the same scope after a restart.

`<spec-id>` is the feature's stable id (e.g. `<###>-<feature-slug>`) — the
same id used for `code-scope stage`/`release` in the Completion Gate below.
Single definition (it supersedes the example): `workflows/00-roadmap-gate.md`, section `<spec-id>`.

## Lifecycle Completion Gate (HARD RULE — a feature reaches `done` only through all five confirmed transitions)

A feature's spec status moving to `done` is not just "Phase 6 passed" — it
requires each of five lifecycle stages to be **explicitly confirmed**, in
order, with the CLI driven at every transition:

| Transition | When | Command |
|---|---|---|
| **Complete** | all waves in Phase 5 marked `⟶ status: done` | `code-scope stage --by <spec-id> --set complete` |
| **Review** | code review (Reinhard or equivalent) confirmed | `code-scope stage --by <spec-id> --set review` |
| **Verify** | Phase 6 scenario walkthrough all-green | `code-scope stage --by <spec-id> --set verify` |
| **Merge** | feature branch merged to `main`, build green post-merge | `code-scope stage --by <spec-id> --set merge` |
| **Origin cleanup** | remote branch gone (`pr branch-delete`, see `a1-worktree` Step 4.5) | `code-scope stage --by <spec-id> --set origin-cleanup` |
| **Done** | all of the above confirmed | `code-scope release --by <spec-id>` (frees the scope), then `spec update-status <spec-path> done` |

**Remote-branch gate (hard block):** before running `code-scope stage --set
origin-cleanup` (and therefore before `done`), check:

```bash
git -C <project_root> ls-remote --heads origin <feature-branch>
```

Empty output permits the transition. Non-empty output → the branch still exists → **refuse** to advance to `origin-cleanup`/`done`. A merged PR: run
`pr branch-delete --pr <n> --project <project_root>` (the one delete path, `a1-worktree` Step 4.5), then check again. No merged PR: the
skill only reports the branch and leaves it. An abandoned feature leaves the pipeline with `spec update-status <spec-path> cancelled` plus
`code-scope release --by <spec-id>` and needs neither stage. A branch merged without a PR, or with commits after the merge: new commits go into a new PR, or the user deletes the branch by hand; then `ls-remote` is empty and the gate opens.

After the merge, `feature close --by <spec-id> --pr <n>` (called from
`a1-pr-review` `workflows/05-merge.md`) checks that the PR is MERGED and the
remote branch is gone, records every gate-log scope, exits the worktree,
advances `merge` and `origin-cleanup`, releases the scope, advances `docs/product` to `done`
(when it lists the id) and sets the spec `done`. When its output names `reservations_commit_pending`
or `product_commit_pending`, the skill commits those paths (push-cadence P3). A second call is a no-op; `--cleanup-only` cleans other clones.

Each transition needs an explicit confirmation signal (a passing gate, a
user "yes", a green build) — never advance the stage speculatively "because
the next step is probably fine." See `workflows/05-implement.md` and
`workflows/06-verify.md` for exactly where each `code-scope stage` call sits
in the phase flow.

After `done`, a customer-visible A1//office feature goes to the global skill `a1-landing-feature`, which asks the publication questions.

## Isolation Gate (HARD RULE — before Phase 5 Implement)

No feature code in the primary checkout: create the worktree with the `a1-worktree` skill before Wave 1 (never a raw git command).
Push, PR, squash merge and teardown run in `a1-pr-review` (`skills/a1-pr-review/workflows/05-merge.md`, then `feature close`).
Full convention, scope-claim order and push cadence: `_shared/parallel-spec-isolation.md`.

## Routing — pick the right phase

0. **Always run the Roadmap Gate first** (`workflows/00-roadmap-gate.md`) —
   before touching Discover or reading spec status. Only proceed past it on
   PASS or explicit user confirmation on a soft stop.
1. Read the spec frontmatter `status` field if a spec path is given.
2. If no spec exists yet for the feature: start at Phase 1 (Discover) — call the helper to get
   the next sequence number, create the spec file from the template with status `discovering`.
3. Otherwise route by status:
   - `discovering` → Phase 1 (continue interview) or Phase 2 (if Discover complete)
   - `draft` → Phase 3 (Clarify) when `[NEEDS CLARIFICATION]` markers exist, otherwise Phase 4
   - `clarified` → Phase 4 (Plan)
   - `planned` → **Phase 4.5 (Consistency Gate)** — must PASS before Phase 5
   - `awaiting-consistency-fix` → Phase 4.5 (re-run gate after user fix), or the
     phase the user chose for the fix path (Phase 3 / Phase 4 / targeted edit)
   - `implementing` → Phase 5 (next wave) or Phase 6 (Verify) when waves complete
   - `done` → no work; ask user if they want a re-verify or a new feature
   - `cancelled` → no work; confirm and stop

## State mechanics

State is persisted in the spec frontmatter. Update it via the CLI helper, never with raw
string-replace on the file:

```bash
node <repo>/_shared/a1-tools.cjs spec update-status \
  "project/<slug>/spec/<###>-<feature-slug>.md" <new-status>
```

The helper performs an atomic frontmatter rewrite (read → modify → write-temp → rename) and
appends a `phase_history` entry with the completion timestamp.

## Storage

All artifacts default repo-local; external vault via `A1_VAULT_ROOT` (e.g. Obsidian):

- Specs: `project/<slug>/spec/<###>-<feature-slug>.md`
- Wave plans: `project/<slug>/plans/<###>-<feature-slug>-wave-plan.md`

The `<###>` sequence is per-project, zero-padded to 3 digits, monotonically increasing.
Cancelled specs keep their number; the helper picks the next unused number via glob.

Learning store defaults to repo-local `.a1/learnings/`; set `A1_VAULT_ROOT` to use an external vault (e.g. Obsidian).
Override via env var `A1_VAULT_ROOT` if testing.

## Agent integration

| Phase | Agent | Source |
|---|---|---|
| 1–3 | Rene | `a1-specforge:a1-rene-requirement-engineer` |
| 3 (UX) | **Uwe** — frontend features only | global `a1-uwe-ux-expert`; uses project design-system skill (see below) |
| 4 | Vincente | global `a1-vincente-vibe-optimizer` |
| 5 | Code agents | Agent pool: read from target project's CLAUDE.md → Agent Workflow table. Fallbacks: a1-walter-web-developer, a1-aik-ai-engineer, a1-alex-architekt; backend-bernd and felix-flutter-engineer if installed, else a1-walter-web-developer. **User confirms** per wave brief. |
| 6 | The skill itself (and Tobi, optional) | — |

### Design-System Skill per Project

| Project | Skill |
|---|---|
| Projects using n3ural design system | `n3urala1-design` (`~/.claude/skills/n3urala1-design`) |
| Projects using the Vodafone brand design system | `vf-brand` (`~/.claude/skills/vf-brand`) |
| Other projects | Check project CLAUDE.md for design system skill reference; fallback: `frontend-design` (if available; otherwise proceed without) |

The skill **proposes** code agents in Phase 5 based on the wave-plan brief; the user dispatches.

## Hard rules

- **Never write feature code outside an isolated worktree on a feature branch.**
  The Isolation Gate runs before Phase 5. Merge to `main` only when build + tests
  are GREEN. Never cherry-pick as a merge workaround. Never push a build-red `main`.
- If `origin/main` is red for reasons unrelated to this feature: STOP, do not layer on top, report to Robert.
- Never edit the spec frontmatter directly with Edit/Write — always use `a1-tools spec update-status`.
- Never skip a phase. Depth scales with the spec's `size` class instead (see
  "Size triage & fast path") — a Size-S feature runs every phase in compact
  form, never zero phases, and every deterministic gate still runs.
- Never recycle sequence numbers. Cancelled specs keep their slot.
- Never modify a spec while it is in `implementing` without surfacing the change to the user
  first; spec drift mid-implementation breaks Phase 6 verify.
- All file artifacts (spec frontmatter, FR/SC IDs, wave plans, verification notes) stay in
  English. User-facing communication follows the project's language convention.
- One question per turn during Discover and Clarify. No wall-of-text interviews.

## Hand-offs (out of scope for this skill)

- Bug fixes: `a1-fix` skill.
- Cross-feature roadmap planning: Frank or Vincente directly.
- Deployment execution: `a1-dario-devops` (preview deploys per Gate 2; production
  deploys only on explicit user instruction, after Phase 6 done).
