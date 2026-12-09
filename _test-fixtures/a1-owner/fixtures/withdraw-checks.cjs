'use strict';
// owner withdraw (spec 040 FR-014, wave 5): the asker closes a question; later answer, verify, remind and status see it.
const { assert, t, done, scene, fs, path } = require('./test-lib.cjs');
const V = require('./verify-lib.cjs');
const O = require('./orch-lib.cjs');

const { S, at, verify, ROBERT } = V;
const lines = (r) => r.out.split('\n').filter((l) => l !== '');
const sh = (args, min) => { const r = O.outside(args, { A1_OWNER_NOW: at(min === undefined ? 10 : min) }); return { ...r, lines: r.out.split('\n').filter((l) => l !== '') }; };
const workOf = (dir) => path.dirname(dir);
const stateOf = (qid) => S.readQuestion(qid).record.state;
const setup = (label) => { const sc = scene(label); O.mkVault(workOf(sc.dir)); return { ...sc, q: O.mkQuestion() }; };
const answer = (sc, min) => O.inPane(workOf(sc.dir), [['answer', sc.q.qid, '--choice', 'yes', '--source', ROBERT]], { A1_OWNER_NOW: at(min === undefined ? 12 : min) })[0];
const firstLine = (r) => r.out.split('\n')[0];

t('withdraw closes an open question: exit 0, prints withdrawn, state withdrawn, one audit line with the sha and no question text', () => {
  const sc = setup('wd-open');
  const r = sh(['withdraw', sc.q.qid]);
  assert.strictEqual(r.rc, 0, r.out); assert.deepStrictEqual(r.lines, ['withdrawn']);
  assert.strictEqual(stateOf(sc.q.qid), 'withdrawn');
  const log = O.auditLines(sc.dir).filter((l) => l.qid === sc.q.qid);
  assert.deepStrictEqual(log.map((l) => `${l.event}:${l.reason}`), ['withdraw:ok']);
  assert.strictEqual(log[0].question_sha256, sc.q.question_sha256);
  assert.ok(!fs.readFileSync(path.join(sc.dir, 'owner-audit.jsonl'), 'utf8').includes('Proceed with the rollout'));
});

t('status shows withdrawn, list drops it, remind refuses it', () => {
  const sc = setup('wd-views');
  sh(['withdraw', sc.q.qid]);
  assert.deepStrictEqual(sh(['status', sc.q.qid], 90).lines, ['withdrawn']);
  assert.strictEqual(sh(['list'], 90).out, '');
  const r = sh(['remind', sc.q.qid], 90);
  assert.strictEqual(r.rc, 1); assert.deepStrictEqual(r.lines, ['withdrawn']);
});

t('an answer after the withdraw is rejected as withdrawn, an audit line is written, no answer record exists', () => {
  const sc = setup('wd-answer');
  sh(['withdraw', sc.q.qid]);
  const a = answer(sc);
  assert.strictEqual(a.rc, 1, a.out); assert.strictEqual(firstLine(a), 'withdrawn');
  assert.ok(!S.readAnswer(sc.q.qid).ok);
  assert.ok(O.auditLines(sc.dir).some((l) => l.qid === sc.q.qid && l.event === 'refusal' && l.reason === 'withdrawn'));
});

t('withdraw after an answer was written: verify then says withdrawn and the answer is never accepted', () => {
  const sc = setup('wd-late');
  const [p, a] = O.inPane(workOf(sc.dir), [['pin', 'oskar-3'], ['answer', sc.q.qid, '--choice', 'yes', '--source', ROBERT]], { A1_OWNER_NOW: at(5) });
  assert.deepStrictEqual([p.rc, a.rc], [0, 0], p.out + a.out);
  assert.deepStrictEqual(sh(['status', sc.q.qid]).lines, ['answered']);
  assert.strictEqual(sh(['withdraw', sc.q.qid]).rc, 0);
  const r = verify([sc.q.qid]);
  assert.strictEqual(r.rc, 1); assert.deepStrictEqual(lines(r), ['withdrawn']);
  assert.strictEqual(stateOf(sc.q.qid), 'withdrawn');
});

t('verify of a withdrawn question without any answer: withdrawn', () => {
  const sc = setup('wd-verify');
  sh(['withdraw', sc.q.qid]);
  const r = verify([sc.q.qid]);
  assert.strictEqual(r.rc, 1); assert.deepStrictEqual(lines(r), ['withdrawn']);
});

t('a second withdraw is refused as withdrawn; a used question as already_used; both leave the state alone', () => {
  const sc = setup('wd-twice');
  assert.strictEqual(sh(['withdraw', sc.q.qid]).rc, 0);
  const again = sh(['withdraw', sc.q.qid]);
  assert.strictEqual(again.rc, 1); assert.deepStrictEqual(again.lines, ['withdrawn']);
  const used = setup('wd-used');
  assert.ok(S.transition(used.q.qid, 'open', 'used').ok);
  const r = sh(['withdraw', used.q.qid]);
  assert.strictEqual(r.rc, 1); assert.deepStrictEqual(r.lines, ['already_used']);
  assert.strictEqual(stateOf(used.q.qid), 'used');
});

t('an expired question (fake clock +24 h) cannot be withdrawn: expired; an answer to it is rejected as expired with an audit line', () => {
  const sc = setup('wd-expired');
  const r = sh(['withdraw', sc.q.qid], 24 * 60 + 1);
  assert.strictEqual(r.rc, 1); assert.deepStrictEqual(r.lines, ['expired']);
  assert.strictEqual(stateOf(sc.q.qid), 'open');
  const a = answer(sc, 24 * 60 + 1);
  assert.strictEqual(a.rc, 1, a.out); assert.strictEqual(firstLine(a), 'expired');
  assert.ok(!S.readAnswer(sc.q.qid).ok);
  assert.ok(O.auditLines(sc.dir).some((l) => l.qid === sc.q.qid && l.event === 'refusal' && l.reason === 'expired'));
});

t('usage and unknown ids: no qid, two qids, a flag exit 2; a malformed or unknown qid is refused without touching the store', () => {
  const sc = setup('wd-usage');
  for (const args of [['withdraw'], ['withdraw', sc.q.qid, sc.q.qid], ['withdraw', '--now', sc.q.qid]]) assert.strictEqual(sh(args).rc, 2, JSON.stringify(args));
  const bad = sh(['withdraw', 'not-a-qid']); assert.strictEqual(bad.rc, 1); assert.deepStrictEqual(bad.lines, ['bad_qid']);
  const unknown = sh(['withdraw', 'f'.repeat(32)]); assert.strictEqual(unknown.rc, 1); assert.deepStrictEqual(unknown.lines, ['no_question']);
  assert.strictEqual(stateOf(sc.q.qid), 'open');
});

t('an edited question record (sha mismatch) is not silently closed: the store refuses it as bad_record', () => {
  const sc = setup('wd-bad');
  fs.writeFileSync(path.join(sc.dir, `q-${sc.q.qid}.json`), '{"version":1}\n', { mode: 0o600 });
  const r = sh(['withdraw', sc.q.qid]);
  assert.strictEqual(r.rc, 1); assert.deepStrictEqual(r.lines, ['bad_record']);
});

process.on('exit', O.cleanup);
done();
