'use strict';
// Wave 4 checks (lane parser) of spec 057-review-rounds-class-sweep: grammar v1 of the Review-Verlauf block, the
// linear scanner and the parser of untrusted PR text (FR-012, FR-014; threat ids T1-T4, T6, T7).
// Self-contained on purpose: no import from the gate lane, no gate-lib.cjs. Pure functions only, no child process,
// no scratch directory. Every non-ASCII body is built at run time with String.fromCharCode; this file is ASCII only.
//
//   node verlauf-parse-checks.cjs        (run by run-tests.sh through its *-checks.cjs glob)

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const BODIES = path.join(__dirname, 'fixtures', 'bodies');
const KIB = 1024;
const MIB = 1024 * 1024;
const { LINEAR_BUDGET_MS, minMs } = require('./timing.cjs');
const FUZZ_BODIES = 200;
const ROUNDTRIP_MODELS = 50;
// Count rule (review round 2, owner decision SIMPLIFY): duplicate_block and stray_fence cannot be reached any more, the
// whole text holds each name once or the body is refused as ambiguous_markup.
const REASONS = ['missing', 'ambiguous_markup', 'malformed'];
const HINT = 'mention_once_use_Verlauf-Block';
const DETAILS = ['header', 'columns', 'row', 'non_ascii', 'too_large', 'row_count', 'round_range', 'unclassified_not_minor', 'model', 'block_lines', 'class_reserved'];

let lib = null;
let scan = null;
let loadError = '';
try {
  lib = require(path.join(ROOT, '_shared', 'lib', 'review-verlauf.cjs'));
  scan = require(path.join(ROOT, '_shared', 'lib', 'review-verlauf-scan.cjs'));
} catch (e) {
  loadError = String(e && e.message).split('\n')[0];
}

let pass = 0;
let fail = 0;
function t(label, fn) {
  try {
    if (!lib) throw new Error('module missing: ' + loadError);
    fn();
    pass += 1;
    console.log('PASS  ' + label);
  } catch (e) {
    fail += 1;
    console.log('FAIL  ' + label + ': ' + String(e && e.message).split('\n')[0]);
  }
}
function eq(actual, expected, what) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error((what || 'value') + ': got ' + a + ' expected ' + b);
}
function ok(cond, what) {
  if (!cond) throw new Error(what);
}
const ch = (...codes) => String.fromCharCode(...codes);

// ---- own builders (independent of the library under test) -------------------------------------------------------
const GOOD_ROW = '1|reinhard|M|path-traversal|yes|no';
const COLUMNS = 'round|reviewer|severity|class|fixed|caused_by_fix';
const BASE_LINES = ['## Review-Verlauf', '', '```a1-verlauf', 'v1 rounds=2 rows=1 legacy=0 decisions=none', COLUMNS, GOOD_ROW, '```'];
const GOOD_BLOCK = BASE_LINES.join('\n') + '\n';
const withLine = (idx, val) => BASE_LINES.map((l, i) => (i === idx ? val : l));
const textOf = (lines) => lines.join('\n') + '\n';
const bigBlock = (n, cls, reviewer) => textOf([
  '## Review-Verlauf', '', '```a1-verlauf', 'v1 rounds=2 rows=' + n + ' legacy=0 decisions=none', COLUMNS,
  ...Array.from({ length: n }, () => '2|' + reviewer + '|M|' + cls + '|no|no'), '```']);

function expectMalformed(body, detail, what) {
  const r = lib.parseBody(body);
  ok(r.ok === false && r.reason === 'malformed', (what || '') + ' reason ' + JSON.stringify(r).slice(0, 120));
  if (detail) eq(r.detail, detail, (what || '') + ' detail');
  ok(DETAILS.includes(r.detail), 'detail is an enum value');
}

// ---- VP-GRAMMAR: 30+ violations, each malformed with its detail --------------------------------------------------
const CLS41 = 'a'.repeat(41);
const GRAMMAR = [
  ['HEADER-VERSION', withLine(3, 'v2 rounds=2 rows=1 legacy=0 decisions=none'), 'header'],
  ['HEADER-ORDER', withLine(3, 'v1 rows=1 rounds=2 legacy=0 decisions=none'), 'header'],
  ['HEADER-ROUNDS-100', withLine(3, 'v1 rounds=100 rows=1 legacy=0 decisions=none'), 'header'],
  ['HEADER-ROUNDS-ZERO-LEAD', withLine(3, 'v1 rounds=02 rows=1 legacy=0 decisions=none'), 'header'],
  ['HEADER-LEGACY-100', withLine(3, 'v1 rounds=2 rows=1 legacy=100 decisions=none'), 'header'],
  ['HEADER-DECISIONS-BOGUS', withLine(3, 'v1 rounds=2 rows=1 legacy=0 decisions=bogus'), 'header'],
  ['HEADER-DECISIONS-NONE-MIX', withLine(3, 'v1 rounds=2 rows=1 legacy=0 decisions=none,split'), 'header'],
  ['HEADER-DECISIONS-TRAILING-COMMA', withLine(3, 'v1 rounds=2 rows=1 legacy=0 decisions=split,'), 'header'],
  ['HEADER-EXTRA-TOKEN', withLine(3, 'v1 rounds=2 rows=1 legacy=0 decisions=none x=1'), 'header'],
  ['HEADER-DOUBLE-SPACE', withLine(3, 'v1  rounds=2 rows=1 legacy=0 decisions=none'), 'header'],
  ['HEADER-EMPTY', withLine(3, ''), 'header'],
  ['COLUMNS-CHANGED', withLine(4, 'round|reviewer|sev|class|fixed|caused_by_fix'), 'columns'],
  ['ROW-SEVENTH-COLUMN', withLine(5, GOOD_ROW + '|no'), 'row'],
  ['ROW-ROUND-ZERO', withLine(5, '0|reinhard|M|path-traversal|yes|no'), 'round_range'],
  ['ROW-ROUND-ABOVE-ROUNDS', withLine(5, '3|reinhard|M|path-traversal|yes|no'), 'round_range'],
  ['ROW-ROUND-LEADING-ZERO', withLine(5, '01|reinhard|M|path-traversal|yes|no'), 'row'],
  ['ROW-UNCLASSIFIED-B', withLine(5, '1|reinhard|B|unclassified|yes|no'), 'unclassified_not_minor'],
  ['ROW-UNCLASSIFIED-M', withLine(5, '1|reinhard|M|unclassified|yes|no'), 'unclassified_not_minor'],
  ['ROW-CLASS-UPPER', withLine(5, '1|reinhard|M|Path-traversal|yes|no'), 'row'],
  ['ROW-CLASS-PIPE', withLine(5, '1|reinhard|M|path|traversal|yes|no'), 'row'],
  ['ROW-CLASS-41', withLine(5, '1|reinhard|M|' + CLS41 + '|yes|no'), 'row'],
  ['ROW-CLASS-EMPTY', withLine(5, '1|reinhard|M||yes|no'), 'row'],
  ['ROW-CLASS-COMMENT-CLOSE', withLine(5, '1|reinhard|M|a-->b|yes|no'), 'row'],
  ['ROW-CLASS-BACKTICK', withLine(5, '1|reinhard|M|a`b|yes|no'), 'row'],
  ['ROW-REVIEWER', withLine(5, '1|bob|M|path-traversal|yes|no'), 'row'],
  ['ROW-SEV', withLine(5, '1|reinhard|X|path-traversal|yes|no'), 'row'],
  ['ROW-FIXED-VALUE', withLine(5, '1|reinhard|M|path-traversal|maybe|no'), 'row'],
  ['ROW-CAUSED-VALUE', withLine(5, '1|reinhard|M|path-traversal|yes|YES'), 'row'],
  ['ROW-BLANK-LINE', withLine(5, ''), 'row'],
  ['ROW-DEL-BYTE', withLine(5, '1|reinhard|M|path' + ch(127) + 'traversal|yes|no'), 'non_ascii'],
  ['ROW-TAB', withLine(5, '1|reinhard|M|path' + ch(9) + 'traversal|yes|no'), 'non_ascii'],
  ['ROUNDS-ZERO-WITH-ROW', withLine(3, 'v1 rounds=0 rows=1 legacy=0 decisions=none'), 'round_range'],
  ['ROWS-DECLARED-MISMATCH', withLine(3, 'v1 rounds=2 rows=2 legacy=0 decisions=none'), 'row_count'],
];
for (const [name, lines, detail] of GRAMMAR) {
  t('VP-GRAMMAR-' + name, () => expectMalformed('intro\n\n' + textOf(lines), detail, name));
}
// The strict locator finds no grammar block here (1/1 names, but heading, blank line, opener or closer is not exact):
// the library answers malformed block_lines (no hint: not a count refusal); they used to be details heading, fence, unterminated.
const NOT_LOCATED = [
  ['HEADING-NO-BLANK', withLine(1, 'x')],
  ['FENCE-INFO-OTHER-NAME', withLine(2, '```a1-verlauf extra')],
  ['UNTERMINATED', BASE_LINES.slice(0, 6)],
  ['CLOSE-FOUR-TICKS', withLine(6, '````')],
  ['HEADING-INDENTED', withLine(0, ' ## Review-Verlauf')],
  ['HEADING-TRAILING-SPACE', withLine(0, '## Review-Verlauf ')],
  ['OPENER-INDENTED', withLine(2, ' ```a1-verlauf')],
];
for (const [name, lines] of NOT_LOCATED) {
  t('VP-GRAMMAR-NOT-LOCATED-' + name, () => {
    const r = lib.parseBody('intro\n\n' + textOf(lines));
    eq(r, { ok: false, reason: 'malformed', detail: 'block_lines' }, name);
  });
}
t('VP-GRAMMAR-UNCL', () => {
  ok(lib.parseBody(textOf(withLine(5, '1|reinhard|m|unclassified|yes|no'))).ok === true, 'unclassified with m is valid');
  expectMalformed(textOf(withLine(5, '1|samuel|B|unclassified|no|no')), 'unclassified_not_minor');
});
t('VP-GRAMMAR-ROWS-501', () => {
  expectMalformed(bigBlock(501, 'x1', 'samuel'), 'row_count', 'header rows=501');
  const lines = BASE_LINES.slice(0, 5).concat(Array.from({ length: 501 }, () => GOOD_ROW), ['```']);
  expectMalformed(textOf(withLine(3, 'v1 rounds=2 rows=2 legacy=0 decisions=none').slice(0, 3).concat(lines.slice(3))), 'row_count', '501 data lines');
});
t('VP-GRAMMAR-BLOCK-32K', () => {
  const body = bigBlock(495, 'a'.repeat(40), 'reinhard+samuel');
  ok(Buffer.byteLength(body) > 32 * KIB, 'fixture above 32 KiB');
  expectMalformed(body, 'too_large');
});
t('VP-GRAMMAR-500-ROWS-OK', () => {
  const r = lib.parseBody(bigBlock(500, 'x1', 'samuel'));
  ok(r.ok === true && r.rows.length === 500, '500 rows are valid');
});
t('VP-GRAMMAR-SLUG-TABLE', () => {
  const good = ['ab', 'a1', 'path-traversal', 'a-b-c', '1a', 'a'.repeat(40)];
  const bad = ['a', '', '-ab', 'ab-', 'a--b', 'Ab', 'a b', 'a_b', 'a'.repeat(41), 'a|b', 'a.b'];
  for (const g of good) ok(lib.isSlug(g) === true, 'slug ' + g);
  for (const b of bad) ok(lib.isSlug(b) === false, 'not a slug ' + JSON.stringify(b));
  ok(lib.isSlug(ch(1072, 1073)) === false && lib.isSlug(null) === false, 'non-ASCII and non-string');
});

// ---- VP-ROUNDTRIP -----------------------------------------------------------------------------------------------
function lcg(seed) {
  let s = seed >>> 0;
  return (n) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s % n; };
}
const REVIEWERS = ['reinhard', 'samuel', 'reinhard+samuel'];
const SEVS = ['B', 'M', 'm'];
const DECISIONS = ['simplify', 'split', 'accept'];
function genModel(rnd) {
  const rounds = 1 + rnd(99);
  const rows = Array.from({ length: rnd(12) }, () => {
    const sev = SEVS[rnd(3)];
    const cls = sev === 'm' && rnd(3) === 0 ? 'unclassified' : 'c' + rnd(9999) + (rnd(2) ? '-x' + rnd(99) : '');
    return { round: 1 + rnd(rounds), reviewer: REVIEWERS[rnd(3)], sev, class: cls, fixed: rnd(2) === 1, caused: rnd(2) === 1 };
  });
  return { rounds, legacy: rnd(100), decisions: Array.from({ length: rnd(4) }, () => DECISIONS[rnd(3)]), rows };
}
t('VP-ROUNDTRIP', () => {
  const rnd = lcg(57);
  for (let i = 0; i < ROUNDTRIP_MODELS; i += 1) {
    const model = genModel(rnd);
    const text = lib.renderBlock(model);
    const r = lib.parseBody('before\n\n' + text + '\nafter\n');
    ok(r.ok === true, 'model ' + i + ' parses: ' + JSON.stringify(r).slice(0, 100));
    ok(r.blockText === text, 'blockText equals the rendered text byte for byte (model ' + i + ')');
    eq(r.rows, model.rows, 'rows of model ' + i);
    eq(r.decisions, model.decisions, 'decisions of model ' + i);
    eq(r.rounds, model.rounds, 'rounds of model ' + i);
    ok(lib.compareBlocks(r, model).ok === true, 'compare ok');
  }
});
t('VP-ROUNDTRIP-CLEAN', () => {
  const text = lib.renderBlock({ rounds: 0, legacy: 0, decisions: [], rows: [] });
  ok(text.split('\n')[3] === 'v1 rounds=0 rows=0 legacy=0 decisions=none', 'all-zero header');
  ok(lib.parseBody(text).ok === true, 'all-zero block parses');
  eq(lib.renderBlock({ rounds: 1, legacy: 0, decisions: [], rows: [] }).split('\n')[3], 'v1 rounds=1 rows=0 legacy=0 decisions=none', 'clean round');
});
t('VP-DECISION-PROOF a decision carries its proof suffix through render, parse and compare; old and new mix', () => {
  const model = { rounds: 1, legacy: 0, decisions: ['split:legacy-unproven', 'accept:dialog-unverified', 'simplify:owner-verified'], rows: [] };
  const text = lib.renderBlock(model);
  ok(text.split('\n')[3].endsWith('decisions=split:legacy-unproven,accept:dialog-unverified,simplify:owner-verified'), text);
  const r = lib.parseBody(text);
  eq(r.decisions, model.decisions, 'parsed decisions');
  eq(lib.compareBlocks(r, { ...model, decisions: ['split:legacy-unproven', 'accept:owner-verified', 'simplify:owner-verified'] }), { ok: false, field: 'decisions' }, 'a changed proof is a mismatch');
});
for (const bad of ['accept:', 'accept:verified', 'accept:dialog-unverified:x', ':owner-verified', 'other:owner-verified']) {
  t(`VP-DECISION-PROOF-BAD decisions=${bad} is a malformed header`, () => expectMalformed(withLine(3, `v1 rounds=2 rows=1 legacy=0 decisions=${bad}`).join('\n') + '\n', 'header', bad));
}
t('VP-ROUNDTRIP-GOOD-BLOCK', () => eq(lib.renderBlock({ rounds: 2, legacy: 0, decisions: [], rows: [{ round: 1, reviewer: 'reinhard', sev: 'M', class: 'path-traversal', fixed: true, caused: false }] }), GOOD_BLOCK, 'render'));
// Reserved words (review round 3): a class slug that holds a name would make the chain's own block unparseable.
t('VP-ROUNDTRIP-RESERVED', () => {
  const sibling = ['review-verlauf-lib', 'a1-verlauf', 'reviewverlauf', 'a1verlauf', 'review-verlauf', 'x-a1-verlauf', 'a1-verlauf-x'];
  for (const cls of sibling) {
    const model = { rounds: 1, legacy: 0, decisions: [], rows: [{ round: 1, reviewer: 'reinhard', sev: 'M', class: cls, fixed: true, caused: false }] };
    let msg = null;
    try { lib.renderBlock(model); } catch (e) { msg = String(e.message); }
    eq(msg, 'model_invalid:class_reserved', 'render refuses ' + cls);
    ok(lib.isSlug(cls) === false, 'isSlug refuses ' + cls);
  }
  // a neighbour that is not a name still makes the round trip
  const fine = { rounds: 1, legacy: 0, decisions: [], rows: [{ round: 1, reviewer: 'reinhard', sev: 'M', class: 'review-lauf', fixed: true, caused: false }] };
  const r = lib.parseBody(lib.renderBlock(fine));
  ok(r.ok === true && lib.compareBlocks(r, fine).ok === true, 'review-lauf round-trips');
});
t('VP-RENDER-REFUSES-BAD-MODEL', () => {
  const canary = 'ZZCANARYZZ';
  const bad = [{ rounds: 100, legacy: 0, decisions: [], rows: [] }, { rounds: 1, legacy: 0, decisions: ['bogus'], rows: [] },
    { rounds: 1, legacy: 0, decisions: [], rows: [{ round: 1, reviewer: 'reinhard', sev: 'B', class: 'unclassified', fixed: true, caused: false }] },
    { rounds: 1, legacy: 0, decisions: [], rows: [{ round: 1, reviewer: 'reinhard', sev: 'M', class: canary, fixed: true, caused: false }] },
    { rounds: 1, legacy: 0, decisions: [], rows: [{ round: 2, reviewer: 'reinhard', sev: 'M', class: 'ab', fixed: true, caused: false }] },
    { rounds: 1, legacy: 0, decisions: [], rows: Array.from({ length: 501 }, () => ({ round: 1, reviewer: 'samuel', sev: 'm', class: 'ab', fixed: false, caused: false })) },
    null];
  for (const m of bad) {
    let msg = null;
    try { lib.renderBlock(m); } catch (e) { msg = String(e.message); }
    ok(msg !== null, 'throws for ' + JSON.stringify(m).slice(0, 60));
    ok(!msg.includes(canary), 'error text does not echo the class');
  }
});

// ---- VP-HOSTILE: ASCII body files with a manifest ---------------------------------------------------------------
const manifest = JSON.parse(fs.readFileSync(path.join(BODIES, 'manifest.json'), 'utf8'));
t('VP-HOSTILE-MANIFEST-30', () => {
  ok(manifest.length >= 30, 'at least 30 hostile fixtures, got ' + manifest.length);
  const files = fs.readdirSync(BODIES).filter((f) => f.endsWith('.md'));
  eq(files.sort(), manifest.map((m) => m.file).sort(), 'manifest lists every body file');
  for (const f of files) ok(/^[\x09\x0a\x20-\x7e]*$/.test(fs.readFileSync(path.join(BODIES, f), 'latin1')), f + ' is ASCII');
});
for (const entry of manifest) {
  const name = entry.file.replace(/^\d+-/, '').replace(/\.md$/, '');
  t('VP-HOSTILE-' + name, () => {
    ok(typeof entry.why === 'string' && entry.why.length > 10, 'the manifest names the reason of the expectation');
    const r = lib.parseBody(fs.readFileSync(path.join(BODIES, entry.file), 'utf8'));
    if (entry.expect === 'ok') { ok(r.ok === true, 'expected ok, got ' + JSON.stringify(r).slice(0, 100)); return; }
    ok(r.ok === false && r.reason === entry.expect, 'expected ' + entry.expect + ', got ' + JSON.stringify(r).slice(0, 100));
    if (entry.detail) eq(r.detail, entry.detail, 'detail');
  });
}

// ---- VP-UNICODE (all code points built at run time) -------------------------------------------------------------
// Accepted residual: a heading made of a homoglyph is not counted (the letters are no ASCII letters), so the body reads as
// `missing`; such a decoy cannot forge machine data, the checker compares the block byte for byte with the chain render.
t('VP-UNICODE-HEADING-CYRILLIC-E', () => {
  const r = lib.parseBody('x\n\n## R' + ch(0x0435) + 'view-Verlauf\n\nprose\n');
  ok(r.ok === false && r.reason === 'missing', 'homoglyph heading is not counted: ' + JSON.stringify(r).slice(0, 80));
});
// Headings whose ASCII letters still spell the name (the other character is dropped by the normaliser) are counted once
// and, without the a1-verlauf fence, refused.
const lookalikeHeadings = [
  ['FULLWIDTH-HASH', ch(0xff03, 0xff03) + ' Review-Verlauf'],
  ['NBSP', '##' + ch(0x00a0) + 'Review-Verlauf'],
];
for (const [name, head] of lookalikeHeadings) {
  t('VP-UNICODE-HEADING-' + name, () => {
    const r = lib.parseBody('x\n\n' + head + '\n\nprose\n');
    ok(r.ok === false && r.reason === 'ambiguous_markup', 'counted once without a fence: ' + JSON.stringify(r).slice(0, 80));
  });
}
// Headings a reader still shows as "Review-Verlauf" (invisible or blank-like characters inside the text) are refused.
for (const [name, head] of [['TRAILING-NBSP', '## Review-Verlauf' + ch(0x00a0)], ['ZERO-WIDTH', '## Review-' + ch(0x200b) + 'Verlauf']]) {
  t('VP-UNICODE-HEADING-' + name, () => {
    const r = lib.parseBody('x\n\n' + head + '\n\nprose\n');
    ok(r.ok === false && r.reason === 'ambiguous_markup', 'reads as the heading: ' + JSON.stringify(r).slice(0, 80));
  });
}
const lookalikeInside = [
  ['FULLWIDTH-DIGIT-HEADER', 3, 'v1 rounds=' + ch(0xff12) + ' rows=1 legacy=0 decisions=none'],
  ['ARABIC-DIGIT-ROW', 5, ch(0x0661) + '|reinhard|M|path-traversal|yes|no'],
  ['U2028-IN-CLASS', 5, '1|reinhard|M|path' + ch(0x2028) + 'traversal|yes|no'],
  ['ZERO-WIDTH-IN-CLASS', 5, '1|reinhard|M|path' + ch(0x200b) + 'traversal|yes|no'],
  ['CYRILLIC-A-IN-CLASS', 5, '1|reinhard|M|p' + ch(0x0430) + 'th-traversal|yes|no'],
  ['NBSP-IN-COLUMNS', 4, COLUMNS.replace('|class|', '|' + ch(0x00a0) + 'class|')],
  ['FULLWIDTH-PIPE', 5, '1' + ch(0xff5c) + 'reinhard|M|path-traversal|yes|no'],
];
for (const [name, idx, line] of lookalikeInside) {
  t('VP-UNICODE-INSIDE-' + name, () => expectMalformed(textOf(withLine(idx, line)), 'non_ascii', name));
}
t('VP-UNICODE-PROSE-OK', () => {
  const r = lib.parseBody('Zusammenfassung ' + ch(0x00e4, 0x00fc, 0x4e2d) + '\n\n' + GOOD_BLOCK + '\n' + ch(0x2028) + ' end\n');
  ok(r.ok === true, 'non-ASCII prose outside the block is fine');
});
t('VP-UNICODE-FENCE-LOOKALIKE', () => {
  const lines = withLine(2, '```a1-verlauf' + ch(0x00a0));
  const r = lib.parseBody(textOf(lines));
  eq(r, { ok: false, reason: 'malformed', detail: 'block_lines' }, 'lookalike fence is not the exact opener line (counts 1/1)');
});

// ---- VP-CRLF, VP-BIG, VP-NUL, VP-ROWCOUNT -----------------------------------------------------------------------
t('VP-CRLF', () => {
  const lf = lib.parseBody('top\n\n' + GOOD_BLOCK + '\nend\n');
  const crlf = lib.parseBody(('top\n\n' + GOOD_BLOCK + '\nend\n').split('\n').join('\r\n'));
  ok(lf.ok === true, 'lf ok');
  eq(crlf, lf, 'CRLF body equals the LF body result');
});
t('VP-BIG', () => {
  const r = lib.parseBody('a'.repeat(2 * MIB));
  ok(r.ok === false && r.reason === 'malformed' && r.detail === 'too_large', '2 MiB body: ' + JSON.stringify(r).slice(0, 80));
  const edge = lib.parseBody(GOOD_BLOCK + 'a'.repeat(MIB - GOOD_BLOCK.length + 1));
  ok(edge.detail === 'too_large', 'one byte above 1 MiB is refused');
  ok(lib.parseBody(GOOD_BLOCK + 'a'.repeat(MIB - GOOD_BLOCK.length)).ok === true, 'exactly 1 MiB is read');
  const wide = lib.parseBody(ch(0x4e2d).repeat(400000));
  ok(wide.detail === 'too_large', 'a body whose bytes exceed 1 MiB through multi-byte characters is refused');
});
t('VP-NUL', () => {
  const r = lib.parseBody('x' + ch(0) + 'y\n' + GOOD_BLOCK);
  ok(r.ok === false, 'a body with NUL is refused');
  ok(lib.parseBody(GOOD_BLOCK + ch(0)).ok === false, 'NUL after the block is refused too');
});
t('VP-NONSTRING', () => {
  for (const v of [null, undefined, 5, {}, []]) {
    const r = lib.parseBody(v);
    ok(r.ok === false && r.reason === 'missing', 'non-string reads as empty text');
  }
  eq(lib.parseBody('').reason, 'missing', 'empty');
});
t('VP-ROWCOUNT', () => {
  const lines = ['## Review-Verlauf', '', '```a1-verlauf', 'v1 rounds=2 rows=2 legacy=0 decisions=none', COLUMNS]
    .concat(Array.from({ length: 501 }, () => GOOD_ROW), ['```']);
  expectMalformed(textOf(lines), 'row_count', '501 lines under rows=2');
  expectMalformed(bigBlock(501, 'ab', 'samuel'), 'row_count', '501 declared and present');
  expectMalformed(bigBlock(600, 'ab', 'samuel'), 'row_count', '600 declared and present');
});

// ---- scanner unit cases -----------------------------------------------------------------------------------------
t('VP-SCAN-SHAPE', () => {
  const s = scan.scanBody('a\n' + GOOD_BLOCK);
  ok(s.ok === true && s.review === 1 && s.fence === 1, 'one heading name, one fence name');
  eq(s.block, { start: 1, end: 7 }, 'block extent');
  ok(scan.scanBody('x' + ch(0)).ok === false, 'NUL refused by the scanner');
  eq(scan.scanBody('~~~\n' + GOOD_BLOCK).block, { start: 1, end: 7 }, 'no Markdown modelling: a fenced block is still located');
  eq(scan.scanBody('x\n' + GOOD_BLOCK + GOOD_BLOCK).review, 2, 'two names');
  eq(scan.scanBody('x').block, null, 'no block without both names');
});
t('VP-SCAN-NORMALISE', () => {
  eq(scan.normalise('Re-VIEW &#86;erlauf'), 'reviewverlauf', 'decimal entity, case, punctuation');
  eq(scan.normalise('&#x56;&#X41;'), 'va', 'hex entity, both x cases');
  eq(scan.normalise('Re&shy;v&zwj;i&zwnj;e&ZeroWidthSpace;w'), 'review', 'named invisible entities are removed, not spelled');
  eq(scan.normalise('a1-ver' + ch(0x0435) + 'lauf' + ch(0x200b)), 'a1verlauf', 'non-ASCII characters are dropped');
  eq(scan.normalise('&#; &#x; &#86 &amp;'), 'x86', 'bad numeric references are plain text, the well-formed named reference is dropped whole');
  eq(scan.normalise('x&a' + 'b'.repeat(31) + ';y'), 'xy', 'a name of 32 characters is still a reference');
  eq(scan.normalise('Review&NoBreak;-&ic;Verlauf&lrm;&NegativeThinSpace;'), 'reviewverlauf', 'every well-formed named reference is dropped as a whole');
  eq(scan.normalise('&amp &shy &a' + 'b'.repeat(32) + ';'), 'ampshya' + 'b'.repeat(32), 'no semicolon, or a name of 33 characters: plain letters (residual: browsers decode `&shy` in HTML blocks only)');
  eq(scan.normalise('<h2>Review-Verlauf</h2>'), 'h2reviewverlaufh2', 'tags are not removed: their letters count');
  eq(scan.normalise('&#' + '0'.repeat(33) + '86;'), '0'.repeat(33) + '86', 'more than 32 digits is no reference');
});
t('VP-SCAN-COUNT', () => {
  eq(scan.countNames('x ' + GOOD_BLOCK), { review: 1, fence: 1 }, 'a block');
  eq(scan.countNames('Re&#118;iew-Verlauf \\## REVIEW verlauf a1.verlauf'), { review: 2, fence: 1 }, 'forms');
  eq(scan.countNames('reviewverlaufreviewverlauf'), { review: 2, fence: 0 }, 'adjacent, non-overlapping');
  eq(scan.countNames(''), { review: 0, fence: 0 }, 'empty');
});
t('VP-SCAN-LOCATE', () => {
  const lines = GOOD_BLOCK.split('\n');
  eq(scan.locateBlock(lines), { start: 0, end: 6 }, 'exact block');
  eq(scan.locateBlock([' ' + lines[0], ...lines.slice(1)]), null, 'indented heading');
  eq(scan.locateBlock([lines[0], 'x', ...lines.slice(2)]), null, 'no blank line');
  eq(scan.locateBlock(lines.slice(0, 6)), null, 'no closing line');
  eq(scan.locateBlock([...lines.slice(0, 6), '```x']), null, 'closing line with a tail');
});

// ---- compare and splice -----------------------------------------------------------------------------------------
const MODEL = { rounds: 2, legacy: 0, decisions: [], rows: [{ round: 1, reviewer: 'reinhard', sev: 'M', class: 'path-traversal', fixed: true, caused: false }] };
t('VP-COMPARE-FIELDS', () => {
  const parsed = lib.parseBody(GOOD_BLOCK);
  eq(lib.compareBlocks(parsed, MODEL), { ok: true }, 'equal');
  eq(lib.compareBlocks(parsed, { ...MODEL, rounds: 3 }), { ok: false, field: 'rounds' }, 'rounds');
  eq(lib.compareBlocks(parsed, { ...MODEL, decisions: ['split'] }), { ok: false, field: 'decisions' }, 'decisions');
  eq(lib.compareBlocks(parsed, { ...MODEL, rows: [] }), { ok: false, field: 'rows' }, 'rows count');
  eq(lib.compareBlocks(parsed, { ...MODEL, rows: [{ ...MODEL.rows[0], class: 'other-class' }] }), { ok: false, field: 'rows' }, 'rows content');
  eq(lib.compareBlocks(parsed, { ...MODEL, legacy: 1 }), { ok: false, field: 'legacy' }, 'legacy');
});
t('VP-SPLICE-REPLACE', () => {
  const stale = lib.renderBlock({ ...MODEL, rounds: 1, rows: [] });
  const body = 'Intro\n\n' + stale + '\n## CI cost guard\ntext\n';
  const fresh = lib.renderBlock(MODEL);
  const r = lib.spliceBody(body, fresh);
  eq(r, { ok: true, text: 'Intro\n\n' + fresh + '\n## CI cost guard\ntext\n' }, 'splice result');
  eq(lib.spliceBody(r.text, fresh), r, 'splice is idempotent');
  ok(lib.parseBody(r.text).blockText === fresh, 'parse of the spliced text returns the fresh block');
});
t('VP-SPLICE-APPEND', () => {
  eq(lib.spliceBody('Intro\n', GOOD_BLOCK), { ok: true, text: 'Intro\n\n' + GOOD_BLOCK }, 'appended after a blank line');
  eq(lib.spliceBody('Intro', GOOD_BLOCK), { ok: true, text: 'Intro\n\n' + GOOD_BLOCK }, 'no trailing newline');
  eq(lib.spliceBody('', GOOD_BLOCK), { ok: true, text: GOOD_BLOCK }, 'empty body');
  eq(lib.spliceBody(null, GOOD_BLOCK), { ok: true, text: GOOD_BLOCK }, 'null body');
});
t('VP-SPLICE-REFUSALS', () => {
  const refused = { ok: false, reason: 'ambiguous_markup', hint: HINT };
  eq(lib.spliceBody(GOOD_BLOCK + '\n' + GOOD_BLOCK, GOOD_BLOCK), refused, 'two blocks');
  eq(lib.spliceBody('```a1-verlauf\nx\n```\n', GOOD_BLOCK), refused, 'orphan fence');
  eq(lib.spliceBody(BASE_LINES.slice(0, 6).join('\n') + '\n', GOOD_BLOCK), { ok: false, reason: 'malformed', detail: 'block_lines' }, 'unterminated candidate: counts 1/1, no exact block');
  eq(lib.spliceBody('Intro mentions Review-Verlauf once\n', GOOD_BLOCK), refused, 'prose mention: count 1/0');
  eq(lib.spliceBody('a'.repeat(2 * MIB), GOOD_BLOCK).reason, 'malformed', 'oversize body');
  const badText = { ok: false, reason: 'malformed', detail: 'model' };
  eq(lib.spliceBody('Intro\n', 'not a block'), badText, 'a text that does not read back as the block');
  eq(lib.spliceBody('Intro\n', GOOD_BLOCK + GOOD_BLOCK), badText, 'two blocks as blockText');
  eq(lib.spliceBody('x', GOOD_BLOCK + 'tail'), badText, 'a tail after the closing fence does not read back as the block');
  eq(lib.spliceBody('x', GOOD_BLOCK.split('\n').join('\r\n')), badText, 'a CRLF blockText does not read back byte for byte');
});
t('VP-SPLICE-NO-MARKDOWN', () => {
  const hidden = lib.spliceBody('<!--\n' + GOOD_BLOCK + '-->\n', GOOD_BLOCK);
  eq(hidden, { ok: true, text: '<!--\n' + GOOD_BLOCK + '-->\n' }, 'a located block is replaced in place, even inside a comment (accepted: the reader sees zero blocks)');
  eq(lib.spliceBody('<!-- open\n', GOOD_BLOCK).ok, true, 'an open comment is not modelled: appended');
  for (const body of ['Intro\n', '', '- a\n', '<pre>\n', '```\n']) {
    const r = lib.spliceBody(body, GOOD_BLOCK);
    ok(r.ok === true && lib.parseBody(r.text).blockText === GOOD_BLOCK, 'appended block reads back: ' + JSON.stringify(body));
    eq(lib.spliceBody(r.text, GOOD_BLOCK), r, 'idempotent: ' + JSON.stringify(body));
  }
});
t('VP-SPLICE-CRLF', () => {
  const stale = lib.renderBlock({ ...MODEL, rounds: 1, rows: [] });
  const body = ('Intro\n\n' + stale + '\nEnd\n').split('\n').join('\r\n');
  ok(body.includes('\r\n'), 'fixture is CRLF');
  const r = lib.spliceBody(body, GOOD_BLOCK);
  ok(r.ok === true && !r.text.includes('\r'), 'result is LF only');
  ok(lib.parseBody(r.text).blockText === GOOD_BLOCK, 'block replaced');
});

// ---- VP-FUZZ, VP-LINEAR, VP-NO-ECHO -----------------------------------------------------------------------------
const SEGMENTS = ['prose line\n', '\n', GOOD_BLOCK, '````\n', '```\n', '~~~\n', '~~~~~\n', '<!--\n', '-->\n', '<!-- x -->\n', '> ' + BASE_LINES[0] + '\n',
  '## Review-Verlauf\n', '## Review-Verlauf\n\n```a1-verlauf\n', '```a1-verlauf\n', '  ```\n', GOOD_ROW + '\n', '```\r\n', 'x\r', '\r\n',
  ch(0xff03) + '\n', ch(0x200b), '|', '`', '-->', '<!--', 'v1 rounds=1 rows=0 legacy=0 decisions=none\n', COLUMNS + '\n'];
t('VP-FUZZ', () => {
  const rnd = lcg(2026);
  for (let i = 0; i < FUZZ_BODIES; i += 1) {
    const body = Array.from({ length: 1 + rnd(40) }, () => SEGMENTS[rnd(SEGMENTS.length)]).join('');
    const r = lib.parseBody(body);
    ok(typeof r.ok === 'boolean', 'result shape, body ' + i);
    if (!r.ok) { ok(REASONS.includes(r.reason), 'reason enum, body ' + i + ': ' + r.reason); continue; }
    const again = lib.renderBlock({ rounds: r.rounds, legacy: r.legacy, decisions: r.decisions, rows: r.rows });
    ok(again === r.blockText, 'a valid parse re-renders to its own block text, body ' + i);
    ok(body.split('\r\n').join('\n').includes(r.blockText), 'block text is a slice of the body, body ' + i);
  }
});
function timed(label, body) {
  ok(Buffer.byteLength(body) <= MIB, label + ': the adversarial body must be within the 1 MiB read cap, else the cap answers and nothing is timed');
  let r = null;
  const ms = minMs(() => { r = lib.parseBody(body); }).toFixed(1);
  ok(r.detail !== 'too_large', label + ' was refused by the cap');
  console.log('INFO  VP-LINEAR ' + label + ' ' + ms + ' ms, bytes ' + body.length);
  ok(Number(ms) < LINEAR_BUDGET_MS, label + ' took ' + ms + ' ms (min of 3)');
  ok(typeof r.ok === 'boolean', label + ' returns a result');
}
t('VP-LINEAR', () => {
  for (let i = 0; i < 30; i += 1) { lib.parseBody('warm up ' + GOOD_BLOCK); lib.spliceBody('warm up', GOOD_BLOCK); }
  const lines = [];
  let size = 0;
  for (let i = 0; size < MIB - 512; i += 1) {
    const l = i % 3 === 0 ? '<!--\n' : (i % 3 === 1 ? '```\n' : '````~\n');
    lines.push(l);
    size += l.length;
  }
  timed('fence-and-comment openers', lines.join('') + GOOD_BLOCK);
  const fences = '```\n'.repeat(100000) + '<!--\n'.repeat(50000);
  timed('100000 fence openers + 50000 comment openers', fences);
  timed('250000 comment openers on one line', '<!--'.repeat(250000));
  timed('one million backticks', '`'.repeat(MIB - 1));
  timed('many headings', '## Review-Verlauf\n'.repeat(55000));
  timed('many unclosed candidates', ('## Review-Verlauf\n\n```a1-verlauf\n' + 'x|'.repeat(20) + '\n').repeat(13000));
});
t('VP-NO-ECHO', () => {
  const canary = 'CANARYQ' + 'Z9X8';
  const probes = [
    'prose ' + canary + '\n\n' + GOOD_BLOCK,
    '<!-- ' + canary + ' -->\n' + GOOD_BLOCK,
    textOf(withLine(5, '1|reinhard|M|' + canary + '|yes|no')),
    textOf(withLine(3, 'v1 rounds=2 rows=1 legacy=0 decisions=' + canary)),
    canary + '\n```a1-verlauf\n' + canary + '\n```\n',
    '## Review-Verlauf\n\n```a1-verlauf\n' + canary,
    GOOD_BLOCK + GOOD_BLOCK + canary,
  ];
  for (const p of probes) {
    const r = lib.parseBody(p);
    ok(!JSON.stringify(r).includes(canary), 'result echoes the canary: ' + JSON.stringify(r).slice(0, 100));
    const s = lib.spliceBody(p, GOOD_BLOCK);
    if (!s.ok) ok(!JSON.stringify(s).includes(canary), 'splice refusal echoes the canary');
  }
});
t('VP-NO-REQUIRE-GATE-LANE', () => {
  for (const f of ['review-verlauf.cjs', 'review-verlauf-scan.cjs']) {
    const src = fs.readFileSync(path.join(ROOT, '_shared', 'lib', f), 'utf8');
    const reqs = src.split('\n').filter((l) => l.includes('require('));
    for (const l of reqs) ok(/require\('(node:)?[a-z_]+'\)|require\('\.\/review-verlauf-scan\.cjs'\)/.test(l), f + ' imports only core or the scanner: ' + l.trim());
  }
});

console.log('verlauf-parse-checks: ' + pass + ' passed, ' + fail + ' failed');
process.exitCode = fail === 0 ? 0 : 1;
