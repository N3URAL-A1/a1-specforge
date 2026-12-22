# Sub-Agent Brief Template (Phase 3 — Analyze)

This template is used by `workflows/03-analyze.md` to construct a focused brief
for each sub-agent dispatched via the `Agent` tool. The four sections below MUST
all be present in every dispatch.

## Brief structure (fill these four sections)

```
You are <AGENT_NAME>. Task: <FOCUS_HUMAN> analysis of an existing project.

## Project Context

- Project slug: <PROJECT_SLUG>
- Local path: <ANALYZED_PATH>
- Tech stack: <TECH_STACK_LIST>
- LOC: <LOC> in <FILE_COUNT> files
- Last commit: <LAST_COMMIT> on branch <BRANCH>
- Commit activity (30 days): <COMMIT_COUNT_30D>

Analysis file (for your reference, do NOT edit):
<ANALYSIS_PATH>

## Focus

<FOCUS_SPECIFIC_PROMPT>

(see mapping below per agent.)

## Output Contract (HARD)

Return ONLY a JSON list of findings. Per finding:

```json
{
  "severity": "BLOCKER" | "MAJOR" | "MINOR",
  "category": "short label (max 3 words)",
  "location": "file:line OR module/path",
  "description": "what is wrong, factual, 1-3 sentences",
  "recommendation": "what to do about it, actionable"
}
```

Severity definitions:
- BLOCKER: security hole, data-loss risk, compliance violation, broken core flow.
- MAJOR: significant risk / quality / maintainability issue; should be fixed before launch or soon.
- MINOR: polish, style, small improvement, backlog material.

Free-prose responses are rejected. If you find nothing: return empty JSON array `[]`.
If you need more context: return `[]` and a brief prose note explaining what you need.

**Delivery (HARD):** lanes are spawned unnamed (`_shared/spawn-policy.md` S1), so your
final report is the delivery path: hand the JSON array back as your final report (via
`SubagentHandback` when your instructions name it). Only if you were spawned as a
**named teammate** is your plain-text final response NOT visible to the orchestrator —
then you MUST call SendMessage with `to="main"` and the JSON array as the content.

**Chunk it (HARD, teammate path).** A SendMessage over roughly 16 kB is truncated and the
findings in it are lost. Send at most **4 findings per SendMessage call**, each labelled
`chunk <i>/<n>`, then a final short `done — <total> findings` message. Send each
chunk as soon as it is ready instead of waiting for the full set, so a lane that
is interrupted (session limit, quota) still delivers what it had. Learned by
truncation on 2026-09-10, n3ural-platform: 186 findings across 8 lanes.

**Reachability first.** If this brief names a live host, database or endpoint,
prove you can reach it BEFORE you scope the work, and report that probe as your
first line. A lane that finds the host unreachable halfway through produces only
unverified claims — 2026-09-09, ai-server: the entire run stayed repo-only
because the host was offline, so every live statement remained unproven. Say so
explicitly rather than substituting a config read for a measurement.

## Out of Scope

- HARD READ-ONLY. Return your findings as TEXT (tool output). Write NO files —
  ANYWHERE. Not in <ANALYZED_PATH>, not in docs/, not in /tmp, not in the vault.
  Using the Write or Edit tool at all is a contract breach; the orchestrator runs
  a git tripwire and will discard your findings if the worktree changed.
- NO code changes. NO test runs, NO builds, NO deploys.
- Do NOT modify any files in <ANALYZED_PATH>.
- Do NOT create new files (no report files, no "helpful" docs — findings are tool output only).
- NO discussion of alternative architectures unrelated to the focus.
- NO recommendations that don't fit a concrete `recommendation` field.
```

## Focus-specific prompts

### general

> Provide a high-level overview. What are the 5 most important observations
> about this project (architecture, quality, risks)? One observation per finding.
> Severity based on actual impact, not visual prominence.

### security

> Look for: hardcoded secrets, missing input validation, auth-bypass risks,
> RLS gaps (Supabase/Postgres), insecure default configs, outdated dependencies
> with known CVEs, PII in logs, missing rate limiting, XSS/CSRF vectors.
> Prioritize BLOCKER for anything enabling data exfiltration or account takeover. Ludwig checks GDPR Art. 5/6/9/13, the EU AI Act tier and, if the project is accounting-relevant, GoBD.

### architecture

> Evaluate module boundaries, coupling, abstraction consistency, missing ADRs for
> non-trivial decisions, growth bottlenecks. Are the key architecture decisions
> documented anywhere? Are modules cut such that parallel development is possible?
> BLOCKER only for structural damage (e.g. circular dependencies between core modules).

### quality

> Check code quality: complexity, duplication, missing tests in critical paths,
> dead code, inconsistent patterns, faulty error-handling practices, oversized files
> (>800 lines), deep nesting (>4 levels). BLOCKER only for systemic quality violations
> that block maintenance.

### onboarding

> From the perspective of a new developer: what would accelerate 80% of the onboarding
> journey? Identify missing READMEs, unclear entry points, non-obvious dependencies,
> mental model gaps. Findings here are primarily MINOR/MAJOR —
> real BLOCKERs (e.g. "project does not build without undocumented setup") are rare.

## Dispatch checklist (workflow uses this)

- [ ] All four brief sections present
- [ ] Project Context filled from frontmatter discover[]
- [ ] Focus prompt from table above for the chosen focus
- [ ] Output Contract verbatim, no shortening
- [ ] Out of Scope verbatim, no shortening
- [ ] Agent name set
- [ ] Analysis file path passed (read-only reference)
