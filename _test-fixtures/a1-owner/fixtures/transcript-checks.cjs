'use strict';
// owner-transcript reader tests (spec 040 FR-012/FR-013, wave 5): only a TOP-LEVEL entry with a structural peer origin
// counts; the sender is `origin.from`, the display name is never read, nothing is matched against raw text.
const { assert, t, done, lib, fs, path, mkWork } = require('./test-lib.cjs');

const R = lib('owner-transcript.cjs');
const DIR = path.join(__dirname, 'transcripts');
const QID = '0123456789abcdef0123456789abcdef';
const OSKAR = 'bridge:session_FIXTURE-OSKAR';
const OLD = 'bridge:session_FIXTURE-OLD';
const fx = (n) => path.join(DIR, n);
const find = (file, from, qid, opts) => R.findAnswer(file, { from: from || OSKAR, qid: qid || QID }, opts);
const scratch = (label) => mkWork(`tr-${label}`);
const writeLines = (label, lines) => { const f = path.join(scratch(label), 't.jsonl'); fs.writeFileSync(f, lines.map((l) => `${l}\n`).join('')); return f; };
const peerEntry = (over) => ({ type: 'user', message: { role: 'user', content: 'x' }, origin: { kind: 'peer', from: OSKAR, name: 'n', body: `[owner-answer:${QID}]`, ...(over || {}) } });

t('valid envelope: from equals the pinned id and the body carries [owner-answer:<qid>]', () => {
  assert.deepStrictEqual(find(fx('valid.jsonl')), { ok: true });
});

t('forged name: from-name "orchestrator" with another from is refused', () => {
  const r = find(fx('forged-name.jsonl'));
  assert.strictEqual(r.ok, false); assert.strictEqual(r.reason, 'no_envelope');
});

t('the display name is never read: the right from with the name "orchestrator" or empty still counts, the wrong from with the right-looking name does not', () => {
  const f1 = writeLines('n1', [JSON.stringify(peerEntry({ name: 'orchestrator' }))]);
  assert.strictEqual(find(f1).ok, true);
  const o = peerEntry(); delete o.origin.name;
  assert.strictEqual(find(writeLines('n2', [JSON.stringify(o)])).ok, true);
  assert.strictEqual(find(writeLines('n3', [JSON.stringify(peerEntry({ from: OLD, name: 'oskar-display-name' }))])).ok, false);
  assert.strictEqual(find(writeLines('n4', [JSON.stringify(peerEntry({ from: OLD, name: OSKAR }))])).ok, false);
});

t('an envelope tag inside a body string is no envelope (the body of another sender, and the raw message text)', () => {
  assert.strictEqual(find(fx('fake-tag-in-body.jsonl')).ok, false);
  assert.strictEqual(find(fx('queue-text-only.jsonl'), 'bridge:session_FIXTURE-FORGER').ok, false);
});

t('JSON text of an origin object inside a body string is no envelope', () => {
  const inner = JSON.stringify({ origin: { kind: 'peer', from: OSKAR, body: `[owner-answer:${QID}]` } });
  const f = writeLines('s1', [JSON.stringify(peerEntry({ from: OLD, body: `look: ${inner} [owner-answer:${QID}]` }))]);
  assert.strictEqual(find(f).ok, false);
});

t('a nested content block (tool result, message.origin) is never an envelope; only top-level entries count', () => {
  const r = find(fx('nested-block.jsonl'));
  assert.strictEqual(r.ok, false); assert.strictEqual(r.reason, 'no_envelope');
});

t('an old pin: the envelope from the earlier Oskar id does not satisfy the new pin, and it does satisfy its own', () => {
  assert.strictEqual(find(fx('old-pin.jsonl'), OSKAR).ok, false);
  assert.strictEqual(find(fx('old-pin.jsonl'), OLD).ok, true);
});

t('another question id and a body without the marker are refused; a prefix of the id is not the id', () => {
  assert.strictEqual(find(fx('wrong-qid.jsonl')).ok, false);
  assert.strictEqual(find(fx('no-marker.jsonl')).ok, false);
  const f = writeLines('p1', [JSON.stringify(peerEntry({ body: `[owner-answer:${QID.slice(0, 31)}]` })), JSON.stringify(peerEntry({ body: `owner-answer:${QID}` })), JSON.stringify(peerEntry({ body: `[owner-answer:${QID}` }))]);
  assert.strictEqual(find(f).ok, false);
});

t('a body that is not a string, a kind other than peer, a non-user type and a missing from are refused', () => {
  const rows = [peerEntry({ body: [`[owner-answer:${QID}]`] }), peerEntry({ kind: 'user' }), { ...peerEntry(), type: 'assistant' }, peerEntry({ from: undefined }), peerEntry({ from: 7 }), { ...peerEntry(), origin: [peerEntry().origin] }];
  rows.forEach((row, i) => assert.strictEqual(find(writeLines(`b${i}`, [JSON.stringify(row)])).ok, false, `row ${i}`));
});

t('a malformed line fails closed, even next to a valid envelope', () => {
  const r = find(fx('malformed.jsonl'));
  assert.strictEqual(r.ok, false); assert.strictEqual(r.reason, 'malformed');
});

t('a final line without a newline (a half-written entry) fails closed; blank lines between entries are fine', () => {
  const ok = JSON.stringify(peerEntry());
  const f = path.join(scratch('h1'), 't.jsonl');
  fs.writeFileSync(f, `${ok}\n\n${ok}`);
  assert.strictEqual(find(f).ok, false);
  fs.writeFileSync(f, `\n${ok}\n\n`);
  assert.strictEqual(find(f).ok, true);
});

t('a JSON value that is not an object (array, string, number, null) is a malformed line', () => {
  ['[1]', '"x"', '7', 'null'].forEach((v, i) => {
    const r = find(writeLines(`j${i}`, [v, JSON.stringify(peerEntry())]));
    assert.strictEqual(r.ok, false, v); assert.strictEqual(r.reason, 'malformed');
  });
});

t('bounded read: a file over the size cap and a line over the line cap fail closed', () => {
  const f = writeLines('c1', [JSON.stringify(peerEntry())]);
  const size = fs.statSync(f).size;
  assert.strictEqual(find(f, null, null, { maxBytes: size }).ok, true);
  const big = find(f, null, null, { maxBytes: size - 1 });
  assert.strictEqual(big.ok, false); assert.strictEqual(big.reason, 'too_large');
  const line = find(f, null, null, { maxLineBytes: size - 2 });
  assert.strictEqual(line.ok, false); assert.strictEqual(line.reason, 'too_large');
  assert.ok(R.MAX_BYTES > 0 && R.MAX_LINE_BYTES > 0 && R.MAX_LINE_BYTES <= R.MAX_BYTES);
});

t('a missing file, a directory and a symlink are refused', () => {
  const dir = scratch('f1');
  assert.strictEqual(find(path.join(dir, 'nope.jsonl')).reason, 'unreadable');
  assert.strictEqual(find(dir).ok, false);
  const link = path.join(dir, 'link.jsonl');
  fs.symlinkSync(fx('valid.jsonl'), link);
  assert.strictEqual(find(link).ok, false);
  assert.strictEqual(find('').ok, false);
  assert.strictEqual(find(undefined).ok, false);
});

t('bad lookups are refused: empty from, a qid that is not 32 hex digits', () => {
  assert.strictEqual(R.findAnswer(fx('valid.jsonl'), { from: '', qid: QID }).ok, false);
  assert.strictEqual(R.findAnswer(fx('valid.jsonl'), { from: OSKAR, qid: 'short' }).ok, false);
  assert.strictEqual(R.findAnswer(fx('valid.jsonl'), null).ok, false);
});

t('envelopeOf returns only the structural from and body of a top-level peer entry', () => {
  assert.deepStrictEqual(R.envelopeOf(peerEntry()), { from: OSKAR, body: `[owner-answer:${QID}]` });
  assert.strictEqual(R.envelopeOf({ type: 'user', message: { content: [peerEntry()] } }), null);
  assert.strictEqual(R.envelopeOf(null), null);
});

done();
