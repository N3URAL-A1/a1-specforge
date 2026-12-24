'use strict';
// Review-Verlauf block, grammar v1 (spec 057-review-rounds-class-sweep, FR-012, FR-014; threat ids T1-T4, T6, T7).
// Pure functions over untrusted PR text: renderBlock, parseBody, compareBlocks, spliceBody. The grammar is ASCII only,
// every line is matched exactly; no regular expression, nothing is echoed into a result except enums, integers and
// slugs that passed the grammar. Requires only the scanner next to it (and nothing from the gate library).
//
// COUNT RULE (owner decision SIMPLIFY, review rounds 1 and 2): no Markdown is modelled. The scanner normalises the whole
// body in one pass (numeric references decoded, everything but ASCII letters and digits dropped, lower case) and counts
// the names `reviewverlauf` (N1) and `a1verlauf` (N2). N1 = N2 = 0: `missing` (a splice may append). N1 = N2 = 1 and the
// exact block lines exist: the block is parsed with the grammar below. Anything else: `ambiguous_markup` with the fixed
// `hint` HINT. The reader can therefore never see two blocks; a block hidden from the reader (comment, pre) means the reader
// sees zero. PRICE: a PR text that mentions the name anywhere else is refused; write the word as `Verlauf-Block` in prose.
// Counts 1/1 but the exact block lines are not found: `malformed` with detail `block_lines` (no hint: the author has not
// mentioned the name twice, the block is mis-shaped). The hint is for count refusals only.
// RESERVED WORDS: a class slug whose normalised form contains `reviewverlauf` or `a1verlauf` (review-verlauf-lib, a1-verlauf,
// reviewverlauf, a1verlauf, ... anywhere in the slug) is refused by isSlug and by the renderer with the detail
// `class_reserved`: the chain's own block would otherwise count as two names and could never be parsed again.
// Accepted residuals (not fixed): a decoy heading made of non-ASCII look-alikes or split by inline tags is not counted; it
// cannot forge machine data, the checker compares the block byte for byte with the chain render. Named references without
// the semicolon (`&shy`) are decoded by browsers in HTML blocks only (see the scanner). An appended block that lands in an
// open fence or an unclosed comment is accepted: the reader then sees zero blocks, the machine data stays safe.
// Reasons: missing, ambiguous_markup, malformed (duplicate_block and stray_fence are gone: two names are one refusal).
//
//   ## Review-Verlauf
//
//   ```a1-verlauf
//   v1 rounds=<0..99> rows=<0..500> legacy=<0..99> decisions=<none|d[,..]>   d = simplify|split|accept[:owner-verified|:dialog-unverified|:legacy-unproven]
//   (legacy-unproven: the gate line has no round_proof; a bare label still parses and is then a mismatch against the chain)
//   round|reviewer|severity|class|fixed|caused_by_fix
//   <round>|<reinhard|samuel|reinhard+samuel>|<B|M|m>|<slug>|<yes|no>|<yes|no>
//   ```
//
// `rounds=0` is the block of a scope with no recorded round (FR-015: "rounds=0 rows=0 legacy=0 decisions=none").

const { scanBody, countNames, HEADING, OWNED_FENCE, CLOSE_FENCE } = require('./review-verlauf-scan.cjs');

const HINT = 'mention_once_use_Verlauf-Block';

const MAX_ROWS = 500;
const MAX_ROUNDS = 99;
const MAX_LEGACY = 99;
const MAX_DECISIONS = 99;
const MAX_BLOCK_BYTES = 32 * 1024;
const SLUG_MIN = 2;
const SLUG_MAX = 40;
const NUMBER_MAX_DIGITS = 3;
const COLUMNS = 'round|reviewer|severity|class|fixed|caused_by_fix';
const REVIEWERS = ['reinhard', 'samuel', 'reinhard+samuel'];
const SEVERITIES = ['B', 'M', 'm'];
const DECISIONS = ['simplify', 'split', 'accept'];
const PROOFS = ['owner-verified', 'dialog-unverified', 'legacy-unproven'];
const UNCLASSIFIED = 'unclassified';
const ROW_COLUMNS = 6;
const HEADER_TOKENS = 5;
const CODE_ZERO = 48;
const CODE_NINE = 57;
const CODE_a = 97;
const CODE_z = 122;
const CODE_DASH = 45;
const PRINTABLE_FIRST = 0x20;
const PRINTABLE_LAST = 0x7e;
const LF = 10;

const rejected = (reason, detail) => (detail ? { ok: false, reason, detail } : { ok: false, reason });
const malformed = (detail) => rejected('malformed', detail);
const ambiguous = () => ({ ok: false, reason: 'ambiguous_markup', hint: HINT });
const isEmpty = (s) => s.review === 0 && s.fence === 0;
const isSingle = (s) => s.review === 1 && s.fence === 1 && s.block !== null;
// A non-single scan: 1/1 names without the exact block lines is a grammar problem, any other count is ambiguous.
const refusal = (s) => (s.review === 1 && s.fence === 1 ? malformed('block_lines') : ambiguous());

// ---- grammar atoms ----------------------------------------------------------------------------------------------
const isReserved = (s) => { const n = countNames(s); return n.review > 0 || n.fence > 0; };

function isSlug(s) {
  if (typeof s !== 'string' || s.length < SLUG_MIN || s.length > SLUG_MAX) return false;
  if (isReserved(s)) return false;
  if (s.charCodeAt(0) === CODE_DASH || s.charCodeAt(s.length - 1) === CODE_DASH) return false;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    const alnum = (c >= CODE_ZERO && c <= CODE_NINE) || (c >= CODE_a && c <= CODE_z);
    if (!alnum && !(c === CODE_DASH && s.charCodeAt(i - 1) !== CODE_DASH)) return false;
  }
  return true;
}

// Canonical decimal: 1..3 digits, no sign, no leading zero (except "0"). Returns the number or null.
function digits(s) {
  if (s.length === 0 || s.length > NUMBER_MAX_DIGITS) return null;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c < CODE_ZERO || c > CODE_NINE) return null;
  }
  return s.length > 1 && s[0] === '0' ? null : Number(s);
}

function isPrintableAscii(text) {
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c !== LF && (c < PRINTABLE_FIRST || c > PRINTABLE_LAST)) return false;
  }
  return true;
}

const yesNo = (s) => (s === 'yes' ? true : (s === 'no' ? false : null));

function fieldValue(token, name) {
  const prefix = name + '=';
  return token.startsWith(prefix) ? digits(token.slice(prefix.length)) : null;
}

/** `<label>` or `<label>:<proof>`. */
function isDecisionToken(t) {
  if (typeof t !== 'string') return false;
  const parts = t.split(':');
  return parts.length <= 2 && DECISIONS.includes(parts[0]) && (parts.length === 1 || PROOFS.includes(parts[1]));
}

function parseDecisions(token) {
  const prefix = 'decisions=';
  if (!token.startsWith(prefix)) return null;
  const list = token.slice(prefix.length);
  if (list === 'none') return [];
  const parts = list.split(',');
  if (parts.length > MAX_DECISIONS || !parts.every(isDecisionToken)) return null;
  return parts;
}

// ---- header and rows --------------------------------------------------------------------------------------------
function parseHeader(line) {
  const tokens = typeof line === 'string' ? line.split(' ') : [];
  if (tokens.length !== HEADER_TOKENS || tokens[0] !== 'v1') return { detail: 'header' };
  const rounds = fieldValue(tokens[1], 'rounds');
  const rows = fieldValue(tokens[2], 'rows');
  const legacy = fieldValue(tokens[3], 'legacy');
  const decisions = parseDecisions(tokens[4]);
  if (rounds === null || rounds > MAX_ROUNDS || rows === null || legacy === null || legacy > MAX_LEGACY || decisions === null) {
    return { detail: 'header' };
  }
  return rows > MAX_ROWS ? { detail: 'row_count' } : { header: { rounds, rows, legacy, decisions } };
}

// Rule shared by the parser (strings) and the renderer (typed values). Returns a detail enum or null.
function rowDetail(row, rounds) {
  if (!Number.isInteger(row.round) || row.round < 1 || row.round > rounds) return 'round_range';
  if (typeof row.class === 'string' && isReserved(row.class)) return 'class_reserved';
  if (!REVIEWERS.includes(row.reviewer) || !SEVERITIES.includes(row.sev) || !isSlug(row.class)) return 'row';
  if (typeof row.fixed !== 'boolean' || typeof row.caused !== 'boolean') return 'row';
  return row.class === UNCLASSIFIED && row.sev !== 'm' ? 'unclassified_not_minor' : null;
}

function parseRow(line, rounds) {
  const p = line.split('|');
  if (p.length !== ROW_COLUMNS) return { detail: 'row' };
  const round = digits(p[0]);
  if (round === null) return { detail: 'row' };
  const row = { round, reviewer: p[1], sev: p[2], class: p[3], fixed: yesNo(p[4]), caused: yesNo(p[5]) };
  if (row.fixed === null || row.caused === null) return { detail: 'row' };
  const detail = rowDetail(row, rounds);
  return detail ? { detail } : { row };
}

function parseRows(dataLines, rounds) {
  const rows = [];
  for (const line of dataLines) {
    const r = parseRow(line, rounds);
    if (r.detail) return { detail: r.detail };
    rows.push(r.row);
  }
  return { rows };
}

// ---- parser -----------------------------------------------------------------------------------------------------
// `cand` is the exact block found by the strict locator (heading, blank line, owned fence, closing line).
function parseCandidate(lines, cand) {
  const blockText = lines.slice(cand.start, cand.end + 1).join('\n') + '\n';
  if (Buffer.byteLength(blockText, 'utf8') > MAX_BLOCK_BYTES) return malformed('too_large');
  if (!isPrintableAscii(blockText)) return malformed('non_ascii');
  const inner = lines.slice(cand.start + 3, cand.end);
  const head = parseHeader(inner[0]);
  if (head.detail) return malformed(head.detail);
  if (inner[1] !== COLUMNS) return malformed('columns');
  const data = inner.slice(2);
  if (data.length > MAX_ROWS || data.length !== head.header.rows) return malformed('row_count');
  const parsed = parseRows(data, head.header.rounds);
  if (parsed.detail) return malformed(parsed.detail);
  const { rounds, legacy, decisions } = head.header;
  return { ok: true, rounds, legacy, decisions, rows: parsed.rows, blockText };
}

// parseBody(text) -> {ok:true, rounds, legacy, decisions[], rows[], blockText} or {ok:false, reason, detail?, hint?}.
// reason is missing | ambiguous_markup (with hint HINT, count refusals only) | malformed. Never throws; a non-string reads as empty text.
function parseBody(text) {
  const s = scanBody(text);
  if (!s.ok) return malformed(s.detail);
  if (isEmpty(s)) return rejected('missing');
  return isSingle(s) ? parseCandidate(s.lines, s.block) : refusal(s);
}

// ---- renderer, comparer, splicer --------------------------------------------------------------------------------
function modelProblem(m) {
  if (m === null || typeof m !== 'object') return 'model';
  const inRange = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
  if (!inRange(m.rounds, MAX_ROUNDS) || !inRange(m.legacy, MAX_LEGACY)) return 'header';
  const decisions = Array.isArray(m.decisions) ? m.decisions : null;
  if (decisions === null || decisions.length > MAX_DECISIONS || !decisions.every(isDecisionToken)) return 'header';
  if (!Array.isArray(m.rows) || m.rows.length > MAX_ROWS) return 'row_count';
  const bad = m.rows.map((r) => (r !== null && typeof r === 'object' ? rowDetail(r, m.rounds) : 'row')).find((d) => d !== null);
  return bad === undefined ? null : bad;
}

const yn = (b) => (b ? 'yes' : 'no');
const rowLine = (r) => [r.round, r.reviewer, r.sev, r.class, yn(r.fixed), yn(r.caused)].join('|');

// renderBlock(model) -> the block text, LF line ends, final LF. Throws Error('model_invalid:<detail>') for a model
// the grammar cannot carry (the model comes from the trusted chain; the message holds no model text).
function renderBlock(model) {
  const problem = modelProblem(model);
  if (problem) throw new Error('model_invalid:' + problem);
  const decisions = model.decisions.length > 0 ? model.decisions.join(',') : 'none';
  const header = 'v1 rounds=' + model.rounds + ' rows=' + model.rows.length + ' legacy=' + model.legacy + ' decisions=' + decisions;
  const text = [HEADING, '', OWNED_FENCE, header, COLUMNS, ...model.rows.map(rowLine), CLOSE_FENCE].join('\n') + '\n';
  if (Buffer.byteLength(text, 'utf8') > MAX_BLOCK_BYTES) throw new Error('model_invalid:too_large');
  return text;
}

// compareBlocks(parsed, model) -> {ok:true} when the parsed block text equals the rendered text byte for byte,
// else {ok:false, field} with field in rounds, legacy, decisions, rows.
function compareBlocks(parsed, model) {
  const rendered = renderBlock(model);
  if (parsed && parsed.ok === true && parsed.blockText === rendered) return { ok: true };
  const p = parsed && parsed.ok === true ? parsed : {};
  if (p.rounds !== model.rounds) return { ok: false, field: 'rounds' };
  if (p.legacy !== model.legacy) return { ok: false, field: 'legacy' };
  if (JSON.stringify(p.decisions) !== JSON.stringify(model.decisions)) return { ok: false, field: 'decisions' };
  return { ok: false, field: 'rows' };
}

function trimTrailingNewlines(text) {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === LF) end -= 1;
  return text.slice(0, end);
}

function spliceText(s, fresh) {
  if (isEmpty(s)) {
    const kept = trimTrailingNewlines(s.lines.join('\n'));
    return kept === '' ? fresh + '\n' : kept + '\n\n' + fresh + '\n';
  }
  const { start, end } = s.block;
  return [...s.lines.slice(0, start), fresh, ...s.lines.slice(end + 1)].join('\n');
}

// The result must read as exactly the 1/1 block that was meant: what the next parse sees is what the splice wrote.
function readsBackAsBlock(text, fresh) {
  const v = scanBody(text);
  const reads = v.ok && isSingle(v) && v.lines.slice(v.block.start, v.block.end + 1).join('\n') === fresh;
  return reads;
}

// spliceBody(body, blockText) -> {ok:true, text} with the located block replaced, or the block appended after a blank
// line when the body holds neither name; {ok:false, reason, hint?} for any other count (a mention in prose, two blocks,
// an orphan fence: ambiguous_markup with the hint; 1/1 without the exact lines: malformed block_lines) or a blockText
// whose result does not read back as exactly that block (malformed model). Idempotent. The output has LF line ends.
// Nothing of the body is echoed in a refusal.
function spliceBody(body, blockText) {
  if (typeof blockText !== 'string') return malformed('model');
  const s = scanBody(body);
  if (!s.ok) return malformed(s.detail);
  if (!isEmpty(s) && !isSingle(s)) return refusal(s);
  const fresh = blockText.endsWith('\n') ? blockText.slice(0, -1) : blockText;
  const text = spliceText(s, fresh);
  return readsBackAsBlock(text, fresh) ? { ok: true, text } : malformed('model');
}

module.exports = {
  renderBlock, parseBody, compareBlocks, spliceBody, isSlug, HINT,
  MAX_ROWS, MAX_ROUNDS, MAX_LEGACY, MAX_BLOCK_BYTES, SLUG_MIN, SLUG_MAX, COLUMNS, REVIEWERS, SEVERITIES, DECISIONS, PROOFS, UNCLASSIFIED,
};
