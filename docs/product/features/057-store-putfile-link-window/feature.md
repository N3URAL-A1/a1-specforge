---
id: 057-store-putfile-link-window
project: a1-specforge
milestone: continuous
title: "Owner store putFile(exclusive) leaves nlink 2 for a moment: a concurrent reader of q-/a- gets store_unsafe (fail-closed); fix on the writer side, never by relaxing the nlink check (Samuel, PR 228 review)"
status: done
stage: done
depends_on: []
started: 2026-12-15
finished: 2026-12-15
spec_path: project/a1-specforge/spec/052-store-putfile-link-window.md
plan_path: null
schema_version: 1
---

Owner store putFile(exclusive) leaves nlink 2 for a moment: a concurrent reader of q-/a- gets store_unsafe (fail-closed); fix on the writer side, never by relaxing the nlink check (Samuel, PR 228 review) — feature summary (fill in).
