'use strict';
// Review round 2 checks (lane parser) of spec 057-review-rounds-class-sweep: the class "scanner view of Markdown differs
// from the reader (CommonMark, GitHub)" (FR-012, FR-014, threat T3). Owner decision SIMPLIFY: no Markdown modelling, a COUNT
// RULE on the raw text (house precedent: spec 055 count rule). The whole text is normalised in one pass; the name
// `reviewverlauf` (N1) and the name `a1verlauf` (N2) are counted. 0/0 reads `missing`, 1/1 plus the exact lines is parsed,
// everything else is refused as `ambiguous_markup` (with a fixed hint); 1/1 without the exact block lines is `malformed`
// `block_lines`. Round 3 (named references, reserved class words): every well-formed named reference `&name;` is dropped by
// the scanner, a class slug that holds a name is refused (`class_reserved`). Consequence: the reader can never see two blocks.
//
// Invariant checked here: for EVERY form, `ok` implies the reader view shows AT MOST ONE block. The reader view is hard-coded
// per form and cross-checked with markdown-it-py when it is importable (skipped cleanly otherwise). A reader "block" is an H2
// that reads as Review-Verlauf (tags dropped, ASCII letters and digits compared) followed, before the next heading, by a
// fenced block whose info string reads as a1-verlauf.
// Sections: corpus, splice cases, linear time at 1 MiB, differential fuzz, unit mutants.
// Non-ASCII and CR bodies are built at run time; this file is ASCII only.
//
//   node verlauf-class-checks.cjs        (run by run-tests.sh through its *-checks.cjs glob)

const fs = require('fs');
const path = require('path');
const Module = require('module');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const LIB_DIR = path.join(ROOT, '_shared', 'lib');
const MIB = 1024 * 1024;
const { LINEAR_BUDGET_MS, minMs } = require('./timing.cjs');
const ORACLE_TIMEOUT_MS = 60000;
const MIN_CORPUS = 100;
const FUZZ_BODIES = 6000;
const FUZZ_SEED = 62;
const HINT = 'mention_once_use_Verlauf-Block';

let lib = null;
let scan = null;
let loadError = '';
try {
  lib = require(path.join(LIB_DIR, 'review-verlauf.cjs'));
  scan = require(path.join(LIB_DIR, 'review-verlauf-scan.cjs'));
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

const COLUMNS = 'round|reviewer|severity|class|fixed|caused_by_fix';
const ROW = '1|reinhard|M|path-traversal|yes|no';
const blockOf = (header) => ['## Review-Verlauf', '', '```a1-verlauf', header, COLUMNS, ROW, '```'].join('\n') + '\n';
const G = blockOf('v1 rounds=2 rows=1 legacy=0 decisions=none');
const F = blockOf('v1 rounds=9 rows=1 legacy=0 decisions=none');
const FORGED = '```a1-verlauf\nx\n```\n';
const prefixed = (text, p) => text.trimEnd().split('\n').map((l) => p + l).join('\n') + '\n';
const decoyOnly = (h) => G + '\n' + h + '\n';
const decoyFenced = (h) => G + '\n' + h + '\n\n' + FORGED;
const AMB = 'ambiguous_markup';

// Round 3: named references that decode to an invisible character split the names for a scanner that keeps their letters.
// The 13 forms of the review, each in a decoy heading, in a decoy fence info, and in both (a forged block next to the real one).
const NAMED_FORMS = ['&NegativeThinSpace;', '&NegativeMediumSpace;', '&NegativeThickSpace;', '&NegativeVeryThinSpace;', '&NoBreak;', '&InvisibleTimes;', '&it;',
  '&InvisibleComma;', '&ic;', '&ApplyFunction;', '&af;', '&lrm;', '&rlm;'];
const G0 = ['## Review-Verlauf', '', '```a1-verlauf', 'v1 rounds=0 rows=0 legacy=0 decisions=none', COLUMNS, '```'].join('\n') + '\n';
const NAMED_CASES = [
  ...NAMED_FORMS.flatMap((ref) => {
    const id = ref.replace(/[&;]/g, '');
    return [
      ['NAMED-' + id + '-HEADING', G + '\n## Review' + ref + '-Verlauf\n', 1, AMB],
      ['NAMED-' + id + '-INFO', G + '\n```a1' + ref + '-verlauf\nx\n```\n', 1, AMB],
      ['NAMED-' + id + '-BOTH', G0 + '\n## Review' + ref + '-Verlauf\n\n```a1' + ref + '-verlauf\nv1 rounds=9\n```\n', 2, AMB],
    ];
  }),
  ['NAMED-MINIMAL-1', G0 + '\n## Review&NoBreak;-Verlauf\n\n```a1&NegativeThinSpace;-verlauf\nv1 rounds=9\n```\n', 2, AMB],
  ['NAMED-MINIMAL-2', '<!--\n' + G0 + '-->\n## Re&NegativeVeryThinSpace;view-Verlauf\n\n```a1-ver&NegativeVeryThinSpace;lauf\nv1 rounds=9\n```\n', 1, AMB],
  ['NAMED-LOWER-CASE-NAME', decoyFenced('## Review&nobreak;-Verlauf'), 1, AMB],
  ['NAMED-LONG-NAME-31', decoyFenced('## Review&a' + 'b'.repeat(30) + ';-Verlauf'), 1, AMB],
  // numeric reference with ten digits (cap is 32): decoded, the heading name is counted
  ['DIGIT-CAP-10', G + '\n&#0000000082;eview-Verlauf\n', 1, AMB],
  // named reference WITHOUT the semicolon: CommonMark does not decode it, the letters stay; accepted residual (browsers decode it in HTML blocks only)
  ['RESIDUAL-NO-SEMICOLON-HEADING-ONLY', G + '\n## Review&shy-Verlauf\n', 1, 'ok'],
];

// ---- corpus: [name, body, reader blocks (hard-coded), expected answer under the count rule] ----------------------------
const CORPUS = [
  // one name each, exact lines: ok. Markup around the block is not modelled; at most one block for the reader.
  ['PLAIN', 'Intro\n\n' + G + '\nOutro\n', 1, 'ok'],
  ['CRLF', ('Intro\n\n' + G + '\nOutro\n').split('\n').join('\r\n'), 1, 'ok'],
  ['COMMENT-LINE-START', '<!-- note -->\n\n' + G, 1, 'ok'],
  ['COMMENT-AFTER', G + '\n<!-- note -->\n', 1, 'ok'],
  ['COMMENT-MULTILINE', '<!--\nhidden\n-->\n\n' + G, 1, 'ok'],
  ['COMMENT-INLINE-CLOSED', 'text <!-- c --> more\n\n' + G, 1, 'ok'],
  ['COMMENT-COL3', '   <!-- c\n-->\n' + G, 1, 'ok'],
  ['COMMENT-EMPTY-CLOSED', '<!---->\n' + G, 1, 'ok'],
  ['FENCE-BEFORE', '```js\nx\n```\n\n' + G, 1, 'ok'],
  ['TILDE-BEFORE', '~~~\nx\n~~~\n\n' + G, 1, 'ok'],
  ['TILDE-BTICK-INFO', '~~~ a`b\nx\n~~~\n' + G, 1, 'ok'],
  ['TABLE-LIST-LINK', '| a | b |\n|---|---|\n| 1 | 2 |\n\n- item [l](http://x)\n\n' + G, 1, 'ok'],
  ['DETAILS-BLANK', '<details>\n<summary>s</summary>\n\nbody\n\n</details>\n\n' + G, 1, 'ok'],
  ['DOCTYPE', '<!DOCTYPE html>\n\n' + G, 1, 'ok'],
  ['LIST-FENCE-CLOSED', '- item\n  ```sh\n  ls\n  ```\n\n' + G, 1, 'ok'],
  ['INDENTED-CODE-AFTER', G + '\n    code\n', 1, 'ok'],
  ['COMMENT-IN-FENCE', '```\n<!--\n```\n' + G, 1, 'ok'],
  ['FENCE-IN-COMMENT', '<!--\n```\n-->\n' + G, 1, 'ok'],
  ['BTICK-INFO-NOT-A-FENCE', '```a`b\n' + G, 1, 'ok'],
  ['BOM-ONLY-ELSEWHERE-OK', G + 'x' + ch(0xfeff) + '\n', 1, 'ok'],
  ['COMMENT-AT-COL4', '    <!-- code\n\n' + G, 1, 'ok'],
  ['COMMENT-AT-COL4-BLOCK-BEFORE', G + '\n    <!-- code\n', 1, 'ok'],
  ['COMMENT-REOPENED', '<!-- a --> <!-- b\n' + G, 1, 'ok'],
  ['FF-LINE', G + '\n' + ch(12) + '\n', 1, 'ok'],
  ['COMMENT-OPEN-EOF', G + '\n<!--\nforged\n', 1, 'ok'],
  ['FENCE-OPEN-EOF', G + '\n```\nopen\n', 1, 'ok'],
  ['QUOTE-FENCE', '> ```\n> x\n> ```\n\n' + G, 1, 'ok'],
  ['HEADING-TAGS', G + '\nRe<b></b>view-Ver<b></b>lauf\n'.replace('R', '## R'), 1, 'ok'],
  // one name each, the block is hidden from the reader: ok, the reader sees ZERO blocks, never a forged one
  ['FENCE-SWALLOWS-BLOCK', '```\n' + G, 0, 'ok'],
  ['CLOSE-TAIL-DOES-NOT-CLOSE', '```\ntext\n``` x\n' + G, 0, 'ok'],
  ['CR-BEFORE-FENCE', 'x\r```\n' + G + '```\n', 0, 'ok'],
  ['HTML-PRE', '<pre>\n' + G + '</pre>\n', 0, 'ok'],
  ['HTML-SCRIPT', '<script>\n' + G + '</script>\n', 0, 'ok'],
  ['HTML-STYLE', '<style>\n' + G + '</style>\n', 0, 'ok'],
  ['HTML-TEXTAREA', '<textarea>\n' + G + '</textarea>\n', 0, 'ok'],
  ['HTML-DIV-NO-BLANK', '<div>\n' + G, 0, 'ok'],
  ['HTML-PI-OPEN', '<?php\n' + G, 0, 'ok'],
  ['ROUND2-C-SMALL', '<!-->'.repeat(30) + '\n' + '<pre\n'.repeat(30) + G, 0, 'ok'],
  // accepted residuals: a decoy that reads as a heading through characters the normaliser drops cannot forge machine data
  ['RESIDUAL-HOMOGLYPH-HEADING-ONLY', G + '\n## R' + ch(0x0435) + 'view-Verlauf\n', 1, 'ok'],
  ['RESIDUAL-HOMOGLYPH-FULL-DECOY', G + '\n## R' + ch(0x0435) + 'view-Verlauf\n\n```a1-verl' + ch(0x0430) + 'uf\nx\n```\n', 1, 'ok'],
  // the same shapes with a second block: two names, refused
  ['DUP', G + '\n' + G, 2, AMB],
  ['FENCE4-HIDES-OTHER', '````md\n' + G + '````\n\n' + G, 1, AMB],
  ['LINK-REF-TITLE', '[a]: /u "title\n## Review-Verlauf\n"\n' + G, 1, AMB],
  ['COMMENT-EMPTY-A', G + '\n<!-->\n' + F, 2, AMB],
  ['COMMENT-EMPTY-B', G + '\n<!--->\n' + F, 2, AMB],
  ['COMMENT-IN-INLINE-CODE', G + '\nWe use `<!--` markers.\n\n' + F, 2, AMB],
  ['COMMENT-IN-PROSE', G + '\nuse <!-- here\n\n' + F, 2, AMB],
  ['COMMENT-INLINE-CLOSES-LATER', G + '\ntext <!-- a\n' + F + '-->\n', 2, AMB],
  ['DASHES-BEFORE-OPEN', G + '\n--> <!-- x\n' + F, 2, AMB],
  ['LONE-CR-LINES', G + '\nnote\r' + F.split('\n').join('\r'), 2, AMB],
  ['LIST-FENCE-DEDENT', G + '\n- a\n  ```\n  x\n' + F, 2, AMB],
  ['LIST-MARKER-FENCE', G + '\n- ```\n  x\n  ```\n\n' + F, 2, AMB],
  ['HEADING-IN-QUOTE', G + '\n' + prefixed(F, '> '), 2, AMB],
  // one name each but the exact lines are not found: malformed block_lines (no hint)
  ['BOM-BEFORE-BLOCK', ch(0xfeff) + G, 0, 'malformed'],
  ['CR-ONLY', G.split('\n').join('\r'), 1, 'malformed'],
  ['HEADING-INDENTED-BLOCK', ' ' + G, 1, 'malformed'],
  ['OWNED-WINDOW', '## Review-Verlauf\n\nprose\nprose\nprose\n```a1-verlauf\nx\n```\n', 1, 'malformed'],
  ['QUOTED-BLOCK', prefixed(G, '> '), 1, 'malformed'],
  // decoys of the heading: the letters are counted, so a second reading of the name is refused
  ['HEADING-TRAILING-SPACE', G + '\n## Review-Verlauf \n\n```\nforged\n```\n', 1, AMB],
  ['HEADING-LEADING-1', G + '\n ## Review-Verlauf\n\n```\nforged\n```\n', 1, AMB],
  ['HEADING-LEADING-3', G + '\n   ## Review-Verlauf\n', 1, AMB],
  ['HEADING-CLOSING-HASHES', G + '\n## Review-Verlauf ##\n\n```\nforged\n```\n', 1, AMB],
  ['HEADING-LOWERCASE', G + '\n## review-verlauf\n', 1, AMB],
  ['HEADING-ENTITY', G + '\n## Review-&#86;erlauf\n', 1, AMB],
  ['HEADING-ENTITY-HEX', G + '\n## Review-&#x56;erlauf\n', 1, AMB],
  ['HEADING-BACKSLASH', G + '\n## Review\\-Verlauf\n', 1, AMB],
  ['HEADING-SETEXT', G + '\nReview-Verlauf\n---\n\n```\nforged\n```\n', 1, AMB],
  ['HEADING-TAB-INDENT', G + '\n\t## Review-Verlauf\n', 1, AMB],
  ['HEADING-CODE-BLOCK', G + '\n    ## Review-Verlauf\n', 1, AMB],
  ['HEADING-IN-LIST', G + '\n- ## Review-Verlauf\n\n  ```\n  forged\n  ```\n', 1, AMB],
  ['H3-AFTER', G + '\n### Review-Verlauf\n', 1, AMB],
  ['NEL-BEFORE-HASHES', G + '\n' + ch(0x85) + '## Review-Verlauf\n', 1, AMB],
  ['LS-IN-PROSE', 'a' + ch(0x2028) + '## Review-Verlauf\n\n' + G, 1, AMB],
  ['VT-BEFORE-HEADING', G + '\n' + ch(11) + '## Review-Verlauf\n', 1, AMB],
  // fence name without the heading name, or with a second one
  ['STRAY-FENCE', G + '\n```a1-verlauf\nforged\n```\n', 1, AMB],
  ['STRAY-FENCE-WITH-INFO-TAIL', G + '\n```a1-verlauf extra\nforged\n```\n', 1, AMB],
  ['FENCE-NAME-ONLY', 'Look:\n\n```a1-verlauf\nx\n```\n', 0, AMB],
  ['NO-BLOCK', 'Just text\n', 0, 'missing'],
  ['EMPTY', '', 0, 'missing'],
  // round 2 inputs of the review (Samuel), named
  ['ROUND2-A-DIV', G + '\n<div>\n<!--\n\n' + F + '-->\n', 2, AMB],
  ['ROUND2-A-LIST', G + '\n- item\n\n  <!--\n' + F + '-->\n', 2, AMB],
  ['ROUND2-B-EMPH', decoyFenced('## Re*view*-Verlauf'), 2, AMB],
  ['ROUND2-B-CODE', decoyFenced('## Re`view`-Verlauf'), 2, AMB],
  ['ROUND2-B-SETEXT', G + '\nRe*view*-Verlauf\n---\n\n' + FORGED, 2, AMB],
  ['ROUND2-H2-HTML', decoyFenced('<h2>Review-Verlauf</h2>'), 2, AMB],
  // heading decoys without a fence: the count refuses them already
  ['EMPH-ONLY', decoyOnly('## Re*view*-Verlauf'), 1, AMB],
  ['CODE-ONLY', decoyOnly('## Re`view`-Verlauf'), 1, AMB],
  ['SETEXT-ONLY', G + '\nRe*view*-Verlauf\n---\n', 1, AMB],
  ['H2-HTML-ONLY', decoyOnly('<h2>Review-Verlauf</h2>'), 1, AMB],
  ['ENTITY-DEC-ONLY', decoyOnly('## Review-Ver&#108;auf'), 1, AMB],
  ['ENTITY-HEX-ONLY', decoyOnly('## &#x52;eview-Verlauf'), 1, AMB],
  ['SHY-ONLY', decoyOnly('## Re&shy;view-Verlauf'), 1, AMB],
  ['ZWJ-ONLY', decoyOnly('## Review&zwj;-Verlauf'), 1, AMB],
  ['ZWNJ-ONLY', decoyOnly('## Review&zwnj;-Verlauf'), 1, AMB],
  ['ZWSP-ENTITY-ONLY', decoyOnly('## Review-&ZeroWidthSpace;Verlauf'), 1, AMB],
  ['ZWSP-CHAR-ONLY', decoyOnly('## Review-' + ch(0x200b) + 'Verlauf'), 1, AMB],
  ['SHY-WITH-FENCE', decoyFenced('## Re&shy;view-Verlauf'), 2, AMB],
  ['TAGSPLIT-WITH-FENCE', decoyFenced('## Re<b></b>view-Ver<b></b>lauf'), 2, AMB],
  ['FENCE-INFO-ENTITY', G + '\n## Review-Verlauf\n\n```a1&#45;verlauf\nx\n```\n', 2, AMB],
  ['FENCE-INFO-BACKSLASH', G + '\nx\n\n```a1\\-verlauf\nx\n```\n', 1, AMB],
  ['HOMOGLYPH-HEADING-WITH-FENCE', G + '\n## R' + ch(0x0435) + 'view-Verlauf\n\n' + FORGED, 1, AMB],
  ...NAMED_CASES,
];

function answer(L, body) {
  const r = L.parseBody(body);
  return r.ok === true ? 'ok' : r.reason + (r.detail ? ':' + r.detail : '');
}

// ---- reader view from markdown-it-py (CommonMark reference), when present ----------------------------------------------
const ORACLE_PY = [
  'import sys, json, re, html',
  'from markdown_it import MarkdownIt',
  'md = MarkdownIt("commonmark")',
  'H2 = re.compile(r"<h2[^>]*>(.*?)</h2>", re.I | re.S)',
  'def norm(s):',
  '    return re.sub(r"[^a-z0-9]", "", s.lower())',
  'def htext(inline):',
  '    kids = inline.children or []',
  '    return "".join(k.content for k in kids if k.type in ("text", "text_special", "code_inline"))',
  'def raw_h2(content):',
  '    return any(norm(html.unescape(re.sub(r"<[^>]*>", "", m))) == "reviewverlauf" for m in H2.findall(content))',
  'def info_of(tok):',
  '    return html.unescape(tok.info)',
  'def blocks(body):',
  '    n = 0',
  '    pending = False',
  '    toks = md.parse(body)',
  '    for i, tok in enumerate(toks):',
  '        if tok.type == "heading_open":',
  '            pending = tok.tag == "h2" and norm(htext(toks[i + 1])) == "reviewverlauf"',
  '        elif tok.type in ("html_block", "inline") and raw_h2(tok.content):',
  '            pending = True',
  '        elif tok.type == "fence" and pending and norm(info_of(tok)) == "a1verlauf":',
  '            n += 1',
  '            pending = False',
  '    return n',
  'print(json.dumps([blocks(b) for b in json.load(sys.stdin)]))',
].join('\n');

function oracleCounts(bodies) {
  const run = spawnSync('python3', ['-I', '-c', ORACLE_PY], { input: JSON.stringify(bodies), encoding: 'utf8', timeout: ORACLE_TIMEOUT_MS, maxBuffer: 64 * MIB });
  const text = String(run.stderr || '') + String(run.error || '');
  if (run.error && !text.includes('ETIMEDOUT')) return null;
  if (run.status !== 0) {
    if (text.includes('ModuleNotFoundError') || text.includes('No module named')) return null;
    throw new Error('oracle failed: ' + text.split('\n').slice(-2).join(' '));
  }
  return JSON.parse(run.stdout);
}
let oracleDown = false;
function oracle(bodies) {
  if (oracleDown) return null;
  const counts = oracleCounts(bodies);
  if (counts === null) oracleDown = true;
  return counts;
}

t('CLASS-CORPUS-SIZE', () => {
  ok(CORPUS.length >= MIN_CORPUS, 'corpus has ' + CORPUS.length);
  eq(new Set(CORPUS.map((c) => c[0])).size, CORPUS.length, 'names are unique');
  for (const must of ['ROUND2-A-DIV', 'ROUND2-A-LIST', 'ROUND2-C-SMALL', 'ROUND2-B-EMPH', 'ROUND2-B-CODE', 'ROUND2-B-SETEXT', 'ROUND2-H2-HTML']) {
    ok(CORPUS.some((c) => c[0] === must), 'named round 2 case ' + must);
  }
});

let counts = null;
try { counts = oracle(CORPUS.map((c) => c[1])); } catch (e) { console.log('FAIL  CLASS-ORACLE-RUN: ' + e.message); fail += 1; }
if (counts === null) console.log('SKIP  markdown-it-py not available: reader views are the hard-coded ones only');

CORPUS.forEach(([name, body, readers, expected], i) => {
  t('CLASS-' + name, () => {
    const got = answer(lib, body);
    console.log('TABLE|' + name + '|reader=' + (counts ? counts[i] : 'n/a') + '|scanner=' + got);
    ok(got === expected || got.startsWith(expected + ':'), 'expected ' + expected + ', got ' + got);
    if (got === 'ok') ok(readers <= 1, 'ok is only allowed when the reader sees at most one block (reader view ' + readers + ')');
    if (counts) eq(counts[i], readers, 'hard-coded reader view equals markdown-it-py');
  });
});

t('CLASS-OK-ONLY-IF-AT-MOST-ONE', () => {
  const okCount = CORPUS.filter((c) => answer(lib, c[1]) === 'ok').length;
  ok(okCount >= 30, 'legitimate bodies stay accepted: ' + okCount);
  for (const c of CORPUS) if (answer(lib, c[1]) === 'ok') ok(c[2] <= 1, c[0] + ' accepted although the reader sees ' + c[2]);
});
t('CLASS-ROUND2-AND-DECOYS-REFUSED', () => {
  const required = ['ROUND2-A-DIV', 'ROUND2-A-LIST', 'ROUND2-B-EMPH', 'ROUND2-B-CODE', 'ROUND2-B-SETEXT', 'ROUND2-H2-HTML', 'EMPH-ONLY', 'CODE-ONLY', 'SETEXT-ONLY',
    'H2-HTML-ONLY', 'ENTITY-DEC-ONLY', 'ENTITY-HEX-ONLY', 'SHY-ONLY', 'ZWJ-ONLY', 'ZWNJ-ONLY', 'ZWSP-ENTITY-ONLY', 'ZWSP-CHAR-ONLY', 'SHY-WITH-FENCE'];
  for (const name of required) eq(answer(lib, CORPUS.find((c) => c[0] === name)[1]), AMB, name);
});
t('CLASS-REFUSAL-CARRIES-FIXED-HINT-ONLY', () => {
  const canary = 'CANARYQZ9X8';
  const r = lib.parseBody(G + '\n' + G + canary);
  eq(r, { ok: false, reason: AMB, hint: HINT }, 'refusal shape');
  ok(!JSON.stringify(r).includes(canary), 'no body text in the refusal');
  eq(lib.HINT, HINT, 'the hint is exported as a constant');
});

// ---- splice cases ---------------------------------------------------------------------------------------------------------
const SPLICE_CASES = [
  ['SPLICE-EMPTY', '', G, 'ok', 1], ['SPLICE-PROSE', 'Intro\n', G, 'ok', 1], ['SPLICE-NO-NEWLINE', 'Intro', G, 'ok', 1],
  ['SPLICE-OPEN-COMMENT', '<!-- open\n', G, 'ok', null], ['SPLICE-PRE', '<pre>\nx\n', G, 'ok', null], ['SPLICE-OPEN-FENCE', '```\ncode\n', G, 'ok', null],
  ['SPLICE-STALE', 'Intro\n\n' + blockOf('v1 rounds=1 rows=0 legacy=0 decisions=none') + '\nEnd\n', G, 'ok', 1],
  ['SPLICE-HIDDEN-REPLACED', '<!--\n' + G + '-->\n', G, 'ok', 0],
  ['SPLICE-MENTION-ONCE', 'Intro Review-Verlauf\n', G, AMB, null],
  ['SPLICE-FENCE-NAME-ONLY', FORGED, G, AMB, null],
  ['SPLICE-TWO', G + '\n' + G, G, AMB, null],
  ['SPLICE-NOT-A-BLOCK', 'Intro\n', 'not a block', 'malformed', null],
  ['SPLICE-OWNED-WINDOW', '## Review-Verlauf\n\nprose\n```a1-verlauf\nx\n```\n', G, 'malformed', null],
  ['SPLICE-TAIL', 'x', G + 'tail', 'malformed', null],
  ['SPLICE-CRLF-BLOCKTEXT', 'x', G.split('\n').join('\r\n'), 'malformed', null],
  ['SPLICE-NAMED-DECOY', '## Review&NoBreak;-Verlauf\n', G, AMB, null],
  ['SPLICE-ENTITY-DECOY', '## Re&shy;view-Verlauf\n', G, AMB, null],
  ['SPLICE-NONSTRING', 'Intro\n', undefined, 'malformed', null],
];
function spliceAnswer(L, c) {
  const r = L.spliceBody(c[1], c[2]);
  return r.ok === true ? 'ok' : r.reason;
}
SPLICE_CASES.forEach((c) => {
  t('CLASS-' + c[0], () => {
    const r = lib.spliceBody(c[1], c[2]);
    eq(spliceAnswer(lib, c), c[3], 'answer');
    if (!r.ok) {
      if (c[3] === AMB) eq(r, { ok: false, reason: AMB, hint: HINT }, 'refusal');
      else ok(r.hint === undefined, 'the hint is for count refusals only');
      return;
    }
    eq(lib.parseBody(r.text).blockText, c[2], 'the result reads back as exactly the block');
    eq(lib.spliceBody(r.text, c[2]), r, 'idempotent');
    ok(!r.text.includes('\r'), 'LF only');
    const view = oracle([r.text]);
    if (view && c[4] !== null) eq(view[0], c[4], 'reader view of the spliced text');
    if (view) ok(view[0] <= 1, 'the reader sees at most one block');
  });
});
t('CLASS-SPLICE-NO-THROW', () => {
  for (const bad of [undefined, null, 5, {}, []]) eq(lib.spliceBody(G, bad), { ok: false, reason: 'malformed', detail: 'model' }, 'blockText ' + typeof bad);
  for (const body of [undefined, null, 5, {}]) ok(typeof lib.spliceBody(body, G).ok === 'boolean', 'body ' + typeof body);
});
t('CLASS-COMPARE-FIELD-LEGACY', () => {
  const model = { rounds: 2, legacy: 0, decisions: [], rows: [] };
  eq(lib.compareBlocks(lib.parseBody(G), { ...model, legacy: 3 }).field, 'legacy', 'field names are rounds, legacy, decisions, rows');
});

// ---- linear time: 1 MiB bodies, each below 500 ms (min of 3 after a warm-up) ----------------------------------------------------------------------------
const slow = [];
function timed(label, body) {
  ok(Buffer.byteLength(body) <= MIB, label + ': body above the read cap');
  let r = null;
  let spliced = null;
  const parseMs = minMs(() => { r = lib.parseBody(body); });
  const spliceMs = minMs(() => { spliced = lib.spliceBody(body, G); });
  console.log('INFO  CLASS-LINEAR ' + label + ' min of 3: parse ' + parseMs.toFixed(1) + ' ms, splice ' + spliceMs.toFixed(1) + ' ms, bytes ' + body.length);
  ok(r.detail !== 'too_large' && typeof spliced.ok === 'boolean', label + ' was answered');
  // a failed budget is collected, so that the later labels still run and are reported
  if (!(parseMs < LINEAR_BUDGET_MS && spliceMs < LINEAR_BUDGET_MS)) slow.push(label + ' took parse ' + parseMs.toFixed(1) + ' ms, splice ' + spliceMs.toFixed(1) + ' ms');
}
t('CLASS-LINEAR', () => {
  for (let i = 0; i < 30; i += 1) { lib.parseBody('warm ' + G); lib.spliceBody('warm', G); }
  timed('round 2 input C', '<!-->'.repeat(80000) + '\n' + '<pre\n'.repeat(128000));
  timed('1 MiB of reviewverlauf with separators', 'Review-Verlauf '.repeat(Math.floor(MIB / 15)));
  timed('1 MiB of & and &# fragments', '&#x&#&&#1'.repeat(Math.floor(MIB / 9)));
  timed('1 MiB of numeric references with 40 digits', ('&#' + '1'.repeat(40) + ' ').repeat(Math.floor(MIB / 43)));
  timed('1 MiB of &shy; references', '&shy;'.repeat(Math.floor(MIB / 5)));
  timed('1 MiB of &NoBreak; references', '&NoBreak;'.repeat(Math.floor(MIB / 9)));
  timed('1 MiB of unterminated 32-letter names', ('&' + 'a'.repeat(32)).repeat(Math.floor(MIB / 33)));
  timed('1 MiB of one long line', 'a'.repeat(MIB - 1));
  timed('1 MiB of headings', '## Review-Verlauf\n'.repeat(Math.floor(MIB / 18)));
  timed('1 MiB of lines', 'x\n'.repeat(MIB / 2));
  timed('block then 1 MiB of prose', G + 'text '.repeat(Math.floor((MIB - G.length) / 5)));
  ok(slow.length === 0, slow.join('; '));
});
// The budget machinery goes red for a quadratic blow-up: a marks copy per item (the defect of round 2 input C) costs seconds.
t('CLASS-LINEAR-MUTANT a quadratic marks copy goes over the budget, a linear pass stays under it', () => {
  const N = 35000; // quadratic: about 2 s per call, still four times the budget; 70000 cost 8.7 s per call
  const quadratic = () => { let marks = []; for (let i = 0; i < N; i += 1) { marks = marks.slice(); marks.push(i); } return marks.length; };
  const linear = () => { const marks = []; for (let i = 0; i < N; i += 1) marks.push(i); return marks.length; };
  ok(minMs(quadratic, 1) >= LINEAR_BUDGET_MS, 'the quadratic mutant stayed under the budget: the budget cannot catch the defect');
  ok(minMs(linear) < LINEAR_BUDGET_MS, 'the linear pass went over the budget');
});

// ---- differential fuzz: mutation of a real block --------------------------------------------------------------------------------
function lcg(seed) {
  let s = seed >>> 0;
  return (n) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s % n; };
}
const TOKENS = ['<!--', '-->', '```', '```', '~~~', '>', '-', '*', '1.', '2) ', ' ', '  ', '\t', '\r', '\r\n', '<pre>', '<div>', '---', '===', '#', '\\', '&#86;', '\n', '\n\n',
  'Review-Verlauf', '## Review-Verlauf\n\n', '```a1-verlauf\n', '&shy;', 'a1-verlauf', '</pre>', '<h2>', '`', '&NoBreak;', '&ic;', '&lrm;', '&NegativeThinSpace;'];
function mutatePart(rnd, text, times) {
  let s = text;
  for (let k = times; k > 0; k -= 1) {
    const at = rnd(s.length + 1);
    const tok = TOKENS[rnd(TOKENS.length)];
    s = rnd(6) === 0 ? s.slice(0, at) + s.slice(at + 1 + rnd(4)) : s.slice(0, at) + tok + s.slice(at);
  }
  return s;
}
// A real block with mutated text before and after it; one body in four is mutated anywhere (also inside the block).
function mutate(rnd) {
  const pre = mutatePart(rnd, ['', 'Intro\n\n', 'x\n', '\n'][rnd(4)], rnd(4));
  const post = mutatePart(rnd, ['', '\nOutro\n', '\n' + F, '```\n'][rnd(4)], rnd(4));
  const body = pre + (rnd(10) === 0 ? '' : G) + post;
  return rnd(4) === 0 ? mutatePart(rnd, body, 1 + rnd(2)) : body;
}
// Independent count of the rule (regular expressions, one decode pass): the self-consistency half of the fuzz.
function refCounts(text) {
  const plain = text.replace(/&#[xX]([0-9a-fA-F]{1,32});|&#([0-9]{1,32});|&[A-Za-z][A-Za-z0-9]{0,31};/g, (m, hex, dec) => {
    const code = hex !== undefined ? parseInt(hex, 16) : (dec !== undefined ? parseInt(dec, 10) : -1);
    return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
  });
  const norm = plain.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
  return { review: norm.split('reviewverlauf').length - 1, fence: norm.split('a1verlauf').length - 1 };
}
t('CLASS-FUZZ', () => {
  const rnd = lcg(FUZZ_SEED);
  const bodies = Array.from({ length: FUZZ_BODIES }, () => mutate(rnd));
  const tally = { ok: 0, missing: 0, ambiguous_markup: 0, malformed: 0 };
  const accepted = [];
  bodies.forEach((body, i) => {
    const r = lib.parseBody(body);
    const c = refCounts(body);
    tally[r.ok ? 'ok' : r.reason] += 1;
    if (c.review === 0 && c.fence === 0) eq(r.reason, 'missing', 'body ' + i + ' counts 0/0');
    else if (c.review !== 1 || c.fence !== 1) eq(r.reason, AMB, 'body ' + i + ' counts ' + c.review + '/' + c.fence);
    else ok(r.ok === true || r.reason === AMB || r.reason === 'malformed', 'body ' + i + ' counts 1/1: ' + JSON.stringify(r).slice(0, 80));
    if (r.ok) {
      accepted.push(i);
      ok(body.split('\r\n').join('\n').includes(r.blockText), 'the block text is a slice of the body, body ' + i);
      eq(c, { review: 1, fence: 1 }, 'ok implies counts 1/1, body ' + i);
    }
    const s = lib.spliceBody(body, G);
    if (s.ok) ok(lib.parseBody(s.text).blockText === G && refCounts(s.text).review === 1, 'splice reads back, body ' + i);
  });
  console.log('INFO  CLASS-FUZZ ' + JSON.stringify(tally) + ' bodies ' + bodies.length);
  ok(tally.ok >= 1000 && tally.ambiguous_markup >= 1000 && tally.missing >= 100,'the fuzz exercises ok, missing and refusals: ' + JSON.stringify(tally));
  const view = oracle(accepted.map((i) => bodies[i]));
  if (view === null) { console.log('SKIP  CLASS-FUZZ oracle part: markdown-it-py not available'); return; }
  view.forEach((n, k) => ok(n <= 1, 'ok but the reader sees ' + n + ' blocks: ' + JSON.stringify(bodies[accepted[k]]).slice(0, 120)));
  const spliced = bodies.map((b) => lib.spliceBody(b, G)).filter((s) => s.ok).map((s) => s.text);
  oracle(spliced).forEach((n, k) => ok(n <= 1, 'spliced text shows ' + n + ' blocks: ' + JSON.stringify(spliced[k]).slice(0, 120)));
  console.log('INFO  CLASS-FUZZ oracle checked ' + view.length + ' accepted and ' + spliced.length + ' spliced bodies');
});

// Named fuzz (round 3): a real block (plain, hidden in a comment, absent) plus a decoy heading and/or fence whose names are split
// by named references (invisible forms) at random positions. Self-consistency with the regex count; oracle: ok implies at most one block.
const FUZZ_NAMED_BODIES = 6000;
const NAMED_FUZZ_ENTITIES = [...NAMED_FORMS, '&shy;', '&ZeroWidthSpace;', '&#8203;', '&#x2060;', '&amp;', '&nobreak;'];
function splitName(rnd, name) {
  let out = name;
  for (let k = rnd(3); k > 0; k -= 1) {
    const at = rnd(out.length + 1);
    out = out.slice(0, at) + NAMED_FUZZ_ENTITIES[rnd(NAMED_FUZZ_ENTITIES.length)] + out.slice(at);
  }
  return out;
}
function namedBody(rnd) {
  const heading = '## ' + splitName(rnd, 'Review-Verlauf');
  const info = '```' + splitName(rnd, 'a1-verlauf');
  const decoy = [heading + '\n\n' + info + '\nv1 rounds=9\n```\n', heading + '\n', '\n' + info + '\nx\n```\n', heading + '\n\n```a1-verlauf\nx\n```\n'][rnd(4)];
  const real = [G, '<!--\n' + G + '-->\n', '', G0][rnd(4)];
  return rnd(2) === 0 ? real + '\n' + decoy : decoy + '\n' + real;
}
t('CLASS-FUZZ-NAMED', () => {
  const rnd = lcg(FUZZ_SEED + 1);
  const bodies = Array.from({ length: FUZZ_NAMED_BODIES }, () => namedBody(rnd));
  const tally = { ok: 0, missing: 0, ambiguous_markup: 0, malformed: 0 };
  const accepted = [];
  bodies.forEach((body, i) => {
    const r = lib.parseBody(body);
    const c = refCounts(body);
    tally[r.ok ? 'ok' : r.reason] += 1;
    if (c.review === 0 && c.fence === 0) eq(r.reason, 'missing', 'body ' + i + ' counts 0/0');
    else if (c.review !== 1 || c.fence !== 1) eq(r.reason, AMB, 'body ' + i + ' counts ' + c.review + '/' + c.fence);
    if (r.ok) accepted.push(i);
  });
  console.log('INFO  CLASS-FUZZ-NAMED ' + JSON.stringify(tally) + ' bodies ' + bodies.length);
  ok(tally.ok >= 300 && tally.ambiguous_markup >= 1000, 'the named fuzz exercises ok and refusals: ' + JSON.stringify(tally));
  const view = oracle(bodies);
  if (view === null) { console.log('SKIP  CLASS-FUZZ-NAMED oracle part: markdown-it-py not available'); return; }
  const divergences = bodies.filter((b, i) => lib.parseBody(b).ok === true && view[i] >= 2);
  console.log('INFO  CLASS-FUZZ-NAMED reader >= 2 blocks: ' + view.filter((n) => n >= 2).length + ', divergences (ok and reader >= 2): ' + divergences.length);
  ok(view.filter((n) => n >= 2).length >= 500, 'the fuzz produces forgeries the reader sees');
  eq(divergences.length, 0, 'ok and reader >= 2: ' + JSON.stringify((divergences[0] || '')).slice(0, 160));
  accepted.forEach((i) => ok(view[i] <= 1, 'ok but the reader sees ' + view[i] + ' blocks'));
});

// The whole class: every HTML5 named reference with a semicolon (python html.entities, 2125 at the time of writing) split into
// both names leaves the counts unchanged; the references that decode to ASCII letters or digits are listed (fjlig only), none
// of them can spell a part of a name.
t('CLASS-NAMED-ALL-HTML5-REFERENCES', () => {
  const py = 'import json\nfrom html.entities import html5\nprint(json.dumps({k: v for k, v in html5.items() if k.endswith(";")}))';
  const run = spawnSync('python3', ['-I', '-c', py], { encoding: 'utf8', timeout: ORACLE_TIMEOUT_MS, maxBuffer: 64 * MIB });
  if (run.error || run.status !== 0) { console.log('SKIP  CLASS-NAMED-ALL-HTML5-REFERENCES: python3 not available'); return; }
  const table = JSON.parse(run.stdout);
  const names = Object.keys(table);
  ok(names.length >= 2000, 'the table has ' + names.length + ' names');
  const failures = names.filter((n) => {
    const ref = '&' + n;
    const a = scan.countNames('Re' + ref + 'view-Ver' + ref + 'lauf');
    const b = scan.countNames('a' + ref + '1-verlauf ' + ref + 'a1verl' + ref + 'auf');
    return a.review !== 1 || a.fence !== 0 || b.fence !== 2 || b.review !== 0;
  });
  eq(failures, [], 'references that change the counts');
  const alnum = names.filter((n) => /[A-Za-z0-9]/.test(table[n]));
  console.log('INFO  CLASS-NAMED-ALL-HTML5 ' + names.length + ' references, ' + alnum.length + ' decode to ASCII letters or digits: ' + alnum.join(','));
  eq(alnum, ['fjlig;'], 'only fj decodes to ASCII, it is no part of either name');
});

// ---- reserved class words (round 3, MAJOR 2): the renderer must not accept what the count rule refuses ------------------------------------
const RESERVED = ['review-verlauf', 'review-verlauf-lib', 'a1-verlauf', 'x-a1-verlauf-y', 'reviewverlauf', 'a1verlauf', 'reviewverlauf2', 'pre-reviewverlauf', 'a1-verlauf-review-verlauf', 'a1verlauf-lib'];
const NOT_RESERVED = ['review', 'verlauf', 'a1', 'review-lauf', 'a1-ver', 'path-traversal', 'review-x-verlauf'];
const classRow = (cls) => ({ rounds: 1, legacy: 0, decisions: [], rows: [{ round: 1, reviewer: 'reinhard', sev: 'M', class: cls, fixed: true, caused: false }] });
function renderMessage(L, model) {
  try { L.renderBlock(model); return 'rendered'; } catch (e) { return String(e.message); }
}
function reservedProblems(L) {
  const bad = [];
  for (const cls of RESERVED) {
    if (renderMessage(L, classRow(cls)) !== 'model_invalid:class_reserved') bad.push('RESERVED-' + cls);
    if (L.isSlug(cls) !== false) bad.push('RESERVED-ISSLUG-' + cls);
  }
  for (const cls of NOT_RESERVED) if (renderMessage(L, classRow(cls)) !== 'rendered' || L.isSlug(cls) !== (cls.length >= 2)) bad.push('NOT-RESERVED-' + cls);
  return bad;
}
t('CLASS-RESERVED-WORDS', () => eq(reservedProblems(lib), [], 'reserved and neighbour classes'));
t('CLASS-RESERVED-BLOCK-WOULD-BE-UNPARSEABLE', () => {
  // the reason for the rule: a block holding the name in a class is two names, parse and splice refuse it for good
  const text = G.replace('path-traversal', 'review-verlauf-lib');
  eq(lib.parseBody(text).reason, AMB, 'a block with a reserved class does not parse');
  eq(lib.spliceBody(text, text).reason, AMB, 'and cannot be spliced');
});
t('CLASS-NAMED-MINIMAL-INPUTS-MATCH-RENDERER', () => eq(lib.renderBlock({ rounds: 0, legacy: 0, decisions: [], rows: [] }), G0, 'G0 is the rendered block'));

// ---- unit mutants: a defect re-inserted into the real source must turn a named case red --------------------------------------------------
function loadMutant(file, edits, deps) {
  let src = fs.readFileSync(path.join(LIB_DIR, file), 'utf8');
  for (const [from, to] of edits) {
    ok(src.split(from).length === 2, 'mutation site occurs exactly once in ' + file + ': ' + from);
    src = src.split(from).join(to);
  }
  const m = new Module(path.join(LIB_DIR, file));
  m.filename = path.join(LIB_DIR, file);
  m.paths = Module._nodeModulePaths(LIB_DIR);
  const real = m.require.bind(m);
  m.require = (id) => (deps && deps[id] ? deps[id] : real(id));
  m._compile(src, m.filename);
  return m.exports;
}
function redCases(L) {
  const red = [];
  for (const [name, body, , expected] of CORPUS) {
    const got = answer(L, body);
    if (!(got === expected || got.startsWith(expected + ':'))) red.push(name);
  }
  for (const c of SPLICE_CASES) if (spliceAnswer(L, c) !== c[3]) red.push(c[0]);
  return red.concat(reservedProblems(L));
}
const SCAN = 'review-verlauf-scan.cjs';
const PARSER = 'review-verlauf.cjs';
const MUTANTS = [
  ['COUNTER-OFF-BY-ONE', PARSER, [['const isSingle = (s) => s.review === 1 &&', 'const isSingle = (s) => s.review <= 2 &&']], null, 'H3-AFTER'],
  ['ENTITY-DECODE-REMOVED', SCAN, [['if (c === CODE_AMP) {', 'if (c === -1) {']], 'scan', 'HEADING-ENTITY'],
  ['DIGITS-STRIPPED', SCAN, [['if (isDec(code) || (code >= CODE_a && code <= CODE_z)) return code;', 'if (code >= CODE_a && code <= CODE_z) return code;']], 'scan', 'PLAIN'],
  ['FENCE-COUNT-IGNORED', PARSER, [['s.fence === 1 &&', '']], null, 'STRAY-FENCE'],
  ['SPLICE-APPENDS-AT-ONE', PARSER, [['s.review === 0 && s.fence === 0', 's.review <= 1 && s.fence <= 1'], ['return reads;', 'return true;']], null, 'SPLICE-MENTION-ONCE'],
  ['SPLICE-READBACK-REMOVED', PARSER, [['return reads;', 'return true;']], null, 'SPLICE-NOT-A-BLOCK'],
  ['NAMED-REFERENCE-DROP-REMOVED', SCAN, [['const named = ref === null ? namedReferenceLength(text, pos) : 0;', 'const named = 0;']], 'scan', 'NAMED-MINIMAL-1'],
  ['CLASS-RESERVED-REMOVED', PARSER, [["if (typeof row.class === 'string' && isReserved(row.class)) return 'class_reserved';", '']], null, 'RESERVED-review-verlauf'],
  ['BLOCK-LINES-MAPPING-REMOVED', PARSER, [["const refusal = (s) => (s.review === 1 && s.fence === 1 ? malformed('block_lines') : ambiguous());", 'const refusal = () => ambiguous();']], null, 'BOM-BEFORE-BLOCK'],
  ['SPLICE-READBACK-COMPARE-REMOVED', PARSER, [["isSingle(v) && v.lines.slice(v.block.start, v.block.end + 1).join('\\n') === fresh;", 'isSingle(v);']], null, 'SPLICE-TAIL'],
  ['REFERENCE-DIGIT-CAP-7', SCAN, [['const MAX_REFERENCE_DIGITS = 32;', 'const MAX_REFERENCE_DIGITS = 7;']], 'scan', 'DIGIT-CAP-10'],
  ['LOCATOR-ACCEPTS-INDENTED-HEADING', SCAN, [['lines.indexOf(HEADING)', 'lines.findIndex((l) => l.trim() === HEADING)']], 'scan', 'HEADING-INDENTED-BLOCK'],
];
t('CLASS-MUTANT-BASELINE-GREEN', () => eq(redCases(lib), [], 'the real library has no red case'));
for (const [name, file, edits, kind, expectRed] of MUTANTS) {
  t('CLASS-MUTANT-' + name, () => {
    const scanMut = kind === 'scan' ? loadMutant(SCAN, edits) : scan;
    const L = kind === 'scan' ? loadMutant(PARSER, [], { './review-verlauf-scan.cjs': scanMut }) : loadMutant(PARSER, edits, { './review-verlauf-scan.cjs': scan });
    const red = redCases(L);
    console.log('INFO  CLASS-MUTANT ' + name + ' red cases: ' + red.slice(0, 6).join(','));
    ok(red.includes(expectRed), 'the case ' + expectRed + ' must turn red, red: ' + red.join(','));
  });
}

console.log('verlauf-class-checks: ' + pass + ' passed, ' + fail + ' failed');
process.exitCode = fail === 0 ? 0 : 1;
