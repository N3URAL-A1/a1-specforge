'use strict';
// owner verify race tests (spec 040 FR-008, wave 4): the consume is atomic, exactly one of N parallel verifies wins.
const { assert, t, done, fs, path } = require('./test-lib.cjs');
const V = require('./verify-lib.cjs');

const { S, seed, verifyAsync, O } = V;
const ROUNDS = 6;
const PARALLEL = 8;
const lines = (r) => r.out.split('\n').filter((l) => l !== '');

async function round(label, n) {
  const sc = seed(label);
  const res = await Promise.all(Array.from({ length: n }, () => verifyAsync([sc.q.qid])));
  return { sc, res };
}

const main = async () => {
  for (let i = 0; i < ROUNDS; i++) {
    const { sc, res } = await round(`race-two-${i}`, 2);
    const rcs = res.map((r) => r.rc).sort();
    t(`two parallel verifies, round ${i}: exit codes are exactly one 0 and one 1`, () => assert.deepStrictEqual(rcs, [0, 1], JSON.stringify(res)));
    t(`two parallel verifies, round ${i}: the loser says already_used, the winner prints the decision`, () => {
      const win = res.find((r) => r.rc === 0); const lose = res.find((r) => r.rc === 1);
      assert.deepStrictEqual(lines(win), ['verified', 'decision=no']);
      assert.deepStrictEqual(lines(lose), ['already_used']);
      assert.strictEqual(S.readQuestion(sc.q.qid).record.state, 'used');
    });
  }
  const many = await round('race-many', PARALLEL);
  t(`${PARALLEL} parallel verifies: exactly one accepts, all others say already_used`, () => {
    assert.strictEqual(many.res.filter((r) => r.rc === 0).length, 1, JSON.stringify(many.res));
    assert.ok(many.res.filter((r) => r.rc !== 0).every((r) => r.rc === 1 && lines(r).join() === 'already_used'), JSON.stringify(many.res));
    const log = O.auditLines(many.sc.dir).filter((l) => l.qid === many.sc.q.qid);
    assert.strictEqual(log.filter((l) => l.event === 'verify').length, 1);
    assert.strictEqual(log.length, PARALLEL, 'one audit line per verify');
  });
  t('m1: a held claim marker on an OPEN question is busy (retryable), never already_used; the question stays open and the marker is not stolen', () => {
    const sc = seed('race-lock');
    const marker = path.join(sc.dir, `u-${sc.q.qid}`);
    fs.writeFileSync(marker, '1', { mode: 0o600 });
    const old = new Date(Date.now() - 24 * 3600 * 1000);
    fs.utimesSync(marker, old, old);
    const r = V.verify([sc.q.qid]);
    assert.strictEqual(r.rc, 1, r.out + r.err);
    assert.deepStrictEqual(lines(r), ['busy']);
    assert.strictEqual(S.readQuestion(sc.q.qid).record.state, 'open');
    assert.ok(fs.existsSync(marker));
    fs.unlinkSync(marker);
    assert.strictEqual(V.verify([sc.q.qid]).rc, 0);
  });
  t('m1: after a verify consumed the question, the next one says already_used (the claim marker stays)', () => {
    const sc = seed('race-used');
    assert.strictEqual(V.verify([sc.q.qid]).rc, 0);
    assert.ok(fs.existsSync(path.join(sc.dir, `u-${sc.q.qid}`)));
    assert.deepStrictEqual(lines(V.verify([sc.q.qid])), ['already_used']);
  });
  done();
};
main().catch((e) => { console.log(`FAIL  race harness: ${e && e.message ? e.message : e}`); process.exit(1); });
