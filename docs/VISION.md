# a1-specforge — Product Vision

**Created:** 2026-07-04 · **Updated:** 2026-12-22 · **Owner:** N3URAL.AI

> **Positioning (owner decision, 2026-12-22):** a1-specforge is an internal tool of N3URAL.AI with public source code. It is built for the owner's projects and machines. Others may read, use and fork it (MIT), but there is no launch, no support promise and no community goal.

## One sentence

**The self-improving development framework: a spec-driven pipeline for Claude Code that learns from every run and rewrites its own gates.**

## Why this exists

AI coding agents are strong at writing code and weak at everything around it: unclear specs, silent scope drift, false "done" reports, bugs found in production instead of at the gate. Every framework in this space (spec-kit, GSD, Taskmaster) ships a *static* process. a1-specforge ships a *learning* one:

```
run → retro (_learning.md / .a1/learnings/) → cluster (a1-evolve)
    → diff on the skill/agent prompts themselves → harder gates on the next run
```

This loop is real, not aspirational: 15 patterns applied since May 2026 with dated provenance (e.g. an 8×-recurring DB-schema bug class became a per-table checklist in the planner; false agent self-reports became Gate 0; incomplete surface coverage became Gate 0.5). **The framework that built the most features has the best gates — and can share them.**

## Who it's for

1. **Primary today:** a solo non-developer founder (Robert) shipping real SaaS products (a1-office, niimo) entirely through Claude Code. Every reliability gain here is validated on production software.
2. **Not a target group, but welcome:** other Claude Code users who read the source or adopt parts of it.

## Strategic pillars

### 1. Reliability first ("it must work for me")
The product is only credible if it ships Robert's products with fewer escaped bugs and lower cost. Priorities: shift detection left (11/17 bug catches currently happen at the last two gates), deterministic CLI checks over prompt appeals, token-cost visibility per spec/wave.

### 2. Portability ("works on the owner's machines")
No absolute home paths in skills and agents. Names of the owner's sessions, servers and vault do occur in the library and the skills; they are not moved into a profile for now. Learning store is repo-local (`.a1/learnings/`) by default; an Obsidian vault is an optional sink via `A1_VAULT_ROOT`. One install command, one source of truth for the skill list.

### 3. Learning across projects
The learning loop serves the owner's own projects. The parts for an exchange with others exist and stay, but are not developed further:
- **Gate-Packs:** anonymized, importable pattern bundles. Shipped: "Postgres-RLS pack" (`packs/postgres-rls/`). Candidates for future packs: "Next.js deploy pack", "Flutter parity pack". Users import battle-tested gates instead of collecting their own bugs.

## Creative directions (prioritized)

> Note: this table reflects original prioritization intent, not shipped order.
> In execution, #5 (GitHub Actions gates) and #6 (Plugin distribution) shipped
> in M7/M8 ahead of #2 (a1-dashboard) and #4 (a1-test), which remain in
> the backlog of `docs/product/ROADMAP.md`. Treat `docs/product/ROADMAP.md`
> and `docs/product/NEXT.md` as the authoritative sequencing
> (`docs/roadmap.md` is history); this table is the original rationale.

| # | Idea | What it is | Why |
|---|------|-----------|-----|
| 1 | **Gate-Packs / Learning-Exchange** | Shareable pattern bundles + import command | The network-effect moat; nobody else can copy a corpus |
| 2 | **a1-dashboard** | Local web UI over `.a1/` state: phases, waves, verifications, learnings, token spend | Makes the pipeline visible to non-developers — the founder persona |
| 3 | **Cost tracker** (`a1-tools cost`) | Token spend per spec/phase/wave, reported in VERIFICATION.md | "What did this feature cost?" — unanswered today |
| 4 | **a1-test** | Spec-driven Playwright/Vitest generation from acceptance criteria | Closes the ACs → executable tests gap; kills mock-test blind spots |
| 5 | **GitHub Actions gates** | a1-check / a1-checklist / a1-phantom as CI checks on PRs | Extends gates beyond the local session; team-readiness |
| 6 | **Plugin distribution** | Claude Code plugin-marketplace packaging | `install` in one command instead of clone+symlink |

## What we deliberately don't do

- No commercial layer (no SaaS, no paid tier) and no launch campaign.
- No new self-protection feature (hull, guard, lint) without a measured incident; follow-ups go into a fix report (owner decision, 2026-12-22, after 065 and 066).
- No Jira/Confluence integration, no V-model, no full spec-kit adoption (unchanged from v2).
- No multi-LLM abstraction — this is a Claude Code framework, deeply integrated, not a lowest-common-denominator tool.

## Success criteria (12 months)

- Robert ships every N3URAL feature through the pipeline with **zero escaped BLOCKER bugs** over a rolling 10-run window and visible cost per feature.
- A second machine of the owner goes from plugin install to first verified feature **without editing a single file**.
