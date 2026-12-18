# Review round 6 (PR 288, fix round 2): SEC-R5-1 time bomb

Finding (Samuel, measured): from `VERLAUF_EXEMPT_UNTIL` (2027-01-18T00:00:00Z) every PR is required, so every fixture whose stub PR is
created 2026-01-01 and runs `--phase fx-*` turns red; on main `base_red_unreported` would then block every merge.

## Approach

No production change that weakens enforcement (T11): no environment variable in `pr-merge-verlauf.cjs` or `pr-merge-check.cjs`, the library
seam `now` stays library-only, the CLI never passes it. Repo convention checked first: `_test-fixtures/product-modules/pin-date.cjs`
(NODE_OPTIONS preload that pins Date), `A1_NOW_OVERRIDE` (worktree ids only, not usable here), `_test-fixtures/lib/*` not editable.

Chosen: `_test-fixtures/a1-pr-merge-check/clock-pin.cjs`, a test-side preload (`NODE_OPTIONS=--require=...`). It does not touch `Date`: when
`pr-merge-verlauf.cjs` is loaded it wraps `verlaufReasons` so a call without `now` gets the library seam `now` = one day before
min(VERLAUF_REQUIRED_FROM, VERLAUF_EXEMPT_UNTIL). The stub PR (2026-01-01) stays an exempt PR whatever the host clock says. Why not the
"valid required PR" route: the stub PR would need `--phase pr-7` (phase_pr_mismatch otherwise) and a chain with a review round per case, but
~45 call sites and the `.a1/phases/fx-w10/gate-log.jsonl` assertions are bound to `fx-w10`; that is a rewrite of hundreds of cases.

Wired in: `a1-pr-merge-check/run-tests.sh` (export after HOME), `a1-probe/parts/03-merge-guard.sh` (the one call), `a1-review-verlauf/merge-checks.cjs`
(`stubEnv`, every CLI case). Cases of the pre-epoch exemption: VZ1 now through the library seam (inside the window and at/after
exempt_until), MC-EXEMPT-WINDOW (seam, unchanged), MC-PREEPOCH / MC-NOLOG-PREEPOCH / MC-PHASE-OTHER 'old' part via the pinned CLI;
MC-EXEMPT-CLI: the real-clock half is branch-complete (open: exit 0, after: exit 1) and cannot fail after the window.

## Class sweep (every caller of `pr merge-check`, grep `pr merge-check` / `A1_GH_BIN` / `createdAt` over `_test-fixtures/` and `skills/`)

| Caller | stub createdAt | --phase | after the window, before the fix | after the fix |
|---|---|---|---|---|
| a1-pr-merge-check/run-tests.sh (+ cases-hull.sh, ~45 call sites) | 2026-01-01T00:00:00Z (A1_FX_PR_CREATED overrides) | fx-w10 | 158 pass / 321 fail | 484 / 0 |
| a1-probe/parts/03-merge-guard.sh (1 call) | 2026-01-01T00:00:00Z | fx-w3 | 906 / 72 | 978 / 0 |
| a1-review-verlauf/merge-checks.cjs | epoch +-1 s, 2026-01-01 | pr-7, fx-other | 632 / 7 (3 real + 4 pins, see below) | 636 / 4 (the 4 pins) |
| a1-exit2-audit D8 | none (gh = /usr/bin/false, exit 2 before createdAt) | none | 36 / 0 | 36 / 0 |
| a1-pr-review, a1-intent | none (text lints; `createdAt` there is a lock field) | none | 177 / 0, 1132 / 0 | 177 / 0, 1132 / 0 |

The 4 remaining a1-review-verlauf fails in the simulation are the pin cases that by design compare the constants with their literals
(MC-EPOCH-PIN, MC-EPOCH-WINDOW, MC-EXEMPT-WINDOW 'window open at the epoch', MC-PATHS needs git history); they fail in the same way on the
unmoved HEAD tree when only the constant is changed, they are not clock effects.

## Measurement (hull, `git archive` trees, `VERLAUF_EXEMPT_UNTIL` moved by `sed` to 2026-12-01T00:00:00Z = a host clock after the window)

- base (HEAD, constant moved): table column above (pr-merge-check 158/321, probe 906/72, review-verlauf 632/7).
- red proof of the new tests on HEAD code (new tests + clock-pin, lib unchanged): MC-NOW-FINITE red
  (`[false,true,false,true,true,true,true]`: NaN and -Infinity fail open with `typeof p.now === 'number'`).
- green (this commit, constant moved): table column above.
- mutant (clock-pin returns `Date.now()` instead of the pinned moment): a1-pr-merge-check 162 pass / 322 fail, VZ1 and VZ5 red (counter-test bites).

The counter-test is also in the suite: `a1-pr-merge-check/cases-verlauf.sh` VZ5 copies `_shared` into the scratch dir, moves the constant to the
past, shows the control (no preload: exit 2 phase_pr_mismatch) and the green run with the preload.

## Other findings

- NIT `Number.isFinite(p.now)` in `pr-merge-verlauf.cjs`; test MC-NOW-FINITE (child process with Date.now() after the window, NaN, +-Infinity, string, null, object, undefined all fall back to the real clock).
- NIT MC-PHASE-ARGV retitled: it tests `scopeOfCall` reading the argv (hook-wins is not testable without the facade hook and was not claimed).
- MINOR one sentence in `help-merge-check.cjs` and in the registry row: the host clock is trusted, a wrong clock only moves the END of the exemption, never the duty for a PR created at or after the epoch.

## Green (hull, one run, real unmoved constants)

a1-review-verlauf 640, a1-pr-merge-check 484, a1-probe 978, a1-exit2-audit 36, a1-pr-review 177, a1-gates-lint 117, a1-workflow-lint 129, a1-feature-verify 381, a1-ci-audit 1161, a1-lib-units 2301, a1-intent (1132 in the sweep run), a1-pr-findings 275, unicode-safety 25, all rc=0 and 0 failed. `--check-groups` ok (79 suites), `workflow budget --base` rc 0, lint-tests new=0, lint-prod-rm findings=0, unicode 0 hits, `wave checks 057-review-rounds-class-sweep 7 --diff-base origin/main` ok.
