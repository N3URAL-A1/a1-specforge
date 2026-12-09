'use strict';

// Schema checks of the oskar channel (spec 041 FR-013, wave 1). Usage: node schema-checks.cjs <tree-copy-root>, run by parts/54-oskar-audit-schema.sh with
// HOME below the guarded suite root and A1_FX_ROOT exported. It prints `PASS  name` / `FAIL  name: why` lines; exit 1 when any FAIL.
// Every expected line below is a LITERAL written from the spec text (FR-013, plan wave 1), never produced by the code under test.
// The same file runs on mutated tree copies (mutant arms): a named check must then go red.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');

const tree = process.argv[2];
const root = process.env.A1_FX_ROOT;
if (!tree || !root) { console.log('FAIL  harness: tree path or A1_FX_ROOT missing'); process.exit(2); }
const lib = (n) => require(path.join(tree, '_shared', 'lib', n));
const AU = lib('xprov-audit.cjs');
const RS = lib('xprov-request-store.cjs');
const RG = lib('xprov-request-gate.cjs');

let failed = 0;
function t(name, fn) {
  try { fn(); console.log(`PASS  ${name}`); } catch (e) { failed += 1; console.log(`FAIL  ${name}: ${String(e && e.message ? e.message : e).split('\n')[0]}`); }
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const scratch = (label) => fs.mkdtempSync(path.join(fs.realpathSync(root), `s54-${label}-`));
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);
const QID = '0123456789abcdef0123456789abcdef';
const REC = 'record/2026-12-09-oskar-entscheidet-codex-pruefung.md';
const REPO = '/fixture/repo/.git';

// the literal chain lines (key order of the spec: the seven chain keys, the five scope keys, the five oskar keys, prev)
const OSKAR_LINE = `{"ts":"2026-12-09T10:00:00.000Z","repo":"${REPO}","action":"consent-request","tool_use_id":"oskar:${QID}","session_id":"sess_1","permission_mode":null,"phase":"p","gate":"design-review-xprov","target_sha256":"${A}","question_hash":"${B}","doc":"docs/adr/d.md","channel":"oskar","owner_qid":"${QID}","delegation_path":"${REC}","delegation_sha256":"${C}","oskar_id":"oskar-1","prev":null}`;
const DIALOG_LINE = `{"ts":"2026-12-09T10:00:00.000Z","repo":"${REPO}","action":"consent-request","tool_use_id":"toolu_1","session_id":"sess_1","permission_mode":null,"phase":"p","gate":"design-review-xprov","target_sha256":"${A}","question_hash":"${B}","doc":"docs/adr/d.md","prev":null}`;
const OSKAR_KEYS = ['channel', 'owner_qid', 'delegation_path', 'delegation_sha256', 'oskar_id'];
const SCOPE = { phase: 'p', gate: 'design-review-xprov', target_sha256: A, question_hash: B, doc: 'docs/adr/d.md' };
const OSKAR = { owner_qid: QID, delegation_path: REC, delegation_sha256: C, oskar_id: 'oskar-1' };

const chainFile = (label, text) => { const f = path.join(scratch(label), 'consent-audit.jsonl'); fs.writeFileSync(f, `${text}\n`, { mode: 0o600 }); return f; };
const stateOf = (text) => AU.readChain(chainFile('c', text)).state;
const without = (text, key) => { const o = JSON.parse(text); delete o[key]; return JSON.stringify(o); };
const withKey = (text, key, value) => { const o = JSON.parse(text); o[key] = value; return JSON.stringify(o); };

// ---- A. the chain line validator ----
t('audit: the oskar consent-request line is a valid chain line', () => assert.strictEqual(stateOf(OSKAR_LINE), 'ok'));
t('audit: a dialog consent-request line (no oskar keys) is still a valid chain line', () => assert.strictEqual(stateOf(DIALOG_LINE), 'ok'));
for (const k of OSKAR_KEYS) t(`audit: an oskar line without ${k} is refused`, () => assert.strictEqual(stateOf(without(OSKAR_LINE, k)), 'broken'));
t('audit: a line with only the channel key is refused (all-or-none)', () => assert.strictEqual(stateOf(withKey(DIALOG_LINE, 'channel', 'oskar')), 'broken'));
t('audit: a line with only the owner_qid key is refused (all-or-none)', () => assert.strictEqual(stateOf(withKey(DIALOG_LINE, 'owner_qid', QID)), 'broken'));
const SHAPES = [
  ['channel dialog', 'channel', 'dialog'], ['qid with 31 hex', 'owner_qid', QID.slice(1)], ['qid in upper case', 'owner_qid', QID.toUpperCase()],
  ['delegation sha with 63 hex', 'delegation_sha256', C.slice(1)], ['delegation path with ..', 'delegation_path', 'record/../x.md'],
  ['empty delegation path', 'delegation_path', ''], ['delegation path over 200 chars', 'delegation_path', 'r'.repeat(201)],
  ['empty oskar id', 'oskar_id', ''], ['oskar id with a newline', 'oskar_id', 'oskar\n1'], ['oskar id that is a number', 'oskar_id', 7],
];
for (const [name, key, value] of SHAPES) t(`audit: an oskar line with ${name} is refused`, () => assert.strictEqual(stateOf(withKey(OSKAR_LINE, key, value)), 'broken'));
t('audit: oskar keys without the five scope keys are refused', () => {
  const o = JSON.parse(OSKAR_LINE); for (const k of ['phase', 'gate', 'target_sha256', 'question_hash', 'doc']) delete o[k];
  assert.strictEqual(stateOf(JSON.stringify(o)), 'broken');
});
t('audit: oskar keys on a consent line (not consent-request) are refused', () => assert.strictEqual(stateOf(withKey(OSKAR_LINE, 'action', 'consent')), 'broken'));
t('audit: an unknown sixth extra key is refused', () => assert.strictEqual(stateOf(withKey(OSKAR_LINE, 'extra', 'x')), 'broken'));

// ---- B. the writer ----
function withHome(label, fn) {
  const home = scratch(label); const prev = process.env.HOME; process.env.HOME = home;
  try { return fn(path.join(home, '.a1-xprov', 'consent-audit.jsonl')); } finally { process.env.HOME = prev; }
}
const append = (o) => AU.appendAudit({ repo: REPO, action: 'consent-request', now: '2026-12-09T10:00:00.000Z', session_id: 'sess_1', ...o });
t('writer: an oskar consent-request line is written byte-for-byte as the literal line', () => withHome('w1', (file) => {
  append({ tool_use_id: `oskar:${QID}`, scope: SCOPE, oskar: OSKAR });
  assert.strictEqual(fs.readFileSync(file, 'utf8'), `${OSKAR_LINE}\n`);
}));
t('writer: a dialog consent-request line is written byte-for-byte as the literal line (unchanged)', () => withHome('w2', (file) => {
  append({ tool_use_id: 'toolu_1', scope: SCOPE });
  assert.strictEqual(fs.readFileSync(file, 'utf8'), `${DIALOG_LINE}\n`);
}));
t('writer: a dialog line after an oskar line chains to the sha256 of the oskar line text', () => withHome('w3', (file) => {
  append({ tool_use_id: `oskar:${QID}`, scope: SCOPE, oskar: OSKAR });
  const line = append({ tool_use_id: 'toolu_2', scope: SCOPE });
  assert.strictEqual(line.prev, sha(OSKAR_LINE));
  assert.strictEqual(AU.readChain(file).state, 'ok');
}));
const REFUSED = [
  ['oskar fields on another action', { action: 'consent', oskar: OSKAR }], ['oskar fields without a scope', { oskar: OSKAR }],
  ['a non-object oskar value', { scope: SCOPE, oskar: 'oskar' }], ['a null oskar value', { scope: SCOPE, oskar: null }],
  ['a bad qid', { scope: SCOPE, oskar: { ...OSKAR, owner_qid: 'x' } }], ['a path with ..', { scope: SCOPE, oskar: { ...OSKAR, delegation_path: '../x' } }],
  ['a short delegation sha', { scope: SCOPE, oskar: { ...OSKAR, delegation_sha256: 'abc' } }], ['a missing oskar id', { scope: SCOPE, oskar: { ...OSKAR, oskar_id: undefined } }],
  ['an over-long oskar id', { scope: SCOPE, oskar: { ...OSKAR, oskar_id: 'o'.repeat(201) } }],
];
for (const [name, extra] of REFUSED) {
  t(`writer: ${name} is a typed audit_input error and nothing is appended`, () => withHome('wr', (file) => {
    append({ tool_use_id: 'toolu_1', scope: SCOPE });
    const before = fs.readFileSync(file, 'utf8');
    let err = null; try { append({ tool_use_id: 'x', ...extra }); } catch (e) { err = e; }
    assert.ok(err !== null, 'no error thrown');
    assert.strictEqual(err.reason || err.code, 'audit_input', String(err && err.message));
    assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
  }));
}

// ---- C. the marker validator ----
const marker = (extra) => ({
  version: 1, kind: 'owner_requested', question_hash: B, tool_use_id: `oskar:${QID}`, session_id: 'sess_1', answered_at: '2026-12-09T10:00:00.000Z',
  claimed_at: '2026-12-09T10:00:01.000Z', gate: 'design-review-xprov', phase: 'p', doc: 'docs/adr/d.md', doc_body_sha256: A, head: 'abc123', repo: REPO, audit: sha(OSKAR_LINE), ...extra,
});
const OSKAR_FIELDS = { channel: 'oskar', ...OSKAR };
t('marker: a dialog marker without oskar keys is valid (unchanged)', () => assert.strictEqual(RS.validMarker(marker({})), true));
t('marker: an oskar marker with all five keys is valid', () => assert.strictEqual(RS.validMarker(marker(OSKAR_FIELDS)), true));
for (const k of OSKAR_KEYS) t(`marker: an oskar marker without ${k} is invalid`, () => { const m = marker(OSKAR_FIELDS); delete m[k]; assert.strictEqual(RS.validMarker(m), false); });
t('marker: a marker with only the channel key is invalid (all-or-none)', () => assert.strictEqual(RS.validMarker(marker({ channel: 'oskar' })), false));
t('marker: a marker with only owner_qid is invalid (all-or-none)', () => assert.strictEqual(RS.validMarker(marker({ owner_qid: QID })), false));
for (const [name, key, value] of SHAPES) t(`marker: an oskar marker with ${name} is invalid`, () => assert.strictEqual(RS.validMarker(marker({ ...OSKAR_FIELDS, [key]: value })), false));
t('marker: RS.write stores an oskar marker with its five keys', () => {
  const home = scratch('mw'); const prev = process.env.HOME; process.env.HOME = home;
  try {
    const repo = path.join(home, 'repo54'); fs.mkdirSync(repo, { recursive: true });
    const w = RS.write(repo, marker(OSKAR_FIELDS));
    const back = JSON.parse(fs.readFileSync(w.file, 'utf8'));
    for (const k of OSKAR_KEYS) assert.strictEqual(back[k], OSKAR_FIELDS[k], k);
  } finally { process.env.HOME = prev; }
});
t('marker: RS.write refuses a marker with a partial oskar set', () => {
  const home = scratch('mw2'); const prev = process.env.HOME; process.env.HOME = home;
  try { assert.throws(() => RS.write(path.join(home, 'repo54'), marker({ channel: 'oskar' })), /off-format/); } finally { process.env.HOME = prev; }
});

// ---- D. the gate-side verification ----
const verify = (lineText, m) => RG.verifyRequestAudit(m, REPO, chainFile('g', lineText));
const okFor = (lineText, m) => { const r = verify(lineText, m); assert.strictEqual(r.ok, true, JSON.stringify(r)); };
const refusedFor = (lineText, m) => { const r = verify(lineText, m); assert.strictEqual(r.ok, false, 'accepted'); assert.strictEqual(r.reason, 'request_unverified', JSON.stringify(r)); return r; };
const dialogMarker = () => marker({ tool_use_id: 'toolu_1', audit: sha(DIALOG_LINE) });
t('gate: an oskar marker whose chain line carries the same five fields is verified', () => okFor(OSKAR_LINE, marker({ ...OSKAR_FIELDS, audit: sha(OSKAR_LINE) })));
t('gate: a dialog marker with a dialog chain line is verified (unchanged)', () => okFor(DIALOG_LINE, dialogMarker()));
for (const k of OSKAR_KEYS) {
  t(`gate: an oskar marker whose chain line lacks ${k} is request_unverified`, () => {
    const line = without(OSKAR_LINE, k); const r = verify(line, marker({ ...OSKAR_FIELDS, audit: sha(line) }));
    // a line without one of the five keys is off-format: the chain itself is refused
    assert.strictEqual(r.ok, false); assert.strictEqual(r.reason, 'request_unverified', JSON.stringify(r));
  });
}
// the dialog line below differs from the oskar line in nothing but the five oskar keys (same tool_use_id), so only the oskar compare can refuse it
const DIALOG_LINE_OSKAR_ID = DIALOG_LINE.replace('"toolu_1"', `"oskar:${QID}"`);
t('gate: an oskar marker whose chain line is a dialog line is request_unverified', () => refusedFor(DIALOG_LINE_OSKAR_ID, marker({ ...OSKAR_FIELDS, audit: sha(DIALOG_LINE_OSKAR_ID) })));
t('gate: a dialog marker whose chain line carries oskar fields is request_unverified', () => refusedFor(OSKAR_LINE, marker({ tool_use_id: `oskar:${QID}`, audit: sha(OSKAR_LINE) })));
for (const [k, other] of [['channel', 'dialog'], ['owner_qid', 'f'.repeat(32)], ['delegation_path', 'record/other.md'], ['delegation_sha256', 'd'.repeat(64)], ['oskar_id', 'oskar-2']]) {
  t(`gate: an oskar marker that differs from its chain line in ${k} is request_unverified naming ${k}`, () => {
    const r = refusedFor(OSKAR_LINE, marker({ ...OSKAR_FIELDS, [k]: other, audit: sha(OSKAR_LINE) }));
    assert.ok(String(r.detail).includes(k), String(r.detail));
  });
}

// ---- E. the dialog format is byte-identical (the five scope keys alone) ----
t('format: the key list of a dialog consent-request line is the twelve keys of spec 038', () => {
  assert.deepStrictEqual(Object.keys(JSON.parse(DIALOG_LINE)), [...AU.LINE_KEYS.slice(0, 6), ...AU.SCOPE_KEYS, 'prev']);
});
t('format: the oskar key list exported by the audit module is the five names of the spec, in order', () => assert.deepStrictEqual([...AU.OSKAR_KEYS], OSKAR_KEYS));

process.exit(failed === 0 ? 0 : 1);
