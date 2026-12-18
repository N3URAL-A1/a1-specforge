'use strict';
// Follow-ups of PR #284 (Wave 3 PR, lane gate), checks FX3-*: the gate-log lock held by a gate command (spec 057).
//   a. a hold above 30 s can be stolen: every write that trusts the hold checks the owner token first (line append, rows append)
//   b. contention: `log_locked` (exit 2, JSON reason), no second wait at exit, SIGINT/SIGTERM release the hold
// Real library objects in child processes (the hold needs the facade hook), real facade for the CLI cases.
//
//   node fix3-checks.cjs          (run by run-tests.sh)

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { newRepo, cli, head, writeFindings, ROOT, t, assert, summary } = require('./gate-lib.cjs');

const GL = path.join(ROOT, '_shared', 'lib', 'gate-log.cjs');
const ROWS = path.join(ROOT, '_shared', 'lib', 'review-rows.cjs');
const REG = path.join(ROOT, '_shared', 'gates-registry.md');
const SCOPE = 'pr-1';
const SLOW_BUDGET_MS = 15000; // one retry period is 10 s; two would be 20 s
const FIRST_ROW = { v: 1, t: 'finding', round: 1, key: '1.1', reviewer: 'reinhard', sev: 'M', class: 'a-b', caused: false };

const gateLog = () => require('../../_shared/lib/gate-log.cjs');
const logFile = (repo) => path.join(repo, '.a1', 'phases', SCOPE, 'gate-log.jsonl');
const rowsFile = (repo) => path.join(repo, '.a1', 'phases', SCOPE, 'review-rows.jsonl');
const lockDirOf = (repo) => gateLog().lockDirFor(gateLog().gitContext(repo).commonDir);
// Frees a lock this test planted or left behind through the library's own release (it removes the lock only for the owner token).
const dropLock = (repo, token) => gateLog().releaseLock({ dir: lockDirOf(repo), token });

// A child that installs the facade hook like a gate command and takes the hold; `body` runs with `gl`, `rows`, `ctx`, `lockDir`.
function child(repo, body) {
  const script = `
    const fs = require('fs'); const path = require('path');
    const [GL, ROWS, REG] = process.argv.slice(1);
    const gl = require(GL); const rows = require(ROWS);
    gl.installGateLog(['review', 'round', '--kind', 'pr', '--blockers', '0', '--majors', '0', '--phase', 'pr-1'], fs.readFileSync(REG, 'utf8'));
    const ctx = gl.gitContext(process.cwd());
    const held = gl.holdLockForLog(ctx);
    const lockDir = gl.lockDirFor(ctx.commonDir);
    ${body}`;
  const r = spawnSync(process.execPath, ['-e', script, GL, ROWS, REG], { cwd: repo, encoding: 'utf8', timeout: 60000, env: { ...process.env, HOME: path.join(path.dirname(repo), 'home') } });
  return { code: r.status, signal: r.signal, out: r.stdout || '', err: r.stderr || '' };
}
const STEAL = "fs.writeFileSync(path.join(lockDir, 'owner'), 'other:1');";

// --- a: the held lock is verified before every write that trusts it ---------------------------------------------------
t('FX3-STOLEN-LINE a held lock taken over by another process: the gate line is not appended (no forked chain), the error names it', () => {
  const repo = newRepo('fx3-line');
  const r = child(repo, `${STEAL} console.log('held=' + held.ok);`);
  assert(r.out.includes('held=true'), `setup: ${r.out}${r.err}`.slice(0, 300));
  assert(!fs.existsSync(logFile(repo)), 'a line was appended under a lock that was no longer ours');
  assert(/taken over/.test(r.err), `stderr should name the lost lock: ${r.err}`.slice(0, 300));
  const foreign = fs.readFileSync(path.join(lockDirOf(repo), 'owner'), 'utf8');
  dropLock(repo, 'other:1'); // in the hull the lock dir is one shared path: the next case must not wait for this one
  assert(foreign === 'other:1', 'the foreign lock was removed');
});

t('FX3-OWNED-LINE neighbour: an owned hold appends its line and frees the lock', () => {
  const repo = newRepo('fx3-line-ok');
  const r = child(repo, "console.log('held=' + held.ok);");
  assert(r.out.includes('held=true'), `${r.out}${r.err}`.slice(0, 300));
  assert(fs.readFileSync(logFile(repo), 'utf8').split('\n').filter((l) => l !== '').length === 1, 'the line is missing');
  assert(!fs.existsSync(lockDirOf(repo)), 'the lock is still there');
});

t('FX3-STOLEN-ROWS a held lock taken over by another process: the rows append throws log_lock_lost and writes nothing', () => {
  const repo = newRepo('fx3-rows');
  const r = child(repo, `${STEAL} try { rows.appendRows(ctx.root, 'pr-1', [], [${JSON.stringify(FIRST_ROW)}]); console.log('written'); } catch (e) { console.log('reason=' + e.reason + ' usage=' + e.usage); }`);
  dropLock(repo, 'other:1');
  assert(r.out.includes('reason=log_lock_lost') && r.out.includes('usage=true'), `${r.out}${r.err}`.slice(0, 300));
  assert(!fs.existsSync(rowsFile(repo)), 'the rows file was written under a lost lock');
});

t('FX3-OWNED-ROWS neighbour: an owned hold appends the rows', () => {
  const repo = newRepo('fx3-rows-ok');
  const r = child(repo, `rows.appendRows(ctx.root, 'pr-1', [], [${JSON.stringify(FIRST_ROW)}]); console.log('written');`);
  assert(r.out.includes('written') && fs.existsSync(rowsFile(repo)), `${r.out}${r.err}`.slice(0, 300));
});

t('FX3-NOHOLD-ROWS without a hold there is nothing to verify: appendRows works (direct library use)', () => {
  const repo = newRepo('fx3-nohold');
  const ctx = gateLog().gitContext(repo);
  require('../../_shared/lib/review-rows.cjs').appendRows(ctx.root, SCOPE, [], [FIRST_ROW]);
  assert(fs.existsSync(rowsFile(repo)), 'rows file');
});

// --- b: contention and signals ---------------------------------------------------------------------------------------
t('FX3-CONTENTION a lock held by another call: exit 2 log_locked as JSON, one wait only (no second wait at exit), nothing written', () => {
  const repo = newRepo('fx3-busy');
  writeFindings(repo, { major: [{ class: 'a-b' }] });
  const lockDir = lockDirOf(repo);
  fs.mkdirSync(lockDir);
  fs.writeFileSync(path.join(lockDir, 'owner'), 'busy:1');
  const t0 = Date.now();
  const r = cli(repo, ['review', 'round', '--kind', 'pr', '--findings', head(repo), '--phase', SCOPE]);
  const ms = Date.now() - t0;
  assert(r.code === 2, `exit ${r.code}: ${r.out}${r.err}`.slice(0, 300));
  assert(JSON.parse(r.out.split('\n')[0]).reason === 'log_locked', `reason: ${r.out}`.slice(0, 200));
  assert(ms < SLOW_BUDGET_MS, `the call took ${ms} ms: the exit-time append waited a second time`);
  assert(/was not logged/.test(r.err), `stderr: ${r.err}`.slice(0, 300));
  assert(!fs.existsSync(rowsFile(repo)) && !fs.existsSync(logFile(repo)), 'something was written while the lock was held elsewhere');
  assert(fs.readFileSync(path.join(lockDir, 'owner'), 'utf8') === 'busy:1', 'the other lock was removed');
  dropLock(repo, 'busy:1');
  assert(cli(repo, ['review', 'round', '--kind', 'pr', '--findings', head(repo), '--phase', SCOPE]).code === 0, 'the call works once the lock is free');
});

for (const sig of ['SIGTERM', 'SIGINT']) {
  t(`FX3-SIGNAL-${sig} ${sig} releases the held lock and the process still dies by the signal`, () => {
    const repo = newRepo(`fx3-${sig.toLowerCase()}`);
    const r = child(repo, `console.log('held=' + held.ok + ' dir=' + fs.existsSync(lockDir)); process.kill(process.pid, '${sig}'); setTimeout(() => {}, 5000);`);
    assert(r.out.includes('held=true dir=true'), `setup: ${r.out}${r.err}`.slice(0, 300));
    assert(r.signal === sig, `the process must die by ${sig}, got code ${r.code} signal ${r.signal}`);
    assert(!fs.existsSync(lockDirOf(repo)), 'the lock directory was left behind');
  });
}

summary();
