'use strict';

// rm-char-intent.cjs — characterization of the deletion behaviour of the INTENT group and the two worktree removals
// (spec 046 Wave 4, FR-016): intent-agent, intent-approve, intent-child, intent-ledger, intent-run, intent-seal, intent-tick,
// intent-worktree (git worktree remove) and worktree.cjs (git worktree remove through `worktree exit`).
// Each section drives the REAL module with in-root scene targets (present, missing, refused, failure paths) and records thrown
// messages and the files left on disk; the transcript is compared with rm-char-golden/intent.txt, recorded on the unmigrated
// code. A1_RM_CHAR_WRITE=1 (set by hand once, before the migration) writes the golden file instead. No real path is a target.
// Private helpers are reached by loading the module source with one export line appended (test side only; the production file
// is not touched).

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { check, done } = require('../lib.cjs');

const LIB = process.argv[2];
const { mkWork, rmTree } = require(path.join(__dirname, '../../lib', 'safe-tmp.cjs'));
const WORK = fs.realpathSync(mkWork('rm-char-intent'));
const GROUP = 'intent';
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
  const keys = ['TMPDIR', 'HOME', 'CODEX_HOME', 'PATH'];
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

const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
function iscene(name) {
  const s = scene(name);
  const home = s.join('home');
  fs.mkdirSync(path.join(home, '.a1-intents', 'runs'), { recursive: true, mode: 0o700 });
  fs.chmodSync(path.join(home, '.a1-intents'), 0o700);
  fs.chmodSync(path.join(home, '.a1-intents', 'runs'), 0o700);
  process.env.HOME = home;
  process.env.TMPDIR = s.tmp;
  return { ...s, home, ih: path.join(home, '.a1-intents'), runs: path.join(home, '.a1-intents', 'runs') };
}
function withPatched(obj, key, fake, fn) {
  const real = obj[key];
  obj[key] = fake;
  try { return fn(); } finally { obj[key] = real; }
}

sec('intent-agent.cjs plist files: writeTmp failure (330), installNew (382, 386), installReplace (399, 400, 405)', (L) => {
  const A = loadPriv('intent-agent.cjs', ['writeTmp', 'installNew', 'installReplace', 'uninstall', 'plistPath']);
  const s = iscene('agent');
  const file = A.plistPath({ homedir: () => s.home });
  const names = () => tree(s.join('home', 'Library')).map((x) => x.replace(/\.(tmp|bak)\.<pid>\.[0-9a-f]+|\.(tmp|bak)\.\d+\.[0-9a-f]{12}/, '.$1$2.<x>'));
  const ok = { status: 0, stderr: '' };
  const bad = { status: 5, stderr: 'boom' };
  const d = (r) => ({ uid: 501, launchctl: 'launchctl', exec: () => r, homedir: () => s.home });
  // writeTmp fails after the file exists: the tmp file is removed, a refusal is thrown (330)
  const w = withPatched(fs, 'chmodSync', () => { throw Object.assign(new Error('chmod injected'), { code: 'EPERM' }); }, () => capture(() => A.writeTmp(file, 'text', path.dirname(file))));
  L.push(`writeTmp with a failing chmod: threw ${w.threw}; tree ${JSON.stringify(names())}`);
  // installNew: bootstrap ok keeps the file, bootstrap failure removes the new file again (386); tmp name is removed (382)
  let r = capture(() => A.installNew(d(ok), file, 'v1'));
  L.push(`installNew ok: threw ${r.threw || '-'} tree ${JSON.stringify(names())}`);
  rmTree(file);
  r = capture(() => A.installNew(d(bad), file, 'v1'));
  L.push(`installNew bootstrap fails: threw ${r.threw} tree ${JSON.stringify(names())}`);
  fs.writeFileSync(file, 'taken');
  r = capture(() => A.installNew(d(ok), file, 'v1'));
  L.push(`installNew onto an existing file: threw ${r.threw} tree ${JSON.stringify(names())} content ${fs.readFileSync(file, 'utf8')}`);
  // installReplace: success drops the backup (405); failure restores it; a failing link removes tmp and backup (399, 400)
  r = capture(() => A.installReplace(d(ok), file, 'v2'));
  L.push(`installReplace ok: threw ${r.threw || '-'} tree ${JSON.stringify(names())} content ${fs.readFileSync(file, 'utf8')}`);
  r = capture(() => A.installReplace(d(bad), file, 'v3'));
  L.push(`installReplace bootstrap fails: threw ${r.threw} tree ${JSON.stringify(names())} content ${fs.readFileSync(file, 'utf8')}`);
  rmTree(file);
  r = capture(() => A.installReplace(d(ok), file, 'v4'));
  L.push(`installReplace of a missing file: threw ${r.threw} tree ${JSON.stringify(names())}`);
  // uninstall: the plist goes (451); an absent plist is no error; a link is refused
  fs.writeFileSync(file, 'x');
  const guard = { isTty: () => false, isChild: () => false, contextRefusal: () => null, env: {} };
  const ud = (r2) => ({ ...guard, ...d(r2) });
  r = capture(() => A.uninstall(ud({ status: 0, stderr: '' })));
  L.push(`uninstall present: ${JSON.stringify(r.value)} threw ${r.threw || '-'} tree ${JSON.stringify(names())}`);
  r = capture(() => A.uninstall(ud({ status: 113, stderr: 'Could not find service' })));
  L.push(`uninstall absent: ${JSON.stringify(r.value)} threw ${r.threw || '-'}`);
  fs.symlinkSync(s.join('victim'), file);
  fs.writeFileSync(s.join('victim'), 'v');
  r = capture(() => A.uninstall(ud(ok)));
  L.push(`uninstall a link: threw ${r.threw} tree ${JSON.stringify(names())} victim kept ${fs.existsSync(s.join('victim'))}`);
});

sec('intent-approve.cjs publishNoClobber (298, 302, 303): publish removes tmp and source; EEXIST removes tmp only', (L) => {
  const { publishNoClobber, lifecycleDeps } = loadPriv('intent-approve.cjs', ['publishNoClobber', 'lifecycleDeps']);
  const s = iscene('approve');
  const vault = s.join('vault');
  process.env.A1_VAULT_ROOT = vault;
  fs.mkdirSync(path.join(vault, 'intent', 'queued'), { recursive: true });
  fs.mkdirSync(path.join(vault, 'intent', 'rejected'), { recursive: true });
  const dest = path.join(vault, 'intent', 'queued', 'a.md');
  const src = path.join(vault, 'intent', 'rejected', 'a.md');
  const deps = lifecycleDeps({ link: fs.linkSync }); // wave 7: the injected `unlink` became `removeFile`, supplied by lifecycleDeps (driver adapted)
  fs.writeFileSync(src, 'old');
  let r = capture(() => publishNoClobber('new text', src, dest, deps));
  L.push(`publish: ${JSON.stringify(r.value)} threw ${r.threw || '-'} tree ${JSON.stringify(tree(path.join(vault, 'intent')))}`);
  fs.writeFileSync(src, 'old2');
  r = capture(() => publishNoClobber('newer', src, dest, deps));
  L.push(`publish onto an existing file: ${JSON.stringify(r.value)} threw ${r.threw || '-'} tree ${JSON.stringify(tree(path.join(vault, 'intent')))} dest ${fs.readFileSync(dest, 'utf8')}`);
  rmTree(src);
  rmTree(dest);
  r = capture(() => publishNoClobber('x', src, dest, { ...deps, link: () => { throw Object.assign(new Error('link boom'), { code: 'EIO' }); } }));
  L.push(`publish with a failing link: threw ${r.threw} tree ${JSON.stringify(tree(path.join(vault, 'intent')))}`);
  r = capture(() => publishNoClobber('x', src, dest, deps));
  L.push(`publish with a missing source: ${JSON.stringify(r.value)} threw ${r.threw || '-'} tree ${JSON.stringify(tree(path.join(vault, 'intent')))}`);
  delete process.env.A1_VAULT_ROOT;
});

sec('intent-child.cjs removeChildContextLock (467)', (L) => {
  const C = mod('intent-child.cjs');
  const s = iscene('child');
  const lockFile = path.join(s.ih, 'executor.lock');
  const lock = { pid: 1, hostname: 'h', note: 'mine' };
  const deps = { passwdHome: () => s.home };
  L.push(`absent: ${JSON.stringify(C.removeChildContextLock(lock, deps))}`);
  fs.writeFileSync(lockFile, JSON.stringify({ ...lock, note: 'other' }), { mode: 0o600 });
  L.push(`not own: ${JSON.stringify(C.removeChildContextLock(lock, deps))} kept ${fs.existsSync(lockFile)}`);
  fs.writeFileSync(lockFile, JSON.stringify(lock), { mode: 0o600 });
  L.push(`own: ${JSON.stringify(C.removeChildContextLock(lock, deps))} tree ${JSON.stringify(tree(s.ih))}`);
});

sec('intent-ledger.cjs: ledger lock release (250), dead-holder reclaim (196, 197), replaced lock kept (193), live and foreign holders kept', (L) => {
  const LG = mod('intent-ledger.cjs');
  const s = iscene('ledger');
  const deps = { homedir: () => s.home, hostname: 'host-a', now: () => Date.now() };
  const lock = path.join(s.ih, 'ledger.lock');
  const seen = LG.withLedgerLock(() => tree(s.ih), deps);
  L.push(`inside the lock: ${JSON.stringify(seen)} after: ${JSON.stringify(tree(s.ih))}`);
  const lf = (name) => path.join(s.ih, name);
  const dead = Number(spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout);
  const write = (file, o) => fs.writeFileSync(file, JSON.stringify(o), { mode: 0o600 });
  const when = new Date().toISOString();
  write(lf('dead.lock'), { pid: dead, hostname: 'host-a', acquired_at: when, token: 't' });
  L.push(`dead holder on this host: ${LG.reclaimStaleLock(lf('dead.lock'), 'host-a', Date.now())} tree ${JSON.stringify(tree(s.ih).filter((x) => x.includes('lock')))}`);
  write(lf('live.lock'), { pid: process.pid, hostname: 'host-a', acquired_at: when, token: 't' });
  L.push(`live holder: ${LG.reclaimStaleLock(lf('live.lock'), 'host-a', Date.now())} kept ${fs.existsSync(lf('live.lock'))}`);
  write(lf('foreign.lock'), { pid: dead, hostname: 'host-b', acquired_at: when, token: 't' });
  L.push(`foreign holder: ${LG.reclaimStaleLock(lf('foreign.lock'), 'host-a', Date.now())} kept ${fs.existsSync(lf('foreign.lock'))}`);
  fs.writeFileSync(lf('junk.lock'), 'not json');
  aged(lf('junk.lock'), 3600 * 1000);
  L.push(`unparsable old lock: ${LG.reclaimStaleLock(lf('junk.lock'), 'host-a', Date.now())} kept ${fs.existsSync(lf('junk.lock'))}`);
  L.push(`missing: ${LG.reclaimStaleLock(lf('none.lock'), 'host-a', Date.now())}`);
  // the path holds a new lock by the time the claim link is read back: the claim is unlinked (193), the new lock stays
  const { reclaim } = loadPriv('intent-ledger.cjs', ['reclaim']);
  write(lf('raced.lock'), { pid: dead, hostname: 'host-a', acquired_at: when, token: 'new' });
  L.push(`reclaim of a lock that is not the judged one: ${reclaim(lf('raced.lock'), { raw: 'the old lock', st: { mtimeMs: 1 } })} tree ${JSON.stringify(tree(s.ih).filter((x) => x.includes('raced')).map((x) => x.replace(/\.reclaim\.[0-9a-f]+/, '.reclaim.<x>')))}`);
  rmTree(lf('raced.lock'));
  // a lock whose token changed is not removed by the release
  const r = capture(() => LG.withLedgerLock(() => { write(lock, { pid: 1, hostname: 'x', token: 'someone-else' }); }, deps));
  L.push(`lock replaced during the body: threw ${r.threw || '-'} kept ${fs.existsSync(lock)}`);
  L.push(`final: ${JSON.stringify(tree(s.ih).filter((x) => x.includes('lock')))}`);
});

sec('intent-run.cjs: removeRunDir (171, 172) and dropCancel (301)', (L) => {
  const R = loadPriv('intent-run.cjs', ['removeRunDir', 'dropCancel']);
  const s = iscene('run');
  const d = { homedir: () => s.home };
  const dir = path.join(s.runs, ID1);
  fs.mkdirSync(dir, { mode: 0o700 });
  for (const n of ['stdout.txt', 'stderr.txt']) fs.writeFileSync(path.join(dir, n), 'x');
  const e1 = capture(() => R.removeRunDir(ID1, d));
  L.push(`removeRunDir of a dir with known files: threw ${e1.threw || '-'} tree ${JSON.stringify(tree(s.runs))}`);
  fs.mkdirSync(dir, { mode: 0o700 });
  fs.writeFileSync(path.join(dir, 'foreign.txt'), 'x');
  const e2 = capture(() => R.removeRunDir(ID1, d));
  L.push(`removeRunDir with a foreign file: threw ${e2.threw} tree ${JSON.stringify(tree(s.runs))}`);
  rmTree(path.join(dir, 'foreign.txt'));
  rmTree(dir);
  const e3 = capture(() => R.removeRunDir(ID2, d));
  L.push(`removeRunDir of a missing dir: threw ${e3.threw}`);
  const e4 = capture(() => R.removeRunDir('../x', d));
  L.push(`removeRunDir of a bad id: threw ${e4.threw}`);
  fs.writeFileSync(path.join(s.runs, `${ID1}.cancel`), ID2);
  R.dropCancel(ID1, d);
  R.dropCancel(ID1, d);
  L.push(`dropCancel twice: ${JSON.stringify(tree(s.runs))}`);
});

sec('intent-seal.cjs removeTree (188): read-only tree, missing dir, non-directory refused', (L) => {
  const { removeTree } = loadPriv('intent-seal.cjs', ['removeTree']);
  const s = iscene('seal');
  // wave 7 driver adaptation: removeTree now takes the seal root; the scene dir is the root, so HOME must not live below it (a root above the fake HOME is protected)
  fs.mkdirSync(path.join(WORK, 'seal-home'), { recursive: true });
  process.env.HOME = path.join(WORK, 'seal-home');
  fs.mkdirSync(s.join('seal', 'a', 'b'), { recursive: true });
  fs.writeFileSync(s.join('seal', 'a', 'b', 'f'), 'x');
  fs.chmodSync(s.join('seal', 'a', 'b'), 0o500);
  fs.chmodSync(s.join('seal', 'a'), 0o500);
  fs.chmodSync(s.join('seal'), 0o500);
  removeTree(s.join('seal'), s.dir);
  L.push(`read-only tree removed: ${JSON.stringify(tree(s.dir))}`);
  removeTree(s.join('seal'), s.dir);
  L.push('missing: no throw');
  fs.writeFileSync(s.join('plain'), 'x');
  const r = capture(() => removeTree(s.join('plain'), s.dir));
  L.push(`a file: threw ${r.threw} kept ${fs.existsSync(s.join('plain'))}`);
  fs.mkdirSync(s.join('target'));
  fs.writeFileSync(s.join('target', 'precious'), 'x');
  fs.symlinkSync(s.join('target'), s.join('lnk'));
  const r2 = capture(() => removeTree(s.join('lnk'), s.dir));
  L.push(`a symlink to a dir: threw ${r2.threw} target kept ${fs.existsSync(s.join('target', 'precious'))}`);
});

sec('intent-tick.cjs markers: dropMarker (210), markerHolds (219), claimApply stale takeover (231)', (L) => {
  const T = loadPriv('intent-tick.cjs', ['dropMarker', 'markerHolds', 'claimApply', 'markerPath']);
  const s = iscene('tick');
  const d = { homedir: () => s.home, now: () => Date.now() };
  const sha = 'a'.repeat(64);
  const mp = (stem, kind) => path.join(s.runs, `${stem}.${kind}`);
  fs.writeFileSync(mp('n1', 'applied'), sha);
  L.push(`markerHolds with the right content: ${T.markerHolds(mp('n1', 'applied'), sha, d)} kept ${fs.existsSync(mp('n1', 'applied'))}`);
  fs.writeFileSync(mp('n1', 'applied'), 'other');
  L.push(`markerHolds with other content: ${T.markerHolds(mp('n1', 'applied'), sha, d)} kept ${fs.existsSync(mp('n1', 'applied'))}`);
  L.push(`markerHolds on a missing file: ${T.markerHolds(mp('n1', 'applied'), sha, d)}`);
  fs.writeFileSync(s.join('t'), sha);
  fs.symlinkSync(s.join('t'), mp('n2', 'applied'));
  L.push(`markerHolds on a link: ${T.markerHolds(mp('n2', 'applied'), sha, d)} link kept ${fs.existsSync(mp('n2', 'applied'))} target kept ${fs.existsSync(s.join('t'))}`);
  fs.writeFileSync(mp('n3', 'applying'), 'x');
  L.push(`claimApply with a fresh .applying: ${JSON.stringify(T.claimApply('n3', sha, d))}`);
  aged(mp('n3', 'applying'), 3600 * 1000);
  L.push(`claimApply over a stale .applying: ${JSON.stringify(T.claimApply('n3', sha, d))} kept ${fs.existsSync(mp('n3', 'applying'))}`);
  T.dropMarker('n3', 'applying', d);
  T.dropMarker('n3', 'applying', d);
  T.dropMarker('n1', 'applied', d);
  L.push(`dropMarker: ${JSON.stringify(tree(s.runs))}`);
});

sec('intent-worktree.cjs removeWorktreeAndBranch (git worktree remove --force, 244)', (L) => {
  const { removeWorktreeAndBranch } = loadPriv('intent-worktree.cjs', ['removeWorktreeAndBranch']);
  const s = iscene('iwt');
  const proj = s.join('proj');
  gitRepo(proj, [['a.txt', 'a\n']]);
  const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
  const d = { git: 'git' };
  const folder = s.join('a1-worktrees', 'wt1');
  run(proj, 'git', ['worktree', 'add', '-q', '-b', `intent/${ID1}`, folder, 'HEAD']);
  fs.writeFileSync(path.join(folder, 'dirty.txt'), 'uncommitted');
  const wl = () => run(proj, 'git', ['worktree', 'list', '--porcelain']).stdout.split('\n').filter((l) => l.startsWith('worktree ')).length;
  const br = () => run(proj, 'git', ['branch', '--list', 'intent/*']).stdout.trim();
  L.push(`before: worktrees ${wl()} branch ${JSON.stringify(br())} folder ${fs.existsSync(folder)}`);
  L.push(`remove a dirty worktree (--force): failed ${JSON.stringify(removeWorktreeAndBranch(proj, folder, ID1, gitEnv, d))} worktrees ${wl()} branch ${JSON.stringify(br())} folder ${fs.existsSync(folder)}`);
  L.push(`again (folder and branch gone): failed ${JSON.stringify(removeWorktreeAndBranch(proj, folder, ID1, gitEnv, d))}`);
  fs.mkdirSync(s.join('a1-worktrees', 'plain'), { recursive: true });
  fs.writeFileSync(s.join('a1-worktrees', 'plain', 'f'), 'x');
  L.push(`a folder git does not know: failed ${JSON.stringify(removeWorktreeAndBranch(proj, s.join('a1-worktrees', 'plain'), ID2, gitEnv, d))} folder kept ${fs.existsSync(s.join('a1-worktrees', 'plain', 'f'))}`);
});

sec('worktree.cjs cmdWorktreeExit (git worktree remove, 414): keep and discard remove the folder, handoff keeps it', (L) => {
  const W = mod('worktree.cjs');
  const s = iscene('wt');
  const proj = s.join('proj');
  gitRepo(proj, [['a.txt', 'a\n']]);
  const prep = (slug) => {
    const r = capture(() => W.cmdWorktreePrepare([proj, slug]));
    const out = r.value && typeof r.value === 'object' && r.value.id ? r.value : null;
    if (!out) throw new Error(`prepare failed: ${JSON.stringify(r)}`);
    run(proj, 'git', ['worktree', 'add', '-q', '-b', out.branch, out.worktree_path, out.base_branch]);
    return out;
  };
  const trim = (v) => (v && typeof v === 'object' ? JSON.stringify({ id: v.id && String(v.id).replace(/^\d+-\d+-/, '<stamp>-'), exit_mode: v.exit_mode, status: v.status, removed: v.removed, branch_kept: v.branch_kept }) : String(v));
  const one = prep('char-keep');
  L.push(`prepared: folder ${path.relative(s.dir, one.worktree_path)} exists ${fs.existsSync(one.worktree_path)}`);
  let r = capture(() => W.cmdWorktreeExit([one.id, '--mode', 'keep']));
  L.push(`exit keep: ${trim(r.value)} exit ${r.exit} stderr ${JSON.stringify(r.stderr)} folder ${fs.existsSync(one.worktree_path)} branch ${JSON.stringify(run(proj, 'git', ['branch', '--list', 'feature/char-keep']).stdout.trim())}`);
  const two = prep('char-discard');
  fs.writeFileSync(path.join(two.worktree_path, 'dirty.txt'), 'uncommitted');
  r = capture(() => W.cmdWorktreeExit([two.id, '--mode', 'discard']));
  L.push(`exit discard of a dirty worktree (no --force-discard): exit ${r.exit} stderr ${JSON.stringify(r.stderr.replace(/\S*a1-worktrees\S*/g, '<path>'))} folder ${fs.existsSync(two.worktree_path)}`);
  rmTree(path.join(two.worktree_path, 'dirty.txt'));
  r = capture(() => W.cmdWorktreeExit([two.id, '--mode', 'discard']));
  L.push(`exit discard of a clean worktree: ${trim(r.value)} exit ${r.exit} folder ${fs.existsSync(two.worktree_path)} branch ${JSON.stringify(run(proj, 'git', ['branch', '--list', 'feature/char-discard']).stdout.trim())}`);
  const three = prep('char-handoff');
  r = capture(() => W.cmdWorktreeExit([three.id, '--mode', 'handoff']));
  L.push(`exit handoff: ${trim(r.value)} folder kept ${fs.existsSync(three.worktree_path)}`);
  const four = prep('char-gone');
  rmTree(four.worktree_path);
  r = capture(() => W.cmdWorktreeExit([four.id, '--mode', 'keep']));
  L.push(`exit keep with the folder already gone: ${trim(r.value)} exit ${r.exit}`);
});

// ---- wave 7: the guard refuses a target outside the named root (spec 046 FR-009; each site: wrong or foreign target -> FAIL line, nothing deleted) ----
{
  const GUARD_MARK = 'E_RM_GUARD';
  const refused = (r) => typeof r.threw === 'string' && r.threw.includes(GUARD_MARK) && /FAIL rm-guard:.* reason=target-outside-root /.test(r.stderr); // the reason matters: a root-protected refusal must not pass for it
  const stubGit = (dir, log, exitCode) => {
    const f = path.join(dir, 'git-stub.sh');
    fs.writeFileSync(f, `#!/bin/sh\necho "$@" >> '${log}'\nexit ${exitCode}\n`, { mode: 0o755 });
    return f;
  };
  const logText = (log) => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '');
  const canaryAt = (file) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'canary'); return file; };

  // intent-worktree.cjs 244: a folder outside <projects>/a1-worktrees never reaches git
  {
    const { removeWorktreeAndBranch } = loadPriv('intent-worktree.cjs', ['removeWorktreeAndBranch']);
    const s = iscene('g-iwt');
    const proj = s.join('proj');
    fs.mkdirSync(proj);
    const log = s.join('git.log');
    const d = { git: stubGit(s.dir, log, 1) };
    const inRoot = s.join('a1-worktrees', 'ok');
    fs.mkdirSync(inRoot, { recursive: true });
    const r0 = capture(() => removeWorktreeAndBranch(proj, inRoot, ID1, process.env, d));
    check('wave7 intent-worktree: an in-root folder reaches git worktree remove --force (stub control)', /worktree remove --force /.test(logText(log)) && !r0.threw, logText(log));
    fs.writeFileSync(log, '');
    const outside = canaryAt(s.join('elsewhere', 'wt', 'canary.txt'));
    const r = capture(() => removeWorktreeAndBranch(proj, path.dirname(outside), ID1, process.env, d));
    check('wave7 intent-worktree: a folder outside the worktrees root records no git worktree call', !/worktree remove/.test(logText(log)), logText(log));
    check('wave7 intent-worktree: the refusal is reported as a failed step with the FAIL line', Array.isArray(r.value) && r.value.includes('worktree_remove') && /FAIL rm-guard:/.test(r.stderr), JSON.stringify(r));
    check('wave7 intent-worktree: the outside folder is untouched', fs.existsSync(outside));
    const fake = path.join(s.dir, 'a1-worktrees-lookalike', 'x');
    canaryAt(path.join(fake, 'c'));
    fs.writeFileSync(log, '');
    capture(() => removeWorktreeAndBranch(proj, fake, ID1, process.env, d));
    check('wave7 intent-worktree: a sibling folder with a similar name is refused too', !/worktree remove/.test(logText(log)), logText(log));
  }

  // worktree.cjs 414: a registry entry whose worktree_path lies outside <repo parent>/a1-worktrees never reaches git
  {
    const W = mod('worktree.cjs');
    const s = iscene('g-wt');
    const proj = s.join('proj');
    gitRepo(proj, [['a.txt', 'a\n']]);
    const prep = (slug) => {
      const r = capture(() => W.cmdWorktreePrepare([proj, slug]));
      if (!(r.value && r.value.id)) throw new Error(`prepare failed: ${JSON.stringify(r)}`);
      return r.value;
    };
    const ok = prep('g-ok');
    const bad = prep('g-bad');
    const regFile = path.join(s.home, '.a1-worktrees-registry.json');
    const reg = JSON.parse(fs.readFileSync(regFile, 'utf8'));
    const outsideCanary = canaryAt(s.join('elsewhere', 'wt', 'canary.txt'));
    fs.writeFileSync(regFile, JSON.stringify({ ...reg, worktrees: reg.worktrees.map((w) => (w.id === bad.id ? { ...w, worktree_path: path.dirname(outsideCanary) } : w)) }));
    fs.mkdirSync(ok.worktree_path, { recursive: true });
    const log = s.join('git.log');
    const bin = s.join('bin');
    fs.mkdirSync(bin);
    fs.renameSync(stubGit(s.dir, log, 0), path.join(bin, 'git'));
    const savedPath = process.env.PATH;
    process.env.PATH = `${bin}:${savedPath}`;
    try {
      const r0 = capture(() => W.cmdWorktreeExit([ok.id, '--mode', 'keep']));
      check('wave7 worktree: an in-root worktree_path reaches git worktree remove (stub control)', /worktree remove /.test(logText(log)) && r0.exit === null, JSON.stringify(r0));
      fs.writeFileSync(log, '');
      const r = capture(() => W.cmdWorktreeExit([bad.id, '--mode', 'keep']));
      check('wave7 worktree: a worktree_path outside the worktrees root exits non-zero', r.exit === 1, JSON.stringify(r));
      check('wave7 worktree: the refusal prints the FAIL line', /FAIL rm-guard:/.test(r.stderr), r.stderr);
      check('wave7 worktree: no git worktree call was made', !/worktree remove/.test(logText(log)), logText(log));
      check('wave7 worktree: the outside folder is untouched', fs.existsSync(outsideCanary));
    } finally {
      process.env.PATH = savedPath;
    }
  }

  // intent-tick.cjs 210, 219, 231: a runs dir that is a link to an outside dir is refused (root is ~/.a1-intents)
  {
    const T = loadPriv('intent-tick.cjs', ['dropMarker', 'markerHolds', 'claimApply']);
    const s = scene('g-tick');
    const home = s.join('home');
    fs.mkdirSync(path.join(home, '.a1-intents'), { recursive: true, mode: 0o700 });
    const outRuns = s.join('outside-runs');
    fs.mkdirSync(outRuns);
    fs.symlinkSync(outRuns, path.join(home, '.a1-intents', 'runs'));
    const d = { homedir: () => home, now: () => Date.now() };
    const sha = 'a'.repeat(64);
    const c1 = canaryAt(path.join(outRuns, 'n1.applying'));
    const r1 = capture(() => T.dropMarker('n1', 'applying', d));
    check('wave7 intent-tick dropMarker: a runs link to an outside dir is refused', refused(r1), JSON.stringify(r1));
    check('wave7 intent-tick dropMarker: the outside canary stays', fs.existsSync(c1));
    const c2 = canaryAt(path.join(outRuns, 'n2.applied'));
    const r2 = capture(() => T.markerHolds(path.join(home, '.a1-intents', 'runs', 'n2.applied'), sha, d));
    check('wave7 intent-tick markerHolds: refused, canary stays', refused(r2) && fs.existsSync(c2), JSON.stringify(r2));
    const c3 = canaryAt(path.join(outRuns, 'n3.applying'));
    aged(c3, 3600 * 1000);
    const r3 = capture(() => T.claimApply('n3', sha, d));
    check('wave7 intent-tick claimApply: the stale takeover is refused, canary stays', refused(r3) && fs.existsSync(c3), JSON.stringify(r3));
  }

  // intent-run.cjs 171, 301: a run dir or runs dir that is a link to an outside dir is refused
  {
    const R = loadPriv('intent-run.cjs', ['removeRunDir', 'dropCancel']);
    const s = iscene('g-run');
    const d = { homedir: () => s.home };
    const outDir = s.join('outside-run');
    const c1 = canaryAt(path.join(outDir, 'stdout.txt'));
    fs.symlinkSync(outDir, path.join(s.runs, ID1));
    const r1 = capture(() => R.removeRunDir(ID1, d));
    check('wave7 intent-run removeRunDir: a run dir link to an outside dir is refused', refused(r1), JSON.stringify(r1));
    check('wave7 intent-run removeRunDir: the outside file stays', fs.existsSync(c1));
    const s2 = scene('g-run2');
    const home2 = s2.join('home');
    fs.mkdirSync(path.join(home2, '.a1-intents'), { recursive: true, mode: 0o700 });
    const outRuns = s2.join('outside-runs');
    const c2 = canaryAt(path.join(outRuns, `${ID1}.cancel`));
    fs.symlinkSync(outRuns, path.join(home2, '.a1-intents', 'runs'));
    const r2 = capture(() => R.dropCancel(ID1, { homedir: () => home2 }));
    check('wave7 intent-run dropCancel: a runs link to an outside dir is refused, canary stays', refused(r2) && fs.existsSync(c2), JSON.stringify(r2));
  }

  // review round 1 (F3): ~/.a1-intents/runs absent (never created): nothing to delete, no guard refusal (rule M4)
  {
    const R = loadPriv('intent-run.cjs', ['removeRunDir']);
    const s = scene('g-run3');
    const home3 = s.join('home');
    fs.mkdirSync(path.join(home3, '.a1-intents'), { recursive: true, mode: 0o700 });
    const r3 = capture(() => R.removeRunDir(ID1, { homedir: () => home3 }));
    check('review1 intent-run removeRunDir with the runs root absent: no guard refusal', !/E_RM_GUARD/.test(r3.threw || '') && !/FAIL rm-guard/.test(r3.stderr), JSON.stringify(r3));
    check('review1 intent-run removeRunDir with the runs root absent: the runs root is not created', !fs.existsSync(path.join(home3, '.a1-intents', 'runs')));
  }

  // intent-seal.cjs 188: a directory outside the seal root is refused
  {
    const { removeTree } = loadPriv('intent-seal.cjs', ['removeTree']);
    const s = iscene('g-seal');
    process.env.HOME = path.join(WORK, 'seal-home'); // not below the scene dir: a root above the fake HOME would be refused for another reason
    const root = s.join('sealroot');
    fs.mkdirSync(root);
    const c = canaryAt(s.join('outside-seal', 'f'));
    const r = capture(() => removeTree(s.join('outside-seal'), root));
    check('wave7 intent-seal removeTree: a directory outside the seal root is refused', refused(r), JSON.stringify(r));
    check('wave7 intent-seal removeTree: the outside file stays', fs.existsSync(c));
    canaryAt(path.join(root, 'in', 'f'));
    const r2 = capture(() => removeTree(path.join(root, 'in'), root));
    check('wave7 intent-seal removeTree: a directory below the seal root goes', !r2.threw && !fs.existsSync(path.join(root, 'in')), JSON.stringify(r2));
  }

  // intent-approve.cjs 124, 298, 302, 303: the source to drop lies outside the vault intent dir
  {
    const { publishNoClobber, lifecycleDeps } = loadPriv('intent-approve.cjs', ['publishNoClobber', 'lifecycleDeps']);
    const s = iscene('g-approve');
    const vault = s.join('vault');
    process.env.A1_VAULT_ROOT = vault;
    fs.mkdirSync(path.join(vault, 'intent', 'queued'), { recursive: true });
    const dest = path.join(vault, 'intent', 'queued', 'a.md');
    const c = canaryAt(s.join('outside', 'a.md'));
    const r = capture(() => publishNoClobber('x', c, dest, lifecycleDeps({ link: fs.linkSync })));
    check('wave7 intent-approve publishNoClobber: a source outside the vault intent dir is refused', refused(r), JSON.stringify(r));
    check('wave7 intent-approve publishNoClobber: the outside source stays', fs.existsSync(c));
    delete process.env.A1_VAULT_ROOT;
  }

  // intent-agent.cjs 382: a plist file outside ~/Library/LaunchAgents leaves its tmp file in place (refused)
  {
    const A = loadPriv('intent-agent.cjs', ['installNew']);
    const s = iscene('g-agent');
    fs.mkdirSync(path.join(s.home, 'Library', 'LaunchAgents'), { recursive: true });
    const outside = s.join('outside');
    const file = path.join(outside, 'x.plist');
    const d = { uid: 501, launchctl: 'launchctl', exec: () => ({ status: 0, stderr: '' }), homedir: () => s.home };
    const r = capture(() => A.installNew(d, file, 'v1'));
    check('wave7 intent-agent installNew: a plist outside LaunchAgents is refused', refused(r), JSON.stringify(r));
    check('wave7 intent-agent installNew: nothing outside was deleted (the tmp file is still there)', fs.readdirSync(outside).some((n) => n.includes('.tmp.')), JSON.stringify(fs.readdirSync(outside)));
  }
}

finish();
