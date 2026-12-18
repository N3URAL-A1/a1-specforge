# Review round 5 (PR #288, wave 7): fix evidence

Findings: SEC-1 (nothing ties `--phase` to `--pr`), SEC-3 (the pre-epoch exemption has no end), Reinhard m1 (false comment, nothing said before the long run), m2 (intent-child scope null), m3 (03-draft 3.4 continues on `verifiable:false`), m4 (VC-TAMPER-LOG assertion too loose), NIT (stale gate-log comment).
Owner decision: harden now. Samuel SEC-4/5 (CRLF/BOM hint, duplicate JSON key) are backlog, not this round.

## Class sweep before coding (counts and counter-tests)

| Class | Count | Sites | Counter-tests |
|---|---|---|---|
| (a) consumers of the scope (`gateLog.currentScope()`) | 8 in `_shared/lib` (definition `gate-log.cjs`, `pr-review-record`, `pr-merge-verlauf`, `reuse-hash`, `review-verlauf-cli`, `review-sweep`, `review-round`, `retro-validate`); on the merge-check path exactly 1 (`pr-merge-verlauf.cjs`). The other 6 consumers are not merge-check paths and keep their own rules (each gets the scope from its own `--phase`, none ties it to a PR number) | `pr-merge-verlauf.cjs` scope line | MC-PHASE-OTHER (3 shapes), MC-PHASE-INTENT-CHILD |
| (b) readers of `--phase` on the merge-check path | 2: the hook (`stripPhase` in `installGateLog`, argv stripped before the command sees it, `hookScope` null in intent-child mode) and the new direct read of `process.argv` in `pr-merge-check.cjs` (only when `currentScope()` is null) | one new call site | MC-PHASE-INTENT-CHILD (child mode: the scope comes from argv) |
| (c) sites that read createdAt / the epoch | 1 production site: `readPrView` + `verlaufReasons` in `pr-merge-verlauf.cjs` (now also the exempt-until constant). Outside: `help-merge-check.cjs`, registry row (text only), 3 test files | the one comparison | MC-EXEMPT-INSIDE, MC-EXEMPT-AFTER, lib cases at the boundary (`<` vs `<=`), MC-EPOCH-PIN |
| (d) calls of `pr merge-check` that reach the Review-Verlauf reasons with a PR created at or after the epoch | production: `skills/a1-pr-review/workflows/05-merge.md` 5.3 (`--phase pr-<n>`, matches). Suites: `a1-review-verlauf/merge-checks.cjs` (default `--phase pr-7` for `--pr 7`, and MC-NOPHASE without a phase), `a1-pr-merge-check/cases-verlauf.sh` VZ2 (`--phase fx-w10` with `--pr 7`: the ONE call that must change, it now passes `--phase pr-7`) | 1 legit non-`pr-<n>` caller found, in a test | VZ2 changed; the refusal applies only to a required PR |
| (e) calls with a non-`pr-<n>` `--phase` for a PR created BEFORE the epoch | all other suites (`a1-pr-merge-check` `fx-w10`, `a1-probe` `fx-w3`, `a1-exit2-audit`, `a1-pr-review`, `a1-disposition`): their stubs answer createdAt 2026-01-01 | none changes: a not-required PR is never compared with the scope (decision: the refusal applies only when the PR is required) | the suites themselves, run once after the change |
| (f) stderr lines of merge-check before the long run | 0 before (reasons only at the end); 1 new fixed line when `verlaufRes.reasons` is non-empty | `pr-merge-check.cjs` | MC-EARLY-LINE + mutant (line dropped) |

Decision (a/d/e): `phase_pr_mismatch` is exit 2 (MergeCheckError, fixed message, no echo of the value) when a PR is required and a scope is given that is not exactly `pr-<n>` of `--pr`. No scope given: `pr-<n>`.
Decision (c): the clock is `Date.now()`; the only seam is a `now` field of the `verlaufReasons` argument that the CLI never passes (no environment switch: T11). The CLI cases of the window are therefore keyed to the real clock and skip the "after the window" half while the clock is inside it; the lib cases take the boundary with `now`.
Known follow-up for the owner: after `VERLAUF_EXEMPT_UNTIL` the default stub of `a1-pr-merge-check`, `a1-probe`, `a1-exit2-audit` (createdAt 2026-01-01) is a required PR; recompute the epoch (and move the stub dates) in the same commit.

## Red proof (git archive of HEAD a616788 + the new test files, one hull call)
merge-checks: 8 FAIL (MC-EPOCH-PIN, MC-EPOCH-WINDOW, MC-EXEMPT-WINDOW, MC-EXEMPT-CLI, MC-PHASE-OTHER, MC-PHASE-ARGV, MC-EARLY-LINE, MC-HELP); wiring-checks: 1 FAIL (WR-DRAFT-CHECK-BODY); verlauf-cli-checks: 0 FAIL (VC-TAMPER-LOG tightens an assertion that already held).

## Mutants (scratch copy in the hull, one exact replace each, one hull call)
| Mutant | Red labels |
|---|---|
| M1 mismatch refusal removed | MC-PHASE-OTHER |
| M2 `--phase` ignored (scope null) | MC-PHASE-OTHER |
| M3 refusal also for a PR that is not required | MC-PHASE-OTHER |
| M4 window ignored | MC-EXEMPT-WINDOW |
| M5 `>=` to `>` at exempt_until | MC-EXEMPT-WINDOW |
| M5b until = from + 31 days | MC-EPOCH-PIN, MC-EPOCH-WINDOW |
| M6 stderr line dropped | MC-EARLY-LINE |
| M7 STOP removed from 03-draft 3.4 | WR-DRAFT-CHECK-BODY |
| M8 exempt_until not reported | MC-EXEMPT-CLI |
| M9 argv scope not read | MC-PHASE-ARGV |
| M10 VC-TAMPER-LOG loosened | survives by design (it is the old assertion) |

## Green (hull, one run)
a1-review-verlauf 639, a1-pr-merge-check 479, a1-probe 978, a1-exit2-audit 36, a1-gates-lint 117, a1-workflow-lint 129, a1-feature-verify 381, a1-ci-audit 1161, a1-lib-units 2301, a1-intent 1132, unicode-safety 25 (all rc=0); a1-pr-review and a1-pr-findings rc=0. `--check-groups` ok (79 suites), `workflow budget --base` rc 0, lint-tests new=0, lint-prod-rm findings=0, wave checks 7 ok.
