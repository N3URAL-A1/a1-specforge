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
// a function that the migration adds is missing on the old code: the spy checks then go red instead of the whole case dying
const extractOr = (f, n) => { try { return extract(f, n); } catch (_e) { return ''; } };
// runs `script` in a child bash; the account database answers with `fakeHome` (getent shim), HOME is the scene's
function bash(s, script, extraEnv) {
  const shim = s.join('shim');
  fs.mkdirSync(shim, { recursive: true });
  fs.writeFileSync(path.join(shim, 'getent'), '#!/bin/sh\necho "tester:x:1000:1000::$FAKE_PW_HOME:/bin/sh"\n', { mode: 0o755 });
  const r = spawnSync('bash', ['-c', `. ${q(path.join(ROOT, '_shared', 'bin', 'rm-guard.sh'))}\n${script}`], { cwd: s.dir, encoding: 'utf8', env: { PATH: `${shim}:${process.env.PATH}`, FAKE_PW_HOME: s.join('acct-home'), HOME: s.join('home'), TMPDIR: s.tmp, ...extraEnv } });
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
  const fns = ['rs_lock_dir_ok', 'rs_dir_age', 'rs_rmdir_below', 'rs_lock_drop_dir'].map((n) => extractOr('bin/run-suites-proc.sh', n)).join('\n');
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
  const fns = ['rs_lock_dir_ok', 'rs_dir_age', 'rs_rmdir_below', 'rs_lock_drop_dir', 'rs_mkdir_excl', 'rs_lock_restore'].map((n) => extractOr('bin/run-suites-proc.sh', n)).join('\n');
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

// ---- Wave 9 (spec 046): site-level checks of the MIGRATED shell group. They sit outside the golden (the golden text stays as recorded
// on the unmigrated code); each one is red on the unmigrated code and green after the migration:
//   spy checks   the removal goes through the twin with the root of the register (the old code deletes directly: no spy line)
//   env-home     a root that is an ancestor of $HOME (not of the account-database home) is refused by the twin; the old checks look at
//                the account home only, so the old code deleted the in-root target
//   lock-glob    every expanded name of the lock-file glob is checked; a DIRECTORY named like a glob entry is refused loudly
//   twin-missing a script without its twin refuses with rc 2 before anything runs
const TWIN = path.join(ROOT, '_shared', 'bin', 'rm-guard.sh');
const RMG_LINE = /FAIL rm-guard: target=\S* reason=(\S+) roots=/;
// like bash(), but with set -u and the raw result (the spy log is read from the scene)
function bashRaw(s, script, extraEnv) {
  const shim = s.join('shim');
  fs.mkdirSync(shim, { recursive: true });
  fs.writeFileSync(path.join(shim, 'getent'), '#!/bin/sh\necho "tester:x:1000:1000::$FAKE_PW_HOME:/bin/sh"\n', { mode: 0o755 });
  return spawnSync('bash', ['-c', `set -u\n. ${q(TWIN)}\n${script}`], { cwd: s.dir, encoding: 'utf8', env: { PATH: `${shim}:${process.env.PATH}`, FAKE_PW_HOME: s.join('acct-home'), HOME: s.join('home'), TMPDIR: s.tmp, ...extraEnv } });
}
const readLog = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch (_e) { return ''; } };
const reason = (stderr) => { const m = RMG_LINE.exec(String(stderr)); return m ? m[1] : 'none'; };

for (const [fn, file, pat, label] of [
  ['at_rm_below', 'bin/affected-trace.sh', 'a1-affected-*', 'affected-trace.sh:76'],
  ['gl_rm_below', 'bin/ci-install-gitleaks.sh', 'a1-gitleaks-*', 'ci-install-gitleaks.sh:50'],
  ['rs_rm_below', 'bin/run-suites-proc.sh', 'a1-suite-*', 'run-suites-proc.sh:407'],
]) {
  const text = extract(file, fn);
  const real = (p) => fs.realpathSync(p);
  {
    const s = rmScene(`${fn}-spy`);
    const t = s.join('top', pat.replace('*', 'one'));
    fs.mkdirSync(t);
    plantTarget(t, false);
    const log = s.join('spy.log');
    const want = `SPY ${real(t)} ${real(s.join('top'))}`;
    const r = bashRaw(s, `a1_rm_guard_tree() { printf 'SPY %s\\n' "$*" >> ${q(log)}; }\n${text}\n${fn} ${q(s.join('top'))} ${q(t)} ${q(pat)}\n`);
    check(`${label} ${fn}: the removal goes through the twin with the root (spy), the target is not removed by the function itself`,
      readLog(log) === want && fs.existsSync(path.join(t, 'f')), `rc=${r.status} log=${JSON.stringify(readLog(log))} stderr=${JSON.stringify(r.stderr)}`);
  }
  {
    // the root is an ancestor of $HOME but not of the account-database home: only the twin sees it
    const s = rmScene(`${fn}-envhome`);
    fs.mkdirSync(s.join('top', 'hb'));
    const t = s.join('top', pat.replace('*', 'one'));
    fs.mkdirSync(t);
    plantTarget(t, false);
    const r = bashRaw(s, `${text}\n${fn} ${q(s.join('top'))} ${q(t)} ${q(pat)}\n`, { HOME: s.join('top', 'hb') });
    check(`${label} ${fn}: a root above $HOME (not above the account home) is refused by the twin, the target stays`,
      reason(r.stderr) === 'root-protected' && fs.existsSync(path.join(t, 'f')), `reason=${reason(r.stderr)} kept=${fs.existsSync(path.join(t, 'f'))} stderr=${JSON.stringify(r.stderr)}`);
  }
  if (fn === 'rs_rm_below') {
    // review round 1 (F5): a refusal by the twin must never reach the chmod that opens read-only dirs; the mode stays as it was
    const s = rmScene(`${fn}-envhome-mode`);
    fs.mkdirSync(s.join('top', 'hb'));
    const t = s.join('top', pat.replace('*', 'one'));
    fs.mkdirSync(t);
    plantTarget(t, false);
    const closed = path.join(t, 'closed');
    fs.mkdirSync(closed);
    fs.chmodSync(closed, 0o500);
    const r = bashRaw(s, `${text}\n${fn} ${q(s.join('top'))} ${q(t)} ${q(pat)}\n`, { HOME: s.join('top', 'hb') });
    const mode = fs.statSync(closed).mode & 0o777;
    fs.chmodSync(closed, 0o700);
    check(`${label} ${fn}: a target refused by the twin keeps its modes (the chmod comes after the check)`, reason(r.stderr) === 'root-protected' && mode === 0o500, `reason=${reason(r.stderr)} mode=${mode.toString(8)}`);
  }
  {
    // the plan's hostile root: the parent of the (fake) account home
    const s = rmScene(`${fn}-acct`);
    const t = s.join('top', pat.replace('*', 'one'));
    fs.mkdirSync(t);
    plantTarget(t, false);
    const r = bashRaw(s, `${text}\n${fn} ${q(path.join(s.join('acct-home'), '..'))} ${q(t)} ${q(pat)}\n`);
    check(`${label} ${fn}: root = $FAKE_PW_HOME/.. is refused, the target and the canary stay`,
      /refusing to remove/.test(r.stderr) && fs.existsSync(path.join(t, 'f')) && fs.existsSync(s.join('outside', 'canary.txt')), `stderr=${JSON.stringify(r.stderr)}`);
  }
}

{
  // run-suites-proc.sh:444 / 446 through the twin
  const fns = ['rs_lock_dir_ok', 'rs_dir_age', 'rs_rmdir_below', 'rs_lock_drop_dir'].map((n) => extractOr('bin/run-suites-proc.sh', n)).join('\n');
  const spyHead = (log) => `a1_rm_guard_file() { printf 'FILE %s\\n' "$*" >> ${q(log)}; }\na1_rm_guard_dir() { printf 'DIR %s\\n' "$*" >> ${q(log)}; }\n`;
  const lockScene = (name, files) => {
    const s = rmScene(name);
    const d = s.join('top', 'lock');
    fs.mkdirSync(d);
    for (const f of files) fs.writeFileSync(path.join(d, f), f === 'pid' ? '4242\n' : 'x');
    return { s, d };
  };
  {
    const { s, d } = lockScene('lockspy', ['pid', 'pid.tmp.1', 'pid.tmp.2', 'run_id', 'runner']);
    const log = s.join('spy.log');
    const top = fs.realpathSync(s.join('top'));
    const lock = fs.realpathSync(d);
    const r = bashRaw(s, `RS_LOCK_INIT_BOUND=10\n${fns}\n${spyHead(log)}rs_lock_drop_dir ${q(d)}\n`);
    const want = ['pid', 'pid.tmp.1', 'pid.tmp.2', 'run_id', 'runner'].map((n) => `FILE ${lock}/${n} ${lock}`).concat(`DIR ${lock} ${top}`).join('\n');
    check('run-suites-proc.sh:444/446 rs_lock_drop_dir: one twin call per existing name with the lock dir as root, then the dir with its parent as root (spy)',
      readLog(log) === want, `got ${JSON.stringify(readLog(log))} want ${JSON.stringify(want)} rc=${r.status} stderr=${JSON.stringify(r.stderr)}`);
  }
  {
    // lock-glob: pid.tmp.x is a symlink to an outside canary; the name is checked, the canary stays
    const { s, d } = lockScene('lockglob-link', ['pid', 'runner']);
    fs.symlinkSync(s.join('outside', 'canary.txt'), path.join(d, 'pid.tmp.x'));
    const r = bashRaw(s, `RS_LOCK_INIT_BOUND=10\n${fns}\nrs_lock_drop_dir ${q(d)}; echo "ret=$?"\n`);
    check('lock-glob (symlink name): the canary behind pid.tmp.x stays, the link and the lock dir go through the twin',
      fs.existsSync(s.join('outside', 'canary.txt')) && !fs.existsSync(d) && r.stderr === '', `kept=${fs.existsSync(s.join('outside', 'canary.txt'))} lock=${fs.existsSync(d)} stderr=${JSON.stringify(r.stderr)}`);
    // the same glob name through the twin only: a name that resolves outside the lock dir (a link in a symlinked dir) is not reachable by a relative glob
  }
  {
    // lock-glob: pid.tmp.x is a DIRECTORY holding a canary: the twin refuses that name loudly (is-directory); nothing below it is removed
    const { s, d } = lockScene('lockglob-dir', ['pid', 'runner']);
    fs.mkdirSync(path.join(d, 'pid.tmp.x'));
    fs.writeFileSync(path.join(d, 'pid.tmp.x', 'canary.txt'), 'keep');
    const r = bashRaw(s, `RS_LOCK_INIT_BOUND=10\n${fns}\nrs_lock_drop_dir ${q(d)}; echo "ret=$?"\n`);
    check('lock-glob (directory name): the twin refuses pid.tmp.x (is-directory) with its stderr line, the canary and the lock dir stay',
      reason(r.stderr) === 'is-directory' && fs.existsSync(path.join(d, 'pid.tmp.x', 'canary.txt')) && fs.existsSync(d), `reason=${reason(r.stderr)} stderr=${JSON.stringify(r.stderr)}`);
  }
  {
    // rs_lock_restore (582): the claimed dir is removed through the twin with its parent as root
    const s = rmScene('restorespy');
    const fns2 = ['rs_lock_dir_ok', 'rs_dir_age', 'rs_rmdir_below', 'rs_lock_drop_dir', 'rs_mkdir_excl', 'rs_lock_restore'].map((n) => extractOr('bin/run-suites-proc.sh', n)).join('\n');
    const moved = s.join('top', 'moved');
    const lock = s.join('top', 'lock');
    fs.mkdirSync(moved);
    for (const f of ['run_id', 'runner', 'pgids', 'pid']) fs.writeFileSync(path.join(moved, f), f === 'pid' ? '77\n' : 'x');
    const shim = s.join('mvshim');
    fs.mkdirSync(shim);
    fs.writeFileSync(path.join(shim, 'mv'), '#!/bin/sh\ncase "$2" in */pgids) exit 1 ;; esac\nexec /bin/mv "$@"\n', { mode: 0o755 });
    const log = s.join('spy.log');
    const topReal = fs.realpathSync(s.join('top'));
    const r = bashRaw(s, `PATH=${q(shim)}:$PATH\nRS_LOCK_INIT_BOUND=10\nRS_EEXIST_RC=17\n${fns2}\n${spyHead(log)}rs_lock_restore ${q(moved)} ${q(lock)}; echo "ret=$?"\n`);
    check('run-suites-proc.sh:582 rs_lock_restore: the claimed dir is removed through the twin with its parent as root (spy)',
      readLog(log) === `DIR ${topReal}/lock ${topReal}`, `got ${JSON.stringify(readLog(log))} stderr=${JSON.stringify(r.stderr)}`);
  }
}

// osbx_wipe: the twin with --one-file-system, the target and the base dir / the registered prefix as root
{
  const s = rmScene('osbx-new');
  const stubs = [
    'osbx_err() { echo "outer-sandbox: $*" >&2; }',
    'osbx_canon() { realpath -m -- "$1" 2>/dev/null; }',
    'osbx_forbidden() { OSBX_WHY=""; case "$1" in /|/home|/root|/usr|/etc) OSBX_WHY="protected path"; return 0;; esac; return 1; }',
    `OSBX_HOST_PATH=${q(process.env.PATH)}`,
    'OSBX_META=meta; OSBX_MARKER=marker',
  ].join('\n');
  const prefixFile = path.join(ROOT, '_shared', 'bin', 'outer-sandbox-prefix.sh');
  const base = fs.realpathSync(s.join('top'));
  const mkRun = (name) => {
    const d = path.join(base, name);
    fs.mkdirSync(path.join(d, 'meta'), { recursive: true });
    fs.writeFileSync(path.join(d, 'meta', 'marker'), 'x');
    fs.writeFileSync(path.join(d, 'f'), 'x');
    return d;
  };
  const head = (b) => `${stubs}\nOSBX_BASE=${q(b)}\n. ${q(prefixFile)}\n`;
  let d = mkRun('run.SpY123');
  let log = s.join('spy.log');
  let r = bashRaw(s, `${head(base)}a1_rm_guard_tree() { printf 'TREE %s\\n' "$*" >> ${q(log)}; }\nosbx_rm_run_dir ${q(d)}; echo "ret=$?"\n`);
  check('outer-sandbox-prefix.sh:26 osbx_rm_run_dir: osbx_wipe calls the twin with --one-file-system, the run dir and OSBX_BASE as root (spy)',
    readLog(log) === `TREE --one-file-system ${d} ${base}`, `got ${JSON.stringify(readLog(log))} stderr=${JSON.stringify(r.stderr)}`);
  // a base that is an ancestor of $HOME (not of the account home): the twin refuses, the run dir stays
  d = mkRun('run.EnvHom');
  fs.mkdirSync(path.join(base, 'hb'));
  r = bashRaw(s, `${head(base)}osbx_rm_run_dir ${q(d)}; echo "ret=$?"\n`, { HOME: path.join(base, 'hb') });
  check('outer-sandbox-prefix.sh:26 osbx_rm_run_dir: a base above $HOME is refused by the twin, the run dir stays', reason(r.stderr) === 'root-protected' && fs.existsSync(path.join(d, 'f')), `reason=${reason(r.stderr)} stderr=${JSON.stringify(r.stderr)}`);
  // review round 1 (F5): the refusal comes before the chmod that opens read-only dirs; the mode of a dir inside the refused run dir stays
  d = mkRun('run.ModeKp');
  const closedDir = path.join(d, 'closed');
  fs.mkdirSync(closedDir);
  fs.chmodSync(closedDir, 0o500);
  r = bashRaw(s, `${head(base)}osbx_rm_run_dir ${q(d)}; echo "ret=$?"\n`, { HOME: path.join(base, 'hb') });
  const keptMode = fs.statSync(closedDir).mode & 0o777;
  fs.chmodSync(closedDir, 0o700);
  check('outer-sandbox-prefix.sh:26 osbx_rm_run_dir: a run dir refused by the twin keeps its modes (check before chmod)', reason(r.stderr) === 'root-protected' && keptMode === 0o500, `reason=${reason(r.stderr)} mode=${keptMode.toString(8)}`);
  const pfx = path.join(base, 'prefix');
  fs.mkdirSync(pfx);
  const pd = path.join(pfx, 'a1-outer-Sp1234');
  fs.mkdirSync(pd);
  fs.writeFileSync(path.join(pd, 'f'), 'x');
  const ino = spawnSync('stat', ['-c', '%d:%i', pd], { encoding: 'utf8' }).stdout.trim();
  log = s.join('spy2.log');
  r = bashRaw(s, `${head(base)}OSBX_PFX_DIRS=(${q(`${pd}|${ino}|${pfx}`)})\na1_rm_guard_tree() { printf 'TREE %s\\n' "$*" >> ${q(log)}; }\nosbx_rm_prefix_dir ${q(pd)}; echo "ret=$?"\n`);
  check('outer-sandbox-prefix.sh:26 osbx_rm_prefix_dir: osbx_wipe calls the twin with the registered prefix as root (spy)',
    readLog(log) === `TREE --one-file-system ${pd} ${pfx}`, `got ${JSON.stringify(readLog(log))} stderr=${JSON.stringify(r.stderr)}`);
}

// a script without its twin refuses with rc 2 before anything runs
{
  const s = rmScene('twin-missing');
  const copy = (rel, withTwin) => {
    const dir = s.join(withTwin ? 'with' : 'without');
    fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, rel), path.join(dir, rel));
    if (withTwin) { fs.mkdirSync(path.join(dir, '_shared', 'bin'), { recursive: true }); fs.copyFileSync(TWIN, path.join(dir, '_shared', 'bin', 'rm-guard.sh')); }
    return path.join(dir, rel);
  };
  const hex = 'a'.repeat(64);
  const arch = s.join('fake.tgz');
  fs.writeFileSync(arch, 'x');
  const sh = (args) => spawnSync('bash', args, { cwd: s.dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: s.join('home'), TMPDIR: s.tmp } });
  const noTwin = (r) => r.status === 2 && /rm-guard\.sh/.test(r.stderr);
  const gl = sh([copy('bin/ci-install-gitleaks.sh', false), '8.30.1', hex, s.join('dest'), '--archive', arch]);
  check('ci-install-gitleaks.sh without its twin: rc 2 with the twin named, no work dir was made', noTwin(gl) && fs.readdirSync(s.tmp).length === 0, `rc=${gl.status} stderr=${JSON.stringify(gl.stderr)} tmp=${JSON.stringify(fs.readdirSync(s.tmp))}`);
  const glOk = sh([copy('bin/ci-install-gitleaks.sh', true), '8.30.1', hex, s.join('dest'), '--archive', arch]);
  check('ci-install-gitleaks.sh with its twin next to it: runs on (checksum mismatch, rc 1), the work dir is gone again', glOk.status === 1 && /checksum mismatch/.test(glOk.stderr) && fs.readdirSync(s.tmp).length === 0, `rc=${glOk.status} stderr=${JSON.stringify(glOk.stderr)}`);
  const at = sh([copy('bin/affected-trace.sh', false), '--out', s.join('out')]);
  check('affected-trace.sh without its twin: rc 2 with the twin named', noTwin(at), `rc=${at.status} stderr=${JSON.stringify(at.stderr)}`);
  const proc = sh(['-c', `. ${q(copy('bin/run-suites-proc.sh', false))}; echo "after-source rc=$?"`]);
  check('run-suites-proc.sh without its twin: sourcing returns 2 with the twin named', /after-source rc=2/.test(proc.stdout) && /rm-guard\.sh/.test(proc.stderr), `stdout=${JSON.stringify(proc.stdout)} stderr=${JSON.stringify(proc.stderr)}`);
  const procOk = sh(['-c', `. ${q(copy('bin/run-suites-proc.sh', true))}; echo "after-source rc=$?"; type a1_rm_guard_tree >/dev/null && echo twin-loaded`]);
  check('run-suites-proc.sh with its twin next to it: sourcing returns 0 and defines the twin functions', /after-source rc=0/.test(procOk.stdout) && /twin-loaded/.test(procOk.stdout), `stdout=${JSON.stringify(procOk.stdout)} stderr=${JSON.stringify(procOk.stderr)}`);
}

if (spawnSync('sh', ['-c', 'command -v strace'], { encoding: 'utf8' }).status !== 0) console.log('SKIP  affected-trace.sh:105 (rm -f "$rcf" in trace_one): strace is not installed; the site is not driven by this case on any host');

finish();
