# Wave 3 evidence: main script (spec 048-hull-init-process, roadmap 059)

Date 2026-12-15. Known-good hull (KG) as in wave-1.md; RH_MODE `bwrap`.

## Changes (`_shared/bin/outer-sandbox.sh`, 744 -> 750 lines)

- `osbx_probe`: `env --default-signal true` (no list; message unchanged).
- `osbx_on_signal`: `kill -TERM "$OSBX_CHILD" 2>/dev/null` replaced by `osbx_fwd_signal "$1" "$OSBX_CHILD"`; the grace killer block and the deferred branch are byte-identical;
  the comment above the function names the forward and the fallback.
- `--help`: a "Signals (spec 048)" paragraph before "Exit codes:" with the phrases `every signal at its default`, `forwarded as the same signal`, `namespace PID 2`,
  `--as-pid-1`, `nohup`, the 10 s grace, the 128+N status, the fallback and the nohup limit.

## Wave 3 alone (Wave 1 commit c81839c plus this file only; the prefix helper still the base one), `run-tests.sh` through the KG hull

```
a1-outer-sandbox: 955 passed, 24 failed, 11 skipped          (3m30s, the red cases wait for their markers)
```

Green as the plan names them: N7, N7a (probe rejects an env without --default-signal: exit 99, nothing ran), SG8 (five phrases), SGU13 (deferred window), the J-cases and
R-cases. Red because the prefix helper is missing (osbx_fwd_signal does not exist): A11, SG1, SG2, SG4, SG5 x2, SG6, SG9b, SG10 (TERM), SGU1 to SGU12, SGU14.
(`osbx_fwd_signal` is not stubbed in this file: with the helper absent a forwarded signal ends as "command not found"; the integration below has both.)

## Batch B integration (Waves 2 and 3 in one tree), `run-tests.sh` through the KG hull

```
a1-outer-sandbox: 1002 passed, 0 failed, 11 skipped          (2m35s, includes the 22 mutant arms of Wave 4)
```

SG1 to SG11 and SGU1 to SGU15 all green, A11 green, E1 green, SKIP count equal to the base (11).
