'use strict';
// Review-Verlauf block, grammar v1 (spec 057-review-rounds-class-sweep, FR-012, FR-014; threat ids T1-T4, T6, T7).
// Pure functions over untrusted PR text: renderBlock, parseBody, compareBlocks, spliceBody. The grammar is ASCII only,
// every line is matched exactly; no regular expression, nothing is echoed into a result except enums, integers and
// slugs that passed the grammar. Requires only the scanner next to it (and nothing from the gate library).
//
//   ## Review-Verlauf
//
//   ```a1-verlauf
//   v1 rounds=<0..99> rows=<0..500> legacy=<0..99> decisions=<none|simplify|split|accept[,..]>
//   round|reviewer|severity|class|fixed|caused_by_fix
//   <round>|<reinhard|samuel|reinhard+samuel>|<B|M|m>|<slug>|<yes|no>|<yes|no>
//   ```
//
// `rounds=0` is the block of a scope with no recorded round (FR-015: "rounds=0 rows=0 legacy=0 decisions=none").

const { scanBody, HEADING, OWNED_FENCE } = require('./review-verlauf-scan.cjs');

const MAX_ROWS = 500;
const MAX_ROUNDS = 99;
const MAX_LEGACY = 99;
const MAX_DECISIONS = 99;
const MAX_BLOCK_BYTES = 32 * 1024;
const SLUG_MIN = 2;
const SLUG_MAX = 40;
const NUMBER_MAX_DIGITS = 3;
const COLUMNS = 'round|reviewer|severity|class|fixed|caused_by_fix';
const CLOSE_FENCE = '```';
const REVIEWERS = ['reinhard', 'samuel', 'reinhard+samuel'];
const SEVERITIES = ['B', 'M', 'm'];
const DECISIONS = ['simplify', 'split', 'accept'];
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

// ---- grammar atoms ----------------------------------------------------------------------------------------------
function isSlug(s) {
  if (typeof s !== 'string' || s.length < SLUG_MIN || s.length > SLUG_MAX) return false;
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

function parseDecisions(token) {
  const prefix = 'decisions=';
  if (!token.startsWith(prefix)) return null;
  const list = token.slice(prefix.length);
  if (list === 'none') return [];
  const parts = list.split(',');
  if (parts.length > MAX_DECISIONS || !parts.every((p) => DECISIONS.includes(p))) return null;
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
function blockProblem(lines, cand) {
  if (lines[cand.start + 1] !== '') return 'heading';
  if (lines[cand.start + 2] !== OWNED_FENCE) return 'fence';
  if (cand.end < 0) return 'unterminated';
  return null;
}

function parseCandidate(lines, cand) {
  const early = blockProblem(lines, cand);
  if (early) return malformed(early);
  const blockText = lines.slice(cand.start, cand.end + 1).join('\n') + '\n';
  if (Buffer.byteLength(blockText, 'utf8') > MAX_BLOCK_BYTES) return malformed('too_large');
  if (!isPrintableAscii(blockText)) return malformed('non_ascii');
  if (lines[cand.end] !== CLOSE_FENCE) return malformed('fence');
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

// The reader (GitHub, CommonMark) may see another document than the scanner models (see the scanner header). A heading
// lookalike is a candidate the exact grammar does not count; a mark (a construct the scanner does not model) next to a
// candidate or an `a1-verlauf` fence means the count of blocks is not known. Both refuse; a body without any candidate
// stays `missing`.
function isAmbiguous(s) {
  return s.lookalike || (s.marks.length > 0 && (s.candidates.length > 0 || s.strayFence));
}

// parseBody(text) -> {ok:true, rounds, legacy, decisions[], rows[], blockText} or {ok:false, reason, detail?}.
// reason is missing | duplicate_block | stray_fence | ambiguous_markup | malformed. Never throws; a non-string reads as
// empty text.
function parseBody(text) {
  const s = scanBody(text);
  if (!s.ok) return malformed(s.detail);
  if (isAmbiguous(s)) return rejected('ambiguous_markup');
  if (s.candidates.length > 1) return rejected('duplicate_block');
  if (s.strayFence) return rejected('stray_fence');
  if (s.candidates.length === 0) return rejected('missing');
  return parseCandidate(s.lines, s.candidates[0]);
}

// ---- renderer, comparer, splicer --------------------------------------------------------------------------------
function modelProblem(m) {
  if (m === null || typeof m !== 'object') return 'model';
  const inRange = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
  if (!inRange(m.rounds, MAX_ROUNDS) || !inRange(m.legacy, MAX_LEGACY)) return 'header';
  const decisions = Array.isArray(m.decisions) ? m.decisions : null;
  if (decisions === null || decisions.length > MAX_DECISIONS || !decisions.every((d) => DECISIONS.includes(d))) return 'header';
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
  if (s.candidates.length === 0) {
    const kept = trimTrailingNewlines(s.lines.join('\n'));
    return kept === '' ? fresh + '\n' : kept + '\n\n' + fresh + '\n';
  }
  const { start, end } = s.candidates[0];
  return [...s.lines.slice(0, start), fresh, ...s.lines.slice(end + 1)].join('\n');
}

// The result must be read back as exactly one candidate, no mark, no lookalike, no stray fence: what the next parse
// sees is what the splice meant.
function readsBackAsOneBlock(text) {
  const v = scanBody(text);
  return v.ok && v.candidates.length === 1 && v.marks.length === 0 && !v.lookalike && !v.strayFence;
}

// spliceBody(body, blockText) -> {ok:true, text} with the block replaced (or appended after a blank line when the
// body has none), or {ok:false, reason, detail?} for a body with two blocks, an orphan fence, any ambiguous markup
// (also without a candidate: an open comment or fence would hide the appended block) or a block it cannot replace
// safely. The output has LF line ends. Nothing of the body is echoed in a refusal.
function spliceBody(body, blockText) {
  if (typeof blockText !== 'string') return malformed('model');
  const s = scanBody(body);
  if (!s.ok) return malformed(s.detail);
  if (s.lookalike || s.marks.length > 0) return rejected('ambiguous_markup');
  if (s.candidates.length > 1) return rejected('duplicate_block');
  if (s.strayFence) return rejected('stray_fence');
  if (s.candidates.length === 1 && s.candidates[0].end < 0) return malformed(blockProblem(s.lines, s.candidates[0]) || 'unterminated');
  const text = spliceText(s, blockText.endsWith('\n') ? blockText.slice(0, -1) : blockText);
  return readsBackAsOneBlock(text) ? { ok: true, text } : rejected('ambiguous_markup');
}

module.exports = {
  renderBlock, parseBody, compareBlocks, spliceBody, isSlug,
  MAX_ROWS, MAX_ROUNDS, MAX_LEGACY, MAX_BLOCK_BYTES, SLUG_MIN, SLUG_MAX, COLUMNS, REVIEWERS, SEVERITIES, DECISIONS, UNCLASSIFIED,
};
