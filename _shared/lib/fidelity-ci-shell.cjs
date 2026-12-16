'use strict';

// ---------------------------------------------------------------------------
// fidelity-ci-shell - spec 055 (roadmap 060): the smallest lexical model that lets fidelity-ci.cjs tell where a test
// command runs. Pure functions, no fs, no state. Quote-aware tokens, structural brackets (subshell `( )`, group `{ }`)
// and the directory scope they imply. Nothing is executed and nothing is resolved to a runner invocation: a command in
// a subshell or group fails closed in the caller.
// ---------------------------------------------------------------------------

const MAX_FRAMES = 1000; // deeper bracket nesting: the directory becomes unknown (fail closed)
const NO_SUBST = Object.freeze({ d: 0, bt: false }); // start scope of one run text: no open `$(`, no open backtick

/** Same tokens as the original tokenizer (quotes dropped, no escapes); `q` marks a token that came from quotes, `at` is its offset (plus `base`). */
function tokenizeQ(seg, base = 0) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(seg)) !== null) {
    const quoted = m[1] !== undefined || m[2] !== undefined;
    out.push({ t: quoted ? (m[1] !== undefined ? m[1] : m[2]) : m[3], q: quoted, at: base + m.index });
  }
  return out;
}

/**
 * One unquoted token against the substitution scope `{d, bt}` (open `$(` depth, backtick parity).
 * Returns the number of trailing `)` that close no substitution (structural subshell closers), the new scope, and how many
 * `(` opened (`so`) and `)` closed (`sc`) a substitution (`$(`, `$((`, a `(` inside one): the count rule of round 2 needs them.
 */
function scanToken(tok, scope) {
  const free = new Set();
  let d = scope.d;
  let bt = scope.bt;
  let [so, sc] = [0, 0];
  for (let i = 0; i < tok.length; i++) {
    const c = tok[i];
    if (c === '`') bt = !bt;
    else if (c === '$' && tok[i + 1] === '(') { d++; so++; i++; } else if (c === '(' && d > 0) { d++; so++; }
    else if (c === ')') { if (d > 0) { d--; sc++; } else if (!bt) free.add(i); }
  }
  let trailing = 0;
  while (free.has(tok.length - 1 - trailing)) trailing++;
  return { trailing, scope: { d, bt }, so, sc };
}

/** Strips trailing structural `)` from the unquoted tokens and carries the substitution scope across tokens. */
function stripClosers(toks, scope) {
  let sc = scope;
  const subst = { open: 0, close: 0 };
  const parts = toks.map((x) => {
    if (x.q) return { t: x.t, q: true, at: x.at, closes: 0 };
    const r = scanToken(x.t, sc);
    sc = r.scope;
    subst.open += r.so;
    subst.close += r.sc;
    return { t: x.t.slice(0, x.t.length - r.trailing), q: false, at: x.at, closes: r.trailing };
  });
  return { parts, scope: sc, subst };
}

/**
 * Reads one command segment. `isSkip(word)` names the prefix words (`time`, `!`, `do`, `NAME=VALUE` ...) that may stand before an opener.
 * Returns the tokens without structural brackets, the frame types opened before and closed after the command, the new scope,
 * and `subst` (the count of `(` and `)` that belong to substitutions).
 * A bracket from a quoted token and a `)` that closes a `$(` or backtick substitution are never structural.
 */
function readSegment(toks, scope, isSkip) {
  const { parts: stripped, scope: next, subst } = stripClosers(toks, scope);
  let parts = stripped;
  const opens = [];
  const closes = [];
  if (parts.length > 0 && !parts[0].q && parts[0].t === '}') { // `}` is a group end only at command position
    closes.push('group');
    parts = parts.slice(1);
  }
  let at = 0;
  while (at < parts.length && isSkip(parts[at].t)) at++;
  // Leading openers, one pass: a token that is only openers is consumed, a token with a rest keeps the rest and ends the loop.
  let end = at;
  let rest = null;
  while (end < parts.length && !parts[end].q && rest === null) {
    const t = parts[end].t;
    let n = 0;
    while (t[n] === '(' || t[n] === '{') opens.push(t[n++] === '(' ? 'sub' : 'group');
    if (n === 0) break;
    if (n < t.length) rest = { ...parts[end], t: t.slice(n) };
    end++;
  }
  parts = [...parts.slice(0, at), ...(rest === null ? [] : [rest]), ...parts.slice(end)];
  for (const p of stripped) for (let i = 0; i < p.closes; i++) closes.push('sub');
  const rich = parts.filter((p) => p.q || p.t !== '');
  return { tokens: rich.map((p) => p.t), rich, opens, closes, scope: next, subst };
}

// ---------- directory scope: a persistent stack of frames, so every step returns a new context ----------

/** @returns {{here: (string|null), top: (object|null), depth: number, over: number}} */
function newScope(here) { return { here, top: null, depth: 0, over: 0 }; }

/** True while a command runs inside an open subshell or group (or inside frames beyond the cap). */
const inFrame = (ctx) => ctx.depth + ctx.over > 0;

function openFrames(ctx, opens) {
  return opens.reduce((c, type) => (c.depth >= MAX_FRAMES
    ? { ...c, here: null, over: c.over + 1 }
    : { ...c, top: { type, saved: c.here, parent: c.top }, depth: c.depth + 1 }), ctx);
}

/** A `)` restores the directory saved at its `(`, a `}` keeps the current one; a closer with no matching frame makes it unknown. */
function closeFrames(ctx, closes) {
  return closes.reduce((c, type) => {
    if (c.over > 0) return { ...c, here: null, over: c.over - 1 };
    if (c.top === null || c.top.type !== type) return { ...c, here: null };
    return { ...c, here: type === 'sub' ? c.top.saved : c.here, top: c.top.parent, depth: c.depth - 1 };
  }, ctx);
}

/** True when every closer in `closes` has a frame of its type to close (frames are the ones already opened in `ctx`). */
function closersMatch(ctx, closes) {
  let top = ctx.top;
  let over = ctx.over;
  for (const type of closes) {
    if (over > 0) over--;
    else if (top === null || top.type !== type) return false;
    else top = top.parent;
  }
  return true;
}

const CASE_WORD = /(?:^|[\s;&|(){])case(?=\s)/;
const oddQuotes = (s) => ['"', "'"].some((q) => (s.split(q).length - 1) % 2 === 1);

/** The unquoted `(` and `)` of the tokens, and whether an unquoted token holds a backslash. */
function rawParens(toks) {
  const n = { open: 0, close: 0, esc: false };
  for (const x of toks) {
    if (x.q) continue;
    for (const c of x.t) {
      if (c === '(') n.open++;
      else if (c === ')') n.close++;
      else if (c === '\\') n.esc = true;
    }
  }
  return n;
}

const countOf = (list, type) => list.filter((x) => x === type).length;

/** Count rule (b), one segment: every unquoted `(` and `)` is a structural bracket or part of a substitution. */
function segmentCountsOff(raw, r) {
  return raw.open !== countOf(r.opens, 'sub') + r.subst.open || raw.close !== countOf(r.closes, 'sub') + r.subst.close;
}

/**
 * Spec 055 review round 2, the paren count rule. True when the run holds a bracket that the structural reading may get wrong:
 * (a) an unquoted token with a backslash (`\(`, `\)`); (b) in some segment a `(` or `)` that is neither a structural subshell bracket nor
 * part of a substitution (`arr=( x )`, `<( )`, `@( )`, `[[ a == (b) ]]`, `f()`, `${x//)/}`); (c) the structural brackets of the whole run
 * do not balance: a closer with no opener (at any point) or an opener never closed. The whole run is read before any segment is stepped, so
 * a closer at the end of the run reaches back to a command that an earlier `)` seemed to release. Brackets in quotes are not counted.
 */
function parenCountsOff(text, isSkip) {
  let scope = NO_SUBST;
  let ctx = newScope('');
  for (const { s, at } of splitSegments(text)) {
    const toks = tokenizeQ(s, at);
    const raw = rawParens(toks);
    const r = readSegment(toks, scope, isSkip);
    scope = r.scope;
    if (raw.esc) return true; // (a)
    if (segmentCountsOff(raw, r)) return true; // (b)
    const open = openFrames(ctx, r.opens);
    if (!closersMatch(open, r.closes)) return true; // (c) a closer with no frame of its type
    ctx = closeFrames(open, r.closes);
  }
  return inFrame(ctx); // (c) a frame never closed
}

/**
 * Can the run text hold a `)` that bash does not read as a subshell closer? A case pattern, a heredoc line, a backtick text or a string
 * that the segment splitter cut at `;`, `|` or a newline (round 1: the triggers below), or any bracket that the count rule cannot place
 * (round 2: `parenCountsOff`). Then no `)` of the run is trusted (fail closed). `isSkip` names the words that may stand before an opener.
 */
function parenUntrusted(text, isSkip) {
  return CASE_WORD.test(text) || text.includes('<<') || text.includes('`') || splitSegments(text).some(({ s }) => oddQuotes(s))
    || parenCountsOff(text, isSkip);
}

// ---------- wrappers (spec 055 FR-003): a test command behind timeout, xargs, `sh -c`, env or time is seen but not modelled ----------

const SHELLS = new Set(['bash', 'sh', 'dash', 'zsh']);
const MAX_OPERANDS = 256; // suffix scan bound: a wrapper with more operands fails closed without a scan to the end
const FLAG_WITH_ARG = new Set(['-o', '+o', '-O', '+O']);

const baseName = (t) => t.slice(t.lastIndexOf('/') + 1);

/** The same segments as `text.split(/&&|\|\||;|\||\r?\n/)` after trim and drop of empties, each with the offset of its first character in `text`. */
function splitSegments(text) {
  const out = [];
  const re = /&&|\|\||;|\||\r?\n/g;
  const push = (from, to) => {
    const raw = text.slice(from, to);
    const s = raw.trim();
    if (s !== '') out.push({ s, at: from + (raw.length - raw.trimStart().length) });
  };
  let from = 0;
  let m;
  while ((m = re.exec(text)) !== null) { push(from, m.index); from = m.index + m[0].length; }
  push(from, text.length);
  return out;
}

/** The `-c` operand. A quote that the segment splitter cut in the middle of the string is closed again from the raw run text. */
function operandText(tok, text) {
  const quote = tok.t[0];
  if (tok.q || (quote !== '"' && quote !== "'")) return tok.t;
  const end = text.indexOf(quote, tok.at + 1);
  return text.slice(tok.at + 1, end < 0 ? text.length : end);
}

const SHELL_FLAG = /^[-+]{1,2}[A-Za-z][\w-]*$/;

/** The index of the first operand after `from`: later flags (`-c -e cmd`) and one `--` are skipped. -1 when there is none. */
function operandIndex(rich, from) {
  let j = from;
  while (j < rich.length && (SHELL_FLAG.test(rich[j].t) || rich[j].t === '--')) {
    if (rich[j].t === '--') { j++; break; }
    j += FLAG_WITH_ARG.has(rich[j].t) ? 2 : 1;
  }
  return j < rich.length ? j : -1;
}

/** `bash|sh|dash|zsh [flags] -c <operand>` (also `-lc`, `-ec`, `-l -c`, `-o pipefail -c`, `-c --`) at the head of `rich`: {w, operand}, else null. */
function shellOperand(rich, text) {
  const head = rich.length > 0 ? baseName(rich[0].t) : '';
  if (!SHELLS.has(head)) return null;
  for (let i = 1; i < rich.length && SHELL_FLAG.test(rich[i].t); i += FLAG_WITH_ARG.has(rich[i].t) ? 2 : 1) {
    if (/^-[A-Za-z]*c[A-Za-z]*$/.test(rich[i].t)) {
      const at = operandIndex(rich, i + 1);
      return at < 0 ? null : { w: `${head} -c`, operand: operandText(rich[at], text) };
    }
  }
  return null;
}

/** Detect-only walk of a string: 'yes' when a test command (or a nested wrapper around one) could run in it, 'too-deep' past the nesting bound. */
function strVerdict(str, depth, lang) {
  if (depth > lang.maxDepth) return 'too-deep';
  let scope = NO_SUBST;
  for (const { s, at } of splitSegments(str)) {
    const r = readSegment(tokenizeQ(s, at), scope, lang.isSkip);
    scope = r.scope;
    const cmd = lang.classify(r.tokens);
    if (cmd !== null && cmd.kind !== 'cd') return 'yes';
    const w = cmd === null ? wrapperCmd(r.rich, str, depth, lang) : null;
    if (w !== null) return w.kind === 'deep' ? 'too-deep' : 'yes';
  }
  return 'no';
}

/** Does a test command run somewhere in these operand tokens? Every suffix is a possible command start, so nested wrappers need no recursion. */
function operandsVerdict(ops, text, depth, lang) {
  const scan = ops.slice(0, MAX_OPERANDS);
  for (let k = 0; k < scan.length; k++) {
    const sub = scan.slice(k);
    const cmd = lang.classify(sub.map((x) => x.t));
    if (cmd !== null && cmd.kind !== 'cd') return 'yes';
    const sh = shellOperand(sub, text);
    const v = sh === null ? 'no' : strVerdict(sh.operand, depth + 1, lang);
    if (v !== 'no') return v;
  }
  return ops.length > MAX_OPERANDS ? 'yes' : 'no';
}

const verdictCmd = (v, w) => (v === 'yes' ? { kind: 'wrapper', w } : (v === 'too-deep' ? { kind: 'deep' } : null));

/**
 * `rich` is one segment that `classify` does not recognize. Returns {kind:'wrapper', w} when a test command could run behind it
 * (w names the outermost wrapper), {kind:'deep'} past the nesting bound, else null (no reason: `bash -c "echo x"`, `timeout 5 sleep 1`).
 * `text` is the run text the token offsets refer to; `depth` is the walk depth of the segment.
 */
function wrapperCmd(rich, text, depth, lang) {
  const { rest, stop } = lang.strip(rich.map((x) => x.t));
  const toks = rich.slice(rich.length - rest.length);
  const sh = shellOperand(toks, text);
  if (sh !== null) return verdictCmd(strVerdict(sh.operand, depth + 1, lang), sh.w);
  const head = toks.length > 0 ? baseName(toks[0].t) : '';
  const w = stop || (head === 'timeout' || head === 'xargs' ? head : '');
  return w === '' ? null : verdictCmd(operandsVerdict(stop ? toks : toks.slice(1), text, depth, lang), w);
}

module.exports = { tokenizeQ, readSegment, newScope, openFrames, closeFrames, closersMatch, parenUntrusted, inFrame, NO_SUBST, MAX_FRAMES, splitSegments, wrapperCmd, strVerdict };
