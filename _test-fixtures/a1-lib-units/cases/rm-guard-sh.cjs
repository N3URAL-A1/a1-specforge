'use strict';

// rm-guard-sh.cjs: the shell twin _shared/bin/rm-guard.sh (spec 046 Wave 2) against the node guard. Every call runs in a CHILD
// process on a scene below the suite work dir: HOME, TMPDIR and the account database home (a getent shim for the shell, an
// os.userInfo stub for node) point into the scene; a shim `rm` on PATH logs its argv, logs and skips a delete of "/", and
// otherwise runs the real rm. No case targets a real path. Expectations are literals; only the answers come from the code.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { check, eq, done } = require('../lib.cjs');

const LIB_DIR = process.argv[2];
const work = fs.realpathSync(process.argv[3]);
const TWIN = path.join(LIB_DIR, '..', 'bin', 'rm-guard.sh');
const GUARD_FILE = path.join(LIB_DIR, 'rm-guard.cjs');
const DUMMY = path.join(__dirname, '..', '..', 'lib', 'fs-root-dummy.cjs');
const NODE = process.execPath;
const REAL_RM = ['/bin/rm', '/usr/bin/rm'].find((p) => fs.existsSync(p));

const STUB = path.join(work, 'rgs-stub.cjs');
fs.writeFileSync(STUB, [
  "const os = require('os');",
  'const real = os.userInfo;',
  'os.userInfo = (o) => ({ ...real.call(os, o), homedir: process.env.FAKE_PW_HOME });',
  '',
].join('\n'));
const DRIVER = path.join(work, 'rgs-driver.cjs');
fs.writeFileSync(DRIVER, [
  "const guard = require(process.argv[2]);",
  "const spec = JSON.parse(process.argv[3]);",
  'let out;',
  "try { guard[spec.fn](...spec.args); out = { ok: true }; } catch (e) { out = { ok: false, code: e.code, reason: e.reason }; }",
  "process.stdout.write('\\n@@' + JSON.stringify(out) + '\\n');",
  '',
].join('\n'));

const SHIM_GETENT = '#!/bin/sh\necho "tester:x:1000:1000::$FAKE_PW_HOME:/bin/sh"\n';
// logs the argv, logs and skips a delete of "/" (the root dummy of the shell side), else runs the real rm
const SHIM_RM = [
  '#!/bin/sh',
  'printf "%s\\n" "$*" >> "$ARGV_LOG"',
  'for a; do case "$a" in /) printf "%s\\n" "$a" >> "$RM_LOG"; exit 0 ;; esac; done',
  `exec ${REAL_RM} "$@"`,
  '',
].join('\n');

function scene(label) {
  const S = fs.realpathSync(fs.mkdtempSync(path.join(work, `rgs-${label}-`)));
  const dir = (...p) => { const d = path.join(S, ...p); fs.mkdirSync(d, { recursive: true }); return d; };
  const put = (d, name) => { const f = path.join(d, name); fs.writeFileSync(f, 'keep\n'); return f; };
  const s = { S, dir, put, canaries: [] };
  s.acct = dir('acct'); s.home = dir('home'); s.tmp = dir('tmp'); s.root = dir('root');
  s.outside = dir('outside'); s.ctl = dir('root', 'ctl');
  put(s.ctl, 'file');
  s.shim = dir('shim');
  fs.writeFileSync(path.join(s.shim, 'getent'), SHIM_GETENT, { mode: 0o755 });
  fs.writeFileSync(path.join(s.shim, 'rm'), SHIM_RM, { mode: 0o755 });
  s.rmlog = path.join(S, 'rm.log'); s.argvlog = path.join(S, 'argv.log');
  fs.writeFileSync(s.rmlog, ''); fs.writeFileSync(s.argvlog, '');
  for (const d of [s.acct, s.home, s.tmp, s.outside, S]) s.canaries.push(put(d, 'canary'));
  return s;
}

function envOf(s, o) {
  return { PATH: `${s.shim}:${process.env.PATH}`, HOME: o.home || s.home, TMPDIR: o.tmp || s.tmp, FAKE_PW_HOME: o.acct || s.acct, RM_LOG: s.rmlog, ARGV_LOG: s.argvlog };
}
const lines = (r) => r.stderr.split('\n').filter((l) => l !== '');
const present = (p) => { try { fs.lstatSync(p); return true; } catch (_e) { return false; } };
const gone = (list) => list.filter((f) => !present(f));
const logLines = (f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);

/** shell twin: fn target roots...; `pre` is a shell snippet run after sourcing (for set -u and the like). */
function sh(s, fn, target, roots, o) {
  const opt = o || {};
  const script = `${opt.pre || ':'}; . "$0" || exit 99; "$@"`;
  const args = opt.flag ? [opt.flag, target, ...roots] : [target, ...roots];
  const r = spawnSync('bash', ['-c', script, TWIN, fn, ...args], { cwd: s.root, env: envOf(s, opt), encoding: 'utf8' });
  return { status: r.status, stderr: r.stderr, stdout: r.stdout };
}
function nd(s, fn, target, roots, o) {
  const opt = o || {};
  const env = { ...envOf(s, opt) };
  const r = spawnSync(NODE, ['--require', DUMMY, '--require', STUB, DRIVER, GUARD_FILE, JSON.stringify({ fn, args: [target, { roots }] })], { cwd: s.root, env, encoding: 'utf8' });
  const l = r.stdout.split('\n').filter((x) => x.startsWith('@@')).pop();
  return { ...(l ? JSON.parse(l.slice(2)) : { crash: true }), stderr: r.stderr, status: r.status };
}

const FN = { tree: ['rmTree', 'a1_rm_guard_tree'], file: ['rmFile', 'a1_rm_guard_file'], dir: ['rmDir', 'a1_rm_guard_dir'] };

/** Both languages refuse: same reason, the identical one stderr line, non-zero shell status, nothing deleted. */
function bothRefuse(name, s, kind, target, roots, reason, o) {
  fs.writeFileSync(s.argvlog, '');
  const n = nd(s, FN[kind][0], target, roots, o);
  const t = sh(s, FN[kind][1], target, roots, o);
  check(`${name}: node refuses (${reason})`, n.ok === false && n.code === 'E_RM_GUARD' && n.reason === reason, JSON.stringify(n));
  check(`${name}: shell returns 1`, t.status === 1, `status ${t.status} ${t.stderr}`);
  check(`${name}: shell stderr is one FAIL line with reason ${reason}`, lines(t).length === 1 && lines(t)[0].startsWith('FAIL rm-guard: ') && lines(t)[0].includes(` reason=${reason} roots=`), JSON.stringify(lines(t)));
  eq(`${name}: shell line equals the node line`, lines(t), lines(n));
  eq(`${name}: canaries intact`, gone(s.canaries), []);
  check(`${name}: control intact`, present(path.join(s.ctl, 'file')));
  eq(`${name}: no delete of / asked`, logLines(s.rmlog), []);
  eq(`${name}: the shell never called rm`, logLines(s.argvlog), []);
}

function main() {
  check('twin file exists', fs.existsSync(TWIN), TWIN);
  if (!fs.existsSync(TWIN)) return;

  // E - the sourced twin: functions only, no output, no side effect, usable under set -u.
  {
    const s = scene('source');
    const before = fs.readdirSync(s.root).join(',');
    const r = sh(s, ':', '', [], { pre: 'set -u' });
    eq('E sourcing prints nothing and works under set -u', [r.status, r.stdout, r.stderr], [0, '', '']);
    eq('E sourcing created nothing', fs.readdirSync(s.root).join(','), before);
    const d = spawnSync('bash', ['-c', '. "$0"; declare -F | sed "s/declare -f //" | grep -v "^_a1_rg_" | sort | tr "\\n" " "', TWIN], { env: envOf(s, {}), encoding: 'utf8' });
    // re-pinned on purpose (review round 1, F5): a1_rm_guard_check is the check-only twin of assertRemovable, so a caller can check before it changes modes
    eq('E the public functions', d.stdout, 'a1_rm_guard_check a1_rm_guard_dir a1_rm_guard_file a1_rm_guard_tree ');
    const g = spawnSync(NODE, ['-e', 'const m = require(process.argv[1]); console.log(JSON.stringify(Object.keys(m).sort()))', GUARD_FILE], { encoding: 'utf8' });
    check('E node exports rmTree rmFile rmDir assertRemovable', ['assertRemovable', 'rmDir', 'rmFile', 'rmTree'].every((k) => g.stdout.includes(`"${k}"`)), g.stdout);
    const spy = path.join(work, 'rgs-spy.cjs');
    fs.writeFileSync(spy, [
      "const Module = require('module'); const reqs = []; const load = Module._load; const target = process.argv[2];",
      'Module._load = function (request, parent, ...rest) { if (parent && parent.filename === target) reqs.push(request); return load.call(this, request, parent, ...rest); };',
      'require(target); process.stdout.write(JSON.stringify(reqs));',
      '',
    ].join('\n'));
    const q = spawnSync(NODE, [spy, GUARD_FILE], { encoding: 'utf8' });
    eq('E node module requires only fs, os, path', JSON.parse(q.stdout).sort(), ['fs', 'os', 'path']);
  }

  // P - every refusal reason, in both languages, identical line.
  {
    const s = scene('parity');
    const R = s.root;
    const file = s.put(s.S, 'rootfile');
    const rl = path.join(s.S, 'rootlink'); fs.symlinkSync(s.home, rl);
    const lnk = path.join(R, 'link'); fs.symlinkSync(s.outside, lnk);
    fs.mkdirSync(path.join(s.outside, 'sub')); s.canaries.push(s.put(path.join(s.outside, 'sub'), 'canary'));
    fs.symlinkSync(path.join(s.S, 'nowhere'), path.join(R, 'dang'));
    const rows = [
      ['no roots', 'tree', path.join(s.ctl, 'file'), [], 'roots-empty'],
      ['empty root', 'tree', path.join(s.ctl, 'file'), [''], 'root-empty'],
      ['relative root', 'tree', path.join(s.ctl, 'file'), ['root'], 'root-not-absolute'],
      ['missing root', 'tree', path.join(s.ctl, 'file'), [path.join(s.S, 'nope')], 'root-missing'],
      ['file root', 'tree', path.join(s.ctl, 'file'), [file], 'root-not-dir'],
      ['slash root', 'tree', path.join(s.ctl, 'file'), ['/'], 'root-protected'],
      ['/home root', 'tree', path.join(s.ctl, 'file'), ['/home'], 'root-protected'],
      ['account home root', 'tree', path.join(s.ctl, 'file'), [s.acct], 'root-protected'],
      ['ancestor of account home root', 'tree', path.join(s.ctl, 'file'), [s.S], 'root-protected'],
      ['HOME root', 'tree', path.join(s.ctl, 'file'), [s.home], 'root-protected'],
      ['symlink root to HOME', 'tree', path.join(s.ctl, 'file'), [rl], 'root-protected'],
      ['one bad root among good', 'tree', path.join(s.ctl, 'file'), [R, ''], 'root-empty'],
      ['empty target', 'tree', '', [R], 'target-empty'],
      ['empty target (file)', 'file', '', [R], 'target-empty'],
      ['dash target', 'tree', '-rf', [R], 'target-relative'],
      ['dash target (file)', 'file', '-rf', [R], 'target-relative'],
      ['relative target', 'tree', 'ctl', [R], 'target-relative'],
      ['dotdot', 'tree', `${R}/ctl/../../outside`, [R], 'target-dotdot'],
      ['slash target', 'tree', '/', [R], 'target-protected'],
      ['double slash', 'tree', '//', [R], 'target-protected'],
      ['account home target', 'tree', s.acct, [R], 'target-protected'],
      ['HOME target', 'tree', s.home, [R], 'target-protected'],
      ['root itself', 'tree', R, [R], 'target-is-root'],
      ['root slash', 'tree', `${R}/`, [R], 'target-is-root'],
      ['root dot', 'tree', `${R}/.`, [R], 'target-is-root'],
      ['ancestor of root', 'file', s.S, [R], 'target-ancestor-of-root'],
      ['ancestor of root (dir)', 'dir', s.S, [R], 'target-ancestor-of-root'],
      ['outside sibling', 'tree', s.outside, [R], 'target-outside-root'],
      ['symlinked ancestor out', 'tree', `${R}/link/sub`, [R], 'target-outside-root'],
      ['dangling ancestor', 'tree', `${R}/dang/x`, [R], 'ancestor-unresolvable'],
      ['newline in target', 'tree', 'x\ny', [R], 'target-relative'],
      ['outside (file)', 'file', s.outside, [R], 'target-outside-root'],
      ['outside (dir)', 'dir', path.join(s.outside, 'sub'), [R], 'target-outside-root'],
      ['a directory (file)', 'file', s.ctl, [R], 'is-directory'],
    ];
    for (const [n, kind, t, roots, reason] of rows) bothRefuse(`P ${n}`, s, kind, t, roots, reason);
    check('P outside sub canary intact', present(path.join(s.outside, 'sub', 'canary')));
    check('P the newline target is shown escaped on one line', lines(sh(s, FN.tree[1], 'x\ny', [R])).length === 1);
    eq('P the shell line escapes control characters', lines(sh(s, FN.tree[1], 'x\ny', [R])), [`FAIL rm-guard: target=x\\x0ay reason=target-relative roots=${R}`]);
    eq('P the shell line lists all roots, comma separated', lines(sh(s, FN.tree[1], 'x', [R, s.tmp])), [`FAIL rm-guard: target=x reason=target-relative roots=${R},${s.tmp}`]);
  }

  // F - fake HOME below TMPDIR (what bin/run-suites.sh does): tmp-rooted removal works; the account home stays protected.
  {
    const s = scene('fakehome');
    const w1 = s.dir('tmp', 'w1'); const fh = s.dir('tmp', 'w1', 'home');
    for (const d of ['a1-x', path.join('w1', 'a1-y')]) s.put(s.dir('tmp', d), 'victim');
    const over = { home: fh };
    check('F root = tmpdir: removed', sh(s, FN.tree[1], path.join(s.tmp, 'a1-x'), [s.tmp], over).status === 0 && !present(path.join(s.tmp, 'a1-x')));
    check('F root = ancestor of the fake HOME below tmp: removed', sh(s, FN.tree[1], path.join(w1, 'a1-y'), [w1], over).status === 0 && !present(path.join(w1, 'a1-y')));
    check('F fake HOME survives', present(fh));
    bothRefuse('F root = ancestor of the account home', s, 'tree', path.join(s.tmp, 'x'), [s.S], 'root-protected', over);
    bothRefuse('F root = $HOME below tmp', s, 'tree', path.join(s.tmp, 'x'), [fh], 'root-protected', over);
    bothRefuse('F target = $HOME below tmp', s, 'tree', fh, [s.tmp], 'target-protected', over);
    check('F fake HOME still there', present(fh));
    // HOME outside TMPDIR: its ancestors stay protected
    const hp = s.dir('hp', 'home');
    const hpRoot = path.dirname(hp);
    bothRefuse('F ancestor of a HOME outside tmp', s, 'tree', path.join(hpRoot, 'x'), [hpRoot], 'root-protected', { home: hp });
  }

  // I - in-root removals behave like the raw tools, the arguments passed to rm are safe.
  {
    const s = scene('inroot');
    const R = s.root;
    s.put(s.dir('root', 'a', 'b'), 'f');
    const r1 = sh(s, FN.tree[1], path.join(R, 'a'), [R]);
    eq('I tree: removed, status 0, no output', [r1.status, r1.stderr, present(path.join(R, 'a'))], [0, '', false]);
    eq('I tree: the tool got the force-recursive flags, a double dash and the normalized target', logLines(s.argvlog).pop(), `-rf -- ${path.join(R, 'a')}`);
    eq('I tree: a missing target is a no-op (force flag)', sh(s, FN.tree[1], path.join(R, 'absent'), [R]).status, 0);
    s.dir('root', 'c');
    const r2 = sh(s, FN.tree[1], `${R}//c/./`, [`${R}/`], { flag: '--one-file-system' });
    eq('I tree: --one-file-system is passed through, target normalized', [r2.status, logLines(s.argvlog).pop(), present(path.join(R, 'c'))], [0, `-rf --one-file-system -- ${path.join(R, 'c')}`, false]);
    const link = path.join(R, 'lnk'); fs.symlinkSync(s.outside, link);
    check('I tree: a symlink is removed as a link, the outside canary stays', sh(s, FN.tree[1], link, [R]).status === 0 && !present(link) && present(path.join(s.outside, 'canary')));
    const f = s.put(R, 'plain');
    check('I file: removed', sh(s, FN.file[1], f, [R]).status === 0 && !present(f));
    const flink = path.join(R, 'flnk'); fs.symlinkSync(path.join(s.outside, 'canary'), flink);
    check('I file: a link is removed, the linked file stays', sh(s, FN.file[1], flink, [R]).status === 0 && !present(flink) && present(path.join(s.outside, 'canary')));
    eq('I file: a missing file is a no-op (force flag)', sh(s, FN.file[1], path.join(R, 'absent'), [R]).status, 0);
    s.dir('root', 'e');
    check('I dir: an empty directory is removed', sh(s, FN.dir[1], path.join(R, 'e'), [R]).status === 0 && !present(path.join(R, 'e')));
    const full = path.join(R, 'ctl');
    const r3 = sh(s, FN.dir[1], full, [R]);
    check('I dir: a non-empty directory is not removed, non-zero status', r3.status !== 0 && present(path.join(full, 'file')), `status ${r3.status}`);
    eq('I dir: the failure comes from rmdir, not from the guard', lines(r3).filter((l) => l.startsWith('FAIL rm-guard')), []);
    eq('I no canary was lost', gone(s.canaries), []);
    // a root given as a symlinked path works, target below it is compared physically
    const rl = path.join(s.S, 'rootlink'); fs.symlinkSync(R, rl);
    s.dir('root', 'g');
    check('I root given through a symlink: a target below it is removed', sh(s, FN.tree[1], path.join(rl, 'g'), [rl]).status === 0 && !present(path.join(R, 'g')));
    // set -u: the empty arrays of the twin must not trip it
    s.dir('root', 'h');
    eq('I set -u: removal works', sh(s, FN.tree[1], path.join(R, 'h'), [R], { pre: 'set -u' }).status, 0);
    bothRefuse('I set -u: refusal still returns 1', s, 'tree', '', [R], 'target-empty', {});
  }

  // K - a1_rm_guard_check (review round 1, F5): the checks of a tree removal, deletes nothing, same refusal line as the node guard.
  {
    const s = scene('check');
    const ok = sh(s, 'a1_rm_guard_check', s.ctl, [s.root]);
    eq('K an allowed target: status 0, no output', [ok.status, ok.stderr], [0, '']);
    check('K an allowed target: nothing was deleted and rm was never called', present(path.join(s.ctl, 'file')) && logLines(s.argvlog).length === 0);
    const bad = sh(s, 'a1_rm_guard_check', s.outside, [s.root]);
    const node = nd(s, 'assertRemovable', s.outside, [s.root]);
    eq('K an outside target: status 1 and the node line', [bad.status, lines(bad)], [1, lines(node)]);
    check('K an outside target: reason target-outside-root, canaries intact, rm never called', lines(bad)[0].includes(' reason=target-outside-root ') && gone(s.canaries).length === 0 && logLines(s.argvlog).length === 0, JSON.stringify(lines(bad)));
  }

  // C - the call without arguments never succeeds.
  {
    const s = scene('noargs');
    for (const fn of ['a1_rm_guard_tree', 'a1_rm_guard_file', 'a1_rm_guard_dir']) {
      const r = spawnSync('bash', ['-c', '. "$0"; "$1"', TWIN, fn], { cwd: s.root, env: envOf(s, {}), encoding: 'utf8' });
      eq(`C ${fn} without arguments: roots-empty, status 1`, [r.status, lines(r).length, (lines(r)[0] || '').includes('reason=roots-empty')], [1, 1, true]);
    }
  }
}

main();
done();
