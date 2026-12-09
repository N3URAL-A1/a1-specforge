'use strict';
// consent-request class tests (spec 041, feature 051). Wave 0 skeleton: the tree copy is in test mode and its state stays below the
// guarded suite root. Waves 2 and 4 add the class schema, Oskar's answer, the delegation pin and the verify refusal.
const { assert, t, done, scene, lib, path } = require('./test-lib.cjs');

t('the tree copy is in test mode (TEST_MODE === true) and the live module is not', () => {
  assert.strictEqual(lib('xprov-owner-home.cjs').TEST_MODE, true);
  const live = require(path.join(process.env.A1_REPO_ROOT, '_shared/lib/xprov-owner-home.cjs'));
  assert.strictEqual(live.TEST_MODE, undefined);
});

t('the owner store of the scene lies strictly below the guarded suite root', () => {
  const { dir } = scene('ca-skel');
  const root = fs_realpath(process.env.A1_FX_ROOT);
  assert.ok(path.resolve(dir).startsWith(root + path.sep), dir);
  assert.ok(lib('owner-store.cjs').stateDir().startsWith(root + path.sep), lib('owner-store.cjs').stateDir());
});

function fs_realpath(p) { return require('fs').realpathSync(p); }

done();
