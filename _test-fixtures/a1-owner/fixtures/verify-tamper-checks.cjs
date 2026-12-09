'use strict';
// owner verify tamper tests (spec 040 FR-010, wave 4): the sha is recomputed from the stored question.
const { assert, t, done, fs, path } = require('./test-lib.cjs');
const V = require('./verify-lib.cjs');
const T = V.O && require(path.join(process.env.A1_TREE, '_shared/lib/owner-text.cjs'));

const { S, seed, verify, editRecord, qPath, readJson } = V;
const lines = (r) => r.out.split('\n').filter((l) => l !== '');
const tampered = (sc) => {
  const r = verify([sc.q.qid]);
  assert.strictEqual(r.rc, 1, r.out + r.err); assert.deepStrictEqual(lines(r), ['question_tampered']);
  assert.strictEqual(S.readQuestion(sc.q.qid).record.state, 'open');
};

t('question text edited after ask: question_tampered', () => {
  const sc = seed('tp-1'); editRecord(qPath(sc.dir, sc.q.qid), { question: 'Proceed with the rollout to production?' }); tampered(sc);
});
t('options edited after ask: question_tampered', () => {
  const sc = seed('tp-2'); editRecord(qPath(sc.dir, sc.q.qid), { options: ['yes', 'no', 'later', 'never'] }); tampered(sc);
});
t('recommended edited after ask: question_tampered', () => {
  const sc = seed('tp-3'); editRecord(qPath(sc.dir, sc.q.qid), { recommended: 'no' }); tampered(sc);
});
t('question edited AND its stored sha recomputed: the answer sha no longer matches, question_tampered', () => {
  const sc = seed('tp-4');
  const next = { question: 'A different question entirely?' };
  const rec = readJson(qPath(sc.dir, sc.q.qid));
  editRecord(qPath(sc.dir, sc.q.qid), { ...next, question_sha256: T.sha256Question({ ...rec, ...next }) });
  tampered(sc);
});
t('an answer whose sha differs from the question: question_tampered', () => {
  const sc = seed('tp-5', { answer: { question_sha256: 'b'.repeat(64) } }); tampered(sc);
});
t('the untouched pair verifies (control for the cases above)', () => {
  const sc = seed('tp-6'); assert.strictEqual(verify([sc.q.qid]).rc, 0);
});

done();
