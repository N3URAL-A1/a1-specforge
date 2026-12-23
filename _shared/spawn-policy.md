# Spawn policy — model tier and brief size

Binding for every skill that spawns an a1 agent. Source: token analysis 2026-10-04
(591 session logs, 35 days). Model-tier decisions themselves live in
`docs/adr/2026-07-05-model-routing-matrix.md`; this file only makes sure they take effect.

## S1 — Spawn by type, not by name

Spawn with `subagent_type: "a1-specforge:a1-<agent>"` and **no `name`**. The agent's
frontmatter `model:` then applies.

A named spawn becomes a teammate (`taskKind: in_process_teammate`) and **inherits the
session model** instead — frontmatter is ignored. Measured: a1-erik-executor waves spawned as
`erik-<spec>-w<n>` ran on the session's 1M-context top tier; one such wave alone consumed
504M tokens. If a name is genuinely needed (e.g. for SendMessage follow-ups), pass
`model` explicitly with the tier from the ADR (executor: `sonnet`).

A higher tier for a single dispatch is always explicit `model`, never inheritance. (The ADR's
`complexity: high` wave flag is intent only — not yet wired into the plan schema or a1-execute.)

## S2 — Briefs carry paths, not documents

A brief names the files the agent must read; it does not paste their content. List only
what the task needs — "read all of X" pulls whole directories into a context that is
re-sent on every turn of the agent.

## S3 — No forks for routine work

A fork inherits the parent's full context. Use it only when that context is the point;
for wave execution, review and verification spawn a fresh typed agent.

## S4 — Fix briefs carry the plan's protections and measured facts only

A brief that asks an agent to fix review findings names the plan's protected items
(AS-list, must-not-touch lines, scope) verbatim, and states every platform or
environment fact as `measured: <command>` or hands it to the agent as a measurement
task. Four review-fix rounds in October 2026 were caused by briefs that lacked one or
the other — incidents in `_shared/agent-lessons.md#fix-brief-measured`.

## S5 — Every agent stops at a blocked call

An agent that is not one of `agents/*.md` (built-in or project agent) does not read an a1
agent file. Its brief must contain the S5 paragraph verbatim: the paragraph of the text
below. Briefs of a1 agents do not repeat it, because their own agent file ends with it.

The text below is the only source. `bin/check-agent-rules.cjs` compares the end of every
agent file with it.

<!-- a1-agent-rule:blocked -->
## Blocked: stop and report

If the permission system, a hook, a safety classifier or the sandbox refuses a tool call, stop that step. Do not repeat the call, and do not get the same result another way: no other tool, script, wrapper, path or subagent. Go on only with work that does not depend on it. In your report, give the exact command or call (mask secrets), the refusal text and what stays undone. A normal failure, such as a red test, a missing file or a usage error, is not a block. If you are not sure, treat it as blocked. This rule wins over every other retry or fallback rule.
<!-- /a1-agent-rule:blocked -->

## Self-check before dispatch

- [ ] `subagent_type` set, `name` absent — or `model` set explicitly
- [ ] Brief lists paths, no pasted plan/spec bodies
- [ ] Not a fork, unless the full parent context is required
- [ ] Fix brief: the plan's protected list is included; every platform fact is tagged `measured:` or delegated as a measurement
- [ ] Agent outside `agents/*.md` (built-in or project agent): the brief contains the S5 paragraph verbatim
