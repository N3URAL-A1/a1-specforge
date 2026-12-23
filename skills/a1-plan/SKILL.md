---
name: a1-plan
description: >
  Full planning pipeline for an implementation phase: Research → Map → Plan (with Depth Pass) → Audit, producing
  an executor-ready PLAN.md with waves, tasks, and verifiable success criteria. State lives in
  `.a1/phases/<name>/`. MUST trigger when the user says: "plan phase" (alias: "phase planen"),
  "plan a new phase" (alias: "neue phase planen"), "create a plan" (alias: "plan erstellen"),
  "create PLAN.md" (alias: "PLAN.md erstellen"), "a1-plan", "plan this milestone",
  "plan M2-P1", "I need a plan for X", "let's plan the next phase", or any request to turn a
  goal/spec into an actionable, audited plan before execution. Auto-loops back through plan→audit
  on FAIL verdicts (max 2 failed rounds per phase). Do NOT activate for: feature ideation from scratch (use
  a1-new-feature), bug fixes (use a1-fix), running an existing PLAN.md (use a1-execute),
  or codebase analysis without plan output (use a1-analyze).
allowed-tools:
  - Read
  - Write
  - Edit
  - Bash
  - Glob
  - Grep
  - Agent
---

# a1-plan — Phase Planning Pipeline

Language: English-first; German trigger aliases supported. **Paths:** `<repo>` is the a1-specforge install: `${CLAUDE_PLUGIN_ROOT}`. If this shows a variable name instead of a path, use the output of `cd -P ~/.claude/skills/_shared/.. && pwd`. Put the absolute path in before you run a command or write a brief, also in files you read later. `_shared/...` means `<repo>/_shared/...`, `templates/...` means `<repo>/skills/<this skill>/templates/...`. `<project_root>` is the root of the project you work on. If `<repo>/_shared/a1-tools.cjs` does not exist, stop and report.

Thin orchestrator. Phase logic is in `workflows/`. Sub-agents do the thinking.

## When to use

Activate when the user wants to **plan a phase** of implementation work — not execute it, not ideate it.

The output is a PLAN.md that's ready for `a1-execute`.

## Spawn Policy (HARD RULE)

Spawn a1 agents by `subagent_type` without `name` (else pass `model` explicitly); briefs carry
paths, not documents. Details + self-check: `_shared/spawn-policy.md`.

## Phases

| # | Phase | Workflow | Agent | Output |
|---|---|---|---|---|
| 1 | Research | `workflows/01-research.md` | a1-rico-researcher | RESEARCH.md |
| 2 | Map | `workflows/02-map.md` | a1-marco-mapper | MAP.md |
| 3 | Plan | `workflows/03-plan.md` (incl. Depth Pass, `plan depth-check`) | a1-pablo-planner | PLAN.md (`## Depth Pass`) |
| 4 | Audit | `workflows/04-audit.md` | a1-adam-auditor | AUDIT.md |
| 4b | Cross-provider review | loaded by `workflows/04-audit.md` after `xprov permit-check` | — (orchestrator; `a1-tools xprov gate`, Codex via vendored runner) | XREVIEW.md, `xreview/index.json`, `PLAN-REVIEW-LOG.md` (only with `A1_KEEP_REVIEW_LOGS=1`) |

**Audit loop:** Verdict FAIL (any BLOCKER) routes back to Phase 3 (a1-pablo-planner in revision mode), then a delta re-audit (previous findings + changed sections only). PASS-WITH-MAJORS (0 BLOCKER) is a pass: the MAJORs become plan tasks or Known Issues, no new audit round. After every audit `a1-tools review round` counts the rounds per phase in the gate log (gate `review-round-limit`), across invocations: the second round without a pass stops the loop for an owner decision (simplify / split / accept, AskUserQuestion).

**Cross-provider review (Phase 4b, gate `plan-review-xprov`):** runs only after a
PASS or PASS-WITH-MAJORS audit, for every plan in a permitted repository (spec 025: no size or surface exemption). Routing by the driver's stdout `verdict` and `enforcement` — `pass` →
"plan ready, cross-provider approved"; `fail-with-findings` → one revision round
(Pablo with the findings, Adam again, host-authored dispositions, `--round 2`);
any other fail → warning block while the registry row says `warning`, halt once
it says `blocking`. A waiver is a human action only (see the workflow, Step 5).
a1-execute refuses to start Wave 1 without a pass entry matching the current
PLAN.md sha256.

**Design review (Phase 4b Step 1b, gate `design-review-xprov`):** each ADR (`docs/adr/`) or architecture document (`docs/architecture/`) that PLAN.md names and that has no pass goes to Codex, one file per call (`xprov design-targets --plan`); `warning` row, never a halt.

**Retro:** the run closes with a mandatory Retro after Phase 4b — see
`workflows/04-audit.md` (owner) and Phase 4b Step 4 for the
`plan-review-xprov` `gates_fired` line — feeding `a1-evolve`'s pattern clustering.

## Storage

All artifacts live in `.a1/phases/<phase-name>/` in the project directory:

```
.a1/
└── phases/
    └── <phase-name>/
        ├── RESEARCH.md
        ├── MAP.md
        ├── PLAN.md
        ├── AUDIT.md
        ├── XREVIEW.md            (Phase 4b, one section per review round)
        ├── PLAN-REVIEW-LOG.md    (Phase 4b, append-only, only with `A1_KEEP_REVIEW_LOGS=1`)
        └── xreview/
            ├── index.json
            └── plan-review-xprov-plan-r<N>.findings.json
```

The phase directory is created automatically. Phase names are kebab-case from the user's description.

## Routing

1. Ask for: project path (default: current directory) + phase name/goal
2. Create `.a1/phases/<name>/` if not exists
3. Run Phase 1 and 2 together (parallel group research-map, one turn), then 3 → 4 → 4b in sequence
4. If AUDIT fails → Phase 3 (revision mode) → Phase 4 (re-audit)
5. If Phase 4b returns `fail-with-findings` → Phase 3 (revision mode, external
   findings) → Phase 4 → Phase 4b with `--round 2` (max 2 rounds)
6. Present final PLAN.md location and brief summary

## Hard rules

- Never skip phases — research and mapping take minutes and prevent rework
- Never edit PLAN.md directly — always go through a1-pablo-planner. Pablo owns
  PHASE-level PLAN.md files under `.a1/phases/`; FEATURE-level wave plans (vault
  `project/<slug>/plans/`) are planned by a1-vincente-vibe-optimizer via
  a1-new-feature Phase 4.
- If the user provides a spec file, pass its path to a1-rico-researcher and a1-pablo-planner
- Present the PLAN.md summary to the user after Phase 4b has routed (not after the
  audit alone) — they should confirm before executing
- Never run `xprov waive` from this skill — a waiver is a human decision the
  workflow only describes (Phase 4b Step 5)
