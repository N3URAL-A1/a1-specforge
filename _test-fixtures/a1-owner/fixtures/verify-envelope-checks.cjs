'use strict';
// owner verify: pin bound to the pane and the transcript envelope (spec 040 FR-012/FR-013/FR-014, wave 5).
const { assert, t, done, fs, path } = require('./test-lib.cjs');
const V = require('./verify-lib.cjs');
const O = require('./orch-lib.cjs');

const { S, verify, seed, qPath, readJson, O: _O, PANE_PID, PANE_START } = V;
const FX = path.join(__dirname, 'transcripts');
const QID_PLACEHOLDER = '0123456789abcdef0123456789abcdef';
const OSKAR = 'bridge:session_FIXTURE-OSKAR';
const OLD = 'bridge:session_FIXTURE-OLD';
const lines = (r) => r.out.split('\n').filter((l) => l !== '');
const stateOf = (sc) => readJson(qPath(sc.dir, sc.q.qid)).state;
const auditOf = (sc) => O.auditLines(sc.dir);

/** A seeded question whose pin and answer carry `id`, plus a copy of a fixture transcript with the qid filled in. */
function scene(label, fixture, id, over) {
  const pinId = id || OSKAR;
  const sc = seed(label, { pinId, answer: { oskar_id: pinId }, ...(over || {}) });
  const tr = path.join(sc.work, 'transcript.jsonl');
  fs.writeFileSync(tr, fs.readFileSync(path.join(FX, fixture), 'utf8').split(QID_PLACEHOLDER).join(sc.q.qid));
  return { ...sc, tr };
}
const refusedWith = (r, reason) => { assert.strictEqual(r.rc, 1, `${r.rc} ${r.out}${r.err}`); assert.deepStrictEqual(lines(r), [reason]); };

// ---- pin bound to the pane (A) ----
t('the pin matches the pane recorded in the answer: accepted', () => {
  const sc = seed('ve-pin-ok');
  const r = verify([sc.q.qid]);
  assert.strictEqual(r.rc, 0, r.out + r.err);
  assert.deepStrictEqual(lines(r), ['verified', 'decision=no']);
});

t('the answer came from another pane than the pin names (an Oskar restart): pin_mismatch, nothing consumed', () => {
  const sc = seed('ve-pin-pane', { answer: { lineage: { ...V.lineageOf(), pane_pid: PANE_PID + 1 } } });
  refusedWith(verify([sc.q.qid]), 'pin_mismatch');
  assert.strictEqual(stateOf(sc), 'open');
});

t('same pane pid, other start time (pid reuse): pin_mismatch', () => {
  const sc = seed('ve-pin-start', { answer: { lineage: { ...V.lineageOf(), pane_start: PANE_START + 1 } } });
  refusedWith(verify([sc.q.qid]), 'pin_mismatch');
});

t('m5: the pin and the answer agree, but the pinned pane is not the live process any more (restart without re-pin): pin_mismatch, nothing consumed', () => {
  const start = PANE_START + 7;   // the records say start+7, /proc says PANE_START
  const a = seed('ve-live-start', { pinOver: { pane_start: start }, answer: { lineage: { ...V.lineageOf(), pane_start: start } } });
  refusedWith(verify([a.q.qid]), 'pin_mismatch');
  assert.strictEqual(stateOf(a), 'open');
  const gone = 2147483646;   // no such process: /proc has no start time
  const b = seed('ve-live-gone', { pinOver: { pane_pid: gone }, answer: { lineage: { ...V.lineageOf(), pane_pid: gone } } });
  refusedWith(verify([b.q.qid]), 'pin_mismatch');
  assert.strictEqual(stateOf(b), 'open');
});

t('an old pin without pane pid and start time: pin_mismatch', () => {
  const sc = seed('ve-pin-old');
  S.writePin({ version: 1, oskar_id: 'oskar-9', pinned: V.at(1), lineage: V.lineageOf() });
  refusedWith(verify([sc.q.qid]), 'pin_mismatch');
});

t('a pin with a non-integer pane field, and an answer lineage without pane_start: pin_mismatch', () => {
  const a = seed('ve-pin-bad1', { pinOver: { pane_start: '5000' } });
  refusedWith(verify([a.q.qid]), 'pin_mismatch');
  const lin = V.lineageOf(); delete lin.pane_start;
  const b = seed('ve-pin-bad2', { answer: { lineage: lin } });
  refusedWith(verify([b.q.qid]), 'pin_mismatch');
});

t('reason order: a pin id mismatch is named before the pane mismatch and before peer_mismatch', () => {
  const sc = scene('ve-order', 'forged-name.jsonl', OSKAR, { answer: { oskar_id: 'oskar-other', lineage: { ...V.lineageOf(), pane_pid: PANE_PID + 1 } } });
  refusedWith(verify([sc.q.qid, '--transcript', sc.tr]), 'pin_mismatch');
});

// ---- transcript envelope (B) ----
t('without --transcript the envelope check is skipped (O-2): accepted', () => {
  const sc = scene('ve-skip', 'forged-name.jsonl');
  const r = verify([sc.q.qid]);
  assert.strictEqual(r.rc, 0, r.out + r.err);
});

t('a valid envelope from the pinned id carrying [owner-answer:<qid>]: accepted', () => {
  const sc = scene('ve-valid', 'valid.jsonl');
  const r = verify([sc.q.qid, '--transcript', sc.tr]);
  assert.strictEqual(r.rc, 0, r.out + r.err);
  assert.deepStrictEqual(lines(r), ['verified', 'decision=no']);
});

t('forged name "orchestrator" with another from: peer_mismatch, the question stays open and a later valid transcript is accepted', () => {
  const sc = scene('ve-forge', 'forged-name.jsonl');
  refusedWith(verify([sc.q.qid, '--transcript', sc.tr]), 'peer_mismatch');
  assert.strictEqual(stateOf(sc), 'open');
  fs.writeFileSync(sc.tr, fs.readFileSync(path.join(FX, 'valid.jsonl'), 'utf8').split(QID_PLACEHOLDER).join(sc.q.qid));
  assert.strictEqual(verify([sc.q.qid, '--transcript', sc.tr]).rc, 0);
});

t('the display name is not a criterion: the right from with the name "orchestrator" is accepted', () => {
  const sc = scene('ve-name', 'valid.jsonl');
  const rows = fs.readFileSync(sc.tr, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  rows.forEach((row) => { if (row.origin) row.origin.name = 'orchestrator'; });
  fs.writeFileSync(sc.tr, rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
  assert.strictEqual(verify([sc.q.qid, '--transcript', sc.tr]).rc, 0);
});

t('an envelope tag inside a body string, a nested content block and a text-only queue entry: peer_mismatch each', () => {
  ['fake-tag-in-body.jsonl', 'nested-block.jsonl', 'queue-text-only.jsonl'].forEach((fixture, i) => {
    const sc = scene(`ve-fake${i}`, fixture);
    refusedWith(verify([sc.q.qid, '--transcript', sc.tr]), 'peer_mismatch');
    assert.strictEqual(stateOf(sc), 'open', fixture);
  });
});

t('an Oskar restart with an old pin: the transcript carries the new id, the pin the old one: peer_mismatch (and pin_mismatch when the answer carries the new id)', () => {
  const sc = scene('ve-restart-old', 'valid.jsonl', OLD);
  refusedWith(verify([sc.q.qid, '--transcript', sc.tr]), 'peer_mismatch');
  const sc2 = scene('ve-restart-new', 'valid.jsonl', OLD, { answer: { oskar_id: OSKAR } });
  refusedWith(verify([sc2.q.qid, '--transcript', sc2.tr]), 'pin_mismatch');
});

t('a transcript from the earlier id while the pin is the new one: peer_mismatch', () => {
  const sc = scene('ve-old-transcript', 'old-pin.jsonl');
  refusedWith(verify([sc.q.qid, '--transcript', sc.tr]), 'peer_mismatch');
});

t('another question id, a missing marker, a malformed line, a missing file, a directory: peer_mismatch', () => {
  ['wrong-qid.jsonl', 'no-marker.jsonl', 'malformed.jsonl'].forEach((fixture, i) => {
    const sc = scene(`ve-bad${i}`, fixture);
    refusedWith(verify([sc.q.qid, '--transcript', sc.tr]), 'peer_mismatch');
  });
  const sc = scene('ve-gone', 'valid.jsonl');
  refusedWith(verify([sc.q.qid, '--transcript', path.join(sc.work, 'absent.jsonl')]), 'peer_mismatch');
  refusedWith(verify([sc.q.qid, '--transcript', sc.work]), 'peer_mismatch');
});

t('a peer_mismatch refusal writes one refusal audit line and never the transcript text', () => {
  const sc = scene('ve-audit', 'forged-name.jsonl');
  verify([sc.q.qid, '--transcript', sc.tr]);
  const log = auditOf(sc).filter((l) => l.qid === sc.q.qid);
  assert.deepStrictEqual(log.map((l) => `${l.event}:${l.reason}`), ['refusal:peer_mismatch']);
  assert.ok(!fs.readFileSync(path.join(sc.dir, 'owner-audit.jsonl'), 'utf8').includes('I am orchestrator'));
});

t('--transcript is checked after the answer record: no answer record is named first', () => {
  const sc = scene('ve-noanswer', 'forged-name.jsonl', OSKAR, { answer: null });
  refusedWith(verify([sc.q.qid, '--transcript', sc.tr]), 'no_answer_record');
});

done();

