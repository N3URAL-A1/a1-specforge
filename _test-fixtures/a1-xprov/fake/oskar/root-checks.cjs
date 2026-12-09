'use strict';

// Vault-root pin checks of the Oskar route (spec 041 review round 1, SEC-1). Usage:
//   node root-checks.cjs <plain-tree-copy> <oskar-tree-copy> <fixture-repo> <foreign-vault> <record-file>   (fixture-repo is only passed on to the Vodafone check)
// run by parts/55-oskar-guards.sh with HOME below the guarded suite root and A1_VAULT_ROOT = <foreign-vault> exported. <plain-tree-copy> is a tree copy WITHOUT test
// mode (the plain xprov owner-home fake: no TEST_MODE), <oskar-tree-copy> one WITH it. In production there is no test mode: the vault root of the consent route is
// the real `<owner home>/N3URAL-Vault` and A1_VAULT_ROOT is ignored. <foreign-vault> holds a byte-identical copy of the delegation record and a hub that says tooling;
// HOME/N3URAL-Vault holds a hub that says vodafone. Prints `PASS  name` / `FAIL  name: why`; exit 1 on any FAIL. Reads and writes below HOME and the suite root only.

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const [plain, oskar, repo, foreign, recordFile] = process.argv.slice(2);
if (!plain || !oskar || !repo || !foreign || !recordFile || !process.env.HOME || process.env.A1_VAULT_ROOT !== foreign) { console.log('FAIL  harness: arguments or environment missing'); process.exit(2); }
let failed = 0;
function t(name, fn) { try { fn(); console.log(`PASS  ${name}`); } catch (e) { failed += 1; console.log(`FAIL  ${name}: ${String(e && e.message ? e.message : e).split('\n')[0]}`); } }
const lib = (tree, n) => require(path.join(tree, '_shared', 'lib', n));
const REC_REL = 'record/2026-12-09-oskar-entscheidet-codex-pruefung.md';
const home = fs.realpathSync(process.env.HOME);
const real = path.join(home, 'N3URAL-Vault');

const root = (tree) => lib(tree, 'owner-answer.cjs').consentVaultRoot();
t('root: without test mode the consent vault root is the real <owner home>/N3URAL-Vault, whatever A1_VAULT_ROOT says', () => assert.strictEqual(root(plain), fs.realpathSync(real)));
t('root: with test mode (the swapped owner-home module only) A1_VAULT_ROOT is honoured', () => assert.strictEqual(root(oskar), fs.realpathSync(foreign)));
t('root: without test mode a vault that is missing under the owner home is null (the foreign root is not a fallback)', () => {
  const moved = `${real}.off`; fs.renameSync(real, moved);
  try { assert.strictEqual(root(plain), null); } finally { fs.renameSync(moved, real); }
});
t('root: the Vodafone check reads the hub of the REAL root, not the hub copy of the foreign root (a foreign hub that says tooling does not help)', () => {
  const VF = lib(plain, 'xprov-vodafone.cjs'); const r = VF.vodafoneRefusal(repo, root(plain));
  assert.deepStrictEqual(r && [r.reason, r.detail], ['vodafone_repo', 'hub_cluster']);
  assert.strictEqual(VF.vodafoneRefusal(repo, foreign), null, 'control: the foreign hub says tooling');
});
t('root: the delegation record is looked up in the REAL root only: a byte-identical copy in the foreign root is delegation_missing', () => {
  const D = lib(plain, 'xprov-oskar-delegation.cjs');
  assert.deepStrictEqual(D.verifyDelegation(`delegation:${REC_REL}`, root(plain)), { ok: false, reason: 'delegation_missing' });
  assert.ok(fs.existsSync(path.join(foreign, REC_REL)) && fs.readFileSync(path.join(foreign, REC_REL)).equals(fs.readFileSync(recordFile)), 'control: the copy exists and is byte-identical');
});
t('root: the answer pins the binding root: sameVaultRoot is exact (a prefix, a different root and a missing key are false)', () => {
  const CC = lib(plain, 'owner-consent-class.cjs');
  assert.strictEqual(CC.sameVaultRoot({ vault_root: '/a/b' }, '/a/b'), true); assert.strictEqual(CC.sameVaultRoot({ vault_root: '/a/b' }, '/a'), false);
  assert.strictEqual(CC.sameVaultRoot({ vault_root: '/a/b' }, '/a/b/'), false); assert.strictEqual(CC.sameVaultRoot({}, '/a/b'), false); assert.strictEqual(CC.sameVaultRoot(null, '/a/b'), false);
  assert.strictEqual(CC.sameVaultRoot({ vault_root: '/a/b' }, null), false);
});
process.exit(failed === 0 ? 0 : 1);
