# _test-fixtures/lib

Shared helpers of the fixture suites. The conventions (rules, lint, threat model) live in `../CONVENTIONS.md`, sections
"Deleting in tests: the guard" and "Deleting in production code: the guard (spec 046)"; this file is the reference for the
files in this directory.

**HARD RULE: no real path (real home, repository, worktree, vault) is ever a deletion target, not even with a broken guard.**
Defect proofs run only on scene paths; the "real home" of such a test is a fake one made with a `getent` shim (bash,
`FAKE_PW_HOME`) or an `os.userInfo` preload (node). Background: STATUS of spec 045, "Round 3" (postmortem 2026-12-08: a defect
proof wiped the sandbox's writable worktree mount).

| File | Purpose |
|---|---|
| `tmp.sh` | bash guard: `mk_workdir`, `mk_tmpfile`, `a1_fx_rm_tree`, `a1_fx_cleanup`, `a1_fx_child_env`, `a1_fx_require_guard`, `a1_fx_require_sandbox`. Source it; never execute it. |
| `safe-tmp.cjs` | node twin: `mkWork(label)`, `rmTree(path)`, `childEnv()`. |
| `lint-tests.sh` | the lint (8 rules) and the baseline/allowlist logic; `--helper-hash file:fn,...` prints the hash for an allowlist entry. |
| `lint-baseline.txt` | empty since Wave 4 (`BASELINE_MAX=0`); every finding fails. `--baseline-max N` exists for the self-test only (needs `--root`). |
| `lint-allowlist.txt` | bin/ tooling with its own guard; fixed counter, helper hash per entry. |
| `sandbox-counter-test.sh` | sandbox only: a broken `mktemp` must delete nothing with the guard (and does with `old-tmp.sh.frozen`). |
| `allowlist-guard-test.sh` | sandbox only: the full evidence matrix for the guards of the bin scripts and their `mktemp` creation sites. |
| `rm-dummy.sh`, `fs-root-dummy.cjs` | the root dummy: `a1_fx_install_rm_dummy <dir>` shadows `rm` (and a node preload shadows `fs.rmSync`) so that a target that resolves to `/` (`/`, `//`, `/.`, `/..`, a symlink to `/`) is logged to `RM_LOG` and skipped, never deleted (resolved with `cd -P` / `fs.realpathSync`; a child calling an absolute-path `rm` is not covered). Tests that hand `/` to a guard use it. |
| `old-tmp.sh.frozen` | the pre-guard helper, kept only as the counter-test's baseline. Never scanned. |
| `lint-prod-rm.sh` | the production lint (spec 046, 9 rules, one awk process over `*.cjs *.js *.mjs *.sh` outside `_test-fixtures`, `.a1`, `docs`): shipped code deletes only through `_shared/lib/rm-guard.cjs` and `_shared/bin/rm-guard.sh`. Prints `PROD-RM-LINT files=.. findings=..`; exit 0 at `findings=0`. `BASELINE_MAX=0`. Self-test: `../a1-tmp-hygiene/prod-rm-lint-selftest.sh` (`PROD-RM-SELFTEST ... missed=0`). |
| `lint-prod-rm-baseline.txt` | empty since Wave 10 of spec 046 (header comment only). Format `<count><TAB><path>`; any entry above `BASELINE_MAX=0` fails. |
| `prod-rm-counter-test.sh` | sandbox only: ten hostile target classes against the frozen stand-ins (red, a canary dies) and against the node guard and the shell twin (green, `canary_deleted=0`). Not named `run*.sh`; exit 2 without `A1_OUTER_SANDBOX=1`. |
| `prod-rm-standin.cjs.frozen`, `prod-rm-standin.sh.frozen` | the unguarded stand-ins of the counter-test (the only place of the deletion literal). Data files, never scanned or run by the suites. |
| `../a1-lib-units/rm-char-golden/*.txt` | golden transcripts of the five production groups (`state`, `xprov`, `intent`, `vault-tooling`, `shell`): the behaviour of every migrated site, compared byte for byte by `a1-lib-units`. Written only by hand with `A1_RM_CHAR_WRITE=1` on unmigrated code. |
| `bounded.sh`, `vlock.sh` | unrelated helpers (bounded runs, verify lock). |

## tmp.sh

```bash
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2
mk_workdir WORK my-label        # sets $WORK, a fresh real dir below the suite root; call directly, not in $(...)
mk_tmpfile LIST my-label        # an empty file below the root
a1_fx_rm_tree "$WORK/sub"       # the only way to delete a tree; exit 2 unless strictly below the own root
a1_fx_child_env                 # opt-in: children may delete below this root (see below)
a1_fx_require_guard             # exit 2 unless this process owns an active guard
a1_fx_require_sandbox           # exit 2 unless A1_OUTER_SANDBOX=1
```

- Root: `a1-fx-root.XXXXXX` directly below the realpath of `TMPDIR`; marker file `.a1-fx-root` with `pid=` and `root=`. The
  marker is never a deletion target. `TMPDIR` must not be `/`, `/home`, `/Users`, `/root`, the real home (account database,
  never `$HOME`) or an ancestor of it. A fake `HOME` below `TMPDIR` is allowed.
- `a1_fx_rm_tree`: one path; refuses (exit 2, `FAIL  harness (tmp.sh)` on stderr) empty paths, protected paths and anything not
  strictly below the root after realpath; a symlink is removed as a link; a missing target below the root is a no-op.
- `a1_fx_cleanup`: the EXIT trap, installed by `tmp.sh` unless the suite has its own (then call it from there); works only in
  the top-level shell.
- Subshell rule: `( ... )` and `$(...)` of the owning process may call `a1_fx_rm_tree` (same marker pid).
- Child opt-in: after `a1_fx_child_env` a child process (`bash -c`, a script, node) may delete below the owner's root when the
  marker names exactly the exported pid and root and that pid is a live ancestor of the child (Linux `/proc/<pid>/stat`, else
  `ps -o ppid=`, depth 64). Forged variables, a dead pid, a `setsid`-detached process and an owner reparented to pid 1 are
  refused; without the opt-in every child is refused. Plain `bash -c` children need the functions exported (`export -f`).

## safe-tmp.cjs

```js
const { mkWork, rmTree, childEnv } = require('../lib/safe-tmp.cjs');
const dir = mkWork('label');   // fresh dir below this process's own root (deleted at exit)
rmTree(dir);                   // throws, deleting nothing, unless strictly below the own root
childEnv();                    // opt-in for the node process's own children, like a1_fx_child_env
```

`rmTree` accepts a target below the root of a parent shell too, under the same conditions as the bash opt-in. The real home
comes from `os.userInfo()` (a test replaces it with a preload to get a fake one).

## Lint markers (details in CONVENTIONS.md)

- `# a1-fx-lint: allow <reason>`: a recursive delete of a literal target on that line (shell only, never `~`, a glob, `..`).
- `# a1-fx-lint: allow-data <reason>` (js: `// ...`) on the line before a statement: planted test data only; in js only an
  assignment or an array/object literal without a call.
- Allowlist: only `bin/`, fixed counter, helper hash per entry; a changed helper invalidates the entry.

## Threat model

Mistakes (broken `mktemp`, empty variable, wrong path), not an attacker or a hostile test that edits these files. A
time-of-check to time-of-use window between the realpath check and the delete exists and is accepted.

## Sandbox tests

`sandbox-counter-test.sh`, `allowlist-guard-test.sh` and `prod-rm-counter-test.sh` exit 2 unless `A1_OUTER_SANDBOX=1`:

```bash
bash outer-sbx.sh <worktree> -- bash _test-fixtures/lib/sandbox-counter-test.sh
bash outer-sbx.sh <worktree> -- bash _test-fixtures/lib/allowlist-guard-test.sh
bash outer-sbx.sh <worktree> -- bash _test-fixtures/lib/prod-rm-counter-test.sh
```

Even there the hard rule holds: only scene targets, a fake real home through the getent shim.
