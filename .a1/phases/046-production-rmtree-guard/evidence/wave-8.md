# Wave 8 evidence: vault, pack, dashboard and tooling (spec 046)

Agent: a1-walter-web-developer. Commits: tests `20803af`, vault `378b4df`, dashboard/fs-safe/pack `b77d718`, unicode and ux-studio `8bfe2fb`.

## Final root expressions (register row to code)

| Site | Guard call | Root |
|---|---|---|
| `dashboard.cjs` writeAtomic | `guard.rmFile(tmp, {roots})` (no longer via `ops.unlinkSync`) | `[path.dirname(target)]` |
| `fs-safe.cjs` writeViaTmp | `rmFile(tmp, {roots})` (named import from `rm-guard.cjs`, no new require, no cycle) | `[path.dirname(file)]` |
| `pack.cjs` rmDirRecursive | `guard.rmTree(p, {roots, force:true})`; helper gained the `packsDir` argument | `[path.join(destRepo, '.a1', 'packs')]` |
| `vault-mirror.cjs` DEFAULT_OPS | key `unlinkSync` renamed `removeFile(p, roots)` = `guard.rmFile(p, {roots})` | passed by the two callers |
| `vault-mirror.cjs` writeAtomic tmp | `ops.removeFile(tmp, [realRoot])` | `realRoot` (= `realSetRoot(...)`, already asserted non-null by `assertAncestorInside`) |
| `vault-mirror.cjs` prune | `ops.removeFile(e.dst, [realSetRoot(plan.vaultRoot, plan.slug, e.set)])` | real set root |
| `vault-sync.cjs` guardedUnlink | own checks kept, then `guard.rmFile(p, {roots})`; injected key is `removeFile` | the `roots` array already computed (`projectReal/<set>`) |
| `vault-writer.cjs` renameIfUnchanged | `guard.rmFile(tmp, {roots})` | `[path.dirname(hub)]` |
| `bin/check-unicode-safety.cjs` | `guard.rmTree(dir, {roots, prefix, force:true})` | `[os.tmpdir()]`, prefix `a1-unicode-` |
| `ux-gate.cjs` cmdRun | `guard.rmTree(scratch, {roots, prefix, force:true})` | `[runDir]`, prefix `.gate-scratch-` |
| `run.cjs` init | `guard.rmDir(dir, {roots})` | `[path.dirname(dir)]` |

Harness `_test-fixtures/a1-vault-cockpit/harness/mirror.cjs`: key renamed to `removeFile`, event shape `{op:'unlink', path}` unchanged, deletion through the guard. `parts/03-sync.sh` untouched.

## Red first (unmigrated code, commit `20803af`)

New hostile checks in `cases/rm-char-vault.cjs` (after the golden sections, so the golden file is unchanged): 7 FAIL on the old code, all 7 green after the migration.
- mirror prune goes through the `removeFile` op with the real set root (old: key ignored, file deleted directly)
- mirror prune through a sub folder linked out of the vault (after the plan): old code deleted the outside canary; guard refuses with `FAIL rm-guard:` and `E_RM_GUARD`, canary survives
- pack import with manifest `name: ../../../outside` (version differs): old code removed the outside folder; now refused, folder and canary survive
- dashboard tmp cleanup no longer goes through the injected `ops.unlinkSync`
- vault-sync checks (linked sub folder refused, regular file still pruned, `removeFile` key prunes) were green already on old code (its own checks held): regression guards, not red witnesses.

## Mutants (wrong root or prefix per guard call, scratch clone, hull)

Baseline of the clone: `UNITS 20 0`. Each mutant below made at least one check FAIL, reverted after each: mirror prune root (3), mirror default op roots (2), mirror tmp root (1), vault-sync root (3), vault-writer root (2), dashboard root (2), fs-safe root (1), pack root (1), unicode root (1), unicode prefix (1), ux-gate root (1), ux-gate prefix (1). Wrong-root mutants are caught by the Wave 4 golden sections (a refused in-root cleanup leaves the tmp/scratch behind). Out-of-root attacks are possible and tested only where the target is not derived from its root (mirror prune, pack name).

## Findings for my 9 files (lint-prod-rm.sh --paths)

Before: 13 findings (baseline lines 1+1+1+4+2+1+1+1+1). After: findings=0 (`STALE-BASELINE ... found=0` for all nine, as expected, the baseline is not shrunk by this wave per the batch rule).

## Suites (hull)

- `a1-lib-units/cases/rm-char-vault.cjs` on the committed tree (clone): `UNITS 20 0`; the 9 golden sections unchanged text.
- Wave 8 subset run: a1-vault-cockpit PASS, a1-dashboard PASS, a1-pack PASS, a1-vault-fallback PASS. `unicode-safety` FAIL 7 and `a1-ux-studio` FAIL (see open items). `lint-tests.sh` green.

## Not driven
`run.cjs:223` (`rmDir` after `createRunDir`): reachable only by a race (dir resolves outside the vault right after the inside check). Migrated, no test; Wave 4 listed it as not drivable.

## Open items for the orchestrator
1. `_test-fixtures/unicode-safety/run-tests.sh:30` copies `bin/check-unicode-safety.cjs` alone into a scratch tree; it now requires `../_shared/lib/rm-guard.cjs` (MODULE_NOT_FOUND, U5 to U11 fail). Outside the Wave 8 write set: not edited. Fix: also copy `_shared/lib/rm-guard.cjs` to `$WORK/_shared/lib/`.
2. Cross-wave: Wave 6 `xprov-audit.cjs` `homeRoots() = [X.xprovHome()]` is used by `withLock` for the ux-gate store (`gate-store.cjs:111`, store dir is not the xprov home). With it the ux-gate golden section and most of `a1-ux-studio` (G1, S4, S5, S10b) fail with `FAIL rm-guard ... reason=root-missing` and gate exit 3. My commits alone are green (clone: UNITS 20 0), so this comes from the uncommitted/later Wave 6 state.
