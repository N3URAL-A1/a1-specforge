'use strict';

// verify-hull-twin.cjs: the hull's sourced helpers travel with the hull (spec 046 review round 1, F1). The hull sources
// outer-sandbox-prefix.sh AND rm-guard.sh outside the sandbox, so a PR that changes only the shell twin is a hull change, and the
// export of the base commit must carry the twin; a hull started from the export without it ends with exit 97. The cases use the REAL
// verify-wrapper functions (hullChanged, exportHull) on a scratch git repo holding copies of the REAL hull files, and source the
// REAL exported hull in a child bash. Expectations are literals; only the answers come from the code.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { check, eq, done } = require('../lib.cjs');

const LIB = process.argv[2];
const BIN = path.join(LIB, '..', 'bin');
const { mkWork, rmTree } = require(path.join(__dirname, '../../lib', 'safe-tmp.cjs'));
const WORK = fs.realpathSync(mkWork('verify-hull-twin'));
const vw = require(path.join(LIB, 'verify-wrapper.cjs'));
const HULL_FILES = ['outer-sandbox.sh', 'outer-sandbox-prefix.sh', 'rm-guard.sh'];

function git(repo, args) {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

// a repo whose base commit holds the three real hull files, plus a second commit that changes ONE named hull file
function scene(label, changedFile) {
  const repo = path.join(WORK, label);
  fs.mkdirSync(path.join(repo, '_shared', 'bin'), { recursive: true });
  git(repo, ['init', '-q', '-b', 'main']);
  for (const f of HULL_FILES) fs.copyFileSync(path.join(BIN, f), path.join(repo, '_shared', 'bin', f));
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'base']);
  const base = git(repo, ['rev-parse', 'HEAD']);
  fs.appendFileSync(path.join(repo, '_shared', 'bin', changedFile), '\n# changed by the PR\n');
  git(repo, ['commit', '-q', '-am', 'pr']);
  return { repo, base, head: git(repo, ['rev-parse', 'HEAD']) };
}

// sources the exported hull in a child bash and prints the load status
const DRIVER = path.join(WORK, 'source-hull.sh');
fs.writeFileSync(DRIVER, ['#!/usr/bin/env bash', '. "$1" >/dev/null 2>"$2"', 'echo "rc=$?"', ''].join('\n'), { mode: 0o755 });

for (const f of HULL_FILES) {
  const s = scene(`chg-${f.replace(/\W/g, '')}`, f);
  eq(`F1 a PR that changes only ${f} is a hull change`, vw.hullChanged(s.repo, s.base, s.head), true);
}
{
  const s = scene('nochg', 'outer-sandbox.sh');
  eq('F1 base against itself is no hull change', vw.hullChanged(s.repo, s.base, s.base), false);
}
{
  const s = scene('export', 'rm-guard.sh');
  const tmp = path.join(WORK, 'export-tmp');
  fs.mkdirSync(tmp, { mode: 0o700 });
  const ex = vw.exportHull({ project: s.repo, sha: s.base }, tmp, 'f1');
  try {
    const dir = path.dirname(ex.bin);
    eq('F1 the export holds all three hull files', fs.readdirSync(dir).sort(), [...HULL_FILES].sort());
    const errFile = path.join(WORK, 'source.err');
    const r = spawnSync('bash', [DRIVER, ex.bin, errFile], { encoding: 'utf8' });
    const err = fs.existsSync(errFile) ? fs.readFileSync(errFile, 'utf8') : '';
    check('F1 the hull started from the export loads its helpers (no exit 97)', r.stdout.trim() === 'rc=0', `${r.stdout.trim()} ${err.slice(0, 300)}`);
  } finally { ex.release(); }
}

// ---- spec 065 wave 1 (FR-015): the report helper travels with the hull -------------------------------------------------------------------
// The expected files are literals. HULL_PATHS itself is not exported, so the list is pinned through the REAL hullChanged (a changed file counts)
// and the REAL exportHull (exactly these files, by base name, come out and nothing else).
const SHARED = path.join(LIB, '..');
const REPO = path.join(SHARED, '..');
const REPORT_SH = '_shared/bin/outer-sandbox-report.sh';
const HELPER = '_shared/bin/outer-bug-report.cjs';
const OLD_HULL = ['_shared/bin/outer-sandbox.sh', '_shared/bin/outer-sandbox-prefix.sh', '_shared/bin/rm-guard.sh'];
const NEW_HULL = [REPORT_SH, HELPER, '_shared/lib/bug-report-file.cjs', '_shared/lib/bug-report-git.cjs', '_shared/lib/path-trust.cjs',
  '_shared/lib/io-frontmatter.cjs', '_shared/lib/io-nested-frontmatter.cjs', '_shared/lib/io-scalar.cjs', '_shared/lib/fs-safe.cjs', '_shared/lib/rm-guard.cjs'];
const ALL_HULL = [...OLD_HULL, ...NEW_HULL];
const DECOY = '_shared/lib/not-part-of-the-hull.cjs';

// a repo whose base commit holds `files` (copied from the real tree) and a decoy, plus a second commit that changes ONE file
function sceneOf(label, files, changedRel) {
  const repo = path.join(WORK, label);
  for (const rel of [...files, DECOY]) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    if (rel === DECOY) fs.writeFileSync(path.join(repo, rel), '// decoy\n'); else fs.copyFileSync(path.join(REPO, rel), path.join(repo, rel));
  }
  git(repo, ['init', '-q', '-b', 'main']);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'base']);
  const base = git(repo, ['rev-parse', 'HEAD']);
  fs.appendFileSync(path.join(repo, changedRel), '\n# changed by the PR\n');
  git(repo, ['commit', '-q', '-am', 'pr']);
  return { repo, base, head: git(repo, ['rev-parse', 'HEAD']) };
}

// exports the base with the runner `wrapper` and returns the sorted file names, the hull started from the export (the status line) and the directory
function exportAndStart(wrapper, s, label) {
  const tmp = path.join(WORK, `tmp-${label}`);
  fs.mkdirSync(tmp, { mode: 0o700 });
  const ex = wrapper.exportHull({ project: s.repo, sha: s.base }, tmp, label);
  try {
    const dir = path.dirname(ex.bin);
    const errFile = path.join(WORK, `${label}.err`);
    const r = spawnSync('bash', [DRIVER, ex.bin, errFile], { encoding: 'utf8' });
    return { names: fs.readdirSync(dir).sort(), started: r.stdout.trim(), err: fs.existsSync(errFile) ? fs.readFileSync(errFile, 'utf8').slice(0, 300) : '' };
  } finally { ex.release(); }
}

// every file the helper loads, transitively, as repo-relative paths (the entry included)
function closureOf(root, entry) {
  const seen = new Set();
  const todo = [entry];
  while (todo.length > 0) {
    const rel = todo.pop();
    if (seen.has(rel)) continue;
    seen.add(rel);
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    for (const m of src.matchAll(/require\('(\.[^']+)'\)/g)) todo.push(path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1])));
  }
  return [...seen].sort();
}
const baseNames = (list) => list.map((rel) => path.basename(rel));
const closure = closureOf(REPO, HELPER);
const carriesClosure = (names) => closure.every((rel) => names.includes(path.basename(rel)));

for (const rel of NEW_HULL) {
  const s = sceneOf(`chg-new-${rel.replace(/\W/g, '')}`, ALL_HULL, rel);
  eq(`TW-1 a PR that changes only ${rel} is a hull change`, vw.hullChanged(s.repo, s.base, s.head), true);
}
{
  const s = sceneOf('chg-decoy', ALL_HULL, DECOY);
  eq('TW-1b a PR that changes only a file outside the list is no hull change', vw.hullChanged(s.repo, s.base, s.head), false);
}
{
  const s = sceneOf('export-new', ALL_HULL, REPORT_SH);
  const r = exportAndStart(vw, s, 'tw2');
  eq('TW-2 the export of a base commit holds exactly the 13 hull files, by base name (no decoy)', r.names, baseNames(ALL_HULL).sort());
  check('TW-5d every module the helper loads is carried by the export of the real runner (a missing closure entry goes red here)', carriesClosure(r.names), `names: ${r.names.join(' ')}`);
  check('TW-2b the hull started from that export loads its helpers (no exit 97)', r.started === 'rc=0', `${r.started} ${r.err}`);
}
// the runner that does not know the new files: a copy of _shared whose HULL_PATHS is the old list of three
const copyOfShared = (label) => { const to = path.join(WORK, label, '_shared'); fs.cpSync(SHARED, to, { recursive: true }); return to; };
const patchedWrapper = (label, edit) => {
  const root = copyOfShared(label);
  const file = path.join(root, 'lib', 'verify-wrapper.cjs');
  const text = fs.readFileSync(file, 'utf8');
  const next = edit(text);
  check(`TW setup: the copy for ${label} was changed`, next !== text);
  fs.writeFileSync(file, next);
  return require(file);
};
const LIST_RE = /const HULL_PATHS = Object\.freeze\(\[[\s\S]*?\]\);/;
{
  const old = patchedWrapper('old-runner', (t) => t.replace(LIST_RE, () => `const HULL_PATHS = Object.freeze(${JSON.stringify(OLD_HULL)});`));
  const s = sceneOf('export-old-runner', ALL_HULL, REPORT_SH);
  const r = exportAndStart(old, s, 'tw3');
  eq('TW-3 an old runner exports only the three files it knows from a new base', r.names, baseNames(OLD_HULL).sort());
  check('TW-3b the hull started from that export still starts (the new files are optional)', r.started === 'rc=0', `${r.started} ${r.err}`);
}
check('TW-4 the base names of the hull files are unique (the export is flat)', new Set(baseNames(ALL_HULL)).size === ALL_HULL.length);
{
  eq('TW-5 the modules the helper really loads are exactly the .cjs files of the new list', closure, NEW_HULL.filter((rel) => rel.endsWith('.cjs')).sort());
  // the REAL closure: a child node loads the helper and lists the modules it holds in require.cache (the source scan above stays as an addition)
  const loaded = spawnSync(process.execPath, ['-e', 'require(process.argv[1]); console.log(Object.keys(require.cache).join("\\n"))', path.join(REPO, HELPER)], { encoding: 'utf8', cwd: WORK });
  const real = loaded.stdout.split('\n').filter((f) => f.startsWith(`${fs.realpathSync(REPO)}${path.sep}`)).map((f) => path.relative(fs.realpathSync(REPO), f).split(path.sep).join('/')).sort();
  check('TW-5e the child node that loaded the helper answered', loaded.status === 0 && real.length > 0, `status ${loaded.status} ${loaded.stderr.slice(0, 200)}`);
  eq('TW-5f the modules the helper really holds in require.cache are exactly the .cjs files of the new list', real, NEW_HULL.filter((rel) => rel.endsWith('.cjs')).sort());
  const listed = spawnSync('bash', ['-c', '. "$1"; printf "%s\\n" "${OSBX_REPORT_MODULES[@]}"', '_', path.join(REPO, REPORT_SH)], { encoding: 'utf8' });
  eq('TW-5c the shell list OSBX_REPORT_MODULES is the same closure', listed.stdout.split('\n').filter((l) => l !== '').map((l) => `_shared/${l}`).sort(), closure);
  // mutant: one closure entry removed from HULL_PATHS of a copy of the runner: its export no longer carries the closure
  const cut = patchedWrapper('cut-runner', (t) => t.replace("'_shared/lib/io-scalar.cjs', ", () => ''));
  const r = exportAndStart(cut, sceneOf('export-cut', ALL_HULL, REPORT_SH), 'tw5m');
  check('TW-5m mutant (one closure entry removed from HULL_PATHS): the export misses a module of the closure, so TW-5d goes red', !carriesClosure(r.names), `names: ${r.names.join(' ')}`);
}

rmTree(WORK);
done();
