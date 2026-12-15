# Wave 1 evidence: cases first, RED proof (spec 048-hull-init-process, roadmap 059)

Date 2026-12-15, aiserver. Base: origin/main af8dfe4ef553baed3769c3d107adea1c824ca451. The three hull files are equal to 17ed694
(`git diff --quiet 17ed694 origin/main -- _shared/bin/outer-sandbox.sh _shared/bin/outer-sandbox-prefix.sh _shared/bin/rm-guard.sh` printed no difference).

## Known-good hull (KG)

Exported from `origin/main` with the `exportHull` modes (files 0555, dir 0500), in the session scratch dir (outside the repo, the worktree and the vault):

```
12b3e8f2df97b4487cc7fa8d64e63b394f0bce56d0fdc8130f74d901a1df47cc  outer-sandbox.sh
fa44f7d235caf3579c27bf1512746712064a5f23034dd6844b4483a5415a729d  outer-sandbox-prefix.sh
4f982192137c214aed2bcf911154d341e0c8423f62969da303b209dabc1c3991  rm-guard.sh
```

Every run below is `bash "$KG/outer-sandbox.sh" "$WT" -- <command>` (the changed hull only ever runs nested, as the test object). RH_MODE inside the KG hull: `bwrap`
(the user scope is a pass-through stand-in; the real systemd-run level is covered by the live measurement of Wave 4 only, risk R2).

## Pre-wave counts (the base, through the KG hull, before any edit)

| Runner | PASS | FAIL | SKIP | wall time |
|---|---|---|---|---|
| a1-outer-sandbox/run-tests.sh | 928 | 0 | 11 | 2m04s |
| a1-outer-sandbox/run-activation.sh | 18 | 0 | 4 | 1m07s |
| a1-outer-sandbox/run-integrity.sh | 8 | 0 | 0 | 1m08s |
| a1-verify/run-hull.sh | 178 | 0 | n/a | 1m17s |
| a1-lib-units/run-tests.sh | 2301 | 0 | n/a | 0m44s |
| lib/lint-tests.sh | exit 0 (LINT-RAN files=597 class_count=0) | | | |

R1 (runtime): the base `run-tests.sh` already needs 124 s in the KG hull, above the 120 s comment budget of the runners; the new cases add about 29 s (see below).

## RED proof against the base

`git archive origin/main` extracted into `/tmp/red048` of the KG hull (the hull's tmpfs, never removed by hand), the five Wave 1 test files copied over it, then
`bash /tmp/red048/_test-fixtures/a1-outer-sandbox/run-tests.sh`:

```
a1-outer-sandbox: 950 passed, 29 failed, 11 skipped          (2m33s)
```

950 = 927 pre-existing (928 minus A11) + 23 new passes; 29 FAIL; 11 SKIP (the same eleven as before). The 29 failing labels:

- A11 (argv pin, edited)
- SG1 (the signal suite under a caller that ignores HUP: `sigign-child` SigIgn=1, `launcher-HUP` hung, `rc-hardcap-HUP` rc none, `no-child-left`: the measured ai-harness red)
- SG2 (SigIgn 0000000000005001: the HUP, TERM and PIPE bits reach the command)
- SG4 (TERM), SG5 HUP, SG5 INT, SG6 (the marker stays `started`: the trap never ran, as measured in the spec)
- SG8 (five phrases), SG9b (the payload's trap, with the look-alike present), SG10 (the TERM half)
- SGU1 to SGU12 (SGU6, SGU6b, SGU10, SGU10b included) and SGU14 (osbx_fwd_signal and the constant OSBX_PROC_ROOT do not exist on the base)

Controls that PASS on the base: SG3 (exit 7, self-TERM 143), SG3b (stdin), SG7 (PID 2 under 1), SG9 (the look-alike is never signalled), SG10 HUP half, SGU13 (deferred
window), SGU15 (kit safety), GL1/GL2 for `payload-sigsuite.sh`, and every other pre-existing case.

Unit-case safety: every fake pid is above 4194304 (SGU15 counted 53 written, none below the limit) and `kill` is a recording function in the unit subshell.

## Deviations from the wave plan (reported)

- SG9 is split into two labels: `SG9` (the look-alike gets no signal, a control, green on the base) and `SG9b` (the payload's own trap still ran with the look-alike
  present, red on the base). The plan lists SG9 as a control on the base and as a case that needs the payload marker in the same sentence; two labels make both true.
- SGU6b (3 levels is the limit: found) and SGU10b (NSpid changed, start time equal) were added: they pin the depth boundary and the shape half of the re-check separately.
- SGU15 checks the kit itself without the implementation (the recorder catches a plain `kill` call), so it passes on the base as the plan expects.
- SG8 and the unit cases use the skip form of the guard as well (PD-4): outside a hull every SG/SGU case prints a named SKIP.

## Lint

`bash _test-fixtures/lib/lint-tests.sh` through the KG hull: exit 0, `LINT-RAN files=599 rules=8 class_count=0`, `new=0 stale=0`.
