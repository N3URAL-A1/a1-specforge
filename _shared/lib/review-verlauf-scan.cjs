'use strict';
// Linear scanner for the Review-Verlauf block in a PR body (spec 057-review-rounds-class-sweep, FR-014).
// The body is untrusted text. One pass over the lines, a state of {in comment, in fence}; the heading is a candidate
// only at column 0, exactly `## Review-Verlauf`, outside both states. An unclosed comment hides everything after it
// (fail-closed: the block is then "missing"). No regular expression runs over the body, nothing backtracks.
// Pure functions; requires nothing. The grammar and the parser live in review-verlauf.cjs.

const MAX_BODY_BYTES = 1024 * 1024;
const HEADING = '## Review-Verlauf';
const OWNED_FENCE = '```a1-verlauf';
const FENCE_INFO = 'a1-verlauf';
const MAX_FENCE_INDENT = 3;
const MIN_FENCE_RUN = 3;
const COMMENT_OPEN = '<!--';
const COMMENT_CLOSE = '-->';
const NUL = String.fromCharCode(0);
// Lines after the heading: blank line, then the fence line that belongs to the block.
const OWNED_FENCE_OFFSET = 2;
const MAX_CANDIDATES = 3;

function normalizeLineEnds(text) {
  return text.split('\r\n').join('\n');
}

// A fence line: up to three spaces, three or more backticks or tildes, then the rest (info string or closing tail).
function fenceRun(line) {
  let i = 0;
  while (i < line.length && line[i] === ' ' && i <= MAX_FENCE_INDENT) i += 1;
  if (i > MAX_FENCE_INDENT) return null;
  const mark = line[i];
  if (mark !== '`' && mark !== '~') return null;
  let j = i;
  while (line[j] === mark) j += 1;
  if (j - i < MIN_FENCE_RUN) return null;
  return { mark, len: j - i, rest: line.slice(j) };
}

function onlySpacesOrTabs(s) {
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] !== ' ' && s[i] !== '\t') return false;
  }
  return true;
}

// Walks one line and returns whether a comment is still open at its end. A comment may open and close many times.
function commentStateAfter(line, from, inComment) {
  let pos = from;
  let open = inComment;
  for (;;) {
    if (open) {
      const close = line.indexOf(COMMENT_CLOSE, pos);
      if (close < 0) return true;
      pos = close + COMMENT_CLOSE.length;
      open = false;
    } else {
      const start = line.indexOf(COMMENT_OPEN, pos);
      if (start < 0) return false;
      pos = start + COMMENT_OPEN.length;
      open = true;
    }
  }
}

// Handles a line while a fence is open. Returns the new fence (or null) and whether this line closed it.
function stepInFence(line, fence) {
  const run = fenceRun(line);
  const closes = run !== null && run.mark === fence.mark && run.len >= fence.len && onlySpacesOrTabs(run.rest);
  return { fence: closes ? null : fence, closed: closes };
}

// Handles a line in normal text: heading, fence opener, or plain text that may open or close comments.
function stepInText(line, index, st) {
  if (line === HEADING) {
    // Tracking stops at MAX_CANDIDATES: two candidates already decide the result, and copying a growing list per
    // heading would make a body of 50000 headings quadratic.
    const candidates = st.candidates.length < MAX_CANDIDATES ? [...st.candidates, { start: index, end: -1 }] : st.candidates;
    return { ...st, candidates, ownedUntil: index + OWNED_FENCE_OFFSET };
  }
  const run = fenceRun(line);
  const isOpener = run !== null && !(run.mark === '`' && run.rest.includes('`'));
  if (!isOpener) {
    const open = commentStateAfter(line, 0, false);
    return open === st.inComment ? st : { ...st, inComment: open };
  }
  // The block's own fence is the exact opener directly after the heading (the parser then checks the blank line).
  const owned = index <= st.ownedUntil && line === OWNED_FENCE;
  const stray = !owned && run.rest.trim() === FENCE_INFO;
  return { ...st, fence: { mark: run.mark, len: run.len, owned }, ownedUntil: owned ? -1 : st.ownedUntil, strayFence: st.strayFence || stray };
}

function step(line, index, st) {
  if (st.inComment) {
    const open = commentStateAfter(line, 0, true);
    return open === st.inComment ? st : { ...st, inComment: open };
  }
  if (st.fence !== null) {
    const r = stepInFence(line, st.fence);
    if (!r.closed) return st;
    const candidates = st.fence.owned
      ? st.candidates.map((c, k) => (k === st.candidates.length - 1 ? { ...c, end: index } : c))
      : st.candidates;
    return { ...st, fence: null, candidates };
  }
  return stepInText(line, index, st);
}

// scanBody(text) -> {ok:false, detail:'too_large'|'non_ascii'} for an oversize body or a NUL byte (detail enums of
// the parser), else {ok:true, lines, candidates:[{start, end}], strayFence, unterminated}. `end` is the closing
// fence line of the candidate's own fence, -1 when that fence is missing or never closed. A non-string reads as empty.
function scanBody(text) {
  const raw = typeof text === 'string' ? text : '';
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) return { ok: false, detail: 'too_large' };
  if (raw.includes(NUL)) return { ok: false, detail: 'non_ascii' };
  const lines = normalizeLineEnds(raw).split('\n');
  let st = { inComment: false, fence: null, candidates: [], ownedUntil: -1, strayFence: false };
  for (let i = 0; i < lines.length; i += 1) st = step(lines[i], i, st);
  return {
    ok: true,
    lines,
    candidates: st.candidates,
    strayFence: st.strayFence,
    unterminated: st.inComment || st.fence !== null,
  };
}

module.exports = { scanBody, MAX_BODY_BYTES, HEADING, OWNED_FENCE };
