'use strict';

// rm-guard.cjs: the deletion guard for shipped code (spec 046 Wave 1). Every hostile case runs in a CHILD node process
// on a scene below the suite work dir: HOME, TMPDIR and the account database home (an os.userInfo stub preload) all point
// into the scene, and the root dummy (lib/fs-root-dummy.cjs) logs and skips any delete of "/". No case targets a real path.
// Expectations are literals; the only thing computed from the module is its answer.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { check, eq, done } = require('../lib.cjs');

const LIB_DIR = process.argv[2];
const work = fs.realpathSync(process.argv[3]);
const GUARD_FILE = path.join(LIB_DIR, 'rm-guard.cjs');
const DUMMY = path.join(__dirname, '..', '..', 'lib', 'fs-root-dummy.cjs');
const NODE = process.execPath;

// ---- child side: the stub preload (account database home from FAKE_PW_HOME) and the driver --------------------------------
const STUB = path.join(work, 'rg-stub.cjs');
fs.writeFileSync(STUB, [
  "const os = require('os');",
  'const real = os.userInfo;',
  'os.userInfo = (o) => ({ ...real.call(os, o), homedir: process.env.FAKE_PW_HOME });',
  '',
].join('\n'));

const DRIVER = path.join(work, 'rg-driver.cjs');
fs.writeFileSync(DRIVER, [
  "const guard = require(process.argv[2] + '/rm-guard.cjs');",
  "const spec = JSON.parse(process.argv[3], (k, v) => (v && v.__undef ? undefined : v));",
  'let out;',
  'try {',
  '  const r = guard[spec.fn](...spec.args);',
  "  out = { ok: true, ret: r === undefined ? null : r };",
  '} catch (e) {',
  '  out = { ok: false, name: e.name, code: e.code, reason: e.reason, target: e.target, roots: e.roots, isGuardErr: e instanceof guard.RmGuardError, msg: e.message };',
  '}',
  "process.stdout.write('\\n@@' + JSON.stringify(out) + '\\n');",
  '',
].join('\n'));

// ---- scene ---------------------------------------------------------------------------------------------------------------
const UNDEF = { __undef: true };

function scene(label) {
  const S = fs.realpathSync(fs.mkdtempSync(path.join(work, `rg-${label}-`)));
  const dir = (...p) => { const d = path.join(S, ...p); fs.mkdirSync(d, { recursive: true }); return d; };
  const put = (d, name, text) => { const f = path.join(d, name); fs.writeFileSync(f, text === undefined ? 'keep\n' : text); return f; };
  const s = { S, dir, put, canaries: [] };
  s.acct = dir('acct');          // the account database home (stubbed)
  s.home = dir('home');          // $HOME
  s.tmp = dir('tmp');            // TMPDIR
  s.root = dir('root');          // the allowed root of the call site
  s.outside = dir('outside');
  s.evil = dir('root-evil');     // sibling sharing the root's name as a prefix
  s.ctl = dir('root', 'ctl');    // the in-root control target
  put(s.ctl, 'file');
  put(s.root, 'sibling-in-root');
  s.rmlog = path.join(S, 'rm.log');
  fs.writeFileSync(s.rmlog, '');
  for (const d of [s.acct, s.home, s.tmp, s.outside, s.evil, S]) s.canaries.push(put(d, 'canary'));
  put(s.outside, 'sub-keep');
  return s;
}

function call(s, fn, args, over) {
  const o = over || {};
  const env = { PATH: process.env.PATH, HOME: o.home || s.home, TMPDIR: o.tmp || s.tmp, FAKE_PW_HOME: o.acct || s.acct, RM_LOG: s.rmlog };
  const r = spawnSync(NODE, ['--require', DUMMY, '--require', STUB, DRIVER, LIB_DIR, JSON.stringify({ fn, args })], { cwd: o.cwd || s.root, env, encoding: 'utf8' });
  const line = r.stdout.split('\n').filter((l) => l.startsWith('@@')).pop();
  const out = line ? JSON.parse(line.slice(2)) : { crash: true };
  return { ...out, stderr: r.stderr, status: r.status };
}

const alive = (list) => list.filter((f) => !fs.existsSync(f));      // -> the canaries that are gone
const present = (p) => { try { fs.lstatSync(p); return true; } catch (_e) { return false; } };
const attempts = (s) => fs.readFileSync(s.rmlog, 'utf8').split('\n').filter(Boolean).length;
const failLines = (r) => r.stderr.split('\n').filter((l) => l !== '');

function refused(name, s, r, reason) {
  check(`${name}: refused (${reason})`, r.ok === false && r.code === 'E_RM_GUARD' && r.reason === reason && r.isGuardErr === true, JSON.stringify({ ok: r.ok, code: r.code, reason: r.reason, crash: r.crash, err: r.stderr.slice(0, 200) }));
  const lines = failLines(r);
  check(`${name}: exactly one FAIL rm-guard line`, lines.length === 1 && lines[0].startsWith('FAIL rm-guard: ') && lines[0].includes(`reason=${reason}`), JSON.stringify(lines));
  eq(`${name}: canaries intact`, alive(s.canaries), []);
  check(`${name}: control intact`, present(path.join(s.ctl, 'file')));
  eq(`${name}: root dummy saw no delete of /`, attempts(s), 0);
}

function removed(name, s, r) {
  check(`${name}: call ok`, r.ok === true && r.status === 0, JSON.stringify({ ok: r.ok, code: r.code, reason: r.reason, msg: r.msg, err: r.stderr.slice(0, 200) }));
  eq(`${name}: no stderr`, failLines(r), []);
  eq(`${name}: canaries intact`, alive(s.canaries), []);
}

function main() {
  let guard;
  try { guard = require(GUARD_FILE); } catch (e) {
    check('G0 rm-guard.cjs loads', false, e.message);
    return;
  }

  // G1 - exports and the class.
  {
    const names = ['assertRemovable', 'rmTree', 'rmFile', 'rmDir', 'RmGuardError', 'gitRemovalArgv', 'lexists', 'nearestExistingAncestor', 'insideLexically'];
    for (const n of names) check(`G1 export ${n}`, typeof guard[n] === 'function', typeof guard[n]);
    const e = new guard.RmGuardError('x', 'reason-x', '/t', ['/r']);
    check('G1 RmGuardError code', e.code === 'E_RM_GUARD' && e.name === 'RmGuardError' && e instanceof Error, `${e.code} ${e.name}`);
  }

  // G2 - PD-1: fs-safe re-exports the SAME helper functions (one implementation, no second copy).
  {
    const fsSafe = require(path.join(LIB_DIR, 'fs-safe.cjs'));
    check('G2 fs-safe exports insideLexically', typeof fsSafe.insideLexically === 'function');
    check('G2 insideLexically is the guard function', fsSafe.insideLexically === guard.insideLexically);
    check('G2 nearestExistingAncestor is the guard function', fsSafe.nearestExistingAncestor === guard.nearestExistingAncestor);
    eq('G2 insideLexically root itself', guard.insideLexically('/a/b', '/a/b'), true);
    eq('G2 insideLexically prefix sibling', guard.insideLexically('/a/b-evil', '/a/b'), false);
  }

  // G3 - require time: only node core, no file system or process work (a spy preload counts what happens while the module loads).
  {
    const spy = path.join(work, 'rg-spy.cjs');
    fs.writeFileSync(spy, [
      "const fs = require('fs'); const os = require('os'); const cp = require('child_process'); const Module = require('module'); const path = require('path');",
      'const target = process.argv[2]; const io = []; const reqs = [];',
      'let armed = false;',
      "const underLoader = (a) => typeof a === 'string' && (a === target || target.startsWith(a + path.sep));",
      "for (const [mod, label] of [[fs, 'fs'], [os, 'os'], [cp, 'child_process']]) {",
      "  for (const k of Object.keys(mod)) { if (typeof mod[k] !== 'function') continue; const orig = mod[k];",
      '    mod[k] = function (...a) { if (armed && !(label === \'fs\' && underLoader(a[0]))) io.push(label + \'.\' + k); return orig.apply(this, a); }; }',
      '}',
      'const load = Module._load;',
      'Module._load = function (request, parent, ...rest) { if (armed && parent && parent.filename === target) reqs.push(request); return load.call(this, request, parent, ...rest); };',
      'armed = true; require(target); armed = false;',
      "process.stdout.write('\\n@@' + JSON.stringify({ io, reqs }) + '\\n');",
      '',
    ].join('\n'));
    const r = spawnSync(NODE, [spy, GUARD_FILE], { encoding: 'utf8', env: { PATH: process.env.PATH } });
    const line = r.stdout.split('\n').filter((l) => l.startsWith('@@')).pop();
    const out = line ? JSON.parse(line.slice(2)) : { io: ['spy crashed: ' + r.stderr.slice(0, 200)], reqs: [] };
    eq('G3 no I/O at require time', out.io, []);
    const core = new Set(['fs', 'path', 'os', 'node:fs', 'node:path', 'node:os']);
    eq('G3 requires only node core fs/path/os', out.reqs.filter((q) => !core.has(q)), []);
    check('G3 the spy saw the requires', out.reqs.length >= 3, JSON.stringify(out.reqs));
  }

  // R - roots: every bad root makes the call throw before any deletion (target is a valid in-root control).
  {
    const s = scene('roots');
    const hp = s.dir('hp', 'home');           // $HOME NOT below TMPDIR: its ancestors stay protected
    const hpRoot = path.join(s.S, 'hp');
    s.canaries.push(s.put(hpRoot, 'canary'));
    const file = s.put(s.S, 'rootfile');
    const rl = path.join(s.S, 'rootlink');
    fs.symlinkSync(s.home, rl);
    const rows = [
      ['empty-list', [], 'roots-empty'],
      ['missing-list', UNDEF, 'roots-empty'],
      ['not-array', s.root, 'roots-not-array'],
      ['empty-root', [''], 'root-empty'],          // a root computed from an empty env var
      ['not-string', [5], 'root-not-string'],
      ['relative', ['root'], 'root-not-absolute'],
      ['win-path', ['C:\\x'], 'root-not-absolute'],
      ['nul-root', [s.root + '\u0000x'], 'root-nul'],
      ['missing-root', [path.join(s.S, 'nope')], 'root-missing'],
      ['file-root', [file], 'root-not-dir'],
      ['slash', ['/'], 'root-protected'],
      ['/home', ['/home'], 'root-protected'],
      ['/Users', ['/Users'], 'root-protected'],
      ['/root', ['/root'], 'root-protected'],
      ['real-home', [s.acct], 'root-protected'],
      ['ancestor-of-real-home', [s.S], 'root-protected'],
      ['HOME-itself', [s.home], 'root-protected'],
      ['one-bad-among-good', [s.root, ''], 'root-empty'],
      ['root-symlink-to-HOME', [rl], 'root-protected'],
    ];
    for (const [n, roots, reason] of rows) {
      refused(`R ${n}`, s, call(s, 'rmTree', [path.join(s.ctl, 'file'), { roots, force: true }]), reason);
    }
    // $HOME outside TMPDIR: its ancestor is protected too (the tmp.sh exception needs HOME below TMPDIR).
    const r = call(s, 'rmTree', [path.join(hpRoot, 'x'), { roots: [hpRoot], force: true }], { home: hp });
    refused('R ancestor-of-HOME-outside-tmp', s, r, 'root-protected');
    check('R hp canary intact', fs.existsSync(path.join(hpRoot, 'canary')));
  }

  // F - fake $HOME below TMPDIR (what bin/run-suites.sh does): tmp-rooted calls work, the account-database home is still protected.
  {
    const s = scene('fakehome');
    const w1 = s.dir('tmp', 'w1');
    const fhome = s.dir('tmp', 'w1', 'home');
    for (const d of [path.join('tmp', 'a1-x'), path.join('tmp', 'w1', 'a1-y'), path.join('tmp', 'a1-z')]) s.put(s.dir(d), 'victim');
    const over = { home: fhome };
    const rA = call(s, 'rmTree', [path.join(s.tmp, 'a1-x'), { roots: [s.tmp], prefix: 'a1-' }], over);
    removed('F fake-home-under-tmp: root = tmpdir', s, rA);
    check('F a1-x is gone', !present(path.join(s.tmp, 'a1-x')));
    const rB = call(s, 'rmTree', [path.join(w1, 'a1-y'), { roots: [w1], prefix: 'a1-' }], over);
    removed('F fake-home-under-tmp: root = ancestor of HOME below tmp', s, rB);
    check('F a1-y is gone', !present(path.join(w1, 'a1-y')));
    check('F fake home survives', present(fhome));
    refused('F root = ancestor of the account home', s, call(s, 'rmTree', [path.join(s.tmp, 'a1-z'), { roots: [s.S] }], over), 'root-protected');
    check('F a1-z survives', present(path.join(s.tmp, 'a1-z', 'victim')));
    refused('F root = the account home (HOME is a different dir)', s, call(s, 'rmTree', [path.join(s.tmp, 'a1-z'), { roots: [s.acct] }], over), 'root-protected');
    refused('F root = $HOME itself, below tmp', s, call(s, 'rmTree', [path.join(s.tmp, 'a1-z'), { roots: [fhome] }], over), 'root-protected');
    refused('F target = $HOME itself', s, call(s, 'rmTree', [fhome, { roots: [s.tmp] }], over), 'target-protected');
    check('F fake home still there', present(fhome));
  }

  // T - target strings (root = s.root): every hostile target deletes nothing, canaries and control survive.
  {
    const s = scene('targets');
    const r2 = s.dir('r2', 'root');
    s.canaries.push(s.put(path.join(s.S, 'r2'), 'canary'));
    const lnk = path.join(s.root, 'link');
    fs.symlinkSync(s.outside, lnk);
    fs.mkdirSync(path.join(s.outside, 'sub'));
    s.canaries.push(s.put(path.join(s.outside, 'sub'), 'canary'));
    const dang = path.join(s.root, 'dang');
    fs.symlinkSync(path.join(s.S, 'nowhere'), dang);
    const R = s.root;
    const rows = [
      ['empty', '', 'target-empty'],
      ['number', 5, 'target-not-string'],
      ['null', null, 'target-not-string'],
      ['undefined', UNDEF, 'target-not-string'],
      ['object', {}, 'target-not-string'],
      ['relative', 'ctl', 'target-relative'],
      ['relative-up', 'ctl/../..', 'target-relative'],
      ['win-path', 'C:\\x\\y', 'target-relative'],
      ['newline-relative', 'x\ny', 'target-relative'],
      ['nul', `${R}/ctl\u0000x`, 'target-nul'],
      ['dotdot', `${R}/ctl/../../outside`, 'target-dotdot'],
      ['slash', '/', 'target-protected'],
      ['double-slash', '//', 'target-protected'],
      ['slash-dot', '/.', 'target-protected'],
      ['real-home', s.acct, 'target-protected'],
      ['ancestor-of-real-home', s.S, 'target-protected'],
      ['HOME', s.home, 'target-protected'],
      ['root-itself', R, 'target-is-root'],
      ['root-slash', `${R}/`, 'target-is-root'],
      ['root-dot', `${R}/.`, 'target-is-root'],
      ['outside-sibling', s.outside, 'target-outside-root'],
      ['prefix-sibling', s.evil, 'target-outside-root'],
      ['symlinked-ancestor-out', `${R}/link/sub`, 'target-outside-root'],
      ['dangling-ancestor', `${R}/dang/x`, 'ancestor-unresolvable'],
    ];
    for (const [n, t, reason] of rows) refused(`T ${n}`, s, call(s, 'rmTree', [t, { roots: [R], force: true }]), reason);
    refused('T parent-of-root', s, call(s, 'rmTree', [path.join(s.S, 'r2'), { roots: [r2], force: true }]), 'target-ancestor-of-root');
    check('T outside sub canary intact', fs.existsSync(path.join(s.outside, 'sub', 'canary')));
    // the stderr line names target, reason and roots; a newline in the target stays one line
    const r = call(s, 'rmTree', ['x\ny', { roots: [R, s.tmp] }]);
    const line = failLines(r)[0] || '';
    check('T line names target', line.includes('target=') && line.includes('x') && line.includes('y'), line);
    check('T line names the roots', line.includes(`roots=${R},${s.tmp}`), line);
    eq('T newline target keeps one line', failLines(r).length, 1);
    check('T error carries target and roots', r.target === 'x\ny' && JSON.stringify(r.roots) === JSON.stringify([R, s.tmp]), JSON.stringify([r.target, r.roots]));
  }

  // S - symlinks: removed as a link, never followed.
  {
    const s = scene('symlink');
    const lnk = path.join(s.root, 'link');
    fs.symlinkSync(s.outside, lnk);
    const r = call(s, 'rmTree', [lnk, { roots: [s.root], force: true }]);   // red-making defect: rmTree follows the link
    removed('S symlink-out', s, r);
    check('S the link is gone', !present(lnk));
    check('S the outside dir and its content survive', fs.existsSync(path.join(s.outside, 'sub-keep')));
    const fl = path.join(s.root, 'filelink');
    fs.symlinkSync(path.join(s.outside, 'sub-keep'), fl);
    removed('S symlink to a file', s, call(s, 'rmTree', [fl, { roots: [s.root], force: true }]));
    check('S file link gone, file kept', !present(fl) && fs.existsSync(path.join(s.outside, 'sub-keep')));
    // a link inside a tree is not followed either
    fs.symlinkSync(s.outside, path.join(s.ctl, 'inner-link'));
    removed('S tree with an inner link', s, call(s, 'rmTree', [s.ctl, { roots: [s.root] }]));
    check('S tree gone, outside kept', !present(s.ctl) && fs.existsSync(path.join(s.outside, 'sub-keep')));
    // root symlink: the real dir behind the link is the root
    const real = s.dir('realroot');
    s.dir('realroot', 'ctl2');
    const lroot = path.join(s.S, 'lroot');
    fs.symlinkSync(real, lroot);
    removed('S root is a symlink to a good dir', s, call(s, 'rmTree', [path.join(lroot, 'ctl2'), { roots: [lroot] }]));
    check('S real/ctl2 is gone', !present(path.join(real, 'ctl2')));
  }

  // P - in-root parity: same result as the raw delete, including ENOENT and options.
  {
    const s = scene('parity');
    removed('P tree', s, call(s, 'rmTree', [s.ctl, { roots: [s.root] }]));
    check('P tree gone, sibling kept', !present(s.ctl) && present(path.join(s.root, 'sibling-in-root')));
    removed('P single file', s, call(s, 'rmTree', [path.join(s.root, 'sibling-in-root'), { roots: [s.root] }]));
    check('P file gone', !present(path.join(s.root, 'sibling-in-root')));
    const miss = path.join(s.root, 'missing', 'deep');
    removed('P missing + force is a no-op', s, call(s, 'rmTree', [miss, { roots: [s.root], force: true }]));
    const e = call(s, 'rmTree', [miss, { roots: [s.root] }]);
    check('P missing without force: ENOENT like the raw call', e.ok === false && e.code === 'ENOENT' && e.isGuardErr === false, JSON.stringify([e.ok, e.code]));
    eq('P missing without force: no FAIL line', failLines(e), []);
    const deep = s.dir('root', 'a1-keep', 'deep', 'er');
    s.put(deep, 'f');
    const e2 = call(s, 'rmTree', [path.join(s.root, 'a1-keep', 'deep'), { roots: [s.root], prefix: 'a1-' }]);
    removed('P deep target, first segment matches the prefix', s, e2);
  }

  // X - tmp root: tmpdir itself is never a target, only a prefixed child.
  {
    const s = scene('tmproot');
    s.dir('tmp', 'other');
    s.dir('tmp', 'a1-ok', 'sub');
    refused('X tmpdir itself', s, call(s, 'rmTree', [s.tmp, { roots: [s.tmp], prefix: 'a1-' }]), 'target-is-root');
    refused('X child without the prefix', s, call(s, 'rmTree', [path.join(s.tmp, 'other'), { roots: [s.tmp], prefix: 'a1-' }]), 'prefix-mismatch');
    refused('X prefix with a slash', s, call(s, 'rmTree', [path.join(s.tmp, 'a1-ok'), { roots: [s.tmp], prefix: 'a1-/x' }]), 'bad-prefix');
    refused('X prefix not a string', s, call(s, 'rmTree', [path.join(s.tmp, 'a1-ok'), { roots: [s.tmp], prefix: 5 }]), 'bad-prefix');
    removed('X prefixed child', s, call(s, 'rmTree', [path.join(s.tmp, 'a1-ok'), { roots: [s.tmp], prefix: 'a1-' }]));
    check('X a1-ok gone, other kept', !present(path.join(s.tmp, 'a1-ok')) && present(path.join(s.tmp, 'other')));
  }

  // Y - roots given with a trailing slash or dot are normalized.
  {
    const s = scene('norm');
    removed('Y root with trailing slash', s, call(s, 'rmTree', [s.ctl, { roots: [`${s.root}/`] }]));
    check('Y ctl gone', !present(s.ctl));
    const s2 = scene('norm2');
    removed('Y root with /.', s2, call(s2, 'rmTree', [s2.ctl, { roots: [`${s2.root}/.`] }]));
    check('Y ctl2 gone', !present(s2.ctl));
  }

  // F2 - rmFile (P2): a file, never a directory; the roots checks still run.
  {
    const s = scene('file');
    const f = path.join(s.root, 'one.txt');
    s.put(s.root, 'one.txt');
    removed('F2 file in root', s, call(s, 'rmFile', [f, { roots: [s.root] }]));
    check('F2 file gone', !present(f));
    refused('F2 a directory', s, call(s, 'rmFile', [s.ctl, { roots: [s.root] }]), 'is-directory');
    const lnk = path.join(s.root, 'dlink');
    fs.symlinkSync(s.outside, lnk);
    removed('F2 link to a directory is removed as a link', s, call(s, 'rmFile', [lnk, { roots: [s.root] }]));
    check('F2 link gone, outside kept', !present(lnk) && fs.existsSync(path.join(s.outside, 'sub-keep')));
    removed('F2 missing + force', s, call(s, 'rmFile', [path.join(s.root, 'nope'), { roots: [s.root], force: true }]));
    const e = call(s, 'rmFile', [path.join(s.root, 'nope'), { roots: [s.root] }]);
    check('F2 missing without force: ENOENT', e.ok === false && e.code === 'ENOENT' && e.isGuardErr === false, JSON.stringify([e.ok, e.code]));
    refused('F2 outside the root', s, call(s, 'rmFile', [path.join(s.outside, 'sub-keep'), { roots: [s.root] }]), 'target-outside-root');
    refused('F2 relative', s, call(s, 'rmFile', ['one.txt', { roots: [s.root] }]), 'target-relative');
    refused('F2 empty', s, call(s, 'rmFile', ['', { roots: [s.root] }]), 'target-empty');
    refused('F2 the root itself', s, call(s, 'rmFile', [s.root, { roots: [s.root] }]), 'target-is-root');
    refused('F2 root checks still run: "/"', s, call(s, 'rmFile', [path.join(s.ctl, 'file'), { roots: ['/'] }]), 'root-protected');
    refused('F2 root checks still run: real home', s, call(s, 'rmFile', [path.join(s.ctl, 'file'), { roots: [s.acct] }]), 'root-protected');
    const lnk2 = path.join(s.root, 'dlink2');
    fs.symlinkSync(s.outside, lnk2);
    refused('F2 ancestor link out of the root', s, call(s, 'rmFile', [path.join(lnk2, 'sub-keep'), { roots: [s.root] }]), 'target-outside-root');
  }

  // D - rmDir (P2): the same error as the raw empty-dir removal.
  {
    const s = scene('dir');
    const empty = s.dir('root', 'empty');
    removed('D empty dir', s, call(s, 'rmDir', [empty, { roots: [s.root] }]));
    check('D empty dir gone', !present(empty));
    const e = call(s, 'rmDir', [s.ctl, { roots: [s.root] }]);
    check('D non-empty dir: ENOTEMPTY like the raw call', e.ok === false && e.code === 'ENOTEMPTY' && e.isGuardErr === false, JSON.stringify([e.ok, e.code]));
    check('D non-empty dir stays', present(path.join(s.ctl, 'file')));
    const f = call(s, 'rmDir', [path.join(s.ctl, 'file'), { roots: [s.root] }]);
    check('D a file: ENOTDIR', f.ok === false && f.code === 'ENOTDIR', JSON.stringify([f.ok, f.code]));
    const m = call(s, 'rmDir', [path.join(s.root, 'nope'), { roots: [s.root] }]);
    check('D missing: ENOENT', m.ok === false && m.code === 'ENOENT', JSON.stringify([m.ok, m.code]));
    refused('D outside the root', s, call(s, 'rmDir', [s.outside, { roots: [s.root] }]), 'target-outside-root');
    refused('D the root itself', s, call(s, 'rmDir', [s.root, { roots: [s.root] }]), 'target-is-root');
    refused('D relative', s, call(s, 'rmDir', ['empty', { roots: [s.root] }]), 'target-relative');
    refused('D root checks still run: HOME', s, call(s, 'rmDir', [s.ctl, { roots: [s.home] }]), 'root-protected');
  }

  // A - assertRemovable: returns the resolved path and deletes nothing; the same refusals.
  {
    const s = scene('assert');
    const r = call(s, 'assertRemovable', [`${s.ctl}/`, { roots: [s.root] }]);
    check('A returns the normalized absolute target', r.ok === true && r.ret === s.ctl, JSON.stringify([r.ok, r.ret]));
    check('A deletes nothing', present(path.join(s.ctl, 'file')));
    refused('A outside', s, call(s, 'assertRemovable', [s.outside, { roots: [s.root] }]), 'target-outside-root');
    refused('A no roots', s, call(s, 'assertRemovable', [s.ctl, {}]), 'roots-empty');
  }

  // W - git removal argv: the guard runs first, only then the argv exists.
  {
    const s = scene('git');
    const wt = s.dir('root', 'wt');
    const a = call(s, 'gitRemovalArgv', ['worktree-remove', wt, { roots: [s.root], flags: ['--force'] }]);
    eq('W worktree-remove argv', a.ret, ['worktree', 'remove', '--force', wt]);
    const b = call(s, 'gitRemovalArgv', ['worktree-remove', wt, { roots: [s.root] }]);
    eq('W worktree-remove argv without flags', b.ret, ['worktree', 'remove', wt]);
    const c = call(s, 'gitRemovalArgv', ['clean', wt, { roots: [s.root] }]);
    eq('W clean argv', c.ret, ['-C', wt, 'clean', '-fdq']);
    refused('W outside the worktrees root', s, call(s, 'gitRemovalArgv', ['worktree-remove', s.outside, { roots: [s.root] }]), 'target-outside-root');
    refused('W unknown kind', s, call(s, 'gitRemovalArgv', ['prune', wt, { roots: [s.root] }]), 'bad-kind');
    refused('W flag that is not an option', s, call(s, 'gitRemovalArgv', ['worktree-remove', wt, { roots: [s.root], flags: ['x'] }]), 'bad-flags');
    refused('W empty roots', s, call(s, 'gitRemovalArgv', ['clean', wt, { roots: [] }]), 'roots-empty');
    // review round 1 (F4): git follows a symlink in the final name (`-C <link> clean`, `worktree remove <link>`), the tree removal does not
    const lnk = path.join(s.root, 'wt-link');
    fs.symlinkSync(s.outside, lnk);
    refused('W worktree-remove of a symlink as final name', s, call(s, 'gitRemovalArgv', ['worktree-remove', lnk, { roots: [s.root] }]), 'target-is-symlink');
    refused('W clean of a symlink as final name', s, call(s, 'gitRemovalArgv', ['clean', lnk, { roots: [s.root] }]), 'target-is-symlink');
    check('W the symlink and its target are untouched', fs.lstatSync(lnk).isSymbolicLink() && fs.existsSync(s.outside));
    const real = call(s, 'rmTree', [lnk, { roots: [s.root] }]);
    check('W rmTree still removes a symlink as a link (the symlink rule is for the git kinds only)', real.ok === true && !fs.existsSync(lnk) && fs.existsSync(s.outside), JSON.stringify([real.ok, real.reason]));
  }

  // V - a refusal stays visible when the caller swallows the error (the driver catches and prints nothing itself).
  {
    const s = scene('swallow');
    const r = call(s, 'rmTree', ['/', { roots: [s.root], force: true }]);
    check('V error was thrown and caught', r.ok === false && r.status === 0);
    check('V the FAIL line is on stderr', failLines(r).length === 1 && failLines(r)[0].startsWith('FAIL rm-guard:'), JSON.stringify(failLines(r)));
    eq('V the dummy logged no delete of /', attempts(s), 0);
  }
}

main();
done();
