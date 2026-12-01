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
//            A block scalar node also carries `end`, the number of the last line of its body (trailing blank
//            lines included; the header line when the body is empty). Other scalar nodes have no `end`.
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
  if (!/[ \t]/.test(s[j])) return '[{,'.includes(s[j]);
  while (j >= 0 && /[ \t]/.test(s[j])) j--;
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
    else if (c === '#' && (i === 0 || /[ \t]/.test(s[i - 1]))) return { text: rtrim(s.slice(0, i)), comment: ytrim(s.slice(i + 1)) };
  }
  return { text: rtrim(s), comment: null };
}

/** YAML whitespace is space and tab only: String.trim() would also strip U+00A0, U+2028, U+3000 ... which YAML keeps as content. */
const isWs = (c) => c === ' ' || c === '\t';
/** Index scans, not regexes: `[ \t]+$` is quadratic on a long whitespace run followed by another character. */
function rtrim(s) {
  let e = s.length;
  while (e > 0 && isWs(s[e - 1])) e--;
  return e === s.length ? s : s.slice(0, e);
}
function ytrim(s) {
  let b = 0;
  while (b < s.length && isWs(s[b])) b++;
  return rtrim(b === 0 ? s : s.slice(b));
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
    return { key: q.value, rest: ytrim(t.slice(j + 1)) };
  }
  // The `s` flag: `.` must also match U+2028/U+2029, which are ordinary characters in YAML 1.2.
  const m = /^(.*?):(?:[ \t]+(.*))?$/s.exec(t);
  if (!m) return null;
  const key = ytrim(m[1]);
  if (key === '') fail(line, 'empty mapping key');
  if (/^[|>]/.test(key)) fail(line, 'a block scalar indicator cannot start a mapping key');
  if (key === MERGE_KEY) fail(line, 'merge key is not supported');
  return { key, rest: ytrim(m[2] || '') };
}

function rejectStart(t, line) {
  if (/^[&*!]/.test(t)) fail(line, 'anchor, alias or tag is not supported');
  if (/^\?([ \t]|$)/.test(t)) fail(line, 'complex mapping key is not supported');
  if (/^[%@`\],}]/.test(t)) fail(line, 'an indicator character cannot start a plain scalar');
}

/** Single-line flow collection reader: `p` is the cursor into `text`; every method leaves it after what it read. */
class FlowReader {
  constructor(text, line) {
    this.text = text;
    this.line = line;
    this.p = 0;
  }

  fail(reason) { return fail(this.line, reason); }

  ws() {
    while (this.p < this.text.length && (this.text[this.p] === ' ' || this.text[this.p] === '\t')) this.p++;
  }

  /** Cursor at the end where a token must follow: the collection did not close on this line. */
  needMore() {
    if (this.p >= this.text.length) this.fail('multi-line flow collection or unbalanced bracket');
  }

  plain(stops, isKey) {
    const { text } = this;
    const start = this.p;
    while (this.p < text.length) {
      const p = this.p;
      if (text.startsWith('${{', p)) {
        const e = text.indexOf('}}', p);
        if (e < 0) this.fail('multi-line flow collection or unbalanced bracket');
        this.p = e + 2;
        continue;
      }
      if (stops.includes(text[p])) break;
      if (text[p] === ':' && (p + 1 >= text.length || ' \t,]}'.includes(text[p + 1]))) {
        if (isKey) break;
        this.fail('mapping entry inside a flow sequence is not supported');
      }
      if (text[p] === ':' && (text[p + 1] === '[' || text[p + 1] === '{')) this.fail('a flow indicator directly after a colon is not supported');
      this.p++;
    }
    return ytrim(text.slice(start, this.p));
  }

  /** Where a plain scalar starts: YAML reads these as something else (or rejects them); never as text. */
  plainStart() {
    const ch = this.text[this.p];
    const nx = this.text[this.p + 1];
    if (ch === '?' && (nx === undefined || ' \t,[]{}'.includes(nx))) this.fail('complex mapping key is not supported');
    if (ch === '-' && (nx === undefined || ' \t,[]{}'.includes(nx))) this.fail('a block sequence entry inside a flow collection is not supported');
    if ('|>%@`'.includes(ch)) this.fail('an indicator character cannot start a plain scalar');
  }

  quoted() {
    const q = readQuoted(this.text, this.p, this.line);
    this.p = q.end;
    return q.value;
  }

  item(depth, stops) {
    if (depth > MAX_DEPTH) this.fail('nesting too deep');
    this.ws();
    this.needMore();
    const ch = this.text[this.p];
    if (ch === '[') return this.seq(depth);
    if (ch === '{') return this.map(depth);
    if (ch === '&' || ch === '*' || ch === '!') this.fail('anchor, alias or tag is not supported');
    if (ch === '"' || ch === "'") return sc(this.quoted(), this.line);
    this.plainStart();
    const raw = this.plain(stops, false);
    if (raw === '') this.fail('empty flow entry');
    return sc(typedScalar(raw), this.line);
  }

  /** After an entry: consume `,` (more follow, true) or the closer (done, false); anything else fails. */
  separator(closer, what) {
    this.ws();
    this.needMore();
    const c = this.text[this.p];
    if (c === ',') { this.p++; return true; }
    if (c === closer) { this.p++; return false; }
    return this.fail(`unexpected character in a flow ${what}`);
  }

  seq(depth) {
    this.p++;
    const items = [];
    for (;;) {
      this.ws();
      this.needMore();
      if (this.text[this.p] === ']') { this.p++; break; }
      items.push(this.item(depth + 1, ',]'));
      if (!this.separator(']', 'sequence')) break;
    }
    return sq(items, this.line);
  }

  mapKey() {
    const c = this.text[this.p];
    if (c === '"' || c === "'") return this.quoted();
    if (/[&*!]/.test(c)) this.fail('anchor, alias or tag is not supported');
    this.plainStart();
    const key = this.plain(',}', true);
    if (key === MERGE_KEY) this.fail('merge key is not supported');
    return key;
  }

  /** The value after a key: nothing (null) when no colon, or when `,` / `}` follows it. */
  mapValue(depth) {
    this.ws();
    if (this.text[this.p] !== ':') return sc(null, this.line);
    this.p++;
    this.ws();
    this.needMore();
    const c = this.text[this.p];
    return c === ',' || c === '}' ? sc(null, this.line) : this.item(depth + 1, ',}');
  }

  map(depth) {
    this.p++;
    const entries = [];
    const seen = new Set();
    for (;;) {
      this.ws();
      this.needMore();
      if (this.text[this.p] === '}') { this.p++; break; }
      const key = this.mapKey();
      if (key === '') this.fail('empty mapping key');
      if (seen.has(key)) this.fail('duplicate mapping key');
      seen.add(key);
      entries.push({ key, line: this.line, node: this.mapValue(depth) });
      if (!this.separator('}', 'mapping')) break;
    }
    return mp(entries, this.line);
  }
}

/** Flow collection on one line: text starts with [ or {. */
function parseFlowText(text, line) {
  const r = new FlowReader(text, line);
  const node = r.item(0, ',');
  r.ws();
  if (r.p < text.length) fail(line, 'unexpected content after a flow collection');
  return node;
}

function foldLines(lines) {
  let out = '';
  lines.forEach((l, i) => {
    if (i === 0) { out = l; return; }
    const prev = lines[i - 1];
    if (l === '') out += '\n';
    else if (prev === '') out += l;
    else out += (/^[ \t]/.test(l) || /^[ \t]/.test(prev)) ? `\n${l}` : ` ${l}`;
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

/** Block-structure reader over the physical lines; `cur()` is the next content line, `adv()` consumes it. */
class BlockReader {
  constructor(raw) {
    this.raw = raw;
    this.i = 0;
    this.cache = null;
    this.comments = [];
    this.seenContent = false;
    this.sawMarker = false;
  }

  adv() { this.i++; this.cache = null; }

  /** Next content line { n, indent, text } (comments and blank lines skipped, comments collected) or null. */
  cur() {
    if (this.cache) return this.cache;
    while (this.i < this.raw.length) {
      const n = this.i + 1;
      const indent = /^ */.exec(this.raw[this.i])[0].length;
      const rest = this.raw[this.i].slice(indent);
      if (ytrim(rest) === '') { this.i++; continue; }
      if (/^\t[ \t]*#/.test(rest)) { this.comments.push({ line: n, text: ytrim(rest.replace(/^[ \t]*#/, '')) }); this.i++; continue; }
      if (rest[0] === '\t') fail(n, 'tab character in indentation');
      const s = stripComment(rest);
      if (s.comment !== null) this.comments.push({ line: n, text: s.comment });
      if (s.text === '') { this.i++; continue; }
      if (indent === 0 && /^(---|\.\.\.)([ \t]|$)/.test(s.text)) {
        if (s.text === '---' && !this.seenContent && !this.sawMarker) { this.sawMarker = true; this.i++; continue; }
        fail(n, 'document marker (more than one document) is not supported');
      }
      if (indent === 0 && s.text[0] === '%' && !this.seenContent) fail(n, 'directive is not supported');
      this.seenContent = true;
      this.cache = { n, indent, text: s.text };
      return this.cache;
    }
    return null;
  }

  blockScalar(header, n, parentInd) {
    const m = /^([|>])([-+]?)$/.exec(header);
    if (!m) fail(n, 'unsupported block scalar header');
    const body = [];
    let blockInd = -1;
    let j = this.i;
    for (; j < this.raw.length; j++) {
      const line = this.raw[j];
      if (ytrim(line) === '') { body.push(line); continue; }
      const ws = /^ */.exec(line)[0].length;
      if (ws <= parentInd) break;
      if (blockInd < 0) blockInd = ws;
      else if (ws < blockInd) fail(j + 1, 'bad block scalar indentation');
      body.push(line);
    }
    this.i = j; this.cache = null;
    // At the end of the file the empty element after the last newline is no line of the scalar.
    if (j === this.raw.length && body.length > 0 && this.raw[j - 1] === '' && body[body.length - 1] === '') body.pop();
    const lines = body.map((l) => (ytrim(l) === '' ? (blockInd >= 0 && l.length > blockInd ? l.slice(blockInd) : '') : l.slice(blockInd)));
    let end = lines.length;
    while (end > 0 && lines[end - 1] === '') end--;
    const kept = lines.slice(0, end);
    const trail = lines.length - end;
    let value = m[1] === '|' ? kept.join('\n') : foldLines(kept);
    if (kept.length > 0 && m[2] === '') value += '\n';
    else if (kept.length > 0 && m[2] === '+') value += '\n'.repeat(1 + trail);
    // `end`: 1-based number of the last physical line of the block (blank lines of the body included);
    // the header line itself when the body is empty. Read by ci-docs-self-lines; never part of the value.
    return { ...sc(value, n), end: n + body.length };
  }

  /** A value written on the key's / dash's own line. */
  inline(rest, n, parentInd) {
    rejectStart(rest, n);
    const c = rest[0];
    if (isSeqLine(rest)) fail(n, 'a block sequence entry is not allowed in this position');
    if (c === '|' || c === '>') return this.blockScalar(rest, n, parentInd);
    if (c === '[' || c === '{') return parseFlowText(rest, n);
    if (c === '"' || c === "'") {
      const q = readQuoted(rest, 0, n);
      if (ytrim(rest.slice(q.end)) !== '') fail(n, 'unexpected content after a quoted scalar');
      return sc(q.value, n);
    }
    if (keySplit(rest, n)) fail(n, 'a mapping is not allowed in this position');
    return sc(typedScalar(rest), n);
  }

  value(rest, L, parentInd, ctx, depth) {
    this.adv();
    if (rest === '') {
      const nx = this.cur();
      if (nx && nx.indent > parentInd) return this.block(depth + 1);
      if (ctx === 'map' && nx && nx.indent === parentInd && isSeqLine(nx.text)) return this.seq(parentInd, depth + 1);
      return sc(null, L.n);
    }
    const node = this.inline(rest, L.n, parentInd);
    const nx = this.cur();
    if (nx && nx.indent > parentInd) fail(nx.n, 'continuation line or unexpected indentation is not supported');
    return node;
  }

  block(depth) {
    if (depth > MAX_DEPTH) fail(this.cur().n, 'nesting too deep');
    const L = this.cur();
    rejectStart(L.text, L.n);
    if (isSeqLine(L.text)) return this.seq(L.indent, depth);
    if (keySplit(L.text, L.n)) return this.map(L.indent, depth);
    this.adv();
    return this.inline(L.text, L.n, L.indent - 1);
  }

  map(ind, depth) {
    const entries = [];
    const seen = new Set();
    const first = this.cur().n;
    for (;;) {
      const L = this.cur();
      if (!L || L.indent < ind) break;
      if (L.indent > ind) fail(L.n, 'unexpected indentation');
      rejectStart(L.text, L.n);
      const ks = isSeqLine(L.text) ? null : keySplit(L.text, L.n);
      if (!ks) fail(L.n, 'expected a mapping key');
      if (seen.has(ks.key)) fail(L.n, 'duplicate mapping key');
      seen.add(ks.key);
      entries.push({ key: ks.key, line: L.n, node: this.value(ks.rest, L, ind, 'map', depth + 1) });
    }
    return mp(entries, first);
  }

  seq(ind, depth) {
    const items = [];
    const first = this.cur().n;
    for (;;) {
      const L = this.cur();
      if (!L || L.indent < ind) break;
      if (L.indent > ind) fail(L.n, 'unexpected indentation');
      if (!isSeqLine(L.text)) break;
      const after = L.text.slice(1);
      if (/^ *\t/.test(after)) fail(L.n, 'tab after a sequence dash is not supported');
      const rest = after.replace(/^ +/, '');
      const col = ind + 1 + (after.length - rest.length);
      if (rest !== '' && (isSeqLine(rest) || (!/^[&*!]/.test(rest) && keySplit(rest, L.n)))) {
        this.cache = { n: L.n, indent: col, text: rest };
        items.push(this.block(depth + 1));
      } else items.push(this.value(rest, L, ind, 'seq', depth + 1));
    }
    return sq(items, first);
  }
}

/** Rejects what YAML 1.2 does not read as text; returns the lines of the BOM-less input. */
function splitLines(input) {
  const text = input.replace(/^\uFEFF/, '');
  const bad = BAD_CHAR_RE.exec(text);
  if (bad) fail(text.slice(0, bad.index).split(/\r\n|\n|\r/).length, 'control character or byte order mark in the file');
  const raw = text.split(/\r\n|\n/);
  const cr = raw.findIndex((l) => l.includes('\r'));
  if (cr >= 0) fail(cr + 1, 'lone carriage return is not supported');
  return raw;
}

function run(input) {
  const reader = new BlockReader(splitLines(input));
  const first = reader.cur();
  const root = first ? reader.block(0) : sc(null, 1);
  const extra = reader.cur();
  if (extra) fail(extra.n, 'unexpected content after the document root');
  return { ok: true, value: toValue(root), node: root, comments: reader.comments };
}

module.exports = { parse, lineOf, entryOf, MAX_DEPTH };
