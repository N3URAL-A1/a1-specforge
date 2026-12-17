'use strict';
// Linear scanner for the Review-Verlauf block in a PR body (spec 057-review-rounds-class-sweep, FR-014).
// The body is untrusted text and the reader (GitHub, CommonMark) may see a different document than this scanner.
// The scanner therefore models only a small core exactly and MARKS every construct outside it:
//   exact core   : LF/CRLF lines, ATX heading `## Review-Verlauf` at column 0, backtick and tilde fences (0-3 spaces
//                  indent, CommonMark open/close rules), HTML comments that start a line (column 0-3) or close on
//                  their own line.
//   marked       : a leading BOM (markdown-it keeps it as text, so the first line is not a heading for it), lone CR, VT/FF, a comment that opens anywhere else or has the short forms `<!-->` / `<!--->`,
//                  raw HTML blocks (`<pre`, `<script`, `<style`, `<textarea`, `<?`, `<!X`, CDATA) that do not close on
//                  their line, an HTML block (a line that starts with a tag) that directly holds a heading or a fence,
//                  a fence inside a quote, list item or indented code, a fence line left of its own opener, and a
//                  comment or fence still open at the end of the body.
//   lookalike    : an H2 or setext heading that a reader shows as "Review-Verlauf" without being the exact line
//                  (trailing blanks, closing #, 1-3 or more leading blanks, quote or list prefix, case, tags,
//                  numeric entities, backslash escapes), and an `a1-verlauf` fence that is not the exact one.
// parseBody refuses (ambiguous_markup) when a lookalike exists, or a mark exists next to a candidate or stray fence.
// One pass over the lines; no regular expression runs over the body and nothing backtracks.
// Pure functions; requires nothing. The grammar and the parser live in review-verlauf.cjs.

const MAX_BODY_BYTES = 1024 * 1024;
const HEADING = '## Review-Verlauf';
const OWNED_FENCE = '```a1-verlauf';
const FENCE_INFO = 'a1-verlauf';
const HEADING_WORDS = ['review', 'verlauf'];
const MAX_FENCE_INDENT = 3;
const MIN_FENCE_RUN = 3;
const COMMENT_OPEN = '<!--';
const COMMENT_CLOSE = '-->';
const BOM = 0xfeff;
const NUL = String.fromCharCode(0);
const VT = String.fromCharCode(11);
const FF = String.fromCharCode(12);
// Lines after the heading: blank line, then the fence line that belongs to the block.
const OWNED_FENCE_OFFSET = 2;
const MAX_CANDIDATES = 3;
const MAX_PREFIX_STEPS = 8;
const MAX_MARKER_DIGITS = 9;
const MAX_ENTITY_CHARS = 9;
const MAX_CODE_POINT = 0x10ffff;
const RAW_TAGS = ['pre', 'script', 'style', 'textarea'];

const M = {
  BOM: 'bom', CR: 'cr', CTRL: 'ctrl', INLINE: 'comment_inline', SHORT: 'comment_short', RAW: 'html_raw', HTML: 'html_block',
  CONTAINER: 'container_fence', DEDENT: 'fence_dedent', OPEN: 'unterminated',
};

const withMarks = (marks, more) => {
  const fresh = more.filter((m) => !marks.includes(m));
  return fresh.length === 0 ? marks : [...marks, ...fresh];
};
const withMark = (st, mark) => (st.marks.includes(mark) ? st : { ...st, marks: [...st.marks, mark] });

function onlySpacesOrTabs(s) {
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] !== ' ' && s[i] !== '\t') return false;
  }
  return true;
}

function leadingSpaces(line) {
  let i = 0;
  while (line[i] === ' ') i += 1;
  return i;
}

// A fence line: up to three spaces, three or more backticks or tildes, then the rest (info string or closing tail).
function fenceRun(line) {
  const i = leadingSpaces(line);
  if (i > MAX_FENCE_INDENT) return null;
  const mark = line[i];
  if (mark !== '`' && mark !== '~') return null;
  let j = i;
  while (line[j] === mark) j += 1;
  if (j - i < MIN_FENCE_RUN) return null;
  return { mark, len: j - i, indent: i, rest: line.slice(j) };
}

// A backtick fence may not carry a backtick in its info string (CommonMark); then the line is plain text.
const isOpener = (run) => run !== null && !(run.mark === '`' && run.rest.includes('`'));

// ---- containers and heading lookalikes -------------------------------------------------------------------------
function markerLength(line, pos) {
  const c = line[pos];
  const blank = (k) => line[k] === ' ' || line[k] === '\t';
  if ((c === '-' || c === '*' || c === '+') && blank(pos + 1)) return 2;
  let j = pos;
  while (j - pos < MAX_MARKER_DIGITS && line[j] >= '0' && line[j] <= '9') j += 1;
  return j > pos && (line[j] === '.' || line[j] === ')') && blank(j + 1) ? j + 2 - pos : 0;
}

// Strips blanks, quote marks and list markers from the line start (bounded). `prefixed` is true when a quote mark or
// list marker was removed.
function stripContainers(line) {
  let pos = 0;
  let prefixed = false;
  for (let step = 0; step < MAX_PREFIX_STEPS; step += 1) {
    while (line[pos] === ' ' || line[pos] === '\t') pos += 1;
    const len = line[pos] === '>' ? 1 : markerLength(line, pos);
    if (len === 0) break;
    pos += len;
    prefixed = true;
  }
  return { rest: line.slice(pos), prefixed };
}

function dropTags(s) {
  let out = '';
  let pos = 0;
  for (;;) {
    const lt = s.indexOf('<', pos);
    const gt = lt < 0 ? -1 : s.indexOf('>', lt);
    if (gt < 0) return out + s.slice(pos);
    out += s.slice(pos, lt);
    pos = gt + 1;
  }
}

function entityCode(body) {
  const hex = body[0] === 'x' || body[0] === 'X';
  const digits = hex ? body.slice(1) : body;
  if (digits.length === 0) return null;
  for (let i = 0; i < digits.length; i += 1) {
    const c = digits[i].toLowerCase();
    const isDigit = c >= '0' && c <= '9';
    if (!isDigit && !(hex && c >= 'a' && c <= 'f')) return null;
  }
  const code = parseInt(digits, hex ? 16 : 10);
  return code > 0 && code <= MAX_CODE_POINT ? code : null;
}

// Decodes numeric character references (`&#45;`, `&#x2d;`); the search for `;` is bounded per reference.
function decodeEntities(s) {
  let out = '';
  let pos = 0;
  for (;;) {
    const at = s.indexOf('&#', pos);
    if (at < 0) return out + s.slice(pos);
    const semi = s.slice(at + 2, at + 2 + MAX_ENTITY_CHARS).indexOf(';');
    const code = semi < 0 ? null : entityCode(s.slice(at + 2, at + 2 + semi));
    if (code === null) {
      out += s.slice(pos, at + 2);
      pos = at + 2;
    } else {
      out += s.slice(pos, at) + String.fromCodePoint(code);
      pos = at + 2 + semi + 1;
    }
  }
}

// True when a reader sees this heading text as "Review-Verlauf" (after tags, entities and escapes are resolved).
function readsAsHeading(text) {
  const t = dropTags(decodeEntities(text)).split('\\').join('').toLowerCase();
  return HEADING_WORDS.every((w) => t.includes(w));
}

function isSetextUnderline(line) {
  if (line === undefined) return false;
  const i = leadingSpaces(line);
  const mark = line[i];
  if (i > MAX_FENCE_INDENT || (mark !== '-' && mark !== '=')) return false;
  let j = i;
  while (line[j] === mark) j += 1;
  return onlySpacesOrTabs(line.slice(j));
}

function headingLookalike(line, next) {
  const { rest } = stripContainers(line);
  if (rest.startsWith('##') && (rest[2] === ' ' || rest[2] === '\t')) return readsAsHeading(rest.slice(3));
  return isSetextUnderline(next) && rest !== '' && readsAsHeading(rest);
}

// ---- comments ---------------------------------------------------------------------------------------------------
// Walks one line from `from` and returns whether a comment is still open at its end plus the marks it earned. A
// comment is exact when it opens at column 0-3 of a line or closes again on the same line.
function commentScan(line, from, inComment) {
  let pos = from;
  let open = inComment;
  let exact = inComment;
  let first = !inComment;
  const marks = [];
  for (;;) {
    if (open) {
      const close = line.indexOf(COMMENT_CLOSE, pos);
      if (close < 0) return { open: true, marks: exact ? marks : withMarks(marks, [M.INLINE]) };
      pos = close + COMMENT_CLOSE.length;
      open = false;
      first = false;
      continue;
    }
    const start = line.indexOf(COMMENT_OPEN, pos);
    if (start < 0) return { open: false, marks };
    pos = start + COMMENT_OPEN.length;
    if (line.startsWith('>', pos) || line.startsWith('->', pos)) {
      marks.push(M.SHORT);
      continue;
    }
    exact = first && leadingSpaces(line) === start && start <= MAX_FENCE_INDENT;
    open = true;
  }
}

function inCommentStep(line, st) {
  const r = commentScan(line, 0, true);
  return { ...st, inComment: r.open, marks: withMarks(st.marks, r.marks) };
}

// ---- html blocks --------------------------------------------------------------------------------------------------
const isLetter = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');

// The tag name after `<` or `</` (lower case), or '' when no letter starts it.
function tagName(rest) {
  const from = rest[0] === '/' ? 1 : 0;
  if (!isLetter(rest[from])) return '';
  let i = from;
  while (i < rest.length && (isLetter(rest[i]) || (rest[i] >= '0' && rest[i] <= '9') || rest[i] === '-')) i += 1;
  return rest.slice(from, i).toLowerCase();
}

// Returns 'raw' for an HTML block that may run on (type 1 without its end tag, `<?`, `<!X`, CDATA without end),
// 'block' for a line that starts a tag (type 6 and 7 run to the next blank line), else null.
function htmlKind(line) {
  const i = leadingSpaces(line);
  if (i > MAX_FENCE_INDENT || line[i] !== '<') return null;
  const rest = line.slice(i + 1);
  const lower = rest.toLowerCase();
  if (rest[0] === '?') return rest.includes('?>') ? null : 'raw';
  if (rest[0] === '!') {
    if (rest.startsWith('!--')) return null;
    if (rest.startsWith('![CDATA[')) return rest.includes(']]>') ? null : 'raw';
    // a declaration (`<!DOCTYPE`) ends at the first `>`
    return rest.includes('>') || !isLetter(rest[1]) ? null : 'raw';
  }
  const name = tagName(rest);
  if (name === '') return null;
  if (rest[0] !== '/' && RAW_TAGS.includes(name)) return lower.includes('</' + name + '>') ? 'block' : 'raw';
  return 'block';
}

function markHtml(line, st) {
  const kind = htmlKind(line);
  if (kind === 'raw') return withMark(st, M.RAW);
  return kind === 'block' ? { ...st, html: true } : st;
}

// ---- states -------------------------------------------------------------------------------------------------------
// A fence line that is not a top-level fence: inside a quote, a list item or an indented code block.
function markContainerFence(line, st) {
  if (!line.includes('```') && !line.includes('~~~')) return st;
  const { rest } = stripContainers(line);
  const run = fenceRun(rest);
  if (!isOpener(run)) return st;
  const a1 = run.rest.toLowerCase().includes(FENCE_INFO);
  return withMark(a1 ? { ...st, lookalike: true } : st, M.CONTAINER);
}

function openCandidate(index, st) {
  // Tracking stops at MAX_CANDIDATES: two candidates already decide the result, and copying a growing list per
  // heading would make a body of 50000 headings quadratic.
  const candidates = st.candidates.length < MAX_CANDIDATES ? [...st.candidates, { start: index, end: -1 }] : st.candidates;
  const next = { ...st, candidates, ownedUntil: index + OWNED_FENCE_OFFSET };
  return st.html ? withMark(next, M.HTML) : next;
}

function openFence(line, index, run, st) {
  // The block's own fence is the exact opener directly after the heading (the parser then checks the blank line).
  const owned = index <= st.ownedUntil && line === OWNED_FENCE;
  const stray = !owned && run.rest.toLowerCase().includes(FENCE_INFO);
  const next = {
    ...st, html: false, fence: { mark: run.mark, len: run.len, indent: run.indent, owned },
    ownedUntil: owned ? -1 : st.ownedUntil, strayFence: st.strayFence || stray,
  };
  return st.html ? withMark(next, M.HTML) : next;
}

// Handles a line in normal text: heading, fence opener, or plain text that may open or close comments.
function stepInText(line, index, next, st) {
  if (onlySpacesOrTabs(line)) return st.html ? { ...st, html: false } : st;
  if (line === HEADING) return openCandidate(index, st);
  let cur = st.lookalike || !headingLookalike(line, next) ? st : { ...st, lookalike: true };
  const run = fenceRun(line);
  if (isOpener(run)) return openFence(line, index, run, cur);
  cur = markHtml(line, markContainerFence(line, cur));
  const r = commentScan(line, 0, false);
  return { ...cur, inComment: r.open, marks: withMarks(cur.marks, r.marks) };
}

// Handles a line while a fence is open. A line left of the opener's indent means the reader may have ended a list
// item (and with it the fence) here: marked.
function stepInFence(line, index, st) {
  const f = st.fence;
  const run = fenceRun(line);
  const closes = run !== null && run.mark === f.mark && run.len >= f.len && onlySpacesOrTabs(run.rest);
  const left = f.indent > 0 && !onlySpacesOrTabs(line) && leadingSpaces(line) < f.indent;
  const cur = left ? withMark(st, M.DEDENT) : st;
  if (!closes) return cur;
  const last = cur.candidates.length - 1;
  const candidates = f.owned ? cur.candidates.map((c, k) => (k === last ? { ...c, end: index } : c)) : cur.candidates;
  return { ...cur, fence: null, candidates };
}

function step(line, index, next, st) {
  if (st.inComment) return inCommentStep(line, st);
  return st.fence === null ? stepInText(line, index, next, st) : stepInFence(line, index, st);
}

// Marks of the whole text: a BOM (readers differ on whether they drop it), a lone CR, VT or FF.
function textMarks(raw, unified) {
  return [
    ...(raw.charCodeAt(0) === BOM ? [M.BOM] : []),
    ...(unified.includes('\r') ? [M.CR] : []),
    ...(unified.includes(VT) || unified.includes(FF) ? [M.CTRL] : []),
  ];
}

// scanBody(text) -> {ok:false, detail:'too_large'|'non_ascii'} for an oversize body or a NUL byte (detail enums of
// the parser), else {ok:true, lines, candidates:[{start, end}], strayFence, lookalike, marks:[enum], unterminated}.
// `end` is the closing fence line of the candidate's own fence, -1 when that fence is missing or never closed. One
// leading BOM is dropped from the lines and marked. `unterminated` is true when a comment or a fence (also the block's own) is open at the end.
// A non-string reads as empty.
function scanBody(text) {
  const raw = typeof text === 'string' ? text : '';
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) return { ok: false, detail: 'too_large' };
  if (raw.includes(NUL)) return { ok: false, detail: 'non_ascii' };
  const unified = (raw.charCodeAt(0) === BOM ? raw.slice(1) : raw).split('\r\n').join('\n');
  const lines = unified.split('\n');
  let st = {
    inComment: false, fence: null, candidates: [], ownedUntil: -1, strayFence: false, lookalike: false, html: false,
    marks: textMarks(raw, unified),
  };
  for (let i = 0; i < lines.length; i += 1) st = step(lines[i], i, lines[i + 1], st);
  const unterminated = st.inComment || st.fence !== null;
  const open = st.inComment || (st.fence !== null && !st.fence.owned);
  return {
    ok: true,
    lines,
    candidates: st.candidates,
    strayFence: st.strayFence,
    lookalike: st.lookalike,
    marks: open ? withMarks(st.marks, [M.OPEN]) : st.marks,
    unterminated,
  };
}

module.exports = { scanBody, MAX_BODY_BYTES, HEADING, OWNED_FENCE };
