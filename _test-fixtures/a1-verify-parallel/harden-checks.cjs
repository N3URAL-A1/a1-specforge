'use strict';
// a1-verify-parallel, part 4: hardening of the pool (backlog of wave 19, findings 1 to 4). Black-box through the real runVerify (see scene.cjs).
// Cases: VP-HARD-STALL and VP-HARD-REFREEZE (finding 1; REFREEZE: a helper keeps stopping the runner, only SIGKILL of runner and suite group ends it), VP-HARD-FIFO, VP-HARD-SYMLINK and VP-HARD-BIGFILE (a pid file the reaper must not trust), VP-HARD-EXIT-STATUS and VP-HARD-EXIT-SIGNAL (finding 2), VP-HARD-ORPHAN (finding 3), VP-HARD-SPAWNERR-FIRST (finding 4).
// Every stub process of a case carries a token unique to the case in its argv (the base name of its private directory, part of the command id), so a signal
// to a pid is sent only after `ps` shows the stub script AND that token.
//
// Every case works on a private copy of _shared (libCopy), so the paths in `ps` carry a marker that only this case owns. Signals go ONLY to
// processes this case started and only after `ps` shows the marker (or the stub name and its id) in the arguments of that very pid: never by pattern,
// never to a pid read from somewhere else. A case stops what it started in a finally block, whatever the verdict (ownedKill: SIGCONT, then SIGKILL).
// A stub pool (stubPool) plays the pool process of the tree under test where the real one cannot be made to misbehave: it prints a valid result line and
// then exits non-zero or by signal; it answers with a spawnError entry while it exits 0. It reads the same spec on stdin as the real pool.
// Red against the current code: a stopped pool is only SIGTERMed (stays), a parsable stdout counts whatever the exit status, an orphan pool notices its
// dead parent only when a job ends, a spawnError entry of a living pool lets the commands before it start.

const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const T = require('./scene.cjs');

const POLL_MS = 100;
const GONE_WAIT_MS = 3000; // how long after the run a process of the case may still be alive
const ORPHAN_WAIT_MS = 5000; // finding 3: the stubs must be gone this long after the parent was killed
const START_WAIT_MS = 20000; // how long the case waits for its own stubs to start
const STALL_TIMEOUT_MS = 2000; // time limit of each stalled-case command: the sum of limit and grace is 24 s on the current code
const STALL_BOUND_MS = 15000; // the stalled run must end within this: the pool limit is 12 s (one round of limit plus grace); a reaper that needs its 5 s wait (no SIGCONT) or the old sum (24 s) is over it
const REFREEZE_BOUND_MS = 30000; // the pool limit (12 s) plus the reaper wait (5 s) plus the time of a loaded host
const LONG_MS = 120000;
const OK_RESULT = { status: 0, signal: null, timedOut: false, hardKilled: false, durationMs: 5 };

function sleep(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
const argsOf = (pid) => cp.spawnSync('ps', ['-ww', '-o', 'args=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
/** A pid that is running (a zombie does not count: it is dead, only not collected yet). */
function alive(pid) {
  const r = cp.spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() !== '' && !r.stdout.trim().startsWith('Z');
}
/** Ends a process the case started: only when its arguments still contain every needle (the pid was not reused). SIGCONT first, a stopped process takes no SIGKILL action before. */
function ownedKill(pid, needles) {
  if (!Number.isInteger(pid) || pid <= 1 || !alive(pid)) return;
  const args = argsOf(pid);
  if (!needles.every((n) => args.includes(n))) return;
  for (const sig of ['SIGCONT', 'SIGKILL']) { try { process.kill(pid, sig); } catch (_e) { /* ended meanwhile */ } }
}
function waitFor(cond, ms) {
  for (let t = 0; t < ms && !cond(); t += POLL_MS) sleep(POLL_MS);
  return cond();
}
function lines(file) {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); } catch (_e) { return []; }
}
/** [{id, pid}] of the stub suites of this case (bin/stub.cjs writes `<id> <pid>` at its start). */
const stubPids = (log) => lines(path.join(log, 'pids.log')).map((l) => { const [id, pid] = l.split(' '); return { id, pid: Number(pid) }; });
/** { runner, pool } pids that the stallpool stub froze, recorded as `<what> <pid>`. */
const stalled = (log) => Object.fromEntries(lines(path.join(log, 'stalled.log')).map((l) => { const [k, v] = l.split(' '); return [k, Number(v)]; }));

/** A private copy of _shared, with the pool file replaced when `poolSource` is given. root = the marker of the case. */
function libCopy(label, poolSource) {
  const root = T.mkWork(label);
  fs.cpSync(T.SHARED, path.join(root, '_shared'), { recursive: true });
  const lib = path.join(root, '_shared', 'lib');
  if (poolSource) fs.writeFileSync(path.join(lib, 'verify-parallel-pool.cjs'), poolSource);
  return { root, lib };
}

/**
 * Source of a stub pool. `lingering`: it starts one real group runner with a long suite (the way the real pool does, its pid goes into spec.pidFile and into
 * $A1_VP_LOG/runner.pid) and waits until that suite runs. `answer(spec)` is JS text that returns the done list. `tail` is the JS text of how it ends.
 */
function stubPool({ lingering, answer, tail, token = 'x', emit = true }) {
  return `'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const spec = JSON.parse(fs.readFileSync(0, 'utf8'));
const log = process.env.A1_VP_LOG;
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
if (${lingering ? 'true' : 'false'}) {
  const j = spec.jobs[0];
  const specFile = path.join(log, 'lingering-spec.json'); // a file as stdin: a pipe write needs the event loop, which the sleeps below block
  fs.writeFileSync(specFile, JSON.stringify({ argv: ['node', 'bin/stub.cjs', 'lingering${token}', '${LONG_MS}', 'hang'], cwd: j.cwd, stdoutFile: j.stdoutFile + '.l', stderrFile: j.stderrFile + '.l', timeoutMs: ${LONG_MS} }));
  const runner = cp.spawn(process.execPath, [spec.runnerFile, spec.flag], { stdio: [fs.openSync(specFile, 'r'), 'ignore', 'ignore'] });
  globalThis.runnerPid = runner.pid;
  fs.appendFileSync(spec.pidFile, runner.pid + '\\n');
  fs.appendFileSync(path.join(log, 'runner.pid'), runner.pid + '\\n');
  for (let i = 0; i < 100 && !fs.existsSync(path.join(log, 'pids.log')) ; i += 1) sleep(100);
  for (let i = 0; i < 100 && !fs.readFileSync(path.join(log, 'pids.log'), 'utf8').includes('lingering${token}'); i += 1) sleep(100);
}
const ok = ${JSON.stringify(OK_RESULT)};
const done = ${answer};
if (${emit}) fs.writeSync(1, JSON.stringify({ done }) + '\\n');
${tail}
`;
}

/** What a case leaves behind: stops (ownedKill) every process of the stub list, the runners of runner.pid and the extra pids; returns the ones that were still alive before. */
function sweep(log, marker, extra = []) {
  const stubs = stubPids(log).map((s) => ({ pid: s.pid, needles: ['bin/stub.cjs', s.id] }));
  const runners = lines(path.join(log, 'runner.pid')).map((l) => ({ pid: Number(l), needles: ['--group-runner', marker] }));
  const all = [...stubs, ...runners, ...extra];
  const left = all.filter((p) => alive(p.pid));
  for (const p of all) ownedKill(p.pid, p.needles);
  return left;
}
const describe = (left) => left.map((p) => `${p.pid} (${argsOf(p.pid).slice(0, 80)})`).join('; ');

const tokenOf = (own) => path.basename(own.root).replace(/[^A-Za-z0-9]/g, '');
const frozenEntries = (frozen, own) => ['runner', 'pool', 'freezer'].filter((k) => frozen[k]).map((k) => ({ pid: frozen[k], needles: k === 'freezer' ? [own.root, 'SIGSTOP'] : [own.root] }));

/** Finding 1: the pool and a group runner are frozen; `mode` is the stub mode of the first command (stallpool: frozen once, refreeze: frozen again and again). */
function stallCase(label, mode, boundMs, env = {}) {
  T.test(label, () => {
    const own = libCopy('vp-hard-stall');
    const tok = tokenOf(own);
    const commands = [{ id: `s1${tok}`, ms: 300, mode, timeoutMs: STALL_TIMEOUT_MS }, { id: `s2${tok}`, ms: LONG_MS, mode: 'hang', timeoutMs: STALL_TIMEOUT_MS }];
    const scene = T.mkScene('vp-hard-stall', { commands, parallel: { workers: 2, pool: commands.map((c) => c.id) } });
    let r; let elapsed; let left = []; let frozen = {};
    try {
      const t0 = Date.now();
      r = T.run(scene, { lib: own.lib, env: { A1_VP_OWN: own.root, ...env } });
      elapsed = Date.now() - t0;
      frozen = stalled(r.log);
      const fz = frozenEntries(frozen, own);
      waitFor(() => [...stubPids(r.log).map((s) => s.pid), ...fz.map((p) => p.pid)].every((pid) => !alive(pid)), GONE_WAIT_MS);
      left = sweep(r.log, own.root, fz);
    } finally {
      if (r) sweep(r.log, own.root, frozenEntries(frozen, own));
    }
    T.expect(frozen.runner > 1 && frozen.pool > 1, `the case could not freeze the pool and its runner (stalled.log: ${JSON.stringify(frozen)}, ${JSON.stringify(r.rec).slice(0, 160)})`);
    T.expect(mode !== 'refreeze' || frozen.freezer > 1, 'the freezer helper did not start');
    T.expect(r.rc === 2 && r.rec.error === 'spawn_failed', `want exit 2 spawn_failed, got rc=${r.rc} ${JSON.stringify(r.rec).slice(0, 200)}`);
    T.expect(elapsed < boundMs, `the run took ${elapsed} ms with a stopped pool, want less than ${boundMs} ms (limits of ${STALL_TIMEOUT_MS} ms)`);
    T.expect(left.length === 0, `${left.length} process(es) of the case were still alive ${GONE_WAIT_MS} ms after the run: ${describe(left)}`);
  });
}
stallCase('VP-HARD-STALL: pool and a group runner stopped by SIGSTOP: spawn_failed within a tight bound, no process of the case left', 'stallpool', STALL_BOUND_MS);
stallCase('VP-HARD-REFREEZE: a helper stops the runner again after every SIGCONT: runner, suite and helper end all the same (SIGKILL of runner and suite group)', 'refreeze', REFREEZE_BOUND_MS);
stallCase('VP-HARD-STALL-COLUMNS: as VP-HARD-STALL with COLUMNS=40 in the environment: ps output is not cut, the identity check still finds the runner', 'stallpool', STALL_BOUND_MS, { COLUMNS: '40' });

/** Finding 2: a stub pool prints a valid result line and then ends badly. The run must be spawn_failed and the reaper must have stopped the lingering runner and suite. */
function exitCase(label, tail) {
  T.test(label, () => {
    const own = libCopy('vp-hard-exit');
    const tok = tokenOf(own);
    fs.writeFileSync(path.join(own.lib, 'verify-parallel-pool.cjs'), stubPool({ lingering: true, token: tok, answer: 'spec.jobs.map((j) => ({ key: j.key, result: ok }))', tail }));
    const scene = T.mkScene('vp-hard-exit', { commands: [{ id: 'a', ms: 100 }, { id: 'b', ms: 100 }], parallel: { workers: 2, pool: ['a', 'b'] } });
    let r; let left = [];
    try {
      r = T.run(scene, { lib: own.lib });
      waitFor(() => stubPids(r.log).filter((s) => s.id.startsWith('lingering')).every((s) => !alive(s.pid)), GONE_WAIT_MS);
      left = sweep(r.log, own.root);
    } finally {
      if (r) sweep(r.log, own.root);
    }
    T.expect(r.rc === 2 && r.rec.error === 'spawn_failed', `want exit 2 spawn_failed for a pool that answered and then failed, got rc=${r.rc} verdict=${r.rec.verdict} ${JSON.stringify(r.rec).slice(0, 160)}`);
    T.expect(stubPids(r.log).some((s) => s.id.startsWith('lingering')), 'the stub pool did not start its runner: the case proves nothing');
    T.expect(left.length === 0, `the dead-pool path did not reap: ${left.length} process(es) alive ${GONE_WAIT_MS} ms after the run: ${describe(left)}`);
  });
}
exitCase('VP-HARD-EXIT-STATUS: the pool prints a valid result and exits 3: spawn_failed, the reaper ends the runner', 'process.exit(3);');
exitCase("VP-HARD-EXIT-SIGNAL: the pool prints a valid result and dies by SIGKILL: spawn_failed, the reaper ends the runner", "process.kill(process.pid, 'SIGKILL');");

const PARENT = `'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const [poolFile, runnerFile, cwd, logDir, token] = process.argv.slice(2);
const jobs = [1, 2].map((k) => ({ key: k - 1, id: 'o' + k + token, cwd, timeoutMs: ${LONG_MS}, argv: ['node', 'bin/stub.cjs', 'o' + k + token, '${LONG_MS}', 'hang'],
  stdoutFile: path.join(logDir, 'so' + k), stderrFile: path.join(logDir, 'se' + k) }));
const pool = cp.spawn(process.execPath, [poolFile], { stdio: ['pipe', 'ignore', 'ignore'] });
fs.writeFileSync(path.join(logDir, 'pool.pid'), String(pool.pid));
pool.stdin.end(JSON.stringify({ workers: 2, never: [], runnerFile, flag: '--group-runner', killGraceMs: 10000, pidFile: path.join(logDir, 'pool-pids'), jobs }));
setInterval(() => {}, 1000);
`;

T.test('VP-HARD-ORPHAN: only the parent of the real pool is SIGKILLed: every stub is gone within a few seconds', () => {
  const own = libCopy('vp-hard-orphan');
  const scene = T.mkScene('vp-hard-orphan', { commands: [{ id: 'x', ms: 100 }] });
  const log = T.mkWork('vp-hard-orphan-log');
  const parentFile = path.join(log, 'parent.cjs');
  fs.writeFileSync(parentFile, PARENT);
  const poolFile = path.join(own.lib, 'verify-parallel-pool.cjs');
  const parent = cp.spawn(process.execPath, [parentFile, poolFile, path.join(own.lib, 'verify-run.cjs'), scene.dir, log, tokenOf(own)], { stdio: 'ignore', cwd: scene.dir, env: { ...process.env, A1_VP_LOG: log } });
  const poolPid = () => Number(lines(path.join(log, 'pool.pid'))[0]);
  let started = false; let left = [];
  try {
    started = waitFor(() => stubPids(log).length >= 2, START_WAIT_MS);
    parent.kill('SIGKILL'); // the only signal of the case that is not cleanup: to the parent stub, which this case started
    waitFor(() => stubPids(log).every((s) => !alive(s.pid)) && !alive(poolPid()), ORPHAN_WAIT_MS);
    const poolEntry = { pid: poolPid(), needles: [poolFile] };
    left = [...stubPids(log).map((s) => ({ pid: s.pid, needles: ['bin/stub.cjs', s.id] })), poolEntry].filter((p) => alive(p.pid));
  } finally {
    const runnersLeft = lines(path.join(log, 'pool-pids')).map((l) => ({ pid: Number(l), needles: ['--group-runner', own.root] }));
    try { parent.kill('SIGKILL'); } catch (_e) { /* already dead */ }
    sweep(log, own.root, [{ pid: poolPid(), needles: [poolFile] }, ...runnersLeft]);
  }
  T.expect(started, `the real pool did not start both stubs within ${START_WAIT_MS} ms: the case proves nothing`);
  T.expect(left.length === 0, `${left.length} process(es) were still alive ${ORPHAN_WAIT_MS} ms after the parent was killed: ${describe(left)}`);
});

T.test('VP-HARD-SPAWNERR-FIRST: a pool entry with spawnError while the pool lives: spawn_failed before the non-pool command at plan index 0 starts', () => {
  const answer = 'spec.jobs.map((j) => ({ key: j.key, result: j.id === "p1" ? { spawnError: true, durationMs: 3 } : ok }))';
  const own = libCopy('vp-hard-spawnerr', stubPool({ lingering: false, answer, tail: 'process.exit(0);' }));
  const commands = [{ id: 'n0', ms: 100 }, { id: 'p1', ms: 100 }, { id: 'p2', ms: 100 }];
  const r = T.run(T.mkScene('vp-hard-spawnerr', { commands, parallel: { workers: 2, pool: ['p1', 'p2'] } }), { lib: own.lib });
  T.expect(r.rc === 2 && r.rec.error === 'spawn_failed', `want exit 2 spawn_failed, got rc=${r.rc} verdict=${r.rec.verdict} ${JSON.stringify(r.rec).slice(0, 200)}`);
  T.expect(T.times(r.ev, 'S', 'n0').length === 0, `n0 (plan index 0, outside the pool) started ${T.times(r.ev, 'S', 'n0').length} time(s) although a pool entry had no result`);
});

/**
 * A pool that hangs (killed at the pool limit) after it started a runner and made its pid file something the reaper must not trust. The run ends
 * spawn_failed shortly after the pool limit, and the reaper did NOT use the file: the runner is still alive when the run ends (the case ends it itself).
 * `tail` is the JS text of the stub pool after the runner started; `globalThis.runnerPid` is the runner's pid.
 */
function pidFileCase(label, name, tail) {
  T.test(label, () => {
    const own = libCopy(`vp-hard-${name}`);
    const tok = tokenOf(own);
    fs.writeFileSync(path.join(own.lib, 'verify-parallel-pool.cjs'), stubPool({ lingering: true, token: tok, answer: '[]', tail, emit: false }));
    const commands = [{ id: `a${tok}`, ms: 100, timeoutMs: STALL_TIMEOUT_MS }, { id: `b${tok}`, ms: 100, timeoutMs: STALL_TIMEOUT_MS }];
    const scene = T.mkScene(`vp-hard-${name}`, { commands, parallel: { workers: 2, pool: commands.map((c) => c.id) } });
    let r; let elapsed; let untouched = false;
    try {
      const t0 = Date.now();
      r = T.run(scene, { lib: own.lib });
      elapsed = Date.now() - t0;
      const lingering = stubPids(r.log).filter((s) => s.id.startsWith('lingering'));
      untouched = lingering.length > 0 && lingering.every((s) => alive(s.pid));
    } finally {
      if (r) sweep(r.log, own.root); // a pid file the reaper must not read leaves the runner to this case: that is the known limit of the reaper
    }
    T.expect(r.rc === 2 && r.rec.error === 'spawn_failed', `want exit 2 spawn_failed, got rc=${r.rc} ${JSON.stringify(r.rec).slice(0, 200)}`);
    T.expect(stubPids(r.log).some((s) => s.id.startsWith('lingering')), 'the stub pool did not start its runner: the case proves nothing');
    T.expect(elapsed < STALL_BOUND_MS, `the run took ${elapsed} ms, want less than ${STALL_BOUND_MS} ms (a reaper blocked on the file never ends)`);
    T.expect(untouched, 'the reaper used the pid file: the runner and its suite were ended although the file must not be trusted');
  });
}
pidFileCase('VP-HARD-FIFO: the pid file of a hung pool is a FIFO: the reaper does not block on it, the run ends spawn_failed shortly after the pool limit', 'fifo',
  "fs.unlinkSync(spec.pidFile); cp.spawnSync('mkfifo', [spec.pidFile]); sleep(600000);");
pidFileCase('VP-HARD-SYMLINK: the pid file is a symlink to a valid pid list: it is not read (O_NOFOLLOW), the runner is not reaped', 'symlink',
  "const real = spec.pidFile + '.real'; fs.writeFileSync(real, globalThis.runnerPid + '\\n'); fs.unlinkSync(spec.pidFile); fs.symlinkSync(real, spec.pidFile); sleep(600000);");
pidFileCase('VP-HARD-BIGFILE: the pid file is over 4096 bytes (a valid pid first): it is not read, the runner is not reaped', 'bigfile',
  "fs.unlinkSync(spec.pidFile); fs.writeFileSync(spec.pidFile, globalThis.runnerPid + '\\n' + ' '.repeat(5000)); sleep(600000);");

T.finish('harden-checks');
