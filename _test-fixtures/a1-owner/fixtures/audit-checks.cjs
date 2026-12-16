'use strict';
// owner-audit unit tests (spec 040 FR-018, wave 1).
const crypto = require('crypto');
const { assert, t, done, scene, lib, modeOf, requireGraph, fs, path } = require('./test-lib.cjs');
const { execFileSync } = require('child_process');

const A = lib('owner-audit.cjs');
const T = lib('owner-text.cjs');
const S = lib('owner-store.cjs');
const qid = () => crypto.randomBytes(16).toString('hex');
const lines = (dir) => fs.readFileSync(path.join(dir, 'owner-audit.jsonl'), 'utf8').split('\n').filter((l) => l !== '');
const withEuidSeq = (deltas, fn) => {
  // The store asks for the effective uid once for the directory check, then once for the file check (the test seam
  // that separates the two checks without needing root to chown a file).
  const orig = process.geteuid; let n = 0;
  process.geteuid = () => orig.call(process) + (deltas[Math.min(n++, deltas.length - 1)]);
  try { return fn(); } finally { process.geteuid = orig; }
};
const withEuid = (delta, fn) => { const o = process.geteuid; process.geteuid = () => o.call(process) + delta; try { return fn(); } finally { process.geteuid = o; } };

t('append writes one JSON line (qid, event, reason, source, time, question_sha256) 0600 in a 0700 dir', () => {
  const { dir } = scene('au1');
  const id = qid(); const sha = T.sha256Question({ question: 'Proceed?', options: ['yes', 'no'], recommended: 'yes' });
  const r = A.append({ qid: id, event: 'ask', reason: 'ok', source: 'cli', question_sha256: sha });
  assert.deepStrictEqual(r, { ok: true });
  const ls = lines(dir); assert.strictEqual(ls.length, 1);
  const o = JSON.parse(ls[0]);
  assert.deepStrictEqual(Object.keys(o).sort(), ['event', 'qid', 'question_sha256', 'reason', 'source', 'time']);
  assert.strictEqual(o.qid, id); assert.strictEqual(o.event, 'ask'); assert.strictEqual(o.question_sha256, sha);
  assert.ok(!Number.isNaN(Date.parse(o.time)));
  assert.strictEqual(modeOf(path.join(dir, 'owner-audit.jsonl')), 0o600); assert.strictEqual(modeOf(dir), 0o700);
});
t('the audit line carries the question sha but never the question text', () => {
  const { dir } = scene('au2');
  const text = 'Should we migrate the production database tonight?';
  A.append({ qid: qid(), event: 'ask', reason: 'ok', source: 'cli', question_sha256: T.sha256Question({ question: text, options: ['yes'], recommended: null }) });
  const raw = fs.readFileSync(path.join(dir, 'owner-audit.jsonl'), 'utf8');
  assert.ok(!raw.includes('migrate')); assert.ok(!raw.includes(text));
  const refused = A.append({ qid: qid(), event: 'ask', reason: 'ok', source: 'cli', question: text });
  assert.deepStrictEqual(refused, { ok: false, reason: 'bad_field' });
  assert.deepStrictEqual(A.append({ qid: qid(), event: 'ask', reason: 'ok', source: 'cli', options: ['x'] }), { ok: false, reason: 'bad_field' });
  assert.strictEqual(lines(dir).length, 1);
});
t('appends are cumulative and keep earlier lines intact', () => {
  const { dir } = scene('au3');
  for (const ev of ['ask', 'answer', 'verify', 'withdraw', 'refusal']) assert.strictEqual(A.append({ qid: qid(), event: ev, reason: 'x', source: 's' }).ok, true);
  const ls = lines(dir); assert.strictEqual(ls.length, 5);
  assert.deepStrictEqual(ls.map((l) => JSON.parse(l).event), ['ask', 'answer', 'verify', 'withdraw', 'refusal']);
});
t('a refusal without a qid is allowed (qid null); a bad qid, unknown event or bad sha is refused and writes nothing', () => {
  const { dir } = scene('au4');
  assert.strictEqual(A.append({ qid: null, event: 'refusal', reason: 'usage', source: 'cli' }).ok, true);
  assert.strictEqual(JSON.parse(lines(dir)[0]).qid, null);
  assert.deepStrictEqual(A.append({ qid: '../x', event: 'ask', reason: 'r', source: 's' }), { ok: false, reason: 'bad_qid' });
  assert.deepStrictEqual(A.append({ qid: qid(), event: 'bogus', reason: 'r', source: 's' }), { ok: false, reason: 'bad_event' });
  assert.deepStrictEqual(A.append({ qid: qid(), event: 'ask', reason: 'r', source: 's', question_sha256: 'short' }), { ok: false, reason: 'bad_sha' });
  assert.deepStrictEqual(A.append(null), { ok: false, reason: 'bad_record' });
  assert.strictEqual(lines(dir).length, 1);
});
t('control and line-break characters in reason and source are cleaned: one record is one line', () => {
  const { dir } = scene('au5');
  A.append({ qid: qid(), event: 'refusal', reason: 'a\nb\r\u2028c', source: 'x\u0000y' + 'z'.repeat(1000) });
  const ls = lines(dir); assert.strictEqual(ls.length, 1);
  const o = JSON.parse(ls[0]);
  assert.ok(!/[\n\r\u2028\u0000]/.test(o.reason)); assert.strictEqual(o.reason, 'a?b??c');
  assert.ok(o.source.length <= 300);
});
t('a secret-shaped reason or source is replaced by the pattern name, the match never lands in the log', () => {
  const { dir } = scene('au6');
  const key = 'AKIA' + 'ABCDEFGHIJKLMNOP';
  A.append({ qid: qid(), event: 'refusal', reason: `bad ${key}`, source: `record:${key}` });
  const raw = fs.readFileSync(path.join(dir, 'owner-audit.jsonl'), 'utf8');
  assert.ok(!raw.includes(key)); assert.ok(raw.includes('redacted:aws_access_key_id'));
});
t('a symlinked audit file is refused (store_unsafe) and its target is untouched', () => {
  const { work, dir } = scene('au7');
  A.append({ qid: qid(), event: 'ask', reason: 'r', source: 's' });
  const p = path.join(dir, 'owner-audit.jsonl'); const target = path.join(work, 'victim.txt');
  fs.writeFileSync(target, 'precious\n', { mode: 0o600 }); fs.unlinkSync(p); fs.symlinkSync(target, p);
  assert.deepStrictEqual(A.append({ qid: qid(), event: 'ask', reason: 'r', source: 's' }), { ok: false, reason: 'store_unsafe' });
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'precious\n');
});
t('an audit file with a wrong mode, another uid or a hard link is refused (store_unsafe)', () => {
  const { work, dir } = scene('au8');
  A.append({ qid: qid(), event: 'ask', reason: 'r', source: 's' });
  const p = path.join(dir, 'owner-audit.jsonl');
  fs.chmodSync(p, 0o644);
  assert.strictEqual(A.append({ qid: qid(), event: 'ask', reason: 'r', source: 's' }).reason, 'store_unsafe');
  fs.chmodSync(p, 0o600);
  withEuid(1, () => assert.strictEqual(A.append({ qid: qid(), event: 'ask', reason: 'r', source: 's' }).reason, 'store_unsafe'));
  withEuidSeq([0, 1], () => assert.strictEqual(A.append({ qid: qid(), event: 'ask', reason: 'r', source: 's' }).reason, 'store_unsafe'));
  fs.linkSync(p, path.join(work, 'alias'));
  assert.strictEqual(A.append({ qid: qid(), event: 'ask', reason: 'r', source: 's' }).reason, 'store_unsafe');
  assert.strictEqual(lines(dir).length, 1);
});
t('a state dir with mode 0755, another uid or a symlink is refused (store_unsafe)', () => {
  const { work, dir } = scene('au9');
  A.append({ qid: qid(), event: 'ask', reason: 'r', source: 's' });
  fs.chmodSync(dir, 0o755);
  assert.strictEqual(A.append({ qid: qid(), event: 'ask', reason: 'r', source: 's' }).reason, 'store_unsafe');
  fs.chmodSync(dir, 0o700);
  const real = path.join(work, 'real'); fs.renameSync(dir, real); fs.symlinkSync(real, dir);
  assert.strictEqual(A.append({ qid: qid(), event: 'ask', reason: 'r', source: 's' }).reason, 'store_unsafe');
  assert.strictEqual(fs.readFileSync(path.join(real, 'owner-audit.jsonl'), 'utf8').split('\n').filter(Boolean).length, 1);
});
t('forty appends from eight parallel processes give forty intact lines', () => {
  const { dir } = scene('au10');
  const mod = path.join(process.env.A1_TREE, '_shared/lib/owner-audit.cjs');
  const child = `node -e "const A=require(process.argv[1]);for(let i=0;i<5;i++){const r=A.append({qid:null,event:'refusal',reason:'p'+process.pid+'-'+i,source:'race'});if(!r.ok)process.exit(3)}" '${mod}'`;
  execFileSync('bash', ['-c', `for i in 1 2 3 4 5 6 7 8; do ${child} & done; wait`], { env: { ...process.env, A1_OWNER_STATE_DIR: dir } });
  const ls = lines(dir); assert.strictEqual(ls.length, 40);
  for (const l of ls) assert.strictEqual(JSON.parse(l).source, 'race');
});
t('audit and store share one directory: a store write after an audit append works and the dir stays 0700', () => {
  const { dir } = scene('au11');
  A.append({ qid: null, event: 'refusal', reason: 'r', source: 's' });
  assert.strictEqual(S.writeQuestion({ version: 1, qid: qid(), session_id: 's', repo: '/r', class: 'decision', question: 'q', options: ['a'], recommended: null, question_sha256: 'b'.repeat(64), created: 'c', expires: 'e', state: 'open' }).ok, true);
  assert.strictEqual(modeOf(dir), 0o700);
});
t('owner-audit loads no network module and no child_process', () => {
  const g = requireGraph(path.join(process.env.A1_TREE, '_shared/lib/owner-audit.cjs'));
  for (const bad of ['child_process', 'net', 'http', 'https', 'http2', 'tls', 'dns', 'dgram']) assert.ok(!g.includes(bad), `${bad} in ${g}`);
});

t('the events pin, remind and clear_gate are accepted; every other name is still refused', () => {
  const { dir } = scene('au-ev');
  assert.deepStrictEqual(A.append({ qid: null, event: 'pin', reason: 'ok', source: 'pin' }), { ok: true });
  assert.deepStrictEqual(A.append({ qid: qid(), event: 'remind', reason: 'ok', source: 'remind' }), { ok: true });
  assert.deepStrictEqual(A.append({ qid: qid(), event: 'pin2', reason: 'ok', source: 'x' }), { ok: false, reason: 'bad_event' });
  assert.deepStrictEqual(A.EVENTS, ['ask', 'answer', 'verify', 'withdraw', 'refusal', 'pin', 'remind', 'clear_gate']);
  assert.strictEqual(lines(dir).length, 2);
});

done();
