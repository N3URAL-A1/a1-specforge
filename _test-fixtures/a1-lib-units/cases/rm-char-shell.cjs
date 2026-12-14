'use strict';

// rm-char-shell.cjs — characterization of the deletion behaviour of the SHELL group (spec 046 Wave 4, FR-016):
// outer-sandbox-prefix.sh (osbx_wipe through osbx_rm_run_dir / osbx_rm_prefix_dir), affected-trace.sh at_rm_below (76),
// ci-install-gitleaks.sh gl_rm_below (50), run-suites-proc.sh rs_rm_below (407), rs_lock_drop_dir (444, 446) and
// rs_lock_restore (582). The functions are cut out of the real scripts as TEXT (awk range from the head to the closing brace,
// like _test-fixtures/lib/allowlist-guard-test.sh) and run in a child bash with a fake account home (getent shim); the sourced
// outer-sandbox-prefix.sh gets stubs for the three helpers it takes from outer-sandbox.sh. Each section records rc, stdout,
// stderr and the files left on disk; the transcript is compared with rm-char-golden/shell.txt, recorded on the unmigrated code.
// A1_RM_CHAR_WRITE=1 (set by hand once, before the migration) writes the golden file instead. No real path is a target, "/" is
// never handed to a function here (the refusal of root-like paths belongs to the guard tests).
// Not driven here (named in the wave evidence): affected-trace.sh:105 (`rm -f "$rcf"` inside trace_one, which needs strace and
// runs real suites): a SKIP line is printed.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { check, done } = require('../lib.cjs');

const LIB = process.argv[2];
const ROOT = path.resolve(LIB, '..', '..');
const { mkWork, rmTree } = require(path.join(__dirname, '../../lib', 'safe-tmp.cjs'));
const WORK = fs.realpathSync(mkWork('rm-char-shell'));
const GROUP = 'shell';
const GOLDEN = path.join(__dirname, '..', 'rm-char-golden', `${GROUP}.txt`);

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

// the function text as it stands in the script (awk range from the head line to the closing brace at column 0)
function extract(file, name) {
  const r = spawnSync('awk', ['-v', `name=${name}`, '$0 ~ "^" name "\\\\(\\\\) \\\\{" { p = 1 } p { print } p && /^}/ { exit }', path.join(ROOT, file)], { encoding: 'utf8' });
  if (r.status !== 0 || r.stdout.trim() === '') throw new Error(`${name} not found in ${file}`);
  return r.stdout;
}
// runs `script` in a child bash; the account database answers with `fakeHome` (getent shim), HOME is the scene's
function bash(s, script, extraEnv) {
  const shim = s.join('shim');
  fs.mkdirSync(shim, { recursive: true });
  fs.writeFileSync(path.join(shim, 'getent'), '#!/bin/sh\necho "tester:x:1000:1000::$FAKE_PW_HOME:/bin/sh"\n', { mode: 0o755 });
  const r = spawnSync('bash', ['-c', script], { cwd: s.dir, encoding: 'utf8', env: { PATH: `${shim}:${process.env.PATH}`, FAKE_PW_HOME: s.join('acct-home'), HOME: s.join('home'), TMPDIR: s.tmp, ...extraEnv } });
  return `rc=${r.status} stdout=${JSON.stringify(String(r.stdout).split(s.dir).join('<S>').trim())} stderr=${JSON.stringify(String(r.stderr).split(s.dir).join('<S>').trim())}`;
}
const q = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
const seen = (s) => JSON.stringify(tree(s.dir).filter((x) => !/(^| )(shim|acct-home|home|tmp)(\/|$)/.test(x)));

// every scene: root dir `top`, a target dir below it with nested files and a read-only subdir, decoys beside it
function rmScene(name) {
  const s = scene(name);
  for (const d of ['acct-home', 'home', 'top', 'outside']) fs.mkdirSync(s.join(d));
  fs.writeFileSync(s.join('top', 'decoy.txt'), 'keep');
  fs.writeFileSync(s.join('outside', 'canary.txt'), 'keep');
  return s;
}
function plantTarget(dir, readOnly) {
  fs.mkdirSync(path.join(dir, 'sub', 'ro'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'f'), 'x');
  fs.writeFileSync(path.join(dir, 'sub', 'g'), 'x');
  fs.writeFileSync(path.join(dir, 'sub', 'ro', 'h'), 'x');
  if (readOnly) fs.chmodSync(path.join(dir, 'sub', 'ro'), 0o500);
}

for (const [fn, file, pat, label] of [
  ['at_rm_below', 'bin/affected-trace.sh', 'a1-affected-*', 'affected-trace.sh:76'],
  ['gl_rm_below', 'bin/ci-install-gitleaks.sh', 'a1-gitleaks-*', 'ci-install-gitleaks.sh:50'],
  ['rs_rm_below', 'bin/run-suites-proc.sh', 'a1-suite-*', 'run-suites-proc.sh:407'],
]) {
  sec(`${label} ${fn}: in-root removal and the refusals that leave everything in place`, (L) => {
    const text = extract(file, fn);
    const s = rmScene(fn);
    const call = (root, target, p) => {
      const pre = `${text}\n${fn} ${q(root)} ${q(target)} ${q(p === undefined ? pat : p)}\n`;
      return bash(s, pre);
    };
    const mk = (name, ro) => { const d = s.join('top', name); fs.mkdirSync(d); plantTarget(d, ro === undefined ? fn === 'rs_rm_below' : ro); return d; };
    const top = s.join('top');
    let t = mk(pat.replace('*', 'one'));
    L.push(`in root${fn === 'rs_rm_below' ? ', read-only subdir' : ''}: ${call(top, t)} tree ${seen(s)}`);
    L.push(`again (now missing): ${call(top, t)} tree ${seen(s)}`);
    L.push(`empty target: ${call(top, '')}`);
    t = mk(pat.replace('*', 'two'));
    L.push(`dotdot in the target: ${call(top, `${t}/sub/..`)} tree ${seen(s)}`);
    t = mk(pat.replace('*', 'three'));
    fs.symlinkSync(t, s.join('top', pat.replace('*', 'link')));
    L.push(`a symlink as target: ${call(top, s.join('top', pat.replace('*', 'link')))} tree ${seen(s)}`);
    fs.writeFileSync(s.join('top', pat.replace('*', 'file')), 'x');
    L.push(`a plain file as target: ${call(top, s.join('top', pat.replace('*', 'file')))}`);
    t = mk('other-name');
    L.push(`name does not match the pattern: ${call(top, t)} kept ${fs.existsSync(path.join(t, 'f'))}`);
    L.push(`empty pattern: ${call(top, mk(pat.replace('*', 'four')), '')}`);
    L.push(`empty root: ${call('', mk(pat.replace('*', 'five')))}`);
    const out = s.join('outside', pat.replace('*', 'out'));
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(out, 'canary.txt'), 'keep');
    L.push(`target outside the root: ${call(top, out)} kept ${fs.existsSync(path.join(out, 'canary.txt'))}`);
    L.push(`target is the root itself: ${call(s.join('top'), s.join('top'), 'top')} kept ${fs.existsSync(s.join('top', 'decoy.txt'))}`);
    L.push(`root that does not exist: ${call(s.join('nope'), s.join('top', pat.replace('*', 'one')))}`);
    const rod = mk(pat.replace('*', 'ro'), true);
    L.push(`read-only subdir: ${call(top, rod)} left ${JSON.stringify(tree(rod))}`);
    try { fs.chmodSync(path.join(rod, 'sub', 'ro'), 0o700); } catch (_e) { /* removed by the function under test */ }
    for (const d of ['one', 'two', 'three', 'four', 'five'].map((n) => s.join('top', pat.replace('*', n)))) { try { fs.chmodSync(path.join(d, 'sub', 'ro'), 0o700); } catch (_e) { /* removed already */ } }
  });
}

sec('run-suites-proc.sh rs_lock_drop_dir (444, 446): a lock dir loses its lock files and goes; anything else stays', (L) => {
  const fns = ['rs_lock_dir_ok', 'rs_dir_age', 'rs_lock_drop_dir'].map((n) => extract('bin/run-suites-proc.sh', n)).join('\n');
  const s = rmScene('lockdrop');
  const call = (d, exp) => bash(s, `RS_LOCK_INIT_BOUND=10\n${fns}\nrs_lock_drop_dir ${q(d)}${exp === undefined ? '' : ` ${q(exp)}`}\n`);
  const mkLock = (name, files) => {
    const d = s.join('top', name);
    fs.mkdirSync(d);
    for (const f of files) fs.writeFileSync(path.join(d, f), f === 'pid' ? '4242\n' : 'x');
    return d;
  };
  const ALL = ['pid', 'pid.tmp', 'pid.tmp.1', 'run_id', 'runner', 'pgids', 'pgids.tmp', 'pgids.tmp.9'];
  let d = mkLock('l1', ALL);
  L.push(`all lock files: ${call(d)} tree ${seen(s)}`);
  d = mkLock('l2', ['pid', 'runner', 'decoy.txt']);
  L.push(`a foreign entry inside: ${call(d)} tree ${JSON.stringify(tree(d))}`);
  rmTree(path.join(d, 'decoy.txt'));
  d = mkLock('l3', ['pid', 'runner']);
  L.push(`expected pid matches: ${call(d, '4242')} tree ${seen(s)}`);
  d = mkLock('l4', ['pid', 'runner']);
  L.push(`expected pid differs: ${call(d, '9999')} tree ${JSON.stringify(tree(d))}`);
  d = mkLock('l5', ['runner', 'run_id']);
  L.push(`"-" with no pid entry and a young dir: ${call(d, '-')} tree ${JSON.stringify(tree(d))}`);
  aged(d, 3600 * 1000);
  L.push(`"-" with no pid entry and an old dir: ${call(d, '-')} tree ${seen(s)}`);
  d = mkLock('l6', ['pid', 'runner']);
  L.push(`"-" with a usable pid: ${call(d, '-')} tree ${JSON.stringify(tree(d))}`);
  fs.symlinkSync(s.join('outside'), s.join('top', 'l7'));
  L.push(`a symlink as the lock dir: ${call(s.join('top', 'l7'))} outside kept ${fs.existsSync(s.join('outside', 'canary.txt'))}`);
  L.push(`a missing dir: ${call(s.join('top', 'l8'))}`);
  fs.mkdirSync(s.join('top', 'l9'));
  L.push(`an empty dir: ${call(s.join('top', 'l9'))} tree ${seen(s)}`);
});

sec('run-suites-proc.sh rs_lock_restore (582): files go back, the claimed dir is removed when a move fails', (L) => {
  const fns = ['rs_lock_dir_ok', 'rs_dir_age', 'rs_lock_drop_dir', 'rs_mkdir_excl', 'rs_lock_restore'].map((n) => extract('bin/run-suites-proc.sh', n)).join('\n');
  const s = rmScene('lockrestore');
  const head = `RS_LOCK_INIT_BOUND=10\nRS_EEXIST_RC=17\n${fns}\n`;
  const moved = s.join('top', 'moved');
  const lock = s.join('top', 'lock');
  fs.mkdirSync(moved);
  for (const f of ['run_id', 'runner', 'pgids', 'pid']) fs.writeFileSync(path.join(moved, f), f === 'pid' ? '77\n' : 'x');
  L.push(`restore all: ${bash(s, `${head}rs_lock_restore ${q(moved)} ${q(lock)}; echo "ret=$?"`)} tree ${seen(s)}`);
  // a path someone else took meanwhile is not overwritten
  fs.mkdirSync(moved);
  for (const f of ['run_id', 'pid']) fs.writeFileSync(path.join(moved, f), 'y');
  L.push(`claim path taken: ${bash(s, `${head}rs_lock_restore ${q(moved)} ${q(lock)}; echo "ret=$?"`)} tree ${seen(s)}`);
  rmTree(lock);
  // mv fails for the second file: the first goes back, the claimed dir is removed (rmdir)
  const shim = s.join('mvshim');
  fs.mkdirSync(shim);
  fs.writeFileSync(path.join(shim, 'mv'), '#!/bin/sh\ncase "$2" in */pgids) exit 1 ;; esac\nexec /bin/mv "$@"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(moved, 'pgids'), 'x');
  fs.writeFileSync(path.join(moved, 'runner'), 'x');
  L.push(`mv fails for pgids: ${bash(s, `PATH=${q(shim)}:$PATH\n${head}rs_lock_restore ${q(moved)} ${q(lock)}; echo "ret=$?"`)} tree ${seen(s)}`);
});

sec('outer-sandbox-prefix.sh osbx_rm_run_dir / osbx_rm_prefix_dir (osbx_wipe, 26)', (L) => {
  const s = rmScene('osbx');
  const real = fs.readFileSync(path.join(ROOT, '_shared', 'bin', 'outer-sandbox-prefix.sh'), 'utf8');
  if (!real.includes('osbx_wipe()')) throw new Error('osbx_wipe not found');
  const stubs = [
    'osbx_err() { echo "outer-sandbox: $*" >&2; }',
    'osbx_canon() { realpath -m -- "$1" 2>/dev/null; }',
    'osbx_forbidden() { OSBX_WHY=""; case "$1" in /|/home|/root|/usr|/etc) OSBX_WHY="protected path"; return 0;; esac; return 1; }',
    `OSBX_HOST_PATH=${q(process.env.PATH)}`,
    'OSBX_META=meta; OSBX_MARKER=marker',
  ].join('\n');
  const base = s.join('top');
  const prefixFile = path.join(ROOT, '_shared', 'bin', 'outer-sandbox-prefix.sh');
  const head = `${stubs}\nOSBX_BASE=${q(base)}\n. ${q(prefixFile)}\n`;
  const mkRun = (name, marker) => {
    const d = s.join('top', name);
    fs.mkdirSync(path.join(d, 'meta'), { recursive: true });
    if (marker) fs.writeFileSync(path.join(d, 'meta', 'marker'), 'x');
    fs.mkdirSync(path.join(d, 'tmp', 'ro'), { recursive: true });
    fs.writeFileSync(path.join(d, 'tmp', 'ro', 'f'), 'x');
    fs.chmodSync(path.join(d, 'tmp', 'ro'), 0o000);
    return d;
  };
  const runDir = (d) => bash(s, `${head}osbx_rm_run_dir ${q(d)}; echo "ret=$?"`);
  let d = mkRun('run.AbC123', true);
  L.push(`run dir with a mode-000 subdir: ${runDir(d)} tree ${seen(s)}`);
  L.push(`again (missing): ${runDir(d)}`);
  d = mkRun('run.NoMark', false);
  L.push(`no marker file: ${runDir(d)} kept ${fs.existsSync(d)}`);
  fs.chmodSync(path.join(d, 'tmp', 'ro'), 0o700);
  d = mkRun('wrongname', true);
  L.push(`wrong name: ${runDir(d)} kept ${fs.existsSync(d)}`);
  fs.chmodSync(path.join(d, 'tmp', 'ro'), 0o700);
  d = s.join('outside', 'run.Out123');
  fs.mkdirSync(path.join(d, 'meta'), { recursive: true });
  fs.writeFileSync(path.join(d, 'meta', 'marker'), 'x');
  L.push(`not below the base dir: ${runDir(d)} kept ${fs.existsSync(d)}`);
  fs.symlinkSync(d, s.join('top', 'run.Link12'));
  L.push(`a symlink: ${runDir(s.join('top', 'run.Link12'))} kept ${fs.existsSync(path.join(d, 'meta', 'marker'))}`);
  L.push(`empty path: ${runDir('')}`);
  // the per-run prefix dir: registered with its device and inode
  const pfx = s.join('top', 'prefix');
  fs.mkdirSync(pfx);
  const pd = path.join(pfx, 'a1-outer-Ab12Cd');
  fs.mkdirSync(path.join(pd, 'tmp', 'ro'), { recursive: true });
  fs.writeFileSync(path.join(pd, 'tmp', 'ro', 'f'), 'x');
  fs.chmodSync(path.join(pd, 'tmp', 'ro'), 0o500);
  const ino = spawnSync('stat', ['-c', '%d:%i', pd], { encoding: 'utf8' }).stdout.trim();
  const pfxCall = (dir, rec) => bash(s, `${head}OSBX_PFX_DIRS=(${q(rec)})\nosbx_rm_prefix_dir ${q(dir)}; echo "ret=$?"`);
  L.push(`prefix dir not registered: ${pfxCall(pd, `${pd}x|${ino}|${pfx}`)} kept ${fs.existsSync(pd)}`);
  L.push(`prefix dir with another inode: ${pfxCall(pd, `${pd}|1:1|${pfx}`)} kept ${fs.existsSync(pd)}`);
  L.push(`prefix dir registered: ${pfxCall(pd, `${pd}|${ino}|${pfx}`)} tree ${JSON.stringify(tree(pfx))}`);
});

if (spawnSync('sh', ['-c', 'command -v strace'], { encoding: 'utf8' }).status !== 0) console.log('SKIP  affected-trace.sh:105 (rm -f "$rcf" in trace_one): strace is not installed; the site is not driven by this case on any host');

finish();
