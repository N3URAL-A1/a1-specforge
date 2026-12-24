'use strict';
// destructive-text: the text matcher of the registered gate `destructive-test-sandbox-gate` (spec 058, feature 065). Pure: text in,
// findings out. The readers that feed it are in destructive-scan.cjs, the argument and line shapes of js and py in destructive-calls.cjs.
//
// Precision rule (PD-2): the shell rules are never more eager than the 039 lint for the five classes. The matcher below is a port of the
// 039 awk matcher restricted to them (logical lines, comments cut at an unquoted `#` / `//`, quotes carried across lines, the command word
// must be rm with a recursive flag, `rm` after git or a *_git wrapper is no deletion, strings blanked for the JS call rules). Where the two
// could differ the scanner reports less: `rmtree` counts only as a call, and in JS `rmSync` / `fs.rm(` never count inside a string. One
// deliberate difference: a recursive rm with a variable target in a JS or Python argument list or command string is rm-rf-var here
// (039 calls it rm-rf-literal, a class this gate does not report).
// The 039 corpus (_test-fixtures/a1-tmp-hygiene/lint-selftest-cases.txt) is the oracle (check-destructive-scan.cjs, label DS-C).
//
// Opt-outs (Q3, option A): no marker clears one of the five classes on a code line. `a1-fx-lint: allow <reason>` only matters for
// rm-rf-literal. `a1-fx-lint: allow-data <text>` is honoured exactly as in 039: only for quoted data text (a standalone comment line before
// a single-quoted mktemp text in sh; before a statement whose findings vanish with the string contents blanked in JS). The guard
// implementation files are exempt at their real paths relative to the project dir, never by basename.
//
// Known limit: the text is not parsed as js, so a quote or a backtick inside a regex literal reads as the start of a string and can hide
// the code behind it (the rest of the line, for a backtick the lines up to the next one). Refusing a file that ends inside an open template
// string is no way out: five test files of this repository do.
//
// Run time is linear in the input: one pass over the tokens, no pattern with nested repetition; a logical line is bounded.
const calls = require('./destructive-calls.cjs');

const MAX_LINE_CHARS = 256 * 1024;
const DEADLINE_CAUSE = 'scan deadline exceeded';
const GUARD_FILES = Object.freeze(new Set(['_test-fixtures/lib/tmp.sh', '_test-fixtures/lib/safe-tmp.cjs', 'testlib/safe-tmp.sh']));
const RULES = Object.freeze(['rm-rf-var', 'find-delete', 'rmtree', 'rmsync', 'mktemp-d']);
const SQ = "'";
const DQ = '"';
const BT = '`';
const NCH = '\\' + SQ + DQ + BT + ',[]';
const R_M = 'r' + 'm';
const RE_RMS1 = new RegExp('(^|[^A-Za-z0-9_])' + R_M + 'Sync([^A-Za-z0-9_]|$)');
const RE_RMS2 = /(^|[^A-Za-z0-9_])(fs|fsp|promises)[.]rm[ \t]*[(]/;
const RE_RMDOT = /[.]rm[ \t]*[(]/;
const RE_RMBARE = /(^|[^A-Za-z0-9_.])rm[ \t]*[(]/;
const RE_RMDIR = new RegExp('(' + R_M + 'dirSync|[.]' + R_M + 'dir[ \\t]*[(])');
const RE_RM_WORD = /(^|[^A-Za-z0-9_])rm(Sync)?([^A-Za-z0-9_]|$)/;
const RE_IMPORT_OPEN = /^(import|export|const|let|var)\b[^{}=]*\{[^}]*$/;
const RE_RM_LITERAL = /['"`]([^'"`\s]*\/)?rm['"`][ \t]*(,|$)/; // the command name as an argument, its list may go on
const RE_GIT_END = /['"`]([^'"`\s]*\/)?git['"`]$/;
const GIT_END_CHARS = 256; // the end-anchored pattern only ever sees this much
const RE_APPEND_NEXT = /^([+%]|\.format\(|\.concat\()/; // a line that goes on with the command string of the line above
const LOOKAHEAD_LINES = 16; // an argument list is followed this far
const LOOKAHEAD_CHARS = 4096;
const RE_FS_SOURCE = /(from|require[ \t]*\()[ \t]*['"](node:)?fs(\/promises)?['"]/;
const RE_RMTREE_CALL = /(^|[^A-Za-z0-9_])rmtree[ \t]*[(]/;
const RE_DATA_WORD = /(exec|spawn|fork|eval|system|popen|Function)/;
const DATA_MARK = 'a1-fx-lint: allow-data ';

/** Strips blanks and tabs on both ends; a loop, because an end-anchored pattern is quadratic on long blank runs. */
function trim(s) {
  let a = 0;
  let b = s.length;
  while (a < b && (s[a] === ' ' || s[a] === '\t')) a += 1;
  while (b > a && (s[b - 1] === ' ' || s[b - 1] === '\t')) b -= 1;
  return s.slice(a, b);
}

/** True when the code of a line ends with `'git',` (an opened list may follow): the next line's 'rm' belongs to git. */
function handsToGit(code) {
  let t = trim(code);
  if (t.endsWith('[') || t.endsWith('(')) t = trim(t.slice(0, -1));
  return t.endsWith(',') && RE_GIT_END.test(trim(t.slice(0, -1)).slice(-GIT_END_CHARS));
}

/**
 * True when the `'rm'` behind `before` is git's first argument: only the list opened behind `'git',` may stand between them.
 * Known limits of the rule: other git arguments before rm over several lines (`git -C dir`) are a false refusal, and the one-line path
 * (gitTracker in destructive-calls.cjs) still skips a list nested below an opened git list.
 */
function isGitsOwnRm(above, before) {
  if (!handsToGit(above)) return false;
  const lead = trim(before);
  return lead === '' || (lead === '[' && above.endsWith(',')); // `above` is trimmed code; an opener there makes this one nested
}

/** A file this scanner will not judge; the reader turns it into an `unscannable` entry with exactly this cause. */
class ScanRefused extends Error {
  constructor(cause) { super(cause); this.scanCause = cause; }
}

function langOf(rel) {
  if (/\.(sh|bash)$/.test(rel)) return 'sh';
  if (/\.(cjs|js|mjs)$/.test(rel)) return 'js';
  if (/\.py$/.test(rel)) return 'py';
  return null;
}

/** Removes quote, escape, comma, bracket and backtick characters, so a split command word is rejoined (039 `norm`). */
function norm(t) {
  let r = '';
  for (const c of t) if (!NCH.includes(c)) r += c;
  return r;
}

/** Cuts a trailing comment (`#` in sh and py, `//` in js, outside quotes, at a word start) and keeps the quote state st.q across lines. */
function cutComment(st, s, js) {
  let prev = ' ';
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (st.q === SQ && !js) { if (c === SQ) st.q = ''; prev = c; continue; }
    if (c === '\\') { i += 1; prev = 'x'; continue; }
    if (st.q !== '') { if (c === st.q) st.q = ''; prev = c; continue; }
    if (c === SQ || c === DQ || c === BT) { st.q = c; prev = c; continue; }
    const wordStart = prev === ' ' || prev === '\t' || i === 0;
    if (!js && c === '#' && wordStart) return s.slice(0, i);
    if (js && c === '/' && s[i + 1] === '/' && wordStart) return s.slice(0, i);
    prev = c;
  }
  if (js) { if (st.q === SQ || st.q === DQ) st.q = ''; } else if (st.q === BT) st.q = '';
  return s;
}

/** Words; `; | & ( )` are separators (token ";"); tq[k] is 1 when word k starts inside or with a single/double quote, tqs[k] that quote. */
function tokenize(s, q0) {
  const tk = [];
  const tq = [];
  const tqs = [];
  let cur = '';
  let qs = q0 === BT ? '' : q0;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (c === ' ' || c === '\t') { if (cur !== '') { tk.push(cur); cur = ''; } continue; }
    if (c === ';' || c === '|' || c === '&' || c === '(' || c === ')' || (c === BT && qs !== SQ)) {
      if (cur !== '') { tk.push(cur); cur = ''; }
      tq[tk.length] = 0; tqs[tk.length] = ''; tk.push(';');
      continue;
    }
    if (cur === '') {
      tq[tk.length] = ((qs === SQ || qs === DQ) || c === SQ || c === DQ) ? 1 : 0;
      tqs[tk.length] = qs !== '' ? qs : ((c === SQ || c === DQ) ? c : '');
    }
    if (c === '\\') { cur += c + (s[i + 1] || ''); i += 1; continue; }
    if (qs === '') { if (c === SQ || c === DQ) qs = c; } else if (c === qs) qs = '';
    cur += c;
  }
  if (cur !== '') tk.push(cur);
  return { tk, tq, tqs };
}

/** The line with the CONTENT of every string literal (single, double or backtick quote; q0 carried in) replaced by spaces; the quotes stay. */
function blankStrings(s, q0) {
  let r = '';
  let qq = q0;
  let depth = 0;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (depth > 0) {
      r += c;
      if (c === '{') depth += 1;
      else if (c === '}') { depth -= 1; if (depth === 0) qq = BT; }
      continue;
    }
    if (c === '\\') { r += qq !== '' ? '  ' : c + (s[i + 1] || ''); i += 1; continue; }
    if (qq !== '') {
      if (qq === BT && c === '$' && s[i + 1] === '{') { r += '${'; i += 1; depth = 1; qq = ''; continue; }
      if (c === qq) { qq = ''; r += c; } else r += ' ';
      continue;
    }
    if (c === SQ || c === DQ || c === BT) { qq = c; r += c; continue; }
    r += c;
  }
  return r;
}

/** A call in js code (name( or ]( or )( ), keywords excluded: the data marker is for data, not for calls. */
function jsHasCall(s) {
  const t = s.replace(/(^|[^A-Za-z0-9_$.])(if|for|while|switch|catch|function|return|typeof|await)[ \t]*[(]/g, ' (');
  return /[\]A-Za-z0-9_$)][ \t]*[(]/.test(t);
}
const basenameOf = (t) => (t.includes('/') ? t.split('/').pop() : t);
function isRecFlag(f) {
  if (f === '--recursive') return true;
  if (f[0] !== '-' || f[1] === '-') return false;
  const rest = f.slice(1);
  return /^[A-Za-z]+$/.test(rest) && (rest.includes('r') || rest.includes('R'));
}
function isRecForceFlag(f) {
  if (f === '--recursive') return true;
  if (f[0] !== '-' || f[1] === '-') return false;
  const rest = f.slice(1);
  return /^[A-Za-z]+$/.test(rest) && (rest.includes('r') || rest.includes('R')) && rest.includes('f');
}
const isAssign = (w) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w);
const NO_TARGET_TOKENS = Object.freeze(['+', '\\', '\\;']);
const SHELL_WORDS = Object.freeze(['-c', 'eval', 'trap', 'bash', 'sh', 'zsh', 'ssh']);
const NOTHING = Object.freeze({ rec: false, ntg: 0, dyn: false });
const EMPTY_TAIL = Object.freeze({ rm: NOTHING, all: NOTHING, dirFlag: false, del: false, recForce: false });

const addTarget = (s, t) => (NO_TARGET_TOKENS.includes(t) ? s : { rec: s.rec, ntg: s.ntg + 1, dyn: s.dyn || t.includes('$') || t.includes('{}') });
const isDirFlag = (f) => f === '--directory' || (f[0] === '-' && f[1] !== '-' && /^-[A-Za-z]+$/.test(f) && f.includes('d'));

/** What the tokens of one command say about a command word to their left. rm: `--` not yet seen; all: after `--`. */
function prepend(tail, raw, f) {
  const all = addTarget(tail.all, raw);
  let rm;
  if (f === '--') rm = tail.all; // the first `--` is no target; what follows it is
  else if (f.length > 1 && f[0] === '-') rm = isRecFlag(f) ? { ...tail.rm, rec: true } : tail.rm;
  else rm = addTarget(tail.rm, raw);
  return { rm, all, dirFlag: tail.dirFlag || isDirFlag(f), del: tail.del || f === '-delete', recForce: tail.recForce || isRecForceFlag(f) };
}

/** after[i]: the summary of the tokens behind token i up to the next separator; one backward pass. */
function tailsOf(tk, words) {
  const after = new Array(tk.length);
  let tail = EMPTY_TAIL;
  for (let i = tk.length - 1; i >= 0; i -= 1) {
    after[i] = tail;
    tail = tk[i] === ';' ? EMPTY_TAIL : prepend(tail, tk[i], words[i]);
  }
  return after;
}

/** The shell-token rules (rm, mktemp, find, a variable as the command word) of one logical line; one forward pass. */
function analyzeTokens(st, code, q0, ln, emit) {
  const { tk, tq, tqs } = tokenize(code, q0);
  const words = tk.map(norm);
  const after = tailsOf(tk, words);
  let commandWord = null; // the first word of the current command that is no assignment
  let shellSeen = false; // a word that runs its string argument stands left of the token
  for (let i = 0; i < tk.length; i += 1) {
    const nm = basenameOf(words[i]);
    const vcs = commandWord !== null && (commandWord === 'git' || /_git$/.test(commandWord));
    if (nm === R_M && !vcs) {
      const t = after[i].rm;
      const dyn = t.dyn || (t.rec && t.ntg === 0);
      if (t.rec) {
        if (dyn) emit('rm-rf-var', ln);
      }
    } else if (nm === 'mktemp' && after[i].dirFlag) {
      const quotedData = st.datablk !== '' && !st.js && tq[i] && tqs[i] === SQ && !shellSeen;
      if (!quotedData) emit('mktemp-d', ln);
    } else if (nm === 'find' && after[i].del) {
      emit('find-delete', ln);
    } else if (nm[0] === '$' && commandWord === null && after[i].recForce) {
      emit('rm-rf-var', ln);
    }
    if (tk[i] === ';') commandWord = null;
    else if (commandWord === null && !isAssign(words[i])) commandWord = basenameOf(words[i]);
    if (SHELL_WORDS.includes(words[i])) shellSeen = true;
  }
}

/** True when a pair of braces holds the rm word: `{ rm }`, `{ promises: { rmSync } }`. Linear, each brace is visited once. */
function bracesImportRm(s) {
  for (let i = s.indexOf('{'); i >= 0;) {
    const j = s.indexOf('}', i + 1);
    if (j < 0) return false;
    if (RE_RM_WORD.test(s.slice(i + 1, j))) return true;
    i = s.indexOf('{', j + 1);
  }
  return false;
}

/** The detection for one logical line (code without its trailing comment); emit(rule, ln) once per hit. */
function analyze(st, code, q0, ln, emit) {
  if (st.lang === 'py') {
    const blanked = blankStrings(code, q0);
    if (calls.rmTargetVariable(code, q0, blanked, 'py', st.gitAbove)) emit('rm-rf-var', ln);
    if (RE_RMTREE_CALL.test(code) && !(q0 === '' && calls.guardedRmtree(code, blanked))) emit('rmtree', ln);
    return;
  }
  analyzeTokens(st, code, q0, ln, emit);
  const rcode = st.js ? blankStrings(code, q0) : code;
  if (st.js && calls.rmTargetVariable(code, q0, rcode, 'js', st.gitAbove)) emit('rm-rf-var', ln);
  let hit = RE_RMS1.test(rcode) || RE_RMS2.test(rcode) || RE_RMDOT.test(rcode) || RE_RMDIR.test(rcode) || (st.js && calls.computedRemoval(code, rcode));
  if (st.js && bracesImportRm(rcode) && code.includes('fs') && (code.includes('require') || code.includes('from'))) { st.rmImported = true; hit = true; }
  if (!hit && st.js && st.rmImported && RE_RMBARE.test(rcode)) hit = true;
  if (hit) emit('rmsync', ln);
  if (RE_RMTREE_CALL.test(rcode)) emit('rmtree', ln);
}

/** The rest of a js line that starts inside or with block comments; '' when nothing but comment is left. One pointer, one slice. */
function afterBlockComments(txt) {
  let at = 0;
  if (txt[0] === '*') {
    const end = txt.indexOf('*/');
    if (end < 0) return '';
    at = end + 2;
  }
  for (;;) {
    while (txt[at] === ' ' || txt[at] === '\t') at += 1;
    if (!txt.startsWith('/*', at)) break;
    const end = txt.indexOf('*/', at + 2);
    if (end < 0) return '';
    at = end + 2;
  }
  const rest = txt.slice(at);
  return rest.startsWith('//') ? '' : rest;
}

/** A destructuring of fs spread over several lines: `import {\n rm,\n} from 'fs/promises'`. */
function trackImport(st, txt, ln, emit) {
  if (!st.importOpen) {
    if (RE_IMPORT_OPEN.test(txt)) st.importOpen = { rm: RE_RM_WORD.test(txt) };
    return;
  }
  if (RE_RM_WORD.test(txt)) st.importOpen = { rm: true };
  if (!txt.includes('}')) return;
  if (st.importOpen.rm && RE_FS_SOURCE.test(txt)) { st.rmImported = true; emit('rmsync', ln); }
  st.importOpen = null;
}

/** One logical line. */
function handle(st, line, ln, emit) {
  let raw = line;
  let txt = trim(raw);
  if (txt === '') { st.gitNext = false; return; }
  st.gitAbove = false;
  if (st.lang !== 'sh' && (st.gitNext || txt.includes('git'))) {
    const bare = trim(codeOnly(txt, st.lang));
    if (bare !== '') { st.gitAbove = st.gitNext; st.gitNext = handsToGit(bare); } // a comment line changes nothing
  }
  if (st.q === '') {
    if (txt[0] === '#') {
      const p = txt.indexOf(DATA_MARK);
      if (p >= 0 && !st.js && trim(txt.slice(p + DATA_MARK.length)) !== '') st.dataPending = trim(txt.slice(p + DATA_MARK.length));
      return;
    }
    if (st.js && txt.startsWith('//')) {
      const p = txt.indexOf(DATA_MARK);
      if (p >= 0 && trim(txt.slice(p + DATA_MARK.length)) !== '') st.dataPending = trim(txt.slice(p + DATA_MARK.length));
      return;
    }
    if (st.js && (txt[0] === '*' || txt.startsWith('/*'))) {
      raw = afterBlockComments(txt);
      txt = raw;
      if (txt === '') return;
    }
    if (st.js) trackImport(st, txt, ln, emit);
  }
  if (st.q === '') { st.datablk = st.dataPending; st.dataPending = ''; }
  const q0 = st.q;
  const need = st.q !== '' || raw.includes(SQ) || raw.includes(DQ) || raw.includes(BT) || raw.includes(st.js ? '//' : '#');
  const code = need ? cutComment(st, raw, st.js) : raw;
  const nc = norm(code);
  if (!nc.includes('rm') && !nc.includes('mktemp') && !nc.includes('find') && !nc.includes('-r') && !nc.includes('-R') && !nc.includes('--recursive')) return;
  if (st.js && st.datablk !== '') {
    const first = [];
    analyze(st, code, q0, ln, (r) => first.push(r));
    if (first.length > 0) {
      const keep = st.rmImported;
      const blanked = blankStrings(code, q0);
      const second = [];
      analyze(st, blanked, q0, ln, (r) => second.push(r));
      st.rmImported = keep;
      if (second.length === 0 && !RE_DATA_WORD.test(blanked) && !jsHasCall(blanked)) return;
    }
  }
  analyze(st, code, q0, ln, emit);
}

/** One js or py line without its comments (a trailing one and, in js, the block comments on the line). */
function codeOnly(line, lang) {
  if (lang === 'js' && trim(line).startsWith('*')) return '';
  const code = cutComment({ q: '' }, line, lang === 'js');
  if (lang !== 'js' || !code.includes('/*')) return code;
  const blanked = blankStrings(code, '');
  const kept = [];
  let at = 0;
  for (let open = blanked.indexOf('/*'); open >= 0; open = blanked.indexOf('/*', at)) {
    kept.push(code.slice(at, open));
    const end = blanked.indexOf('*/', open + 2);
    at = end < 0 ? code.length : end + 2;
  }
  return [...kept, code.slice(at)].join(' ');
}

/** The bracket depth behind `blanked`, starting at `depth`; -1 as soon as the call around the start closes. */
function depthAfter(blanked, depth) {
  let d = depth;
  for (const c of blanked) {
    if (c === '(' || c === '[' || c === '{') d += 1;
    else if (c === ')' || c === ']' || c === '}') d -= 1;
    if (d < 0) return -1;
  }
  return d;
}

/** The code of the nearest line above that is not only a comment; '' when there is none or a blank line comes first. */
function codeAbove(lines, i, lang) {
  for (let j = i - 1; j >= 0 && trim(lines[j]) !== ''; j -= 1) {
    const code = trim(codeOnly(lines[j], lang));
    if (code !== '') return code;
  }
  return '';
}

/**
 * A js or py command string that goes on over the next lines by `+`, `%`, `.format(` or `.concat(`: those lines are joined (same bounds
 * as for argument lists) and judged as one line. Emits on the first line.
 */
function scanSplitCommands(lines, lang, emit, overdue) {
  for (let i = 0; i + 1 < lines.length; i += 1) {
    if (!lines[i].includes(R_M) || !(/[+%]/.test(lines[i]) || RE_APPEND_NEXT.test(trim(lines[i + 1])))) continue;
    if (overdue()) throw new ScanRefused(DEADLINE_CAUSE);
    const parts = [trim(codeOnly(lines[i], lang))];
    let size = 0;
    for (let j = i + 1; j < lines.length && j <= i + LOOKAHEAD_LINES && size <= LOOKAHEAD_CHARS; j += 1) {
      const next = trim(codeOnly(lines[j].slice(0, LOOKAHEAD_CHARS), lang));
      if (next === '') continue;
      const last = parts[parts.length - 1];
      if (!(last.endsWith('+') || last.endsWith('%') || RE_APPEND_NEXT.test(next))) break;
      parts.push(next);
      size += next.length;
    }
    if (parts.length < 2) continue;
    const joined = parts.join(' ');
    if (calls.rmTargetVariable(joined, '', blankStrings(joined, ''), lang)) emit('rm-rf-var', i + 1);
  }
}

/**
 * js and py argument lists over several lines: from a line with the literal `'rm'` the following lines are joined until the call closes,
 * at most LOOKAHEAD_LINES lines and LOOKAHEAD_CHARS characters, so the cost stays linear. Emits on the line of the literal.
 */
function scanSpreadCalls(lines, lang, emit, overdue) {
  for (let i = 0; i < lines.length; i += 1) {
    if (!RE_RM_LITERAL.test(lines[i])) continue;
    if (overdue()) throw new ScanRefused(DEADLINE_CAUSE);
    const head = codeOnly(lines[i], lang);
    const m = Array.from(head.matchAll(new RegExp(RE_RM_LITERAL, 'g'))).pop(); // the last one: its list is the one left open
    if (m === undefined || isGitsOwnRm(codeAbove(lines, i, lang), head.slice(0, m.index))) continue;
    let depth = depthAfter(blankStrings(head, '').slice(m.index + m[0].length), 0);
    const parts = [head];
    let size = 0;
    for (let j = i + 1; depth >= 0 && j < lines.length && j <= i + LOOKAHEAD_LINES && size <= LOOKAHEAD_CHARS; j += 1) {
      const next = codeOnly(lines[j].slice(0, LOOKAHEAD_CHARS), lang);
      parts.push(next);
      size += next.length;
      depth = depthAfter(blankStrings(next, ''), depth);
    }
    if (parts.length < 2) continue;
    const joined = parts.join(' ');
    if (calls.rmTargetVariable(joined, '', blankStrings(joined, ''), lang)) emit('rm-rf-var', i + 1);
  }
}

const tooLong = () => new ScanRefused(`line longer than ${MAX_LINE_CHARS} characters`);

/**
 * The findings of one file text: [{line, rule}], one entry per line and rule. relPath is relative to the project dir; it decides the language
 * by extension (other extensions give none) and the guard-file exemption (the real paths of the guard implementations only).
 * Throws ScanRefused for text it will not judge: a NUL byte, a CR without LF, a logical line over MAX_LINE_CHARS, or ctx.deadline passed
 * on the clock ctx.now.
 */
function scanText(relPath, text, ctx) {
  const lang = langOf(relPath);
  if (lang === null || GUARD_FILES.has(relPath)) return [];
  if (text.includes('\0')) throw new ScanRefused('NUL byte');
  if (/\r(?!\n)/.test(text)) throw new ScanRefused('carriage return without line feed');
  const now = (ctx && ctx.now) || Date.now;
  const deadline = ctx && ctx.deadline !== undefined ? ctx.deadline : Infinity;
  const st = { lang, js: lang === 'js', q: '', datablk: '', dataPending: '', rmImported: false, importOpen: null, gitAbove: false, gitNext: false };
  const out = [];
  const seen = new Set();
  const emit = (rule, ln) => { const k = `${ln}:${rule}`; if (!seen.has(k)) { seen.add(k); out.push({ line: ln, rule }); } };
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  let parts = []; // the pieces of a continued logical line, joined once
  let length = 0;
  let accLn = 0;
  const flush = (last, lnum) => {
    if (now() > deadline) throw new ScanRefused(DEADLINE_CAUSE);
    if (length + last.length > MAX_LINE_CHARS) throw tooLong();
    const line = parts.length > 0 ? [...parts, last].join(' ') : last;
    parts = [];
    length = 0;
    handle(st, line, lnum, emit);
  };
  lines.forEach((l, idx) => {
    const bare = l.replace(/\r$/, '');
    const cont = parts.length > 0;
    const piece = cont ? trim(bare) : bare;
    const lnum = cont ? accLn : idx + 1;
    if (!st.js && piece.endsWith('\\') && !(!cont && st.q === '' && /^#/.test(trim(piece)))) {
      parts.push(piece.slice(0, -1));
      length += piece.length;
      accLn = lnum;
      if (length > MAX_LINE_CHARS) throw tooLong();
      return;
    }
    flush(piece, lnum);
  });
  if (parts.length > 0) flush(parts.pop(), accLn);
  if (lang !== 'sh') {
    const bare = lines.map((l) => l.replace(/\r$/, ''));
    const overdue = () => now() > deadline;
    scanSpreadCalls(bare, lang, emit, overdue);
    scanSplitCommands(bare, lang, emit, overdue);
  }
  return out;
}

module.exports = { scanText, ScanRefused, GUARD_FILES, RULES, MAX_LINE_CHARS, DEADLINE_CAUSE };
