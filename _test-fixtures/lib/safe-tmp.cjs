'use strict';
// Deletion guard for test cjs files: the node twin of lib/tmp.sh (spec 039-specforge-test-guard, FR-008).
//
//   const { mkWork, rmTree } = require('../lib/safe-tmp.cjs');
//   const dir = mkWork('my-label');   // fresh dir below this process' own root
//   rmTree(dir);                      // the ONLY way a test deletes a tree
//
// Rules (same as tmp.sh): the root lives directly below the realpath of TMPDIR (or os.tmpdir()), which must not
// be "/", the REAL home or an ancestor of it (real home = account database via os.userInfo(), never $HOME, so a test
// that fakes HOME cannot unprotect it; a fake HOME below TMPDIR is fine); the root holds a marker ".a1-fx-root" with `pid=<pid>` and `root=<realpath>`;
// every deletion needs the marker with the own pid and a target whose realpath lies strictly below the root.
// Anything else throws and deletes nothing. A symlink is removed as a link, never followed. Own root is removed
// at process exit. A child process may delete below its owner's root only after the owner's childEnv() / a1_fx_child_env AND
// when the owner is a live ancestor (parent chain checked, env variables alone never suffice). Not a security boundary against hostile code in the same process: the threat model is mistakes
// (wrong path, empty variable), not an attacker.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const MARKER = '.a1-fx-root';
const ROOT_PREFIX = 'a1-fx-root.';
const FORBIDDEN_BASIC = new Set(['', '/', '/home', '/Users', '/root']);
const OWN_PID = process.pid;

let rootDir = null;

function fail(msg) {
  throw new Error('FAIL  harness (safe-tmp.cjs): ' + msg);
}

function realDir(p) {
  try { return fs.realpathSync(p); } catch (_) { return null; }
}

// Physical path of an existing or not-yet-existing path; a symlink as last component is not followed.
function canon(p) {
  if (typeof p !== 'string' || p === '') return null;
  const abs = path.resolve(p);
  let st = null;
  try { st = fs.lstatSync(abs); } catch (_) { st = null; }
  if (st && st.isDirectory()) return realDir(abs);
  const base = path.basename(abs);
  const parent = realDir(path.dirname(abs));
  if (!parent || base === '' || base === '.' || base === '..') return null;
  return path.join(parent, base);
}

// The real home from the account database (os.userInfo reads passwd), never from process.env.HOME.
function realHomeDirs() {
  let h = '';
  try { h = os.userInfo().homedir || ''; } catch (_) { h = ''; }
  if (!h) { try { h = os.homedir(); } catch (_) { h = ''; } }
  if (!h) return [];
  const out = [path.resolve(h)];
  const phys = realDir(h);
  if (phys && phys !== out[0]) out.push(phys);
  return out;
}
const REAL_HOMES = realHomeDirs();

function isHomeOrAbove(p) {
  if (p === '/') return true;
  for (const c of REAL_HOMES) {
    if (c === p || (c + path.sep).startsWith(p + path.sep)) return true;
  }
  return false;
}

function strictlyBelow(child, parent) {
  return child.length > parent.length + 1 && child.startsWith(parent + path.sep);
}

function readMarker(root) {
  let text;
  try {
    const m = path.join(root, MARKER);
    if (fs.lstatSync(m).isSymbolicLink()) return null;
    text = fs.readFileSync(m, 'utf8');
  } catch (_) { return null; }
  const out = {};
  for (const line of text.split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i)] = line.slice(i + 1);
  }
  return out;
}

function markerOk() {
  if (!rootDir) return false;
  const m = readMarker(rootDir);
  return !!m && m.pid === String(OWN_PID) && m.root === rootDir;
}

// ---- child opt-in (twin of a1_fx_child_env in tmp.sh): a process that is NOT the owner of a root may delete below the root of
// a live ANCESTOR when the owner handed it over (A1_FX_PARENT_ROOT / A1_FX_PARENT_PID). The variables alone never suffice:
// the marker must name exactly that pid and root, and the pid must be in this process' parent chain.
const MAX_CHAIN = 64;

// Parent pid: Linux /proc/<pid>/stat (the name field may hold spaces and parentheses: skip up to the LAST ") "), else ps.
function parentOf(pid) {
  try {
    const t = fs.readFileSync('/proc/' + pid + '/stat', 'utf8');
    const rest = t.slice(t.lastIndexOf(') ') + 2).split(' ');
    return /^[0-9]+$/.test(rest[1] || '') ? Number(rest[1]) : null;
  } catch (_) { /* no /proc: ask ps */ }
  try {
    const out = execFileSync('ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return /^[0-9]+$/.test(out) ? Number(out) : null;
  } catch (_) { return null; }
}

function isLiveAncestor(want) {
  if (!Number.isInteger(want) || want <= 1) return false;
  try { process.kill(want, 0); } catch (_) { return false; }
  let p = process.pid;
  for (let i = 0; i < MAX_CHAIN; i++) {
    p = parentOf(p);
    if (p === null || p <= 1) return false;
    if (p === want) return true;
  }
  return false;
}

// -> the parent's root (physical path) when this process may use it, else null.
function inheritedRoot() {
  const r = process.env.A1_FX_PARENT_ROOT || '';
  const pidText = process.env.A1_FX_PARENT_PID || '';
  if (!r || !/^[0-9]+$/.test(pidText) || Number(pidText) === OWN_PID) return null;
  let st;
  try { st = fs.lstatSync(r); } catch (_) { return null; }
  if (!st.isDirectory() || st.isSymbolicLink()) return null;
  const m = readMarker(r);
  if (!m || m.pid !== pidText || m.root !== r) return null;
  if (!path.basename(r).startsWith(ROOT_PREFIX) || realDir(r) !== r) return null;
  if (FORBIDDEN_BASIC.has(r) || isHomeOrAbove(r)) return null;
  return isLiveAncestor(Number(pidText)) ? r : null;
}

// childEnv(): the owner hands its root to the child processes it starts after this call.
function childEnv() {
  ensureRoot();
  if (!markerOk()) fail('childEnv: no active guard in this process');
  process.env.A1_FX_PARENT_ROOT = rootDir;
  process.env.A1_FX_PARENT_PID = String(OWN_PID);
}

// chmod that never follows a link and never crosses a mount point: the path is opened with O_NOFOLLOW and changed through the
// descriptor (fchmod); a path that cannot be opened (mode 000) is re-checked with lstat (same inode, no link) and changed by name.
function chmodNoFollow(p, st, add) {
  const O = fs.constants;
  let fd = null;
  try {
    fd = fs.openSync(p, O.O_RDONLY | O.O_NOFOLLOW | (st.isDirectory() ? (O.O_DIRECTORY || 0) : 0));
    fs.fchmodSync(fd, st.mode | add);
    return;
  } catch (_) { /* fall through */ } finally { if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* ignore */ } } }
  try {
    const again = fs.lstatSync(p);
    if (!again.isSymbolicLink() && again.ino === st.ino && again.dev === st.dev) fs.chmodSync(p, st.mode | add);
  } catch (_) { /* best effort, the delete decides */ }
}

function makeWritable(p, dev) {
  let st;
  try { st = fs.lstatSync(p); } catch (_) { return; }
  if (st.isSymbolicLink()) return;
  if (dev !== undefined && st.dev !== dev) return;   // never across a mount point
  if (st.isDirectory()) {
    chmodNoFollow(p, st, 0o700);
    let names = [];
    try { names = fs.readdirSync(p); } catch (_) { names = []; }
    for (const n of names) makeWritable(path.join(p, n), st.dev);
  } else {
    chmodNoFollow(p, st, 0o200);
  }
}

function ensureRoot() {
  if (rootDir && markerOk()) return rootDir;
  const rawBase = process.env.TMPDIR || os.tmpdir();
  if (!path.isAbsolute(rawBase)) fail('TMPDIR is not an absolute path: ' + rawBase);
  const base = realDir(rawBase);
  if (!base) fail('TMPDIR is not an existing directory: ' + rawBase);
  if (FORBIDDEN_BASIC.has(base) || isHomeOrAbove(base)) {
    fail("TMPDIR resolves to '" + base + "' (/, the real home or an ancestor of it): refusing");
  }
  const made = fs.mkdtempSync(path.join(base, ROOT_PREFIX));
  const real = realDir(made);
  if (!real || path.dirname(real) !== base || !path.basename(real).startsWith(ROOT_PREFIX)) {
    fail("suite root '" + made + "' does not resolve directly below '" + base + "'");
  }
  if (isHomeOrAbove(real)) fail("suite root '" + real + "' is protected (real home or above)");
  if (fs.readdirSync(real).length !== 0) fail("suite root '" + real + "' is not empty: refusing to adopt it");
  rootDir = real;
  fs.writeFileSync(path.join(real, MARKER), 'pid=' + OWN_PID + '\nroot=' + real + '\n', { flag: 'wx' });
  return rootDir;
}

// mkWork(label) -> absolute physical path of a fresh empty dir below the own root.
function mkWork(label) {
  const root = ensureRoot();
  const clean = String(label === undefined ? 'w' : label).replace(/[^A-Za-z0-9._-]/g, '_') || 'w';
  const made = fs.mkdtempSync(path.join(root, clean + '.'));
  const real = realDir(made);
  if (!real || !strictlyBelow(real, root)) fail("mkWork result '" + made + "' is not strictly below the root");
  return real;
}

// rmTree(p): delete a tree strictly below the own root; throws (deleting nothing) for anything else.
function rmTree(p) {
  const own = markerOk();
  const inh = inheritedRoot();
  if (!own && !inh) fail('rmTree: no active guard (no own root, or marker missing / foreign pid)');
  const c = canon(p);
  if (!c) fail("rmTree: cannot resolve '" + String(p) + "'");
  if (FORBIDDEN_BASIC.has(c) || isHomeOrAbove(c)) fail("rmTree: refusing protected path '" + c + "'");
  if ((own && c === path.join(rootDir, MARKER)) || (inh && c === path.join(inh, MARKER))) fail("rmTree: refusing the root marker '" + c + "'");
  const okOwn = own && strictlyBelow(c, rootDir);
  const okInh = !!inh && strictlyBelow(c, inh);
  if (!okOwn && !okInh) fail("rmTree: '" + p + "' (-> '" + c + "') is not strictly below the root '" + (rootDir || inh) + "'");
  let st = null;
  try { st = fs.lstatSync(c); } catch (_) { st = null; }
  if (!st) return false;   // absent: nothing to do (a test that expects a file to be there uses rmTreeMust)
  makeWritable(c);
  fs.rmSync(c, { recursive: true, force: true });
  if (fs.existsSync(c)) fail("rmTree: '" + c + "' could not be removed");
  return true;
}

function isLink(c) { try { return fs.lstatSync(c).isSymbolicLink(); } catch (_) { return false; } }

// Like rmTree, for setup steps whose point is to delete something that must exist: an absent path (a typo, a wrong join) throws.
function rmTreeMust(p) {
  const c = canon(p);
  if (c && !fs.existsSync(c) && !isLink(c)) fail("rmTreeMust: '" + String(p) + "' does not exist (the test expected something to delete)");
  return rmTree(p);
}

// Own root at process exit: same marker and path checks, silent when they fail (never throws in an exit handler).
function cleanupRoot() {
  if (!rootDir || !markerOk()) return;
  if (realDir(rootDir) !== rootDir || FORBIDDEN_BASIC.has(rootDir)) return;
  if (!path.basename(rootDir).startsWith(ROOT_PREFIX)) return;
  try {
    makeWritable(rootDir);
    fs.rmSync(rootDir, { recursive: true, force: true });
  } catch (_) { /* leave it: a leaked scratch dir is better than a crash in the exit handler */ }
}
process.on('exit', cleanupRoot);

module.exports = { mkWork, rmTree, rmTreeMust, childEnv };
