# Fixture Suite Conventions

Every CLI change needs fixture coverage. Suites live at
`_test-fixtures/<suite>/run-tests.sh` — this is the standardized name across
all suites (the historical mix of `run.sh` / `run-test.sh` / `run-tests.sh`
was unified 2026-07-12). Run them with the parallel runner (spec 026-fast-fixture-suites):

```bash
bash bin/run-suites.sh                                   # full run, all discovered suites
bash bin/run-suites.sh a1-gates-lint                     # subset: every runner in one directory
bash bin/run-suites.sh a1-gates-lint/run-wave13.sh       # subset: one suite identity
```

The runner prints the log directory first (`log dir: ...`, one log per suite) and ends with a timing
table. Exit codes: 0 all green, 1 a suite failed (or the leak/reconcile check), 2 usage or
configuration error (nothing started). Workers run with `LC_ALL=C` and an isolated HOME and vault
(empty sentinel `A1_VAULT_ROOT`), like CI. `bash bin/run-suites.sh --help` lists the options.
Fallback, sequential: `for r in _test-fixtures/*/run*.sh; do bash "$r" || break; done`

A new suite must be matched by `affected` or `smoke` in `.a1/verify.json` (`verify affected-map --check` fails with `unmapped_command`): trace it with `bash bin/affected-trace.sh --only <id> --out <dir>` (Linux with strace, through the outer sandbox) and add its id to every key whose files or listed folder the trace reads (to every key when the trace has a `?` line); only when it cannot be traced and runs under 30 s, add it to `smoke`. Then refresh `DC_BYTES` in `_test-fixtures/a1-verify/cases-outer-sandbox.sh`; the change needs a `config_change` disposition reviewed by a second reviewer.

## Runner pattern

Each suite is a self-contained bash script with `set -u`, a `pass=0 fail=0` counter pair,
and `assert_rc`/`assert_true`-style helpers that print `PASS`/`FAIL  <name>` per case. The
last two lines of every suite are a summary echo and the exit gate:

```bash
# from _test-fixtures/a1-reservations/run-tests.sh:14-33
set -u
# Shared temp helper: guarded, explicit template, one EXIT trap (see "Isolation").
. "$(cd "$(dirname "${BASH_SOURCE[0]}")/../lib" && pwd)/tmp.sh" || exit 2

pass=0
fail=0

mk_workdir WORK work
FILE="$WORK/reservations.json"

assert_rc() {
  local name="$1" expected="$2" actual="$3" out="$4"
  if [[ "$actual" -ne "$expected" ]]; then
    echo "FAIL  $name: expected exit $expected, got $actual"
    echo "----- output -----"; echo "$out"; echo "------------------"
    fail=$((fail + 1))
  else
    echo "PASS  $name (exit $actual)"
    pass=$((pass + 1))
  fi
}
```

```bash
# last two lines of every suite
echo "<suite>: $pass passed, $fail failed"
[[ $fail -eq 0 ]]
```

The final `[[ $fail -eq 0 ]]` is the script's exit status: exit 0 means all cases in the
suite are green, exit 1 means at least one case failed.

## Isolation

- All mutable state goes into a directory from `mk_workdir <VAR> <label>` (file: `mk_tmpfile`)
  in `_test-fixtures/lib/tmp.sh` — never write into the repo tree or a fixed path. The helper
  passes an explicit `"${TMPDIR:-/tmp}/..."` template (macOS `mktemp` without one ignores
  `$TMPDIR` and leaked ~15k dirs a day), guards the result (`mktemp` failure, empty, not a dir,
  realpath), and removes everything with one EXIT trap. Call it directly, not inside `$(...)`.
  A suite with its own EXIT trap must call `a1_fx_cleanup` from it. A bare `mktemp`,
  `mktemp -d` or `mktemp -t` is a red lint case (`a1-vault-fallback` L2); the runtime check is
  `a1-tmp-hygiene`.
- `tmp.sh` exports `A1_GATE_LOG_SKIP_ROOT=<this checkout>` so suite gate calls do not append to the
  checkout's `.a1/phases/*/gate-log.jsonl`. Fixture-only: `gate-log.cjs` honours it only when the work
  tree is the tools' own source checkout and `_test-fixtures/lib/tmp.sh` exists there (inert in plugin
  installs and consumer repos). Never set it in a session, and hooks/skills must never source
  `_test-fixtures/lib/tmp.sh`: a skipped run is invisible to retro validate and the run record.
- CI additionally runs with `HOME=$(mktemp -d)` so suites cannot depend on a developer's
  real `~/.claude/` state.
- Git fixtures: `cd` into the temp root first, set `GIT_CEILING_DIRECTORIES` to its parent so a stray `git`
  never finds the real repo, and never write `git -C "$VAR"` with a variable that can be empty (an empty path
  is the current directory: a fixture once committed into the feature branch; the `a1-vault-fallback` L3 lint flags
  the statically empty forms; where the variable can be empty, use a guard such as `git_in` in `a1-xprov`). A fixture or mutant that
  writes under `$HOME` runs with its own `HOME` inside the temp root.
- After touching any fixture script, also run `_test-fixtures/a1-vault-fallback/run-tests.sh` (portability
  lint L1b/L2b, a few seconds).
- Original fixture data (vault fixtures, sample registries, etc.) is immutable — copy it
  into the temp workdir before mutating, never edit the checked-in fixture in place.
- JSON assertions go through `node -e '...'` rather than shell string matching/quoting,
  to avoid brittle quoting and to actually parse the structure being asserted on.

## Deleting in tests: the guard (specs 039 and 045)

Origin: on 2026-12-06 a broken `mktemp` printed `/home`, a test library set `T=/home` and its EXIT trap ran a recursive `rm`
on it. A second incident on 2026-12-08 (STATUS of 045, "Round 3") wiped the writable worktree bind mount of the outer sandbox
while a defect proof aimed at the real home. Both are why the rules below exist.

**HARD RULE: no real path is ever a deletion target, not even with a broken guard.** Real home, repository, worktree and
vault are never the target of `rm -r`, `a1_fx_rm_tree`, `rmTree` or a `*_rm_below` helper, not in a test and not in a defect
proof. A defect proof (re-inserting a defect to see the test go red) deletes only paths inside its own scene, and the
"real home" of such a test is a fake one: a `getent` shim on `PATH` (bash; the shim reads `FAKE_PW_HOME`) or a preload that
stubs `os.userInfo` (node). Before and after a defect run note `git rev-parse --short HEAD` and a hash of `git status --short`.
The lint rule `real-path-target` flags the textual cases (see Lint below).
`/` as data: a test that hands `/` (or `//`, `/.`, `/..`) to a guard on purpose never runs a real recursive delete of it. It sources
`lib/rm-dummy.sh` and calls `a1_fx_install_rm_dummy <dir>`: a dummy `rm` (and `unguarded-delete`, the stand-in for an unguarded
suite's delete) first on PATH, plus a node preload, records a target that RESOLVES to `/` in `RM_LOG` and skips it. The path is resolved (`cd -P`/`pwd -P`, `fs.realpathSync`), not compared as text, so `//`, `/.`, `/..` and a symlink to `/` are caught; the preload understands strings, Buffers and `file:` URLs and covers `rmSync`, `rmdirSync`, `unlinkSync`, the callback forms and `promises.rm/rmdir/unlink`. NOT covered: a child process that calls an absolute-path `rm`, native addons. Code that must stay safe therefore also relies on the scene-only precondition below.
"Red against the old guard" for `/` then means "the old guard asked to delete `/`" (`a1_fx_root_attempts`), and the new guard must
leave the log empty. Every case checks first that its targets lie inside the scene (or are `/`, empty) and exits 2 otherwise.
A real `rm` with `/` as target is a lint finding, also with an allow marker.

API (`lib/tmp.sh`, `lib/safe-tmp.cjs`; details in `lib/README.md`):

| Call | Meaning |
|---|---|
| `mk_workdir VAR label`, `mk_tmpfile VAR label` | a fresh dir / file below the suite's private root; call directly, not in `$(...)` |
| `a1_fx_rm_tree path` | the only way a suite deletes a tree: strictly below the own root after realpath, else exit 2 |
| `a1_fx_cleanup` | the EXIT trap (top-level shell only) |
| `a1_fx_child_env` | opt-in for child processes (see below) |
| `a1_fx_require_guard`, `a1_fx_require_sandbox` | destructive helpers and tests exit 2 without a guard / without `A1_OUTER_SANDBOX=1` |
| `mkWork(label)`, `rmTree(path)` (node) | the twins for `.cjs` tests; own root per process, deleted at exit |

Rules of the guard: the root is `a1-fx-root.XXXXXX` directly below the realpath of `TMPDIR`; `TMPDIR` itself must not be `/`,
`/home`, `/Users`, `/root`, the real home (account database via `getent`/`dscl`, never `$HOME`) or an ancestor of it. A fake
`HOME` below `TMPDIR` is fine. The root holds a marker `.a1-fx-root` (`pid=`, `root=`); every deletion needs the own marker.
The marker itself is never a target. `a1_fx_rm_tree` refuses (exit 2 and a `FAIL  harness (tmp.sh)` line) anything outside the
root, a symlink is removed as a link and never followed, and a missing target below the root is a no-op.

- **Subshells.** `( ... )` and `$(...)` of the owning process may call `a1_fx_rm_tree` (the marker pid is `$$` there). A
  real child process (`bash -c`, a script, `node`) has another pid and is refused.
- **Child opt-in.** The owner calls `a1_fx_child_env` (node: `childEnv()`); it exports `A1_FX_PARENT_ROOT` and
  `A1_FX_PARENT_PID`. A child then may delete below the owner's root, only when the marker names exactly that pid and root, the
  root has the guard's shape, and the marker pid is a LIVE ANCESTOR in the parent chain of the child (Linux
  `/proc/<pid>/stat`, otherwise `ps -o ppid=`; depth 64, stops at pid 1). The variables alone never suffice: forged variables, a
  dead pid, a detached (`setsid`) process or an owner reparented to pid 1 are refused. Without the opt-in every child stays
  refused. Guard functions are exported to a plain `bash -c` child with `export -f`.
- **Sandbox duty.** Tests that break the guard on purpose (`lib/sandbox-counter-test.sh`, `lib/allowlist-guard-test.sh`) run only
  inside the outer sandbox and exit 2 as their first action without `A1_OUTER_SANDBOX=1`. They are not named `run*.sh`, so the
  runner and CI never pick them up. Their scene targets still follow the hard rule above.

Lint (`lib/lint-tests.sh`) and self-test (`a1-tmp-hygiene/lint-selftest.sh`, 258 planted cases, run from `a1-tmp-hygiene`):

- Rules: `rm-rf-var`, `rm-rf-literal`, `find-delete`, `rmtree`, `rmsync`, `mktemp-d`, `entry-no-guard`, `real-path-target`. Every
  suite deletes through the guard; the lint is the gate, the baseline (`lint-baseline.txt`) is EMPTY since Wave 4 (`BASELINE_MAX=0` in the lint; a new entry fails the cap) and every finding fails. The gate call is plain `bash _test-fixtures/lib/lint-tests.sh`; never `--baseline`,
  `--write-baseline`, `--shrink-baseline` or `--allowlist` in a CI call (`--allowlist` is refused without `--root`).
- Marker `# a1-fx-lint: allow <reason>` on a line allows a recursive delete of a literal target (never `~`, a glob, `..`,
  or a leading `/` outside a quoted payload; `/tmp/<one fixed name>` is the one exception), only in shell, never when the same
  command has a variable target.
- Marker `# a1-fx-lint: allow-data <reason>` on the line before a statement marks planted TEST DATA: shell, a `mktemp -d` text
  inside the single-quoted string that statement opens (never `bash -c`/`eval`, never a real command substitution); js
  (`// a1-fx-lint: allow-data ...`), a finding that vanishes when every string literal is blanked, only in an assignment or an
  array/object literal: no call, no `exec`/`spawn`/`eval`, template interpolation `${...}` counts as code. Put the payload in its
  own assignment, then use the variable.
- Allowlist (`lib/lint-allowlist.txt`, fixed counter `ALLOWLIST_COUNT` in `lint-tests.sh`): only paths under `bin/`, for tooling
  whose OWN guard is proven by `lib/allowlist-guard-test.sh` and by the slim cases B1..B3 of `a1-tmp-hygiene` (which run bare,
  also in CI). An entry names the guard helper functions and the sha256 of their text; changing a helper makes the entry invalid
  and the lint red until the evidence is re-reviewed (`lint-tests.sh --helper-hash file:fn,...` prints the new hash). The counter
  changes only with review.

Threat model: the guard protects against MISTAKES (a broken `mktemp`, an empty variable, a wrong path, a stale trap), not
against an attacker or a hostile test that edits `tmp.sh`, its variables or the lint. Known limits: a time-of-check to
time-of-use window between the realpath check and the delete (a path swapped for a symlink in between); the checks read the
marker and the opt-in variables from the environment of the same user; the node and bash guards are separate implementations
that must be kept in step by their counter tests.

## Deleting in production code: the guard (spec 046)

Shipped code (`_shared`, `bin`, `skills`, `hooks`) deletes only through one choke point. The test side is the section above;
this one is the production side. Both share the protected-path rule (account-database home, never only `$HOME`).

**Rule: no raw removal primitive in shipped code.** Every deletion names the allowed root of its call site. The two guard
files are the only places that call the primitive: `_shared/lib/rm-guard.cjs` (node) and `_shared/bin/rm-guard.sh` (shell
twin, sourced, defines functions only). The lint `lib/lint-prod-rm.sh` has an EMPTY baseline and `BASELINE_MAX=0`; every
finding fails.

API (node, `require('<rel>/_shared/lib/rm-guard.cjs')`):

| Call | Meaning |
|---|---|
| `rmTree(target, {roots, prefix?, force?, ...rest})` | recursive removal (`fs.rmSync` with `recursive`); `force` only swallows ENOENT |
| `rmFile(target, {roots, prefix?, force?})` | one file or link; refuses a directory (`is-directory`); `force` swallows ENOENT only |
| `rmDir(target, {roots, prefix?})` | empty directory; errors as the raw call |
| `assertRemovable(target, {roots, prefix?})` | checks only, returns the normalized target, deletes nothing |
| `gitRemovalArgv('worktree-remove' or 'clean', target, {roots, flags?, prefix?})` | argv (without the git binary) after the same checks; the caller runs git. `clean` defaults to `-fdq` and runs as `-C <target> clean` |
| `RmGuardError` | `code` `E_RM_GUARD`, fields `reason`, `target`, `roots` |

Shell twin: `a1_rm_guard_tree [--one-file-system] TARGET ROOT...`, `a1_rm_guard_file TARGET ROOT...`,
`a1_rm_guard_dir TARGET ROOT...`, and `a1_rm_guard_check TARGET ROOT...` (the checks of a tree removal only, deletes nothing; the twin of
`assertRemovable`; call it BEFORE a `chmod` that opens a tree, so a refused target never gets its modes changed). A refusal returns 1 and deletes nothing. The twin has no `prefix` option (a shell site names
a narrower root instead). Its removal runs `rm -rf --`, `rm -f --` or `rmdir --` on the normalized absolute path.

Checks, in this order: roots (array, not empty, string, no NUL, absolute, not `/`, `/home`, `/Users`, `/root`, existing
directory, not protected), the shape of the optional prefix (`bad-prefix`: a non-empty string without `/` or NUL; checked BEFORE the
target, node only), target (string, not empty, no NUL, absolute, no `..` element), protected target (tree only), realpath
of the nearest existing ancestor of the parent, strictly below one root, optional prefix match on the first path element below the
root (`prefix-mismatch`). Protected: `/`, `/home`, `/Users`, `/root`, the account-database home, every ancestor of it and `$HOME` itself. A fake
`HOME` strictly below `realpath(os.tmpdir())` does not protect its own ancestors for a root at or below that tmp dir (the
rule of `lib/tmp.sh`; the suite runner puts a fake HOME below `TMPDIR`). The protected set is read at call time, never cached.

A refusal writes ONE line to stderr, `FAIL rm-guard: target=<t> reason=<id> roots=<r,..>` (control characters as `\xNN`),
and the node guard then throws `RmGuardError`, so a caller that swallows the error still leaves the line (rule M6).
Reason ids (node): `roots-empty`, `roots-not-array`, `root-not-string`, `root-empty`, `root-nul`, `root-not-absolute`,
`root-protected`, `root-missing`, `root-not-dir`, `target-not-string`, `target-empty`, `target-nul`, `target-relative`,
`target-dotdot`, `target-protected`, `ancestor-unresolvable`, `target-is-root`, `target-ancestor-of-root`,
`target-outside-root`, `bad-prefix`, `prefix-mismatch`, `is-directory`, `bad-kind`, `bad-flags`, `target-is-symlink` (the git
kinds only: git follows a symlink in the final name, the tree removal does not). The twin uses the same ids
except those that need a type, a NUL, a prefix, a kind or flags; it has no git kind, so no `target-is-symlink`.

**Symlinks.** A symlink as target is removed as a link; its target is never followed or touched (the final name is not
resolved, only the parent chain). A symlink in the PARENT chain is resolved: a target below a link that leaves the root is
refused (`target-outside-root`).

Roots per group (the register of the plan; the final expression per site is in `evidence/wave-<n>.md`):

| Group | Allowed root |
|---|---|
| state (locks, stores, verify-*) | the parent of the lock or tmp dir the site owns (`path.dirname(lockDir)`), the store dir, or `realpath(os.tmpdir())` with the site's prefix (`a1-attr-`, `a1-fx-verify-`, `a1-verify-` (also the prefix of `a1-verify-runner-`), `a1-fx-feature-`) |
| xprov (`xprov-*.cjs`) | the xprov home, the artifacts, snapshots, scan-records, hits or marker dir the site writes to, or `realpath(os.tmpdir())` with the site's prefix (`a1-xprov-*`) |
| intent (`intent-*.cjs`, `worktree.cjs`) | `<homedir>/.a1-intents/...` (runs, ledger), `<homedir>/Library/LaunchAgents`, the seal root, `<projects>/a1-worktrees` for `git worktree remove` |
| vault-tooling (dashboard, fs-safe, pack, vault-*, ux-gate, run) | the parent of the file written (`path.dirname(file)`), `<destRepo>/.a1/packs`, the mirror set root (`realSetRoot`), the gate `runDir`, `realpath(os.tmpdir())` with `a1-unicode-` |
| shell (`bin/*.sh`, `_shared/bin/outer-sandbox-prefix.sh`) | `$r`, the resolved root inside `rs_rm_below`, `at_rm_below`, `gl_rm_below`; `$WORKDIR`; the lock dir; `$OSBX_BASE` or the registered prefix dir for `osbx_wipe` |

The lint decides the group from the file name (`group_of` in `lint-prod-rm.sh`): `*.sh` shell; `xprov-*.cjs` xprov;
`intent-*.cjs` and `worktree.cjs` intent; `locks`, `disposition-store`, `gate-log`, `owner-store`, `pr-merge-guards` and
`verify-*.cjs` state; everything else vault-tooling.

Migration rules (they stay the rules for every change):

- M1 Recursive `rmSync` becomes `rmTree(t, {roots, force})`. Non-recursive `rmSync(file, {force})` and `unlinkSync` become
  `rmFile` (`force` exactly when the old call had it). `rmdirSync` becomes `rmDir`. Other options unchanged.
- M2 A relative target becomes `path.resolve(...)` at the site.
- M3 A site that deletes its own container (lock dir, scratch dir) passes the container's PARENT as root.
- M4 A root that can legitimately be absent (xprov home before first use, `~/.a1-intents/runs`): the site checks
  `fs.existsSync(root)` first and returns the old outcome (force: no-op).
- M5 An injected op (`removeFile(p, roots)`) routes through the guard; a test harness that injects it is updated with it.
- M6 An existing `try { ... } catch {}` around a site stays; the stderr line keeps a refusal visible.

Lint and ratchet (`lib/lint-prod-rm.sh`, self-test `a1-tmp-hygiene/prod-rm-lint-selftest.sh`, case L2 of `a1-tmp-hygiene`):
scope is every `*.cjs *.js *.mjs *.sh` under the repo root except `_test-fixtures`, `.a1`, `docs` (root), `node_modules`,
`.git`; the two guard files are allowlisted by exact path. Rules: `fs-remove-token`, `fs-remove-call`, `fs-remove-destructure`,
`child-rm`, `child-find-delete`, `git-clean`, `git-worktree-remove`, `sh-rm`, `sh-find-delete`. The baseline
(`lint-prod-rm-baseline.txt`) is empty and `BASELINE_MAX=0` is a fixed number in the script; a new entry fails the cap.
Output: `PROD-RM-LINT files=<n> findings=<n> ... baseline_sum=0 baseline_max=0`, exit 0 only at `findings=0`. The gate call is
plain `bash _test-fixtures/lib/lint-prod-rm.sh`; never `--baseline`, `--write-baseline`, `--shrink-baseline`, `--no-baseline` or
`--baseline-max` in a CI or verify call (`--baseline-max` is refused without `--root`).

Raw-primitive check (outside the two guard files, the scan exclusions and comment lines; expect no code line):

```bash
grep -rnE '\b(rmSync|rmdirSync|unlinkSync|rimraf)\b' _shared bin skills hooks --include='*.cjs' --include='*.js' --include='*.mjs' \
  | grep -v -e '_shared/lib/rm-guard.cjs' -e ':[0-9]*:[[:space:]]*/\*' -e ':[0-9]*:[[:space:]]*\*'
```

How to add a deleting site:

1. Pick the narrowest root that is a real directory at call time (the parent of what you own, never the home, the repo or a
   worktree root). If the root can be absent, apply M4.
2. Write the site test first: a scene with a canary outside the root (and a symlink that leaves the root); the site must refuse
   with the `FAIL rm-guard:` line and keep the canary. Red on the raw call, green on the guard. Use a scene dir and a fake
   real home (`getent` shim or `os.userInfo` stub), never a real path.
3. Call the guard (node `rmTree`/`rmFile`/`rmDir`, shell twin function; `git` removal through `gitRemovalArgv`).
4. Run `bash _test-fixtures/lib/lint-prod-rm.sh` (must print `findings=0`) and the group's golden transcript
   (`a1-lib-units/rm-char-golden/<group>.txt`, written once with `A1_RM_CHAR_WRITE=1` on the unmigrated code, never in CI).

Counter-test (`lib/prod-rm-counter-test.sh`): hands ten hostile classes to the frozen unguarded stand-ins (red: a canary dies)
and then to the guard and the twin (green: `canary_deleted=0`). SANDBOX ONLY: it runs through the outer hull
(`bash _shared/bin/outer-sandbox.sh <worktree> -- bash _test-fixtures/lib/prod-rm-counter-test.sh`) and exits 2 as its first
action without `A1_OUTER_SANDBOX=1`. The deletion literal of the stand-ins lives only in the `.frozen` data files. Every case
checks first that its target lies in the scene, or is `/` or empty (a root dummy logs and skips `/`). No case aims at a real path (hard rule above).

Threat model: mistakes (empty variable, wrong parent, stale path), not a racing attacker. The check runs on the realpath and the
primitive then runs on the normalized path, so a swap between the two is a known, accepted window.

## Hostile inputs (mandatory)

**Every new CLI subcommand must ship at least one rejection test** covering, where
applicable:

- **(a) Path traversal** — `../../etc/passwd`, absolute paths where a relative path is
  expected.
- **(b) Injection-shaped input** — `; rm -rf /`, `$(...)`, backticks, `<script>` — these
  must be treated as inert strings and never evaluated/executed.
- **(c) Oversized values** — ≥ 10 000 chars — must fail fast or handle gracefully, and must
  never hang or crash the process.

Expected behavior: non-zero exit with clear stderr, OR safe inert handling — the fixture
must assert one of the two explicitly (don't just "not crash", assert the actual outcome).

Reference example: the stale-lock cases at `_test-fixtures/product-docs/run-tests.sh:820-871`
show the house style for this kind of edge-case coverage.

Context note: the historical path-traversal findings in this codebase were fixed in
commit `d639b8e`. This section exists so regressions are caught going forward, not to fix
anything that is currently broken.

## RED proof (mandatory for every new guard)

**Every new guard ships with a fixture case the guard actually rejects, committed
alongside it, and the case's fixture-file header (or its commit message) names the single
production-code change that turns it red.** A case without that line proves nothing and is
not a RED-proof instance — it is a case the guard happens to pass, which is not the same
claim.

This exists because a guard's correctness is *measured*, not *read*. A session that had
just documented the four false-green test classes (see `~/.claude/rules/common/testing.md`)
then shipped six guards-that-guard-nothing in three commits (2026-09-11, found by
Reinhard, 18 mutations). The fix is structural, not a reminder: pair every guard with a
case proven to die under a named mutation, before the guard is considered done.

**Practical test:** for each case, ask "which single line of production code, changed,
makes this red?" If the answer does not fit in one sentence, the case is not RED-proof yet
— either it never reaches the branch it names (Class 1, `testing.md`), or the assertion is
checking a result where the guarantee is about a process (Class 2), or the expectation
moves with the thing it measures (Class 4). Run the mutation for real before committing;
do not trust the one-sentence answer alone — two of Wave 4's own cases (below) needed a
second pass after the first mutation attempt did not kill them.

### Instances that satisfy this rule (spec 007-retro-gate-id-validator)

| Guard | Case(s) | Named red-making change |
|---|---|---|
| `retro validate` (Wave 2) | V2, V3 | V2: dropping the `canonical` field from the drift message template. V3: collapsing `unknown` into `drift` (V2 stays green, V3 alone fails — proving the two statuses are independently guarded). |
| `workflow lint` (Wave 3) | W1, W4 | W1: removing the `$?`-after-pipe predicate. W4: implementing only the `$?` form (misses the `\|\| exit`/`\|\| abort`/`\|\| return` status-testing shape). |
| `glob-liveness` (Wave 4) | G2 | Making `liveness()` return 1 (or throw) on zero matches instead of reporting `matches: 0` — verified live: this mutation kills G2 and, as a side effect, G3 (both assert a zero-match case), which is the expected overlap, not a weakness. |

### Instances that satisfy this rule (spec 010-vault-cockpit-contract)

Each red-making change below is quoted from the case's header comment in the named fixture file.

| Guard | Case(s) | Named red-making change |
|---|---|---|
| Suite isolation from the real vault (sentinel-vault arm, `a1-vault-cockpit/parts/04c-suite-isolation.sh`) | I1 | Deleting the `unset A1_VAULT_ROOT` line from `product-docs/run-tests.sh`: the empty `mktemp -d` sentinel vault then holds `project/<fixture-slug>/product/`. Every suite is found by the glob `_test-fixtures/*/run-tests.sh` + `*/run.sh` (no fixed list), so adding a new suite that runs `product init` without the `unset` is red as well. Measured red on 2026-09-26 for product-docs, product-schema-v11, product-adopt and product-audit-mirror. The other suites' arms are precautionary. |
| Vault-free goldens from `475382a` (`a1-vault-fallback/run-tests.sh`, `golden/capture.sh`) | G1, G2, G2b, G3 | G1: printing the `vault_mirror` key or any stderr line in the inactive tier. G2: any stderr line besides the one FR-031 `hint:` line, or any file change besides the FR-030 body header. G2b: resolving the learnings root eagerly (creates `.a1/learnings/`, two stderr lines). G3: any new stderr line or written file in the inactive tier. The goldens come from `git archive 475382a`, never from the working tree, so the expectation cannot move with the code (Class 4). `golden/spec-update-status.allowed-diff` lists the only two lines G2 may differ in. `golden/apply-allowed.cjs` exits 3 when an allowance matches zero or two lines, so an allowance that no longer matches cannot pass silently. |
| Symlink refusal on the mirror source side (`a1-vault-cockpit/parts/05-hosts.sh`) | S1, S2, S3, S4 | S1: removing the `lstat` check in `sourceProblem` (the linked `VISION.md`/`PLAN.md` is followed and the secret reaches the vault). S2: dropping the realpath containment in `sourceProblem` (a regular file behind a linked phase folder is mirrored). S3: dropping `baseProblem` (secret mirrored through a linked `docs/product/`), or computing extras for a refused set (`--prune` then deletes the earlier honest vault copy). S4: same as S1, via the product transaction hook. |
| Per-project writer host (`a1-vault-cockpit/parts/05b-writer.sh`) | W1–W13, W17, W19, W19b, W20, W25–W31, W31b, W33, W34, L1' (lock host id, not the BSD-idiom L1 below), N5, X2, X3 | W1/W2: env read before the hub (env precedence) · W3: a gate computed once per process and reused · W4: refusing when undeclared · W5: ignoring the env fallback · W6 (a)–(i): an unreadable declaration falls back to env, or `none` instead of `unreadable` · W7: every read error treated as ENOENT · W8: os.hostname() used while A1_HOST_ID is set · W9: the invalid id used verbatim · W10: os.hostname() written into the lock payload · L1': the lowercase step dropped in hostIdentity() · W11: a global gate for `lint --fix-type` · W12: one gate for all projects in `link-hub --all-specs` · W13: gating the spec file write, or gating on the cwd repo · W17: gating on the repo directory name · N5: no PRODUCT_SLUG_RE in committedSlug() · W19: the invalid id written into the lock or echoed · W19b: FR-033 comparing against the invalid raw id · W20: gating spec authoring · W25: parsing without stripping BOM/CR · W26: every ENOENT treated as hub_missing · W27: `const notWriter = null;` in fixTypeTargets' slug branch (was H6) · W28: cmdVaultLinkHub calling linkHub instead of linkHubGated (was H7a) · W29: gating before the argument checks (was H7c) · W30: the generic 'vault mirror' label in the spec-init skip line (was H8) · W31: dropping the reserved-value check in normalizeHostId, or mayWrite on the value · W31b: mayWrite on the value (`writerHost === 'undeclared'`) · W33: dropping the reserved-value check, or mayWrite on the value (env side) · W34: testing only the line right after the key · X2: writer fields added to the export without a bump · X3: accepting `--all` silently |
| `vault writer` command, workflow 04, ADR (`a1-vault-cockpit/parts/05c-writer-cmd.sh`) | W14–W16, W21–W24, W32, W35, WB, WX, WF, AD | W14: --set allowed from a host that may not write · W15: omitting undeclared projects or hubless folders · W16: the key written under another name · W21: conflict copies listed as projects, or hub_conflict omitted · W22: skipping the name filter · W23: writing without the re-read · W24: missing typo guard · W32: dropping the reserved-value check (`--set undeclared` accepted) · W35: no finally-unlink, no try/catch in setWriterHost, or no chmod of the tmp file · WB: reporting the hub value only · WX: exit 0 without a root, or 2 on a missing one · WF: the old path project/<slug>/<slug>.md, the mkdir moved above the hub write, or the host_source check removed · AD: dropping either required sentence, or growing past the limits |
| Host id isolation (`a1-vault-cockpit/parts/04c-suite-isolation.sh`) | X1 | removing one `A1_HOST_ID` from an unset line next to `A1_VAULT_WRITER_HOST` (the dynamic half runs every unset line under `A1_HOST_ID=leak`) |
| No BSD-only shell idioms in fixture suites, CI runs GNU (`a1-vault-fallback/run-tests.sh`) | L1 | Putting `mktemp -d -t w8a-grepo` back into `golden/scenarios.sh`, or any such idiom (`mktemp -t` without X's, `sed -i ''`, `stat -f`, BSD `date -j/-v`) into any suite script under `_test-fixtures/**/*.sh` or `bin/*.sh`; comment lines are ignored. |
| No GNU-only shell idioms in fixture suites, the dev machine is macOS/BSD (`a1-vault-fallback/run-tests.sh`) | L1b, L1b-self | Putting `timeout 5 <cmd>`, `sed -i 's/a/b/' f` (non-empty word after `-i`), `date -d <str>`, `stat -c <fmt>`, or a Perl class (`\s`, `\w`, `\d`, `\b`) inside a `sed` expression into any suite script under `_test-fixtures/**/*.sh` or `bin/*.sh`. Portable forms (`sed -i.bak`, `sed -i ''`, `stat -f`, `date -j/-v`, POSIX `[[:space:]]` in `sed`) stay green. Whole-line comments and whole-line string literals (an element of a data array, e.g. `a1-xprov/parts/25-consent-hook.sh:539`) are ignored. The exemption is anchored on the whole line, never on its first character: a line that merely *starts* with a quote can still carry a real invocation in a command substitution. L1b-self plants 15 bad and 15 good lines: a matcher that hits nothing, or too much, turns it red (measured: breaking the `timeout` branch gives 10 of 15; reverting the exemption to a first-character test gives 13 of 15). |
| Checklist goldens from `475382a` (`a1-vault-fallback/run-tests.sh`) | G4, G4b | G4 (`--only 9,10`): evaluating check #11 although it is not selected, or its roadmap lookup announcing `code roots:` on stderr (`wants(11)` / `quiet: true` in `checklist.cjs`). G4b (full run): the same `code roots:` line (lookup without `quiet: true`), or any output change besides the check #11 entry allowed by `golden/checklist-full.allowed-diff`, whose `insert-after` op requires its anchor line to occur exactly once. |
| Unparseable roadmap fails #11 (`a1-checklist/run-tests.sh`) | CL3a–CL3d | CL3a: `readRoadmapAt` returning null on a parse error again, or #11 ignoring `fm: null`. CL3b: `brokenBelongsTo` attributing a broken cwd roadmap that names another project. CL3c: `brokenBelongsTo` never attributing a code-root checkout. CL3d: treating a code-root checkout like the cwd (a broken sibling without a `project:` line would block every gate). |
| No roadmap scan under `--only 9,10` (`a1-checklist/run-tests.sh`) | CL4a, CL4b | CL4a: dropping the `wants(11)` guard in `runChecklistChecks` — #11 runs, is filtered from the output, and the `readFileSync` trace shim shows the `ROADMAP.md` read. CL4b is the control under `--only 11`: it proves the shim sees the lookup at all. |
| Released schema goldens are frozen (`a1-vault-cockpit/parts/01-schema-export.sh`) | S12a, S12b | S12a: regenerating `schema-export.v1.json` from a changed export without a `contract_version` bump (S1 stays green). S12b: adding `schema-export.v2.json` without a sha256 pin line. |
| Sentinel arm reports child failures and restores reconcile fixtures (`a1-vault-cockpit/parts/04c-suite-isolation.sh`) | I1-exit, I2 | I1-exit: dropping the rc assertion (a child suite that exits 1, e.g. B1 on ubuntu, turns nothing red). I2: dropping the a1-reconcile restore (its 2 fixture files stay modified after the arm). |
| FR-010: a configured root that is missing or read-only (`a1-vault-cockpit/parts/03-sync.sh`) | C16, C16b | C16, one mutation per command: throwing `cannot_run` on `rootProblem` in `vault status` (exit 2); dropping `exitIfRootUnusable` in `vault lint` (single slug: exit 2 "project folder not found"; all slugs: exit 0 without a warning); dropping the `rootProblem` check in `vault link-hub` (single: exit 1 "artifact not found"; `<slug> --all-specs`: exit 1 "hub note missing"; `--all-specs`: no warning). C16b: checking `R_OK` instead of `W_OK` for the writing commands (`lint --fix-type`, `link-hub`), so the write fails with EACCES. C16b is skipped as uid 0. |
| `vault lint --fix-type` scope and bytes (`a1-vault-cockpit/parts/06a-lint.sh`) | L5, L5b, L8, L10, L11 | L5: stamping on any finding instead of on `type_missing` (files with a type gain a second `type:`). L5b: dropping the `frontmatter_folded` skip in `applyFixType` (the folded file is stamped and no longer listed under `skipped`). L8: resolving the tier with `vaultRootInfo()` before the refusal (creates `.a1/learnings/`, prints `learnings root:`). L10: dropping the `emptyTypeLine()` replacement (an empty `type:` gets duplicated and every run adds another). L11: restoring the "type_missing is the ONLY finding" guard (status outliers stay unstamped). |
| Hub linking: conflict copies and CRLF (`a1-vault-cockpit/parts/06b-hub.sh`) | HB11, HB12 | HB11: dropping `&& !isConflictCopy(f)` in `listSpecBasenames` (`(conflict 2)`, `(Conflicted copy …)` and friends get linked). HB12: dropping the `cr` suffix in `insertRelationLine`, in the insert or the append branch (bare-LF lines in a CRLF hub). |
| Writer gate order and linked set roots (`a1-vault-cockpit/parts/05-hosts.sh`) | H7c, S3, S5 | H7c: running the writer gate before the argument checks in `cmdVaultLinkHub` (a bare `vault link-hub` exits 0 `skipped` instead of 1). S3/S5 text: the old "source folder resolves outside the repo" reason instead of the FR-005 set-root refusal. S5 hook: dropping the `patterns.length === 0` early return in `planSet` (the product hook warns about a `phases/` set it never mirrors). |

### Instances that satisfy this rule (bug suite-tmpdir-leak, 2026-10-20)

| Guard | Case(s) | Named red-making change |
|---|---|---|
| No bare `mktemp` in fixture suites (`a1-vault-fallback/run-tests.sh`) | L2a, L2b | L2b: putting one bare `mktemp -d` (or `mktemp`, `mktemp -t`) back into any `_test-fixtures/**/*.sh`. L2a is the matcher self-test (planted bare and templated lines) so L2b cannot go green by matching nothing. `_test-fixtures/a1-depth-pass/` is exempt until it is migrated after spec 019 merges. |
| Suites leave their TMPDIR empty (`a1-tmp-hygiene/run-tests.sh`) | H1-H4 | H4: replacing the `mk_workdir WORK` line in `a1-reservations/run-tests.sh` with a `mktemp -d "${TMPDIR:-/tmp}/x.XXXXXX"` that nobody removes. H1: dropping `a1_fx_cleanup` from the EXIT trap in `lib/tmp.sh`. |

### A worked lesson from Wave 4: a case that could not enter its own branch

Wave 4's first draft of the `a1-code-roots` `caseF` retrofit (the liveness arm added to
prove a glob is live, not just correctly shaped) **planted a fixture directory for
whichever glob pattern the code under test had just emitted**, then measured matches
against that same self-planted tree. Reverting the `quick` glob to the historical plural
spelling (`.a1/learnings/projects/*/quick`) left the case green: `plantFor` happily built a
`projects/` tree to satisfy the mutated glob, so the arm always found what it had just
planted for itself, regardless of whether the emitted glob name matched the real store
layout. This is Class 1 from `testing.md` — the case could not enter the branch it named,
because its own setup adapted to whatever the mutation produced.

The fix: plant the **real, fixed store layout** once (`project/` singular, independent of
whatever the code emits), then measure the **emitted** globs against that fixed layout with
`liveness(..., { skipPlant: true })`. Only then did reverting the glob to plural reliably
turn the case red — see `_test-fixtures/a1-glob-liveness/run-tests.sh`'s G6, which commits
this exact mutation as a probe against the real `_shared/lib/learnings.cjs` glob, applied
and reverted in place on every run.

A second, narrower instance of the same lesson: G5 (expansion parity) initially planted
only a single matching root. A native `fs.readdir(parent).length` reimplementation that
diverges from `ls -d` on multi-child directories happened to agree with `ls -d`'s count
(both `1`) under that single-root layout — the mutation did not turn G5 red on the first
attempt. G5 now plants a second, non-matching sibling directory specifically so an
overcounting reimplementation and the shell's exact-pattern match diverge, which a
mutation run confirmed.

### Instances that satisfy this rule (spec 009-cross-provider-review-gate, Wave 6b — snapshot allowlist)

Part `_test-fixtures/a1-xprov/parts/08-allowlist.sh`. Every mutation was run once on a
`git archive` copy (never the live tree), with only the named cases selected
(`XPROV08_CASES`), on 2026-09-28, rerun in full after the review fixes: 66 production
mutations on macOS, 11 in `node:20` (the `approve` guards need a process tree without
Claude Code), plus the n2 fixture mutation. 76 of the 77 production mutations turned their
arm red. The remaining one ("count per window without offset dedup") has been an equivalent
mutant since the overlap merge (R-M1) drops a re-seen start as well; R30c3a dies when both
are removed. Fail arms also assert that the fake runner was never
invoked, so a mutation that lets the snapshot through shows up as a runner call.

| Guard | Case(s) | Named red-making change |
|---|---|---|
| Schema, fail-closed parse (FR-030 a) | R30a1–R30a8, R30e3 | skip the pattern-name lookup (a1); drop the `max_count` upper bound (a2); treat unparsable JSON as "no allowlist" (a3); skip the tree check on `path` (a4, a8); skip the glob-character check (a5); accept unknown keys (a6); plain `JSON.parse`, last duplicate wins (a7); drop the self-path check (e3) |
| Trust anchor (FR-030 b) | R30b1, R30b2', R30b2-1…5, R30b3-1b…5 | read at `--base` (b1); no first-parent step for plan review on the tip (b2'); resolve via `origin/HEAD` (b2-1); fall back to local `main`, or read the allowlist from the reviewed commit/snapshot when unresolved (b2-2, two mutations); skip the ls-remote comparison (b2-3, b3-5); first-parent step for wave-inspect (b2-4); skip the git-common-dir check (b2-5); skip `check-ref-format` on read (b3-1b) / on write (b3-2); ignore an ls-remote failure (b3-3); drop the timeout (b3-4: 61 s) or kill only the child instead of its process group (b3-4: 50 s) |
| Line fingerprints, counting (FR-030 c) | R30c1–R30c3, R30c2a/b, R30c3a/b | skip the fingerprint comparison (c1); stop at the first match (c2); fingerprint the matched text (c3, entries from `propose --json`); drop the UTF-16 view (c2a/b); count per window without offset dedup (c3a); fingerprint only the first window's bytes (c3b) |
| Self-approval (FR-030 d) | R30d1–R30d5 | drop the `git diff --name-only` check (d1, d2); drop `--no-renames` (d3); read the working tree (d4); drop the separate-commit check (d5) |
| Scope (FR-030 e) | R30e1, R30e2 | exempt the allowlisted pattern in the output filter (e1, emulated in `xprov-filter.cjs`); skip gitleaks when hits are allowlisted (e2) |
| Stale, reporting (FR-030 f, g) | R30f1, R30g1, R30g2 | drop the stale list / fail on stale (f1); fingerprint in XREVIEW.md, `allowlist_anchor` null (g1); omit allowlisted pairs on fail (g2) |
| Cap, owner, propose (FR-030 h) | R30h1–R30h6 | skip the owner comparison (h1–h3); drop the cap (h4); constant 32 → 33 against the literal (h5); full matched text in `propose` (h6) |
| Pattern binding (FR-030 i) | R30i | match entries on `path` only |
| Approval store (FR-030 j) | R30j1–R30j7b | skip the approval lookup (j1, j2); skip the file mode (j3); follow a symlinked store (j4); `stat` the directory (j5); skip the directory mode (j6); `allowlist_approved_blob` null (j7a); ignore `--revoke` (j7b, node:20) |
| `approve` guards (FR-030 j) | R30j2-1…8 | drop the TTY check (1), the env check (2), the start-name check (3), the `claude/versions/` check (4), the argv check (5) — all node:20; drop either string from the hook (6a, 6b); write the store in place instead of temp file + rename (7, inode unchanged, node:20); accept any count (8, node:20) |
| No allowlist = old behaviour | R30reg | fail when the anchor holds no allowlist |
| One index write per gate call (R-M5) | R30m1, R30m2, R30m3 | the gate writes `index.json` a second time (m1: `fake/count-index-writes.cjs`, preloaded via `NODE_OPTIONS` into the gate and its normalize child, counts renames/writes onto `xreview/index.json`); normalize adds the three keys without any flag (m2, expected key list measured at 297090d, written literally); normalize accepts any value (m3); the gate passes no flags (m1) |
| Review fixes (Samuel, Reinhard, 2026-09-28) | R30c4a/b, R30c5, R30c3c, R30j8, R30b3-6, R30h7, R30h8, R30j2-1…5 text, R30j2-3b, R30j2-6e, R30j2-9…11 | `LINE_CONTEXT_CHARS` 256 → 0 (c4a); fingerprint with the window-truncated match length (c5); drop the overlap merge (c3c); approval looked up across all repositories (j8); `GIT_SSH_COMMAND` without `BatchMode=yes`, or no `GIT_TERMINAL_PROMPT=0` (b3-6, the fake ssh serves only a non-interactive call); a HIGH_CONFIDENCE name that is no pattern (h7); an unparsable permit record read as "no decided_by" (h8); the subcommand module missing, which is also exit 2 (refusal texts); case-sensitive start name (3b); no hook normalisation, plural-only store name (6e); an invalid store silently replaced (9, node:20); no error wrapper (10, node:20); no owner warning (11, node:20) |
| CI never skips (n2) | R30j2-7, R30j7b | with `CI=true` a `SKIP (claude-code ancestor)` line is a FAIL; removing that check from `skip8` turns the same `CI=true` run under Claude Code green (measured) |

RED against the pre-wave code (`git archive 687f4b9` plus this part): 71 of 146
assertions fail. The pure fail arms (R30c1/c2/c3, R30c2b, R30d4, R30f2, R30j2-1…5, R30j2-8)
are green there by construction, because without an allowlist every hit fails. What proves them is the
mutation column.

### Instances that satisfy this rule (spec 009-cross-provider-review-gate, Wave 7 — enforcement flip)

Each red-making change below is quoted from the case's header comment in the named
fixture file and was run once on a tar copy of the tree (never the live tree), with only
the named part selected.

| Guard | Case(s) | Named red-making change |
|---|---|---|
| Enforcement flip guard (`_test-fixtures/a1-xprov/check-enforcement.sh`, CI step after Fixtures; `a1-xprov/parts/07-enforcement.sh`) | R5a–R5j | R5a: the check never reads the ADR when a row is blocking. R5b: dropping the "pending Wave 7" test. R5c: requiring only one gate's command. R5d: failing whenever a row is blocking. R5e: failing on the placeholder without a blocking row. R5f: reading only plan-review-xprov's cell. R5g: treating a missing row as `warning`. R5h: flipping the real registry before the ADR holds the evidence. R5i: reporting a bad root as pass or fail. R5j: removing the CI step, merging it into Fixtures, or moving it before Fixtures (all three run). root07's baseline: dropping the reset turns R5a/R5e/R5f red on a flipped tree (found by the live inspect, Codex R1). RED before the script and the CI step existed: 16 of 17 asserts. |
| Fail-closed mapping (`a1-xprov/parts/02-normalize.sh`) | R9 | Mapping BLOCKED to pass (R9a, R9b, R9d red), or treating `status: failed` as completed (R9a red). Both run on 2026-10-03. |
| Tripwire baseline (`a1-xprov/parts/05-run.sh`) | R15 | Dropping the snapshot porcelain from the baseline (R15a–d, R15e2, R15g–i red), run on 2026-10-03; the header's other arms (R15k `--untracked-files=all`, S3 `.git/` metadata, S4 whole-home hash) name their own changes. |
| Findings are data (`a1-xprov/parts/03-hardening.sh`) | R19 | Dropping the whole path check — `pathIsInRepo` always true (R19c, R19e–h red) — or the instruction-marker scan (R19c, R19e–j, R19l red); run on 2026-10-03. Dropping only the `..`/absolute check, or only the ls-files lookup, leaves R19 green: the two back each other up (`../x` misses ls-files; an absolute path fails the `..` check). The ls-files lookup alone is proven by RN2 in part 09 (an untracked `<file>: <symbol>` path stays `path_not_in_repo`), which dies under that mutation. |
| Runner pin (`a1-xprov/parts/01-supply-chain.sh`) | R23 | `checkRunnerPin()` tolerating a mismatch (R23b red), run on 2026-10-03. |


The Wave 7 hardening guards after the live smoke (runner isolation, outbound payload scan,
fresh plan-review rounds, input boundary, path names) carry their arm → mutation map in the headers of
`a1-xprov/parts/09-runner-isolation.sh` and `a1-xprov/parts/10-outbound-scan.sh`; each
mutation there was run on a tar copy and killed its named arm (control runs without an
edit stayed green).

## RED proof instances (spec 026-fast-fixture-suites)

Each guard was proven red by one production-code change on a `git archive` snapshot (copied from the
part headers; the runner suite is `_test-fixtures/a1-suite-runner/`, parts under `parts/`).

| Guard | Case ids | Red-making change |
|---|---|---|
| Discovery (glob + parser runner) | D1a-e | drop the `run-parser.sh` append; widen glob to `*/*/run*.sh`; bare `*.sh` glob |
| Declaration file | D3, D4-D6 | key shape unchecked; no exit 2 on missing/invalid file, or exit 2 after the pool started |
| Worker count | P1a-f, P2a-c | drop `- 2`, clamp to 6, clamp to 1, sysctl fallback; accept 0 / non-number / negative |
| Pool bound, serial group | P3a/b, P4a-d | widen or remove the pool bound; run sequentially; `serial` entries treated as pool members |
| Isolation environment | I1a-f | keep outer HOME; drop `A1_HOST_ID=leak`; drop `-u A1_VAULT_WRITER_HOST`; shared or pass-through sentinel vault |
| Sentinel leak check, work dir | L1a-d, H1 | drop the emptiness check or `head -3`; keep the work dir |
| a1-reconcile restore | R1a-c, R2-R4 | drop the `git checkout HEAD -- _test-fixtures/a1-reconcile` restore; restore over local edits; no skip line outside git; run unselected |
| Logs, table, failure output | G1a-d, T1a-e, F1a-d, U1a-e | stdout-only log; log name without dir; ascending sort; drop count column or a row; failure line without log path; no `signal 15`; stop at first failure; identity shortened to basename |
| Assert-summary parser | C1a-e, N1a-c | drop one of the three regexes; first instead of last match; accept the parser PASS line; drop the `no_count` lookup or its report line |
| Lock | K1-K10 | lock ignored; holder PID not named; refused run creates logs; dead PID or live unrelated PID blocks; takeover guard dropped; unguarded release; symlink lock path accepted; seam ignored; lock never released |
| Interrupts | X1-X5 | signal `$!` not the process group; lock never created/released; SIGINT trap missing; wrong exit code; work dir left |
| Security (SEC-1..5) | S1-S5 | base without per-user suffix or with link/writable base; guard link accepted; predictable stale target; takeover without contents check or relative seam; pid read through a symlink |
| Subset selection | U1-U6 | arguments ignored; no header; directory selector matches too little; unknown selector not exit 2; selection after lock/dirs; empty selector tolerated |
| Worker locale (FR-027) | U8 | remove `export LC_ALL=C` in `bin/run-suites.sh` |
| Real stores untouched | V1, V2, V4, V5 | `A1_SUITE_REAL_VAULT` not exported; exported empty / stale; worker keeps the runner's HOME; V5 detector self-proof (a write into the outer vault changes the digest) |
| Failure and read-only dirs | F1, F2, F4-F6 | exit 0 after a failure; `FAILED:` line without identity or log path; read-only TMPDIR / log base / lock parent not exit 2 |
| PR review fix round (`a1-suite-runner` parts 06, 07, 09, 11, 12, 13) | G1, G2, V1c, V7, Q9, N1-N4, T1-T2, P1, K1e, SA7, SA8 | reap on the group leader alone (late writer outlives the run); takeover without ending the dead holder's worker groups; `A1_SUITE_REAL_VAULT` passed to every suite; check-groups regex without `--job=x`, quotes, flags, or accepting `if:` / `continue-on-error` / `\|\| true` / echo; `.a1/learnings` not compared; no log tail on a red suite; a pid-less lock taken over after 1 s; a run marker exported again |
| Suite isolation self-test (`a1-vault-cockpit` 04c, spec 026 FR-022) | I1a-I1c, I2 | drop the sentinel emptiness check in `bin/run-suites.sh` (I1a red); drop the a1-reconcile restore (I2 red) |
| Invisible/bidi character check (`unicode-safety`, `bin/check-unicode-safety.cjs`) | U1-U25 | drop one range from `BAD_RANGES` (U1 red: the self-test list is independent of it); drop the two-selectors rule (U1 red); treat U+FE0F as bad (U1, U8 red); read symlinks (U1 red); swallow read errors (U9 red); exit 2 without git data instead of walking the folder (U10, U11 red); restore the extension filter in `scan()` (U1, U5, U10, U12, U13, U14, U16, U19 red); drop the NUL binary rule (U1, U15, U22 red; on the real tree U2 also goes red because the tracked woff2 fonts become findings); NUL anywhere in the file = binary (U1, U20 red); no always-scan for the old formats .md .json .yml .yaml .txt (U1, U21, U23 red); make that always-scan case-sensitive (U23 red); widen the probe to 8001 bytes (U24 red only); shrink it to 7999 bytes (U25 red only); count NUL files while still skipping them (U1, U15 red); skip extensionless files (U1, U14 red) |

No dedicated mutation exists for U7 (overlapping selectors start a suite twice), F3 (failing suite
dropped from the table) and V3 (A1_SUITE_REAL_VAULT exported after the sentinel replaced it). The
part headers list a change, but STATUS records them as covered only indirectly.

## RED proof instances (spec 035)

Source: the part headers of `a1-metrics/parts/08-remedy-validate.sh` to `11-evolve-remedy.sh` (suite `a1-metrics`) and the
remedy cases of `a1-fix/run-tests.sh`. Each change was applied to a copy and killed its named arm.

| Guard | Case ids | Red-making change |
|---|---|---|
| Remedy rules in `validateRemedy` (W1) | RV1-RV5 | drop a kind from `REMEDY_KINDS`; drop the target / reason / line-break rule; drop or stub the registry lookup; replace the `new:<id>` branch with a reject; drop the `CHARSET_RE` check; cutoff `<` to `<=` |
| `init-postmortem` requires the remedy (W3) | RI1-RI7 | drop the `validateRemedy()` call; drop `serializeScalar` on the target; drop the reason requirement; let `--date` before the cutoff exempt the call |
| Flag-named remedy errors (W4) | RI2e-RI2i | drop the missing-kind branch (message says "undefined"); append the kind hint to every error; stop renaming the fields to `--remedy-*` |
| Template order and replaced-lesson sentence (W4) | RW1a-RW1i | place `## Remedy` after `## Suggested Lesson`; drop the replaced-lesson sentence; write it for kind `none` |
| `04-verify.md` check-first wording (W4) | RW2a-RW2g, RW3a-RW3f | remove one remedy flag from the fenced call; "it does not build it" reworded; "at least one" reworded to "all"; "one suggestion per group" removed |
| a1-evolve check first, remedy share (W5) | EV1-EV3 | delete the `Mechanical check:` / `Reason (prose-only):` line or the prose-only rule; delete the same-cell wording; change `classifyRemedy()` / `summarizeRemedy()` |

## Review logs and budget-aware fixture trees (spec 027 slice 5)

- **`A1_KEEP_REVIEW_LOGS=1` in the a1-xprov harness.** `PLAN-REVIEW-LOG.md` is written only when this variable is `1`. The a1-xprov
  harness exports it next to its `HOME` export, so the existing log asserts keep their meaning. Part 40 proves the default (variable
  unset: no log file) and must keep unsetting it. A new fixture that reads the log needs the variable; one that checks "no opt-in file"
  must unset it. The always-on `recovery` field of the observation line is not gated by it.
- **Budget-aware trees.** Copying `skills/` copies `skills/reading-budget.json` with zero headroom. The budget check of `workflow lint`
  and `workflow budget` therefore runs only on a root that holds a regular file `_shared/a1-tools.cjs` (D12a); a copy of `skills/` alone
  is skipped, so a case that appends a line and expects exit 0 stays green. A case that wants the budget check plants an empty
  `_shared/a1-tools.cjs` (see `rpOptIn` in `a1-workflow-lint/cases-read.sh`, case RP4). The permanent rule is `lines <= budget`; equality is
  checked once per slice, in STATUS.md, not in a suite.

## Feature map and `verify map|feature` (spec 033, `a1-feature-verify/run-tests.sh`)

The runner sources every `a1-feature-verify/cases-*.sh` in sorted order; later waves only add files. Each case builds its own temp
repo and runs on a `git archive` snapshot without `.git`. The suite header lists every measured mutation. Wave 1 red cases:

| Guard | Case(s) | Named red-making change |
|---|---|---|
| Closed `kind` set (`unsupported_kind`, FR-005) | S-kind | Disabling the kind loop in `validateFeatureMap()` (4 cases red); removing the `kind is required` check turns only the missing-kind case red. |
| Map schema: unique kebab id, argv `reach`, closed keys (FR-002) | S-dup, S-kebab, S-reach, S-cli, S-shape | Dup check off: S-dup. `ID_RE` off: 8 S-kebab cases. `Array.isArray` off: S-reach. Unknown-key rejection off: the S-cli selector control and S-shape. Requiring a selector on `cli` entries turns S-cli and every valid-load case red. |
| Loader hardening (malformed map, symlink out, 1 MiB, directory) | S-bad-json | Each of the three checks removed turns exactly its case red. Spy marker proves zero entries ran (trivially true until the Wave 3 runner exists; Wave 3 re-asserts it through `verify feature`). |
| Config keys read only by new code (FR-010) | S-bad-config, C1, C2, C3, C3b | `feature_verify`/`feature_map` check off: S-bad-config. `verify run` rejecting the keys: C3, C3b. Any extra key in the `verify run` record: C2 against `golden/verify-run.json`, captured from a `git archive main` snapshot before spec 033 (C2n proves the compare detects a planted key and a planted exit code). |
| Lazy dispatch of `verify map` / `verify feature` | D1..D4 | A reintroduced `not_available` shim that masks a missing module: D1, D1b. A real error inside the module hidden: D3. Dropping the args: D2. Usage string edit: D4. |

Wave 4 adds `cases-pilot.sh` (the committed a1-specforge map, `.a1/verify/feature-map.json`, run for real in a git-initialised copy of the tree):

| Guard | Case(s) | Named red-making change |
|---|---|---|
| Pilot map passes and stays read-only (spec 033 edge case "side effects on real data") | P-all-pass, P-readonly, P-readonly-control | An entry pattern changed to text the command does not print: P-all-pass (measured with the `spec` entry). An entry that writes into the tree or a vault: P-readonly (state compare incl. ignored files, empty sentinel vault). P-readonly-control plants a `touch` entry and asserts the compare sees it, so the green P-readonly cannot be a blind check. A pilot entry that runs a gate-logging subcommand without `A1_GATE_LOG_SKIP_ROOT` writes `.a1/phases/_unscoped/gate-log.jsonl` and turns P-readonly red (measured: 8 entries needed the seam). |
| No facade entries | P-strong | An entry without `expect.stdout` or titled weak again (measured by deleting the `fix` pattern). |
| No probe stays green on a broken module (PR #158 review M3, round 2) | P-mutation, P-inputs | Round 2 widened the case to EVERY `.cjs` an entry's `paths` match (222 pairs, `corpus/pilot-mutation.cjs`, 6 private tree copies, about 7 s; exit 2 = runner crashed counts as detected; a survivor is named). On the round-1 map 78 pairs survived (xprov 47, intent 10, vault 5, profile 5, verify 4, ci 2, metrics 2, pr, probe, product); round 3 replaced the hand-appended `require` tails by the schema key `load_only` (the runner loads those modules after the entry's own command; a throw is `load_only_failed`; reported apart in `verify map check` and in `--affected`); 144 path pairs and 78 load_only pairs, per-entry counts in the PR notes. Cases L-1..L-4. Round 1 text: for every entry the first `.cjs` its `paths` match is replaced by `throw new Error("broken")` in a copy of the tree and `verify feature <id>` must exit 1; a survivor is named in the failure. Measured on the pre-fix map: ci, disposition, feature, fix, pr, product, spec, wave, workflow and worktree survived; their probes now also call the module that the first probe never loaded. |
| Map in step with the dispatcher | P-current | A new dispatcher group without a map entry: `verify map check` exit 1. |
| Map travels with every worktree (edge case "worktrees") | P-tracked | `feature-map.json` untracked or git-ignored. Not applicable on a git-archive snapshot (no `.git`); the case says so instead of passing silently. |

Review round 1 of PR #158 adds `cases-out-safety.sh` (W-*: `--out` symlink, directory, FIFO, escaping realpath for both writers; F-fallback, F-scope, R-1 regex bound), extends `cases-feature-check.sh` (V-7, V-9, V-12, V-13: the map and `.a1/verify/**` count as code, `map_hash`, proposed entries, missing map), `cases-feature-cache.sh` (K-7, K-12: a dirty map or fixture is never a cache hit) and `cases-map-check.sh` (D-proposed, D-uncovered).

Pilot fixtures live in `.a1/verify/fixtures/` (a `reservations.json`, a one-project vault with fixes/spec/analyses/modernize/constitution/drift notes, a `home/` with a worktree registry, a docs-only paths list). Entries read them through `A1_VAULT_ROOT`/`HOME` set inside the entry, never the host's. Do not run `reconcile parse-spec` as an entry: it rewrites the drift note it parses.

### Instances that satisfy this rule (a1-evolve 2026-12-03, gate `review-round-limit`)

`a1-review-round/run-tests.sh`, every engine case on the real CLI in a throwaway git repo (passes without `.git` of this checkout). Each mutation was measured red on a copy of `_shared/lib/review-round.cjs`:

| Guard | Case(s) | Named red-making change |
|---|---|---|
| Count is cumulative across invocations (the ai-harness M1-P1 14-round loop) | RR2, RR3, RR11, RR15 | `evaluateRound([], cur)` instead of the gate-log history (per-invocation count): RR2, RR3, RR3b, RR4, RR11, RR15 red. |
| Limit is 2 rounds without a pass | RR2, RR12 | `MAX_ROUNDS_WITHOUT_PASS = 3`: RR2, RR3, RR3b, RR4, RR12 red. |
| 0 BLOCKER + MAJOR is a plan pass (PASS-WITH-MAJORS) | RR6, RR7 | `roundPassed` for `plan` also demanding `majors === 0`: RR6, RR7 red. |
| No decision without a pending stop | RR10 | Dropping the `open < MAX_ROUNDS_WITHOUT_PASS` guard in `evaluateDecision`: RR10 red. |
| A PR never merges with an open BLOCKER through `accept` (review round 1 of PR #171, M1) | RR17, RR17b, RR17c, RR18 | Dropping the `blocker_not_acceptable` line in `evaluateDecision`: RR17, RR17b, RR17c red. Skipping refused rounds in `streakOf().last` again (round 2 of PR #171): RR17c red. |
| A refused round never counts (no reset by auditing again) | RR3b | Replacing the refused branch of `streakOf` (`if (h.refused) { last = h; continue; }`) with `if (false)`: RR3b, RR4 red (measured in review round 3 of PR #171). |
| Wiring: a1-plan (04-audit + conditional 04c), a1-pr-review (02-review + conditional 02c), Adam verdict rule, delta re-audit | RW1-RW6 | Removing the fenced call, the decision call, the conditional header, the PASS-WITH-MAJORS sentence or the RE-AUDIT prompt turns its case red (grep on the live files). |

### Instances that satisfy this rule (spec 036-plan-major-coverage, gate `plan-major-coverage`)

`a1-plan-major-coverage/run-tests.sh`, every engine case on the real CLI with fixtures shaped like real AUDIT.md/PLAN.md files (it passes on a `git archive` snapshot without `.git`; the `--phase` case builds its own throwaway repo). Each change below was applied alone to such a snapshot by `a1-plan-major-coverage/mutate.sh` and killed its named cases (the full table, with the measured red cases, is in the suite header):

| Guard | Case(s) | Named red-making change |
|---|---|---|
| Fenced code never covers an id | MC4 | Deleting `if (t.fenced) continue;` in `planCoveredIds`. |
| Only a Wave task block or `## Known Issues` covers | MC5, MC1 | The section test becomes `if (true)`: MC5 red. `## Known Issues` no longer counted: MC1, MC1b, MC6, MC7, MC8, MC17 red. |
| Exact, case-sensitive token | MC6, MC7c | `i` flag on `ID_RE`: MC6 red. Closing `\]` dropped: MC7c red. |
| `### Prior findings` is ignored | MC8, MC8b | Reading it like `### MAJOR`. |
| Fail closed (count, zero ids, duplicate) | MC10, MC12, MC13 | Each check made `if (false)`; MC12 uses `majors: 0` so the count check cannot mask a removed zero-ids check. |
| Verdict switch | MC9, MC9c | Removing the verdict gate. |
| Every missing id is listed | MC3 | `.slice(0, 1)` on `missing`. |
| CRLF and BOM | MC17 | `normalise()` returning the text unchanged. |
| Unknown verdict and repeated key fail closed (PR #178 review) | MC18, MC18b, MC19 | Unknown verdicts back to `not_applicable`: MC18, MC18b red. Repeated-key check made `if (false)`: MC19 red. |
| Only the list-head id is a MAJOR id | MC20 | `AUDIT_ID_RE` without its list-head anchor (a cross-reference becomes a duplicate). |
| Non-content text never covers (comment, list-indented fence, `###` under Known Issues) | MC21, MC22, MC23 | `stripComments()` bypassed: MC21. Fence regex back to `^ {0,3}`: MC22. A `###` no longer ends Known Issues coverage: MC23. |
| Headings inside an HTML comment change no section; duplicate check is linear (PR #178 round 2) | MC21b, MC21c, MC25 | Heading matched on the raw line: MC21b, MC21c. Quadratic `duplicates()`: MC25 (timing bound). |
