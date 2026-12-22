---
id: 067-agents-lock-refresh
project: a1-specforge
milestone: continuous
title: "fix integrity-check can refresh one entry of pattern/a1-learnings/_canonical/agents.lock.json on request (today it only creates the file when it is missing)"
status: done
stage: done
depends_on: []
started: 2026-12-22
finished: 2026-12-22
spec_path: project/a1-specforge/spec/060-agents-lock-refresh.md
plan_path: project/a1-specforge/plans/060-agents-lock-refresh-wave-plan.md
schema_version: 1
---

The a1-fix integrity check exits 1 on drift, covers the Markdown files of the installed agents and skills recursively (not the plugin's own files, see 071), and refreshes one named entry on request with a visible reason (PR #308).
