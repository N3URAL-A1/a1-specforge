'use strict';
// destructive-scan: the pre-spawn scanner of the registered gate `destructive-test-sandbox-gate` (spec 058, feature 065).
//
// It reads the TEST files of one snapshot (a git tree, or the live work tree) and reports `file:line:rule` for five classes of the spec 039
// lint (_test-fixtures/lib/lint-tests.sh): rm-rf-var, find-delete, rmtree, rmsync, mktemp-d. It is plugin code: it never takes a rule, a
// helper list or a guard file from the scanned tree, it reads no config, it spawns only `git` and it executes nothing it reads.
//
// Precision rule (PD-2): the scanner is never more eager than the 039 lint for these five classes. The matcher below is a port of the
// 039 awk matcher restricted to them (logical lines, comments cut at an unquoted `#` / `//`, quotes carried across lines, the command word
// must be rm with a recursive flag, `rm` after git or a *_git wrapper is no deletion, strings blanked for the JS call rules). Where the two
// could differ the scanner reports less: `rmtree` counts only as a call, and in JS `rmSync` / `fs.rm(` never count inside a string.
// The 039 corpus (_test-fixtures/a1-tmp-hygiene/lint-selftest-cases.txt) is the oracle (check-destructive-scan.cjs, label DS-C).
//
// Opt-outs (Q3, option A): no marker clears one of the five classes on a code line. `a1-fx-lint: allow <reason>` only matters for
// rm-rf-literal, a class this gate does not report. `a1-fx-lint: allow-data <text>` is honoured exactly as in 039: only for quoted data
// text (a standalone comment line before a single-quoted mktemp text in sh; before a statement whose findings vanish with the string
// contents blanked in JS). The guard implementation files are exempt at their real paths relative to the project dir, never by basename.
//
// Fail closed (FR-008, PD-4): a symlink entry, a file over 1 MiB, an unreadable blob, invalid UTF-8, a git read failure or an exception
// inside the scanner gives an `unscannable` entry {path, cause}; nothing is skipped silently. Test seam (refusal-only, like
// A1_VERIFY_LOCK_DIR): A1_DESTRUCTIVE_SCAN_FAULT=<relative path> makes the reader fail on exactly that path; it can only make a run
// refuse, never pass. The seam opts.scanText (tests only) replaces the text scanner so a crash inside it can be driven.
//
// Reading: `git ls-tree -r -l -z` + one `git cat-file --batch` per chunk on the pinned git env (git objects: no checkout, no extraction),
// or `git ls-files -z -c -o --exclude-standard` + lstat/read for the live tree. Paths are relative to the project dir.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const vb = require('./verify-base.cjs');

const FAULT_ENV = 'A1_DESTRUCTIVE_SCAN_FAULT';
const MAX_FILE_BYTES = 1024 * 1024;
const SYMLINK_MODE = '120000';
const GITLINK_TYPE = 'commit';
const EXT_RE = /\.(sh|bash|cjs|js|mjs|py)$/;
const TEST_DIRS = Object.freeze(['_test-fixtures', 'tests', 'test', 'testlib', '__tests__']);
const NEVER_ENTER = Object.freeze(['node_modules', '.git']);
const GUARD_FILES = Object.freeze(new Set(['_test-fixtures/lib/tmp.sh', '_test-fixtures/lib/safe-tmp.cjs', 'testlib/safe-tmp.sh']));
const GUARD_HELPERS = Object.freeze(['a1_fx_rm_tree', 't_mkdtemp', 't_rm_tree', 'mk_workdir']);
const PATH_RULES = Object.freeze({ extensions: ['.sh', '.bash', '.cjs', '.js', '.mjs', '.py'], dirs: TEST_DIRS, testName: '*.test.*', binDir: 'bin/' });
const RULES = Object.freeze(['rm-rf-var', 'find-delete', 'rmtree', 'rmsync', 'mktemp-d']);
const BATCH_BYTES = 64 * 1024 * 1024;
const BATCH_COUNT = 2000;
const GIT_MAX_BUFFER = 256 * 1024 * 1024;
const GIT_TIMEOUT_MS = 5 * 60 * 1000;
const TREE_ENTRY_RE = /^(\d+) (\w+) ([0-9a-f]+) +(\d+|-)\t([^]*)$/;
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
const RE_DESTR = /[{]([^}]*[^A-Za-z0-9_])?rm(Sync)?([^A-Za-z0-9_][^}]*)?[}]/;
const RE_RMTREE_CALL = /(^|[^A-Za-z0-9_])rmtree[ \t]*[(]/;
const RE_DATA_WORD = /(exec|spawn|fork|eval|system|popen|Function)/;
const DATA_MARK = 'a1-fx-lint: allow-data ';

const trim = (s) => s.replace(/^[ \t]+/, '').replace(/[ \t]+$/, '');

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
/** The command word of the command that holds token i is git or a *_git wrapper (git -C d rm -r, mg_git d rm -r). */
function afterVcsWord(tk, i) {
  let k = i - 1;
  while (k >= 0 && tk[k] !== ';') k -= 1;
  let st = k + 1;
  while (st < i && isAssign(norm(tk[st]))) st += 1;
  if (st >= i) return false;
  const cw = basenameOf(norm(tk[st]));
  return cw === 'git' || /_git$/.test(cw);
}
/** Only assignments (X=1) stand between the last separator and token i. */
function cmdPosition(tk, i) {
  for (let k = i - 1; k >= 0 && tk[k] !== ';'; k -= 1) if (!isAssign(norm(tk[k]))) return false;
  return true;
}
/** Text inside a quoted string that is not run (no -c, eval, trap, shell word before it) is payload data. */
function inData(tk, tq, i) {
  if (!tq[i]) return false;
  for (let k = 0; k < i; k += 1) { const w = norm(tk[k]); if (['-c', 'eval', 'trap', 'bash', 'sh', 'zsh', 'ssh'].includes(w)) return false; }
  return true;
}

/** The detection for one logical line (code without its trailing comment); emit(rule, ln) once per hit. */
function analyze(st, code, q0, ln, emit) {
  if (st.lang === 'py') { if (RE_RMTREE_CALL.test(code)) emit('rmtree', ln); return; }
  const { tk, tq, tqs } = tokenize(code, q0);
  for (let i = 0; i < tk.length; i += 1) {
    const nm = basenameOf(norm(tk[i]));
    if (nm === R_M && !afterVcsWord(tk, i)) {
      let dd = false; let rec = false; let ntg = 0; let dyn = false;
      for (let j = i + 1; j < tk.length && tk[j] !== ';'; j += 1) {
        const f = norm(tk[j]);
        if (!dd && f === '--') { dd = true; continue; }
        if (!dd && f.length > 1 && f[0] === '-') { if (isRecFlag(f)) rec = true; continue; }
        if (tk[j] === '+' || tk[j] === '\\' || tk[j] === '\\;') continue;
        ntg += 1;
        if (tk[j].includes('$') || tk[j].includes('{}')) dyn = true;
      }
      if (rec && ntg === 0) dyn = true;
      if (rec) {
        if (dyn) emit('rm-rf-var', ln);
      }
    } else if (nm === 'mktemp') {
      for (let j = i + 1; j < tk.length && tk[j] !== ';'; j += 1) {
        const f = norm(tk[j]);
        if (f === '--directory' || (f[0] === '-' && f[1] !== '-' && /^-[A-Za-z]+$/.test(f) && f.includes('d'))) {
          const quotedData = st.datablk !== '' && !st.js && tq[i] && tqs[i] === SQ && inData(tk, tq, i);
          if (!quotedData) emit('mktemp-d', ln);
          break;
        }
      }
    } else if (nm === 'find') {
      for (let j = i + 1; j < tk.length && tk[j] !== ';'; j += 1) if (norm(tk[j]) === '-delete') { emit('find-delete', ln); break; }
    } else if (nm[0] === '$' && cmdPosition(tk, i)) {
      for (let j = i + 1; j < tk.length && tk[j] !== ';'; j += 1) if (isRecForceFlag(norm(tk[j]))) { emit('rm-rf-var', ln); break; }
    }
  }
  const rcode = st.js ? blankStrings(code, q0) : code;
  let hit = RE_RMS1.test(rcode) || RE_RMS2.test(rcode) || RE_RMDOT.test(rcode) || RE_RMDIR.test(rcode);
  if (st.js && RE_DESTR.test(rcode) && code.includes('fs') && (code.includes('require') || code.includes('from'))) { st.rmImported = true; hit = true; }
  if (!hit && st.js && st.rmImported && RE_RMBARE.test(rcode)) hit = true;
  if (hit) emit('rmsync', ln);
  if (RE_RMTREE_CALL.test(rcode)) emit('rmtree', ln);
}

/** One logical line. */
function handle(st, raw, ln, emit) {
  const txt = trim(raw);
  if (txt === '') return;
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
    if (st.js && (txt[0] === '*' || txt.startsWith('/*'))) return;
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

/**
 * The findings of one file text: [{line, rule}], one entry per line and rule. relPath is relative to the project dir; it decides the language
 * by extension (other extensions give none) and the guard-file exemption (the real paths of the guard implementations only).
 */
function scanText(relPath, text) {
  const lang = langOf(relPath);
  if (lang === null || GUARD_FILES.has(relPath)) return [];
  const st = { lang, js: lang === 'js', q: '', datablk: '', dataPending: '', rmImported: false };
  const out = [];
  const seen = new Set();
  const emit = (rule, ln) => { const k = `${ln}:${rule}`; if (!seen.has(k)) { seen.add(k); out.push({ line: ln, rule }); } };
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  let cont = false;
  let acc = '';
  let accLn = 0;
  lines.forEach((l, idx) => {
    let line = l.replace(/\r$/, '');
    let lnum = idx + 1;
    if (cont) { line = `${acc} ${trim(line)}`; lnum = accLn; }
    if (!st.js && line.endsWith('\\') && !(!cont && st.q === '' && /^#/.test(trim(line)))) { acc = line.slice(0, -1); accLn = lnum; cont = true; return; }
    cont = false;
    handle(st, line, lnum, emit);
  });
  if (cont) handle(st, acc, accLn, emit);
  return out;
}

/** True when a path (relative to the project dir) belongs to the test-file set (PD-3). bins: the `bin/<file>` paths the BASE command set names. */
function isTestPath(rel, bins) {
  const segs = rel.split('/');
  if (segs.some((s) => NEVER_ENTER.includes(s.toLowerCase()))) return false;
  if (!EXT_RE.test(rel)) return false;
  const base = segs[segs.length - 1];
  if (segs.slice(0, -1).some((s) => TEST_DIRS.includes(s))) return true;
  if (/^.+\.test\..+$/.test(base)) return true;
  return /^bin\/[^/]+$/.test(rel) && Boolean(bins) && bins.has(rel);
}

/** The `bin/<file>` paths named as an argv element (`bin/x`, `./bin/x`) by the commands. */
function binPathsOf(commands) {
  const out = new Set();
  for (const c of commands || []) {
    for (const a of (c && Array.isArray(c.argv) ? c.argv : [])) {
      const p = typeof a === 'string' ? a.replace(/^\.\//, '') : '';
      if (/^bin\/[^/]+$/.test(p)) out.add(p);
    }
  }
  return out;
}

const asSet = (b) => (b instanceof Set ? b : new Set(b || []));
const faultOf = (opts) => String(((opts && opts.env) || process.env)[FAULT_ENV] || '');
const scannerOf = (opts) => (opts && typeof opts.scanText === 'function' ? opts.scanText : scanText);
const causeOf = (e) => `scanner error: ${String(e && e.message ? e.message : e).slice(0, 160)}`;
const decode = (buf) => new TextDecoder('utf-8', { fatal: true }).decode(buf);
const byPathLine = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line);

function newResult() { return { scanned: 0, filtered: 0, findings: [], unscannable: [] }; }

/** Scans one decoded file; a crash is an unscannable entry, never a skip. */
function scanOne(res, rel, buf, opts) {
  try {
    const text = decode(buf);
    for (const f of scannerOf(opts)(rel, text)) res.findings.push({ path: rel, line: f.line, rule: f.rule });
    res.scanned += 1;
  } catch (e) {
    res.unscannable.push({ path: rel, cause: e instanceof TypeError && /decode|encoded|UTF-8/i.test(e.message) ? 'not valid UTF-8' : causeOf(e) });
  }
}
function finish(res) {
  res.findings.sort(byPathLine);
  return res;
}
function treeFailure(res, cause) {
  res.filtered = 1;
  res.unscannable.push({ path: '(tree)', cause });
  return res;
}

function lsTree(project, sha) {
  const r = spawnSync('git', ['-C', project, 'ls-tree', '-r', '-l', '-z', sha], { shell: false, maxBuffer: GIT_MAX_BUFFER, env: vb.verifyGitEnv(project), timeout: GIT_TIMEOUT_MS });
  if (r.status !== 0) throw new Error('git ls-tree failed');
  const entries = [];
  for (let at = 0; at < r.stdout.length;) {
    let end = r.stdout.indexOf(0, at);
    if (end < 0) end = r.stdout.length;
    if (end > at) {
      const buf = r.stdout.subarray(at, end);
      let text = buf.toString('utf8');
      const badName = !Buffer.from(text, 'utf8').equals(buf);
      if (badName) text = buf.toString('latin1');
      const m = TREE_ENTRY_RE.exec(text);
      if (!m) throw new Error('unreadable tree entry');
      entries.push({ mode: m[1], type: m[2], id: m[3], size: m[4] === '-' ? 0 : Number(m[4]), rel: m[5], badName });
    }
    at = end + 1;
  }
  return entries;
}

/** The blobs `ids` as raw buffers through one `git cat-file --batch`; throws on any mismatch. */
function readBlobs(project, ids, sizes) {
  const total = sizes.reduce((a, n) => a + n, 0);
  const r = spawnSync('git', ['-C', project, 'cat-file', '--batch'], { shell: false, input: `${ids.join('\n')}\n`, maxBuffer: total + ids.length * 100 + 4096, env: vb.verifyGitEnv(project), timeout: GIT_TIMEOUT_MS });
  if (r.status !== 0) throw new Error('git cat-file failed');
  const out = r.stdout;
  const blobs = [];
  let at = 0;
  for (const id of ids) {
    const nl = out.indexOf(0x0a, at);
    const head = nl < 0 ? [] : out.toString('latin1', at, nl).split(' ');
    if (head.length !== 3 || head[0] !== id || head[1] !== 'blob') throw new Error(`unexpected cat-file answer for ${id}`);
    const size = Number(head[2]);
    if (size !== sizes[blobs.length]) throw new Error(`blob ${id} has ${size} bytes, the tree listing says ${sizes[blobs.length]}`);
    blobs.push(out.subarray(nl + 1, nl + 1 + size));
    at = nl + 1 + size + 1;
  }
  return blobs;
}

/** Scans the git tree `sha` of `project` (files of the test set, relative to the project dir). Never throws: every fault is an unscannable entry. */
function scanGitTree(project, sha, binPaths, opts) {
  const res = newResult();
  try {
    if (typeof sha !== 'string' || sha === '' || sha.startsWith('-') || /[\0\s]/.test(sha)) return finish(treeFailure(res, 'unsafe tree id'));
    const bins = asSet(binPaths);
    const fault = faultOf(opts);
    let entries;
    try { entries = lsTree(project, sha); } catch (e) { return finish(treeFailure(res, `git read failure: ${e.message}`)); }
    const cands = entries.filter((e) => e.type !== GITLINK_TYPE && isTestPath(e.rel, bins));
    res.filtered = cands.length;
    const readable = [];
    for (const ent of cands) {
      if (ent.badName) { res.unscannable.push({ path: ent.rel, cause: 'path is not valid UTF-8' }); continue; }
      if (ent.mode === SYMLINK_MODE) { res.unscannable.push({ path: ent.rel, cause: 'symlink entry' }); continue; }
      if (fault !== '' && ent.rel === fault) { res.unscannable.push({ path: ent.rel, cause: `fault injected (${FAULT_ENV})` }); continue; }
      if (ent.size > MAX_FILE_BYTES) { res.unscannable.push({ path: ent.rel, cause: 'larger than 1 MiB' }); continue; }
      readable.push(ent);
    }
    for (let i = 0; i < readable.length;) {
      let j = i;
      let bytes = 0;
      while (j < readable.length && (j === i || (bytes + readable[j].size <= BATCH_BYTES && j - i < BATCH_COUNT))) { bytes += readable[j].size; j += 1; }
      const part = readable.slice(i, j);
      i = j;
      let blobs;
      try { blobs = readBlobs(project, part.map((e) => e.id), part.map((e) => e.size)); } catch (e) {
        for (const ent of part) res.unscannable.push({ path: ent.rel, cause: `git read failure: ${e.message}` });
        continue;
      }
      part.forEach((ent, k) => scanOne(res, ent.rel, blobs[k], opts));
    }
    return finish(res);
  } catch (e) {
    return finish(treeFailure(newResult(), causeOf(e)));
  }
}

function lsLive(project) {
  const r = spawnSync('git', ['-C', project, 'ls-files', '-z', '-c', '-o', '--exclude-standard'], { shell: false, maxBuffer: GIT_MAX_BUFFER, env: vb.verifyGitEnv(project), timeout: GIT_TIMEOUT_MS });
  if (r.status !== 0) throw new Error('git ls-files failed');
  const names = new Set();
  for (const part of r.stdout.toString('latin1').split('\0')) if (part !== '') names.add(Buffer.from(part, 'latin1').toString('utf8'));
  return Array.from(names).sort();
}

/** Reads one live file without following a link; returns {buf} or {cause} or null (not in the work tree: a deleted tracked file, a directory). */
function readLive(full) {
  let st;
  try { st = fs.lstatSync(full); } catch (e) { return e.code === 'ENOENT' ? null : { cause: `cannot stat: ${e.code || e.message}` }; }
  if (st.isSymbolicLink()) return { cause: 'symlink entry' };
  if (st.isDirectory()) return null;
  if (!st.isFile()) return { cause: 'not a regular file' };
  if (st.size > MAX_FILE_BYTES) return { cause: 'larger than 1 MiB' };
  let fd;
  try {
    fd = fs.openSync(full, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.size > MAX_FILE_BYTES) return { cause: 'changed while reading' };
    return { buf: fs.readFileSync(fd) };
  } catch (e) {
    return { cause: `cannot read: ${e.code || e.message}` };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** Scans the live work tree of `project` (tracked and untracked, not ignored). Never throws. */
function scanLiveTree(project, binPaths, opts) {
  const res = newResult();
  try {
    const bins = asSet(binPaths);
    const fault = faultOf(opts);
    let names;
    try { names = lsLive(project); } catch (e) { return finish(treeFailure(res, `git read failure: ${e.message}`)); }
    for (const rel of names.filter((n) => isTestPath(n, bins))) {
      if (fault !== '' && rel === fault) { res.filtered += 1; res.unscannable.push({ path: rel, cause: `fault injected (${FAULT_ENV})` }); continue; }
      const got = readLive(path.join(project, rel));
      if (got === null) continue;
      res.filtered += 1;
      if (got.cause) { res.unscannable.push({ path: rel, cause: got.cause }); continue; }
      scanOne(res, rel, got.buf, opts);
    }
    return finish(res);
  } catch (e) {
    return finish(treeFailure(newResult(), causeOf(e)));
  }
}

module.exports = { scanText, isTestPath, binPathsOf, scanGitTree, scanLiveTree, FAULT_ENV, MAX_FILE_BYTES, GUARD_FILES, GUARD_HELPERS, PATH_RULES, RULES };
