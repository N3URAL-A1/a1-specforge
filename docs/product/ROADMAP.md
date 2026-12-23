---
schema_version: 1
type: roadmap
project: a1-specforge
title: "a1-specforge — Roadmap"
status: active
updated: 2026-12-23
source: "migrated from docs/roadmap.md v3.0 (2026-07-10)"
milestones:
  - id: m0-repo-extract
    title: "Repo Extract"
    status: done
    target: 2026-05
  - id: m1-integrity-gates
    title: "Integrity Gates"
    status: done
    target: 2026-05
  - id: m2-phantom-proof-execution
    title: "Phantom-Proof Execution"
    status: done
    target: 2026-05
  - id: m3-quality-surface-expansion
    title: "Quality Surface Expansion"
    status: done
    target: 2026-05
  - id: m4-self-learning-loop
    title: "Self-Learning Loop"
    status: done
    target: 2026-05
  - id: m5-brownfield-modernization
    title: "Brownfield Modernization"
    status: done
    target: 2026-05
  - id: m6-works-for-rob
    title: "Works for Rob"
    status: done
    target: 2026-07
  - id: m7-oss-ready
    title: OSS-Ready
    status: done
    target: 2026-08
  - id: m8-launch-community
    title: "Launch & Community"
    status: in-progress
    target: 2026-09
  - id: continuous
    title: "Continuous / Unscheduled"
    status: in-progress
    target: null
features:
  - id: 001-roadmap-gate-parallel-features
    milestone: continuous
    title: "Roadmap Gate + Parallel Feature Lifecycle"
    status: done
    stage: null
    depends_on: []
    started: 2026-07-10
    finished: 2026-07-10
    spec_path: project/a1-specforge/spec/001-roadmap-gate-parallel-features.md
    plan_path: null
  - id: 002-product-docs-layer
    milestone: continuous
    title: "Project Product Docs: docs/product layer + adopt mode"
    status: done
    stage: done
    depends_on:
      - 001-roadmap-gate-parallel-features
    started: 2026-07-10
    finished: 2026-09-13
    spec_path: project/a1-specforge/spec/002-product-docs-layer.md
    plan_path: null
  - id: 007-retro-gate-id-validator
    milestone: continuous
    title: "Machine guards for false-green evidence: gate-id validator, workflow lint, glob liveness"
    status: done
    stage: done
    depends_on: []
    started: 2026-09-12
    finished: 2026-09-12
    spec_path: project/a1-specforge/spec/007-retro-gate-id-validator.md
    plan_path: project/a1-specforge/plans/007-retro-gate-id-validator-wave-plan.md
  - id: 008-false-green-test-guards
    milestone: continuous
    title: "Machine guards against false-green tests in the project repos"
    status: done
    stage: done
    depends_on: []
    started: 2026-09-13
    finished: 2026-09-13
    spec_path: project/a1-specforge/spec/008-false-green-test-guards.md
    plan_path: null
  - id: 005-vault-first-artifacts
    milestone: continuous
    title: "Vault-first artifacts"
    status: cancelled
    stage: null
    depends_on: []
    started: null
    finished: null
    spec_path: project/a1-specforge/spec/005-vault-first-artifacts.md
    plan_path: null
  - id: 006-specforge-kritis-profile
    milestone: continuous
    title: "SpecForge into a1 as an optional --profile kritis lane"
    status: in-flight
    stage: started
    depends_on: []
    started: 2026-10-28
    finished: null
    spec_path: project/a1-specforge/spec/006-specforge-kritis-profile.md
    plan_path: null
  - id: 004-xs-quick-lane
    milestone: continuous
    title: "XS Quick Lane (a1-quick)"
    status: done
    stage: null
    depends_on: []
    started: null
    finished: null
    spec_path: project/a1-specforge/spec/004-xs-quick-lane.md
    plan_path: null
  - id: 003-product-schema-v11-vision-audits
    milestone: continuous
    title: "Product schema v1.1: vision + audits (spec id contains a dot: 003-product-schema-v1.1-…)"
    status: done
    stage: null
    depends_on: []
    started: null
    finished: null
    spec_path: project/a1-specforge/spec/003-product-schema-v1.1-vision-audits.md
    plan_path: null
  - id: 009-cross-provider-review-gate
    milestone: continuous
    title: "Cross-provider review gate — Codex as a registered, read-only plan and wave reviewer"
    status: done
    stage: done
    depends_on: []
    started: 2026-09-24
    finished: 2026-10-04
    spec_path: project/a1-specforge/spec/009-cross-provider-review-gate.md
    plan_path: null
  - id: 010-vault-cockpit-contract
    milestone: continuous
    title: "Vault cockpit contract — every a1 status readable in Obsidian on Mac, server and phone"
    status: in-flight
    stage: started
    depends_on: []
    started: 2026-10-14
    finished: null
    spec_path: project/a1-specforge/spec/010-vault-cockpit-contract.md
    plan_path: null
  - id: 011-intent-queue-consumer
    milestone: continuous
    title: "Intent queue consumer — the a1 half of triggering skills from the phone via the vault"
    status: in-flight
    stage: started
    depends_on:
      - 010-vault-cockpit-contract
    started: 2026-09-26
    finished: null
    spec_path: project/a1-specforge/spec/011-intent-queue-consumer.md
    plan_path: null
  - id: 014-xprov-egress-hardening
    milestone: continuous
    title: "xprov egress hardening: owner-store permit, scan-bound run, secret patterns, gitleaks"
    status: done
    stage: done
    depends_on: []
    started: 2026-10-08
    finished: 2026-10-12
    spec_path: project/a1-specforge/spec/014-xprov-egress-hardening.md
    plan_path: project/a1-specforge/plans/014-xprov-egress-hardening-wave-plan.md
  - id: 015-docs-consolidation
    milestone: continuous
    title: "Docs consolidation: one roadmap source of truth, README vault section moved to docs/vault.md"
    status: done
    stage: done
    depends_on: []
    started: 2026-10-14
    finished: 2026-10-14
    spec_path: project/a1-specforge/spec/015-docs-consolidation.md
    plan_path: project/a1-specforge/plans/015-docs-consolidation-wave-plan.md
  - id: 016-xprov-autonomy
    milestone: continuous
    title: "xprov autonomy: chat consent instead of terminal steps, Codex at the right places, self-recovering aborts"
    status: done
    stage: done
    depends_on: []
    started: 2026-10-14
    finished: 2026-10-21
    spec_path: project/a1-specforge/spec/016-xprov-autonomy.md
    plan_path: project/a1-specforge/plans/016-xprov-autonomy-wave-plan.md
  - id: 017-enforced-self-checks
    milestone: continuous
    title: "Enforced self-checks: gates that really run, verifier reads exit codes, test fidelity, defect-class sweep"
    status: done
    stage: done
    depends_on:
      - 016-xprov-autonomy
    started: 2026-10-20
    finished: 2026-10-22
    spec_path: project/a1-specforge/spec/017-enforced-self-checks.md
    plan_path: project/a1-specforge/plans/017-enforced-self-checks-wave-plan.md
  - id: 018-pipeline-metrics
    milestone: continuous
    title: "Measure the pipeline: escaped-defect attribution and cost per feature"
    status: done
    stage: done
    depends_on:
      - 017-enforced-self-checks
    started: 2026-10-23
    finished: 2026-10-23
    spec_path: project/a1-specforge/spec/018-pipeline-metrics.md
    plan_path: project/a1-specforge/plans/018-pipeline-metrics-wave-plan.md
  - id: 019-depth-pass-planning
    milestone: continuous
    title: "Depth Pass before every planning task"
    status: done
    stage: done
    depends_on: []
    started: 2026-10-19
    finished: 2026-10-21
    spec_path: project/a1-specforge/spec/019-depth-pass-planning.md
    plan_path: project/a1-specforge/plans/019-depth-pass-planning-wave-plan.md
  - id: 020-live-probes
    milestone: continuous
    title: "Live probes: measure the real effect after merge or deploy"
    status: done
    stage: done
    depends_on: []
    started: 2026-10-23
    finished: 2026-10-24
    spec_path: project/a1-specforge/spec/020-live-probes.md
    plan_path: null
  - id: 021-dashboard
    milestone: continuous
    title: "a1-dashboard: local read-only view of pipeline state"
    status: done
    stage: done
    depends_on:
      - 018-pipeline-metrics
    started: 2026-10-24
    finished: 2026-10-27
    spec_path: project/a1-specforge/spec/021-dashboard.md
    plan_path: null
  - id: 022-spec-driven-tests
    milestone: continuous
    title: "a1-test: generate executable tests from acceptance criteria"
    status: planned
    stage: null
    depends_on: []
    started: null
    finished: null
    spec_path: project/a1-specforge/spec/022-spec-driven-tests.md
    plan_path: null
  - id: 023-module-roadmap-views
    milestone: continuous
    title: "Module dimension for docs/product: per-module roadmap views and cursors"
    status: done
    stage: done
    depends_on: []
    started: 2026-10-26
    finished: 2026-10-28
    spec_path: project/a1-specforge/spec/023-module-roadmap-views.md
    plan_path: null
  - id: 024-new-project-github-remote
    milestone: continuous
    title: "GitHub remote in a1-new-project bootstrap"
    status: in-flight
    stage: started
    depends_on: []
    started: 2026-12-23
    finished: null
    spec_path: project/a1-specforge/spec/064-new-project-github-remote.md
    plan_path: project/a1-specforge/plans/064-new-project-github-remote-wave-plan.md
  - id: 024-ux-studio
    milestone: continuous
    title: "a1-ux-studio: taste-driven UX/UI skill (diverge/converge, Impeccable gate)"
    status: done
    stage: done
    depends_on: []
    started: 2026-11-12
    finished: 2026-11-12
    spec_path: project/a1-specforge/spec/024-ux-studio.md
    plan_path: project/a1-specforge/plans/024-ux-studio-wave-plan.md
  - id: 025-codex-architecture-only
    milestone: continuous
    title: "Codex (xprov) reviews only architecture plans and solution designs"
    status: done
    stage: done
    depends_on: []
    started: 2026-11-11
    finished: 2026-11-11
    spec_path: project/a1-specforge/spec/025-codex-architecture-only.md
    plan_path: project/a1-specforge/plans/025-codex-architecture-only-wave-plan.md
  - id: 026-fast-fixture-suites
    milestone: continuous
    title: "Fast fixture suites without quality loss (parallel runner, lock, CI split)"
    status: done
    stage: done
    depends_on: []
    started: 2026-11-12
    finished: 2026-11-12
    spec_path: project/a1-specforge/spec/026-fast-fixture-suites.md
    plan_path: project/a1-specforge/plans/026-fast-fixture-suites-wave-plan.md
  - id: 027-lean-pipeline
    milestone: continuous
    title: "Lean pipeline: fewer repeated runs, stops and spawns with the load-bearing gates intact"
    status: done
    stage: done
    depends_on: []
    started: 2026-11-16
    finished: 2026-11-24
    spec_path: project/a1-specforge/spec/027-lean-pipeline.md
    plan_path: null
  - id: 028-measured-gap-checks
    milestone: continuous
    title: "Measured gap checks: cheap deterministic checks for the code-side gaps of evolve run 11"
    status: done
    stage: done
    depends_on: []
    started: 2026-11-14
    finished: 2026-11-15
    spec_path: project/a1-specforge/spec/028-measured-gap-checks.md
    plan_path: project/a1-specforge/plans/028-measured-gap-checks-wave-plan.md
  - id: 032-context-pressure-gate
    milestone: continuous
    title: "Context-pressure gate with a shared hook runtime"
    status: done
    stage: done
    depends_on: []
    started: 2026-12-16
    finished: 2026-12-16
    spec_path: project/a1-specforge/spec/056-context-pressure-gate.md
    plan_path: project/a1-specforge/plans/056-context-pressure-gate-wave-plan.md
  - id: 033-review-dedupe-verify
    milestone: continuous
    title: "Review findings merged by evidence, blocker-level findings verified"
    status: done
    stage: done
    depends_on: []
    started: 2026-12-16
    finished: 2026-12-16
    spec_path: project/a1-specforge/spec/054-review-dedupe-verify.md
    plan_path: project/a1-specforge/plans/054-review-dedupe-verify-wave-plan.md
  - id: 034-skill-trace-grading
    milestone: continuous
    title: "Skill trace grading: a recorded run follows the skill's steps in order"
    status: planned
    stage: null
    depends_on: []
    started: null
    finished: null
    spec_path: null
    plan_path: null
  - id: 035-unicode-check-code-files
    milestone: continuous
    title: "Unicode safety check covers code files"
    status: done
    stage: done
    depends_on: []
    started: 2026-12-15
    finished: 2026-12-15
    spec_path: project/a1-specforge/spec/050-unicode-check-code-files.md
    plan_path: project/a1-specforge/plans/050-unicode-check-code-files-wave-plan.md
  - id: 036-ci-cost-guard
    milestone: continuous
    title: "CI cost guard (templates, ci audit, enforcement)"
    status: done
    stage: done
    depends_on: []
    started: 2026-12-01
    finished: 2026-12-02
    spec_path: project/a1-specforge/spec/032-ci-cost-guard.md
    plan_path: null
  - id: 037-verify-skill
    milestone: continuous
    title: "a1-verify: per-project verification CLI plus feature map (create and maintain), used by the verifier and the reviewer instead of ad-hoc probes"
    status: done
    stage: done
    depends_on: []
    started: 2026-12-02
    finished: 2026-12-02
    spec_path: project/a1-specforge/spec/033-verify-skill.md
    plan_path: project/a1-specforge/plans/033-verify-skill-wave-plan.md
  - id: 038-finding-to-gate
    milestone: continuous
    title: "Finding becomes a gate: a1-fix postmortem and a1-evolve first check whether a finding can be a lint, CI check or gate; a lesson only when not"
    status: done
    stage: done
    depends_on: []
    started: 2026-12-03
    finished: 2026-12-03
    spec_path: project/a1-specforge/spec/035-finding-to-gate.md
    plan_path: project/a1-specforge/plans/035-finding-to-gate-wave-plan.md
  - id: 039-skill-evals-hidden
    milestone: continuous
    title: "Skill evals: hidden runs with a rubric, a judge on another model, loop until the score holds; run on every skill change"
    status: planned
    stage: null
    depends_on:
      - 034-skill-trace-grading
    started: null
    finished: null
    spec_path: null
    plan_path: null
  - id: 040-post-merge-sampling
    milestone: continuous
    title: "Review by sampling after the merge for reversible changes, with an environment fix (skill, lint, gate) as the outcome"
    status: planned
    stage: null
    depends_on:
      - 037-verify-skill
    started: null
    finished: null
    spec_path: null
    plan_path: null
  - id: 041-milestone-cancel
    milestone: continuous
    title: "Cancel a milestone through the product CLI"
    status: done
    stage: done
    depends_on: []
    started: 2026-12-02
    finished: 2026-12-03
    spec_path: project/a1-specforge/spec/034-milestone-cancel.md
    plan_path: null
  - id: 042-plan-major-coverage
    milestone: continuous
    title: "Gate plan-major-coverage: every open audit MAJOR id is covered in PLAN.md (task or Known Issues)"
    status: done
    stage: done
    depends_on: []
    started: 2026-12-03
    finished: 2026-12-04
    spec_path: project/a1-specforge/spec/036-plan-major-coverage.md
    plan_path: project/a1-specforge/plans/036-plan-major-coverage-wave-plan.md
  - id: 043-test-sandbox-wrapper
    milestone: continuous
    title: "Merge-check runs verify suites inside the repo's test sandbox wrapper (wrapper key from the base verify.json, fail closed, bootstrap skip)"
    status: planned
    stage: null
    depends_on: []
    started: null
    finished: null
    spec_path: project/a1-specforge/spec/037-test-sandbox-wrapper.md
    plan_path: project/a1-specforge/plans/037-test-sandbox-wrapper-wave-plan.md
  - id: 044-codex-on-request
    milestone: continuous
    title: "Codex review gates run only on request: per-case owner yes in chat (hook-verified request question), default Reinhard-only"
    status: done
    stage: done
    depends_on: []
    started: 2026-12-08
    finished: 2026-12-08
    spec_path: project/a1-specforge/spec/038-codex-on-request.md
    plan_path: null
  - id: 045-specforge-test-guard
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
  - id: 046-production-rmtree-guard
    milestone: continuous
    title: "Guard for the 60 production rmSync/rm sites (allowed-roots variant, not test scratch); follow-up of 045"
    status: done
    stage: done
    depends_on:
      - 045-specforge-test-guard
    started: 2026-12-14
    finished: 2026-12-15
    spec_path: project/a1-specforge/spec/046-production-rmtree-guard.md
    plan_path: null
  - id: 047-outer-sandbox-hull
    milestone: continuous
    title: "Fixed repo outer sandbox for verify/merge-check (outer-sandbox.sh hull, gate-log lock override, run-dir cleanup rules, bootstrap sandbox) plus gitlink/index fixes; follow-up of 043 wrapper logic (formerly called 043b)"
    status: done
    stage: done
    depends_on:
      - 043-test-sandbox-wrapper
    started: 2026-12-10
    finished: 2026-12-10
    spec_path: project/a1-specforge/spec/043-outer-sandbox-hull.md
    plan_path: project/a1-specforge/plans/043-outer-sandbox-hull-wave-plan.md
  - id: 048-product-edit-title
    milestone: continuous
    title: "product edit --title: retitle a roadmap feature through the CLI (keeps ROADMAP.md, index.json and feature.md in sync); then retitle 043 to its wrapper-logic-only scope"
    status: done
    stage: done
    depends_on:
      - 043-test-sandbox-wrapper
    started: 2026-12-15
    finished: 2026-12-15
    spec_path: project/a1-specforge/spec/049-product-edit-title.md
    plan_path: project/a1-specforge/plans/049-product-edit-title-wave-plan.md
  - id: 049-owner-questions-via-oskar
    milestone: continuous
    title: "Owner questions on the aiserver go to Oskar by SendMessage instead of an AskUserQuestion dialog (scope: aiserver sessions with a running Oskar; fallback to the dialog; Oskar answer counts as owner answer only with provenance check)"
    status: done
    stage: done
    depends_on: []
    started: 2026-12-09
    finished: 2026-12-09
    spec_path: project/a1-specforge/spec/040-owner-questions-via-oskar.md
    plan_path: null
  - id: 050-suite-time-rule-and-runner-red
    milestone: continuous
    title: "a1-fix: spec 027 FR-010 time rule for sandbox runs (sandbox factor, with test) and issue #186 (a1-suite-runner X3/X4-sigint, WD5b sandbox-red); removes the recurring merge on CI evidence for the two known reds"
    status: done
    stage: done
    depends_on:
      - 049-owner-questions-via-oskar
    started: 2026-12-09
    finished: 2026-12-09
    spec_path: project/a1-specforge/fixes/2026-12-09-suite-time-rule-xprov-timeout.md
    plan_path: null
  - id: 051-codex-consent-via-oskar
    milestone: continuous
    title: "Codex consent per target can come via Questions to Oskar (attested source, record reference)"
    status: done
    stage: done
    depends_on: []
    started: 2026-12-09
    finished: 2026-12-09
    spec_path: project/a1-specforge/spec/041-codex-consent-via-oskar.md
    plan_path: project/a1-specforge/plans/041-codex-consent-via-oskar-wave-plan.md
  - id: 052-owner-cli-followups
    milestone: continuous
    title: "Owner CLI follow-ups for the Oskar side (session id fallback, owner show, pin --check/--self, withdrawn marker)"
    status: done
    stage: done
    depends_on:
      - 049-owner-questions-via-oskar
      - 051-codex-consent-via-oskar
    started: 2026-12-10
    finished: 2026-12-10
    spec_path: project/a1-specforge/spec/042-owner-cli-followups.md
    plan_path: null
  - id: 053-outer-sandbox-declaration
    milestone: continuous
    title: "FR-022 of spec 043: declare outer_sandbox {required: false, network: off} in a1-specforge's own .a1/verify.json, and make the five suites that go red inside the outer hull (gates-lint, 3 outer-sandbox runners, verify/run-hull) pass there without weakening them"
    status: done
    stage: done
    depends_on:
      - 047-outer-sandbox-hull
    started: 2026-12-11
    finished: 2026-12-11
    spec_path: project/a1-specforge/spec/044-outer-sandbox-declaration.md
    plan_path: project/a1-specforge/plans/044-outer-sandbox-declaration-wave-plan.md
  - id: 054-stale-dispositions
    milestone: continuous
    title: "disposition remove / stale dispositions: a way to retire dispositions whose fingerprint no longer matches (case vf-bim PR #4, Oskar backlog note)"
    status: done
    stage: done
    depends_on:
      - 047-outer-sandbox-hull
    started: 2026-12-12
    finished: 2026-12-12
    spec_path: project/a1-specforge/spec/045-stale-dispositions.md
    plan_path: project/a1-specforge/plans/045-stale-dispositions-wave-plan.md
  - id: 055-fidelity-unresolved-ci-match
    milestone: continuous
    title: "Disposition or rule fix for four unresolved_ci_match findings of test-fidelity: the fixture files with the dynamic working-directory runner.temp/snap have no disposition and show up in every PR that touches them (side finding of spec 045 / feature 054)"
    status: done
    stage: done
    depends_on:
      - 054-stale-dispositions
    started: 2026-12-15
    finished: 2026-12-15
    spec_path: project/a1-specforge/spec/053-fidelity-unresolved-ci-match.md
    plan_path: project/a1-specforge/plans/053-fidelity-unresolved-ci-match-wave-plan.md
  - id: 056-config-guard-unreadable-blob
    milestone: continuous
    title: "SEC-5: an unreadable blob must not count as unchanged in the config guards (found in the spec 020 review, fail closed)"
    status: done
    stage: done
    depends_on: []
    started: 2026-12-15
    finished: 2026-12-15
    spec_path: project/a1-specforge/spec/051-config-guard-unreadable-blob.md
    plan_path: null
  - id: 057-store-putfile-link-window
    milestone: continuous
    title: "Owner store putFile(exclusive) leaves nlink 2 for a moment: a concurrent reader of q-/a- gets store_unsafe (fail-closed); fix on the writer side, never by relaxing the nlink check (Samuel, PR 228 review)"
    status: done
    stage: done
    depends_on: []
    started: 2026-12-15
    finished: 2026-12-15
    spec_path: project/a1-specforge/spec/052-store-putfile-link-window.md
    plan_path: null
  - id: 058-merge-check-needs-hull-reason
    milestone: continuous
    title: "pr merge-check reports a refused sandbox guard (exit 98) as needs-hull instead of base_red_unreported"
    status: done
    stage: done
    depends_on: []
    started: 2026-12-15
    finished: 2026-12-15
    spec_path: project/a1-specforge/spec/047-needs-hull-reason.md
    plan_path: project/a1-specforge/plans/047-needs-hull-reason-wave-plan.md
  - id: 059-hull-init-process
    milestone: continuous
    title: "outer-sandbox hull: the command starts with default signal dispositions and gets the hull's TERM/HUP/INT forwarded; the PID-1 premise is refuted (bwrap already runs it as PID 2)"
    status: done
    stage: done
    depends_on: []
    started: 2026-12-15
    finished: 2026-12-15
    spec_path: project/a1-specforge/spec/048-hull-init-process.md
    plan_path: project/a1-specforge/plans/048-hull-init-process-wave-plan.md
  - id: 060-fidelity-classify-subshell-node-test
    milestone: continuous
    title: "test-fidelity classify() recognizes subshell and group forms ((npx vitest run), { ...; }) and node --test as test commands, so a dynamic working-directory or known directory never turns a running test into test-not-in-ci (follow-up of 055, Reinhard MINOR)"
    status: done
    stage: done
    depends_on:
      - 055-fidelity-unresolved-ci-match
    started: 2026-12-16
    finished: 2026-12-16
    spec_path: project/a1-specforge/spec/055-fidelity-classify-subshell-node-test.md
    plan_path: project/a1-specforge/plans/055-fidelity-classify-subshell-node-test-wave-plan.md
  - id: 061-fidelity-classify-opener-gaps
    milestone: continuous
    title: "test-fidelity opener detection covers function NAME {, coproc (, glued &( and |&( and env/time -p openers, and state.seen is keyed by depth (or dropped invocations count as unresolved), so no cross-run finding-to-hit case remains (follow-up of 060 review, backlog only)"
    status: planned
    stage: null
    depends_on: []
    started: null
    finished: null
    spec_path: null
    plan_path: null
  - id: 062-review-rounds-class-sweep
    milestone: continuous
    title: "Review rounds: class sweep before every re-review and a machine-readable Review-Verlauf PR-body block"
    status: done
    stage: done
    depends_on: []
    started: 2026-12-19
    finished: 2026-12-19
    spec_path: project/a1-specforge/spec/057-review-rounds-class-sweep.md
    plan_path: project/a1-specforge/plans/057-review-rounds-class-sweep-wave-plan.md
  - id: 063-gates-lint-fixture-lock-cleanup-flake
    milestone: continuous
    title: "a1-gates-lint fixture cleanup flake: a1_fx_rm_tree cannot remove the lock dir"
    status: planned
    stage: null
    depends_on: []
    started: null
    finished: null
    spec_path: null
    plan_path: null
  - id: 064-feature-close-started-from-claim
    milestone: continuous
    title: "feature close fills an empty started with the close date instead of the claim date"
    status: planned
    stage: null
    depends_on: []
    started: null
    finished: null
    spec_path: null
    plan_path: null
  - id: 065-destructive-test-sandbox-gate
    milestone: continuous
    title: "Destructive-test sandbox gate: bare runs of unguarded destructive test code are refused before anything is spawned (Part C of the test-isolation split)"
    status: planned
    stage: null
    depends_on: []
    started: null
    finished: null
    spec_path: project/a1-specforge/spec/058-destructive-test-sandbox-gate.md
    plan_path: project/a1-specforge/plans/058-destructive-test-sandbox-gate-wave-plan.md
  - id: 066-merge-queue-relief
    milestone: continuous
    title: "Merge queue relief: no generated-file collisions, a fast lane for doc/claim PRs, a bounded lock wait and a branch-delete guard"
    status: planned
    stage: null
    depends_on: []
    started: null
    finished: null
    spec_path: project/a1-specforge/spec/059-merge-queue-relief.md
    plan_path: project/a1-specforge/plans/059-merge-queue-relief-wave-plan.md
  - id: 067-agents-lock-refresh
    milestone: continuous
    title: "fix integrity-check can refresh one entry of pattern/a1-learnings/_canonical/agents.lock.json on request (today it only creates the file when it is missing)"
    status: done
    stage: done
    depends_on: []
    started: 2026-12-22
    finished: 2026-12-22
    spec_path: project/a1-specforge/spec/060-agents-lock-refresh.md
    plan_path: project/a1-specforge/plans/060-agents-lock-refresh-wave-plan.md
  - id: 068-dialog-answer-proof
    milestone: continuous
    title: "Proof for owner answers given in a dialog and for reviewer verdicts"
    status: planned
    stage: null
    depends_on: []
    started: null
    finished: null
    spec_path: null
    plan_path: null
  - id: 069-product-unknown-args
    milestone: continuous
    title: "Every product subcommand refuses unknown arguments, with a lint"
    status: planned
    stage: null
    depends_on:
      - 066-merge-queue-relief
    started: null
    finished: null
    spec_path: null
    plan_path: null
  - id: 070-ci-suite-rebalance
    milestone: continuous
    title: "Rebalance the CI fixture jobs and re-measure the suite timings"
    status: planned
    stage: null
    depends_on:
      - 066-merge-queue-relief
    started: null
    finished: null
    spec_path: null
    plan_path: null
  - id: 071-plugin-definitions-baseline
    milestone: continuous
    title: "Integrity baseline for the agents and skills of the plugin itself"
    status: planned
    stage: null
    depends_on:
      - 067-agents-lock-refresh
    started: null
    finished: null
    spec_path: null
    plan_path: null
  - id: 072-agent-blocked-stop-rule
    milestone: continuous
    title: "Every a1 agent file carries the rule \"blocked: stop and report\", checked by a lint"
    status: done
    stage: done
    depends_on: []
    started: 2026-12-22
    finished: 2026-12-22
    spec_path: project/a1-specforge/spec/061-agent-blocked-stop-rule.md
    plan_path: project/a1-specforge/plans/061-agent-blocked-stop-rule-wave-plan.md
  - id: 073-plugin-path-resolution
    milestone: continuous
    title: "Skills and agents find the a1-specforge CLI and shared files in any project"
    status: done
    stage: done
    depends_on:
      - 067-agents-lock-refresh
      - 072-agent-blocked-stop-rule
    started: 2026-12-23
    finished: 2026-12-23
    spec_path: project/a1-specforge/spec/062-plugin-path-resolution.md
    plan_path: project/a1-specforge/plans/062-plugin-path-resolution-wave-plan.md
  - id: 074-integrity-check-remainders
    milestone: continuous
    title: "Close the small remainders of the integrity check"
    status: planned
    stage: null
    depends_on:
      - 067-agents-lock-refresh
    started: null
    finished: null
    spec_path: null
    plan_path: null
  - id: 075-review-tooling-remainders
    milestone: continuous
    title: "Small remainders of the review and product tooling"
    status: planned
    stage: null
    depends_on: []
    started: null
    finished: null
    spec_path: null
    plan_path: null
  - id: 076-plugin-path-follow-ups
    milestone: continuous
    title: "Follow-ups of the plugin path change after 065 and 066"
    status: planned
    stage: null
    depends_on:
      - 065-destructive-test-sandbox-gate
      - 066-merge-queue-relief
    started: null
    finished: null
    spec_path: null
    plan_path: null
  - id: 077-registry-claim-follow-ups
    milestone: continuous
    title: "Follow-ups of the code-scope claim fix"
    status: planned
    stage: null
    depends_on: []
    started: null
    finished: null
    spec_path: null
    plan_path: null
  - id: 078-registry-module-and-limits
    milestone: continuous
    title: "Reservations registry: own module and remaining limits"
    status: planned
    stage: null
    depends_on: []
    started: null
    finished: null
    spec_path: null
    plan_path: null
  - id: 079-merge-verdict-carry-over
    milestone: continuous
    title: "Carry a suite verdict over a rebase that changes only generated product files"
    status: planned
    stage: null
    depends_on:
      - 065-destructive-test-sandbox-gate
      - 066-merge-queue-relief
    started: null
    finished: null
    spec_path: null
    plan_path: null
next: 006-specforge-kritis-profile
---

# a1-specforge — Roadmap

> Two priorities, in order: **(1) reliability for daily production use** (gates, cost, ergonomics), **(2) open-source launch** (reputation + community adoption). Decisions 2026-07-04: product name is `a1-specforge`; learning store becomes repo-local (`.a1/learnings/`) by default with the Obsidian vault as optional sink via `A1_VAULT_ROOT`; no commercial layer. Vision: [`docs/VISION.md`](../VISION.md).

## Milestones

### Repo Extract <!-- entry: m0-repo-extract -->
Status: done · Target: 2026-05 (shipped 2026-05-12)
Goal: Skills versioned in repo, install.sh symlinks.

**Features:**
- (no tracked feature IDs — pre-schema milestone; contents in Appendix)

### Integrity Gates <!-- entry: m1-integrity-gates -->
Status: done · Target: 2026-05 (shipped 2026-05-17)
Goal: a1-analyze, a1-constitution (4-layer override), a1-check (bijective FR coverage).

**Features:**
- (no tracked feature IDs — pre-schema milestone; contents in Appendix)

### Phantom-Proof Execution <!-- entry: m2-phantom-proof-execution -->
Status: done · Target: 2026-05 (shipped 2026-05-17)
Goal: a1-phantom, a1-checklist, a1-worktree, a1-pr-review + Reinhard PR mode.

**Features:**
- (no tracked feature IDs — pre-schema milestone; contents in Appendix)

### Quality Surface Expansion <!-- entry: m3-quality-surface-expansion -->
Status: done · Target: 2026-05 (shipped 2026-05-17)
Goal: Reinhard/Tobi constitution-aware, feature-entry-conditions, a1-reconcile.

**Features:**
- (no tracked feature IDs — pre-schema milestone; contents in Appendix)

### Self-Learning Loop <!-- entry: m4-self-learning-loop -->
Status: done · Target: 2026-05 (shipped 2026-05-17)
Goal: a1-plan, a1-execute, a1-progress, a1-roadmap, a1-evolve + 6 framework agents.

**Features:**
- (no tracked feature IDs — pre-schema milestone; contents in Appendix)

### Brownfield Modernization <!-- entry: m5-brownfield-modernization -->
Status: done · Target: 2026-05 (shipped 2026-05-25; success criteria validated 2026-07-05)
Goal: a1-modernize (7 phases, 2 modes), a1-rafael-reverse-spec, a1-theo-test-engineer, 13 CLI subcommands.

**Features:**
- (no tracked feature IDs — pre-schema milestone; contents in Appendix)

### Works for Rob <!-- entry: m6-works-for-rob -->
Status: done · Target: 2026-07
Goal: Fewer escaped bugs, earlier detection, lower friction — validated on a1-office feature builds. Covers gate hardening, CLI ergonomics, cost tracker v1, and M5 validation. Two success criteria are instrumented and validate on upcoming runs (see Appendix).

**Features:**
- (scope tracked as phase waves, not feature IDs; details in Appendix)

### OSS-Ready <!-- entry: m7-oss-ready -->
Status: done · Target: 2026-08 (all success criteria validated 2026-07-05)
Goal: An external user goes from `git clone` to first verified feature without editing a single file. Portability (no personal hardcodes), English docs, CI over all fixtures.

**Features:**
- (scope tracked as phase waves, not feature IDs; details in Appendix)

### Launch & Community <!-- entry: m8-launch-community -->
Status: in-progress · Target: 2026-09
Goal: Real adoption: stars, first external contributors, first shared patterns. Plugin-marketplace packaging and gate-pack shipped 2026-07-05; launch posts and first external PR are time-deferred outcomes (drafts and enablers ready, publication is Robert/Sabine's call).

**Features:**
- (scope tracked as phase waves, not feature IDs; details in Appendix)

### Continuous / Unscheduled <!-- entry: continuous -->
Status: in-progress · Target: —
Goal: Framework hardening features shipped outside the milestone cadence.

**Features:**
- [x] **001-roadmap-gate-parallel-features** — Roadmap Gate + Parallel Feature Lifecycle: enforce roadmap existence/alignment before feature work and prevent in-flight features from claiming overlapping code scopes (lifecycle stages, code-scope reservations, release gate). Shipped 2026-07-10 (commits 56e0fa4/e55addf; spec + verification in `.a1/learnings/projects/a1-specforge/spec/`).
- [~] **002-product-docs-layer** — Project Product Docs: human+machine readable `docs/product/` layer (ROADMAP.md, NEXT.md, index.json, features/) as single source of truth with CLI-maintained markers, ProOrg data contract, HTML-roadmap import, and adopt mode for existing projects. (depends on: 001-roadmap-gate-parallel-features)

## In-flight features

None.

## Changelog

- **2026-12-14** — feature.md created for '046-production-rmtree-guard' — formal spec/plan attached via `product feature-init`
- **2026-12-14** — 046-production-rmtree-guard -> complete — stage transition via `product stage`
- **2026-12-15** — feature '058-merge-check-needs-hull-reason' added — Measured 2026-12-14 (ai-harness): merge-check started without the outer-sandbox hull runs the suites without A1_OUTER_SANDBOX; their sandbox guards refuse with exit 98 on purpose, so aiserver-oom-guard-tests is red on base AND head and the check reports base_red_unreported for main. Same check in the hull: ok:true. Treat exit 98 as its own reason (needs_hull, hint: start through the hull), never as pre_existing_red. Evidence: ai-harness bug report project/ai-harness/fixes/2026-12-14-merge-check-bare-suites.md.
- **2026-12-15** — feature '059-hull-init-process' added — Measured 2026-12-14 (ai-harness): outer_sandbox required:true hulls every command separately; the suite is then PID 1 of the hull and its signal tests go red (rc launcher tests 12 checks, handover hardening R6-1). Green when a parent process is PID 1. Proposal: the hull starts the command under a tiny init so PID 1 is never the suite. Evidence: same bug report.
- **2026-12-15** — 046-production-rmtree-guard -> review — stage transition via `product stage`
- **2026-12-15** — 046-production-rmtree-guard -> verify — stage transition via `product stage`
- **2026-12-15** — 046-production-rmtree-guard -> merge — stage transition via `product stage`
- **2026-12-15** — 046-production-rmtree-guard -> origin-cleanup — stage transition via `product stage`
- **2026-12-15** — 046-production-rmtree-guard -> done — stage transition via `product stage`
- **2026-12-15** — feature.md created for '058-merge-check-needs-hull-reason' — formal spec/plan attached via `product feature-init`
- **2026-12-15** — 058-merge-check-needs-hull-reason -> started — stage transition via `product stage`
- **2026-12-15** — 058-merge-check-needs-hull-reason -> merge — stage transition via `product stage`
- **2026-12-15** — 058-merge-check-needs-hull-reason -> origin-cleanup — stage transition via `product stage`
- **2026-12-15** — 058-merge-check-needs-hull-reason -> done — stage transition via `product stage`
- **2026-12-15** — feature.md created for '059-hull-init-process' — formal spec/plan attached via `product feature-init`
- **2026-12-15** — 059-hull-init-process -> started — stage transition via `product stage`
- **2026-12-15** — feature.md created for '048-product-edit-title' — formal spec/plan attached via `product feature-init`
- **2026-12-15** — feature '043-test-sandbox-wrapper' title set to "Merge-check runs verify suites inside the repo's test sandbox wrapper (wrapper key from the base verify.json, fail closed, bootstrap skip)" — via product edit
- **2026-12-15** — 048-product-edit-title -> complete — stage transition via `product stage`
- **2026-12-15** — 048-product-edit-title -> review — stage transition via `product stage`
- **2026-12-15** — 048-product-edit-title -> verify — stage transition via `product stage`
- **2026-12-15** — 048-product-edit-title -> merge — stage transition via `product stage`
- **2026-12-15** — 048-product-edit-title -> origin-cleanup — stage transition via `product stage`
- **2026-12-15** — 048-product-edit-title -> done — stage transition via `product stage`
- **2026-12-15** — feature.md created for '035-unicode-check-code-files' — formal spec/plan attached via `product feature-init`
- **2026-12-15** — feature.md created for '056-config-guard-unreadable-blob' — formal spec/plan attached via `product feature-init`
- **2026-12-15** — feature.md created for '057-store-putfile-link-window' — formal spec/plan attached via `product feature-init`
- **2026-12-15** — 056-config-guard-unreadable-blob -> done — stage transition via `product stage`
- **2026-12-15** — 057-store-putfile-link-window -> done — stage transition via `product stage`
- **2026-12-15** — 035-unicode-check-code-files -> complete — stage transition via `product stage`
- **2026-12-15** — 035-unicode-check-code-files -> review — stage transition via `product stage`
- **2026-12-15** — 035-unicode-check-code-files -> verify — stage transition via `product stage`
- **2026-12-15** — 035-unicode-check-code-files -> merge — stage transition via `product stage`
- **2026-12-15** — 035-unicode-check-code-files -> origin-cleanup — stage transition via `product stage`
- **2026-12-15** — 035-unicode-check-code-files -> done — stage transition via `product stage`
- **2026-12-15** — feature.md created for '055-fidelity-unresolved-ci-match' — formal spec/plan attached via `product feature-init`
- **2026-12-15** — 055-fidelity-unresolved-ci-match -> complete — stage transition via `product stage`
- **2026-12-15** — 055-fidelity-unresolved-ci-match -> review — stage transition via `product stage`
- **2026-12-15** — 055-fidelity-unresolved-ci-match -> verify — stage transition via `product stage`
- **2026-12-15** — 055-fidelity-unresolved-ci-match -> merge — stage transition via `product stage`
- **2026-12-15** — 055-fidelity-unresolved-ci-match -> origin-cleanup — stage transition via `product stage`
- **2026-12-15** — 055-fidelity-unresolved-ci-match -> done — stage transition via `product stage`
- **2026-12-15** — feature '060-fidelity-classify-subshell-node-test' added — new feature via `product add-feature`
- **2026-12-15** — 059-hull-init-process -> merge — stage transition via `product stage`
- **2026-12-15** — 059-hull-init-process -> origin-cleanup — stage transition via `product stage`
- **2026-12-15** — 059-hull-init-process -> done — stage transition via `product stage`
- **2026-12-15** — feature '059-hull-init-process' title set to "outer-sandbox hull: the command starts with default signal dispositions and gets the hull's TERM/HUP/INT forwarded; the PID-1 premise is refuted (bwrap already runs it as PID 2)" — via product edit
- **2026-12-15** — feature.md created for '033-review-dedupe-verify' — formal spec/plan attached via `product feature-init`
- **2026-12-16** — feature.md created for '060-fidelity-classify-subshell-node-test' — formal spec/plan attached via `product feature-init`
- **2026-12-16** — 033-review-dedupe-verify -> merge — stage transition via `product stage`
- **2026-12-16** — 033-review-dedupe-verify -> origin-cleanup — stage transition via `product stage`
- **2026-12-16** — 033-review-dedupe-verify -> done — stage transition via `product stage`
- **2026-12-16** — 060-fidelity-classify-subshell-node-test -> merge — stage transition via `product stage`
- **2026-12-16** — 060-fidelity-classify-subshell-node-test -> origin-cleanup — stage transition via `product stage`
- **2026-12-16** — 060-fidelity-classify-subshell-node-test -> done — stage transition via `product stage`
- **2026-12-16** — feature '061-fidelity-classify-opener-gaps' added — new feature via `product add-feature`
- **2026-12-16** — feature.md created for '032-context-pressure-gate' — formal spec/plan attached via `product feature-init`
- **2026-12-16** — 032-context-pressure-gate -> merge — stage transition via `product stage`
- **2026-12-16** — 032-context-pressure-gate -> origin-cleanup — stage transition via `product stage`
- **2026-12-16** — 032-context-pressure-gate -> done — stage transition via `product stage`
- **2026-12-17** — feature '062-review-rounds-class-sweep' added — new feature via `product add-feature`
- **2026-12-17** — feature.md created for '062-review-rounds-class-sweep' — formal spec/plan attached via `product feature-init`
- **2026-12-17** — feature.md created for '062-review-rounds-class-sweep' — formal spec/plan attached via `product feature-init`
- **2026-12-19** — 062-review-rounds-class-sweep -> merge — stage transition via `product stage`
- **2026-12-19** — 062-review-rounds-class-sweep -> origin-cleanup — stage transition via `product stage`
- **2026-12-19** — 062-review-rounds-class-sweep -> done — stage transition via `product stage`
- **2026-12-19** — feature '063-gates-lint-fixture-lock-cleanup-flake' added — fixtures-rest failed once on PR 291 (run https://github.com/N3URAL-A1/a1-specforge/actions/runs/50504173614, job 155833863240): FAIL harness (tmp.sh) a1_fx_rm_tree: .../gates-lint.*/lockrepo/.git/a1-gate-log.lock.d could not be removed. Green on rerun, diff touched only reservations and product docs. Find why the lock dir is still held or recreated at cleanup (a gate-log lock owner still running?), make cleanup deterministic, add a test. A flaky suite costs every merge a round.
- **2026-12-19** — feature '064-feature-close-started-from-claim' added — Found by Reinhard in the review of PR 291: for a feature that ran without product stage started, feature close writes started = close date. Take started from the code_scope claim (at) or the first changelog line (feature-init).
- **2026-12-19** — feature '065-destructive-test-sandbox-gate' added — new feature via `product add-feature`
- **2026-12-19** — feature.md created for '065-destructive-test-sandbox-gate' — formal spec/plan attached via `product feature-init`
- **2026-12-20** — feature '066-merge-queue-relief' added — new feature via `product add-feature`
- **2026-12-20** — feature.md created for '066-merge-queue-relief' — formal spec/plan attached via `product feature-init`
- **2026-12-20** — feature '067-agents-lock-refresh' added — new feature via `product add-feature`
- **2026-12-22** — feature '068-dialog-answer-proof' added — Owner decision C of 2026-12-22 (PR 304): a dialog answer at the review round limit is only marked dialog-unverified. Give it a real proof, bind an owner answer to the stop it was asked at, and bind disposition review and pr review-record verdicts to the reviewer output.
- **2026-12-22** — feature '069-product-unknown-args' added — PR 303 fixed feature-init, add-milestone and add-feature. 13 further sites are recorded as class-sweep dispositions; five of them are in files claimed by 066. Includes repeated flags (last value wins today).
- **2026-12-22** — feature '070-ci-suite-rebalance' added — fixtures-rest needs 22 to 34 minutes (limit raised to 40 in PR 305). Redistribute the suites across jobs, refresh the timings table in suite-groups.json, pass a per-suite timeout in CI and check the limit of fixtures-snapshot-locale-rest.
- **2026-12-22** — feature '071-plugin-definitions-baseline' added — Owner decision F3 = A of 2026-12-22 for 067: the plugin cache is not hashed in 067. Design a baseline keyed by plugin version.
- **2026-12-22** — feature '072-agent-blocked-stop-rule' added — Backlog 074 of ai-harness (Oskar, 2026-12-22): a command blocked by the permission system or a hook is never repeated another way; the agent stops that step and reports it. One central text in _shared/spawn-policy.md, one line in all 21 agent files, a deterministic check that no agent file lacks it.
- **2026-12-22** — 072-agent-blocked-stop-rule -> merge — stage transition via `product stage`
- **2026-12-22** — 072-agent-blocked-stop-rule -> origin-cleanup — stage transition via `product stage`
- **2026-12-22** — 072-agent-blocked-stop-rule -> done — stage transition via `product stage`
- **2026-12-22** — 067-agents-lock-refresh -> merge — stage transition via `product stage`
- **2026-12-22** — 067-agents-lock-refresh -> origin-cleanup — stage transition via `product stage`
- **2026-12-22** — 067-agents-lock-refresh -> done — stage transition via `product stage`
- **2026-12-22** — feature '073-plugin-path-resolution' added — Spec 062: one Paths line per skill and agent, no home-directory paths to the source clone, checked by a lint.
- **2026-12-22** — feature '074-integrity-check-remainders' added — From the reviews of PR 308: notice one removed audit line, one character allowlist for all printed output, resolve a linked parent directory in the first owner listing, a hint for unreadable paths that does not suggest a refresh, correct the test header of IC-RV2.
- **2026-12-22** — feature '075-review-tooling-remainders' added — From the reviews of December 2026: reviewer JSON contracts name where a refused command is reported, spec_path gate fails closed, a lock file is removed after a parse error, update-status keeps class_query on invalid YAML, the time limit of the outer sandbox for local merge checks is documented.
- **2026-12-22** — feature.md created for '067-agents-lock-refresh' — formal spec/plan attached via `product feature-init`
- **2026-12-22** — feature.md created for '072-agent-blocked-stop-rule' — formal spec/plan attached via `product feature-init`
- **2026-12-22** — feature.md created for '073-plugin-path-resolution' — formal spec/plan attached via `product feature-init`
- **2026-12-23** — 073-plugin-path-resolution -> merge — stage transition via `product stage`
- **2026-12-23** — 073-plugin-path-resolution -> origin-cleanup — stage transition via `product stage`
- **2026-12-23** — 073-plugin-path-resolution -> done — stage transition via `product stage`
- **2026-12-23** — feature '076-plugin-path-follow-ups' added — Correct the open lines in a1-worktree 03-exit.md and a1-verify, remove the Step 4.5 override and the exemptions, move the MISSING/EXTRA limit into the header for Alex in a1-reconcile 03-probe.md, name the override in a1-pr-review 05-merge.md 5.4
- **2026-12-23** — feature '077-registry-claim-follow-ups' added — Settle paths that differ only in case, dir/** scopes and several entries of one holder in code-scope claim; explain PATHS_DROPPED, --replace and exit 2 for an unreadable registry in a1-new-feature and a1-execute
- **2026-12-23** — feature '078-registry-module-and-limits' added — Move the registry reader out of locks.cjs, refuse a duplicate top-level reservations key and a dangling .a1 link, pin that product stage frees the registry lock before the vault mirror
- **2026-12-23** — feature '079-merge-verdict-carry-over' added — Former wave 7 of 066, moved out after the audit of 2026-12-23; entry conditions are its findings B2, B3, B4, M5 and M6
- **2026-12-23** — feature '079-merge-verdict-carry-over' title set to "Carry a suite verdict over a rebase that changes only generated product files" — via product edit
- **2026-12-23** — feature.md created for '024-new-project-github-remote' — formal spec/plan attached via `product feature-init`
- **2026-12-23** — 024-new-project-github-remote -> started — stage transition via `product stage`

## Appendix — migrated details

Source: `docs/roadmap.md` v3.0 · Created 2026-07-04 · Owner: N3URAL.AI · Horizon: July–September 2026.
Basis: general analysis 2026-07-04 (3 OSS-BLOCKER, 6 MAJOR, 5 MINOR) + learning corpus (17+ runs, 15 applied patterns).

### M6 — Works for Rob (July 2026)

**Scope:**
- **Gate hardening**
  - Extend Surface-Coverage Gate 0.5 to content-derived surfaces (heading counts, slug/classification lists, test fixtures) — pattern recurred 2026-07-03 despite the gate. Rule: grep the new entity name across copy + logic + fixtures.
  - Hard read-only enforcement line in all a1-analyze agent briefs ("return output as TEXT, write NO files") — Marco breach 2026-06/07.
  - Promote `request_scoped_not_module_global` (security-relevant, Fluid Compute) into backend/web agent briefs.
  - Evaluate a deterministic CLI check for the `schema_flaw` class (8×) instead of prompt-only checklist.
- **CLI ergonomics**
  - `a1-tools add-findings --json <file|->` batch mode + fix word-splitting on multi-arg descriptions.
  - Fix install drift: install.sh covers all shipped skills (checkpoint deliberately excluded, commented).
- **Cost tracker v1** — `a1-tools cost`: token spend per spec/phase/wave from session logs, summary line in VERIFICATION.md.
- **M5 validation** — run the 4 open a1-modernize success criteria end-to-end and check them off.

**Success criteria:**
- [ ] Gate 0.5 catches a content-derived surface gap on a real run (or 5 clean runs pass) (instrumented in M6, validated on next runs)
- [x] `add-findings --json` lands with fixture test; analyze retro friction gone
- [ ] Cost per feature visible in VERIFICATION.md for 3 consecutive specs (instrumented in M6, validated on next runs)
- [x] M5 criteria all checked

### M7 — OSS-Ready (August 2026)

**Scope:**
- **Portability**
  - All `~/N3URAL-Vault` hardcodes (~30 sites) → `A1_VAULT_ROOT` with repo-local `.a1/learnings/` default; learning loop must not silently degrade without a vault.
  - All `~/code/a1-skills` hardcodes (a1-evolve) → dynamic repo-root resolution.
  - Remove personal absolute-path examples from workflows/_learning files.
  - Move the personal `checkpoint` skill out of the OSS repo into a private overlay.
- **Docs & language**
  - README rewrite: all skills documented, honest metrics, quickstart, demo GIF.
  - Unify to English (keep German trigger phrases as aliases).
- **CI**
  - GitHub Actions runs all `_test-fixtures/*/run.sh`; add the missing a1-phantom runner; smoke-test install.sh on a clean $HOME.

**Success criteria — all validated 2026-07-05, see `.a1/phases/M7-oss-ready/VERIFICATION.md`:**
- [x] Fresh-machine test (no vault, clean `~/.claude`): install → CLI writes land repo-local `.a1/learnings/`, zero file edits (transcript in VERIFICATION.md; found+fixed: install.sh missing mkdir -p)
- [x] CI green; phantom fixtures covered (GitHub Actions run 28742174363; phantom runner with deterministic nested-repo bootstrap)
- [x] README lists exactly the installed skill set (bijective diff install.sh↔README, exit 0)
- [x] checkpoint removed from public repo; Robert's local workflow intact (real dir at ~/.claude/skills/checkpoint)
- [x] No personal hardcodes in active skill files (all three sweep greps empty)

### M8 — Launch & Community (September 2026)

**Scope:**
- Claude Code plugin-marketplace packaging (one-command install).
- Launch content: Show-HN / Reddit / LinkedIn posts (via Sabine), demo video, docs site or extended docs/.
- CONTRIBUTING path for community retros + gate-packs (retro schema, PR template, a1-evolve clusters community patterns).
- First published gate-pack (candidate: "Postgres-RLS pack" from the a1-office corpus, anonymized).

**Success criteria — enablers built 2026-07-05, see `.a1/phases/M8-launch-community/`:**
- [x] Plugin installable via marketplace (validated live: `claude plugin install a1-specforge@a1-specforge` loaded 17 skills + 18 agents; self-hosted marketplace.json)
- [x] ≥ 1 gate-pack published (`packs/postgres-rls/`, A2-anonymized, validate exit 0)
- [ ] Launch posts live; ≥ 100 GitHub stars — **time-deferred outcome:** drafts ready in `docs/launch/` (Show HN, Reddit, LinkedIn) + demo.tape; publication is Robert/Sabine's call
- [ ] ≥ 1 external PR merged — **time-deferred outcome:** enablers shipped (CODE_OF_CONDUCT, 4 good-first-issue drafts, contributor dry-run fixed 2 friction points)

### Backlog (Someday / Maybe)

- **a1-dashboard** — local web UI over `.a1/` state (phases, waves, verifications, learnings, token spend)
- **a1-test** — spec-driven Playwright/Vitest generation from acceptance criteria
- **Learning-Exchange service** — hosted community pattern registry (post-M8, only if adoption warrants)
- PR-bridge / auto-changelog (PLAN.md → PR description)
- GitHub Actions as *pipeline gates* on PRs (a1-check/a1-checklist/a1-phantom in CI)

### Deliberately excluded

- Commercial layer (paid tier, SaaS) — reputation + community only, for now
- Full spec-kit adoption, Jira/Confluence, V-model (unchanged from v2)
- Multi-LLM abstraction — this is a Claude Code framework

### Dependency graph

```
M6: reliability (gates, CLI, cost)      ← must not regress during M7
  └── M7: portability, CI, docs
        └── M8: plugin, launch, community
```

### History — Roadmap v2.0 (May–June 2026, all shipped)

| Milestone | Shipped | Contents |
|---|---|---|
| M0 — Repo Extract | 2026-05-12 | Skills versioned in repo, install.sh symlinks |
| M1 — Integrity Gates | 2026-05-17 | a1-analyze, a1-constitution (4-layer override), a1-check (bijective FR coverage) |
| M2 — Phantom-Proof Execution | 2026-05-17 | a1-phantom, a1-checklist, a1-worktree, a1-pr-review + Reinhard PR mode |
| M3 — Quality Surface Expansion | 2026-05-17 | Reinhard/Tobi constitution-aware, feature-entry-conditions, a1-reconcile |
| M4 — Self-Learning Loop | 2026-05-17 | a1-plan, a1-execute, a1-progress, a1-roadmap, a1-evolve + 6 framework agents |
| M5 — Brownfield Modernization | 2026-05-25 | a1-modernize (7 phases, 2 modes), a1-rafael-reverse-spec, a1-theo-test-engineer, 13 CLI subcommands — success criteria validated 2026-07-05 (7-phase pipeline ✓, 2 modes ✓, Rafael+Theo agents ✓, 13 CLI subcommands ✓; validation found+fixed 2 frontmatter round-trip bugs, see `.a1/phases/M6-works-for-rob/m5-validation.md`) |

v2 background: gap-closing vs GitHub spec-kit (consistency gates, constitution separation, phantom detection). All three gaps closed.
