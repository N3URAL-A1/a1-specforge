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
  // Changed on purpose with bug 2026-10-21-locks-empty-lockfile-stolen: release is owner-checked, so a lock this
  // process did not acquire stays (the golden lines of this section and the next were rewritten with that fix).
  const lock = s.join('res.json.lock');
  fs.writeFileSync(lock, '{}');
  K.releaseReservationsLock(lock);
  L.push(`after release of a present lock this process does not hold: ${JSON.stringify(tree(s.dir))}`);
  K.releaseReservationsLock(s.join('gone.json.lock'));
  L.push('release of a missing lock: no throw');
  K.releaseReservationsLock(s.join('nodir', 'x.lock'));
  L.push('release below a missing dir: no throw');
  const dirLock = s.join('dir.json.lock');
  fs.mkdirSync(dirLock);
  K.releaseReservationsLock(dirLock);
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
  // a stale lock (garbage content, older than the grace period) is moved aside by rename before it is deleted; the
  // first rename throws, the acquirer tries again and wins, and neither a moved lock nor a temp file is left
  fs.writeFileSync(`${file}.lock`, 'not json');
  aged(`${file}.lock`, 60 * 1000);
  const realRename = fs.renameSync;
  let n = 0;
  fs.renameSync = function patched(a, b) { if (String(b).includes('.stale.') && n < 1) { n += 1; throw new Error('EXDEV injected'); } return realRename.call(fs, a, b); };
  let got;
  try { got = capture(() => K.acquireReservationsLock(file)); } finally { fs.renameSync = realRename; }
  L.push(`reclaim of an old unparseable lock after one failed rename (${n} injected): exit ${got.exit} threw ${got.threw || '-'} value ${got.value === `${file}.lock`} tree ${JSON.stringify(tree(s.join('res')))}`);
  K.releaseReservationsLock(`${file}.lock`);
  L.push(`released: tree ${JSON.stringify(tree(s.join('res')))}`);
});

sec('locks.cjs writeAllOrNothing success: write, overwrite, delete (365), rmdir (366)', (L) => {
  const K = mod('locks.cjs');
  const s = scene('locks-wan-ok');
  const root = s.join('proj');
  fs.mkdirSync(path.join(root, 'gone'), { recursive: true });
  fs.writeFileSync(path.join(root, 'old.txt'), 'old');
  fs.writeFileSync(path.join(root, 'del.txt'), 'del');
  fs.writeFileSync(path.join(root, 'gone', 'x.txt'), 'x');
  const lock = K.acquireReservationsLock(s.join('proj')); // <scene>/proj.lock, held by this process (release is owner-checked)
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
  for (const at of ['0', '1', '3']) {
    const saved = process.env.A1_TEST_FAIL_RENAME_AT_INDEX;
    process.env.A1_TEST_FAIL_RENAME_AT_INDEX = at;
    const lock = K.acquireReservationsLock(s.join('proj')); // held by this process; the failing write releases it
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
  const lock = K.acquireReservationsLock(s.join('proj')); // held by this process; the refused write releases it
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
  dropQuietly(s.join('a.tmp'), s.dir);
  dropQuietly(s.join('a.tmp'), s.dir);
  dropQuietly(s.join('d'), s.dir);
  dropQuietly(s.join('nodir', 'x'), s.dir);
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
  VB.rmTree(s.join('box'), s.dir);
  L.push(`plain tree: ${JSON.stringify(tree(s.dir))}`);
  VB.rmTree(s.join('missing'), s.dir);
  L.push('missing: no throw');
  fs.mkdirSync(s.join('ro', 'in'), { recursive: true });
  fs.writeFileSync(s.join('ro', 'in', 'f'), 'f');
  fs.chmodSync(s.join('ro', 'in'), 0o500);
  fs.chmodSync(s.join('ro'), 0o500);
  VB.rmTree(s.join('ro'), s.dir);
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
  const sha = gitRepo(good, [['bin/run-suites.sh', contract, 0o755], ['bin/run-suites-proc.sh', 'p\n'], ['bin/run-suites-report.sh', 'r\n'], ['_test-fixtures/suite-groups.json', '{}\n'], ['_shared/bin/rm-guard.sh', '#\n']]);
  const noc = s.join('noc');
  const sha2 = gitRepo(noc, [['bin/run-suites.sh', '#!/bin/sh\necho nope\n', 0o755], ['bin/run-suites-proc.sh', 'p\n'], ['bin/run-suites-report.sh', 'r\n'], ['_test-fixtures/suite-groups.json', '{}\n'], ['_shared/bin/rm-guard.sh', '#\n']]);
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

// ---- site-level wiring tests (spec 046 FR-015): every guard call of the state group is pointed at a hostile target ----
// The account database home (os.userInfo) is stubbed to a scene dir, so that dir and its ancestors are protected; the real
// module then gets that dir as a lock dir, tmp dir or file. Expected: the `FAIL rm-guard:` line on stderr, E_RM_GUARD where the
// site does not swallow errors, and the canary still on disk. On the unguarded code the canary is deleted (red). Not golden sections.
const os = require('os');

function withAccountHome(home, fn) {
  const real = os.userInfo;
  os.userInfo = (o) => ({ ...real.call(os, o), homedir: home });
  try { return fn(); } finally { os.userInfo = real; }
}
function siteHome(s, name) {
  const dir = s.join(name || 'home');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'canary.txt'), 'canary');
  return dir;
}
// opts: home (stubbed account home or null), run, kept (() => boolean), throws (bool), reason (RegExp), lines (min FAIL lines)
function siteCheck(label, opts) {
  const savedEnv = ['TMPDIR', 'PATH', 'A1_TEST_FAIL_RENAME_AT_INDEX'].map((k) => [k, process.env[k]]);
  let res;
  try { res = capture(() => (opts.home ? withAccountHome(opts.home, opts.run) : opts.run())); } finally {
    savedEnv.forEach(([k, v]) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  }
  const lines = res.stderr.split('\n').filter((l) => l.startsWith('FAIL rm-guard:'));
  check(`${label}: refused with a FAIL rm-guard line`, lines.length >= (opts.lines || 1) && lines.every((l) => opts.reason.test(l)), `stderr ${JSON.stringify(res.stderr.slice(0, 400))}`);
  if (opts.throws) check(`${label}: throws E_RM_GUARD`, typeof res.threw === 'string' && res.threw.startsWith('E_RM_GUARD'), `threw ${res.threw}`);
  check(`${label}: nothing was deleted`, opts.kept(), 'a canary or leftover is gone');
}
const exists = (...p) => fs.existsSync(path.join(...p));
const PROTECTED = /reason=(root-protected|target-protected)/;
const siteRepo = (s) => { const proj = s.join('proj'); return { proj, sha: gitRepo(proj, [['a.txt', 'a\n']]) }; };
function withMkdtemp(dir, fn) {
  const real = fs.mkdtempSync;
  fs.mkdtempSync = () => dir;
  try { return fn(); } finally { fs.mkdtempSync = real; }
}

{ // locks.cjs
  const K = mod('locks.cjs');
  let s = scene('site-locks-219'); let H = siteHome(s);
  // Rewritten with bug 2026-10-21-locks-empty-lockfile-stolen (release is owner-checked, the reclaim moves the stale lock aside):
  // both sites now run on a lock this process holds, directly in the stubbed account home, where the guard refuses every removal.
  const named = (dir, part) => fs.readdirSync(dir).some((n) => n.includes(part));
  siteCheck('site locks.cjs releaseReservationsLock (and the temp file of the acquire)', { home: H, reason: PROTECTED, lines: 2, kept: () => exists(H, 'canary.txt') && exists(H, 'own.json.lock') && named(H, 'own.json.lock.new.'), run: () => {
    K.releaseReservationsLock(K.acquireReservationsLock(path.join(H, 'own.json')));
  } });
  s = scene('site-locks-196'); H = siteHome(s);
  const file196 = path.join(H, 'r.json');
  fs.writeFileSync(`${file196}.lock`, 'not json');
  aged(`${file196}.lock`, 60 * 1000);
  siteCheck('site locks.cjs stale lock moved aside and the temp files', { home: H, reason: PROTECTED, lines: 3, kept: () => exists(H, 'canary.txt') && named(H, 'r.json.lock.stale.') && named(H, 'r.json.lock.new.'), run: () => {
    K.acquireReservationsLock(file196);
  } });
  s = scene('site-locks-365'); H = siteHome(s);
  fs.writeFileSync(s.join('p.lock'), '{}');
  siteCheck('site locks.cjs:365 delete op', { home: H, reason: PROTECTED, kept: () => exists(H, 'canary.txt'), run: () => K.writeAllOrNothing(s.join('p.lock'), [{ target: path.join(H, 'canary.txt'), delete: true }], 'site') });
  s = scene('site-locks-366'); H = siteHome(s, 'emptyhome'); fs.unlinkSync(path.join(H, 'canary.txt'));
  fs.writeFileSync(s.join('p.lock'), '{}');
  siteCheck('site locks.cjs:366 rmdir op', { home: H, reason: PROTECTED, kept: () => fs.existsSync(H), run: () => K.writeAllOrNothing(s.join('p.lock'), [{ target: H, rmdir: true }], 'site') });
  s = scene('site-locks-403'); H = siteHome(s);
  fs.writeFileSync(s.join('p.lock'), '{}');
  siteCheck('site locks.cjs:403 rollback of a created file', { home: H, reason: PROTECTED, lines: 1, kept: () => exists(H, 'new.txt') && exists(H, 'canary.txt'), run: () => {
    process.env.A1_TEST_FAIL_RENAME_AT_INDEX = '0';
    K.writeAllOrNothing(s.join('p.lock'), [{ target: path.join(H, 'new.txt'), content: 'n' }], 'site');
  } });
  s = scene('site-locks-410-413'); H = siteHome(s);
  fs.writeFileSync(s.join('p.lock'), '{}');
  fs.symlinkSync(path.join(H, 'canary.txt'), path.join(H, 'link.txt'));
  siteCheck('site locks.cjs:410 tmp and 413 created dir', { home: H, reason: PROTECTED, lines: 2, kept: () => exists(`${path.join(H, 'a.txt')}.tmp.${process.pid}`) && exists(H, 'newdir') && exists(H, 'canary.txt'), run: () => K.writeAllOrNothing(s.join('p.lock'), [
    { target: path.join(H, 'a.txt'), content: 'a' }, { target: path.join(H, 'newdir', 'x.txt'), content: 'x' }, { target: path.join(H, 'link.txt'), content: 'y' },
  ], 'site') });
}

{ // disposition-store.cjs and gate-log.cjs
  const D = mod('disposition-store.cjs');
  const G = mod('gate-log.cjs');
  let s = scene('site-disp-236'); let H = siteHome(s);
  fs.writeFileSync(path.join(H, 'owner'), 'tok\n');
  siteCheck('site disposition-store.cjs:236 releaseLock', { home: H, reason: PROTECTED, kept: () => exists(H, 'canary.txt') && exists(H, 'owner'), run: () => D.releaseLock(H, 'tok') });
  s = scene('site-disp-206'); H = siteHome(s);
  fs.writeFileSync(path.join(H, 'owner'), 'tok\n');
  aged(H, 120000);
  siteCheck('site disposition-store.cjs:206 stale grave', { home: H, reason: PROTECTED, kept: () => fs.readdirSync(s.dir).some((n) => n.startsWith('home.stale.') && exists(s.dir, n, 'canary.txt')), run: () => D.acquireLock(H, { retries: 2, retryMs: 1 }) });
  s = scene('site-gate-223'); H = siteHome(s);
  fs.writeFileSync(path.join(H, 'owner'), 'tok');
  siteCheck('site gate-log.cjs:223 releaseLock', { home: H, reason: PROTECTED, kept: () => exists(H, 'canary.txt') && exists(H, 'owner'), run: () => G.releaseLock({ dir: H, token: 'tok' }) });
  s = scene('site-gate-223d'); H = siteHome(s); // a lock dir directly below the account home: the owner file is in its own root, the dir is not
  fs.mkdirSync(path.join(H, 'gl.lock.d')); fs.writeFileSync(path.join(H, 'gl.lock.d', 'owner'), 'tok');
  siteCheck('site gate-log.cjs:223 releaseLock, lock dir below the home (rmDir)', { home: H, reason: PROTECTED, kept: () => exists(H, 'gl.lock.d') && exists(H, 'canary.txt'), run: () => G.releaseLock({ dir: path.join(H, 'gl.lock.d'), token: 'tok' }) });
  s = scene('site-gate-196'); H = siteHome(s);
  fs.writeFileSync(path.join(H, 'owner'), 'tok');
  aged(H, 120000);
  siteCheck('site gate-log.cjs:196 stale aside', { home: H, reason: PROTECTED, throws: true, kept: () => fs.readdirSync(s.dir).some((n) => n.startsWith('home.stale.') && exists(s.dir, n, 'canary.txt')), run: () => G.stealStaleLock(H, 'tok') });
}

{ // owner-store.cjs and pr-merge-guards.cjs
  const { dropQuietly } = loadPriv('owner-store.cjs', ['dropQuietly']);
  let s = scene('site-owner-220'); let H = siteHome(s);
  siteCheck('site owner-store.cjs:220 dropQuietly', { home: H, reason: PROTECTED, kept: () => exists(H, 'canary.txt'), run: () => dropQuietly(path.join(H, 'canary.txt'), H) });
  const { attrKeyOf } = loadPriv('pr-merge-guards.cjs', ['attrKeyOf']);
  for (const [name, mk] of [['outside the temp dir', (sc, h) => path.join(h, 'a1-attr-evil')], ['wrong name prefix', (sc) => sc.join('tmp', 'evil-dir')]]) {
    s = scene('site-attr'); H = siteHome(s);
    const evil = mk(s, H); fs.mkdirSync(evil, { recursive: true }); fs.writeFileSync(path.join(evil, 'canary.txt'), 'canary');
    const { proj } = siteRepo(s);
    siteCheck(`site pr-merge-guards.cjs:159 attrKeyOf, dir ${name}`, { home: null, reason: /reason=(target-outside-root|prefix-mismatch)/, kept: () => exists(evil, 'canary.txt'), run: () => { process.env.TMPDIR = s.tmp; withMkdtemp(evil, () => attrKeyOf(proj, 'HEAD', ['a.txt'])); } });
  }
}

{ // verify-base.cjs, verify-feature-run.cjs, verify-runner-path.cjs
  const VB = mod('verify-base.cjs');
  let s = scene('site-vb-116'); let H = siteHome(s);
  fs.mkdirSync(path.join(H, 'ro', 'in'), { recursive: true }); fs.writeFileSync(path.join(H, 'ro', 'in', 'f'), 'f');
  fs.chmodSync(path.join(H, 'ro', 'in'), 0o500); fs.chmodSync(path.join(H, 'ro'), 0o500);
  siteCheck('site verify-base.cjs:116 rmTree without parent (outside the temp dir)', { home: null, reason: /reason=target-outside-root/, throws: true, kept: () => exists(H, 'ro', 'in', 'f') && (fs.statSync(path.join(H, 'ro')).mode & 0o777) === 0o500, run: () => { process.env.TMPDIR = s.tmp; VB.rmTree(path.join(H, 'ro')); } });
  try { fs.chmodSync(path.join(H, 'ro'), 0o700); fs.chmodSync(path.join(H, 'ro', 'in'), 0o700); } catch (_e) { /* already gone: the unguarded code removed it */ }
  s = scene('site-vb-116p'); H = siteHome(s);
  const evil116 = s.join('tmp', 'evil-dir'); fs.mkdirSync(evil116); fs.writeFileSync(path.join(evil116, 'canary.txt'), 'canary');
  siteCheck('site verify-base.cjs:116 rmTree without parent (wrong name prefix)', { home: null, reason: /reason=prefix-mismatch/, throws: true, kept: () => exists(evil116, 'canary.txt'), run: () => { process.env.TMPDIR = s.tmp; VB.rmTree(evil116); } });
  s = scene('site-vb-116b'); H = siteHome(s); fs.mkdirSync(path.join(H, 'child'));
  siteCheck('site verify-base.cjs:116 rmTree with a protected parent', { home: H, reason: PROTECTED, throws: true, kept: () => fs.existsSync(path.join(H, 'child')), run: () => VB.rmTree(path.join(H, 'child'), H) });
  s = scene('site-vb-148'); H = siteHome(s);
  const { provideNodeModules } = loadPriv('verify-base.cjs', ['provideNodeModules']);
  const nmProj = s.join('proj'); fs.mkdirSync(path.join(nmProj, 'node_modules', 'm'), { recursive: true });
  fs.mkdirSync(s.join('bin')); fs.writeFileSync(path.join(s.join('bin'), 'cp'), '#!/bin/sh\nfor last; do :; done\nmkdir -p "$last/partial" && echo x > "$last/partial/f"\nexit 1\n', { mode: 0o755 });
  siteCheck('site verify-base.cjs:148 partial node_modules copy', { home: H, reason: PROTECTED, throws: true, kept: () => exists(H, 'node_modules', 'partial', 'f') && !fs.lstatSync(path.join(H, 'node_modules')).isSymbolicLink(), run: () => { process.env.PATH = `${s.join('bin')}:${process.env.PATH}`; provideNodeModules(nmProj, H); } });
  s = scene('site-vb-331'); H = siteHome(s);
  const r331 = siteRepo(s); const other = s.join('other-tmp'); fs.mkdirSync(other);
  let snapDir = null;
  siteCheck('site verify-base.cjs:331 withSnapshot, temp dir moved away', { home: null, reason: /reason=target-outside-root/, throws: true, kept: () => snapDir !== null && exists(snapDir, 'a.txt'), run: () => { process.env.TMPDIR = s.tmp; VB.withSnapshot(r331.proj, r331.sha, (d) => { snapDir = d; process.env.TMPDIR = other; return 1; }); } });
  if (snapDir) rmTree(snapDir);   // the refused dir stays registered for the exit hook: remove it here, so the hook has nothing left to refuse
  s = scene('site-vb-331p'); H = siteHome(s);
  const r331p = siteRepo(s); const evil331 = s.join('tmp', 'evil-dir'); fs.mkdirSync(evil331);
  siteCheck('site verify-base.cjs:331 withSnapshot, dir with a wrong name prefix', { home: null, reason: /reason=prefix-mismatch/, throws: true, kept: () => exists(evil331, 'a.txt'), run: () => { process.env.TMPDIR = s.tmp; withMkdtemp(evil331, () => VB.withSnapshot(r331p.proj, r331p.sha, () => 1)); } });
  rmTree(evil331);
  const F = mod('verify-feature-run.cjs');
  for (const [name, mk] of [['outside the temp dir', (sc, h) => path.join(h, 'a1-fx-feature-evil')], ['wrong name prefix', (sc) => sc.join('tmp', 'evil-dir')]]) {
    s = scene('site-vfr'); H = siteHome(s);
    const evil = mk(s, H); fs.mkdirSync(evil, { recursive: true }); fs.writeFileSync(path.join(evil, 'canary.txt'), 'canary');
    const { proj } = siteRepo(s);
    siteCheck(`site verify-feature-run.cjs:152 executeEntries, dir ${name}`, { home: null, reason: /reason=(target-outside-root|prefix-mismatch)/, throws: true, kept: () => exists(evil, 'canary.txt'), run: () => { process.env.TMPDIR = s.tmp; withMkdtemp(evil, () => F.executeEntries([], proj)); } });
    rmTree(evil);
  }
  const P = mod('verify-runner-path.cjs');
  for (const [name, mk] of [['outside the temp dir', (sc, h) => path.join(h, 'a1-verify-runner-evil')], ['wrong name prefix', (sc) => sc.join('tmp', 'evil-dir')]]) {
    s = scene('site-vrp'); H = siteHome(s);
    const evilR = mk(s, H); fs.mkdirSync(evilR); fs.writeFileSync(path.join(evilR, 'canary.txt'), 'canary');
    const contract = '#!/bin/sh\necho "a1-suite-runner-contract 1"\n';
    const rr = path.join(s.dir, 'good');
    const rsha = gitRepo(rr, [['bin/run-suites.sh', contract, 0o755], ['bin/run-suites-proc.sh', 'p\n'], ['bin/run-suites-report.sh', 'r\n'], ['_test-fixtures/suite-groups.json', '{}\n'], ['_shared/bin/rm-guard.sh', '#\n']]);
    siteCheck(`site verify-runner-path.cjs:133 release, dir ${name}`, { home: null, reason: /reason=(target-outside-root|prefix-mismatch)/, throws: true, kept: () => exists(evilR, 'canary.txt'), run: () => { process.env.TMPDIR = s.tmp; const ok = withMkdtemp(evilR, () => P.prepareRunner(rr, rsha, process.env)); ok.release(); } });
    rmTree(evilR);
  }
}

{ // verify-lock.cjs
  const V = mod('verify-lock.cjs');
  const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout;
  const ownerJson = (pid) => JSON.stringify({ pid, token: 'a'.repeat(32), cmd: '', started_at: 'x' });
  let s = scene('site-vlock-155'); let dir = s.join('lock');
  let env = { A1_VERIFY_LOCK_DIR: dir, A1_VERIFY_LOCK_WAIT_MS: '0' };
  siteCheck('site verify-lock.cjs:155 release', { home: dir, reason: PROTECTED, throws: true, kept: () => exists(dir, 'owner.json'), run: () => V.acquireVerifyLock({ env, psCommand: () => 'cmd' }).release() });
  s = scene('site-vlock-110'); dir = s.join('lock'); env = { A1_VERIFY_LOCK_DIR: dir, A1_VERIFY_LOCK_WAIT_MS: '0' };
  siteCheck('site verify-lock.cjs:110 owner record cannot be written', { home: dir, reason: PROTECTED, throws: true, kept: () => fs.existsSync(dir), run: () => V.acquireVerifyLock({ env, psCommand: () => { throw new Error('ps boom'); } }) });
  s = scene('site-vlock-139'); dir = s.join('lock'); env = { A1_VERIFY_LOCK_DIR: dir, A1_VERIFY_LOCK_WAIT_MS: '0' };
  fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'owner.json'), ownerJson(Number(dead)));
  siteCheck('site verify-lock.cjs:139 stale copy and 144 guard', { home: dir, reason: PROTECTED, lines: 2, throws: true, kept: () => fs.readdirSync(s.dir).some((n) => n.startsWith('lock.stale-') && exists(s.dir, n, 'owner.json')) && fs.existsSync(`${dir}.takeover`), run: () => V.acquireVerifyLock({ env, psCommand: () => 'cmd' }) });
  s = scene('site-vlock-120'); dir = s.join('lock'); env = { A1_VERIFY_LOCK_DIR: dir, A1_VERIFY_LOCK_WAIT_MS: '0' };
  fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'owner.json'), ownerJson(Number(dead)));
  fs.mkdirSync(`${dir}.takeover`); fs.writeFileSync(path.join(`${dir}.takeover`, 'canary.txt'), 'canary'); aged(`${dir}.takeover`, 120000);
  siteCheck('site verify-lock.cjs:120 stale guard dir', { home: `${dir}.takeover`, reason: PROTECTED, throws: true, kept: () => exists(`${dir}.takeover`, 'canary.txt'), run: () => V.acquireVerifyLock({ env, psCommand: () => 'cmd' }) });
}

{ // verify-reuse.cjs and verify-wrapper.cjs
  const R = mod('verify-reuse.cjs');
  let s = scene('site-vreuse'); const r = siteRepo(s);
  const dir = path.join(r.proj, '.git', 'a1-verify-reports'); fs.mkdirSync(dir, { mode: 0o700 });
  const mk = (i) => `${String(i).padStart(40, '0')}-full.json`;
  for (let i = 1; i <= 101; i += 1) { fs.writeFileSync(path.join(dir, mk(i)), '{}'); aged(path.join(dir, mk(i)), (200 - i) * 1000); }
  const rec = { head_sha: r.sha, scope: 'full', verdict: 'pass' };
  siteCheck('site verify-reuse.cjs:89 prune, 122 tmp and 123 target', { home: dir, reason: PROTECTED, kept: () => exists(dir, mk(1)) && exists(dir, `${r.sha}-full.json`) && fs.readdirSync(dir).some((n) => n.startsWith('.tmp-')), run: () => {
    R.writeReportCopy(r.proj, rec);
    const realRename = fs.renameSync; fs.renameSync = () => { throw new Error('rename boom'); };
    try { R.writeReportCopy(r.proj, rec); } finally { fs.renameSync = realRename; }
  } });
  const W = mod('verify-wrapper.cjs');
  s = scene('site-vwrap'); const H = siteHome(s);
  siteCheck('site verify-wrapper.cjs:577 readHead', { home: H, reason: PROTECTED, kept: () => exists(H, 'canary.txt'), run: () => W.readHead(path.join(H, 'canary.txt')) });
}

finish();
