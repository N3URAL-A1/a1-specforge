# a1-specforge

**Spec-driven development pipeline for Claude Code — from idea to reviewed PR, with a built-in self-learning loop.**

<!-- TODO(Robert): embed docs/assets/demo.gif once rendered — see docs/launch/demo-recording-steps.md -->
<!-- ![a1-specforge demo](docs/assets/demo.gif) -->
<!-- Demo: the schema gate fails a migration missing Row-Level Security, the corrected migration passes, and a shareable gate-pack validates. -->


Claude Code is powerful, but without structure every session restarts from scratch: unclear specs, inconsistent plans, no trace of what was decided. a1-specforge gives Claude Code a backbone — auto-activating skills that guide every phase of a feature build, enforce consistency at deterministic gates, hand off between sub-agents automatically, and feed observations back into a self-optimizing learning loop.

<!--
  README scope note (keeps the bijective install/README check honest):
  bin/install.sh is the single source of truth for the installed set. Its
  grepped set = 19 skills + 21 agent names + the project slug. This README names
  exactly that set (skills AND agents both with the shared prefix) and no other
  matching token. The shared CLI is referenced only as the _shared/
  path, never by its filename, to avoid introducing a non-installed token. The
  personal checkpoint skill is NOT part of the public set (see
  docs/checkpoint-migration.md).
-->

## Quickstart

No environment variables required. From a clean machine:

```bash
git clone https://github.com/N3URAL-A1/a1-specforge.git
cd a1-specforge
./bin/install.sh
```

`install.sh` symlinks all skills and agents into `~/.claude/skills/` and `~/.claude/agents/`. Edits in the repo are live immediately — no reinstall. This is the **contributor / dev path** (live-edit symlinks).

### Install via plugin marketplace (users)

If you just want to use a1-specforge (no local edits), install it as a Claude Code plugin from the self-hosted marketplace — three commands:

```bash
claude plugin marketplace add N3URAL-A1/a1-specforge
claude plugin install a1-specforge@a1-specforge
claude plugin list        # confirm a1-specforge@a1-specforge is installed
```

All 19 skills and 21 agents load from the plugin. To remove: `claude plugin uninstall a1-specforge` then `claude plugin marketplace remove a1-specforge`. Contributors who want to edit skills in place should use `./bin/install.sh` above instead.

Then just describe what you want in Claude Code; the matching skill activates:

```
"new feature for my-project: edit user profile"
→ a1-new-feature activates → spec written → wave-plan built
→ consistency gate checks spec ↔ plan → code agents implement → PR reviewed
```

**Requirements:** Claude Code CLI, Node.js ≥ 18, git.

## Skills (19)

All 19 skills below match the `SKILLS` array in `bin/install.sh` exactly.

| Skill | Phase | Purpose |
|---|---|---|
| `a1-new-feature` | Build | End-to-end feature pipeline: Discover → Specify → Clarify → Plan → Consistency Gate → Implement → Verify. Size-triaged (S/M/L): small features run every phase and gate in compact form. |
| `a1-new-project` | Build | Bootstrap a brand-new project from zero to a working feature backlog: Bootstrap → Scope-Interview → Roadmap → Backlog → first feature. |
| `a1-fix` | Build | End-to-end bug pipeline with a project-scoped learning loop: Pre-Flight → Report → Diagnose → Fix → Verify → Postmortem. |
| `a1-plan` | Plan | Full phase-planning pipeline: Research → Map → Plan → Audit, producing an executor-ready `PLAN.md` with waves and verifiable success criteria. |
| `a1-execute` | Execute | Wave-by-wave execution of a `PLAN.md` with a user checkpoint between waves and final goal-backward verification. |
| `a1-roadmap` | Plan | Create and manage roadmaps — break a product vision into milestones and phases and scaffold the `.a1/` directory for `a1-plan`. |
| `a1-analyze` | Insight | Read-only codebase analysis in five phases (parallel sub-agents): general, security, architecture, quality, onboarding. |
| `a1-modernize` | Insight | Understand, fix, or modernize an undocumented codebase. Two modes: `spec-only` (derive spec, read-only) and `full` (spec + gaps + wave-based fix plan). |
| `a1-progress` | Insight | Read-only project snapshot — scans `.a1/` state plus git/test/build state and recommends the next skill to run. |
| `a1-checklist` | Gate | Pre-flight readiness gate — 11 deterministic checks on a wave-plan (BLOCKER / MAJOR / MINOR), incl. the spec↔plan consistency gate (checks #9/#10: bijective FR coverage + frontmatter link) and the spec↔roadmap status check (#11) that `a1-new-feature`'s Phase 4.5 runs via `--only 9,10,11`. |
| `a1-quick` | Build | XS quick lane for tiny, low-risk features/fixes — single session, zero mandatory sub-agent spawns, branch-based isolation, one run-record artifact, one checkpoint. Reachable via a deterministic eligibility gate from `a1-new-feature` Discover and `a1-fix` Phase 0. |
| `a1-constitution` | Setup | Generate/update a project's `constitution.md` — behavioral rules separated from CLAUDE.md's project facts, with 4-layer override precedence. |
| `a1-phantom` | Verify | Phantom-task detection — flags `[X]` tasks in `PLAN.md` with no matching git change. Warning-level, never blocks (always exits 0). |
| `a1-reconcile` | Verify | Spec-vs-implementation drift detection — classifies findings as MISSING / EXTRA / DIVERGED / STALE. |
| `a1-pr-review` | Review | Turns a finished branch into a reviewed PR: Detect → Review (reviewer sub-agent) → Draft → Submit. BLOCKER findings halt. |
| `a1-worktree` | Isolation | Isolated Git worktree lifecycle: Prepare → Enter → Exit (keep / discard / handoff), so agents work in a parallel checkout. |
| `a1-evolve` | Learn | Self-optimization engine — reads accumulated observations and `_learning.md` files, clusters recurring patterns, scores by impact, proposes concrete skill diffs. |
| `a1-ux-studio` | Design | UX/UI design studio: brief, diverge into rendered design variants, converge, assets, a11y gate and handoff. Writes only to the vault run folder, never into the target repo. |
| `a1-verify` | Verify | Per-feature verification map: `create` derives the feature list from the dispatcher and, with the owner, fills a read-only `reach`/`expect` check per feature; `maintain` keeps the map in step with the code. Every mechanical step is an `a1-tools verify map` or `verify feature` call; no agent spawn. |

## Agents (21)

`install.sh` also symlinks 21 shared framework agents (counted from `agents/*.md`). Each installed file is the agent name below plus `.md`. Deliberate exclusions from install are tracked in `bin/install-exclusions.txt` (empty today — all agents install).

| Agent | Role |
|---|---|
| `a1-rico-researcher` | Research context, domain, prior art |
| `a1-marco-mapper` | Map codebase structure and architecture |
| `a1-pablo-planner` | Turn spec + research into an executable wave-plan |
| `a1-adam-auditor` | Audit plan quality and coverage gaps |
| `a1-erik-executor` | Execute one wave of a plan with commits |
| `a1-victor-verifier` | Goal-backward verification of a phase |
| `a1-falk-fault-finder` | Bug triage and root-cause analysis |
| `a1-reinhard-reviewer` | Code / PR review (line-level, security) |
| `a1-rafael-reverse-spec` | Derive a spec from existing code |
| `a1-theo-test-engineer` | Test design and coverage |
| `a1-tobi-tester` | Product / launch-readiness audit |
| `a1-rene-requirement-engineer` | Idea → requirements and backlog |
| `a1-alex-architekt` | System design and ADRs |
| `a1-walter-web-developer` | Web / full-stack implementation |
| `a1-aik-ai-engineer` | AI/ML, RAG, agent logic |
| `a1-uwe-ux-expert` | UX research and UI design |
| `a1-vincente-vibe-optimizer` | Build/code-task orchestration |
| `a1-ludwig-legal` | Legal / compliance (GDPR, EU AI Act) |
| `a1-samuel-security` | Security specialist — threat modeling, auth/authz, supply-chain, secrets, injection-surface review |
| `a1-diana-docs` | Documentation specialist — README, API docs, guides, docs-vs-code drift |
| `a1-dario-devops` | DevOps/deploy specialist — deployments, CI workflows, env/secrets, rollback runbooks |

## Shared CLI

Deterministic helpers for all pipelines live under `_shared/` (`~6.8k` LOC): atomic frontmatter writes, number/suffix reservations, spec/fix/analyze scaffolding, phantom and schema checks, cost tracking, and the learning-store resolver. Skills call it; you rarely invoke it directly.

### Enforced self-checks (spec 017)

Nine commands turn the pipeline's self-reports into measured results. Only calls of a subcommand that a registry `invoke` cell names write a line (for example `verify run`, `test-fidelity`, `realpath-check run`, `schema-check run`, `retro validate`; `gates fired` and `gates lint` do not), and only outside an intent child. The line goes to a git-excluded, hash-chained gate log (`.a1/phases/<scope>/gate-log.jsonl`, scope from `--phase`; without it `_unscoped`), and `retro validate --gate-log` checks a retro's `gates_fired` against it.

| Command | What it enforces |
|---|---|
| `gates lint` | Every blocking deterministic gate in `_shared/gates-registry.md` has a skill that calls it (`invoke` column). CI step. |
| `gates fired --log <file>` | Prints the `gates_fired` block of a retro from the gate log. |
| `verify run` / `verify check` | Runs the project's suites (`.a1/verify.json`), records exit codes in `VERIFICATION.md`, and rejects a PASS claim without a green `verify_run`. Commands with `requires_host` (and `*-bash32` ids off bash 3) are skipped on other hosts and listed as `skipped_on_host`; a run that skips every command fails (`all_commands_skipped_on_host`); suites listed in `env_red` for this platform are named, not hidden. With a committed feature map (`.a1/verify/feature-map.json`), `verify feature <id>\|--all\|--affected` runs its read-only per-feature checks and records `feature_verify`; `verify map check` reports drift; `verify check` then warns (`feature_verify: warn`, default) or refuses (`block`) a PASS without a passing record. |
| `test-fidelity --diff-base <ref>` | Flags tests that mock the subject, skip, return early, or no CI run reaches. Reports `status` clean, findings, not_applicable or no_scan; no_scan (changed test-like files, none scanned) exits 1 until `test_globs` covers them. |
| `disposition add` / `review` | The only way to clear a finding: a committed, reviewed entry in `.a1/dispositions.json`. No `--skip` flag exists. |
| `fix class-sweep` | a1-fix lists every sibling site of a defect class before a bug may be marked fixed. |
| `pr merge-check` | The last check before `gh pr merge`: suites on head and base, required checks, flaky list, dispositions. Reports `skipped_on_host` with a run-on-target-OS hint and names environment-red suites (red on head and base) under `suites.env_red`; the first PR adding `.a1/verify.json` reports `verify_config_first`. |

Every new command exits 2 on an internal error and never 0. Details: [`docs/adr/2026-10-14-gate-invoke-and-log.md`](docs/adr/2026-10-14-gate-invoke-and-log.md); how to run them as a contributor: [`CONTRIBUTING.md`](CONTRIBUTING.md).

### CI cost guard (spec 036)

Three offline commands keep a repository's GitHub Actions bill under control. The rules (CI-000..CI-013), severities, waiver syntax and enforcement points live in [`_shared/ci-cost-guard.md`](_shared/ci-cost-guard.md).

| Command | What it does |
|---|---|
| `ci audit [--repo-root <abs>] [--json] [--fail-on error\|warn] [--phase <scope>]` | Audits `.github/workflows/*.yml\|yaml` against the 14 cost rules (double runs, missing cancelling concurrency, no docs-only skip or draft gate for heavy jobs, no `timeout-minutes`, ...). A finding is waived in the file with `# ci-audit-waive: <IDs> reason: <text>`. Exit 0 no unwaived finding at or above `--fail-on` (default `error`), 1 at least one, 2 usage or internal error. This repo runs it in the `checks` job. |
| `ci template [--default-branch <name>] [--write <path>]` | Renders the reference workflow that audits clean, with the default branch filled in (default `main`). `--write` creates the file and never overwrites (exit 1 if it exists). |
| `ci docs-paths [--repo-root <abs>] [--json] <path-or-glob>...` | Before a docs-only skip: lists for each path whether anything in the tracked tree reads it (`read` / `unread`). `unread` is necessary evidence, not proof. Exit 0 all unread, 1 at least one read, 2 usage error. |

### Live probes (spec 020)

| Command | What it does |
|---|---|
| `probe run --project <dir> [--phase <scope>] [--wait <seconds>] [--json]` | Reads `<dir>/.a1/live-probes.yaml` and measures the real effect from outside after a merge: HTTP status/body/JSON, TCP open/closed, allow/deny pairs. Exit 0 all passed or `no_probes`, 1 a probe failed, 2 hostile file or usage error. Runs owner-side only (an intent child gets exit 77). A change to the probe file blocks `pr merge-check` until a second reviewer upholds it. |

The file format, the policy per host class and every reason code: `a1-tools --help` (section `probe run`). Secrets only as `{env: NAME}`; the run prints codes and numbers only, never a response body or a secret value.

### Pipeline metrics (spec 018)

Two read-only reports over vault markdown. They need `A1_VAULT_ROOT`, make no network call and write nothing.

| Command | What it reports |
|---|---|
| `metrics escaped --project <slug> [--last N] [--json] [--group-by should-have-caught] [--fail-above n]` | Blocker postmortems found by the user, post-merge CI or production that a gate or reviewer should have caught, inside the last N finished runs. Exit 1 only with `--fail-above` and a count above `n`. |
| `metrics cost [--project <slug>] [--last N] [--json]` | Sums the `Cost:` line of each `VERIFICATION.md` and fixed fix report; prints the total, coverage and the unreported runs. |

`fix init-postmortem` takes `--found-by` and `--should-have-caught`, and requires `--remedy-kind lint|ci|test|gate|guard|none` with `--remedy-target` (or `--remedy-reason` for `none`); `fix write-suggestion --kind check|lesson` records a check proposal or a lesson; `fix validate-postmortem <file>` checks the fields. Usage errors exit 1, a missing vault or an I/O error exits 2.

### KRITIS profile (spec 006)

`a1-new-feature --profile kritis` (also resolved from the spec, `docs/product/index.json` or a constitution marker) adds the three building blocks of the retired SpecForge to the normal pipeline: EARS requirements (checked by `profile ears-check`), the NIS2/KRITIS NFR catalogue (`profile nfr-inject`) and a STRIDE threat model at Gate C written by `a1-samuel-security` (checked by `profile threat-model-check`), plus an optional stakeholder simulation (`--simulate <csv>`). A run without the profile behaves as before: every profile edit sits in a guarded block that the run skips. A KRITIS run reads no agent memory or learning store, but a skill cannot unload context the harness already injected (project `CLAUDE.md`, auto-memory): start such runs in a fresh session with auto-memory off. The old `specforge` trigger stays as a deprecated alias skill (`_extras/specforge-alias`, installed by `bin/install-specforge-alias.sh`, dry run by default, `--apply` to install).

### Vault mirror and cockpit (spec 010)

With `A1_VAULT_ROOT` set, the CLI keeps a one-way, read-only copy of each project's product and phase state in an external vault. Two machines can share one vault through a per-project writer host. Commands, rules and variables are in [`docs/vault.md`](docs/vault.md).

## Configuration

**No configuration is required.** The learning store resolves automatically via a 3-tier fallback chain (precedence: env > repo-local > legacy):

| Tier | Source | When used |
|---|---|---|
| 1 | `A1_VAULT_ROOT` (env) | Set explicitly → used as-is; directory created on first write. |
| 2 | repo-local `.a1/learnings/` | Default inside any git repo — auto-created on first write. |
| 3 | legacy `~/N3URAL-Vault` | Only if it already exists **and** you are not inside a git repo; emits a deprecation warning. |

If none resolve (not in a git repo, no env, no legacy vault), the CLI hard-fails with exit 2 and tells you to set `A1_VAULT_ROOT` or run inside a git repo — **no silent degradation**. The resolved root and its source are printed once per process to stderr.

| Variable | Default | Description |
|---|---|---|
| `A1_VAULT_ROOT` | *(unset)* → repo-local `.a1/learnings/` | Optional. Point the learning store at an external vault (e.g. an Obsidian notes directory). |

```bash
# Optional — only if you want an external vault instead of repo-local .a1/learnings/
export A1_VAULT_ROOT="/path/to/your/notes"
```

## Language policy

English-first; German trigger phrases remain supported as aliases. Some workflow bodies are still mixed-language — full unification is deferred to M8.

## Testing

66 fixture runners live under `_test-fixtures/*/run*.sh` (counted with `ls _test-fixtures/*/run*.sh | wc -l`; this includes the vault-fallback, phantom and `run-wave13.sh` runners) plus one nested runner, `_test-fixtures/a1-schema-check/parser/run-parser.sh`. Run them all:

```bash
bash bin/run-suites.sh
```

CI runs the same suites, a `node --check` on the CLI, and an `install.sh` smoke test on a clean `$HOME`.

## vs. GSD / spec-kit

| | GSD | spec-kit | a1-specforge |
|---|---|---|---|
| Execution loop | ✅ | ❌ | ✅ |
| Spec writing | ❌ | ✅ | ✅ |
| Multi-agent orchestration | ❌ | ❌ | ✅ |
| Auto-activating skills | ❌ | ❌ | ✅ |
| Deterministic consistency gates | ❌ | ❌ | ✅ |
| Drift + phantom detection | ❌ | ❌ | ✅ |
| Self-learning loop (observations → evolve) | ❌ | ❌ | ✅ |
| Cost tracker | ❌ | ❌ | ✅ |
| Reusable gate-packs (`packs/`) + `docs/CONSTITUTION.md` | ❌ | ❌ | ✅ |

## Structure

```
a1-specforge/
├── <skill>/            # 16 skill directories (see table above)
├── agents/             # 21 shared framework agents (one .md each)
├── _shared/            # deterministic CLI helpers (frontmatter, reservations, checks)
├── _extras/            # non-pipeline skills (hero-animation-builder) — not installed by install.sh
├── packs/              # reusable gate-packs (e.g. postgres-rls)
├── bin/install.sh      # symlink setup
├── docs/               # roadmap.md (history), vault.md, CONSTITUTION.md, feature-entry-conditions.md, …
└── _test-fixtures/     # fixture test suites
```

## Roadmap

→ [`docs/product/ROADMAP.md`](docs/product/ROADMAP.md)

---

Built by [N3URAL.AI](https://n3ural.ai) · Runs on [Claude Code](https://claude.ai/code)
