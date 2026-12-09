'use strict';
// owner verify takes no answer text from argv, env or stdin (spec 040 FR-011, wave 4).
const { spawnSync } = require('child_process');
const { assert, t, done, fs, path } = require('./test-lib.cjs');
const V = require('./verify-lib.cjs');

const { seed, verify, TOOLS, childEnv } = V;
const SRC = path.join(process.env.A1_REPO_ROOT, '_shared/lib/owner-verify.cjs');
const lines = (r) => r.out.split('\n').filter((l) => l !== '');
const code = () => fs.readFileSync(SRC, 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

function viaStdin(args, input, env) {
  const r = spawnSync(process.execPath, [TOOLS, 'owner', 'verify', ...args], { encoding: 'utf8', input, env: { ...childEnv(10), ...(env || {}) } });
  return { rc: r.status, out: r.stdout || '', err: r.stderr || '' };
}

t('static: owner-verify.cjs reads no process.env, no stdin, no answer flag', () => {
  const c = code();
  assert.ok(!/process\.env/.test(c), 'process.env');
  assert.ok(!/process\.stdin|\/dev\/stdin|readFileSync\(\s*0\b|fd\s*=\s*0\b/.test(c), 'stdin');
  assert.ok(!/['"]--(choice|text|answer|decision|yes|no)['"]/.test(c), 'answer flag');
  assert.ok(!/child_process|require\(['"]net['"]\)|https?:/.test(c), 'process or network');
});
t('static: the argv parser knows only --transcript', () => {
  const flags = [...code().matchAll(/['"](--[a-z-]+)['"]/g)].map((m) => m[1]);
  assert.deepStrictEqual([...new Set(flags)], ['--transcript']);
});
t('a peer-style message with a valid marker on stdin and in env, no answer record: no_answer_record', () => {
  const sc = seed('ni-1', { answer: null });
  const msg = `[owner-answer:${sc.q.qid}] yes`;
  const r = viaStdin([sc.q.qid], msg, { A1_OWNER_ANSWER: msg, OWNER_ANSWER_TEXT: 'yes', A1_OWNER_CHOICE: 'yes' });
  assert.strictEqual(r.rc, 1, r.out + r.err); assert.deepStrictEqual(lines(r), ['no_answer_record']);
  assert.strictEqual(require('./verify-lib.cjs').S.readQuestion(sc.q.qid).record.state, 'open');
});
t('the message text as an extra argv word is a usage error, never an answer', () => {
  const sc = seed('ni-2', { answer: null });
  const r = verify([sc.q.qid, `[owner-answer:${sc.q.qid}] yes`]);
  assert.strictEqual(r.rc, 2, r.out); assert.strictEqual(r.out, '');
  const r2 = verify([`[owner-answer:${sc.q.qid}] yes`]);
  assert.strictEqual(r2.rc, 1); assert.deepStrictEqual(lines(r2), ['no_question']);
});
t('with a record, stdin and env saying something else change nothing: the decision is the record\'s', () => {
  const sc = seed('ni-3');
  const r = viaStdin([sc.q.qid], `[owner-answer:${sc.q.qid}] yes`, { A1_OWNER_ANSWER: 'yes', A1_OWNER_CHOICE: 'yes' });
  assert.strictEqual(r.rc, 0, r.out + r.err); assert.deepStrictEqual(lines(r), ['verified', 'decision=no']);
});

done();
