'use strict';

// registry-lock-home.cjs <worktree-registry.cjs> <fake home dir>
// The real registry is ~/.a1-worktrees-registry.json, directly in the account home, and the deletion guard
// (rm-guard.cjs) refuses every root that is the home itself. A registry lock FILE next to the registry could
// therefore never be removed there: the first command would leave it behind and print a FAIL rm-guard line.
// This case runs two registry transactions with the account home stubbed to a scene dir (os.userInfo, the
// account database rm-guard reads; never a real path) and checks that nothing is refused and nothing is left.
// Red-making change: the transaction locks `<registry>.lock` in the registry's own directory.

const fs = require('fs');
const os = require('os');
const path = require('path');

const [registryLib, home] = process.argv.slice(2);
const realUserInfo = os.userInfo;
os.userInfo = (o) => ({ ...realUserInfo.call(os, o), homedir: home });
process.env.HOME = home;
process.env.A1_WORKTREE_REGISTRY = path.join(home, '.a1-worktrees-registry.json');

function check(name, cond, detail) {
  console.log(cond ? `PASS  ${name}` : `FAIL  ${name}${detail === undefined ? '' : `: ${detail}`}`);
}
function filesBelow(dir, rel = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? filesBelow(path.join(dir, e.name), r) : [r];
  });
}

const realWrite = process.stderr.write;
let stderr = '';
process.stderr.write = (chunk) => { stderr += String(chunk); return true; };
let threw = null;
try {
  const R = require(registryLib);
  const add = (id) => R.registryTransaction((reg) => ({ registry: { ...reg, worktrees: [...reg.worktrees, { id }] } }));
  add('first');
  add('second');
} catch (e) {
  threw = e && e.message;
} finally {
  process.stderr.write = realWrite;
}

const files = filesBelow(home);
let ids = null;
try { ids = JSON.parse(fs.readFileSync(process.env.A1_WORKTREE_REGISTRY, 'utf8')).worktrees.map((w) => w.id).join(','); } catch (e) { ids = `unreadable: ${e.message}`; }
check('RH1 registry in the account home: both transactions wrote', threw === null && ids === 'first,second', `threw ${threw} ids ${ids}`);
check('RH2 registry in the account home: no deletion was refused', !stderr.includes('FAIL rm-guard'), JSON.stringify(stderr.slice(0, 300)));
check('RH3 registry in the account home: only the registry file is left', files.join(',') === '.a1-worktrees-registry.json', JSON.stringify(files));
