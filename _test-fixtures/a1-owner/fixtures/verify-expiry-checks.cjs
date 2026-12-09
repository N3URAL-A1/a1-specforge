'use strict';
// owner verify expiry tests (spec 040 FR-009, wave 4): 24 h from `created`, fake clock A1_OWNER_NOW in test mode only.
const { assert, t, done, fs, path } = require('./test-lib.cjs');
const V = require('./verify-lib.cjs');

const { S, seed, verify, editRecord, qPath } = V;
const DAY_MIN = 24 * 60;
const lines = (r) => r.out.split('\n').filter((l) => l !== '');

t('one minute before 24 h the answer is accepted', () => {
  const sc = seed('x-1'); const r = verify([sc.q.qid], DAY_MIN - 1);
  assert.strictEqual(r.rc, 0, r.out + r.err);
});
t('exactly 24 h after created: expired (no off-by-one), the question stays open', () => {
  const sc = seed('x-2'); const r = verify([sc.q.qid], DAY_MIN);
  assert.strictEqual(r.rc, 1, r.out); assert.deepStrictEqual(lines(r), ['expired']);
  assert.strictEqual(S.readQuestion(sc.q.qid).record.state, 'open');
});
t('one minute after 24 h: expired', () => {
  const sc = seed('x-3'); const r = verify([sc.q.qid], DAY_MIN + 1);
  assert.strictEqual(r.rc, 1); assert.deepStrictEqual(lines(r), ['expired']);
});
t('an edited `expires` field does not extend the question (created decides)', () => {
  const sc = seed('x-4'); editRecord(qPath(sc.dir, sc.q.qid), { expires: '2030-01-01T00:00:00.000Z' });
  const r = verify([sc.q.qid], DAY_MIN + 1);
  assert.strictEqual(r.rc, 1); assert.deepStrictEqual(lines(r), ['expired']);
});
t('an unparseable created time fails closed (question_tampered)', () => {
  const sc = seed('x-5'); editRecord(qPath(sc.dir, sc.q.qid), { created: 'yesterday-ish' });
  const r = verify([sc.q.qid]);
  assert.strictEqual(r.rc, 1); assert.deepStrictEqual(lines(r), ['question_tampered']);
});
t('in production mode (live tree, no TEST_MODE) A1_OWNER_NOW is ignored: the real clock decides', () => {
  const { spawnSync } = require('child_process');
  const sc = seed('x-6');
  const live = path.join(process.env.A1_REPO_ROOT, '_shared/lib/owner-lifecycle.cjs');
  const out = spawnSync(process.execPath, ['-e', 'const L=require(process.argv[1]);const r=L.nowMs({env:{A1_OWNER_NOW:"2001-01-01T00:00:00Z"}});console.log(JSON.stringify(r.ms>Date.now()-60000))', live], { encoding: 'utf8' });
  assert.strictEqual(out.stdout.trim(), 'true', out.stdout + out.stderr);
  assert.ok(sc.q.qid);
});
t('a bad clock value in test mode is a usage error (exit 2, nothing on stdout), never the real clock', () => {
  const sc = seed('x-7'); const r = verify([sc.q.qid], 10, { A1_OWNER_NOW: 'garbage' });
  assert.strictEqual(r.rc, 2, r.out + r.err); assert.strictEqual(r.out, '');
  assert.strictEqual(S.readQuestion(sc.q.qid).record.state, 'open');
});

done();
