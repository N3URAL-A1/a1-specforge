'use strict';
// Review round 1 checks (lane parser) of spec 057-review-rounds-class-sweep: the class "scanner vs renderer divergence"
// (FR-012, FR-014, threat T3: never first-wins or last-wins). Whenever the scanner and the reader (GitHub, CommonMark)
// may count the Review-Verlauf blocks differently, parseBody must refuse; it may answer `ok` only for a body in which
// the reader sees exactly one block. Differential corpus with hard-coded reader views, a test-time cross-check against
// markdown-it-py (skips cleanly when python3 or the module is absent), mutant guards, splice read-back checks.
// Non-ASCII and CR bodies are built at run time; this file is ASCII only.
//
//   node verlauf-class-checks.cjs        (run by run-tests.sh through its *-checks.cjs glob)

const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const MIB = 1024 * 1024;
const LINEAR_BUDGET_MS = 1000;
const ORACLE_TIMEOUT_MS = 20000;
const MIN_CORPUS = 40;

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

const COLUMNS = 'round|reviewer|severity|class|fixed|caused_by_fix';
const ROW = '1|reinhard|M|path-traversal|yes|no';
const blockOf = (header) => ['## Review-Verlauf', '', '```a1-verlauf', header, COLUMNS, ROW, '```'].join('\n') + '\n';
const G = blockOf('v1 rounds=2 rows=1 legacy=0 decisions=none');
const F = blockOf('v1 rounds=9 rows=1 legacy=0 decisions=none');
const prefixed = (text, p) => text.trimEnd().split('\n').map((l) => p + l).join('\n') + '\n';

// ---- the class: [name, body, readers (H2 "Review-Verlauf" the reader shows), expected scanner answer] ------------------
// expected is 'ok' or the refusal reason. The invariant: ok only when readers === 1.
const CORPUS = [
  // legitimate bodies: stay ok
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
  ['FENCE4-HIDES-OTHER', '````md\n' + G + '````\n\n' + G, 1, 'ok'],
  ['COMMENT-IN-FENCE', '```\n<!--\n```\n' + G, 1, 'ok'],
  ['FENCE-IN-COMMENT', '<!--\n```\n-->\n' + G, 1, 'ok'],
  ['BTICK-INFO-NOT-A-FENCE', '```a`b\n' + G, 1, 'ok'],
  ['H3-AFTER', G + '\n### Review-Verlauf\n', 1, 'ok'],
  ['NEL-BEFORE-HASHES', G + '\n' + ch(0x85) + '## Review-Verlauf\n', 1, 'ok'],
  ['LS-IN-PROSE', 'a' + ch(0x2028) + '## Review-Verlauf\n\n' + G, 1, 'ok'],
  ['BOM-BEFORE-BLOCK', ch(0xfeff) + G, 0, 'ambiguous_markup'],
  ['BOM-ONLY-ELSEWHERE-OK', G + 'x' + ch(0xfeff) + '\n', 1, 'ok'],
  // class (a): comment forms the scanner does not model
  ['COMMENT-EMPTY-A', G + '\n<!-->\n' + F, 2, 'ambiguous_markup'],
  ['COMMENT-EMPTY-B', G + '\n<!--->\n' + F, 2, 'ambiguous_markup'],
  ['COMMENT-IN-INLINE-CODE', G + '\nWe use `<!--` markers.\n\n' + F, 2, 'ambiguous_markup'],
  ['COMMENT-IN-PROSE', G + '\nuse <!-- here\n\n' + F, 2, 'ambiguous_markup'],
  ['COMMENT-INLINE-CLOSES-LATER', G + '\ntext <!-- a\n' + F + '-->\n', 2, 'ambiguous_markup'],
  ['DASHES-BEFORE-OPEN', G + '\n--> <!-- x\n' + F, 2, 'ambiguous_markup'],
  ['COMMENT-AT-COL4', '    <!-- code\n\n' + G, 1, 'missing'],
  ['COMMENT-AT-COL4-BLOCK-BEFORE', G + '\n    <!-- code\n', 1, 'ambiguous_markup'],
  ['COMMENT-REOPENED', '<!-- a --> <!-- b\n' + G, 1, 'missing'],
  // class (b): line ends and control characters
  ['LONE-CR-LINES', G + '\nnote\r' + F.split('\n').join('\r'), 2, 'ambiguous_markup'],
  ['CR-BEFORE-FENCE', 'x\r```\n' + G + '```\n', 0, 'ambiguous_markup'],
  ['CR-ONLY', G.split('\n').join('\r'), 1, 'ambiguous_markup'],
  ['VT-BEFORE-HEADING', G + '\n' + ch(11) + '## Review-Verlauf\n', 1, 'ambiguous_markup'],
  ['FF-LINE', G + '\n' + ch(12) + '\n', 1, 'ambiguous_markup'],
  // class (c): comment or fence open at the end
  ['COMMENT-OPEN-EOF', G + '\n<!--\nforged\n', 1, 'ambiguous_markup'],
  ['FENCE-OPEN-EOF', G + '\n```\nopen\n', 1, 'ambiguous_markup'],
  ['FENCE-SWALLOWS-BLOCK', '```\n' + G, 0, 'missing'],
  ['CLOSE-TAIL-DOES-NOT-CLOSE', '```\ntext\n``` x\n' + G, 0, 'missing'],
  // class (d): headings that read as the same H2
  ['HEADING-TRAILING-SPACE', G + '\n## Review-Verlauf \n\n```\nforged\n```\n', 2, 'ambiguous_markup'],
  ['HEADING-LEADING-1', G + '\n ## Review-Verlauf\n\n```\nforged\n```\n', 2, 'ambiguous_markup'],
  ['HEADING-LEADING-3', G + '\n   ## Review-Verlauf\n', 2, 'ambiguous_markup'],
  ['HEADING-CLOSING-HASHES', G + '\n## Review-Verlauf ##\n\n```\nforged\n```\n', 2, 'ambiguous_markup'],
  ['HEADING-LOWERCASE', G + '\n## review-verlauf\n', 2, 'ambiguous_markup'],
  ['HEADING-ENTITY', G + '\n## Review-&#86;erlauf\n', 2, 'ambiguous_markup'],
  ['HEADING-ENTITY-HEX', G + '\n## Review-&#x56;erlauf\n', 2, 'ambiguous_markup'],
  ['HEADING-TAGS', G + '\n## Re<b></b>view-Ver<b></b>lauf\n', 2, 'ambiguous_markup'],
  ['HEADING-BACKSLASH', G + '\n## Review\\-Verlauf\n', 2, 'ambiguous_markup'],
  ['HEADING-SETEXT', G + '\nReview-Verlauf\n---\n\n```\nforged\n```\n', 2, 'ambiguous_markup'],
  ['HEADING-TAB-INDENT', G + '\n\t## Review-Verlauf\n', 1, 'ambiguous_markup'],
  ['HEADING-CODE-BLOCK', G + '\n    ## Review-Verlauf\n', 1, 'ambiguous_markup'],
  ['HEADING-IN-LIST', G + '\n- ## Review-Verlauf\n\n  ```\n  forged\n  ```\n', 2, 'ambiguous_markup'],
  ['HEADING-IN-QUOTE', G + '\n' + prefixed(F, '> '), 2, 'ambiguous_markup'],
  // class (e): HTML blocks hide markdown
  ['HTML-PRE', '<pre>\n' + G + '</pre>\n', 0, 'ambiguous_markup'],
  ['HTML-SCRIPT', '<script>\n' + G + '</script>\n', 0, 'ambiguous_markup'],
  ['HTML-STYLE', '<style>\n' + G + '</style>\n', 0, 'ambiguous_markup'],
  ['HTML-TEXTAREA', '<textarea>\n' + G + '</textarea>\n', 0, 'ambiguous_markup'],
  ['HTML-DIV-NO-BLANK', '<div>\n' + G, 0, 'ambiguous_markup'],
  ['HTML-PI-OPEN', '<?php\n' + G, 0, 'ambiguous_markup'],
  // fences in containers and indented fences
  ['LIST-FENCE-DEDENT', G + '\n- a\n  ```\n  x\n' + F, 2, 'ambiguous_markup'],
  ['LIST-MARKER-FENCE', G + '\n- ```\n  x\n  ```\n\n' + F, 2, 'ambiguous_markup'],
  ['QUOTE-FENCE', '> ```\n> x\n> ```\n\n' + G, 1, 'ambiguous_markup'],
  // other refusals that stay what they were
  ['DUP', G + '\n' + G, 2, 'duplicate_block'],
  ['LINK-REF-TITLE', '[a]: /u "title\n## Review-Verlauf\n"\n' + G, 2, 'duplicate_block'],
  ['STRAY-FENCE', G + '\n```a1-verlauf\nforged\n```\n', 1, 'stray_fence'],
  ['STRAY-FENCE-WITH-INFO-TAIL', G + '\n```a1-verlauf extra\nforged\n```\n', 1, 'stray_fence'],
  ['OWNED-WINDOW', '## Review-Verlauf\n\nprose\nprose\nprose\n```a1-verlauf\nx\n```\n', 1, 'stray_fence'],
  ['NO-BLOCK', 'Just text\n', 0, 'missing'],
  ['EMPTY', '', 0, 'missing'],
];

function answer(r) {
  return r.ok === true ? 'ok' : r.reason + (r.detail ? ':' + r.detail : '');
}

// ---- reader view from markdown-it-py (CommonMark reference), when present ----------------------------------------------
const ORACLE_PY = [
  'import sys, json',
  'from markdown_it import MarkdownIt',
  'md = MarkdownIt("commonmark")',
  'out = []',
  'for body in json.load(sys.stdin):',
  '    toks = md.parse(body)',
  '    n = 0',
  '    for i, tok in enumerate(toks):',
  '        if tok.type == "heading_open" and tok.tag == "h2":',
  '            kids = toks[i + 1].children or []',
  '            text = "".join(k.content for k in kids if k.type in ("text", "text_special"))',
  '            if text.strip().lower() == "review-verlauf":',
  '                n += 1',
  '    out.append(n)',
  'print(json.dumps(out))',
].join('\n');

function oracleCounts(bodies) {
  const run = spawnSync('python3', ['-I', '-c', ORACLE_PY], { input: JSON.stringify(bodies), encoding: 'utf8', timeout: ORACLE_TIMEOUT_MS });
  if (run.error || run.status !== 0) {
    const text = String(run.stderr || '') + String(run.error || '');
    if (run.error || text.includes('ModuleNotFoundError') || text.includes('No module named')) return null;
    throw new Error('oracle failed: ' + text.split('\n').slice(-2).join(' '));
  }
  return JSON.parse(run.stdout);
}

t('CLASS-CORPUS-SIZE', () => {
  ok(CORPUS.length >= MIN_CORPUS, 'corpus has ' + CORPUS.length);
  eq(new Set(CORPUS.map((c) => c[0])).size, CORPUS.length, 'names are unique');
});

const counts = (() => { try { return oracleCounts(CORPUS.map((c) => c[1])); } catch (e) { console.log('FAIL  CLASS-ORACLE-RUN: ' + e.message); fail += 1; return null; } })();
if (counts === null) console.log('SKIP  markdown-it-py not available: reader views are the hard-coded ones only');

CORPUS.forEach(([name, body, readers, expected], i) => {
  t('CLASS-' + name, () => {
    const got = answer(lib.parseBody(body));
    console.log('TABLE|' + name + '|reader=' + (counts ? counts[i] : 'n/a') + '|scanner=' + got);
    ok(got === expected || got.startsWith(expected + ':'), 'expected ' + expected + ', got ' + got);
    if (got === 'ok') ok(readers === 1, 'ok is only allowed when the reader sees exactly one block (reader view ' + readers + ')');
    if (counts) eq(counts[i], readers, 'hard-coded reader view equals markdown-it-py');
  });
});

t('CLASS-SPLIT-OK-ONLY-IF-ONE', () => {
  const okCount = CORPUS.filter((c) => answer(lib.parseBody(c[1])) === 'ok').length;
  ok(okCount >= 20, 'legitimate bodies stay accepted: ' + okCount);
  for (const c of CORPUS) if (answer(lib.parseBody(c[1])) === 'ok') ok(c[2] === 1, c[0] + ' accepted although the reader sees ' + c[2]);
});

// ---- survivors of the first review: guards pinned by a test that goes red without them ----------------------------------
t('CLASS-MUTANT-CLOSETAIL', () => {
  eq(scan.scanBody('```\ntext\n``` x\n' + G).candidates.length, 0, 'a closing fence line with text after it does not close');
  eq(scan.scanBody('```\ntext\n```  \n' + G).candidates.length, 1, 'trailing blanks still close');
});
t('CLASS-MUTANT-BTICKINFO', () => {
  eq(scan.scanBody('```a`b\n' + G).candidates.length, 1, 'a backtick fence with a backtick in its info is no fence');
  eq(scan.scanBody('~~~a`b\n' + G).candidates.length, 0, 'a tilde fence may carry a backtick');
});
t('CLASS-MUTANT-OWNEDWINDOW', () => {
  const far = '## Review-Verlauf\n\nprose\nprose\nprose\nprose\n```a1-verlauf\nx\n```\n';
  eq(lib.parseBody(far).reason, 'stray_fence', 'the block fence is owned only directly after the heading');
  const near = lib.parseBody(G);
  ok(near.ok === true, 'the owned fence of a real block is not stray');
});

// ---- scanner marks and read-back of the splice ---------------------------------------------------------------------------
t('CLASS-UNTERMINATED-USED', () => {
  eq(scan.scanBody(G + '<!--\nx\n').unterminated, true, 'comment open at the end');
  eq(scan.scanBody(G + '```\nx\n').unterminated, true, 'fence open at the end');
  eq(scan.scanBody(G).unterminated, false, 'closed block');
  eq(scan.scanBody(G).marks, [], 'no mark for a clean block');
});
t('CLASS-BOM-IS-MARKED', () => {
  eq(scan.scanBody(ch(0xfeff) + G).candidates.length, 1, 'the scanner drops one BOM from the lines');
  eq(scan.scanBody(ch(0xfeff) + G).marks, ['bom'], 'and marks it: readers differ');
  eq(lib.parseBody(ch(0xfeff) + '```a1-verlauf\nx\n```\n').reason, 'ambiguous_markup', 'BOM next to a stray fence');
  eq(lib.spliceBody(ch(0xfeff) + 'Intro\n', G).reason, 'ambiguous_markup', 'splice refuses a BOM body');
  eq(lib.parseBody(ch(0xfeff) + 'Intro\n').reason, 'missing', 'no candidate: missing');
});
const SPLICE_BODIES = [
  ['EMPTY', ''], ['PROSE', 'Intro\n'], ['NO-NEWLINE', 'Intro'], ['COMMENT-CLOSED', '<!-- a -->\n'], ['DETAILS', '<details>\n<summary>x</summary>\n'],
  ['LIST', '- a\n  more\n'], ['QUOTE', '> a\n'], ['CODE', '    code\n'], ['LINK-REF', '[a]: /u\n'], ['TABLE', '| a |\n|---|\n| 1 |\n'],
  ['STALE', blockOf('v1 rounds=1 rows=0 legacy=0 decisions=none')],
  ['UNCLOSED-COMMENT', 'text\n<!--\nnote\n'], ['INLINE-OPEN', 'We use `<!--` markers.\n'], ['OPEN-FENCE', '```\ncode\n'],
  ['DASH-OPEN', '--> <!-- x\n'], ['SHORT-COMMENT', '<!-->\n'], ['CR', 'a\rb\n'], ['PRE', '<pre>\nx\n'], ['LOOKALIKE', '## Review-Verlauf \n'],
  ['LIST-FENCE-DEDENT', '- a\n  ```\n  x\n'], ['LIST-MARKER-FENCE', '- ```\n  x\n  ```\n'],
];
t('CLASS-SPLICE-READS-BACK-AS-ONE', () => {
  let accepted = 0;
  let refused = 0;
  for (const [name, body] of SPLICE_BODIES) {
    const r = lib.spliceBody(body, G);
    if (!r.ok) { refused += 1; ok(['ambiguous_markup', 'malformed', 'duplicate_block', 'stray_fence'].includes(r.reason), name + ' refusal reason'); continue; }
    accepted += 1;
    const back = lib.parseBody(r.text);
    ok(back.ok === true && back.blockText === G, name + ': the appended block must be seen as exactly one block');
    eq(oracleCounts([r.text]) || [1], [1], name + ': the reader sees exactly one block');
  }
  ok(accepted >= 8 && refused >= 8, 'both outcomes are exercised: ' + accepted + '/' + refused);
});
t('CLASS-SPLICE-REFUSES-OPEN-AND-AMBIGUOUS', () => {
  for (const name of ['UNCLOSED-COMMENT', 'INLINE-OPEN', 'OPEN-FENCE', 'DASH-OPEN', 'SHORT-COMMENT', 'CR', 'PRE', 'LOOKALIKE', 'LIST-FENCE-DEDENT', 'LIST-MARKER-FENCE']) {
    const body = SPLICE_BODIES.find((b) => b[0] === name)[1];
    eq(lib.spliceBody(body, G), { ok: false, reason: 'ambiguous_markup' }, name);
  }
  eq(lib.spliceBody(G + '<!--\nx\n', G).reason, 'ambiguous_markup', 'a block followed by an open comment');
});
t('CLASS-SPLICE-NO-THROW', () => {
  for (const bad of [undefined, null, 5, {}, []]) eq(lib.spliceBody(G, bad), { ok: false, reason: 'malformed', detail: 'model' }, 'blockText ' + typeof bad);
  eq(lib.spliceBody('x', 'not a block').reason, 'ambiguous_markup', 'a text that is no block cannot be read back');
});
t('CLASS-COMPARE-FIELD-LEGACY', () => {
  const model = { rounds: 2, legacy: 0, decisions: [], rows: [] };
  eq(lib.compareBlocks(lib.parseBody(G), { ...model, legacy: 3 }).field, 'legacy', 'field names are rounds, legacy, decisions, rows');
});

// ---- linear time for the new helpers --------------------------------------------------------------------------------------
function timed(label, body) {
  ok(Buffer.byteLength(body) <= MIB, label + ': body above the read cap');
  const t0 = Date.now();
  const r = lib.parseBody(body);
  const ms = Date.now() - t0;
  console.log('INFO  CLASS-LINEAR ' + label + ' ' + ms + ' ms');
  ok(r.detail !== 'too_large' && ms < LINEAR_BUDGET_MS, label + ' took ' + ms + ' ms');
}
t('CLASS-LINEAR', () => {
  timed('entity openers in a heading', '## ' + '&#'.repeat(400000));
  timed('tag openers in a heading', '## ' + '<'.repeat(900000));
  timed('quote marks in one line', '> '.repeat(400000) + '## Review-Verlauf\n' + G);
  timed('list markers in one line', '- '.repeat(400000));
  timed('setext candidates', 'Review-Verlauf\n---\n'.repeat(40000));
  timed('indented fences', '  ```\n'.repeat(120000));
  timed('html tag lines', '<div>\n'.repeat(120000) + G);
});

console.log('verlauf-class-checks: ' + pass + ' passed, ' + fail + ' failed');
process.exitCode = fail === 0 ? 0 : 1;
