# Wave 4 evidence: mutant arms, full runs in the known-good hull (spec 048-hull-init-process, roadmap 059)

Date 2026-12-15. KG hull as in wave-1.md (sha256 12b3e8f2..., fa44f7d2..., 4f982192..., base af8dfe4 = 17ed694 for the hull files). Every command is
`bash "$KG/outer-sandbox.sh" "$WT" -- <command>`; the changed hull only ran nested as the test object. RH_MODE inside the KG hull: `bwrap`.

## Mutant arms (end of `cases-signals.sh`, `sg_arms`): 22 arms, all killed

Each arm copies the hull, changes one anchor (exactly once, else FAIL) and demands the named label red (`GM mutant <name>: <label> goes red`, all PASS in the run below):

| Arm | Change | Label that goes red |
|---|---|---|
| a | `env --default-signal=INT,QUIT` back | SG1, SG2 |
| b | forward removed (SIGTERM to the sandbox pid again) | SG4, SG5 |
| c | `--as-pid-1` added | SG7, SG3 (self-TERM half) |
| d | search takes NSpid last field 1 instead of 2 | SG4, SGU1 |
| e | re-check removed | SGU10 |
| f | parent-shape check removed | SGU3 |
| g | "at least two NSpid fields" removed | SGU4 |
| h | descendant restriction removed | SGU5 |
| i | zombie exclusion removed | SGU9 |
| j | fallback removed | SGU8 |
| k | "exactly one candidate" removed | SGU7 |
| l (extra) | re-check without the start time | SGU10 |
| m (extra) | re-check without the shape | SGU10b |
| n, o (extra) | depth 4 / depth 2 instead of 3 | SGU6, SGU6b |
| p (extra) | proc root taken from the environment | SGU14 |
| q (extra) | a second grace killer per signal | SGU12 |
| r (extra) | the `env -u RUST_SIGPIPE` strip removed | SG11 |

Real-hull arms (a, b, c, d, r) only start sandboxes of their own; the unit arms (e to q) only use the fake proc root and the recording `kill`.

## Counts, base vs now (all through the KG hull)

| Runner | origin/main | now |
|---|---|---|
| a1-outer-sandbox/run-tests.sh | 928 / 0 / 11 (2m04s) | 1002 / 0 / 11 (2m33s) |
| a1-outer-sandbox/run-activation.sh | 18 / 0 / 4 | 18 / 0 / 4 |
| a1-outer-sandbox/run-integrity.sh | 8 / 0 / 0 | 8 / 0 / 0 |
| a1-verify/run-hull.sh | 178 / 0 | 178 / 0 |
| a1-lib-units/run-tests.sh | 2301 / 0 | 2301 / 0 |
| lib/lint-tests.sh | exit 0, files=597 | exit 0, files=599, new=0 stale=0 |
| bin/run-suites.sh (full, 76 suites) | 76 PASS, rc 0, 551 s | 76 PASS, rc 0, 554 s |

Per-suite counts of the two full runs are identical except a1-outer-sandbox/run-tests.sh (928 -> 1002 = 74 new passing cases: SG, SGU and the 22 arms, A11 kept).
`node _shared/a1-tools.cjs gates lint` exit 0, `product validate` exit 0 (both read-only, run from the worktree).

R1 (runtime): the base `run-tests.sh` already takes 124 s to 135 s in the KG hull (the full run measured 135 s under 6 workers); the new cases add about 30 s (2m33s alone,
164 s inside the full run). The 120 s of the runner comments is a convention, not an enforced limit here (`.a1/verify.json` timeout_ms 529500; `suite-groups.json` carries
the measured weight 105 s for this runner, not edited because it is outside the plan's code scope). The cheap part of the new cases is the unit block (about 6 s of the 30 s).

## Not done here (owner / orchestrator steps, named honestly)

- Live measurement L1 to L3 (RH_MODE `full`, the real `systemd-run --user --scope` level): NOT run. The plan makes it an owner step after the security review; the edited
  hull was never started on the host. Until then the nested bwrap results (SG1, SG4, SG6) stand in and the systemd-run level of the search depth (3) is unmeasured.
- `a1-samuel-security` review: NOT run (the implementing agent cannot start it). Notes for him: the target predicate and its recheck are in `osbx_fwd_shape`/`osbx_fwd_recheck`;
  the reuse window between the recheck and the `kill` stays (R4); no environment variable steers the search (SGU14, arm p); the only external effect is `kill -<num> <pid>` with
  `<num>` from the trap constants 1, 2, 15 and `<pid>` a digit-only /proc directory name; an unreadable or ambiguous /proc falls back to the old SIGTERM of the sandbox pid.
- merge-check of the PR: not run (rule of this task).
