'use strict';
// Oskar restart (spec 040 FR-014, wave 5): the pin names the old pane. `inPane` respawns the pane process per call, so the
// pane of the second call is a restarted Oskar (new pid, new start time). verify says pin_mismatch. (The route half of the restart, a new `claude` pane against the old pin giving route=dialog, is cases/route-pin.sh.)
const { assert, t, done, scene, path } = require('./test-lib.cjs');
const V = require('./verify-lib.cjs');
const O = require('./orch-lib.cjs');

const { S, verify, ROBERT } = V;
const lines = (r) => r.out.split('\n').filter((l) => l !== '');
const workOf = (dir) => path.dirname(dir);

t('restart after the pin: an answer from the new pane is pin_mismatch for verify', () => {
  const sc = scene('rs-1');
  O.mkVault(workOf(sc.dir));
  const q = O.mkQuestion();
  const [pin] = O.inPane(workOf(sc.dir), [['pin', 'oskar-before']]);
  assert.strictEqual(pin.rc, 0, pin.out);
  const before = S.readPin().record;
  // the restarted Oskar answers without re-pinning (same id: only the pane differs)
  const [a] = O.inPane(workOf(sc.dir), [['answer', q.qid, '--choice', 'yes', '--source', ROBERT]]);
  assert.strictEqual(a.rc, 0, a.out);
  const ans = S.readAnswer(q.qid).record;
  assert.strictEqual(ans.oskar_id, 'oskar-before');
  assert.notStrictEqual(ans.lineage.pane_pid === before.pane_pid && ans.lineage.pane_start === before.pane_start, true, 'the pane did not change');
  const r = verify([q.qid]);
  assert.strictEqual(r.rc, 1, r.out + r.err); assert.deepStrictEqual(lines(r), ['pin_mismatch']);
  assert.strictEqual(S.readQuestion(q.qid).record.state, 'open');
});

t('the restarted Oskar pins again: the new pin routes to oskar and its answers verify', () => {
  const sc = scene('rs-2');
  O.mkVault(workOf(sc.dir));
  const q = O.mkQuestion();
  const [p0] = O.inPane(workOf(sc.dir), [['pin', 'oskar-before']]);
  assert.strictEqual(p0.rc, 0);
  const res = O.inPane(workOf(sc.dir), [['pin', 'oskar-after'], ['answer', q.qid, '--choice', 'no', '--source', ROBERT]]);
  assert.deepStrictEqual(res.map((r) => r.rc), [0, 0], JSON.stringify(res));
  const r = verify([q.qid]);
  assert.strictEqual(r.rc, 0, r.out + r.err); assert.deepStrictEqual(lines(r), ['verified', 'decision=no']);
});

process.on('exit', O.cleanup);
done();
