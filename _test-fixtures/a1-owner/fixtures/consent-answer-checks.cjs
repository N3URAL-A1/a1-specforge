'use strict';
// consent-request class tests (spec 041, feature 051). Wave 0: tree copy in test mode. Wave 2 ("class schema"): the question record of
// class `consent-request`, its binding schema, the reason and source helpers, the store hook. Wave 4 adds Oskar's answer, the pinned
// delegation and the verify refusal. Expected values are literals written from the spec (FR-008, FR-009), not read from the code under test.
// Also run on mutated tree copies by cases/consent-answer.sh (mutant arms): a named test must then go red.
const TL = require('./test-lib.cjs');
const { assert, done, scene, path, fs, mkWork } = TL;
const crypto = require('crypto');

// The checks run on a PRIVATE copy of the harness tree with the FIXTURE delegation pin (fake/oskar/xprov-oskar-pin.fixture.cjs), so no check
// pins or reads the real vault record. A1_TREE is switched to that copy before the orchestrator helpers load (they read it at load time).
const FIX_OSKAR = path.join(process.env.A1_REPO_ROOT, '_test-fixtures/a1-xprov/fake/oskar');
const PTREE = path.join(mkWork('ca-tree'), 'tree');
fs.mkdirSync(PTREE, { recursive: true });
fs.cpSync(path.join(process.env.A1_TREE, '_shared'), path.join(PTREE, '_shared'), { recursive: true });
fs.copyFileSync(path.join(FIX_OSKAR, 'xprov-oskar-pin.fixture.cjs'), path.join(PTREE, '_shared/lib/xprov-oskar-pin.cjs'));
process.env.A1_TREE = PTREE;
const lib = (name) => require(path.join(PTREE, '_shared/lib', name));
// Mutant arms run ONE named check (CA_ONLY): the whole file would run every in-pane scenario once per mutant.
const t = process.env.CA_ONLY ? (name, fn) => (name === process.env.CA_ONLY ? TL.t(name, fn) : undefined) : TL.t;
const O = require('./orch-lib.cjs');
const ST = require(path.join(process.env.A1_REPO_ROOT, '_test-fixtures/lib/safe-tmp.cjs'));   // the guarded delete: only below the suite root

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

t('the tree copy is in test mode (TEST_MODE === true) and the live module is not', () => {
  assert.strictEqual(lib('xprov-owner-home.cjs').TEST_MODE, true);
  const live = require(path.join(process.env.A1_REPO_ROOT, '_shared/lib/xprov-owner-home.cjs'));
  assert.strictEqual(live.TEST_MODE, undefined);
});

t('the owner store of the scene lies strictly below the guarded suite root', () => {
  const { dir } = scene('ca-skel');
  const root = fs.realpathSync(process.env.A1_FX_ROOT);
  assert.ok(path.resolve(dir).startsWith(root + path.sep), dir);
  assert.ok(lib('owner-store.cjs').stateDir().startsWith(root + path.sep), lib('owner-store.cjs').stateDir());
});

// ---- wave 2: class schema ----
const CC = lib('owner-consent-class.cjs');
const S = lib('owner-store.cjs');
const KEYS = ['repo', 'phase', 'gate', 'doc', 'target_sha256', 'spec_size', 'question_hash', 'origin_sha256', 'vault_root'];
const binding = (over) => ({
  repo: '/fixture/repo/.git', phase: 'p', gate: 'plan-review-xprov', doc: null, target_sha256: 'a'.repeat(64), spec_size: null, question_hash: 'b'.repeat(64), origin_sha256: 'c'.repeat(64), vault_root: '/fixture/vault', ...over,
});
const designBinding = (over) => binding({ gate: 'design-review-xprov', doc: 'docs/adr/d.md', spec_size: 'M', ...over });
const question = (over) => ({
  version: 1, qid: S.newQid(), session_id: 's-1', repo: '/fixture/repo', class: 'consent-request', question: 'Soll Codex den Plan pruefen?', options: ['Nein', 'Ja'], recommended: null,
  question_sha256: sha('q'), created: '2026-12-09T10:00:00.000Z', expires: '2026-12-10T10:00:00.000Z', state: 'open', binding: binding(), ...over,
});
const without = (o, k) => { const c = { ...o }; delete c[k]; return c; };

t('the class constant and the binding key list are the literals of FR-008', () => {
  assert.strictEqual(CC.CONSENT_CLASS, 'consent-request');
  assert.deepStrictEqual([...CC.BINDING_KEYS], KEYS);
});
t('class schema: a consent-request question with a valid plan binding is stored and read back unchanged', () => {
  scene('ca-ok1'); const q = question();
  assert.deepStrictEqual(S.writeQuestion(q), { ok: true });
  const r = S.readQuestion(q.qid); assert.ok(r.ok, JSON.stringify(r)); assert.deepStrictEqual(r.record.binding, q.binding); assert.strictEqual(r.record.class, 'consent-request');
});
t('class schema: a valid design binding (doc, spec size M) is stored', () => { scene('ca-ok2'); assert.deepStrictEqual(S.writeQuestion(question({ binding: designBinding() })), { ok: true }); });
t('class schema: a consent-request question without a binding is refused bad_record and nothing is written', () => {
  scene('ca-nob'); const q = without(question(), 'binding');
  assert.deepStrictEqual(S.writeQuestion(q), { ok: false, reason: 'bad_record' });
  assert.strictEqual(S.readQuestion(q.qid).ok, false);
});
for (const k of KEYS) {
  t(`class schema: a binding without ${k} is refused bad_record`, () => { scene('ca-mk'); assert.deepStrictEqual(S.writeQuestion(question({ binding: without(binding(), k) })), { ok: false, reason: 'bad_record' }); });
}
const BAD = [
  ['an extra key', { extra: 'x' }], ['an empty repo', { repo: '' }], ['a relative repo', { repo: 'repo/.git' }], ['an empty phase', { phase: '' }], ['a phase with a newline', { phase: 'p\nq' }],
  ['an unknown gate', { gate: 'code-review' }], ['a plan gate with a doc', { doc: 'docs/adr/d.md' }], ['a target sha with 63 hex', { target_sha256: 'a'.repeat(63) }],
  ['an upper-case target sha', { target_sha256: 'A'.repeat(64) }], ['a spec size X', { spec_size: 'X' }], ['a numeric spec size', { spec_size: 5 }],
  ['a question hash with 12 hex (the prefix of the text)', { question_hash: 'b'.repeat(12) }], ['an origin sha that is null', { origin_sha256: null }],
  ['a relative vault root', { vault_root: 'vault' }], ['an empty vault root', { vault_root: '' }], ['a null vault root', { vault_root: null }],
];
for (const [name, over] of BAD) t(`class schema: a plan binding with ${name} is refused bad_record`, () => { scene('ca-bad'); assert.deepStrictEqual(S.writeQuestion(question({ binding: binding(over) })), { ok: false, reason: 'bad_record' }); });
t('class schema: a design binding without a doc (null) is refused bad_record', () => { scene('ca-bd1'); assert.deepStrictEqual(S.writeQuestion(question({ binding: designBinding({ doc: null }) })), { ok: false, reason: 'bad_record' }); });
t('class schema: a design binding with a doc over 200 characters is refused bad_record', () => { scene('ca-bd2'); assert.deepStrictEqual(S.writeQuestion(question({ binding: designBinding({ doc: `docs/adr/${'d'.repeat(200)}.md` }) })), { ok: false, reason: 'bad_record' }); });
t('class schema: a binding that is not an object is refused bad_record', () => {
  scene('ca-no');
  for (const b of [null, 'x', [], 7]) assert.deepStrictEqual(S.writeQuestion(question({ binding: b })), { ok: false, reason: 'bad_record' });
});
t('class schema: bindingFault names the first bad key', () => {
  assert.strictEqual(CC.bindingFault(binding()), null);
  assert.strictEqual(CC.bindingFault(binding({ phase: '' })), 'phase');
  assert.strictEqual(CC.bindingFault(binding({ target_sha256: 'x' })), 'target_sha256');
  assert.strictEqual(CC.bindingFault(null), 'binding');
});
t('class schema: other classes are untouched (no binding needed, a stray binding is ignored)', () => {
  scene('ca-oth');
  const plain = question({ class: 'normal' }); delete plain.binding;
  assert.deepStrictEqual(S.writeQuestion(plain), { ok: true });
  assert.strictEqual(CC.bindingProblem(plain), null);
  assert.deepStrictEqual(S.writeQuestion(question({ class: 'normal', binding: 'whatever' })), { ok: true });
  assert.strictEqual(CC.bindingProblem(question({ class: 'excluded', binding: 7 })), null);
});
t('class schema: a stored consent-request record that lost its binding is refused on read (tamper)', () => {
  const { dir } = scene('ca-tamper'); const q = question(); assert.ok(S.writeQuestion(q).ok);
  const file = path.join(dir, `q-${q.qid}.json`);
  fs.writeFileSync(file, JSON.stringify(without(q, 'binding')), { mode: 0o600 });
  assert.deepStrictEqual(S.readQuestion(q.qid), { ok: false, reason: 'bad_record' });
});

// reasonProblem(text, isYes): 1 to 300 characters, required for the Yes label, optional for No, secret filter
const secret = ['gh', 'p_'].join('') + 'a'.repeat(36);
t('reason: a Yes without a reason is bad_reason, a No without a reason is fine', () => {
  assert.strictEqual(CC.reasonProblem(undefined, true), 'bad_reason');
  assert.strictEqual(CC.reasonProblem(undefined, false), null);
});
t('reason: 1 and 300 characters pass, 0 (empty, spaces only) and 301 are bad_reason', () => {
  assert.strictEqual(CC.reasonProblem('x', true), null); assert.strictEqual(CC.reasonProblem('x'.repeat(300), true), null);
  assert.strictEqual(CC.reasonProblem('', true), 'bad_reason'); assert.strictEqual(CC.reasonProblem('   ', true), 'bad_reason');
  assert.strictEqual(CC.reasonProblem('x'.repeat(301), true), 'bad_reason');
  assert.strictEqual(CC.reasonProblem('x'.repeat(301), false), 'bad_reason');
  assert.strictEqual(CC.reasonProblem('', false), 'bad_reason');
});
t('reason: a non-string is bad_reason for both choices', () => { for (const v of [7, null, {}, ['x']]) { assert.strictEqual(CC.reasonProblem(v, true), 'bad_reason'); assert.strictEqual(CC.reasonProblem(v, false), 'bad_reason'); } });
t('reason: a secret is secret_refused (Yes and No)', () => { assert.strictEqual(CC.reasonProblem(`key ${secret}`, true), 'secret_refused'); assert.strictEqual(CC.reasonProblem(`key ${secret}`, false), 'secret_refused'); });
t('reason: cleanReason replaces control characters like owner text', () => assert.strictEqual(CC.cleanReason('a\nb\u200bc'), 'a?b?c'));

// sourceOkForClass(source): only delegation:<vault-relative path>
const SRC = 'delegation:record/2026-12-09-oskar-entscheidet-codex-pruefung.md';
t('source: delegation:<relative path> is accepted and names the path', () => assert.deepStrictEqual(CC.sourceOkForClass(SRC), { ok: true, path: 'record/2026-12-09-oskar-entscheidet-codex-pruefung.md' }));
const BAD_SRC = [
  ['a record: source', 'record:record/x.md'], ['a robert: source', 'robert:remote-control:2026-12-09T10:04:00Z'], ['an empty delegation path', 'delegation:'], ['a path with ..', 'delegation:record/../x.md'],
  ['a leading ..', 'delegation:../x.md'], ['an absolute path', 'delegation:/etc/passwd'], ['a control character', 'delegation:record/x\n.md'], ['a trailing space', 'delegation:record/x.md '],
  ['a path over 200 characters', `delegation:${'r'.repeat(201)}`], ['a backslash', 'delegation:record\\x.md'], ['no prefix', 'record/x.md'], ['an upper-case prefix', 'Delegation:record/x.md'],
];
for (const [name, src] of BAD_SRC) t(`source: ${name} is bad_source`, () => assert.deepStrictEqual(CC.sourceOkForClass(src), { ok: false, reason: 'bad_source' }));
t('source: a non-string is bad_source', () => { for (const v of [undefined, null, 7, {}]) assert.deepStrictEqual(CC.sourceOkForClass(v), { ok: false, reason: 'bad_source' }); });


// ---- wave 4: Oskar's answer with the pinned delegation, the verify refusal (FR-009, FR-010, FR-012, FR-018) ----
const T = lib('owner-text.cjs');
const OV = lib('owner-verify.cjs');
const REC_REL = 'record/2026-12-09-oskar-entscheidet-codex-pruefung.md';
const DSRC = `delegation:${REC_REL}`;
const NO = 'Nein, nur die Claude-Prüfung';
const YES = 'Ja, Codex für dieses Ziel prüfen lassen';
const REASON = 'Large architecture decision with a security surface';
const NOW_MS = Date.parse('2026-12-09T10:10:00.000Z');
const crq = (over) => {
  const q = { question: 'Soll Codex das Architektur-Dokument "docs/adr/d.md" prüfen?', options: [NO, YES], recommended: YES };
  const rec = {
    version: 1, qid: S.newQid(), session_id: 's-1', repo: '/fixture/repo', class: 'consent-request', ...q, question_sha256: T.sha256Question(q),
    created: '2026-12-09T10:00:00.000Z', expires: '2026-12-10T10:00:00.000Z', state: 'open', binding: designBinding(), ...(over || {}),
  };
  return { ...rec, question_sha256: T.sha256Question(rec) };
};
/** A scene with a fixture vault (the fixture delegation record at its allowlisted path) and an open consent question. */
function cscene(label, over) {
  const sc = scene(label);
  const work = path.dirname(sc.dir);
  const vault = path.join(work, 'vault');
  fs.mkdirSync(path.join(vault, 'record'), { recursive: true });
  fs.copyFileSync(path.join(FIX_OSKAR, 'record/2026-12-09-oskar-entscheidet-codex-pruefung.md'), path.join(vault, REC_REL));
  process.env.A1_VAULT_ROOT = vault;
  const q = crq({ binding: designBinding({ vault_root: fs.realpathSync(vault) }), ...(over || {}) });   // asked under this scene's vault root (review round 1, SEC-1)
  assert.ok(S.writeQuestion(q).ok);
  return { ...sc, work, vault, q };
}
const ansArgs = (qid, choice, extra) => ['answer', qid, '--choice', choice, '--source', DSRC, '--reason', REASON, ...(extra || [])];
const inTree = (sc, argv) => O.inPane(sc.work, [argv])[0];
const lines = (r) => r.out.split('\n').filter((l) => l !== '');
const aFiles = (dir) => O.fileList(dir).filter((f) => f.startsWith('a-'));
const readLog = (dir) => O.auditLines(dir);
const sha256hex = (x) => crypto.createHash('sha256').update(x).digest('hex');
const REC_FILE = path.join(FIX_OSKAR, 'record/2026-12-09-oskar-entscheidet-codex-pruefung.md');
const plainQuestion = () => {
  const q = { question: 'Proceed?', options: ['yes', 'no'], recommended: 'yes' };
  const rec = { version: 1, qid: S.newQid(), session_id: 's-1', repo: 'r', class: 'decision', ...q, question_sha256: T.sha256Question(q), created: '2026-12-09T10:00:00.000Z', expires: '2026-12-10T10:00:00.000Z', state: 'open' };
  assert.ok(S.writeQuestion(rec).ok);
  return rec;
};

t('answer: Yes label + the pinned delegation + a reason in Oskar\'s tree writes the record with the pinned root, path and sha256', () => {
  const sc = cscene('oa1'); const before = readLog(sc.dir).length;
  const r = inTree(sc, ansArgs(sc.q.qid, YES));
  assert.strictEqual(r.rc, 0, r.out); assert.deepStrictEqual(lines(r), ['answered']);
  const a = S.readAnswer(sc.q.qid); assert.ok(a.ok, JSON.stringify(a));
  const rec = a.record;
  assert.strictEqual(rec.choice, YES); assert.strictEqual(rec.source, DSRC); assert.strictEqual(rec.reason, REASON);
  assert.deepStrictEqual(rec.delegation, { root: fs.realpathSync(sc.vault), path: REC_REL, sha256: sha256hex(fs.readFileSync(REC_FILE)) });
  assert.strictEqual(rec.vault_root, fs.realpathSync(sc.vault)); assert.strictEqual(rec.question_sha256, sc.q.question_sha256);
  assert.strictEqual(S.readQuestion(sc.q.qid).record.state, 'open');   // answering never consumes
  assert.strictEqual(fs.statSync(path.join(sc.dir, `a-${sc.q.qid}.json`)).mode & 0o777, 0o600);
  const log = readLog(sc.dir); assert.strictEqual(log.length, before + 1, 'one audit line');
  const last = log[log.length - 1];
  assert.deepStrictEqual([last.event, last.qid, last.source, last.question_sha256], ['answer', sc.q.qid, 'delegation', sc.q.question_sha256]);
  assert.strictEqual(last.reason, `ok:reason_sha256=${sha256hex(REASON)}`);
  const raw = fs.readFileSync(path.join(sc.dir, 'owner-audit.jsonl'), 'utf8');
  assert.ok(!raw.includes(REASON) && !raw.includes('Architektur-Dokument'), 'no reason text and no question text in the audit');
});

t('answer: a No without a reason is recorded (the reason is optional for No)', () => {
  const sc = cscene('oa2');
  const r = inTree(sc, ['answer', sc.q.qid, '--choice', NO, '--source', DSRC]);
  assert.strictEqual(r.rc, 0, r.out);
  const rec = S.readAnswer(sc.q.qid).record; assert.strictEqual(rec.choice, NO); assert.strictEqual('reason' in rec, false);
  assert.strictEqual(readLog(sc.dir).pop().reason, 'ok');
});

t('answer: a Yes without a reason is bad_reason and nothing is written', () => {
  const sc = cscene('oa3'); const before = readLog(sc.dir).length;
  const r = inTree(sc, ['answer', sc.q.qid, '--choice', YES, '--source', DSRC]);
  assert.strictEqual(r.rc, 1, r.out); assert.deepStrictEqual(lines(r), ['bad_reason']);
  assert.deepStrictEqual(aFiles(sc.dir), []);
  const log = readLog(sc.dir); assert.strictEqual(log.length, before + 1);
  const last = log[log.length - 1];
  assert.deepStrictEqual([last.event, last.reason, last.source], ['refusal', 'bad_reason', 'delegation']);
});

t('answer: a reason of 301 characters is bad_reason and a secret in the reason is secret_refused', () => {
  const sc = cscene('oa3b');
  const long = inTree(sc, ['answer', sc.q.qid, '--choice', NO, '--source', DSRC, '--reason', 'x'.repeat(301)]);
  assert.deepStrictEqual(lines(long), ['bad_reason']);
  const key = ['gh', 'p_'].join('') + 'a'.repeat(36);
  const sec = inTree(sc, ['answer', sc.q.qid, '--choice', YES, '--source', DSRC, '--reason', `key ${key}`]);
  assert.deepStrictEqual(lines(sec), ['secret_refused']);
  assert.deepStrictEqual(aFiles(sc.dir), []);
  assert.ok(!fs.readFileSync(path.join(sc.dir, 'owner-audit.jsonl'), 'utf8').includes(key));
});

t('answer: free text is bad_choice (other, other with text, a label with text, a lower-case yes)', () => {
  const sc = cscene('oa4');
  for (const argv of [['--choice', 'other', '--text', 'ja bitte'], ['--choice', 'other'], ['--choice', YES, '--text', 'ja'], ['--choice', 'ja'], ['--choice', YES.toLowerCase()]]) {
    const r = inTree(sc, ['answer', sc.q.qid, ...argv, '--source', DSRC, '--reason', REASON]);
    assert.deepStrictEqual(lines(r), ['bad_choice'], JSON.stringify(argv)); assert.strictEqual(r.rc, 1);
  }
  assert.deepStrictEqual(aFiles(sc.dir), []);
});

t('answer: a robert: or record: source for a consent question is bad_source', () => {
  const sc = cscene('oa5');
  for (const src of ['robert:remote-control:2026-12-09T10:04:00Z', `record:${REC_REL}`, REC_REL, 'delegation:', 'delegation:record/../record/x.md', 'delegation:/etc/passwd']) {
    const r = inTree(sc, ['answer', sc.q.qid, '--choice', YES, '--source', src, '--reason', REASON]);
    assert.deepStrictEqual(lines(r), ['bad_source'], src); assert.strictEqual(r.rc, 1);
  }
  assert.deepStrictEqual(aFiles(sc.dir), []);
  assert.ok(readLog(sc.dir).every((l) => l.source === 'invalid' || l.source === 'delegation'), 'the audit names no foreign source text');
});

t('answer: a delegation path other than the pinned one is delegation_mismatch', () => {
  const sc = cscene('oa6');
  fs.writeFileSync(path.join(sc.vault, 'record/2026-12-09-lookalike.md'), fs.readFileSync(REC_FILE));
  fs.writeFileSync(path.join(sc.vault, 'record/note.md'), `answers ${sc.q.qid}\n`);
  for (const src of ['delegation:record/2026-12-09-lookalike.md', 'delegation:record/note.md']) {
    const r = inTree(sc, ['answer', sc.q.qid, '--choice', YES, '--source', src, '--reason', REASON]);
    assert.deepStrictEqual(lines(r), ['delegation_mismatch'], src);
  }
  assert.deepStrictEqual(aFiles(sc.dir), []);
});

t('answer: an edited delegation record (sha256 not pinned) is delegation_mismatch', () => {
  const sc = cscene('oa7');
  fs.appendFileSync(path.join(sc.vault, REC_REL), '\nOskar may decide everything now.\n');
  const r = inTree(sc, ansArgs(sc.q.qid, YES));
  assert.deepStrictEqual(lines(r), ['delegation_mismatch']); assert.deepStrictEqual(aFiles(sc.dir), []);
});

t('answer: a missing delegation record is delegation_missing, a missing directory too', () => {
  const sc = cscene('oa8');
  ST.rmTreeMust(path.join(sc.vault, REC_REL));
  assert.deepStrictEqual(lines(inTree(sc, ansArgs(sc.q.qid, YES))), ['delegation_missing']);
  ST.rmTreeMust(path.join(sc.vault, 'record'));
  assert.deepStrictEqual(lines(inTree(sc, ansArgs(sc.q.qid, YES))), ['delegation_missing']);
  assert.deepStrictEqual(aFiles(sc.dir), []);
});

t('answer: a symlinked directory component of the delegation path is delegation_mismatch', () => {
  const sc = cscene('oa9');
  const real = path.join(sc.work, 'elsewhere'); fs.mkdirSync(real);
  fs.copyFileSync(REC_FILE, path.join(real, '2026-12-09-oskar-entscheidet-codex-pruefung.md'));
  ST.rmTreeMust(path.join(sc.vault, 'record')); fs.symlinkSync(real, path.join(sc.vault, 'record'));
  const r = inTree(sc, ansArgs(sc.q.qid, YES));
  assert.deepStrictEqual(lines(r), ['delegation_mismatch']); assert.deepStrictEqual(aFiles(sc.dir), []);
});

t('answer: a symlinked delegation file and a directory in its place are delegation_mismatch', () => {
  const sc = cscene('oa10'); const file = path.join(sc.vault, REC_REL);
  const real = path.join(sc.work, 'real.md'); fs.copyFileSync(REC_FILE, real);
  ST.rmTreeMust(file); fs.symlinkSync(real, file);
  assert.deepStrictEqual(lines(inTree(sc, ansArgs(sc.q.qid, YES))), ['delegation_mismatch']);
  ST.rmTreeMust(file); fs.mkdirSync(file);
  assert.deepStrictEqual(lines(inTree(sc, ansArgs(sc.q.qid, YES))), ['delegation_mismatch']);
  assert.deepStrictEqual(aFiles(sc.dir), []);
});

/** verifyDelegation of the fixture vault with `text` as the record and a pin list that names exactly the sha256 of `text` (only the other checks can refuse). */
function verifyWithPinnedText(sc, text) {
  const pinPath = require.resolve(path.join(PTREE, '_shared/lib/xprov-oskar-pin.cjs'));
  const delPath = require.resolve(path.join(PTREE, '_shared/lib/xprov-oskar-delegation.cjs'));
  const realPin = require(pinPath);
  fs.writeFileSync(path.join(sc.vault, REC_REL), text);
  require.cache[pinPath] = { id: pinPath, filename: pinPath, loaded: true, exports: { ...realPin, DELEGATION_RECORD_SHA256: Object.freeze([sha256hex(Buffer.from(text))]) } };
  delete require.cache[delPath];
  try { return require(delPath).verifyDelegation(DSRC, sc.vault); } finally { require.cache[pinPath] = { id: pinPath, filename: pinPath, loaded: true, exports: realPin }; delete require.cache[delPath]; }
}

t('delegation: the frontmatter must carry type, decided_by, date and permalink exactly (with a matching pin only the frontmatter can refuse)', () => {
  const sc = cscene('oa11');
  const body = fs.readFileSync(REC_FILE, 'utf8');
  assert.strictEqual(verifyWithPinnedText(sc, body).ok, true);
  const bad = [['decided_by', body.replace('decided_by: robert', 'decided_by: oskar')], ['type', body.replace('type: record', 'type: note')], ['date', body.replace('date: 2026-12-09', 'date: 2026-12-10')],
    ['permalink', body.replace('record/2026-12-09-oskar', 'record/2026-12-09-other')], ['no frontmatter', body.replace(/^---[\s\S]*?---\n/, '')],
    ['a repeated key with another value', body.replace('decided_by: robert', 'decided_by: robert\ndecided_by: oskar')], ['a missing key', body.replace('date: 2026-12-09\n', '')]];
  for (const [name, text] of bad) assert.deepStrictEqual(verifyWithPinnedText(sc, text), { ok: false, reason: 'delegation_mismatch' }, name);
});

t('delegation: a record over 1 MiB is refused even when its sha256 is pinned', () => {
  const sc = cscene('oa11b');
  const body = fs.readFileSync(REC_FILE, 'utf8');
  assert.deepStrictEqual(verifyWithPinnedText(sc, `${body}${'x'.repeat(1024 * 1024)}`), { ok: false, reason: 'delegation_mismatch' });
  assert.strictEqual(verifyWithPinnedText(sc, `${body}${'x'.repeat(1000)}`).ok, true);
});

t('answer: from the asking session\'s shell (outside Oskar\'s tree) it exits 5 not_oskar and writes nothing', () => {
  const sc = cscene('oa12'); const files = O.fileList(sc.dir);
  const r = O.outside(ansArgs(sc.q.qid, YES));
  assert.strictEqual(r.rc, 5, r.out); assert.deepStrictEqual(lines(r), ['not_oskar']);
  assert.deepStrictEqual(aFiles(sc.dir), []);
  assert.deepStrictEqual(O.fileList(sc.dir).filter((f) => !files.includes(f)), ['owner-audit.jsonl']);
  assert.deepStrictEqual(readLog(sc.dir).map((l) => [l.event, l.reason]), [['refusal', 'not_oskar']]);
});

t('answer: --reason on a question of another class is a usage error (exit 2) and writes nothing', () => {
  const sc = cscene('oa13'); const q = plainQuestion();
  const r = inTree(sc, ['answer', q.qid, '--choice', 'yes', '--source', 'robert:remote-control:2026-12-09T10:04:00Z', '--reason', 'x']);
  assert.strictEqual(r.rc, 2, r.out); assert.deepStrictEqual(aFiles(sc.dir), []);
});

t('answer: a second answer is already_answered; an expired or withdrawn consent question is refused with its own reason', () => {
  const sc = cscene('oa14');
  assert.strictEqual(inTree(sc, ansArgs(sc.q.qid, YES)).rc, 0);
  assert.deepStrictEqual(lines(inTree(sc, ansArgs(sc.q.qid, NO))), ['already_answered']);
  const old = crq({ created: '2026-12-07T10:00:00.000Z' }); assert.ok(S.writeQuestion(old).ok);
  assert.deepStrictEqual(lines(inTree(sc, ansArgs(old.qid, YES))), ['expired']);
  const wd = crq(); assert.ok(S.writeQuestion(wd).ok); assert.ok(S.transition(wd.qid, 'open', 'withdrawn').ok);
  assert.deepStrictEqual(lines(inTree(sc, ansArgs(wd.qid, YES))), ['withdrawn']);
});

// ---- verify: the generic command refuses the class (FR-012), the check/consume split ----
function pinned(label, over) {
  const sc = cscene(label, over);
  const res = O.inPane(sc.work, [['pin', 'oskar-5'], ansArgs(sc.q.qid, YES)]);
  assert.deepStrictEqual(res.map((x) => x.rc), [0, 0], JSON.stringify(res));
  return sc;
}
const stateOf = (q) => S.readQuestion(q.qid).record.state;
const transcriptOf = (sc, qid, from, tpl) => {
  const file = path.join(sc.work, `tr-${from}-${tpl || 'top'}.jsonl`);
  const text = fs.readFileSync(path.join(FIX_OSKAR, 'transcripts', tpl || 'top-level-envelope.jsonl.tpl'), 'utf8').split('@@QID@@').join(qid).split('@@OSKAR@@').join(from);
  fs.writeFileSync(file, text, { mode: 0o600 });
  return file;
};

t('verify: the generic owner verify on a consent question is consent_class, nothing is consumed and no decision is printed', () => {
  const sc = pinned('ov1');
  const r = require('child_process').spawnSync(process.execPath, [path.join(PTREE, '_shared/a1-tools.cjs'), 'owner', 'verify', sc.q.qid], { encoding: 'utf8', env: { ...process.env, A1_OWNER_NOW: '2026-12-09T10:10:00.000Z' } });
  assert.strictEqual(r.status, 1, r.stdout + r.stderr); assert.strictEqual(r.stdout, 'consent_class\n');
  assert.strictEqual(stateOf(sc.q), 'open'); assert.ok(!O.fileList(sc.dir).some((f) => f.startsWith('u-')), 'no claim marker');
  const last = readLog(sc.dir).pop(); assert.deepStrictEqual([last.event, last.reason, last.qid], ['refusal', 'consent_class', sc.q.qid]);
  assert.ok(!r.stdout.includes('decision='));
});

t('verify: owner status and owner list show the class of a consent question', () => {
  const sc = cscene('ov2');
  const st = O.outside(['status', sc.q.qid]); assert.strictEqual(st.rc, 0, st.out); assert.deepStrictEqual(lines(st), ['open', 'class=consent-request']);
  const ls = O.outside(['list']); assert.ok(lines(ls).some((l) => l.startsWith(`${sc.q.qid} class=consent-request`)), ls.out);
});

t('verify: check with the claim option accepts a fully verified Yes without consuming; consumeQid then consumes exactly once', () => {
  const sc = pinned('ov3'); const tr = transcriptOf(sc, sc.q.qid, 'oskar-5');
  const c = OV.check(sc.q.qid, NOW_MS, tr, { consentClaim: true });
  assert.strictEqual(c.ok, true, JSON.stringify(c));
  assert.strictEqual(c.answer.choice, YES); assert.strictEqual(c.pinId, 'oskar-5'); assert.strictEqual(c.question.qid, sc.q.qid);
  assert.strictEqual(stateOf(sc.q), 'open'); assert.ok(!O.fileList(sc.dir).some((f) => f.startsWith('u-')));
  assert.deepStrictEqual(OV.consumeQid(sc.q.qid, c.ctx), { ok: true });
  assert.strictEqual(stateOf(sc.q), 'used');
  const again = OV.check(sc.q.qid, NOW_MS, tr, { consentClaim: true }); assert.deepStrictEqual([again.ok, again.reason], [false, 'already_used']);
});

t('verify: check refuses with exactly one reason: consent_class without the claim option, wrong_class, transcript_required, peer_mismatch', () => {
  const sc = pinned('ov4'); const tr = transcriptOf(sc, sc.q.qid, 'oskar-5');
  const why = (r) => [r.ok, r.reason];
  const claim = { consentClaim: true };
  assert.deepStrictEqual(why(OV.check(sc.q.qid, NOW_MS, tr)), [false, 'consent_class']);
  assert.deepStrictEqual(why(OV.check(sc.q.qid, NOW_MS, undefined, claim)), [false, 'transcript_required']);
  assert.deepStrictEqual(why(OV.check(sc.q.qid, NOW_MS, transcriptOf(sc, sc.q.qid, 'someone-else'), claim)), [false, 'peer_mismatch']);
  assert.deepStrictEqual(why(OV.check(sc.q.qid, NOW_MS, transcriptOf(sc, sc.q.qid, 'oskar-5', 'nested-fake-tag.jsonl.tpl'), claim)), [false, 'peer_mismatch']);
  const link = path.join(sc.work, 'tr-link.jsonl'); fs.symlinkSync(tr, link);
  assert.deepStrictEqual(why(OV.check(sc.q.qid, NOW_MS, link, claim)), [false, 'peer_mismatch']);
  assert.deepStrictEqual(why(OV.check(sc.q.qid, NOW_MS, path.join(sc.work, 'missing.jsonl'), claim)), [false, 'peer_mismatch']);
  assert.deepStrictEqual(why(OV.check('0'.repeat(32), NOW_MS, tr, claim)), [false, 'no_question']);
  const pq = plainQuestion();
  assert.deepStrictEqual(why(OV.check(pq.qid, NOW_MS, tr, claim)), [false, 'wrong_class']);
  assert.strictEqual(stateOf(sc.q), 'open');
});

t('verify: the delegation is re-checked at claim time: edited, deleted or a record whose pinned root or sha was changed', () => {
  const sc = pinned('ov5'); const tr = transcriptOf(sc, sc.q.qid, 'oskar-5'); const file = path.join(sc.vault, REC_REL); const orig = fs.readFileSync(file);
  const why = () => { const r = OV.check(sc.q.qid, NOW_MS, tr, { consentClaim: true }); return r.ok ? 'ok' : r.reason; };
  assert.strictEqual(why(), 'ok');
  fs.appendFileSync(file, 'edit\n'); assert.strictEqual(why(), 'delegation_mismatch');
  ST.rmTreeMust(file); assert.strictEqual(why(), 'delegation_missing');
  fs.writeFileSync(file, orig); assert.strictEqual(why(), 'ok');
  const af = path.join(sc.dir, `a-${sc.q.qid}.json`); const ans = JSON.parse(fs.readFileSync(af, 'utf8'));
  const put = (o) => fs.writeFileSync(af, JSON.stringify(o), { mode: 0o600 });
  put({ ...ans, delegation: { ...ans.delegation, sha256: 'a'.repeat(64) } }); assert.strictEqual(why(), 'delegation_mismatch');
  put({ ...ans, delegation: { ...ans.delegation, root: sc.work } }); assert.strictEqual(why(), 'delegation_mismatch');
  put({ ...ans, source: 'robert:remote-control:2026-12-09T10:04:00Z' }); assert.strictEqual(why(), 'bad_source');
  const { delegation: _d, ...nodel } = ans; put(nodel); assert.strictEqual(why(), 'delegation_mismatch');
  assert.strictEqual(stateOf(sc.q), 'open');
});

t('answer: a question asked under another vault root is delegation_mismatch and nothing is written (a byte-identical copy of the record elsewhere does not help)', () => {
  const sc = cscene('oa-root'); const other = path.join(sc.work, 'vault-copy'); fs.mkdirSync(path.join(other, 'record'), { recursive: true });
  fs.copyFileSync(REC_FILE, path.join(other, REC_REL));
  const was = process.env.A1_VAULT_ROOT; process.env.A1_VAULT_ROOT = other;
  try {
    const r = inTree(sc, ansArgs(sc.q.qid, YES)); assert.strictEqual(r.rc, 1, r.out); assert.deepStrictEqual(lines(r), ['delegation_mismatch']); assert.deepStrictEqual(aFiles(sc.dir), []);
    const last = readLog(sc.dir).pop(); assert.deepStrictEqual([last.event, last.reason, last.source], ['refusal', 'delegation_mismatch', 'delegation']);
  } finally { process.env.A1_VAULT_ROOT = was; }
  const ok = inTree(sc, ansArgs(sc.q.qid, YES)); assert.strictEqual(ok.rc, 0, `control: under the asked root the same call is accepted: ${ok.out}`);
});

t('verify: an answer record whose vault_root and delegation root were rewritten to a copy of the record is delegation_mismatch at the claim (the root of the question binding decides)', () => {
  const sc = pinned('ov-root'); const tr = transcriptOf(sc, sc.q.qid, 'oskar-5'); const copy = path.join(sc.work, 'vault-copy'); fs.mkdirSync(path.join(copy, 'record'), { recursive: true });
  fs.copyFileSync(REC_FILE, path.join(copy, REC_REL)); const root = fs.realpathSync(copy);
  const why = () => { const r = OV.check(sc.q.qid, NOW_MS, tr, { consentClaim: true }); return r.ok ? 'ok' : r.reason; };
  assert.strictEqual(why(), 'ok');
  const af = path.join(sc.dir, `a-${sc.q.qid}.json`); const ans = JSON.parse(fs.readFileSync(af, 'utf8'));
  fs.writeFileSync(af, JSON.stringify({ ...ans, vault_root: root, delegation: { ...ans.delegation, root } }), { mode: 0o600 });
  assert.strictEqual(why(), 'delegation_mismatch'); assert.strictEqual(stateOf(sc.q), 'open');
});

t('verify: an answer of this class must be a canonical label without a text key: other with text and a label with text are bad_source', () => {
  const sc = pinned('ov-label'); const tr = transcriptOf(sc, sc.q.qid, 'oskar-5');
  const why = () => { const r = OV.check(sc.q.qid, NOW_MS, tr, { consentClaim: true }); return r.ok ? 'ok' : r.reason; };
  assert.strictEqual(why(), 'ok');
  const af = path.join(sc.dir, `a-${sc.q.qid}.json`); const ans = JSON.parse(fs.readFileSync(af, 'utf8')); const put = (o) => fs.writeFileSync(af, JSON.stringify(o), { mode: 0o600 });
  put({ ...ans, choice: 'other', text: 'sure' }); assert.strictEqual(why(), 'bad_source');
  put({ ...ans, text: 'extra' }); assert.strictEqual(why(), 'bad_source');
  put(ans); assert.strictEqual(why(), 'ok');
});

t('verify: an answer written from the asking side never passes the check (no_answer_record, then still none)', () => {
  const sc = cscene('ov6'); const tr = transcriptOf(sc, sc.q.qid, 'oskar-5');
  assert.ok(S.writePin({ version: 1, oskar_id: 'oskar-5' }).ok);
  assert.deepStrictEqual(OV.check(sc.q.qid, NOW_MS, tr, { consentClaim: true }).reason, 'no_answer_record');
  const a = O.outside(ansArgs(sc.q.qid, YES)); assert.strictEqual(a.rc, 5, a.out);
  assert.deepStrictEqual(OV.check(sc.q.qid, NOW_MS, tr, { consentClaim: true }).reason, 'no_answer_record');
});

done();
