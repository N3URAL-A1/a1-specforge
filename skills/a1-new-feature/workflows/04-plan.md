# Phase 4 — Plan

**Goal:** Convert the clarified spec into a Wave-Plan (sequenced, parallelizable implementation
units with explicit code-agent assignments and dependencies).

**Sub-agent:** Vincente (`a1-vincente-vibe-optimizer`). Size M/L only; on S see Step 1.

**Status transition:** `clarified` → `planned`.

## Precondition

Spec status is `clarified` and contains zero `[NEEDS CLARIFICATION]` markers. If not, return
to Phase 3.

## Step 1 — Determine wave-plan path

```
plan_path = project/<project-slug>/plans/<###>-<feature-slug>-wave-plan.md
```

`<###>` is the same sequence number as the spec. If `project/<slug>/plans/` does not exist,
create it (use Bash with the absolute vault root).

**Size-S fast path (no Vincente, spec 027 FR-025):** on `size: S`, skip Step 2.
The single-wave plan is written by the one Rene spawn of `01-discover.md`
Step 3b, resumed via `SendMessage` with `<plan-path>` and this format:
frontmatter with `code_scope`; the coverage matrix above the first wave
heading; a `## Depth Pass` section (rules in `<repo>/_shared/depth-pass.md`);
exactly one `## Wave 1` with one `**FRs covered:**` line naming every FR; a
`### Suggested agent(s)` heading followed by one `- **<agent>**` line; no
dependency graph. When the resume is not possible (no agent id) or Rene
declines, the session writes the plan itself in the same format. Step 3
(depth-check, scope dry-run, status update) and the hand-off checks run
unchanged, so Gate 4.5 and `wave next-check` read it like a Vincente plan.

## Step 2 — Spawn Vincente with the Plan brief (model: the pinned reasoning-tier model)

Size M/L only (S: the Step 1 fast path).

Use the **Agent** tool with `subagent_type: "a1-specforge:a1-vincente-vibe-optimizer"` and
`model: "opus"` to spawn Vincente with this brief:

> Scope note: Vincente owns FEATURE-level wave plans (vault
> `project/<slug>/plans/`); PHASE-level PLAN.md files under `.a1/phases/` are
> planned by a1-pablo-planner via the a1-plan skill instead.

> You are Vincente. The spec is at `<spec-path>` with status `clarified`. Your task:
> build a wave plan and save it under `<plan-path>`.
>
> **Required inputs from the spec:**
> - User Stories (P1/P2/P3) → wave order follows priority.
> - FR-### → distributed across waves; each FR lands in exactly one wave.
>   **CRITICAL — the consistency gate (Phase 4.5) parses EVERY `FR-NNN` token inside a
>   `## Wave N` section as a coverage claim for that wave.** A bare `FR-001` in a narrative
>   line ("contributes to FR-001", "prep for FR-002") counts as a SECOND coverage and
>   FAILs the gate (duplicate across waves). To stay gate-green:
>   - Each FR appears in a `**FRs covered:**` line of EXACTLY ONE wave.
>   - In every OTHER wave, refer to it WITHOUT the `FR-NNN` token — name the requirement in
>     prose and point to the coverage matrix ("siehe Coverage-Matrix"), never write `FR-001`.
>   - Place the coverage-matrix TABLE BEFORE Wave 1 (above the first `## Wave` heading) —
>     text after the LAST `## Wave N` heading is attributed by the gate to that last wave,
>     producing phantom duplicates. A top-of-plan matrix sits outside any wave and is safe.
>   - A DEFERRED FR that is still present in the spec MUST keep exactly one wave as its
>     coverage-home (a placeholder "Wave N — DEFERRED" section carrying only that FR token).
>   - **When the gate FAILs, read `counts.plan_frs` vs `counts.spec_frs` from its JSON FIRST.**
>     If the counts differ, the real cause is a MISSING FR (skipped in a wave header), not a
>     duplicate — the `diffs.duplicated_in_plan` display is misleading in the last-wave trap
>     above. Fix the missing coverage before chasing a "duplicate."
> - SC-### → kept for Phase 6; use them only as a fitness check per wave.
> - `## Edge Cases` → each bullet lands in exactly one wave's `**Edge cases covered:**` line, named by its
>   text (no new ID token, Gate 4.5 parses only FR-###), with the test that goes red when it breaks. An edge
>   case no wave can cover goes into a `## Deferred edge cases` list above Wave 1 for the user to decide.
> - Dependencies → determine the order.
>
> **Depth Pass requirement:** read `<repo>/_shared/depth-pass.md` first. The wave plan
> carries a `## Depth Pass` section with its five sub-headings, placed directly
> after the frontmatter (before the coverage matrix), and the waves are derived
> from its rewritten brief.
>
> **Wave plan structure (Markdown with YAML frontmatter):**
>
> ```yaml
> ---
> spec_path: <spec-path>
> spec_id: <###>-<feature-slug>
> project: <project-slug>
> created: YYYY-MM-DD
> waves: <count>
> code_scope:
>   - <file-or-dir-1>
>   - <file-or-dir-2>
> ---
> ```
>
> **`code_scope:` is mandatory (Scope Claim Gate input).** List every file/dir this
> feature will touch — the Scope Claim Gate (05-implement.md, "Precondition 2 —
> Scope Claim Gate") reads this list at implementation time and blocks any edit
> outside it. The YAML list here is handed off as a comma-separated `--scope` CSV
> string: `code-scope claim --by <spec-id> --scope <item-1>,<item-2>,...` — join
> the list entries with commas, no spaces, when constructing that flag. Two cases:
> - **Existing code:** list the files/dirs you will MODIFY.
> - **Greenfield (new module/page/service):** list the target directories you will
>   CREATE (e.g. `app/api/widgets/`, `components/widgets/`). Greenfield features are
>   NOT exempt from the gate — declare the creation scope up front, same as an
>   existing-code edit scope.
> If a wave's actual footprint would exceed this list, revise `code_scope` here
> before Phase 5, don't discover it silently during implementation.
>
> Per wave:
>
> ```markdown
> ## Wave N — <short title>
>
> **Goal:** <1 sentence, what works after this wave>
> **Depends on:** Wave M (or "none")
> **Parallelizable:** yes/no (multiple code agents in this wave?)
> **FRs covered:** FR-001, FR-002, …
> **Stories advanced:** US-<###>-1, …
>
> ### Brief for code agents
>
> <Concrete task, file-ownership hints (lib/ vs functions/src/),
> expected test behavior, acceptance reference>
>
> ### Tasks
>
> - [ ] <deliverable> — <file(s)>
> - [ ] <deliverable> — <file(s)>
>
> One row per deliverable; tag doc-only or manual-ops rows with the no-code tag (a1-phantom).
>
> ### Suggested agent(s)
>
> - **<agent-name>** for <concrete sub-task in this wave>
> ```
>
> **Code agent suggestions:**
> - Frontend / Web: Walter
> - Backend / API / Cloud Functions: Walter (generic), or Bernd if installed
> - AI/ML/RAG/LLM: Aik
> - Flutter Mobile: Felix if installed, else Walter (or project-specific flutter agent)
> - System design / ADRs (needed before a wave?): Alex
> - Security-sensitive wave/fix (auth, secrets, RLS, input validation): a1-samuel-security reviews the fix
>
> You **suggest** the agents; the user dispatches in Phase 5.
>
> **HTTP contract requirement (for each wave combining API + client):**
> When a wave delivers both an API route and a client (React component, fetch call,
> link href), the wave brief must explicitly state:
> - HTTP method: must be identical in the route handler export (`export async function DELETE`)
>   AND in the client fetch call (`method: "DELETE"`) — never leave it implicit.
> - Response shape: which keys does the route return, which does the client read?
>   (e.g. `{ expenses: [...] }` not `{ data: [...] }`)
> - URL pattern: for `<Link href=...>` explicitly state relative vs. absolute paths.
>   Relative hrefs from a list page can double the segment — use `${id}/` not
>   `list/${id}/`.
>
> **FRs covered format (mandatory):**
> Do not write bare FR lists. Each FR entry must include one behavioral AC sentence:
> ```
> **FRs covered:**
> - FR-001 — AC: After [action], [user/system] sees/gets [result]
> - FR-002 — AC: After [action], [user/system] sees/gets [result]
> ```
> "AC: see spec" or "AC: works correctly" are not valid — write the behavior explicitly.
>
> **Deployment chain (mandatory per wave):**
> Explicitly state for each wave:
> - **DB migrations:** none / [list migration files — must be created in THIS wave, not a later one]
> - **RLS / grants:** none / [list affected policies and grant statements]
> - **ENV vars:** none / [list new vars — must appear in .env.example in THIS wave]
> - **Services to restart after deploy:** none / [e.g. PostgREST Cloud Run, Cloud Functions]
>
> **Request-scoped state (mandatory for serverless/Fluid Compute):**
> If the wave touches any module-global state (injected dependencies, cached connections,
> auth context), the brief must ensure — `request_scoped_not_module_global`, security-relevant:
> - State is instantiated per-request, not once at module load
> - No `let globalX = null; init(x) { globalX = x }` pattern
> - Pass context as function parameters or request-scoped containers
> - Specifically check: database connections, auth handlers, config loaders
>
> **DB-schema checklist (mandatory for EVERY new or altered table — `schema_flaw` is the
> single most frequent bug class across runs, 8× over 17 features). For each table the wave
> touches, the brief must answer:**
> - **Audit trigger?** Does the table have the project's `audit_row`/equivalent AFTER-trigger?
>   (Real bug: `time_entries` had only `update_project_timestamp`, no audit trigger → GoBD-audit
>   silently missing.) New mutated tables without an audit trigger are a defect.
> - **RLS + GRANT matrix?** ENABLE+FORCE RLS, SELECT/INSERT/UPDATE policies AND matching GRANTs to
>   the app role. A missing GRANT or policy = silent rollback (42501/42P17), not a loud error.
> - **FK types match?** FK column type == referenced PK type (uuid vs integer vs text). (Real bug:
>   wrote string "klaus" into a uuid FK → crash; `route_ref bigint` vs `agent_runs.id uuid`.)
> - **Enum / CHECK values complete?** Every value the code can write is in the CHECK/enum. (Real
>   bug: code wrote `declined`/`api` not in the enum/CHECK → insert rejected.)
> - **Migration hygiene?** `-down.sql` reversible; NO embedded BEGIN/COMMIT (defeats the
>   BEGIN/ROLLBACK dry-run); `CONCURRENTLY` indexes need connection-leak awareness
>   (`withTenantContext` left an idle-in-transaction conn that blocked VACUUM for 35min).
> - **Expand→Migrate→Contract?** Dropping a column/enum needs a 2-PR split with strict deploy
>   order (code Ready, THEN migration) — never in one shot, or production outage.
> - Note: the deterministic subset of these checks (audit trigger, RLS enabled, FK type
>   match) is enforced at implementation time by `a1-tools schema-check run` (Gate 0.6 in
>   05-implement.md); the semantic checks above remain this checklist's responsibility.
>
> **Hard rules:**
> - Every FR must land in exactly one wave.
> - No wave without an explicit acceptance reference.
> - If a wave carries > 5 FRs: split into two waves.
> - If the right agent is unclear: suggest with comment `(uncertain: …)`.
> - If you need an answer from the user and `AskUserQuestion` is unavailable, return a numbered question queue instead of guessing
>   (`01-discover.md` Step 3, question relay; route per `_shared/owner-question-routing.md`).
> - No wave may introduce a DB schema change without a migration task in that same wave.
> - Infra/server specs: every AC that rests on a runtime property (reboot survival, sandbox, firewall, real launch
>   mode, prod role) gets its own wave step "live measurement": command, expected output, who runs it (the owner when
>   it needs a reboot or a terminal), and a named fallback evidence. Suites and stubs never close such an AC.
> - Repo without `.a1/verify.json` (or a Python repo whose runner lives in a venv): Wave 1 declares it. Every suite
>   must run from a `git archive` snapshot without `.git`, because `pr merge-check` runs it that way.
>
> When done: report "Wave plan complete: N waves, M FRs distributed, K parallelizable."

## Step 3 — Depth Pass check, then update spec frontmatter

After Vincente reports completion, run the deterministic Depth Pass check first:

```bash
node <repo>/_shared/a1-tools.cjs plan depth-check --plan <plan-path> --phase <spec-id>
```

Exit 0 → continue with the status update below. Exit 1 → the `## Depth Pass`
section is missing or incomplete (the JSON names the offending sub-headings;
rules in `<repo>/_shared/depth-pass.md`): send Vincente a revision brief, skip the status
update, and the spec status stays `clarified` until the check exits 0. At most 2 revision
briefs: if the check still exits 1 after the second, stop, keep the status `clarified`,
record `revision-limit-reached` and report to the user with the finding list. Exit 2 →
usage error, fix the invocation.

**Scope dry-run (same step, after depth-check exit 0).** In the primary checkout, after the
P3 start-step sync (`_shared/push-cadence.md` — its rebase-conflict rule applies), run the
claim as a check — it reads the local reservations file and writes nothing:

```bash
node <repo>/_shared/a1-tools.cjs code-scope check --by <spec-id> --scope <code_scope as CSV>
```

Record the answer in a `## Scope check` section placed **above the first `## Wave` heading**
(the FR parser of Gate 4.5 folds anything after a wave heading into that wave; never put an
FR id in this section). Exit 0 → `free (<date>)`. Exit 1 with `status: CONFLICT` → the JSON
names the in-flight feature and the overlapping path: put it to the user now (wait for the
holder, narrow `code_scope`, or proceed and accept the block at the Phase 5 Scope Claim Gate),
write `conflict with <id> on <path> — <decision>` and revise `code_scope` when the decision
narrows it. Exit 1 with `status: INVALID_SCOPE` → fix the `code_scope` list. Exit 2 → usage
error, fix the invocation. The collision costs one question here and the whole plan at
Phase 5 (2026-10-19 spec 019 vs 016, 2026-10-08 a1-fix hook held by 013).

The status update runs only on depth-check exit 0. Link the wave-plan into the spec and the product roadmap:

```bash
node <repo>/_shared/a1-tools.cjs spec update-status <spec-path> planned --wave-plan-path "<plan-path>"
node <repo>/_shared/a1-tools.cjs product feature-init --id <spec-id> --plan-path "<vault-relative plan-path>"
```

Helper sets `wave_plan_path` and appends `phase: plan, completed: <iso>` to `phase_history`. `feature-init` wants the vault-relative path; skip it without a `docs/product/` entry.

## Hand-off to Phase 4.5 (Consistency Gate)

Before handing off: confirm every wave has `Suggested agent(s)` and dependencies form a DAG (no cycles, no wave depending on a later one). If either fails, ask Vincente to revise.

Tell the user:

> "Wave plan ready: N waves, suggested agents per wave included. Running the
> consistency gate against the spec now — it is deterministic and takes no time."

Then load `workflows/04.5-consistency-gate.md`. **Do not skip the gate**, even
if you are confident the plan is correct. The gate is cheap and prevents
late-stage drift.
