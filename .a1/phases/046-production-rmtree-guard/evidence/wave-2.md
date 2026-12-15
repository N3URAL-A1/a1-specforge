# Wave 2 evidence: shell twin, two-language refusal, sandbox counter-test

Every run through the hull: `bash /home/rob/claude-projects/a1-specforge/_shared/bin/outer-sandbox.sh <worktree> -- <cmd>`.

## Files

- `_shared/bin/rm-guard.sh` (twin: `a1_rm_guard_tree [--one-file-system]`, `a1_rm_guard_file`, `a1_rm_guard_dir`; same reason ids and the same one stderr line as the node guard; refusal returns 1; no `prefix` option; no NUL reasons because a shell argument cannot hold NUL)
- `_test-fixtures/a1-lib-units/cases/rm-guard-sh.cjs` (343 checks)
- `_test-fixtures/lib/prod-rm-counter-test.sh`, `prod-rm-standin.cjs.frozen`, `prod-rm-standin.sh.frozen`
- `.a1/verify.json` entry after `sandbox-counter-test.sh` (sandbox-skip form)

## Red first

- Unit case against a lib copy whose `bin/` has no twin: `FAIL  twin file exists` / `UNITS 0 1`.
- Counter-test: the stand-in pass is the red witness (below); the guard pass is green.
- NOTE honest order: I wrote the twin before running the new unit case, so the red run was made afterwards on a copy without the twin.

## Unit case, green

`node cases/rm-guard-sh.cjs`: `UNITS 343 0`. It covers every refusal reason in both languages (38 rows: roots, targets, `-rf` dash arg, empty arg, newline escaping), identical stderr line node vs shell, shell status 1, canaries intact, fake HOME below TMPDIR, `--one-file-system` passthrough, `a1_rm_guard_dir` on a non-empty dir, `set -u`, sourcing without side effects, node exports and require list (fs, os, path).

Full `a1-lib-units`: `2247 passed, 1 failed`. The one failure is `vault-tooling ux-gate.cjs run (227)` of Wave 8 (a file another agent is migrating right now), not this wave.

## Counter-test (hull)

```
PROD-RM-COUNTER cases=19 canary_deleted=28 control_deleted=2 mode=standin
PROD-RM-COUNTER cases=19 canary_deleted=0 control_deleted=2 mode=guard
prod-rm-counter-test: 61 passed, 0 failed
```

Stand-in pass per class (node and shell): empty, fake-home, parent-of-root, relative, dotdot, root-itself, symlinked-ancestor: the aimed canary is gone (RED). slash: the root dummy logged the attempt, nothing deleted. nul: the node stand-in threw before any delete (shell: n/a). symlink-out: only the link is gone, canary kept.
Guard pass: every class refused (node rc 3, shell rc 1) with exactly one `FAIL rm-guard:` line, no canary gone, no delete of `/` asked, control file intact; the control target inside the root is deleted by node and shell.

Outside the sandbox flag (inside the hull with `A1_OUTER_SANDBOX` unset): exit 2, one FAIL harness line, the hull TMPDIR entry count 0 before and after.

## FR-014 exceptions (decided by the coordinator)

- Stand-ins resolve the target against the cwd (node `path.resolve`, shell `${1:-$PWD}`), otherwise an empty target deletes nothing and the class could never be red.
- `symlink-out` is GREEN-ONLY: a raw delete of a symlink removes only the link. The guard also removes the link (FR-004), so the guard pass expects exit 0 for this class, not a refusal. The red witness for symlinks is `symlinked-ancestor`.
- `nul` is node-only (green-only: stand-in throws before a delete); shell reports n/a.

## Not done

- Per-defect mutant runs against the twin: the permission classifier denied the sed-mutation command (reason "Undermining Oversight"), so I did not retry. The counter-test stand-in pass is the red witness for the class of defect "no guard", but no single-check mutants of `rm-guard.sh` were proven red.
- The plan's `lint-tests.sh` stays at 0 findings (`LINT-RAN ... class_count=0`).
- No full `bin/run-suites.sh` run (instructed).
