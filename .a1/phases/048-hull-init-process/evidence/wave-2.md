# Wave 2 evidence: prefix helper (spec 048-hull-init-process, roadmap 059)

Date 2026-12-15. Known-good hull (KG) as in wave-1.md (sha256 12b3e8f2..., fa44f7d2..., 4f982192...); RH_MODE `bwrap`. The Wave 2 state (Wave 1 commit c81839c plus
`outer-sandbox-prefix.sh`, the A11 edit and SG11, WITHOUT Wave 3) was exercised in a clone of the worktree, nested inside the KG hull.

## Changes

- `_shared/bin/outer-sandbox-prefix.sh`: the payload argv is `env --default-signal -- env -u RUST_SIGPIPE -- <command>` (see the deviation below); appended
  `OSBX_PROC_ROOT=/proc` (constant, never read from the environment), `OSBX_FWD_DEPTH=3`, `osbx_fwd_read`, `osbx_fwd_last`, `osbx_fwd_shape`, `osbx_fwd_start`,
  `osbx_fwd_find`, `osbx_fwd_recheck`, `osbx_fwd_signal` (builtins only, no stderr on any path, plain `kill`). File: 354 -> 445 lines.

## Result (Wave 2 alone, `run-tests.sh` through the KG hull)

```
a1-outer-sandbox: 968 passed, 12 failed, 11 skipped          (2m19s)
```

Still red, as the plan expects (they need Wave 3: the hull's `osbx_on_signal` still sends SIGTERM to the outer bwrap and `--help` has no Signals paragraph):
SG4, SG5 (HUP), SG5 (INT), SG6, SG8 (five phrases), SG9b, SG10 (TERM half), SGU12. Green: SG1, SG2, SG3, SG3b, SG7, SG9, SG10 (HUP half), SG11, SGU1 to SGU11
(SGU6b, SGU10b included), SGU13 to SGU15, A11, E1, and every other pre-existing case.

## Deviation: RUST_SIGPIPE (found by the pre-existing case E1)

With the list-less reset, uutils `env` 0.10.0 (the `env` of this host) exports `RUST_SIGPIPE=default` to the command when SIGPIPE is in the reset. Measured:

```
$ env -i /usr/bin/env --default-signal /usr/bin/env          ->  RUST_SIGPIPE=default
$ env -i /usr/bin/env --default-signal=INT,QUIT,HUP,TERM /usr/bin/env   ->  (empty)
$ env -i /usr/bin/env --default-signal -u RUST_SIGPIPE /usr/bin/env     ->  RUST_SIGPIPE=default   (env sets it after the option -u)
$ env -i /usr/bin/env --default-signal -- /usr/bin/env -u RUST_SIGPIPE /usr/bin/env   ->  (empty)
```

With the literal argv of FR-001 the existing case E1 (`inside: exactly the allowlisted variables`) went red: `keys: ... RUST_SIGPIPE ...`. That contradicts SC-004 (every
existing verdict stays) and the Compliance rule (no new environment variable inside), and the hull's `--help` text ("only PATH, HOME, TMPDIR, LANG, ... are set").
Chosen fix: a second `env -u RUST_SIGPIPE --` in the argv (the second env resets nothing and sets nothing; measured SigIgn stays 0000000000000000 with HUP, TERM and
PIPE ignored by the caller; GNU env has no such variable and the unset does nothing). Cost: the argv no longer ends with the literal `env --default-signal -- <command words>`
of FR-001; A11 pins the new form (`tail -9`), SG11 pins the empty `RUST_SIGPIPE`, mutant arm r removes the strip and must turn SG11 red. If the owner prefers the
literal argv, the alternative is to add RUST_SIGPIPE to E1's allowlist and to the help text (a verdict change of an existing case): decision for Rene / Alex.
