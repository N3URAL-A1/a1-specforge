'use strict';
// ci-yaml — a restricted, dependency-free YAML reader for GitHub workflow files (spec 036-ci-cost-guard
// FR-010). It reads exactly the subset below and REFUSES everything else with an error that names the
// line; it never skips a construct silently.
//
// Supported: block maps, block sequences (also at the indent of their parent key), single-line flow
// collections, plain / single-quoted / double-quoted scalars on one line, comments, block scalars
// (| |- |+ > >- >+, read as strings), one leading `---`, CRLF, BOM.
// Refused (CI-000): anchors, aliases, tags, directives, a second document (`---` after content, `...`),
// multi-line flow collections, multi-line quoted or plain scalars, complex keys (`? `), tab indentation,
// duplicate keys, the merge key `<<`, block-scalar indentation indicators, nesting deeper than MAX_DEPTH,
// control characters, a byte order mark inside the file, a lone carriage return, a tab after a
// sequence dash, a flow indicator glued to a key colon (`{a:[]}`), a `- ` or an indicator character
// (`| > % @ backtick , ] }`) where a plain scalar should start. A tab after a key colon is a separator
// (YAML 1.2), exactly like a space. Class rule: a line or flow item that real YAML reads as something
// other than a plain scalar is either parsed as YAML does or refused, never kept as a plain scalar.
//
// Result of parse(text):
//   { ok: true, value, node, comments }          or      { ok: false, line, reason }
//   value    plain JS data. Maps are null-prototype objects (a key `__proto__` is just a key; test with
//            Object.prototype.hasOwnProperty.call). The key `on` is the STRING "on" (never `true`).
//            Scalars: unquoted true/false -> boolean, integers/floats -> number, ~ / null / empty ->
//            null; everything else and every quoted scalar -> string. Block scalars -> string.
//   node     the same tree with 1-based line numbers: { t: 'm', line, entries: [{ key, line, node }] },
//            { t: 'q', line, items: [node] }, { t: 's', line, value }. Use lineOf() instead of walking it.
//   comments [{ line, text }] in file order; text is what follows `#`, trimmed. `#` inside quotes,
//            inside block scalars or glued to a word (a#b) is not a comment.
// `reason` is a fixed phrase; it never echoes file content.

const MAX_DEPTH = 64;
const MERGE_KEY = '<<';
// C0 controls except tab/LF/CR, DEL, C1 controls except NEL, BOM, U+FFFE/U+FFFF: not YAML 1.2 printable.
const BAD_CHAR_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u0080-\u0084\u0086-\u009F\uFEFF\uFFFE\uFFFF]/;

class YamlError extends Error {
  constructor(line, reason) {
    super(reason);
    this.line = line;
    this.reason = reason;
  }
}
const fail = (line, reason) => { throw new YamlError(line, reason); };

const sc = (value, line) => ({ t: 's', value, line });
const sq = (items, line) => ({ t: 'q', items, line });
const mp = (entries, line) => ({ t: 'm', entries, line });

function toValue(node) {
  if (node.t === 's') return node.value;
  if (node.t === 'q') return node.items.map(toValue);
  const out = Object.create(null);
  for (const e of node.entries) out[e.key] = toValue(e.node);
  return out;
}

// key -> entry index per map node, built on first use (a map of 85,000 jobs is looked up 85,000 times).
const ENTRY_INDEX = new WeakMap();
function entryOf(node, key) {
  let idx = ENTRY_INDEX.get(node);
  if (!idx) {
    idx = new Map();
    for (const e of node.entries) idx.set(e.key, e);
    ENTRY_INDEX.set(node, idx);
  }
  return idx.get(key) || null;
}

/** Line (1-based) of a map key or sequence item at `path` (keys and indexes), or null when absent. */
function lineOf(node, path) {
  let cur = node;
  let line = node ? node.line : null;
  for (const seg of path) {
    if (!cur) return null;
    if (cur.t === 'm' && typeof seg === 'string') {
      const e = entryOf(cur, seg);
      if (!e) return null;
      line = e.line; cur = e.node;
    } else if (cur.t === 'q' && Number.isInteger(seg) && seg >= 0 && seg < cur.items.length) {
      cur = cur.items[seg]; line = cur.line;
    } else return null;
  }
  return line;
}

function typedScalar(raw) {
  if (raw === '' || raw === '~' || /^(null|Null|NULL)$/.test(raw)) return null;
  if (/^(true|True|TRUE)$/.test(raw)) return true;
  if (/^(false|False|FALSE)$/.test(raw)) return false;
  if (/^([-+]?[0-9]+|0x[0-9a-fA-F]+|0o[0-7]+)$/.test(raw)) { const n = Number(raw.replace(/^\+/, '')); return Number.isSafeInteger(n) ? n : raw; }
  if (/^[-+]?([0-9]+\.[0-9]*|\.[0-9]+|[0-9]+)([eE][-+]?[0-9]+)?$/.test(raw)) return Number(raw);
  return raw;
}

const ESCAPES = { n: '\n', t: '\t', r: '\r', 0: '\0', '\\': '\\', '"': '"', '/': '/', ' ': ' ' };

/** readQuoted(text, pos, line) -> { value, end } for a quote opening at text[pos]; one line only. */
function readQuoted(text, pos, line) {
  const q = text[pos];
  let out = '';
  for (let i = pos + 1; i < text.length; i++) {
    const c = text[i];
    if (q === "'") {
      if (c === "'") { if (text[i + 1] === "'") { out += "'"; i++; continue; } return { value: out, end: i + 1 }; }
      out += c; continue;
    }
    if (c === '"') return { value: out, end: i + 1 };
    if (c !== '\\') { out += c; continue; }
    const e = text[i + 1];
    if (Object.prototype.hasOwnProperty.call(ESCAPES, e)) { out += ESCAPES[e]; i++; continue; }
    const hex = e === 'x' ? 2 : e === 'u' ? 4 : 0;
    const digits = hex ? text.slice(i + 2, i + 2 + hex) : '';
    if (!hex || !new RegExp(`^[0-9a-fA-F]{${hex}}$`).test(digits)) fail(line, 'unsupported escape sequence in a quoted scalar');
    out += String.fromCharCode(parseInt(digits, 16)); i += 1 + hex;
  }
  return fail(line, 'multi-line quoted scalar is not supported');
}

function opensQuote(s, i) {
  let j = i - 1;
  if (j < 0) return true;
  if (!/\s/.test(s[j])) return '[{,'.includes(s[j]);
  while (j >= 0 && /\s/.test(s[j])) j--;
  return j < 0 || ':-,[{'.includes(s[j]);
}

/** Splits a trailing comment off one line (quotes count only where a scalar starts). */
function stripComment(s) {
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (quote === '"' && c === '\\') i++;
      else if (c === quote) { if (quote === "'" && s[i + 1] === "'") i++; else quote = null; }
    } else if ((c === '"' || c === "'") && opensQuote(s, i)) quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(s[i - 1]))) return { text: s.slice(0, i).replace(/\s+$/, ''), comment: s.slice(i + 1).trim() };
  }
  return { text: s.replace(/\s+$/, ''), comment: null };
}

const isSeqLine = (t) => /^-([ \t]|$)/.test(t);

/** `key: rest` -> { key, rest } or null. Flow starts and anchors are never keys. */
function keySplit(t, line) {
  if (t[0] === '[' || t[0] === '{') return null;
  if (t[0] === '"' || t[0] === "'") {
    const q = readQuoted(t, 0, line);
    let j = q.end;
    while (t[j] === ' ' || t[j] === '\t') j++;
    if (t[j] !== ':' || (j + 1 < t.length && t[j + 1] !== ' ' && t[j + 1] !== '\t')) return null;
    return { key: q.value, rest: t.slice(j + 1).trim() };
  }
  // The `s` flag: `.` must also match U+2028/U+2029, which are ordinary characters in YAML 1.2.
  const m = /^(.*?):(?:[ \t]+(.*))?$/s.exec(t);
  if (!m) return null;
  const key = m[1].trim();
  if (key === '') fail(line, 'empty mapping key');
  if (/^[|>]/.test(key)) fail(line, 'a block scalar indicator cannot start a mapping key');
  if (key === MERGE_KEY) fail(line, 'merge key is not supported');
  return { key, rest: (m[2] || '').trim() };
}

function rejectStart(t, line) {
  if (/^[&*!]/.test(t)) fail(line, 'anchor, alias or tag is not supported');
  if (/^\?(\s|$)/.test(t)) fail(line, 'complex mapping key is not supported');
  if (/^[%@`\],}]/.test(t)) fail(line, 'an indicator character cannot start a plain scalar');
}

/** Flow collection on one line: text starts with [ or {. */
function parseFlowText(text, line) {
  let p = 0;
  const ws = () => { while (p < text.length && (text[p] === ' ' || text[p] === '\t')) p++; };
  const atEnd = () => fail(line, 'multi-line flow collection or unbalanced bracket');
  function plain(stops, isKey) {
    const start = p;
    while (p < text.length) {
      if (text.startsWith('${{', p)) { const e = text.indexOf('}}', p); if (e < 0) atEnd(); p = e + 2; continue; }
      if (stops.includes(text[p])) break;
      if (text[p] === ':' && (p + 1 >= text.length || ' \t,]}'.includes(text[p + 1]))) {
        if (isKey) break;
        fail(line, 'mapping entry inside a flow sequence is not supported');
      }
      if (text[p] === ':' && (text[p + 1] === '[' || text[p + 1] === '{')) fail(line, 'a flow indicator directly after a colon is not supported');
      p++;
    }
    return text.slice(start, p).trim();
  }
  /** Where a plain scalar starts: YAML reads these as something else (or rejects them); never as text. */
  function plainStart() {
    const ch = text[p];
    const nx = text[p + 1];
    if (ch === '?' && (nx === undefined || ' \t,[]{}'.includes(nx))) fail(line, 'complex mapping key is not supported');
    if (ch === '-' && (nx === undefined || ' \t,[]{}'.includes(nx))) fail(line, 'a block sequence entry inside a flow collection is not supported');
    if ('|>%@`'.includes(ch)) fail(line, 'an indicator character cannot start a plain scalar');
  }
  function item(depth, stops) {
    if (depth > MAX_DEPTH) fail(line, 'nesting too deep');
    ws();
    if (p >= text.length) atEnd();
    const ch = text[p];
    if (ch === '[') return seqF(depth);
    if (ch === '{') return mapF(depth);
    if (ch === '&' || ch === '*' || ch === '!') fail(line, 'anchor, alias or tag is not supported');
    if (ch === '"' || ch === "'") { const q = readQuoted(text, p, line); p = q.end; return sc(q.value, line); }
    plainStart();
    const raw = plain(stops, false);
    if (raw === '') fail(line, 'empty flow entry');
    return sc(typedScalar(raw), line);
  }
  function seqF(depth) {
    p++;
    const items = [];
    for (;;) {
      ws();
      if (p >= text.length) atEnd();
      if (text[p] === ']') { p++; break; }
      items.push(item(depth + 1, ',]'));
      ws();
      if (p >= text.length) atEnd();
      if (text[p] === ',') { p++; continue; }
      if (text[p] === ']') { p++; break; }
      fail(line, 'unexpected character in a flow sequence');
    }
    return sq(items, line);
  }
  function mapKey() {
    if (text[p] === '"' || text[p] === "'") { const q = readQuoted(text, p, line); p = q.end; return q.value; }
    if (/[&*!]/.test(text[p])) fail(line, 'anchor, alias or tag is not supported');
    plainStart();
    const key = plain(',}', true);
    if (key === MERGE_KEY) fail(line, 'merge key is not supported');
    return key;
  }
  function mapF(depth) {
    p++;
    const entries = [];
    const seen = new Set();
    for (;;) {
      ws();
      if (p >= text.length) atEnd();
      if (text[p] === '}') { p++; break; }
      const key = mapKey();
      if (key === '') fail(line, 'empty mapping key');
      if (seen.has(key)) fail(line, 'duplicate mapping key');
      seen.add(key);
      ws();
      let node = sc(null, line);
      if (text[p] === ':') {
        p++; ws();
        if (p >= text.length) atEnd();
        if (text[p] !== ',' && text[p] !== '}') node = item(depth + 1, ',}');
      }
      entries.push({ key, line, node });
      ws();
      if (p >= text.length) atEnd();
      if (text[p] === ',') { p++; continue; }
      if (text[p] === '}') { p++; break; }
      fail(line, 'unexpected character in a flow mapping');
    }
    return mp(entries, line);
  }
  const node = item(0, ',');
  ws();
  if (p < text.length) fail(line, 'unexpected content after a flow collection');
  return node;
}

function foldLines(lines) {
  let out = '';
  lines.forEach((l, i) => {
    if (i === 0) { out = l; return; }
    const prev = lines[i - 1];
    if (l === '') out += '\n';
    else if (prev === '') out += l;
    else out += (/^\s/.test(l) || /^\s/.test(prev)) ? `\n${l}` : ` ${l}`;
  });
  return out;
}

function parse(input) {
  if (typeof input !== 'string') throw new TypeError('ci-yaml: input must be a string');
  try {
    return run(input);
  } catch (e) {
    if (e instanceof YamlError) return { ok: false, line: e.line, reason: e.reason };
    throw e;
  }
}

function run(input) {
  const text = input.replace(/^\uFEFF/, '');
  const bad = BAD_CHAR_RE.exec(text);
  if (bad) fail(text.slice(0, bad.index).split(/\r\n|\n|\r/).length, 'control character or byte order mark in the file');
  const raw = text.split(/\r\n|\n/);
  const cr = raw.findIndex((l) => l.includes('\r'));
  if (cr >= 0) fail(cr + 1, 'lone carriage return is not supported');
  const comments = [];
  let i = 0;
  let cache = null;
  let seenContent = false;
  let sawMarker = false;

  function cur() {
    if (cache) return cache;
    while (i < raw.length) {
      const n = i + 1;
      const indent = /^ */.exec(raw[i])[0].length;
      const rest = raw[i].slice(indent);
      if (rest.trim() === '') { i++; continue; }
      if (rest[0] === '\t') fail(n, 'tab character in indentation');
      const s = stripComment(rest);
      if (s.comment !== null) comments.push({ line: n, text: s.comment });
      if (s.text === '') { i++; continue; }
      if (indent === 0 && /^(---|\.\.\.)(\s|$)/.test(s.text)) {
        if (s.text === '---' && !seenContent && !sawMarker) { sawMarker = true; i++; continue; }
        fail(n, 'document marker (more than one document) is not supported');
      }
      if (indent === 0 && s.text[0] === '%' && !seenContent) fail(n, 'directive is not supported');
      seenContent = true;
      cache = { n, indent, text: s.text };
      return cache;
    }
    return null;
  }
  const adv = () => { i++; cache = null; };

  function blockScalar(header, n, parentInd) {
    const m = /^([|>])([-+]?)$/.exec(header);
    if (!m) fail(n, 'unsupported block scalar header');
    const body = [];
    let blockInd = -1;
    let j = i;
    for (; j < raw.length; j++) {
      const line = raw[j];
      if (line.trim() === '') { body.push(line); continue; }
      const ws = /^ */.exec(line)[0].length;
      if (ws <= parentInd) break;
      if (blockInd < 0) blockInd = ws;
      else if (ws < blockInd) fail(j + 1, 'bad block scalar indentation');
      body.push(line);
    }
    i = j; cache = null;
    const lines = body.map((l) => (l.trim() === '' ? (blockInd >= 0 && l.length > blockInd ? l.slice(blockInd) : '') : l.slice(blockInd)));
    let end = lines.length;
    while (end > 0 && lines[end - 1] === '') end--;
    const kept = lines.slice(0, end);
    const trail = lines.length - end;
    let value = m[1] === '|' ? kept.join('\n') : foldLines(kept);
    if (kept.length > 0 && m[2] === '') value += '\n';
    else if (kept.length > 0 && m[2] === '+') value += '\n'.repeat(1 + trail);
    return sc(value, n);
  }

  function inline(rest, n, parentInd) {
    rejectStart(rest, n);
    const c = rest[0];
    if (isSeqLine(rest)) fail(n, 'a block sequence entry is not allowed in this position');
    if (c === '|' || c === '>') return blockScalar(rest, n, parentInd);
    if (c === '[' || c === '{') return parseFlowText(rest, n);
    if (c === '"' || c === "'") {
      const q = readQuoted(rest, 0, n);
      if (rest.slice(q.end).trim() !== '') fail(n, 'unexpected content after a quoted scalar');
      return sc(q.value, n);
    }
    if (keySplit(rest, n)) fail(n, 'a mapping is not allowed in this position');
    return sc(typedScalar(rest), n);
  }

  function value(rest, L, parentInd, ctx, depth) {
    adv();
    if (rest === '') {
      const nx = cur();
      if (nx && nx.indent > parentInd) return block(depth + 1);
      if (ctx === 'map' && nx && nx.indent === parentInd && isSeqLine(nx.text)) return seq(parentInd, depth + 1);
      return sc(null, L.n);
    }
    const node = inline(rest, L.n, parentInd);
    const nx = cur();
    if (nx && nx.indent > parentInd) fail(nx.n, 'continuation line or unexpected indentation is not supported');
    return node;
  }

  function block(depth) {
    if (depth > MAX_DEPTH) fail(cur().n, 'nesting too deep');
    const L = cur();
    rejectStart(L.text, L.n);
    if (isSeqLine(L.text)) return seq(L.indent, depth);
    if (keySplit(L.text, L.n)) return map(L.indent, depth);
    adv();
    return inline(L.text, L.n, L.indent - 1);
  }

  function map(ind, depth) {
    const entries = [];
    const seen = new Set();
    const first = cur().n;
    for (;;) {
      const L = cur();
      if (!L || L.indent < ind) break;
      if (L.indent > ind) fail(L.n, 'unexpected indentation');
      rejectStart(L.text, L.n);
      const ks = isSeqLine(L.text) ? null : keySplit(L.text, L.n);
      if (!ks) fail(L.n, 'expected a mapping key');
      if (seen.has(ks.key)) fail(L.n, 'duplicate mapping key');
      seen.add(ks.key);
      entries.push({ key: ks.key, line: L.n, node: value(ks.rest, L, ind, 'map', depth + 1) });
    }
    return mp(entries, first);
  }

  function seq(ind, depth) {
    const items = [];
    const first = cur().n;
    for (;;) {
      const L = cur();
      if (!L || L.indent < ind) break;
      if (L.indent > ind) fail(L.n, 'unexpected indentation');
      if (!isSeqLine(L.text)) break;
      const after = L.text.slice(1);
      if (/^ *\t/.test(after)) fail(L.n, 'tab after a sequence dash is not supported');
      const rest = after.replace(/^ +/, '');
      const col = ind + 1 + (after.length - rest.length);
      if (rest !== '' && (isSeqLine(rest) || (!/^[&*!]/.test(rest) && keySplit(rest, L.n)))) {
        cache = { n: L.n, indent: col, text: rest };
        items.push(block(depth + 1));
      } else items.push(value(rest, L, ind, 'seq', depth + 1));
    }
    return sq(items, first);
  }

  const first = cur();
  const root = first ? block(0) : sc(null, 1);
  const extra = cur();
  if (extra) fail(extra.n, 'unexpected content after the document root');
  return { ok: true, value: toValue(root), node: root, comments };
}

module.exports = { parse, lineOf, entryOf, MAX_DEPTH };
