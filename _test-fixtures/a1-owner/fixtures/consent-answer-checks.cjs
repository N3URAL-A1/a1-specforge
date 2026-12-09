'use strict';
// consent-request class tests (spec 041, feature 051). Wave 0: tree copy in test mode. Wave 2 ("class schema"): the question record of
// class `consent-request`, its binding schema, the reason and source helpers, the store hook. Wave 4 adds Oskar's answer, the pinned
// delegation and the verify refusal. Expected values are literals written from the spec (FR-008, FR-009), not read from the code under test.
// Also run on mutated tree copies by cases/consent-answer.sh (mutant arms): a named test must then go red.
const { assert, t, done, scene, lib, path, fs } = require('./test-lib.cjs');
const crypto = require('crypto');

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
const KEYS = ['repo', 'phase', 'gate', 'doc', 'target_sha256', 'spec_size', 'question_hash', 'origin_sha256'];
const binding = (over) => ({
  repo: '/fixture/repo/.git', phase: 'p', gate: 'plan-review-xprov', doc: null, target_sha256: 'a'.repeat(64), spec_size: null, question_hash: 'b'.repeat(64), origin_sha256: 'c'.repeat(64), ...over,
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

done();
