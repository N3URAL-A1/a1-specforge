'use strict';
// owner-store unit tests (spec 040 FR-002, wave 1): real exported functions, real files, real library objects.
const crypto = require('crypto');
const os = require('os');
const { assert, t, done, scene, lib, modeOf, requireGraph, fs, path } = require('./test-lib.cjs');
const { execFileSync } = require('child_process');

const S = lib('owner-store.cjs');
const newQid = () => crypto.randomBytes(16).toString('hex');
const question = (over) => ({
  version: 1, qid: newQid(), session_id: 'sess-1', repo: '/home/rob/claude-projects/some-repo', class: 'decision',
  question: 'Proceed with plan A?', options: ['yes', 'no'], recommended: 'yes', question_sha256: 'a'.repeat(64),
  created: '2026-12-09T10:00:00.000Z', expires: '2026-12-09T11:00:00.000Z', state: 'open', ...over,
});
const answer = (qid, over) => ({ version: 1, qid, question_sha256: 'a'.repeat(64), choice: 'yes', source: 'record:/x', written: '2026-12-09T10:05:00.000Z', ...over });
const files = (dir) => fs.readdirSync(dir).sort();
const withEuid = (delta, fn) => {
  const orig = process.geteuid;
  process.geteuid = () => orig.call(process) + delta;
  try { return fn(); } finally { process.geteuid = orig; }
};

const withEuidSeq = (deltas, fn) => {
  // The store asks for the effective uid once for the directory check, then once for the file check (the test seam
  // that separates the two checks without needing root to chown a file).
  const orig = process.geteuid; let n = 0;
  process.geteuid = () => orig.call(process) + (deltas[Math.min(n++, deltas.length - 1)]);
  try { return fn(); } finally { process.geteuid = orig; }
};

// ---- state dir resolution (D-1) ----
t('stateDir default is <owner home>/.a1-owner when no override is set', () => {
  delete process.env.A1_OWNER_STATE_DIR;
  assert.strictEqual(S.stateDir(), path.join(process.env.HOME, '.a1-owner'));
});
t('stateDir honours A1_OWNER_STATE_DIR in test mode strictly below A1_FX_ROOT', () => {
  const { dir } = scene('sd-override');
  assert.strictEqual(S.stateDir(), dir);
});
t('stateDir refuses an override outside the sandbox even in test mode', () => {
  process.env.A1_OWNER_STATE_DIR = path.join(os.userInfo().homedir, '.a1-owner-elsewhere');
  assert.throws(() => S.stateDir(), (e) => e.reason === 'state_dir_outside_sandbox');
  process.env.A1_OWNER_STATE_DIR = `${process.env.A1_FX_ROOT}/../escape`;
  assert.throws(() => S.stateDir(), (e) => e.reason === 'state_dir_outside_sandbox');
});
t('stateDir refuses when A1_FX_ROOT is unset, equals the state dir, is unsafe, or a symlink leads out of the root', () => {
  const { work, dir } = scene('sd-root');
  const root = process.env.A1_FX_ROOT;
  const refuses = (why) => assert.throws(() => S.stateDir(), (e) => e.reason === 'state_dir_outside_sandbox', why);
  try {
    delete process.env.A1_FX_ROOT; process.env.A1_OWNER_STATE_DIR = dir; refuses('root unset');
    process.env.A1_FX_ROOT = root; process.env.A1_OWNER_STATE_DIR = root; refuses('dir equals root');
    process.env.A1_OWNER_STATE_DIR = path.dirname(root); refuses('dir is the parent of the root');
    process.env.A1_OWNER_STATE_DIR = '/var/tmp/a1-owner-not-below-the-root/state'; refuses('dir outside root');
    const escape = path.join(work, 'link-out'); fs.symlinkSync('/var/tmp', escape);
    process.env.A1_OWNER_STATE_DIR = path.join(escape, 'state'); refuses('symlink out of root');
    for (const bad of [path.join(work, 'not-a-root'), path.join(work, 'a1-fx-root.nomarker')]) {
      fs.mkdirSync(bad); process.env.A1_FX_ROOT = bad; process.env.A1_OWNER_STATE_DIR = path.join(bad, 'state'); refuses(`unsafe root ${path.basename(bad)}`);
    }
    const plain = path.join(work, 'plainroot'); fs.mkdirSync(plain);
    fs.writeFileSync(path.join(plain, '.a1-fx-root'), `pid=1\nroot=${fs.realpathSync(plain)}\n`);
    process.env.A1_FX_ROOT = plain; process.env.A1_OWNER_STATE_DIR = path.join(plain, 'state'); refuses('valid marker but root not named a1-fx-root.*');
    const wrong = path.join(work, 'a1-fx-root.wrongmarker'); fs.mkdirSync(wrong);
    fs.writeFileSync(path.join(wrong, '.a1-fx-root'), `pid=1\nroot=${root}\n`);
    process.env.A1_FX_ROOT = wrong; process.env.A1_OWNER_STATE_DIR = path.join(wrong, 'state'); refuses('marker names another root');
    process.env.A1_FX_ROOT = '/'; process.env.A1_OWNER_STATE_DIR = '/state'; refuses('root is /');
    process.env.A1_FX_ROOT = os.userInfo().homedir; process.env.A1_OWNER_STATE_DIR = path.join(os.userInfo().homedir, '.a1-owner'); refuses('root is the passwd home');
  } finally { process.env.A1_FX_ROOT = root; }
});
t('production module: env variables alone never switch test mode or redirect the state dir', () => {
  const { dir } = scene('sd-prod');
  const prod = require(path.join(process.env.A1_REPO_ROOT, '_shared/lib/owner-store.cjs'));
  const saved = { m: process.env.A1_OWNER_TEST_MODE, tm: process.env.A1_TEST_MODE };
  process.env.A1_OWNER_TEST_MODE = '1'; process.env.A1_TEST_MODE = '1';
  try {
    assert.notStrictEqual(dir, '');
    assert.strictEqual(prod.stateDir(), path.join(os.userInfo().homedir, '.a1-owner'));
  } finally {
    for (const [k, v] of [['A1_OWNER_TEST_MODE', saved.m], ['A1_TEST_MODE', saved.tm]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});
t('stateDir() creates nothing', () => {
  const { dir } = scene('sd-pure');
  S.stateDir();
  assert.strictEqual(fs.existsSync(dir), false);
});

// ---- write / read ----
t('writeQuestion stores the FR-002 record 0600 in a 0700 dir; readQuestion returns an equal new object', () => {
  const { dir } = scene('wq');
  const rec = question();
  const w = S.writeQuestion(rec);
  assert.strictEqual(w.ok, true, JSON.stringify(w));
  assert.strictEqual(modeOf(dir), 0o700);
  const names = files(dir);
  assert.strictEqual(names.length, 1, `unexpected files ${names}`);
  assert.strictEqual(modeOf(path.join(dir, names[0])), 0o600);
  const r = S.readQuestion(rec.qid);
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.record, rec);
  assert.notStrictEqual(r.record, rec);
  for (const f of ['version', 'qid', 'session_id', 'repo', 'class', 'question', 'options', 'recommended', 'question_sha256', 'created', 'expires', 'state']) assert.ok(f in r.record, f);
});
t('newQid is 128-bit random hex', () => {
  const a = S.newQid(); const b = S.newQid();
  assert.match(a, /^[0-9a-f]{32}$/); assert.notStrictEqual(a, b);
});
t('writeQuestion does not mutate a frozen input and refuses a second write of the same qid', () => {
  scene('wq2');
  const rec = Object.freeze(question({ options: Object.freeze(['a', 'b']) }));
  assert.strictEqual(S.writeQuestion(rec).ok, true);
  const again = S.writeQuestion(rec);
  assert.deepStrictEqual(again, { ok: false, reason: 'exists' });
});
t('readQuestion of a missing or malformed qid gives not_found / bad_qid', () => {
  scene('rq-missing');
  assert.deepStrictEqual(S.readQuestion(newQid()), { ok: false, reason: 'not_found' });
  for (const bad of ['../x', 'abc', '', null, undefined, 'A'.repeat(32), `${newQid()}/..`]) assert.deepStrictEqual(S.readQuestion(bad), { ok: false, reason: 'bad_qid' }, String(bad));
});
t('writeQuestion refuses records with a missing field, bad qid, bad state or wrong types (bad_record)', () => {
  const { dir } = scene('wq-bad');
  const cases = [question({ qid: 'nope' }), question({ state: 'weird' }), question({ options: 'yes' }), question({ question_sha256: 'zz' }), question({ version: 2 }), (() => { const r = question(); delete r.expires; return r; })(), null, 'x'];
  for (const c of cases) {
    const r = S.writeQuestion(c);
    assert.strictEqual(r.ok, false); assert.ok(['bad_record', 'bad_qid'].includes(r.reason), r.reason);
  }
  assert.strictEqual(fs.existsSync(dir) ? files(dir).length : 0, 0);
});
t('writeQuestion leaves no temp files behind and the dir holds only record files', () => {
  const { dir } = scene('wq-clean');
  for (let i = 0; i < 5; i++) S.writeQuestion(question());
  for (const n of files(dir)) assert.match(n, /^q-[0-9a-f]{32}\.json$/, n);
});
t('an oversized store file is refused (bad_record)', () => {
  const { dir } = scene('big');
  const rec = question(); S.writeQuestion(rec);
  fs.writeFileSync(path.join(dir, `q-${rec.qid}.json`), JSON.stringify({ pad: 'x'.repeat(200000) }), { mode: 0o600 });
  assert.deepStrictEqual(S.readQuestion(rec.qid), { ok: false, reason: 'bad_record' });
});
t('a corrupt JSON file is refused (bad_record)', () => {
  const { dir } = scene('corrupt');
  const rec = question(); S.writeQuestion(rec);
  fs.writeFileSync(path.join(dir, `q-${rec.qid}.json`), '{not json', { mode: 0o600 });
  assert.deepStrictEqual(S.readQuestion(rec.qid), { ok: false, reason: 'bad_record' });
});

// ---- store_unsafe (T9) ----
t('a symlink in place of a question file is refused and its target is never read', () => {
  const { work, dir } = scene('symlink');
  const rec = question(); S.writeQuestion(rec);
  const target = path.join(work, 'elsewhere.json');
  fs.writeFileSync(target, JSON.stringify(rec), { mode: 0o600 });
  const p = path.join(dir, `q-${rec.qid}.json`);
  fs.unlinkSync(p); fs.symlinkSync(target, p);
  assert.deepStrictEqual(S.readQuestion(rec.qid), { ok: false, reason: 'store_unsafe' });
  const w = S.writeAnswer(answer(rec.qid)); assert.strictEqual(w.ok, true);
  const ap = path.join(dir, `a-${rec.qid}.json`);
  const atarget = path.join(work, 'a-elsewhere.json');
  fs.renameSync(ap, atarget); fs.symlinkSync(atarget, ap);
  assert.deepStrictEqual(S.readAnswer(rec.qid), { ok: false, reason: 'store_unsafe' });
});
t('a dangling symlink at a record path blocks a write (store_unsafe), nothing is created through it', () => {
  const { work, dir } = scene('dangling');
  S.writeQuestion(question());
  const rec = question();
  const target = path.join(work, 'created-through-link');
  fs.symlinkSync(target, path.join(dir, `q-${rec.qid}.json`));
  const w = S.writeQuestion(rec);
  assert.strictEqual(w.ok, false);
  assert.strictEqual(fs.existsSync(target), false);
});
t('a record file with mode 0644 or 0660 or 0400 is refused (store_unsafe)', () => {
  const { dir } = scene('mode');
  for (const mode of [0o644, 0o660, 0o666, 0o400, 0o640]) {
    const rec = question(); S.writeQuestion(rec);
    fs.chmodSync(path.join(dir, `q-${rec.qid}.json`), mode);
    assert.deepStrictEqual(S.readQuestion(rec.qid), { ok: false, reason: 'store_unsafe' }, mode.toString(8));
  }
});
t('a record file owned by another uid is refused (store_unsafe)', () => {
  scene('uid');
  const rec = question(); S.writeQuestion(rec);
  withEuid(1, () => assert.deepStrictEqual(S.readQuestion(rec.qid), { ok: false, reason: 'store_unsafe' }));
  // dir check passes (own uid), file check sees a foreign owner; and the reverse
  withEuidSeq([0, 1], () => assert.deepStrictEqual(S.readQuestion(rec.qid), { ok: false, reason: 'store_unsafe' }));
  withEuidSeq([1, 0], () => assert.deepStrictEqual(S.readQuestion(rec.qid), { ok: false, reason: 'store_unsafe' }));
  assert.strictEqual(S.readQuestion(rec.qid).ok, true);
});
t('a state dir owned by another uid, with a wrong mode, or a symlink is refused on write and read', () => {
  const { work, dir } = scene('dir-unsafe');
  const rec = question(); assert.strictEqual(S.writeQuestion(rec).ok, true);
  withEuid(1, () => { assert.strictEqual(S.writeQuestion(question()).reason, 'store_unsafe'); assert.strictEqual(S.readQuestion(rec.qid).reason, 'store_unsafe'); });
  fs.chmodSync(dir, 0o755);
  assert.strictEqual(S.writeQuestion(question()).reason, 'store_unsafe');
  assert.strictEqual(S.readQuestion(rec.qid).reason, 'store_unsafe');
  fs.chmodSync(dir, 0o700);
  const real = path.join(work, 'real-state'); fs.renameSync(dir, real); fs.symlinkSync(real, dir);
  assert.strictEqual(S.writeQuestion(question()).reason, 'store_unsafe');
  assert.strictEqual(S.readQuestion(rec.qid).reason, 'store_unsafe');
  assert.strictEqual(files(real).length, 1);
});
t('a hard-linked record file is refused (store_unsafe)', () => {
  const { work, dir } = scene('hardlink');
  const rec = question(); S.writeQuestion(rec);
  fs.linkSync(path.join(dir, `q-${rec.qid}.json`), path.join(work, 'second-name'));
  assert.deepStrictEqual(S.readQuestion(rec.qid), { ok: false, reason: 'store_unsafe' });
});
t('a FIFO or directory at a record path is refused (store_unsafe) without blocking', () => {
  const { dir } = scene('fifo');
  S.writeQuestion(question());
  const rec = question();
  const fifo = path.join(dir, `q-${rec.qid}.json`);
  execFileSync('mkfifo', [fifo]);
  try { assert.strictEqual(S.readQuestion(rec.qid).reason, 'store_unsafe'); } finally { fs.unlinkSync(fifo); }
  const rec2 = question(); fs.mkdirSync(path.join(dir, `q-${rec2.qid}.json`), { mode: 0o700 });
  assert.strictEqual(S.readQuestion(rec2.qid).reason, 'store_unsafe');
});

// ---- transition ----
t('transition open -> used is atomic, returns a new record and leaves the input object untouched', () => {
  const { dir } = scene('trans');
  const rec = question(); S.writeQuestion(rec);
  const before = S.readQuestion(rec.qid).record;
  const r = S.transition(rec.qid, 'open', 'used');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.record.state, 'used'); assert.strictEqual(before.state, 'open');
  assert.strictEqual(S.readQuestion(rec.qid).record.state, 'used');
  assert.strictEqual(modeOf(path.join(dir, `q-${rec.qid}.json`)), 0o600);
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), [`q-${rec.qid}.json`, `u-${rec.qid}`]);   // the record and the claim marker, no temp or lock leftovers
});
t('transition refuses a wrong from-state (state_mismatch), unknown states (bad_state) and unknown qids (not_found)', () => {
  scene('trans2');
  const rec = question(); S.writeQuestion(rec);
  assert.deepStrictEqual(S.transition(rec.qid, 'withdrawn', 'used'), { ok: false, reason: 'state_mismatch' });
  assert.strictEqual(S.transition(rec.qid, 'open', 'weird').reason, 'bad_state');
  assert.strictEqual(S.transition(rec.qid, 'open', 'used').ok, true);
  assert.deepStrictEqual(S.transition(rec.qid, 'open', 'used'), { ok: false, reason: 'state_mismatch' });
  assert.deepStrictEqual(S.transition(newQid(), 'open', 'used'), { ok: false, reason: 'not_found' });
});
t('transition on an unsafe file refuses (store_unsafe) and changes nothing', () => {
  const { dir } = scene('trans3');
  const rec = question(); S.writeQuestion(rec);
  fs.chmodSync(path.join(dir, `q-${rec.qid}.json`), 0o644);
  assert.strictEqual(S.transition(rec.qid, 'open', 'used').reason, 'store_unsafe');
  fs.chmodSync(path.join(dir, `q-${rec.qid}.json`), 0o600);
  assert.strictEqual(S.readQuestion(rec.qid).record.state, 'open');
});
t('six parallel processes transition the same question: exactly one wins', () => {
  const { dir } = scene('race');
  const rec = question(); S.writeQuestion(rec);
  const mod = path.join(process.env.A1_TREE, '_shared/lib/owner-store.cjs');
  const child = `node -e "const S=require(process.argv[1]);const r=S.transition(process.argv[2],'open','used');console.log(JSON.stringify({ok:r.ok,reason:r.reason||null}))" '${mod}' ${rec.qid}`;
  const out = execFileSync('bash', ['-c', `for i in 1 2 3 4 5 6; do ${child} & done; wait`], { env: { ...process.env, A1_OWNER_STATE_DIR: dir }, encoding: 'utf8' });
  const rs = out.trim().split('\n').map((l) => JSON.parse(l));
  assert.strictEqual(rs.length, 6);
  assert.strictEqual(rs.filter((r) => r.ok).length, 1, out);
  for (const r of rs.filter((x) => !x.ok)) assert.ok(['state_mismatch', 'busy'].includes(r.reason), r.reason);
  assert.strictEqual(S.readQuestion(rec.qid).record.state, 'used');
  assert.ok(!files(dir).some((n) => n.endsWith('.lock') || n.endsWith('.tmp')), files(dir).join(','));
});

t('m1: a held claim marker is never stolen, however old; an open question answers busy (retryable), a closed one state_mismatch', () => {
  const { dir } = scene('claim');
  const rec = question(); S.writeQuestion(rec);
  const marker = path.join(dir, `u-${rec.qid}`);
  fs.writeFileSync(marker, '99999', { mode: 0o600 });
  const old = new Date(Date.now() - 24 * 3600 * 1000);
  fs.utimesSync(marker, old, old);
  assert.deepStrictEqual(S.transition(rec.qid, 'open', 'used'), { ok: false, reason: 'busy' });
  assert.deepStrictEqual(S.transition(rec.qid, 'open', 'withdrawn'), { ok: false, reason: 'busy' });
  assert.ok(fs.existsSync(marker), 'a foreign marker was dropped');
  assert.strictEqual(fs.readFileSync(marker, 'utf8'), '99999');
  assert.strictEqual(S.readQuestion(rec.qid).record.state, 'open');
  // the question is closed by another route while the marker stays: not busy, but state_mismatch
  const closed = question({ state: 'used' }); S.writeQuestion(closed);
  fs.writeFileSync(path.join(dir, `u-${closed.qid}`), '1', { mode: 0o600 });
  assert.deepStrictEqual(S.transition(closed.qid, 'open', 'used'), { ok: false, reason: 'state_mismatch' });
});
t('m1: a transition that changes nothing removes its OWN marker; a marker that is a symlink is never followed or removed', () => {
  const { dir, work } = scene('claim2');
  const rec = question(); S.writeQuestion(rec);
  fs.chmodSync(path.join(dir, `q-${rec.qid}.json`), 0o644);
  assert.strictEqual(S.transition(rec.qid, 'open', 'used').reason, 'store_unsafe');
  assert.ok(!fs.existsSync(path.join(dir, `u-${rec.qid}`)), 'the failed transition left its marker');
  const rec2 = question(); S.writeQuestion(rec2);
  const target = path.join(work, 'elsewhere'); fs.writeFileSync(target, 'keep', { mode: 0o600 });
  fs.symlinkSync(target, path.join(dir, `u-${rec2.qid}`));
  assert.strictEqual(S.transition(rec2.qid, 'open', 'used').reason, 'busy');
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'keep');
  assert.ok(fs.lstatSync(path.join(dir, `u-${rec2.qid}`)).isSymbolicLink());
});
t('round 3: a failed write of the claim marker (after the exclusive open) removes the marker; the question stays open and a later transition works', () => {
  const { dir } = scene('claimfail');
  const rec = question(); S.writeQuestion(rec);
  const real = fs.writeSync; let hit = 0;
  fs.writeSync = (...a) => { hit += 1; if (hit === 1) throw Object.assign(new Error('injected ENOSPC'), { code: 'ENOSPC' }); return real(...a); };
  let r;
  try { r = S.transition(rec.qid, 'open', 'used'); } finally { fs.writeSync = real; }
  assert.strictEqual(hit >= 1, true, 'the injected failure never fired');
  assert.deepStrictEqual(r, { ok: false, reason: 'store_unsafe' });
  assert.ok(!fs.existsSync(path.join(dir, `u-${rec.qid}`)), 'the failed claim left its marker');
  assert.strictEqual(S.readQuestion(rec.qid).record.state, 'open');
  assert.strictEqual(S.transition(rec.qid, 'open', 'used').ok, true);
});
t('m1: a failed non-exclusive write (pin.json is a directory) leaks no temp file', () => {
  const { dir } = scene('tmpleak');
  S.writeQuestion(question());
  fs.mkdirSync(path.join(dir, 'pin.json'), { mode: 0o700 });
  assert.strictEqual(S.writePin({ version: 1, oskar_id: 'x' }).ok, false);
  assert.deepStrictEqual(files(dir).filter((n) => n.endsWith('.tmp')), []);
});

// ---- answer and pin ----
t('writeAnswer / readAnswer round trip 0600, one answer per qid, validation', () => {
  const { dir } = scene('ans');
  const qid = newQid();
  assert.deepStrictEqual(S.readAnswer(qid), { ok: false, reason: 'not_found' });
  const a = answer(qid);
  assert.strictEqual(S.writeAnswer(a).ok, true);
  assert.strictEqual(modeOf(path.join(dir, `a-${qid}.json`)), 0o600);
  assert.deepStrictEqual(S.readAnswer(qid).record, a);
  assert.deepStrictEqual(S.writeAnswer(a), { ok: false, reason: 'exists' });
  assert.strictEqual(S.writeAnswer(answer(newQid(), { question_sha256: 'short' })).reason, 'bad_record');
  assert.strictEqual(S.writeAnswer(answer('bad')).reason, 'bad_qid');
});
t('writePin / readPin round trip 0600; a second pin replaces the first; missing pin is not_found', () => {
  const { dir } = scene('pin');
  assert.deepStrictEqual(S.readPin(), { ok: false, reason: 'not_found' });
  assert.strictEqual(S.writePin({ version: 1, oskar_id: 'abc', written: 'x' }).ok, true);
  assert.strictEqual(modeOf(path.join(dir, 'pin.json')), 0o600);
  assert.strictEqual(S.readPin().record.oskar_id, 'abc');
  assert.strictEqual(S.writePin({ version: 1, oskar_id: 'def', written: 'y' }).ok, true);
  assert.strictEqual(S.readPin().record.oskar_id, 'def');
  assert.strictEqual(S.writePin(null).reason, 'bad_record');
  fs.chmodSync(path.join(dir, 'pin.json'), 0o644);
  assert.strictEqual(S.readPin().reason, 'store_unsafe');
});

// ---- require graph ----
t('owner-store loads no network module and no child_process', () => {
  const g = requireGraph(path.join(process.env.A1_TREE, '_shared/lib/owner-store.cjs'));
  for (const bad of ['child_process', 'net', 'http', 'https', 'http2', 'tls', 'dns', 'dgram']) assert.ok(!g.includes(bad), `${bad} in ${g}`);
});

// ---- xprov snapshot scope / Vodafone path (edge case) ----
t('a record with a Vodafone repo path stays in the state dir; the xprov snapshot file list does not contain it', () => {
  const { work, dir } = scene('snap');
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const repo = path.join(work, 'vodafone-repo'); fs.mkdirSync(repo);
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { env, encoding: 'utf8' });
  git('init', '-q', '-b', 'main'); fs.writeFileSync(path.join(repo, 'README.md'), 'hello\n'); git('add', 'README.md'); git('commit', '-q', '-m', 'init');
  const rec = question({ repo: '/home/rob/claude-projects/vodafone-ran-planning', class: 'decision' });
  assert.strictEqual(S.writeQuestion(rec).ok, true);
  assert.ok(files(dir).length === 1);
  const SN = lib('xprov-snapshot.cjs');
  const scanned = SN.scanTrackedFiles(repo);
  assert.ok(!scanned.error, scanned.error);
  assert.deepStrictEqual(scanned.tracked, ['README.md']);
  assert.ok(!path.resolve(dir).startsWith(`${fs.realpathSync(repo)}${path.sep}`), 'state dir lies inside the reviewed repo');
  assert.strictEqual(fs.readFileSync(path.join(dir, `q-${rec.qid}.json`), 'utf8').includes('vodafone-ran-planning'), true);
  const SC = lib('xprov-scope.cjs');
  const relState = path.relative(repo, path.join(dir, `q-${rec.qid}.json`));
  assert.ok(relState.startsWith('..'), 'state file is not repo-relative');
  const cls = SC.classifyPaths([relState]);
  assert.ok(cls && (cls.security_surface === true || (cls.matched && cls.matched.length >= 1)), 'an outside path must classify as unclassifiable (guarded), never as in-scope docs');
});
t('a state dir inside a git work tree is refused (store_unsafe) and nothing is written there', () => {
  const { work } = scene('snap-inside');
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const repo = path.join(work, 'home-repo'); fs.mkdirSync(repo);
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { env, encoding: 'utf8' });
  git('init', '-q', '-b', 'main'); fs.writeFileSync(path.join(repo, 'README.md'), 'hello\n'); git('add', 'README.md'); git('commit', '-q', '-m', 'init');
  const inside = path.join(repo, '.a1-owner');
  process.env.A1_OWNER_STATE_DIR = inside;
  const rec = question();
  assert.deepStrictEqual(S.writeQuestion(rec), { ok: false, reason: 'store_unsafe' });
  assert.deepStrictEqual(S.readQuestion(rec.qid), { ok: false, reason: 'store_unsafe' });
  assert.strictEqual(S.transition(rec.qid, 'open', 'used').reason, 'store_unsafe');
  assert.strictEqual(fs.existsSync(inside), false);
  assert.deepStrictEqual(lib('xprov-snapshot.cjs').scanTrackedFiles(repo).tracked, ['README.md']);
  // a nested path below the repo and a worktree-style `.git` FILE count too
  const wt = path.join(work, 'wt'); fs.mkdirSync(wt); fs.writeFileSync(path.join(wt, '.git'), 'gitdir: /nowhere\n');
  process.env.A1_OWNER_STATE_DIR = path.join(wt, 'deep', 'er', 'state');
  assert.strictEqual(S.writeQuestion(question()).reason, 'store_unsafe');
  assert.strictEqual(fs.existsSync(path.join(wt, 'deep')), false);
});

// ---- a1-fix a1-owner-flaky (2026-12-12): two races that made `pr merge-check` end new_flaky ----
// (1) a loser opens the old record, the winner replaces it by rename, fstat of the old inode says nlink 0 (not an attack: a replace).
// (2) a loser gave up after 250 ms with busy while the winner was still inside its claim (slow fsync under load).
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Runs fn with fs.fstatSync wrapped; `wrap(real, args)` returns the stat to hand back. Always restores. */
const withFstat = (wrap, fn) => {
  const real = fs.fstatSync;
  fs.fstatSync = (...a) => wrap(real, a);
  try { return fn(); } finally { fs.fstatSync = real; }
};
const replaceBeforeFstat = (dir, file, next) => {
  let swapped = false;
  return (real, a) => {
    const probe = real(...a);
    if (swapped || !probe.isFile()) return probe;
    swapped = true;
    const tmp = path.join(dir, '.swap.tmp');
    fs.writeFileSync(tmp, `${JSON.stringify(next)}\n`, { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, file);
    return real(...a);   // the SAME fd, now an unlinked inode: nlink 0
  };
};
t('flaky 1: a record replaced between open and fstat (nlink 0) is read again and returns the new record, not store_unsafe', () => {
  const { dir } = scene('replaced1');
  const rec = question(); S.writeQuestion(rec);
  const file = path.join(dir, `q-${rec.qid}.json`);
  const r = withFstat(replaceBeforeFstat(dir, file, { ...rec, state: 'used' }), () => S.readQuestion(rec.qid));
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.strictEqual(r.record.state, 'used');
});
t('flaky 1: a record that keeps reporting nlink 0 is refused (store_unsafe) after a bounded number of reads', () => {
  const { dir } = scene('replaced2');
  const rec = question(); S.writeQuestion(rec);
  let fileStats = 0;
  const r = withFstat((real, a) => {
    const st = real(...a);
    if (!st.isFile()) return st;
    fileStats += 1;
    return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { nlink: 0 });
  }, () => S.readQuestion(rec.qid));
  assert.strictEqual(r.reason, 'store_unsafe');
  assert.ok(fileStats >= 2 && fileStats <= 8, `the read must retry, but only a few times (${fileStats} stats)`);
  assert.ok(fs.existsSync(path.join(dir, `q-${rec.qid}.json`)));
});
t('flaky 1: a hard-linked record (nlink 2) is still refused at once, without a retry', () => {
  const { dir } = scene('hardlink1');
  const rec = question(); S.writeQuestion(rec);
  fs.linkSync(path.join(dir, `q-${rec.qid}.json`), path.join(dir, 'second-name'));
  let fileStats = 0;
  const r = withFstat((real, a) => { const st = real(...a); if (st.isFile()) fileStats += 1; return st; }, () => S.readQuestion(rec.qid));
  assert.strictEqual(r.reason, 'store_unsafe');
  assert.strictEqual(fileStats, 1, 'a real unsafe property must not be retried');
});
const slowWinner = (work, dir, qid, delayMs) => {
  const preload = path.join(work, 'slow-fsync.cjs');
  fs.writeFileSync(preload, `const fs=require('fs');const real=fs.fsyncSync;fs.fsyncSync=function(fd){Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,${delayMs});return real.call(fs,fd);};\n`);
  const { spawn } = require('child_process');
  const mod = path.join(process.env.A1_TREE, '_shared/lib/owner-store.cjs');
  const c = spawn(process.execPath, ['-e', "const S=require(process.argv[1]);const r=S.transition(process.argv[2],'open','used');console.log(JSON.stringify(r.ok))", mod, qid],
    { env: { ...process.env, A1_OWNER_STATE_DIR: dir, NODE_OPTIONS: `--require ${preload}${process.env.NODE_OPTIONS ? ` ${process.env.NODE_OPTIONS}` : ''}` }, stdio: 'ignore' });
  const marker = path.join(dir, `u-${qid}`);
  for (let i = 0; i < 400 && !fs.existsSync(marker); i++) sleepSync(25);
  if (!fs.existsSync(marker)) { c.kill(); assert.fail('the slow winner never took its claim'); }
  return c;   // the event loop never runs inside these synchronous tests: the winner is judged by the stored state, not by its output
};
t('flaky 2: a loser waits for a winner that is slow inside its claim (live owner) and answers state_mismatch, never busy', () => {
  const { work, dir } = scene('slowwin');
  const rec = question(); S.writeQuestion(rec);
  const w = slowWinner(work, dir, rec.qid, 600);   // the winner sleeps 600 ms inside its fsync, holding the claim
  try {
    assert.deepStrictEqual(S.transition(rec.qid, 'open', 'used'), { ok: false, reason: 'state_mismatch' });
    assert.strictEqual(S.readQuestion(rec.qid).record.state, 'used');
  } finally { w.kill(); }
});
t('flaky 2: a claim marker of a dead owner answers busy at once (no waiting for nobody)', () => {
  const { dir } = scene('deadowner');
  const rec = question(); S.writeQuestion(rec);
  fs.writeFileSync(path.join(dir, `u-${rec.qid}`), '4194305', { mode: 0o600 });   // above pid_max: no such process
  const t0 = Date.now();
  assert.deepStrictEqual(S.transition(rec.qid, 'open', 'used'), { ok: false, reason: 'busy' });
  assert.ok(Date.now() - t0 < 1000, `waited ${Date.now() - t0} ms for a dead owner`);
  assert.strictEqual(S.readQuestion(rec.qid).record.state, 'open');
});
t('flaky 2: a live owner that never finishes (or an empty marker) costs at most a bounded wait, then busy; the marker stays', () => {
  const { dir } = scene('hungowner');
  for (const content of [String(process.pid), '']) {
    const rec = question(); S.writeQuestion(rec);
    const marker = path.join(dir, `u-${rec.qid}`);
    fs.writeFileSync(marker, content, { mode: 0o600 });
    const t0 = Date.now();
    assert.deepStrictEqual(S.transition(rec.qid, 'open', 'used'), { ok: false, reason: 'busy' });
    const waited = Date.now() - t0;
    assert.ok(waited >= 1500 && waited < 4500, `waited ${waited} ms (a live owner is waited for about 2 s, never longer)`);
    assert.ok(fs.existsSync(marker), 'the foreign marker was removed');
    assert.strictEqual(S.readQuestion(rec.qid).record.state, 'open');
  }
});
t('flaky 2: an owner that finished and exited between the loser\'s two looks still gives state_mismatch (owner sampled before the read)', () => {
  const { dir } = scene('finished');
  const rec = question(); S.writeQuestion(rec);
  const file = path.join(dir, `q-${rec.qid}.json`);
  fs.writeFileSync(path.join(dir, `u-${rec.qid}`), '4194305', { mode: 0o600 });   // the owner is already gone ...
  const realKill = process.kill; let seen = 0;
  process.kill = (pid, sig) => {   // ... and its record is written the moment the loser asks whether it lives
    seen += 1;
    const tmp = path.join(dir, '.done.tmp');
    fs.writeFileSync(tmp, `${JSON.stringify({ ...rec, state: 'used' })}\n`, { mode: 0o600 });
    fs.chmodSync(tmp, 0o600); fs.renameSync(tmp, file);
    return realKill.call(process, pid, sig);
  };
  let r;
  try { r = S.transition(rec.qid, 'open', 'used'); } finally { process.kill = realKill; }
  assert.strictEqual(seen, 1);
  assert.deepStrictEqual(r, { ok: false, reason: 'state_mismatch' });
});
t('flaky 2: a claim marker that is a symlink, unreadable (not as root), a FIFO, not a number, 0, or beyond int32 answers busy at once and stays untouched', () => {
  const { work, dir } = scene('oddmarkers');
  const makers = {
    symlink: (m) => { const tgt = path.join(work, 'tgt'); fs.writeFileSync(tgt, String(process.pid), { mode: 0o600 }); fs.symlinkSync(tgt, m); },
    unreadable: (m) => { fs.writeFileSync(m, String(process.pid), { mode: 0o600 }); fs.chmodSync(m, 0); },
    fifo: (m) => execFileSync('mkfifo', [m]),
    text: (m) => fs.writeFileSync(m, 'abc', { mode: 0o600 }),
    huge: (m) => fs.writeFileSync(m, '99999999999', { mode: 0o600 }),   // 11 digits: refused by the pid pattern
    int32: (m) => fs.writeFileSync(m, '4294967297', { mode: 0o600 }),   // 10 digits: process.kill throws, counts as dead
    zero: (m) => fs.writeFileSync(m, '0', { mode: 0o600 }),
  };
  for (const [name, make] of Object.entries(makers)) {
    const rec = question(); S.writeQuestion(rec);
    const marker = path.join(dir, `u-${rec.qid}`);
    make(marker);
    try {
      const t0 = process.hrtime.bigint();
      assert.deepStrictEqual(S.transition(rec.qid, 'open', 'used'), { ok: false, reason: 'busy' }, name);
      const ms = Number((process.hrtime.bigint() - t0) / 1000000n);
      assert.ok(ms < 1500, `${name}: waited ${ms} ms for no owner`);
      assert.ok(fs.lstatSync(marker), `${name}: the foreign marker was removed`);
      assert.strictEqual(S.readQuestion(rec.qid).record.state, 'open', name);
    } finally {   // also when an assert fails: a FIFO left behind would block the sandbox cleanup for ever
      if (name === 'unreadable') fs.chmodSync(marker, 0o600);
      if (name === 'fifo') fs.unlinkSync(marker);
    }
  }
});

// ---- 057-store-putfile-link-window: the exclusive writer never shows a record with nlink 2 ----
// A link()-based exclusive write left the record AND its temp name for a moment (nlink 2): a reader in that window got store_unsafe.
// The writer now publishes by rename (nlink 1 from the first moment the name exists). The seam observes the record the instant a
// link or rename call has returned, which is the earliest a reader can see it.
const observeNlinks = (fn) => {
  const seen = [];
  const wrap = (name) => {
    const real = fs[name];
    fs[name] = (...a) => {
      const r = real(...a);
      const dest = String(a[a.length - 1]);
      if (/\/[qa]-[0-9a-f]+\.json$/.test(dest)) { try { seen.push(fs.lstatSync(dest).nlink); } catch (_e) { seen.push(-1); } }
      return r;
    };
    return () => { fs[name] = real; };
  };
  const undo = [wrap('linkSync'), wrap('renameSync')];
  try { fn(); } finally { undo.forEach((u) => u()); }
  return seen;
};
t('057: an exclusive record write shows nlink 1 at the first moment the record exists (question and answer)', () => {
  scene('p57-nlink');
  const q = question(); const a = answer(q.qid);
  const seen = observeNlinks(() => { assert.deepStrictEqual(S.writeQuestion(q), { ok: true }); assert.deepStrictEqual(S.writeAnswer(a), { ok: true }); });
  assert.ok(seen.length >= 2, `the seam saw ${seen.length} publishing calls`);
  assert.deepStrictEqual(seen.filter((n) => n !== 1), [], `nlink values seen at publish: ${seen.join(',')}`);
});
t('057: after an exclusive write the directory holds the record only (no temp name, no gate marker)', () => {
  const { dir } = scene('p57-clean');
  const q = question(); S.writeQuestion(q);
  assert.deepStrictEqual(files(dir), [`q-${q.qid}.json`]);
});
t('057: a second exclusive write is refused with exists, the first record stays byte for byte, and nothing is left behind', () => {
  const { dir } = scene('p57-second');
  const q = question(); S.writeQuestion(q);
  const before = fs.readFileSync(path.join(dir, `q-${q.qid}.json`), 'utf8');
  assert.deepStrictEqual(S.writeQuestion({ ...q, question: 'Other?' }), { ok: false, reason: 'exists' });
  assert.strictEqual(fs.readFileSync(path.join(dir, `q-${q.qid}.json`), 'utf8'), before);
  assert.deepStrictEqual(files(dir), [`q-${q.qid}.json`]);
});
t('057: a gate marker of a dead writer answers busy (retryable, fail closed) and is never removed by a bystander', () => {
  const { dir } = scene('p57-dead');
  const q = question(); const marker = path.join(dir, `w-q-${q.qid}.json`);
  S.ensureStateDir(); fs.writeFileSync(marker, '4294967297', { mode: 0o600 });
  assert.deepStrictEqual(S.writeQuestion(q), { ok: false, reason: 'busy' });
  assert.ok(fs.lstatSync(marker));
  assert.ok(!fs.existsSync(path.join(dir, `q-${q.qid}.json`)));
});
t('057: a gate held by a live writer: the record already there answers exists at once, no record answers busy after the bounded wait', () => {
  const { dir } = scene('p57-live');
  const q = question(); const marker = path.join(dir, `w-q-${q.qid}.json`);
  S.ensureStateDir(); fs.writeFileSync(marker, String(process.pid), { mode: 0o600 });   // our own pid: a live owner
  const t0 = process.hrtime.bigint();
  assert.deepStrictEqual(S.writeQuestion(q), { ok: false, reason: 'busy' });
  const ms = Number((process.hrtime.bigint() - t0) / 1000000n);
  assert.ok(ms >= 1500 && ms < 6000, `waited ${ms} ms for a live owner`);
  fs.writeFileSync(path.join(dir, `q-${q.qid}.json`), `${JSON.stringify(q)}\n`, { mode: 0o600 });
  assert.deepStrictEqual(S.writeQuestion(q), { ok: false, reason: 'exists' });
  assert.ok(fs.lstatSync(marker), 'the live writer\'s gate was removed by a bystander');
});

// ---- backlog 3: our own inode is checked at the record after the rename ----
t('backlog 3: a record replaced right after our rename (a rename-writer that ignored the gate) is not reported as written', () => {
  const { dir } = scene('b3-replaced');
  const q = question(); const final = path.join(dir, `q-${q.qid}.json`);
  const real = fs.renameSync;
  fs.renameSync = (a, b) => { real(a, b); if (b === final) { const other = `${b}.other`; fs.writeFileSync(other, '{"x":1}\n', { mode: 0o600 }); real(other, b); } };
  let r; try { r = S.writeQuestion(q); } finally { fs.renameSync = real; }
  assert.deepStrictEqual(r, { ok: false, reason: 'store_unsafe', published: true });
});
t('backlog 3: a link made to our record right after the rename (nlink 2) is not reported as written', () => {
  const { dir } = scene('b3-link');
  const q = question(); const final = path.join(dir, `q-${q.qid}.json`);
  const real = fs.renameSync;
  fs.renameSync = (a, b) => { real(a, b); if (b === final) fs.linkSync(b, `${b}.extra`); };
  let r; try { r = S.writeQuestion(q); } finally { fs.renameSync = real; }
  assert.deepStrictEqual(r, { ok: false, reason: 'store_unsafe', published: true });
});
t('backlog 3: the ordinary exclusive and replacing writes still succeed (control)', () => {
  scene('b3-ok');
  const q = question();
  assert.deepStrictEqual(S.writeQuestion(q), { ok: true });
  assert.deepStrictEqual(S.writePin({ version: 1, id: 'oskar-1', pane_pid: 1, written: '2026-12-09T10:00:00.000Z' }), { ok: true });
  assert.deepStrictEqual(S.transition(q.qid, 'open', 'withdrawn').ok, true);
});
t('backlog 3: a failed identity check after a transition reports the failure but keeps the claim (the state did change)', () => {
  const { dir } = scene('b3-trans');
  const q = question(); assert.deepStrictEqual(S.writeQuestion(q), { ok: true });
  const final = path.join(dir, `q-${q.qid}.json`); const real = fs.renameSync;
  fs.renameSync = (a, b) => { real(a, b); if (b === final) fs.linkSync(b, `${b}.extra`); };
  let r; try { r = S.transition(q.qid, 'open', 'withdrawn'); } finally { fs.renameSync = real; }
  assert.strictEqual(r.ok, false); assert.strictEqual(r.reason, 'store_unsafe');
  assert.ok(fs.existsSync(path.join(dir, `u-${q.qid}`)) || fs.existsSync(path.join(dir, `u-${q.qid}.json`)), 'the claim marker of a published transition was removed');
});

done();
