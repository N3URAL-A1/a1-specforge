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
// at process exit. Not a security boundary against hostile code in the same process: the threat model is mistakes
// (wrong path, empty variable), not an attacker.

const fs = require('fs');
const os = require('os');
const path = require('path');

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

function makeWritable(p) {
  let st;
  try { st = fs.lstatSync(p); } catch (_) { return; }
  if (st.isSymbolicLink()) return;
  if (st.isDirectory()) {
    try { fs.chmodSync(p, st.mode | 0o700); } catch (_) { /* best effort, the delete decides */ }
    let names = [];
    try { names = fs.readdirSync(p); } catch (_) { names = []; }
    for (const n of names) makeWritable(path.join(p, n));
  } else {
    try { fs.chmodSync(p, st.mode | 0o200); } catch (_) { /* best effort */ }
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
  if (!markerOk()) fail('rmTree: no active guard (no own root, or marker missing / foreign pid)');
  const c = canon(p);
  if (!c) fail("rmTree: cannot resolve '" + String(p) + "'");
  if (FORBIDDEN_BASIC.has(c) || isHomeOrAbove(c)) fail("rmTree: refusing protected path '" + c + "'");
  if (!strictlyBelow(c, rootDir)) fail("rmTree: '" + p + "' (-> '" + c + "') is not strictly below the root '" + rootDir + "'");
  let st = null;
  try { st = fs.lstatSync(c); } catch (_) { st = null; }
  if (!st) return;
  makeWritable(c);
  fs.rmSync(c, { recursive: true, force: true });
  if (fs.existsSync(c)) fail("rmTree: '" + c + "' could not be removed");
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

module.exports = { mkWork, rmTree };
