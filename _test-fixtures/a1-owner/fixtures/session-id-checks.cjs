'use strict';
// Session id of the asker (spec 042 FR-001, FR-002, FR-003, SC-001). One helper, `sessionIdOf(flag, env)` of owner-text.cjs, serves both
// writers of the question record: `owner ask` (CLI checks here) and `xprov consent oskar-ask` (part 56 of the a1-xprov suite).
// Order: first non-empty of --session, CLAUDE_CODE_SESSION_ID, CLAUDE_SESSION_ID, else `unknown`; a secret-looking chosen value is refused.
// The CLI runs as a child with an EXPLICIT environment (no CLAUDE_* of this session leaks in) against the tree copy A1_TREE, with the
// fake orchestrator pinned, so route=oskar and a record is written. Expectations are literals written from the FR text.
// SID_ONLY=<check name> runs that one check (mutant arms of cases/session-id.sh).
const { assert, done, scene, lib, fs, path } = require('./test-lib.cjs');
const TL = require('./test-lib.cjs');
const { execFileSync, spawnSync } = require('child_process');
const F = require('./followup-lib.cjs');

const t = process.env.SID_ONLY ? (name, fn) => (name === process.env.SID_ONLY ? TL.t(name, fn) : undefined) : TL.t;
const tree = process.env.A1_TREE;
const TOOLS = path.join(tree, '_shared', 'a1-tools.cjs');
const SOCK = process.env.A1_OWNER_TMUX_SOCKET;
const ROOT = process.env.A1_FX_ROOT;
const REPO_LIB = path.join(process.env.A1_REPO_ROOT, '_test-fixtures', 'a1-owner', 'fixtures');
const Q = ['--question', 'Which database?', '--option', 'Postgres', '--option', 'SQLite', '--recommended', 'Postgres'];

const S = scene('sid');
const home = path.join(path.dirname(S.dir), 'home');
fs.mkdirSync(home, { recursive: true });

function childEnv(extra) {
  const e = { PATH: process.env.PATH, HOME: home, TMPDIR: ROOT, A1_FX_ROOT: ROOT, A1_OWNER_STATE_DIR: S.dir, A1_OWNER_TMUX_SOCKET: SOCK, A1_HOST_ID: 'aiserver', ...extra };
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  return e;
}

let pinned = false;
function ensurePin() {
  if (pinned) return;
  execFileSync(process.execPath, [path.join(REPO_LIB, 'pin-fixture.cjs'), tree, SOCK], { env: childEnv({}), stdio: 'ignore' });
  pinned = true;
}
const qFiles = () => (fs.existsSync(S.dir) ? fs.readdirSync(S.dir).filter((n) => /^q-[0-9a-f]{32}\.json$/.test(n)).sort() : []);

/** Runs `owner ask` once; { rc, out, err, records: [new records] }. */
function ask(flagArgs, extraEnv) {
  ensurePin();
  const before = qFiles();
  const r = spawnSync(process.execPath, [TOOLS, 'owner', 'ask', ...Q, ...flagArgs], { encoding: 'utf8', env: childEnv(extraEnv), stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
  const records = qFiles().filter((n) => !before.includes(n)).map((n) => JSON.parse(fs.readFileSync(path.join(S.dir, n), 'utf8')));
  return { rc: r.status, out: r.stdout || '', err: r.stderr || '', records };
}
function expectSession(flagArgs, extraEnv, want) {
  const r = ask(flagArgs, extraEnv);
  assert.strictEqual(r.rc, 0, `rc ${r.rc} out ${r.out} err ${r.err.slice(0, 200)}`);
  assert.strictEqual(r.records.length, 1, 'one record');
  assert.strictEqual(r.records[0].session_id, want);
}
const auditText = () => { const f = path.join(S.dir, 'owner-audit.jsonl'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; };
function expectRefused(flagArgs, extraEnv) {
  ensurePin();
  const auditBefore = auditText();
  const r = ask(flagArgs, extraEnv);
  assert.strictEqual(auditText(), auditBefore, 'no audit line either');
  assert.strictEqual(r.rc, 2, `rc ${r.rc} out ${r.out}`);
  assert.strictEqual(r.records.length, 0, 'nothing written');
  assert.ok(!r.out.includes(F.secretLike()) && !r.err.includes(F.secretLike()), 'the secret is never echoed');
}

// ---- the helper itself: the real exported function, real inputs ----
const helper = () => lib('owner-text.cjs').sessionIdOf;
t('helper: --session wins over both env names', () => assert.deepStrictEqual(helper()('flag-id', { CLAUDE_CODE_SESSION_ID: 'code-id', CLAUDE_SESSION_ID: 'legacy-id' }), { ok: true, value: 'flag-id' }));
t('helper: CLAUDE_CODE_SESSION_ID wins over CLAUDE_SESSION_ID when both are set and differ', () => assert.deepStrictEqual(helper()(undefined, { CLAUDE_CODE_SESSION_ID: 'code-id', CLAUDE_SESSION_ID: 'legacy-id' }), { ok: true, value: 'code-id' }));
t('helper: CLAUDE_SESSION_ID is the legacy fallback', () => assert.deepStrictEqual(helper()(undefined, { CLAUDE_SESSION_ID: 'legacy-id' }), { ok: true, value: 'legacy-id' }));
t('helper: empty and whitespace-only values are skipped, each in its slot', () => {
  assert.deepStrictEqual(helper()('', { CLAUDE_CODE_SESSION_ID: '   ', CLAUDE_SESSION_ID: 'legacy-id' }), { ok: true, value: 'legacy-id' });
  assert.deepStrictEqual(helper()('\t ', { CLAUDE_CODE_SESSION_ID: '', CLAUDE_SESSION_ID: '\n' }), { ok: true, value: 'unknown' });
});
t('helper: nothing set is the literal unknown', () => assert.deepStrictEqual(helper()(undefined, {}), { ok: true, value: 'unknown' }));
t('helper: a secret-looking value is refused for the flag and for each env name, without echoing it', () => {
  const s = F.secretLike();
  for (const [flag, env] of [[s, {}], [undefined, { CLAUDE_CODE_SESSION_ID: s }], [undefined, { CLAUDE_SESSION_ID: s }]]) {
    const r = helper()(flag, env);
    assert.strictEqual(r.ok, false);
    assert.ok(typeof r.reason === 'string' && !r.reason.includes(s), JSON.stringify(r));
  }
});
t('helper: the input env object is never mutated and the value is cleaned and clipped', () => {
  const env = Object.freeze({ CLAUDE_CODE_SESSION_ID: `a\nb${'x'.repeat(400)}` });
  const r = helper()(undefined, env);
  assert.strictEqual(r.ok, true);
  assert.ok(!r.value.includes('\n') && r.value.length <= 300, r.value);
});

// ---- owner ask, through the CLI (FR-001, FR-003) ----
t('ask: only CLAUDE_CODE_SESSION_ID set -> the record carries it', () => expectSession([], { CLAUDE_CODE_SESSION_ID: 'real-session-1' }, 'real-session-1'));
t('ask: --session wins over both env names', () => expectSession(['--session', 'from-flag'], { CLAUDE_CODE_SESSION_ID: 'code-id', CLAUDE_SESSION_ID: 'legacy-id' }, 'from-flag'));
t('ask: both env names set and different -> CLAUDE_CODE_SESSION_ID wins', () => expectSession([], { CLAUDE_CODE_SESSION_ID: 'code-id', CLAUDE_SESSION_ID: 'legacy-id' }, 'code-id'));
t('ask: only the legacy CLAUDE_SESSION_ID set -> the record carries it', () => expectSession([], { CLAUDE_SESSION_ID: 'legacy-id' }, 'legacy-id'));
t('ask: an empty or whitespace-only CLAUDE_CODE_SESSION_ID is skipped', () => {
  expectSession([], { CLAUDE_CODE_SESSION_ID: '', CLAUDE_SESSION_ID: 'legacy-id' }, 'legacy-id');
  expectSession([], { CLAUDE_CODE_SESSION_ID: '   ', CLAUDE_SESSION_ID: 'legacy-id' }, 'legacy-id');
});
t('ask: an empty --session is skipped in favour of the env', () => expectSession(['--session', ' '], { CLAUDE_CODE_SESSION_ID: 'code-id' }, 'code-id'));
t('ask: with nothing set the record carries unknown', () => expectSession([], {}, 'unknown'));
t('ask: all values empty -> unknown', () => expectSession(['--session', ''], { CLAUDE_CODE_SESSION_ID: '', CLAUDE_SESSION_ID: ' ' }, 'unknown'));
t('ask: an over-long session id is clipped by cleanText (300 characters)', () => {
  const r = ask([], { CLAUDE_CODE_SESSION_ID: 'x'.repeat(500) });
  assert.strictEqual(r.rc, 0, r.out);
  assert.ok(r.records[0].session_id.length <= 300 && r.records[0].session_id.startsWith('xxxx'), String(r.records[0].session_id.length));
});
t('ask: a secret-looking --session exits 2 and writes nothing', () => expectRefused(['--session', F.secretLike()], {}));
t('ask: a secret-looking CLAUDE_CODE_SESSION_ID exits 2 and writes nothing', () => expectRefused([], { CLAUDE_CODE_SESSION_ID: F.secretLike() }));
t('ask: a secret-looking legacy CLAUDE_SESSION_ID (nothing else set) exits 2 and writes nothing', () => expectRefused([], { CLAUDE_SESSION_ID: F.secretLike() }));

// SC-001: the corpus. Every input that carries an id yields a record with exactly that id; zero `unknown` records.
t('SC-001 corpus: 12 inputs that carry an id give 0 unknown records', () => {
  const uuid = '3f2a9c1e-7b64-4d0e-9a55-0c1d2e3f4a5b';
  const corpus = [
    { args: [], env: { CLAUDE_CODE_SESSION_ID: uuid }, want: uuid },
    { args: [], env: { CLAUDE_CODE_SESSION_ID: 'sess_01JyXg5vvaLeLKSCwDGASE4A' }, want: 'sess_01JyXg5vvaLeLKSCwDGASE4A' },
    { args: [], env: { CLAUDE_CODE_SESSION_ID: 'a.b-c_d:e' }, want: 'a.b-c_d:e' },
    { args: [], env: { CLAUDE_SESSION_ID: uuid }, want: uuid },
    { args: ['--session', uuid], env: {}, want: uuid },
    { args: ['--session', uuid], env: { CLAUDE_CODE_SESSION_ID: 'other' }, want: uuid },
    { args: [], env: { CLAUDE_CODE_SESSION_ID: uuid, CLAUDE_SESSION_ID: 'old' }, want: uuid },
    { args: [], env: { CLAUDE_CODE_SESSION_ID: '', CLAUDE_SESSION_ID: uuid }, want: uuid },
    { args: [], env: { CLAUDE_CODE_SESSION_ID: '  ', CLAUDE_SESSION_ID: uuid }, want: uuid },
    { args: ['--session', ''], env: { CLAUDE_CODE_SESSION_ID: uuid }, want: uuid },
    { args: [], env: { CLAUDE_CODE_SESSION_ID: 'ÄÖÜ-ünï' }, want: 'ÄÖÜ-ünï' },
    { args: [], env: { CLAUDE_CODE_SESSION_ID: '1' }, want: '1' },
  ];
  assert.ok(corpus.length >= 12);
  const got = corpus.map((c) => { const r = ask(c.args, c.env); assert.strictEqual(r.rc, 0, r.out + r.err); return r.records[0].session_id; });
  assert.deepStrictEqual(got, corpus.map((c) => c.want));
  assert.strictEqual(got.filter((s) => s === 'unknown').length, 0);
});

// ---- FR-002: one copy of the order ----
t('grep control: the env names appear in owner-text.cjs only, in neither writer', () => {
  const read = (f) => fs.readFileSync(path.join(tree, '_shared', 'lib', f), 'utf8');
  assert.ok(/CLAUDE_CODE_SESSION_ID/.test(read('owner-text.cjs')), 'the helper names the variable');
  for (const f of ['owner-ask.cjs', 'xprov-consent-oskar.cjs']) {
    assert.ok(!/CLAUDE_(CODE_)?SESSION_ID/.test(read(f)), `${f} holds a second copy of the order`);
    assert.ok(/sessionIdOf/.test(read(f)), `${f} does not call the shared helper`);
  }
});

done();
