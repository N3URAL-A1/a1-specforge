'use strict';
// destructive-calls: the js and py shapes of the destructive-test-sandbox-gate matcher that the shell tokens cannot see (spec 058,
// feature 065): a recursive rm whose target is not a constant string (argument list, or command string built by concatenation, f-string,
// % or .format), a computed fs member, and the one exempt python line `<name>.rmtree(tmpguard.inside(...))`. Pure; every pass is linear.
// `code` is one logical line without its trailing comment, `blanked` the same line with the string contents replaced by blanks
// (equal length, from destructive-text.cjs), so brackets and commas inside strings do not count.
const R_M = 'r' + 'm';
const QUOTES = Object.freeze(['"', "'", '`']);
const OPENERS = Object.freeze(['(', '[', '{']);
const CLOSERS = Object.freeze([')', ']', '}']);
const GUARD_CALL = 'tmpguard.inside(';
const RE_RM_PATH = new RegExp(`^([^\\s]*/)?${R_M}$`);
const RE_COMPUTED = /(^|[^A-Za-z0-9_])(fs|fsp|promises)[ \t]*\[[ \t]*['"`](rm|rmSync|rmdir|rmdirSync)['"`][ \t]*\]/g;

const isRecursive = (f) => f === '--recursive' || (/^-[A-Za-z]+$/.test(f) && /[rR]/.test(f));
const skipBlank = (s, at) => { let i = at; while (s[i] === ' ' || s[i] === '\t') i += 1; return i; };

/** The string literals of a line: {start (prefix included), end (behind the closing quote), body, quote, prefix}. q0: opened earlier. */
function literalsOf(code, q0, lang) {
  const out = [];
  let open = q0 === '' ? null : { start: 0, from: 0, quote: q0, prefix: '' };
  const close = (to, end) => out.push({ start: open.start, end, body: code.slice(open.from, to), quote: open.quote, prefix: open.prefix });
  for (let i = 0; i < code.length;) {
    const c = code[i];
    if (c === '\\') { i += 2; continue; }
    if (open === null && QUOTES.includes(c)) {
      const m = lang === 'py' ? /(^|[^A-Za-z0-9_])([rRbBfFuU]{1,2})$/.exec(code.slice(Math.max(0, i - 3), i)) : null;
      const prefix = m ? m[2] : '';
      open = { start: i - prefix.length, from: i + 1, quote: c, prefix };
    } else if (open !== null && c === open.quote) {
      close(i, i + 1);
      open = null;
    }
    i += 1;
  }
  if (open !== null) close(code.length, code.length);
  return out;
}

const isConstant = (lit) => !(lit.quote === '`' && lit.body.includes('${')) && !(/[fF]/.test(lit.prefix) && lit.body.includes('{'));

/** The value of an element made of constant literals joined by +, else null. */
function constantValue(code, from, to, byStart) {
  let at = skipBlank(code, from);
  let value = '';
  for (;;) {
    const lit = byStart.get(at);
    if (!lit || lit.end > to || !isConstant(lit)) return null;
    value += lit.body;
    at = skipBlank(code, lit.end);
    if (at >= to) return value;
    if (code[at] !== '+') return null;
    at = skipBlank(code, at + 1);
  }
}

/** The index of the next `,` or closing bracket at depth 0 from `at` (or the line end). */
function elementEnd(blanked, at) {
  let depth = 0;
  for (let i = at; i < blanked.length; i += 1) {
    const c = blanked[i];
    if (OPENERS.includes(c)) depth += 1;
    else if (CLOSERS.includes(c)) { if (depth === 0) return i; depth -= 1; } else if (c === ',' && depth === 0) return i;
  }
  return blanked.length;
}

/** The arguments behind the literal `'rm'`: {variable (recursive with a target that is no constant), end (consumed up to)}. */
function argumentList(code, blanked, lit, byStart) {
  let at = skipBlank(blanked, lit.end);
  if (blanked[at] !== ',') return { variable: false, end: lit.end };
  at = skipBlank(blanked, at + 1);
  const inArray = blanked[at] === '[';
  if (inArray) at += 1;
  let rec = false;
  let other = false;
  let ddash = false;
  for (;;) {
    const end = elementEnd(blanked, at);
    const element = code.slice(at, end).trim();
    const optionOrCallback = !inArray && (element.startsWith('{') || element.startsWith('function') || element.includes('=>'));
    if (element !== '' && !optionOrCallback) {
      const value = constantValue(code, at, end, byStart);
      if (value === null) other = true;
      else if (!ddash && value === '--') ddash = true;
      else if (!ddash && isRecursive(value)) rec = true;
    }
    at = end;
    if (blanked[at] !== ',') break;
    at += 1;
  }
  if (inArray && blanked[at] === ']') {
    const next = blanked[skipBlank(blanked, at + 1)];
    if (next === '.' || next === '+') other = true;
  }
  return { variable: rec && other, end: at };
}

/** True when the last command of a string literal is a recursive rm (not git rm): what is appended to it is a target. */
function openRmCommand(body) {
  const words = body.split(/[;&|\n]|\\n/).pop().split(/\s+/).filter((w) => w !== '').map((w) => w.replace(/['"\\]/g, ''));
  let seen = false;
  let first = '';
  for (const w of words) {
    if (first === '' && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) first = w.split('/').pop();
    if (seen && isRecursive(w)) return true;
    if (RE_RM_PATH.test(w) && first !== 'git' && !/_git$/.test(first)) seen = true;
  }
  return false;
}

/** For each literal: is something that is no constant appended to it? Right to left, so a long chain is walked once. */
function appendedVariable(blanked, lits, lang) {
  const out = new Array(lits.length).fill(false);
  for (let k = lits.length - 1; k >= 0; k -= 1) {
    let at = skipBlank(blanked, lits[k].end);
    const plus = blanked[at] === '+';
    if (plus) at = skipBlank(blanked, at + 1);
    const next = lits[k + 1];
    if (next && next.start === at) out[k] = !isConstant(next) || out[k + 1];
    else if (plus) out[k] = at < blanked.length;
    else out[k] = blanked.startsWith('.concat(', at) || (lang === 'py' && (blanked[at] === '%' || blanked.startsWith('.format(', at)));
  }
  return out;
}

const RE_GIT_WORD = /(^|[/_])git$/;

/**
 * Tells for each literal, in order, whether a `git` literal stands before it in the same call or array, so `'rm'` is git's own
 * subcommand. One pointer over the line: the flag drops at a `;` or at a bracket that closes past the git literal.
 */
function gitTracker(blanked, gitAbove) {
  let at = 0;
  let depth = gitAbove ? 0 : null;
  return (lit) => {
    for (; at < lit.start; at += 1) {
      const c = blanked[at];
      if (depth === null) continue;
      if (OPENERS.includes(c)) depth += 1;
      else if (CLOSERS.includes(c)) depth = depth === 0 ? null : depth - 1;
      else if (c === ';') depth = null;
    }
    const held = depth !== null;
    at = Math.max(at, lit.end);
    if (RE_GIT_WORD.test(lit.body)) depth = 0;
    return held;
  };
}

/** A recursive rm whose target is an identifier, a member, a call or any other expression. gitAbove: the line above handed over to git. */
function rmTargetVariable(code, q0, blanked, lang, gitAbove) {
  if (!code.includes(R_M)) return false;
  const lits = literalsOf(code, q0, lang);
  const byStart = new Map(lits.map((l) => [l.start, l]));
  const appended = appendedVariable(blanked, lits, lang);
  const afterGit = gitTracker(blanked, gitAbove);
  let consumed = 0;
  for (let k = 0; k < lits.length; k += 1) {
    const lit = lits[k];
    const gitOwns = afterGit(lit);
    if (openRmCommand(lit.body) && (appended[k] || (!isConstant(lit) && lit.body.includes('{')))) return true;
    if (lit.start >= consumed && isConstant(lit) && RE_RM_PATH.test(lit.body)) {
      const list = argumentList(code, blanked, lit, byStart);
      if (list.variable && !gitOwns) return true;
      consumed = list.end;
    }
  }
  return false;
}

/** `fs['rmSync'](x)` in code; the same text inside a string literal does not count. */
function computedRemoval(code, blanked) {
  for (const m of code.matchAll(RE_COMPUTED)) {
    const at = m.index + m[1].length;
    if (blanked[at] === code[at]) return true;
  }
  return false;
}

/** The index of the bracket that closes the one opened before `at`, or -1. */
function closing(blanked, at) {
  let depth = 0;
  for (let i = at; i < blanked.length; i += 1) {
    if (OPENERS.includes(blanked[i])) depth += 1;
    else if (CLOSERS.includes(blanked[i])) { if (depth === 0) return i; depth -= 1; }
  }
  return -1;
}

/**
 * The one exempt line (spec 058 clarification 2026-12-22): `<name>.rmtree(tmpguard.inside(...))`, one rmtree call on the line and the
 * whole first argument being that call, so the target is proven at run time.
 */
function guardedRmtree(code, blanked) {
  const head = /^[ \t]*[A-Za-z_][A-Za-z0-9_]*\.rmtree\(/.exec(blanked);
  if (head === null || !blanked.startsWith(GUARD_CALL, head[0].length)) return false;
  if (code.split(/rmtree[ \t]*\(/).length !== 2) return false;
  const inner = closing(blanked, head[0].length + GUARD_CALL.length);
  if (inner < 0) return false;
  const next = skipBlank(blanked, inner + 1);
  if (blanked[next] !== ',' && blanked[next] !== ')') return false;
  const outer = blanked[next] === ')' ? next : closing(blanked, next);
  return outer >= 0 && blanked.slice(outer + 1).trim() === '';
}

module.exports = { rmTargetVariable, computedRemoval, guardedRmtree };
