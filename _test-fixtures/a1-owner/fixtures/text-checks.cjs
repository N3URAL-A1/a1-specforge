'use strict';
// owner-text unit tests (spec 040 FR-017, wave 1): real exported functions against the real xprov secret filter.
const { assert, t, done, lib, requireGraph, path } = require('./test-lib.cjs');

const T = lib('owner-text.cjs');
const XQ = lib('xprov-consent-question.cjs'); // only the TEST compares against it; owner-text must not load it

const CORPUS = [
  'plain text', 'line1\nline2', 'cr\r\nlf', 'tab\there', 'nul\u0000byte', 'esc\u001b[31mred', 'del\u007fx', 'c1\u0085\u009fx', 'ls\u2028ps\u2029x',
  'zwsp\u200bx', 'bidi\u202eevil\u202c', 'bom\ufeffx', 'soft\u00adhyphen', 'tag\u{E0041}x', 'joiner\u200dx', 'emoji \u{1F600} ok', 'umlaut äöü ß', '\u061cmark',
];

t('cleanText replaces control, line-break and format characters with ? exactly like xprov-consent-question clean', () => {
  for (const s of CORPUS) assert.strictEqual(T.cleanText(s), XQ.clean(s), JSON.stringify(s));
  assert.strictEqual(T.cleanText('a\nb\u200bc'), 'a?b?c');
  assert.ok(!/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(T.cleanText(CORPUS.join(''))));
});
t('cleanText clips to 300 characters with an ellipsis, like xprov (VALUE_MAX_CHARS)', () => {
  assert.strictEqual(XQ.VALUE_MAX_CHARS, 300);
  assert.strictEqual(T.MAX_TEXT_CHARS, 300);
  const exact = 'x'.repeat(300); assert.strictEqual(T.cleanText(exact), exact);
  const long = 'y'.repeat(301); const c = T.cleanText(long);
  assert.strictEqual(c.length, 300); assert.ok(c.endsWith('…')); assert.strictEqual(c, XQ.clean(long));
  assert.strictEqual(T.cleanText('z'.repeat(5000)).length, 300);
});
t('cleanText of null, undefined and non-strings never throws', () => {
  assert.strictEqual(T.cleanText(null), ''); assert.strictEqual(T.cleanText(undefined), '');
  assert.strictEqual(T.cleanText(42), '42'); assert.strictEqual(typeof T.cleanText({}), 'string');
});

const rec = (over) => ({ question: 'Proceed with plan A?', options: ['yes', 'no'], recommended: 'yes', ...over });
t('sha256Question is a 64-hex hash over the cleaned question, options and recommended', () => {
  const h = T.sha256Question(rec());
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.strictEqual(T.sha256Question(rec()), h);
  assert.notStrictEqual(T.sha256Question(rec({ question: 'Proceed with plan B?' })), h);
  assert.notStrictEqual(T.sha256Question(rec({ options: ['yes', 'maybe'] })), h);
  assert.notStrictEqual(T.sha256Question(rec({ options: ['no', 'yes'] })), h);
  assert.notStrictEqual(T.sha256Question(rec({ recommended: 'no' })), h);
});
t('sha256Question is stable under cleaning (control characters hash like their replacement) and ignores other fields', () => {
  assert.strictEqual(T.sha256Question(rec({ question: 'a\nb' })), T.sha256Question(rec({ question: 'a?b' })));
  assert.strictEqual(T.sha256Question(rec({ qid: 'x'.repeat(32), created: 'now', session_id: 's' })), T.sha256Question(rec()));
  assert.strictEqual(T.sha256Question(rec({ recommended: undefined })), T.sha256Question(rec({ recommended: null })));
});
t('sha256Question has no ambiguity between option lists', () => {
  assert.notStrictEqual(T.sha256Question(rec({ options: ['a,b'] })), T.sha256Question(rec({ options: ['a', 'b'] })));
  assert.notStrictEqual(T.sha256Question(rec({ question: 'q', options: ['x'], recommended: 'y' })), T.sha256Question(rec({ question: 'q', options: ['x', 'y'], recommended: null })));
});
t('sha256Question does not mutate its input (frozen record, frozen options)', () => {
  const r = Object.freeze({ question: 'q\n', options: Object.freeze(['a\n']), recommended: 'a\n' });
  T.sha256Question(r);
  assert.strictEqual(r.question, 'q\n'); assert.deepStrictEqual([...r.options], ['a\n']);
});
t('sha256Question tolerates a missing options list', () => {
  assert.match(T.sha256Question({ question: 'q' }), /^[0-9a-f]{64}$/);
});

const SECRETS = {
  private_key_header: '-----BEGIN RSA PRIVATE KEY-----',
  aws_access_key_id: 'AKIA' + 'ABCDEFGHIJKLMNOP',
  github_pat_classic: 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8',
  jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkw.abcdefghijklmnopqrstu',
  url_credentials: 'postgres://admin:hunter22hunter@db.internal/x',
  secret_assignment: 'api_key = "abcdefghijklmnop1234"',
  slack_token_family: 'xoxb-1234567890-abcdefghij',
};
t('refuseSecret refuses every secret shape with the pattern name only, never the match', () => {
  for (const [name, text] of Object.entries(SECRETS)) {
    const r = T.refuseSecret(['harmless', `see ${text} here`]);
    assert.strictEqual(r.ok, false, name);
    assert.strictEqual(typeof r.pattern_name, 'string');
    assert.ok(r.pattern_name.length > 0);
    const dump = JSON.stringify(r);
    for (const frag of [text, text.slice(0, 12), text.slice(-12)]) assert.ok(!dump.includes(frag), `${name}: result leaks the match`);
    assert.deepStrictEqual(Object.keys(r).sort(), ['ok', 'pattern_name']);
  }
});
t('refuseSecret accepts clean text, an empty list and non-string members', () => {
  assert.deepStrictEqual(T.refuseSecret(['Which option?', 'yes', 'no']), { ok: true });
  assert.deepStrictEqual(T.refuseSecret([]), { ok: true });
  assert.deepStrictEqual(T.refuseSecret(['a', null, undefined, 7]), { ok: true });
  assert.deepStrictEqual(T.refuseSecret('a single string'), { ok: true });
});
t('refuseSecret sees a secret split by control or zero-width characters', () => {
  assert.strictEqual(T.refuseSecret(['AKIA\u200b' + 'ABCDEFGHIJKLMNOP']).ok, false);
  assert.strictEqual(T.refuseSecret(['ghp_\u0000' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8']).ok, false);
});
t('refuseSecret sees a secret that sits beyond the 300-character display clip', () => {
  assert.strictEqual(T.refuseSecret(['x'.repeat(1000) + ' ' + SECRETS.aws_access_key_id]).ok, false);
});
t('refuseSecret fails closed on a huge text (text_too_long) instead of scanning without bound', () => {
  const r = T.refuseSecret(['x'.repeat(T.MAX_SCAN_CHARS + 1)]);
  assert.deepStrictEqual(r, { ok: false, pattern_name: 'text_too_long' });
});
t('refuseSecret is the xprov filter: the pattern names come from SECRET_PATTERNS', () => {
  const names = new Set(lib('xprov.cjs').SECRET_PATTERNS.map((p) => p.name));
  for (const text of Object.values(SECRETS)) { const r = T.refuseSecret([text]); assert.ok(names.has(r.pattern_name), r.pattern_name); }
});
t('owner-text loads neither xprov-consent-question, xprov-common, child_process nor a network module', () => {
  const g = requireGraph(path.join(process.env.A1_TREE, '_shared/lib/owner-text.cjs'));
  for (const bad of ['child_process', 'net', 'http', 'https', 'http2', 'tls', 'dns', 'dgram', './xprov-common.cjs', './xprov-consent-question.cjs']) assert.ok(!g.includes(bad), `${bad} in ${g}`);
  assert.ok(g.includes('./xprov-filter.cjs'));
});

done();
