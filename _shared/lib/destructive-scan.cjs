'use strict';
// destructive-scan: the readers of the pre-spawn scanner of the registered gate `destructive-test-sandbox-gate` (spec 058, feature 065),
// and the public face of the scanner (the matcher is in destructive-text.cjs).
//
// It reads the TEST files of one snapshot (a git tree, or the live work tree) and reports `file:line:rule` for five classes of the spec 039
// lint (_test-fixtures/lib/lint-tests.sh): rm-rf-var, find-delete, rmtree, rmsync, mktemp-d. It is plugin code: it never takes a rule, a
// helper list or a guard file from the scanned tree, it reads no config, it spawns only `git` and it executes nothing it reads.
//
// Fail closed (FR-008, PD-4): a symlink that can hide test code, a file over 1 MiB, an unreadable blob, invalid UTF-8, a NUL byte or a bare
// CR, an overlong line, a passed deadline, a git read failure or an exception inside the scanner gives an `unscannable` entry
// {path, cause}; nothing is skipped silently. Test seam (refusal-only, like A1_VERIFY_LOCK_DIR): A1_DESTRUCTIVE_SCAN_FAULT=<relative path>
// makes the reader fail on exactly that path; it can only make a run refuse, never pass. The seams opts.scanText, opts.now and
// opts.deadline (tests only) replace the text matcher and the clock.
//
// Reading: `git ls-tree -r -l -z` + one `git cat-file --batch` per chunk on the pinned git env (git objects: no checkout, no extraction),
// or `git ls-files -z -c -o --exclude-standard` + lstat/read for the live tree, or a directory walk without a repository. Paths are
// relative to the project dir.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const vb = require('./verify-base.cjs');
const { scanText, GUARD_FILES, RULES, MAX_LINE_CHARS, DEADLINE_CAUSE } = require('./destructive-text.cjs');

const FAULT_ENV = 'A1_DESTRUCTIVE_SCAN_FAULT';
const MAX_FILE_BYTES = 1024 * 1024;
const SCAN_DEADLINE_MS = 60 * 1000;
const GIT_FILE_MAX_BYTES = 4096;
const SYMLINK_MODE = '120000';
const GITLINK_TYPE = 'commit';
const EXT_RE = /\.(sh|bash|cjs|js|mjs|py)$/;
const TEST_DIRS = Object.freeze(['_test-fixtures', 'tests', 'test', 'testlib', '__tests__']);
const NEVER_ENTER = Object.freeze(['node_modules', '.git']);
const BATCH_BYTES = 64 * 1024 * 1024;
const BATCH_COUNT = 2000;
const GIT_MAX_BUFFER = 256 * 1024 * 1024;
const GIT_TIMEOUT_MS = 5 * 60 * 1000;
const TREE_ENTRY_RE = /^(\d+) (\w+) ([0-9a-f]+) +(\d+|-)\t([^]*)$/;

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

/** The argv elements of the commands that name a file or folder, relative to the project dir: what a run executes. */
function execPathsOf(commands, project) {
  const out = new Set();
  for (const c of commands || []) {
    for (const a of (c && Array.isArray(c.argv) ? c.argv : [])) {
      if (typeof a !== 'string' || a === '' || a.startsWith('-') || !/[/.]/.test(a)) continue;
      const rel = path.isAbsolute(a) ? path.relative(project, a) : path.posix.normalize(a);
      if (rel !== '.' && rel !== '' && !rel.startsWith('..')) out.add(rel.replace(/\/$/, ''));
    }
  }
  return out;
}
const execOf = (opts) => Array.from((opts && opts.execPaths) || []);

/** A link hides code from the scan when it stands for a test file or test folder, lies below one, or leads to an executed path. */
function linkHides(rel, bins, exec) {
  const segs = rel.split('/');
  if (segs.some((s) => NEVER_ENTER.includes(s.toLowerCase()))) return false;
  return isTestPath(rel, bins) || segs.some((s) => TEST_DIRS.includes(s)) || exec.some((p) => p === rel || p.startsWith(`${rel}/`));
}

/** The nearest .git entry of the directory or a parent, or null. A stat fault counts as an entry: git then has to explain it. */
function gitEntry(project) {
  for (let dir = path.resolve(project); ; dir = path.dirname(dir)) {
    const entry = path.join(dir, '.git');
    try { fs.lstatSync(entry); return entry; } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') return entry; }
    if (path.dirname(dir) === dir) return null;
  }
}

/** A `.git` file whose gitdir does not exist names no repository. Every doubt (unreadable, other content, other error) is false. */
function isDanglingGitFile(entry) {
  try {
    const st = fs.lstatSync(entry);
    if (!st.isFile() || st.size > GIT_FILE_MAX_BYTES) return false;
    const m = /^gitdir: ([^\n]+?)\r?\n?$/.exec(fs.readFileSync(entry, 'utf8'));
    if (m === null) return false;
    fs.statSync(path.resolve(path.dirname(entry), m[1]));
    return false;
  } catch (e) {
    return e.code === 'ENOENT' || e.code === 'ENOTDIR';
  }
}

/**
 * Why HEAD has no commit: {kind: 'none'} no repository (also a dangling .git file), {kind: 'unborn'} a branch without a commit, {cause} anything else (git cannot
 * start, dubious ownership, a broken HEAD or ref). Never inferred from a failed git call alone.
 */
function repoState(project) {
  const entry = gitEntry(project);
  if (entry === null || isDanglingGitFile(entry)) return { kind: 'none' };
  const run = (args) => spawnSync('git', ['-C', project, ...args], { shell: false, encoding: 'utf8', env: vb.verifyGitEnv(project), timeout: GIT_TIMEOUT_MS });
  const why = (r, what) => ({ cause: `git failed: ${r.error ? r.error.code || r.error.message : String(r.stderr || what).trim().split('\n')[0].slice(0, 160)}` });
  const inside = run(['rev-parse', '--is-inside-work-tree']);
  if (inside.error || inside.status !== 0) return why(inside, 'rev-parse');
  const head = run(['symbolic-ref', '-q', 'HEAD']);
  if (head.error || head.status !== 0) return why(head, 'HEAD is no branch and names no commit');
  const branch = head.stdout.trim();
  const refs = run(['for-each-ref', '--format=%(refname)', branch]);
  if (refs.error || refs.status !== 0 || refs.stderr !== '' || refs.stdout.split('\n').includes(branch)) return why(refs, `${branch} does not resolve to a commit`);
  return { kind: 'unborn' };
}

const asSet = (b) => (b instanceof Set ? b : new Set(b || []));
const faultOf = (opts) => String(((opts && opts.env) || process.env)[FAULT_ENV] || '');
const scannerOf = (opts) => (opts && typeof opts.scanText === 'function' ? opts.scanText : scanText);
/** One clock and deadline per scan; the gate passes its own so that both sides share it, the tests inject the clock. */
function clockOf(opts) {
  const now = (opts && opts.now) || Date.now;
  return { now, deadline: opts && opts.deadline !== undefined ? opts.deadline : now() + SCAN_DEADLINE_MS };
}
const timedOut = (res) => { res.filtered += 1; res.unscannable.push({ path: '(scan)', cause: DEADLINE_CAUSE }); };
const causeOf = (e) => `scanner error: ${String(e && e.message ? e.message : e).slice(0, 160)}`;
const decode = (buf) => new TextDecoder('utf-8', { fatal: true }).decode(buf);
const byPathLine = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line);

function newResult() { return { scanned: 0, filtered: 0, findings: [], unscannable: [] }; }

/** Scans one decoded file; a crash is an unscannable entry, never a skip. */
function scanOne(res, rel, buf, opts, clock) {
  try {
    const text = decode(buf);
    for (const f of scannerOf(opts)(rel, text, clock)) res.findings.push({ path: rel, line: f.line, rule: f.rule });
    res.scanned += 1;
  } catch (e) {
    const notUtf8 = e instanceof TypeError && /decode|encoded|UTF-8/i.test(e.message);
    res.unscannable.push({ path: rel, cause: (e && e.scanCause) || (notUtf8 ? 'not valid UTF-8' : causeOf(e)) });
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
    const exec = execOf(opts);
    const clock = clockOf(opts);
    let entries;
    try { entries = lsTree(project, sha); } catch (e) { return finish(treeFailure(res, `git read failure: ${e.message}`)); }
    const readable = [];
    for (const ent of entries) {
      if (ent.type === GITLINK_TYPE) continue;
      if (ent.mode === SYMLINK_MODE) {
        if (linkHides(ent.rel, bins, exec)) { res.filtered += 1; res.unscannable.push({ path: ent.rel, cause: ent.badName ? 'path is not valid UTF-8' : 'symlink entry' }); }
        continue;
      }
      if (!isTestPath(ent.rel, bins)) continue;
      res.filtered += 1;
      if (ent.badName) { res.unscannable.push({ path: ent.rel, cause: 'path is not valid UTF-8' }); continue; }
      if (fault !== '' && ent.rel === fault) { res.unscannable.push({ path: ent.rel, cause: `fault injected (${FAULT_ENV})` }); continue; }
      if (ent.size > MAX_FILE_BYTES) { res.unscannable.push({ path: ent.rel, cause: 'larger than 1 MiB' }); continue; }
      readable.push(ent);
    }
    for (let i = 0; i < readable.length;) {
      if (clock.now() > clock.deadline) { timedOut(res); break; }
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
      part.forEach((ent, k) => scanOne(res, ent.rel, blobs[k], opts, clock));
    }
    return finish(res);
  } catch (e) {
    return finish(treeFailure(newResult(), causeOf(e)));
  }
}

function lsLive(project) {
  const r = spawnSync('git', ['-C', project, 'ls-files', '-z', '-c', '-o', '--exclude-standard'], { shell: false, maxBuffer: GIT_MAX_BUFFER, env: vb.verifyGitEnv(project), timeout: GIT_TIMEOUT_MS });
  if (r.status !== 0) throw new Error('git ls-files failed');
  const names = new Set(r.stdout.toString('latin1').split('\0').filter((p) => p !== ''));
  const root = Buffer.from(`${project}${path.sep}`);
  return Array.from(names, (part) => {
    const name = nameOf(Buffer.from(part, 'latin1'));
    return name.badName ? { ...name, full: Buffer.concat([root, Buffer.from(part, 'latin1')]) } : name;
  }).sort(byRel);
}

/** A file name from raw bytes; a name that is not valid UTF-8 cannot be opened by its decoded form and is marked. */
function nameOf(buf) {
  const text = buf.toString('utf8');
  return Buffer.from(text, 'utf8').equals(buf) ? { rel: text, badName: false } : { rel: buf.toString('latin1'), badName: true };
}
const byRel = (a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0);

/** True when a live entry with a name that is not valid UTF-8 can hide test code: a directory, a test file or a link for one. */
function badNameHides(ent, bins, exec) {
  let st;
  try { st = fs.lstatSync(ent.full); } catch (e) { return e.code !== 'ENOENT'; }
  return st.isDirectory() || isTestPath(ent.rel, bins) || (st.isSymbolicLink() && linkHides(ent.rel, bins, exec));
}

/** The files and links below a directory that is no git repository; node_modules and .git are never entered, links never followed. */
function walkPlain(project, clock) {
  const names = [];
  const todo = [''];
  while (todo.length > 0) {
    if (clock.now() > clock.deadline) throw new Error(DEADLINE_CAUSE);
    const dir = todo.pop();
    for (const buf of fs.readdirSync(path.join(project, dir), 'buffer')) {
      const name = nameOf(buf);
      if (NEVER_ENTER.includes(name.rel.toLowerCase())) continue;
      const rel = dir === '' ? name.rel : `${dir}/${name.rel}`;
      if (name.badName) names.push({ rel, badName: true, full: Buffer.concat([Buffer.from(`${path.join(project, dir)}${path.sep}`), buf]) });
      else if (fs.lstatSync(path.join(project, rel)).isDirectory()) todo.push(rel);
      else names.push({ rel, badName: false });
    }
  }
  return names.sort(byRel);
}

const isLink = (full) => { try { return fs.lstatSync(full).isSymbolicLink(); } catch (_e) { return false; } }; // a stat fault is reported by readLive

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

/** Scans the live work tree of `project` (tracked and untracked, not ignored; opts.noRepo: every file of the directory). Never throws. */
function scanLiveTree(project, binPaths, opts) {
  const res = newResult();
  try {
    const bins = asSet(binPaths);
    const fault = faultOf(opts);
    const exec = execOf(opts);
    const clock = clockOf(opts);
    let names;
    try { names = opts && opts.noRepo === true ? walkPlain(project, clock) : lsLive(project); } catch (e) { return finish(treeFailure(res, `git read failure: ${e.message}`)); }
    for (const ent of names) {
      const { rel } = ent;
      if (clock.now() > clock.deadline) { timedOut(res); break; }
      if (ent.badName) {
        if (badNameHides(ent, bins, exec)) { res.filtered += 1; res.unscannable.push({ path: rel, cause: 'path is not valid UTF-8' }); }
        continue;
      }
      if (isLink(path.join(project, rel))) {
        if (linkHides(rel, bins, exec)) { res.filtered += 1; res.unscannable.push({ path: rel, cause: 'symlink entry' }); }
        continue;
      }
      if (!isTestPath(rel, bins)) continue;
      if (fault !== '' && rel === fault) { res.filtered += 1; res.unscannable.push({ path: rel, cause: `fault injected (${FAULT_ENV})` }); continue; }
      const got = readLive(path.join(project, rel));
      if (got === null) continue;
      res.filtered += 1;
      if (got.cause) { res.unscannable.push({ path: rel, cause: got.cause }); continue; }
      scanOne(res, rel, got.buf, opts, clock);
    }
    return finish(res);
  } catch (e) {
    return finish(treeFailure(newResult(), causeOf(e)));
  }
}

/**
 * The live text of a file of the project that the -bash32 probe would start (argv0, also through a link), read as shell unless its name
 * names another language. The git tree the gate scanned is not what the probe starts. A file that cannot be started gives nothing.
 */
function scanProbeFile(project, argv0, opts) {
  const res = newResult();
  let rel = argv0;
  try {
    const root = fs.realpathSync(project);
    const full = fs.realpathSync(path.resolve(root, argv0));
    if (!full.startsWith(root + path.sep)) return res;
    rel = path.relative(root, full);
    const got = readLive(full);
    if (got === null) return res;
    if (got.cause) res.unscannable.push({ path: rel, cause: got.cause });
    else scanOne(res, EXT_RE.test(rel) ? rel : `${rel}.sh`, got.buf, opts, clockOf(opts));
  } catch (e) {
    if (e.code !== 'ENOENT') res.unscannable.push({ path: rel, cause: causeOf(e) });
  }
  return { ...res, findings: res.findings.map((f) => ({ ...f, path: rel })), unscannable: res.unscannable.map((u) => ({ ...u, path: rel })) };
}

module.exports = { scanProbeFile, scanText, isTestPath, binPathsOf, execPathsOf, repoState, scanGitTree, scanLiveTree, FAULT_ENV, MAX_FILE_BYTES, MAX_LINE_CHARS, SCAN_DEADLINE_MS, GUARD_FILES, RULES };
