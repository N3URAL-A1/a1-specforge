'use strict';
// owner verify end to end (spec 040 FR-006/FR-007, wave 4): the real answer writer inside Oskar's tree (fake
// orchestrator pane), the asker outside it.
const { assert, t, done, scene, path } = require('./test-lib.cjs');
const V = require('./verify-lib.cjs');

const { S, O, verify, ROBERT } = V;
const lines = (r) => r.out.split('\n').filter((l) => l !== '');
const answerArgs = (qid, choice) => ['answer', qid, '--choice', choice, '--source', ROBERT];

function setup(label) {
  const sc = scene(label);
  const work = path.dirname(sc.dir);
  O.mkVault(work);
  return { ...sc, work, q: O.mkQuestion() };
}

t('pin then answer inside the tree, verify outside: accepted with the answered label, then already_used', () => {
  const sc = setup('e2e-ok');
  const res = O.inPane(sc.work, [['pin', 'oskar-5'], answerArgs(sc.q.qid, 'yes')], { A1_OWNER_NOW: V.at(5) });
  assert.deepStrictEqual(res.map((r) => r.rc), [0, 0], JSON.stringify(res));
  const r = verify([sc.q.qid]);
  assert.strictEqual(r.rc, 0, r.out + r.err);
  assert.deepStrictEqual(lines(r), ['verified', 'decision=yes']);
  const again = verify([sc.q.qid]);
  assert.strictEqual(again.rc, 1); assert.deepStrictEqual(lines(again), ['already_used']);
});

t('the asker cannot write the answer itself: answer outside the tree is not_oskar and verify says no_answer_record', () => {
  const sc = setup('e2e-forge');
  assert.ok(S.writePin({ version: 1, oskar_id: 'oskar-5' }).ok);
  const a = O.outside(answerArgs(sc.q.qid, 'yes'), { A1_OWNER_NOW: V.at(5) });
  assert.strictEqual(a.rc, 5, a.out);
  const r = verify([sc.q.qid]);
  assert.strictEqual(r.rc, 1); assert.deepStrictEqual(lines(r), ['no_answer_record']);
});

t('an answer written before any pin carries oskar_id null: verify fails closed with pin_mismatch, even after a later pin', () => {
  const sc = setup('e2e-nopin');
  const [a] = O.inPane(sc.work, [answerArgs(sc.q.qid, 'no')], { A1_OWNER_NOW: V.at(5) });
  assert.strictEqual(a.rc, 0, a.out);
  const r = verify([sc.q.qid]);
  assert.strictEqual(r.rc, 1); assert.deepStrictEqual(lines(r), ['pin_mismatch']);
  const [p] = O.inPane(sc.work, [['pin', 'oskar-late']]);
  assert.strictEqual(p.rc, 0);
  const r2 = verify([sc.q.qid]);
  assert.strictEqual(r2.rc, 1); assert.deepStrictEqual(lines(r2), ['pin_mismatch']);
});

t('an Oskar restart (new pin) after the answer: pin_mismatch for the old answer', () => {
  const sc = setup('e2e-restart');
  const res = O.inPane(sc.work, [['pin', 'oskar-1'], answerArgs(sc.q.qid, 'yes'), ['pin', 'oskar-2']]);
  assert.deepStrictEqual(res.map((r) => r.rc), [0, 0, 0]);
  const r = verify([sc.q.qid]);
  assert.strictEqual(r.rc, 1); assert.deepStrictEqual(lines(r), ['pin_mismatch']);
});

done();
