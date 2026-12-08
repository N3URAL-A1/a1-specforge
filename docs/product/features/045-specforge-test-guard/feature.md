---
id: 045-specforge-test-guard
project: a1-specforge
milestone: continuous
title: "a1-specforge tests cannot delete outside their own scratch root: single guard (tmp.sh, safe-tmp.cjs), lint gate, sandbox counter-test, migration of the test suites"
status: done
stage: done
depends_on:
  - 043-test-sandbox-wrapper
started: 2026-12-08
finished: 2026-12-08
spec_path: project/a1-specforge/spec/039-specforge-test-guard.md
plan_path: project/a1-specforge/plans/039-specforge-test-guard-wave-plan.md
schema_version: 1
---

a1-specforge tests cannot delete outside their own scratch root: single guard (tmp.sh, safe-tmp.cjs), lint gate, sandbox counter-test, migration of the test suites. Follow-up of the 2026-12-06 incident in which a broken `mktemp` turned an unguarded `rm -rf` into a deletion of HOME. Five waves: guard, lint and counter-test; shell suite migration in four blocks; test cjs migration; the xprov block after 038 merges; wiring and docs.
