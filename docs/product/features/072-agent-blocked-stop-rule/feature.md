---
id: 072-agent-blocked-stop-rule
project: a1-specforge
milestone: continuous
title: "Every a1 agent file carries the rule \"blocked: stop and report\", checked by a lint"
status: done
stage: done
depends_on: []
started: 2026-12-22
finished: 2026-12-22
spec_path: project/a1-specforge/spec/061-agent-blocked-stop-rule.md
plan_path: project/a1-specforge/plans/061-agent-blocked-stop-rule-wave-plan.md
schema_version: 1
---

Every a1 agent file ends with the same rule for a refused command: stop the step and report it. A lint compares the text (PR #307).
