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

rmTree(WORK);
done();
