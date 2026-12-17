'use strict';
// Count rule for the Review-Verlauf block in a PR body (spec 057-review-rounds-class-sweep, FR-014; owner decision
// SIMPLIFY after two review rounds, house precedent: spec 055 count rule). The scanner does NOT model Markdown: no
// comments, fences, containers, setext, HTML. The reader (GitHub, CommonMark) may see another document than any model
// of it; a count of names on the raw text cannot diverge from it.
//   normalise : ONE linear pass over the whole body. Numeric references (&#NN; &#xHH;) are decoded; EVERY well-formed
//               named reference `&name;` (name = a letter and up to 31 letters or digits, then `;`) is dropped as a whole,
//               the `&`, the name and the `;`: a decoder turns most of them into an invisible character (&NoBreak;
//               &lrm; &ic; &NegativeThinSpace; ...) or into text that is not ASCII, never into the ASCII letters of the
//               name, so dropping them counts the names whatever invisible reference splits them (an over-count only
//               leads to a refusal). Every other character that is not an ASCII letter or digit is dropped; the rest is
//               lower-cased. RESIDUAL (named, not fixed): a named reference WITHOUT the semicolon (legacy HTML5 names such
//               as `&shy`) is decoded by browsers in HTML blocks only, not by CommonMark; it stays letters here.
//               A literal `&reviewverlauf;` (not an entity) is dropped too and is not counted: it cannot forge data.
//   N1 / N2   : number of `reviewverlauf` / `a1verlauf` in the normalised text (non-overlapping, linear).
//   locateBlock: the exact lines `## Review-Verlauf` (column 0), one blank line, `` ```a1-verlauf ``, up to the first
//               line that is exactly three backticks.
// The parser reads a block only when N1 == 1, N2 == 1 and the exact lines exist; 0/0 is `missing`; all else is refused.
// Price: a PR text that mentions the name anywhere else (prose, a second form) is refused: write `Verlauf-Block` in
// prose. Pure functions; requires nothing. The grammar and the parser live in review-verlauf.cjs.

const MAX_BODY_BYTES = 1024 * 1024;
const HEADING = '## Review-Verlauf';
const OWNED_FENCE = '```a1-verlauf';
const CLOSE_FENCE = '```';
const NAME_REVIEW = 'reviewverlauf';
const NAME_FENCE = 'a1verlauf';
const NAMED_REFERENCE_TAIL_MAX = 31;
const MAX_REFERENCE_DIGITS = 32;
const NUL = String.fromCharCode(0);
const CODE_AMP = 38;
const CODE_HASH = 35;
const CODE_a = 97;
const CODE_z = 122;
const CODE_A = 65;
const CODE_Z = 90;
const CODE_F = 70;
const CODE_f = 102;
const CODE_ZERO = 48;
const CODE_NINE = 57;
const CASE_SHIFT = 32;
const BLOCK_LINES_BEFORE_CLOSE = 3;

const isDec = (c) => c >= CODE_ZERO && c <= CODE_NINE;
const isHex = (c) => isDec(c) || (c >= CODE_A && c <= CODE_F) || (c >= CODE_a && c <= CODE_f);

// `&#` at `at`: the decoded code point and the position after the reference, or null when it is not a reference.
function numericReference(text, at) {
  let pos = at + 2;
  const hex = text[pos] === 'x' || text[pos] === 'X';
  if (hex) pos += 1;
  const from = pos;
  while (pos - from < MAX_REFERENCE_DIGITS && (hex ? isHex : isDec)(text.charCodeAt(pos))) pos += 1;
  if (pos === from || text[pos] !== ';') return null;
  return { code: parseInt(text.slice(from, pos), hex ? 16 : 10), next: pos + 1 };
}

const isAsciiLetter = (c) => (c >= CODE_a && c <= CODE_z) || (c >= CODE_A && c <= CODE_Z);

// `&` at `at`: the length of the well-formed named reference `&name;` there, else 0.
function namedReferenceLength(text, at) {
  if (!isAsciiLetter(text.charCodeAt(at + 1))) return 0;
  let pos = at + 2;
  while (pos - (at + 2) < NAMED_REFERENCE_TAIL_MAX && (isAsciiLetter(text.charCodeAt(pos)) || isDec(text.charCodeAt(pos)))) pos += 1;
  return text[pos] === ';' ? pos + 1 - at : 0;
}

// The lower-case ASCII letter or digit for a code point, else 0.
function keptCode(code) {
  if (isDec(code) || (code >= CODE_a && code <= CODE_z)) return code;
  return code >= CODE_A && code <= CODE_Z ? code + CASE_SHIFT : 0;
}

function normalise(text) {
  const out = Buffer.alloc(text.length);
  let used = 0;
  let pos = 0;
  while (pos < text.length) {
    const c = text.charCodeAt(pos);
    if (c === CODE_AMP) {
      const ref = text.charCodeAt(pos + 1) === CODE_HASH ? numericReference(text, pos) : null;
      const named = ref === null ? namedReferenceLength(text, pos) : 0;
      if (ref !== null || named > 0) {
        const kept = ref === null ? 0 : keptCode(ref.code);
        if (kept !== 0) { out[used] = kept; used += 1; }
        pos = ref === null ? pos + named : ref.next;
        continue;
      }
    }
    const kept = keptCode(c);
    if (kept !== 0) { out[used] = kept; used += 1; }
    pos += 1;
  }
  return out.toString('latin1', 0, used);
}

function countOf(haystack, needle) {
  let n = 0;
  for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + needle.length)) n += 1;
  return n;
}

function countNames(text) {
  const norm = normalise(typeof text === 'string' ? text : '');
  return { review: countOf(norm, NAME_REVIEW), fence: countOf(norm, NAME_FENCE) };
}

// {start, end} of the exact block lines (heading, blank line, owned fence ... first line of exactly three backticks), or null.
function locateBlock(lines) {
  const start = lines.indexOf(HEADING);
  if (start < 0 || lines[start + 1] !== '' || lines[start + 2] !== OWNED_FENCE) return null;
  const end = lines.indexOf(CLOSE_FENCE, start + BLOCK_LINES_BEFORE_CLOSE);
  return end < 0 ? null : { start, end };
}

// scanBody(text) -> {ok:false, detail:'too_large'|'non_ascii'} for an oversize body or a NUL byte (detail enums of the
// parser), else {ok:true, lines (CRLF read as LF), review: N1, fence: N2, block: {start, end}|null}. A non-string reads as empty.
function scanBody(text) {
  const raw = typeof text === 'string' ? text : '';
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) return { ok: false, detail: 'too_large' };
  if (raw.includes(NUL)) return { ok: false, detail: 'non_ascii' };
  const lines = raw.split('\r\n').join('\n').split('\n');
  return { ok: true, lines, ...countNames(raw), block: locateBlock(lines) };
}

module.exports = { scanBody, normalise, countNames, locateBlock, MAX_BODY_BYTES, HEADING, OWNED_FENCE, CLOSE_FENCE };
