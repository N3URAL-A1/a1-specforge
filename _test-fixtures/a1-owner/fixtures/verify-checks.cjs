'use strict';
// owner verify tests (spec 040 FR-007/FR-008, wave 4): accept once, one named reason for everything else.
const { assert, t, done, fs, path } = require('./test-lib.cjs');
const V = require('./verify-lib.cjs');

const { S, O, seed, verify, readJson, qPath, editRecord } = V;
const lines = (r) => r.out.split('\n').filter((l) => l !== '');
const auditOf = (dir) => O.auditLines(dir);
const stateOf = (q) => S.readQuestion(q.qid).record.state;

/** Runs verify and asserts it refused with exactly `reason`: rc 1, one stdout line, no consume, one audit line more. */
function refused(sc, reason, min, args) {
  const before = auditOf(sc.dir).length;
  const r = verify(args || [sc.q.qid], min);
  assert.strictEqual(r.rc, 1, `${reason}: rc ${r.rc} out ${r.out} err ${r.err}`);
  assert.deepStrictEqual(lines(r), [reason], `${reason}: stdout ${JSON.stringify(r.out)}`);
  assert.ok(V.REASONS.includes(reason));
  const log = auditOf(sc.dir);
  assert.strictEqual(log.length, before + 1, 'one audit line per verify');
  const last = log[log.length - 1];
  assert.strictEqual(last.event, 'refusal'); assert.strictEqual(last.reason, reason);
}

t('accept: exit 0, stdout is `verified` and the decision, the question is consumed, audit says verify/ok', () => {
  const sc = seed('v-ok');
  const r = verify([sc.q.qid]);
  assert.strictEqual(r.rc, 0, r.out + r.err);
  assert.deepStrictEqual(lines(r), ['verified', 'decision=no']);
  assert.strictEqual(stateOf(sc.q), 'used');
  const log = auditOf(sc.dir);
  const last = log[log.length - 1];
  assert.strictEqual(last.event, 'verify'); assert.strictEqual(last.reason, 'ok'); assert.strictEqual(last.qid, sc.q.qid);
  assert.strictEqual(last.question_sha256, sc.q.question_sha256);
  assert.ok(!fs.readFileSync(path.join(sc.dir, 'owner-audit.jsonl'), 'utf8').includes('Proceed with the rollout'));
});

t('accept with other prints the verbatim text; a label prints no text', () => {
  const sc = seed('v-other', { answer: { choice: 'other', text: 'ship it on friday' } });
  const r = verify([sc.q.qid]);
  assert.strictEqual(r.rc, 0, r.out);
  assert.deepStrictEqual(lines(r), ['verified', 'decision=other:ship it on friday']);
});

t('a second verify exits already_used and the audit log has both lines', () => {
  const sc = seed('v-twice');
  assert.strictEqual(verify([sc.q.qid]).rc, 0);
  refused(sc, 'already_used');
  const log = auditOf(sc.dir).filter((l) => l.qid === sc.q.qid);
  assert.deepStrictEqual(log.map((l) => l.event), ['verify', 'refusal']);
});

t('unknown qid and malformed qid: no_question', () => {
  const sc = seed('v-noq');
  const r = verify(['0'.repeat(32)]);
  assert.strictEqual(r.rc, 1); assert.deepStrictEqual(lines(r), ['no_question']);
  const r2 = verify(['not-a-qid']);
  assert.strictEqual(r2.rc, 1); assert.deepStrictEqual(lines(r2), ['no_question']);
  assert.strictEqual(stateOf(sc.q), 'open');
});

t('no state dir at all: no_question', () => {
  const sc = seed('v-nodir');
  require(path.join(process.env.A1_REPO_ROOT, '_test-fixtures/lib/safe-tmp.cjs')).rmTree(sc.dir);
  const r = verify([sc.q.qid]);
  assert.strictEqual(r.rc, 1); assert.deepStrictEqual(lines(r), ['no_question']);
});

t('no answer record: no_answer_record', () => {
  const sc = seed('v-noa', { answer: null });
  refused(sc, 'no_answer_record');
  assert.strictEqual(stateOf(sc.q), 'open');
});

t('an answer file for another qid copied under this qid: qid_mismatch; the other qid has no answer: no_answer_record', () => {
  const a = seed('v-qid');
  const other = O.mkQuestion({ question: 'Another question?' });
  assert.ok(S.writePin({ version: 1, oskar_id: 'oskar-9' }).ok);
  fs.copyFileSync(path.join(a.dir, `a-${a.q.qid}.json`), path.join(a.dir, `a-${other.qid}.json`));
  fs.chmodSync(path.join(a.dir, `a-${other.qid}.json`), 0o600);
  const r = verify([other.qid]);
  assert.strictEqual(r.rc, 1, r.out); assert.deepStrictEqual(lines(r), ['qid_mismatch']);
  const third = O.mkQuestion({ question: 'Third?' });
  const r3 = verify([third.qid]);
  assert.strictEqual(r3.rc, 1); assert.deepStrictEqual(lines(r3), ['no_answer_record']);
  assert.strictEqual(stateOf(other), 'open');
});

t('withdrawn: withdrawn, whatever the answer says', () => {
  const sc = seed('v-wd');
  assert.ok(S.transition(sc.q.qid, 'open', 'withdrawn').ok);
  refused(sc, 'withdrawn');
});

t('not_oskar: lineage missing, malformed, or of another uid', () => {
  const missing = seed('v-lin1'); const a1 = readJson(path.join(missing.dir, `a-${missing.q.qid}.json`)); delete a1.lineage;
  fs.writeFileSync(path.join(missing.dir, `a-${missing.q.qid}.json`), `${JSON.stringify(a1)}\n`, { mode: 0o600 });
  refused(missing, 'not_oskar');
  const bad = seed('v-lin2', { answer: { lineage: { pane_pid: 'x', matched_pid: 2, cli_pid: 3, uid: process.geteuid() } } });
  refused(bad, 'not_oskar');
  const uid = seed('v-lin3', { answer: { lineage: { pane_pid: 1, matched_pid: 2, cli_pid: 3, uid: process.geteuid() + 1 } } });
  refused(uid, 'not_oskar');
  assert.strictEqual(stateOf(uid.q), 'open');
});

t('pin_mismatch: pin missing, pin of another id, answer without oskar_id, pin without id', () => {
  const none = seed('v-pin1', { pin: false });
  refused(none, 'pin_mismatch');
  const other = seed('v-pin2', { pinId: 'oskar-other' });
  refused(other, 'pin_mismatch');
  const nullId = seed('v-pin3', { answer: { oskar_id: null } });
  refused(nullId, 'pin_mismatch');
  const noId = seed('v-pin4', { answer: { oskar_id: null }, pin: false });
  assert.ok(S.writePin({ version: 1 }).ok);
  refused(noId, 'pin_mismatch');
  assert.strictEqual(stateOf(noId.q), 'open');
});

t('pin_mismatch: an unreadable pin file (bad JSON) fails closed', () => {
  const sc = seed('v-pin5');
  fs.writeFileSync(path.join(sc.dir, 'pin.json'), 'not json\n', { mode: 0o600 });
  refused(sc, 'pin_mismatch');
});

t('bad_source: a session reference, a vanished record file, an invalid choice, other without text', () => {
  refused(seed('v-src1', { answer: { source: 'session:abc-123' } }), 'bad_source');
  const gone = seed('v-src2', { answer: { source: 'record:record/2026-12-09-decision.md' } });
  fs.unlinkSync(gone.vault.record);
  refused(gone, 'bad_source');
  refused(seed('v-src3', { answer: { choice: 'maybe' } }), 'bad_source');
  refused(seed('v-src4', { answer: { choice: 'other' } }), 'bad_source');
});

t('a record: source inside the vault is accepted', () => {
  const sc = seed('v-src5', { answer: { source: 'record:record/2026-12-09-decision.md' } });
  const r = verify([sc.q.qid]);
  assert.strictEqual(r.rc, 0, r.out + r.err);
});

t('M3: bad_source at verify when the record has no qid, is older than the question, or the robert time is outside [created, now + 5 min]', () => {
  const noQid = seed('v-m3a', { answer: { source: 'record:record/no-qid.md' } });
  O.vaultFile(noQid.vault.root, 'record/no-qid.md', '# names no question\n');
  refused(noQid, 'bad_source');
  const stale = seed('v-m3b', { answer: { source: 'record:record/stale.md' } });
  O.vaultFile(stale.vault.root, 'record/stale.md', `answers ${stale.q.qid}\n`, new Date('2026-12-09T09:00:00.000Z'));
  refused(stale, 'bad_source');
  refused(seed('v-m3c', { answer: { source: 'robert:terminal:2026-12-09T09:59:00Z' } }), 'bad_source');
  refused(seed('v-m3d', { answer: { source: 'robert:terminal:2026-12-09T10:15:01Z' } }), 'bad_source');   // verify clock 10:10 + 5 min = 10:15:00
  const edge = seed('v-m3e', { answer: { source: 'robert:terminal:2026-12-09T10:15:00Z' } });
  assert.strictEqual(verify([edge.q.qid]).rc, 0);
});

t('M3/m2: the vault root is the one recorded in the answer; a verifier environment root changes nothing', () => {
  const ok = seed('v-m2a', { answer: { source: 'record:record/2026-12-09-decision.md' } });
  const other = path.join(ok.work, 'attacker-vault');
  O.vaultFile(other, 'record/2026-12-09-decision.md', `answers ${ok.q.qid}\n`);
  const r = verify([ok.q.qid], undefined, { A1_VAULT_ROOT: other });
  assert.strictEqual(r.rc, 0, `a verifier environment root broke a valid answer: ${r.out}${r.err}`);
  const gone = verify([seed('v-m2b', { answer: { source: 'record:record/2026-12-09-decision.md' } }).q.qid], undefined, { A1_VAULT_ROOT: path.join(ok.work, 'nowhere') });
  assert.strictEqual(gone.rc, 0, gone.out + gone.err);
  // the recorded root has no such file, the verifier's environment root has: still refused
  const forged = seed('v-m2c', { answer: { source: 'record:record/elsewhere.md' } });
  const env = path.join(forged.work, 'env-vault');
  O.vaultFile(env, 'record/elsewhere.md', `answers ${forged.q.qid}\n`);
  const f = verify([forged.q.qid], undefined, { A1_VAULT_ROOT: env });
  assert.deepStrictEqual([f.rc, f.out.trim()], [1, 'bad_source'], f.out + f.err);
  // an answer without a recorded root cannot pass a record: source (fail closed)
  const none = seed('v-m2d', { answer: { source: 'record:record/2026-12-09-decision.md', vault_root: undefined } });
  assert.deepStrictEqual(verify([none.q.qid]).out.trim(), 'bad_source');
});

t('store_unsafe: question file mode 0644, a symlinked question, a state dir mode 0755', () => {
  const m = seed('v-st1'); fs.chmodSync(qPath(m.dir, m.q.qid), 0o644);
  refused(m, 'store_unsafe');
  const s = seed('v-st2'); const real = path.join(s.work, 'real-q.json');
  fs.renameSync(qPath(s.dir, s.q.qid), real); fs.symlinkSync(real, qPath(s.dir, s.q.qid));
  refused(s, 'store_unsafe');
  const d = seed('v-st3'); fs.chmodSync(d.dir, 0o755);
  const r = verify([d.q.qid]);
  assert.strictEqual(r.rc, 1); assert.deepStrictEqual(lines(r), ['store_unsafe']);
  fs.chmodSync(d.dir, 0o700);
});

t('the fixed order: withdrawn beats expired beats used beats a missing answer', () => {
  const a = seed('v-ord1', { answer: null });
  assert.ok(S.transition(a.q.qid, 'open', 'withdrawn').ok);
  refused(a, 'withdrawn', 24 * 60 + 5);
  const b = seed('v-ord2', { answer: null });
  refused(b, 'expired', 24 * 60 + 5);
  const c = seed('v-ord3', { answer: null });
  assert.ok(S.transition(c.q.qid, 'open', 'used').ok);
  refused(c, 'already_used');
});

t('usage: no qid, two qids, an unknown flag exit 2 with no stdout; --transcript with a file that does not exist is peer_mismatch (wave 5)', () => {
  const sc = seed('v-use');
  for (const args of [[], [sc.q.qid, sc.q.qid], [sc.q.qid, '--choice', 'yes'], [sc.q.qid, '--transcript'], [sc.q.qid, '--transcript', 'a', '--transcript', 'b']]) {
    const r = verify(args);
    assert.strictEqual(r.rc, 2, `${JSON.stringify(args)}: ${r.rc} ${r.out}`);
    assert.strictEqual(r.out, '');
  }
  assert.strictEqual(stateOf(sc.q), 'open');
  const r = verify([sc.q.qid, '--transcript', path.join(sc.work, 'none.jsonl')]);
  assert.strictEqual(r.rc, 1, r.out + r.err);
  assert.deepStrictEqual(lines(r), ['peer_mismatch']);
  assert.strictEqual(stateOf(sc.q), 'open');
});

t('verify writes nothing but the consumed state, its claim marker and one audit line (no stray files)', () => {
  const sc = seed('v-files');
  const before = O.fileList(sc.dir);
  assert.strictEqual(verify([sc.q.qid]).rc, 0);
  const after = O.fileList(sc.dir);
  assert.deepStrictEqual(after.filter((f) => !before.includes(f)), ['owner-audit.jsonl', `u-${sc.q.qid}`]);
});

t('a label answer carrying free text is not a record the writer produces: bad_source', () => {
  refused(seed('v-extra', { answer: { text: 'yes please', choice: 'later' } }), 'bad_source');
});

done();
