'use strict';

// rm-char-state.cjs — characterization of the deletion behaviour of the STATE group (spec 046 Wave 4, FR-016):
// locks, disposition-store, gate-log, owner-store, pr-merge-guards, verify-base, verify-feature-run, verify-lock,
// verify-reuse, verify-runner-path, verify-wrapper. Every section drives the REAL module with in-root scene targets
// (present, missing, read-only, refused, failure paths) and records exit codes, thrown messages, stderr and the files
// left on disk. The transcript is compared with rm-char-golden/state.txt, recorded on the unmigrated code.
// A1_RM_CHAR_WRITE=1 (set by hand once, on the code before the migration) writes the golden file instead.
// Scenes live below this process's own guarded root (safe-tmp.cjs); the production code under test deletes below them
// only. No real path is a target.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { check, done } = require('../lib.cjs');

const LIB = process.argv[2];
const { mkWork, rmTree } = require(path.join(__dirname, '../../lib', 'safe-tmp.cjs'));
const WORK = fs.realpathSync(mkWork('rm-char-state'));
const GROUP = 'state';
const GOLDEN = path.join(__dirname, '..', 'rm-char-golden', `${GROUP}.txt`);
const mod = (n) => require(path.join(LIB, n));

// ---- characterization kit (same text in every rm-char case; no shared file, the write set is closed) ----
const sections = [];
let sceneSeq = 0;
function norm(s) {
  return String(s)
    .split(WORK).join('<W>')
    .replace(/(a1-[A-Za-z0-9-]*-)[A-Za-z0-9]{6}(?![A-Za-z0-9])/g, '$1<r>')
    .replace(/\b[0-9a-f]{12,64}\b/g, '<hex>')
    .replace(new RegExp(`\\b${process.pid}\\b`, 'g'), '<pid>');
}
function tree(dir) {
  const out = [];
  const walk = (d, rel) => {
    let names;
    try { names = fs.readdirSync(d).sort(); } catch (e) { out.push(`${rel || '.'}  UNREADABLE ${e.code}`); return; }
    for (const n of names) {
      const full = path.join(d, n);
      const st = fs.lstatSync(full);
      const r = rel ? `${rel}/${n}` : n;
      if (st.isSymbolicLink()) out.push(`l ${r} -> ${fs.readlinkSync(full)}`);
      else if (st.isDirectory()) { out.push(`d ${r}/`); walk(full, r); } else out.push(`f ${r}`);
    }
  };
  walk(dir, '');
  return out;
}
function scene(name) {
  sceneSeq += 1;
  const dir = path.join(WORK, `s${sceneSeq}-${name}`);
  fs.mkdirSync(path.join(dir, 'tmp'), { recursive: true });
  return { dir, tmp: path.join(dir, 'tmp'), join: (...p) => path.join(dir, ...p) };
}
// runs fn with process.exit / stderr captured; returns { exit, stderr, value }
function capture(fn) {
  const realExit = process.exit;
  const realWrite = process.stderr.write;
  const res = { exit: null, stderr: '', value: undefined };
  process.exit = (c) => { res.exit = c === undefined ? 0 : c; throw new Error('__exit__'); };
  process.stderr.write = (s) => { res.stderr += String(s); return true; };
  try { res.value = fn(); } catch (e) { if (e.message !== '__exit__') { res.threw = `${e.code || ''} ${e.message}`.trim(); } } finally {
    process.exit = realExit;
    process.stderr.write = realWrite;
  }
  return res;
}
function sec(name, fn) {
  const L = [];
  const keys = ['TMPDIR', 'HOME', 'CODEX_HOME', 'A1_XPROV_CODEX_HOME', 'PATH'];
  const saved = keys.map((k) => process.env[k]);
  try { fn(L); } catch (e) { L.push(`HARNESS-THREW ${e && e.message ? e.message : e}`); }
  keys.forEach((k, i) => { if (saved[i] === undefined) delete process.env[k]; else process.env[k] = saved[i]; });
  sections.push({ name, L });
}
function finish() {
  const text = sections.map((s) => `== ${s.name}\n${s.L.map(norm).join('\n')}${s.L.length ? '\n' : ''}`).join('\n');
  const broken = sections.filter((s) => s.L.some((l) => l.startsWith('HARNESS-THREW')));
  if (process.env.A1_RM_CHAR_WRITE === '1') {
    if (broken.length > 0) { broken.forEach((s) => check(`${GROUP} ${s.name}: the section ran to its end`, false, s.L.find((l) => l.startsWith('HARNESS-THREW')))); return done(); }
    fs.mkdirSync(path.dirname(GOLDEN), { recursive: true });
    fs.writeFileSync(GOLDEN, text);
    check(`${GROUP}: golden written (${sections.length} sections)`, true);
    return done();
  }
  let golden = null;
  try { golden = fs.readFileSync(GOLDEN, 'utf8'); } catch (_e) { /* reported below */ }
  if (golden === null) { check(`${GROUP}: golden file exists`, false, GOLDEN); return done(); }
  const gold = new Map();
  for (const blk of golden.split(/^== /m).slice(1)) { const nl = blk.indexOf('\n'); gold.set(blk.slice(0, nl), blk.slice(nl + 1)); }
  for (const s of sections) {
    const hit = s.L.find((l) => l.startsWith('HARNESS-THREW'));
    if (hit) { check(`${GROUP} ${s.name}`, false, `the section stopped early: ${hit}`); continue; }
    const body = `${s.L.map(norm).join('\n')}${s.L.length ? '\n' : ''}`.replace(/\n$/, '');
    const want = (gold.get(s.name) || '').replace(/\n+$/, '');
    let detail;
    if (!gold.has(s.name)) detail = 'section missing in golden';
    else if (body !== want) {
      const a = body.split('\n'); const b = want.split('\n');
      const i = a.findIndex((l, k) => l !== b[k]);
      detail = `first difference at line ${(i < 0 ? Math.min(a.length, b.length) : i) + 1}: got ${JSON.stringify(a[i < 0 ? b.length : i])}, golden ${JSON.stringify(b[i < 0 ? a.length : i])}`;
    }
    check(`${GROUP} ${s.name}`, detail === undefined, detail);
  }
  check(`${GROUP}: golden has no section the case did not run`, [...gold.keys()].every((k) => sections.some((s) => s.name === k)));
  return done();
}
// ---- end of kit ----

const run = (cwd, cmd, args, env) => spawnSync(cmd, args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z', ...env } });
function gitRepo(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  run(dir, 'git', ['init', '-q', '-b', 'main']);
  for (const [rel, text, mode] of files) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text, { mode: mode || 0o644 });
  }
  run(dir, 'git', ['add', '-A']);
  run(dir, 'git', ['commit', '-q', '-m', 'base']);
  return run(dir, 'git', ['rev-parse', 'HEAD']).stdout.trim();
}
function loadPriv(file, names) {
  const Module = require('module');
  const full = path.join(LIB, file);
  const m = new Module(full, module);
  m.filename = full;
  m.paths = Module._nodeModulePaths(path.dirname(full));
  m._compile(`${fs.readFileSync(full, 'utf8')}\nmodule.exports.__priv = { ${names.join(', ')} };\n`, full);
  return m.exports.__priv;
}
const aged = (p, ms) => { const t = new Date(Date.now() - ms); fs.utimesSync(p, t, t); };

// ---- locks.cjs: 196 219 365 366 403 410 413 ----
sec('locks.cjs release (219): present, missing, directory-less path', (L) => {
  const K = mod('locks.cjs');
  const s = scene('locks-release');
  const lock = s.join('res.json.lock');
  fs.writeFileSync(lock, '{}');
  K.releaseReservationsLock(lock);
  L.push(`after release of a present lock: ${JSON.stringify(tree(s.dir))}`);
  K.releaseReservationsLock(lock);
  L.push('second release (missing): no throw');
  K.releaseReservationsLock(s.join('nodir', 'x.lock'));
  L.push('release below a missing dir: no throw');
  fs.mkdirSync(lock);
  K.releaseReservationsLock(lock);
  L.push(`release of a path that is a directory: no throw, tree ${JSON.stringify(tree(s.dir))}`);
});

sec('locks.cjs acquire then release (219) and stale reclaim with a failed rename (196)', (L) => {
  const K = mod('locks.cjs');
  const s = scene('locks-acquire');
  const file = s.join('res', 'r.json');
  const lock = K.acquireReservationsLock(file);
  L.push(`acquired: ${lock} tree ${JSON.stringify(tree(s.dir))}`);
  K.releaseReservationsLock(lock);
  L.push(`released: tree ${JSON.stringify(tree(s.dir))}`);
  // a stale lock (garbage content) is reclaimed by rename; the rename throws, the reclaim tmp file is unlinked (196)
  fs.writeFileSync(`${file}.lock`, 'not json');
  const realRename = fs.renameSync;
  let n = 0;
  fs.renameSync = function patched(a, b) { if (String(a).includes('.reclaim.') && n < 1) { n += 1; throw new Error('EXDEV injected'); } return realRename.call(fs, a, b); };
  let got;
  try { got = capture(() => K.acquireReservationsLock(file)); } finally { fs.renameSync = realRename; }
  L.push(`reclaim after one failed rename: exit ${got.exit} threw ${got.threw || '-'} value ${got.value === `${file}.lock`} tree ${JSON.stringify(tree(s.join('res')))}`);
  K.releaseReservationsLock(`${file}.lock`);
});

sec('locks.cjs writeAllOrNothing success: write, overwrite, delete (365), rmdir (366)', (L) => {
  const K = mod('locks.cjs');
  const s = scene('locks-wan-ok');
  const root = s.join('proj');
  fs.mkdirSync(path.join(root, 'gone'), { recursive: true });
  fs.writeFileSync(path.join(root, 'old.txt'), 'old');
  fs.writeFileSync(path.join(root, 'del.txt'), 'del');
  fs.writeFileSync(path.join(root, 'gone', 'x.txt'), 'x');
  const lock = s.join('proj.lock');
  fs.writeFileSync(lock, '{}');
  const r = capture(() => K.writeAllOrNothing(lock, [
    { target: path.join(root, 'new', 'deep', 'n.txt'), content: 'n', within: root },
    { target: path.join(root, 'old.txt'), content: 'newer', within: root },
    { target: path.join(root, 'del.txt'), delete: true },
    { target: path.join(root, 'gone', 'x.txt'), delete: true },
    { target: path.join(root, 'gone'), rmdir: true },
  ], 'char'));
  L.push(`exit ${r.exit} threw ${r.threw || '-'} stderr ${JSON.stringify(r.stderr)}`);
  L.push(...tree(s.dir).map((x) => `  ${x}`));
  L.push(`old.txt = ${fs.readFileSync(path.join(root, 'old.txt'), 'utf8')}`);
});

sec('locks.cjs writeAllOrNothing rollback after an injected failure: created file (403), tmp (410), created dirs (413), restored delete/rmdir', (L) => {
  const K = mod('locks.cjs');
  const s = scene('locks-wan-rollback');
  const root = s.join('proj');
  fs.mkdirSync(path.join(root, 'gone'), { recursive: true });
  fs.writeFileSync(path.join(root, 'old.txt'), 'old');
  fs.writeFileSync(path.join(root, 'del.txt'), 'del');
  const lock = s.join('proj.lock');
  fs.writeFileSync(lock, '{}');
  for (const at of ['0', '1', '3']) {
    const saved = process.env.A1_TEST_FAIL_RENAME_AT_INDEX;
    process.env.A1_TEST_FAIL_RENAME_AT_INDEX = at;
    fs.writeFileSync(lock, '{}');
    const r = capture(() => K.writeAllOrNothing(lock, [
      { target: path.join(root, 'new', 'deep', 'n.txt'), content: 'n', within: root },
      { target: path.join(root, 'old.txt'), content: 'newer', within: root },
      { target: path.join(root, 'del.txt'), delete: true },
      { target: path.join(root, 'gone'), rmdir: true },
    ], 'char'));
    if (saved === undefined) delete process.env.A1_TEST_FAIL_RENAME_AT_INDEX; else process.env.A1_TEST_FAIL_RENAME_AT_INDEX = saved;
    L.push(`fail at ${at}: exit ${r.exit} stderr ${JSON.stringify(r.stderr)}`);
    L.push(...tree(s.dir).map((x) => `  ${x}`));
    L.push(`  old.txt = ${fs.readFileSync(path.join(root, 'old.txt'), 'utf8')}`);
  }
});

sec('locks.cjs writeAllOrNothing refused target: a symlink leaves nothing behind', (L) => {
  const K = mod('locks.cjs');
  const s = scene('locks-wan-refuse');
  const root = s.join('proj');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(s.join('victim.txt'), 'victim');
  fs.symlinkSync(s.join('victim.txt'), path.join(root, 'link.txt'));
  const lock = s.join('proj.lock');
  fs.writeFileSync(lock, '{}');
  const r = capture(() => K.writeAllOrNothing(lock, [{ target: path.join(root, 'a.txt'), content: 'a', within: root }, { target: path.join(root, 'link.txt'), content: 'x', within: root }], 'char'));
  L.push(`exit ${r.exit} stderr ${JSON.stringify(r.stderr)}`);
  L.push(...tree(s.dir).map((x) => `  ${x}`));
  L.push(`victim = ${fs.readFileSync(s.join('victim.txt'), 'utf8')}`);
});

// ---- disposition-store.cjs: 206 236 ----
sec('disposition-store.cjs lock: release own (236), release foreign token, steal stale (206)', (L) => {
  const D = mod('disposition-store.cjs');
  const s = scene('disp-lock');
  const lockDir = s.join('d.json.lock.d');
  const t = D.acquireLock(lockDir, { retries: 3, retryMs: 1 });
  L.push(`acquired: owned ${D.ownsLock(lockDir, t)} tree ${JSON.stringify(tree(s.dir))}`);
  D.releaseLock(lockDir, 'someone-else');
  L.push(`release with a foreign token: tree ${JSON.stringify(tree(s.dir))}`);
  fs.writeFileSync(path.join(lockDir, 'extra'), 'x');
  D.releaseLock(lockDir, t);
  L.push(`release own (with an extra file inside): tree ${JSON.stringify(tree(s.dir))}`);
  D.releaseLock(lockDir, t);
  L.push('release again (missing): no throw');
  // a stale lock (older than the bound) is renamed aside and the aside copy removed (206)
  fs.mkdirSync(lockDir);
  fs.writeFileSync(path.join(lockDir, 'owner'), 'abc:def\n');
  aged(lockDir, 120000);
  const t2 = D.acquireLock(lockDir, { retries: 5, retryMs: 1 });
  L.push(`after stealing a stale lock: owned ${D.ownsLock(lockDir, t2)} tree ${JSON.stringify(tree(s.dir))}`);
  D.releaseLock(lockDir, t2);
  L.push(`final: ${JSON.stringify(tree(s.dir))}`);
});

// ---- gate-log.cjs: 196 223 ----
sec('gate-log.cjs lock: release own (223), release a stolen lock, steal stale (196), steal refused for a live swap', (L) => {
  const G = mod('gate-log.cjs');
  const s = scene('gate-lock');
  const lockDir = s.join('gl.lock.d');
  const lock = G.acquireLock(lockDir);
  L.push(`acquired: tree ${JSON.stringify(tree(s.dir))}`);
  G.releaseLock({ dir: lockDir, token: 'not-mine' });
  L.push(`release with a foreign token: tree ${JSON.stringify(tree(s.dir))}`);
  G.releaseLock(lock);
  L.push(`release own: tree ${JSON.stringify(tree(s.dir))}`);
  G.releaseLock(lock);
  L.push('release again: no throw');
  fs.mkdirSync(lockDir);
  fs.writeFileSync(path.join(lockDir, 'owner'), 'tok');
  aged(lockDir, 120000);
  L.push(`steal a stale lock whose owner matches: ${G.stealStaleLock(lockDir, 'tok')} tree ${JSON.stringify(tree(s.dir))}`);
  fs.mkdirSync(lockDir);
  fs.writeFileSync(path.join(lockDir, 'owner'), 'tok');
  L.push(`steal a young lock: ${G.stealStaleLock(lockDir, 'tok')} tree ${JSON.stringify(tree(s.dir).map((x) => x.replace(/\.stale\.[^/]*/, '.stale.<x>')))}`);
  L.push(`steal a missing lock: ${G.stealStaleLock(s.join('nothing.lock.d'), 'tok')}`);
});

// ---- owner-store.cjs: 220 ----
sec('owner-store.cjs dropQuietly (220): present, missing, directory', (L) => {
  const { dropQuietly } = loadPriv('owner-store.cjs', ['dropQuietly']);
  const s = scene('owner-drop');
  fs.writeFileSync(s.join('a.tmp'), 'x');
  fs.mkdirSync(s.join('d'));
  dropQuietly(s.join('a.tmp'));
  dropQuietly(s.join('a.tmp'));
  dropQuietly(s.join('d'));
  dropQuietly(s.join('nodir', 'x'));
  L.push(`tree ${JSON.stringify(tree(s.dir))}`);
});

// ---- pr-merge-guards.cjs: 159 ----
sec('pr-merge-guards.cjs attrKeyOf (159): temp dir removed on success and on a git failure', (L) => {
  const { attrKeyOf } = loadPriv('pr-merge-guards.cjs', ['attrKeyOf']);
  const s = scene('attr');
  const proj = s.join('proj');
  gitRepo(proj, [['a.txt', 'a\n'], ['.gitattributes', '*.txt text\n']]);
  process.env.TMPDIR = s.tmp;
  L.push(`ok: ${JSON.stringify(attrKeyOf(proj, 'HEAD', ['a.txt']))} tmp ${JSON.stringify(tree(s.tmp))}`);
  L.push(`bad rev: ${JSON.stringify(attrKeyOf(proj, 'no-such-rev', ['a.txt']))} tmp ${JSON.stringify(tree(s.tmp))}`);
  L.push(`not a repo: ${JSON.stringify(attrKeyOf(s.join('plain'), 'HEAD', ['a.txt']))} tmp ${JSON.stringify(tree(s.tmp))}`);
});

// ---- verify-base.cjs: 116 148 331 ----
sec('verify-base.cjs rmTree (116): tree, missing, read-only tree, parent rule', (L) => {
  const VB = mod('verify-base.cjs');
  const s = scene('vb-tree');
  fs.mkdirSync(s.join('box', 'a', 'b'), { recursive: true });
  fs.writeFileSync(s.join('box', 'a', 'b', 'f'), 'f');
  VB.rmTree(s.join('box'));
  L.push(`plain tree: ${JSON.stringify(tree(s.dir))}`);
  VB.rmTree(s.join('missing'));
  L.push('missing: no throw');
  fs.mkdirSync(s.join('ro', 'in'), { recursive: true });
  fs.writeFileSync(s.join('ro', 'in', 'f'), 'f');
  fs.chmodSync(s.join('ro', 'in'), 0o500);
  fs.chmodSync(s.join('ro'), 0o500);
  VB.rmTree(s.join('ro'));
  L.push(`read-only tree (0500 dirs): ${JSON.stringify(tree(s.dir))}`);
  fs.mkdirSync(s.join('p', 'c'), { recursive: true });
  VB.rmTree(s.join('p', 'c'), s.join('p'));
  L.push(`child of the given parent: ${JSON.stringify(tree(s.join('p')))}`);
  fs.mkdirSync(s.join('p', 'c2', 'deep'), { recursive: true });
  let msg = 'no throw';
  try { VB.rmTree(s.join('p', 'c2', 'deep'), s.join('p')); } catch (e) { msg = e.message; }
  L.push(`grandchild of the parent: ${msg} tree ${JSON.stringify(tree(s.join('p')))}`);
  L.push(`parent given but target missing: ${(() => { try { VB.rmTree(s.join('p', 'zz'), s.join('p')); return 'ok'; } catch (e) { return e.message; } })()}`);
});

sec('verify-base.cjs snapshots: withSnapshot (331), extractSnapshot failure (rmTree), node_modules copy failure (148)', (L) => {
  const VB = mod('verify-base.cjs');
  const s = scene('vb-snap');
  const proj = s.join('proj');
  const sha = gitRepo(proj, [['src/a.txt', 'a\n'], ['b.txt', 'b\n']]);
  fs.mkdirSync(path.join(proj, 'node_modules', 'm'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'node_modules', 'm', 'i.js'), '1');
  process.env.TMPDIR = s.tmp;
  let seen = null;
  const r1 = VB.withSnapshot(proj, sha, (d) => { seen = tree(d).filter((x) => !x.includes('node_modules')); return 'val'; });
  L.push(`withSnapshot returns ${r1}; inside: ${JSON.stringify(seen)}; tmp after: ${JSON.stringify(tree(s.tmp))}`);
  let thrown = 'none';
  try { VB.withSnapshot(proj, sha, () => { throw new Error('boom'); }); } catch (e) { thrown = e.message; }
  L.push(`withSnapshot with a throwing callback: ${thrown}; tmp after: ${JSON.stringify(tree(s.tmp))}`);
  const bad = capture(() => VB.extractSnapshot(proj, '0000000000000000000000000000000000000000'));
  L.push(`extractSnapshot with an unknown sha: threw ${bad.threw && bad.threw.replace(/\(exporting.*$/, '(exporting <treeish>)')}; tmp after: ${JSON.stringify(tree(s.tmp))}`);
  // cp fails (a stub on PATH that leaves a partial target): the partial copy is removed, a symlink replaces it
  const bin = s.join('bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'cp'), '#!/bin/sh\nfor last; do :; done\nmkdir -p "$last/partial" && echo x > "$last/partial/f"\nexit 1\n', { mode: 0o755 });
  const savedPath = process.env.PATH;
  process.env.PATH = `${bin}:${savedPath}`;
  let snap;
  const cap = capture(() => { snap = VB.extractSnapshot(proj, sha); });
  process.env.PATH = savedPath;
  L.push(`cp failure: exit ${cap.exit} threw ${cap.threw || '-'} stderr ${JSON.stringify(cap.stderr)}`);
  if (snap) {
    L.push(`snapshot tree: ${JSON.stringify(tree(snap))}`);
    L.push(`node_modules is a symlink to the project one: ${fs.readlinkSync(path.join(snap, 'node_modules')) === path.join(proj, 'node_modules')}`);
    VB.rmTree(snap);
  }
  L.push(`tmp at the end: ${JSON.stringify(tree(s.tmp))}`);
});

// ---- verify-feature-run.cjs: 152 ----
sec('verify-feature-run.cjs executeEntries (152): the run temp dir is removed', (L) => {
  const F = mod('verify-feature-run.cjs');
  const s = scene('vfr');
  const proj = s.join('proj');
  fs.mkdirSync(proj);
  process.env.TMPDIR = s.tmp;
  L.push(`no entries: ${JSON.stringify(F.executeEntries([], proj))} tmp ${JSON.stringify(tree(s.tmp))}`);
  const rows = F.executeEntries([{ id: 'p', proposed: true }, { id: 'n' }], proj);
  L.push(`unrunnable entries: ${JSON.stringify(rows)} tmp ${JSON.stringify(tree(s.tmp))}`);
});

// ---- verify-lock.cjs: 110 120 139 144 155 ----
sec('verify-lock.cjs: acquire/release (155), owner write failure (110), stale takeover (120, 139, 144)', (L) => {
  const V = mod('verify-lock.cjs');
  const s = scene('vlock');
  const dir = s.join('lock');
  const env = { A1_VERIFY_LOCK_DIR: dir, A1_VERIFY_LOCK_WAIT_MS: '0' };
  const a = V.acquireVerifyLock({ env, psCommand: () => 'cmd' });
  L.push(`held: mode ${a.mode} tree ${JSON.stringify(tree(s.dir))}`);
  a.release();
  L.push(`released: tree ${JSON.stringify(tree(s.dir))}`);
  a.release();
  L.push('second release: no throw');
  let msg = 'no throw';
  try { V.acquireVerifyLock({ env, psCommand: () => { throw new Error('ps boom'); } }); } catch (e) { msg = `${e.reason}: ${e.message}`; }
  L.push(`owner record cannot be written: ${msg} tree ${JSON.stringify(tree(s.dir))}`);
  // a dead owner and a stale guard directory
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout;
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'owner.json'), JSON.stringify({ pid: Number(dead), token: 'a'.repeat(32), cmd: '', started_at: 'x' }));
  fs.mkdirSync(`${dir}.takeover`);
  aged(`${dir}.takeover`, 120000);
  const b = V.acquireVerifyLock({ env, psCommand: () => 'cmd' });
  L.push(`takeover of a dead owner with a stale guard: mode ${b.mode} tree ${JSON.stringify(tree(s.dir).map((x) => x.replace(/\.stale-[0-9a-f]+/, '.stale-<x>')))}`);
  b.release();
  L.push(`after release: ${JSON.stringify(tree(s.dir))}`);
  // a live owner is not taken over; the fresh guard is left alone
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'owner.json'), JSON.stringify({ pid: process.pid, token: 'b'.repeat(32), cmd: '', started_at: 'x' }));
  let msg2 = 'no throw';
  try { V.acquireVerifyLock({ env, psCommand: () => 'cmd' }); } catch (e) { msg2 = `${e.reason}`; }
  L.push(`live owner: ${msg2} tree ${JSON.stringify(tree(s.dir))}`);
});

// ---- verify-reuse.cjs: 89 122 123 ----
sec('verify-reuse.cjs writeReportCopy: prune (89), failed write removes tmp (122) and target (123)', (L) => {
  const R = mod('verify-reuse.cjs');
  const s = scene('vreuse');
  const proj = s.join('proj');
  const sha = gitRepo(proj, [['a.txt', 'a\n']]);
  const dir = path.join(proj, '.git', 'a1-verify-reports');
  fs.mkdirSync(dir, { mode: 0o700 });
  const mk = (i) => `${String(i).padStart(40, '0')}-full.json`;
  for (let i = 1; i <= 101; i += 1) { fs.writeFileSync(path.join(dir, mk(i)), '{}'); aged(path.join(dir, mk(i)), (200 - i) * 1000); }
  fs.writeFileSync(path.join(dir, 'keep-me.txt'), 'not a report name');
  const rec = { head_sha: sha, scope: 'full', verdict: 'pass' };
  const r = R.writeReportCopy(proj, rec);
  const left = fs.readdirSync(dir).sort();
  L.push(`write: path ${r.path === path.join(dir, `${sha}-full.json`)} error ${r.error || '-'} files ${left.length} oldest kept ${left.includes(mk(1)) ? 'yes' : 'no'} second-oldest kept ${left.includes(mk(2)) ? 'yes' : 'no'} foreign file kept ${left.includes('keep-me.txt')}`);
  // a rename that fails after the tmp write: tmp is unlinked, a planted target is unlinked too
  const realRename = fs.renameSync;
  fs.renameSync = () => { throw new Error('rename boom'); };
  let r2;
  try { r2 = R.writeReportCopy(proj, rec); } finally { fs.renameSync = realRename; }
  const left2 = fs.readdirSync(dir).filter((n) => n.startsWith('.tmp-') || n === `${sha}-full.json`);
  L.push(`failed rename: path ${r2.path} error ${r2.error} leftover tmp/target ${JSON.stringify(left2)}`);
  fs.mkdirSync(path.join(dir, `${'f'.repeat(40)}-full.json`));
  const r3 = R.writeReportCopy(proj, { ...rec, head_sha: 'f'.repeat(40) });
  L.push(`target is a directory: path ${r3.path} error ${r3.error} dir kept ${fs.statSync(path.join(dir, `${'f'.repeat(40)}-full.json`)).isDirectory()}`);
});

// ---- verify-runner-path.cjs: 133 ----
sec('verify-runner-path.cjs prepareRunner (133): release removes the copy, failures remove it too', (L) => {
  const P = mod('verify-runner-path.cjs');
  const s = scene('vrp');
  const good = s.join('good');
  const contract = '#!/bin/sh\necho "a1-suite-runner-contract 1"\n';
  const sha = gitRepo(good, [['bin/run-suites.sh', contract, 0o755], ['bin/run-suites-proc.sh', 'p\n'], ['bin/run-suites-report.sh', 'r\n'], ['_test-fixtures/suite-groups.json', '{}\n']]);
  const noc = s.join('noc');
  const sha2 = gitRepo(noc, [['bin/run-suites.sh', '#!/bin/sh\necho nope\n', 0o755], ['bin/run-suites-proc.sh', 'p\n'], ['bin/run-suites-report.sh', 'r\n'], ['_test-fixtures/suite-groups.json', '{}\n']]);
  const none = s.join('none');
  const sha3 = gitRepo(none, [['x.txt', 'x\n']]);
  process.env.TMPDIR = s.tmp;
  const ok = P.prepareRunner(good, sha, process.env);
  L.push(`ok: ${ok.ok} copy exists ${fs.existsSync(ok.dir)} files ${JSON.stringify(tree(ok.dir))}`);
  ok.release();
  L.push(`after release: tmp ${JSON.stringify(tree(s.tmp))}`);
  ok.release();
  L.push('release twice: no throw');
  L.push(`no contract line: ${JSON.stringify(P.prepareRunner(noc, sha2, process.env))} tmp ${JSON.stringify(tree(s.tmp))}`);
  L.push(`runner files missing at the base: ${JSON.stringify(P.prepareRunner(none, sha3, process.env))} tmp ${JSON.stringify(tree(s.tmp))}`);
});

// ---- verify-wrapper.cjs: 577 ----
sec('verify-wrapper.cjs readHead (577): the capture file is removed afterwards', (L) => {
  const W = mod('verify-wrapper.cjs');
  const s = scene('vwrap');
  fs.writeFileSync(s.join('small.err'), 'hull says hi\n');
  fs.writeFileSync(s.join('big.err'), `${'h'.repeat(5000)}${'m'.repeat(20000)}${'t'.repeat(5000)}`);
  const small = W.readHead(s.join('small.err'));
  const big = W.readHead(s.join('big.err'));
  L.push(`small: ${JSON.stringify(small)}`);
  L.push(`big: length ${big.length} starts ${big.slice(0, 3)} ends ${big.slice(-3)}`);
  L.push(`missing: ${JSON.stringify(W.readHead(s.join('none.err')))}`);
  fs.mkdirSync(s.join('dir.err'));
  L.push(`directory: ${JSON.stringify(W.readHead(s.join('dir.err')))}`);
  L.push(`tree ${JSON.stringify(tree(s.dir))}`);
});

finish();
