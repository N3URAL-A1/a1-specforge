'use strict';

// ---------------------------------------------------------------------------
// fidelity-ci-shell — spec 055 (roadmap 060): the smallest lexical model that lets fidelity-ci.cjs tell where a test
// command runs. Pure functions, no fs, no state. Quote-aware tokens, structural brackets (subshell `( )`, group `{ }`)
// and the directory scope they imply. Nothing is executed and nothing is resolved to a runner invocation: a command in
// a subshell or group fails closed in the caller.
// ---------------------------------------------------------------------------

const MAX_FRAMES = 1000; // deeper bracket nesting: the directory becomes unknown (fail closed)
const NO_SUBST = Object.freeze({ d: 0, bt: false }); // start scope of one run text: no open `$(`, no open backtick

/** Same tokens as the original tokenizer (quotes dropped, no escapes); `q` marks a token that came from quotes. */
function tokenizeQ(seg) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(seg)) !== null) {
    const quoted = m[1] !== undefined || m[2] !== undefined;
    out.push({ t: quoted ? (m[1] !== undefined ? m[1] : m[2]) : m[3], q: quoted });
  }
  return out;
}

/**
 * One unquoted token against the substitution scope `{d, bt}` (open `$(` depth, backtick parity).
 * Returns the number of trailing `)` that close no substitution (structural subshell closers) and the new scope.
 */
function scanToken(tok, scope) {
  const free = new Set();
  let d = scope.d;
  let bt = scope.bt;
  for (let i = 0; i < tok.length; i++) {
    const c = tok[i];
    if (c === '`') bt = !bt;
    else if (c === '$' && tok[i + 1] === '(') { d++; i++; } else if (c === '(' && d > 0) d++;
    else if (c === ')') { if (d > 0) d--; else if (!bt) free.add(i); }
  }
  let trailing = 0;
  while (free.has(tok.length - 1 - trailing)) trailing++;
  return { trailing, scope: { d, bt } };
}

/** Strips trailing structural `)` from the unquoted tokens and carries the substitution scope across tokens. */
function stripClosers(toks, scope) {
  let sc = scope;
  const parts = toks.map((x) => {
    if (x.q) return { t: x.t, q: true, closes: 0 };
    const r = scanToken(x.t, sc);
    sc = r.scope;
    return { t: x.t.slice(0, x.t.length - r.trailing), q: false, closes: r.trailing };
  });
  return { parts, scope: sc };
}

/**
 * Reads one command segment. `isSkip(word)` names the prefix words (`time`, `!`, `do`, `NAME=VALUE` ...) that may stand before an opener.
 * Returns the tokens without structural brackets, the frame types opened before and closed after the command, and the new scope.
 * A bracket from a quoted token and a `)` that closes a `$(` or backtick substitution are never structural.
 */
function readSegment(toks, scope, isSkip) {
  const { parts: stripped, scope: next } = stripClosers(toks, scope);
  let parts = stripped;
  const opens = [];
  const closes = [];
  if (parts.length > 0 && !parts[0].q && parts[0].t === '}') { // `}` is a group end only at command position
    closes.push('group');
    parts = parts.slice(1);
  }
  let at = 0;
  while (at < parts.length && isSkip(parts[at].t)) at++;
  while (at < parts.length && !parts[at].q && (parts[at].t[0] === '(' || parts[at].t[0] === '{')) {
    opens.push(parts[at].t[0] === '(' ? 'sub' : 'group');
    parts = parts.map((p, i) => (i === at ? { ...p, t: p.t.slice(1) } : p));
    if (parts[at].t === '') at++;
  }
  for (const p of stripped) for (let i = 0; i < p.closes; i++) closes.push('sub');
  return { tokens: parts.filter((p) => p.q || p.t !== '').map((p) => p.t), opens, closes, scope: next };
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

module.exports = { tokenizeQ, readSegment, newScope, openFrames, closeFrames, inFrame, NO_SUBST, MAX_FRAMES };
