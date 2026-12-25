'use strict';

// Parallel first runs of the lazy merge-check path (spec 059 wave 19, FR-033 to FR-036).
// What it does: when `pr merge-check` runs in the hull on the lazy path and the BASE commit's .a1/verify.json carries a valid
// `parallel` setting, the first runs of the commands named in `pool` start side by side (at most `workers`) in ONE child
// process (verify-parallel-pool.cjs), which starts the existing group runner of verify-run.cjs once per command. Every other
// command, the base side and every retry stay exactly as they were: serial, alone, after all first runs ended.
// The settings are read from the base commit only (never the head); the head changing the key is a config change that
// verify-base.cjs `configChange` already reports as verify_config_changed.
// Rollback: set VERIFY_PARALLEL_ENABLED to false (one line), or pass `serialSuites` (--serial-suites), or workers 1 on the base.
// Pure parts (checkSettings, decide, pickNext, buildJobs) take plain values; runPool and firstRuns start processes.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const rep = require('./verify-reporters.cjs');
const vb = require('./verify-base.cjs');
const { configTextAt } = require('./verify-config-file.cjs');

const VERIFY_PARALLEL_ENABLED = true;
const MIN_WORKERS = 1;
const MAX_WORKERS = 6;
const SETTINGS_KEYS = Object.freeze(['workers', 'pool', 'never_together']);
const HULL_ENV = 'A1_OUTER_SANDBOX';
const GROUP_RUNNER_FLAG = '--group-runner';
const KILL_GRACE_MS = 10 * 1000; // the grace verify-run.cjs gives a group runner that does not answer after its time limit
const REAP_WAIT_MS = 5000; // a stopped or stuck group runner gets SIGTERM then SIGCONT (its handler ends the suite's process group); after this wait it and its suite groups get SIGKILL
const REAP_POLL_MS = 100;
const PS_TIMEOUT_MS = 5000; // no `ps` call of the reaper may block the parent
const MAX_PID_FILE_BYTES = 4096;
const MAX_POOL_OUT_BYTES = 64 * 1024 * 1024;
const MAX_SPAWN_TIMEOUT_MS = 2 ** 31 - 1; // the largest timeout spawnSync takes
const STDERR_TAIL_CHARS = 300;
const ARGV_CHARS = 200;
const POOL_FILE = path.join(__dirname, 'verify-parallel-pool.cjs');
const RUNNER_FILE = path.join(__dirname, 'verify-run.cjs');
const MISSING = Object.freeze({ spawnError: true }); // a command without a result is a command that could not start (spawn_failed, exit 2), never a pass
const INVALID = Object.freeze({ ok: false, reason: 'settings_invalid' });

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isIdList = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string' && x !== '');
const isPairList = (v) => Array.isArray(v) && v.every((p) => isIdList(p) && p.length === 2 && p[0] !== p[1]);

/**
 * FR-034: validates the `parallel` key of the base config.
 * @param {object|null} cfg parsed .a1/verify.json of the BASE commit
 * @param {string[]} knownIds ids of the base plan, host-skipped ids included
 * @returns {{ok: true, workers: number, pool: string[], never: string[][]} | {ok: false, reason: 'settings_missing'|'settings_invalid'}}
 */
function checkSettings(cfg, knownIds) {
  if (!isPlain(cfg) || !Object.prototype.hasOwnProperty.call(cfg, 'parallel')) return { ok: false, reason: 'settings_missing' };
  const p = cfg.parallel;
  const known = new Set(knownIds);
  if (!isPlain(p) || Object.keys(p).some((k) => !SETTINGS_KEYS.includes(k))) return INVALID;
  const never = p.never_together === undefined ? [] : p.never_together;
  if (!Number.isInteger(p.workers) || p.workers < MIN_WORKERS || p.workers > MAX_WORKERS) return INVALID;
  if (!isIdList(p.pool) || new Set(p.pool).size !== p.pool.length) return INVALID;
  if (!p.pool.every((id) => known.has(id))) return INVALID;
  if (!isPairList(never) || !never.every((pair) => pair.every((id) => known.has(id)))) return INVALID;
  return { ok: true, workers: p.workers, pool: p.pool.slice(), never: never.map((pair) => pair.slice()) };
}

const serial = (reason, workers = null) => ({ used: false, reason, workers });

/**
 * FR-033, FR-036: parallel or serial, and why. Order of the reasons: disabled, serial_requested, not_in_hull (bare run),
 * wrapper_or_hull_command, the settings (missing, invalid), one_worker, no_pool_commands; otherwise used with reason `pool`.
 * @param {{enabled: boolean, serialRequested: boolean, hull: boolean, plain: boolean, cfg: object|null, knownIds: string[], headIds: string[]}} input
 * @returns {{used: boolean, reason: string, workers: number|null, pool?: string[], never?: string[][]}}
 */
function decide(input) {
  if (!input.enabled) return serial('disabled');
  if (input.serialRequested) return serial('serial_requested');
  if (!input.hull) return serial('not_in_hull');
  if (!input.plain) return serial('wrapper_or_hull_command');
  const s = checkSettings(input.cfg, input.knownIds);
  if (!s.ok) return serial(s.reason);
  if (s.workers === 1) return serial('one_worker', 1);
  const pool = s.pool.filter((id) => input.headIds.includes(id));
  if (pool.length === 0) return serial('no_pool_commands', s.workers);
  return { used: true, reason: 'pool', workers: s.workers, pool, never: s.never };
}

const conflicts = (never, a, b) => never.some(([x, y]) => (x === a && y === b) || (x === b && y === a));

/**
 * The next job to start: the first pending one (pool order) that the rules allow beside the running ones; -1 = none now.
 * A job is skipped only for a conflict (same command running, or a `never_together` partner running), never for its position.
 */
function pickNext(pending, running, workers, never) {
  if (running.length >= workers) return -1;
  return pending.findIndex((j) => !running.some((r) => r.id === j.id) && !running.some((r) => conflicts(never, r.id, j.id)));
}

/** Head commands named by the pool ids, in pool order (plan order inside one id): [{cmd, index}], index = place in the head plan. */
const entriesOf = (cmds, order) => order.flatMap((id) => cmds.map((cmd, index) => ({ cmd, index })).filter((e) => e.cmd.id === id));

/** The group-runner jobs of entries; files are named like runCommand names them, so runCommand reads the same report, stdout and stderr files. */
function buildJobs(entries, label, ctx) {
  return entries.map(({ cmd, index }) => {
    const tag = `${label}${index}`;
    return {
      key: index, id: cmd.id, cwd: ctx.cwd, timeoutMs: cmd.timeoutMs,
      argv: rep.injectFlags(cmd.kind, cmd.argv, path.join(ctx.tmp, `report-${tag}`), cmd.viaScript),
      stdoutFile: path.join(ctx.tmp, `stdout-${tag}`), stderrFile: path.join(ctx.tmp, `stderr-${tag}`),
    };
  });
}

/** No control character of a suite's output or command line reaches the terminal. */
const printable = (text) => String(text).replace(/[\u0000-\u001f\u007f-\u009f]/g, '?');

function parseDone(text) {
  try {
    const j = JSON.parse(text);
    return Array.isArray(j.done) ? j.done : null;
  } catch (_e) { return null; } // not a result: every command of the pool then has no result (MISSING), which ends the run with spawn_failed
}

function isGroupRunner(pid) {
  const r = spawnSync('ps', ['-ww', '-o', 'args=', '-p', String(pid)], { encoding: 'utf8', shell: false, timeout: PS_TIMEOUT_MS });
  return r.status === 0 && r.stdout.includes(GROUP_RUNNER_FLAG) && r.stdout.includes(RUNNER_FILE);
}

const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const signalPid = (pid, sig) => { try { process.kill(pid, sig); } catch (_e) { /* ended on its own in the meantime */ } };

/** The direct children of `runnerPid` that lead their own process group (pgid == pid): the suite the group runner started detached. */
function suiteGroupsOf(runnerPid) {
  const r = spawnSync('ps', ['-ww', '-A', '-o', 'pid=,ppid=,pgid='], { encoding: 'utf8', shell: false, timeout: PS_TIMEOUT_MS });
  if (r.status !== 0) return [];
  return r.stdout.split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter(([pid, ppid, pgid]) => pid > 1 && ppid === runnerPid && pgid === pid).map(([pid]) => pid);
}

/**
 * Last resort for a group runner that did not end on SIGTERM (frozen again, stuck): SIGKILL of the suite groups it leads and of the runner itself.
 * Only after `ps` shows a group runner of this tree under `pid`, re-checked after the child list was read (a SIGKILLed runner cannot kill its suite's group).
 * @returns {boolean} true when the identity held and the signals went out
 */
function killRunnerTree(pid) {
  if (!isGroupRunner(pid)) return false;
  const groups = suiteGroupsOf(pid);
  if (!isGroupRunner(pid)) return false;
  for (const g of groups) signalPid(-g, 'SIGKILL');
  signalPid(pid, 'SIGKILL');
  return true;
}

/** The pids of the pool's pid file: a regular file (no link, FIFO or device) of at most MAX_PID_FILE_BYTES, unique, at most `max` of them; [] otherwise. */
function readRunnerPids(pidFile, max) {
  let fd = null;
  try {
    // opened once, without following a link and without blocking on a FIFO; the checks and the read use this one descriptor
    fd = fs.openSync(pidFile, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > MAX_PID_FILE_BYTES) return [];
    const buf = Buffer.alloc(st.size);
    const n = fs.readSync(fd, buf, 0, st.size, 0);
    const pids = buf.toString('utf8', 0, n).split('\n').map(Number).filter((v) => Number.isInteger(v) && v > 1);
    return [...new Set(pids)].slice(0, max);
  } catch (_e) { return []; } // no file: the pool died before its first start
  finally { if (fd !== null) fs.closeSync(fd); }
}

/**
 * The pool died or hung: its group runners are not children of anything that watches them. Ends each one still alive. Only pids the pool wrote to
 * its pid file, and only while `ps` still shows a group runner of this tree under that pid (no pattern, no reused pid).
 * SIGTERM (the handler of a runner kills the suite's process group), then SIGCONT (a runner frozen by SIGSTOP takes no signal before it);
 * after REAP_WAIT_MS what is still there gets SIGKILL, with its suite groups (killRunnerTree).
 */
function reapGroupRunners(pidFile, maxPids) {
  const runners = readRunnerPids(pidFile, maxPids).filter(isGroupRunner);
  if (runners.length === 0) return;
  for (const pid of runners) { signalPid(pid, 'SIGTERM'); signalPid(pid, 'SIGCONT'); }
  const deadline = performance.now() + REAP_WAIT_MS; // a monotonic clock: a wall clock step must not shorten or stretch the wait
  while (performance.now() < deadline && runners.some(isGroupRunner)) sleepMs(REAP_POLL_MS);
  for (const pid of runners) killRunnerTree(pid);
}

/**
 * The longest the pool may take: with no conflict rule at play the jobs run `workers` at a time, so ceil(jobs / workers) rounds of the longest
 * limit plus grace; a never_together pair or a command named twice can serialize jobs, then it is the sum.
 */
function poolLimit(jobs, d) {
  const per = (j) => j.timeoutMs + KILL_GRACE_MS;
  const ids = new Set(jobs.map((j) => j.id));
  const relevantNever = d.never.filter(([x, y]) => ids.has(x) && ids.has(y)); // a pair with a command that is not in this pool serializes nothing
  const serializes = relevantNever.length > 0 || ids.size !== jobs.length;
  const limit = serializes ? jobs.reduce((sum, j) => sum + per(j), 0) : Math.ceil(jobs.length / d.workers) * Math.max(...jobs.map(per));
  return Math.min(MAX_SPAWN_TIMEOUT_MS, limit);
}

/**
 * Starts the pool child, waits for it and returns the raw results by job key (a sparse array). A job without a result gets MISSING.
 * The parent ends the pool after poolLimit (a pool that hangs, even one frozen by SIGSTOP, ends in the MISSING path; its runners are reaped).
 * A result counts only from a pool that ended with status 0, no signal and no error: anything else is a dead pool.
 * @returns {{raws: object[], died: string|null}} raws: raw group-runner results ({status, signal, timedOut, hardKilled, durationMs} or {spawnError: true}),
 *   indexed by key; died: why the pool gave no result at all (signal, status, stderr tail), null when it answered
 */
function runPool(jobs, d, ctx) {
  const pidFile = path.join(ctx.tmp, 'pool-pids');
  const spec = { workers: d.workers, never: d.never, runnerFile: RUNNER_FILE, flag: GROUP_RUNNER_FLAG, killGraceMs: KILL_GRACE_MS, pidFile, jobs };
  const limit = poolLimit(jobs, d);
  const r = spawnSync(process.execPath, [POOL_FILE], { input: JSON.stringify(spec), encoding: 'utf8', shell: false, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: MAX_POOL_OUT_BYTES, env: ctx.env, timeout: limit, killSignal: 'SIGKILL' });
  const clean = r.status === 0 && !r.signal && !r.error;
  const done = clean ? parseDone(r.stdout) : null;
  if (done === null) reapGroupRunners(pidFile, jobs.length);
  const raws = [];
  (done || []).forEach((x) => { raws[x.key] = x.result; });
  const tail = printable(String(r.stderr || '').trim().slice(-STDERR_TAIL_CHARS));
  const died = done !== null ? null : `pool process died (signal ${r.signal || 'none'}, status ${r.status === null ? 'none' : r.status}${r.error ? `, ${r.error.code || r.error.message}` : ''}${tail ? `, stderr tail: ${tail}` : ''})`;
  return { raws: jobs.reduce((acc, j) => { acc[j.key] = acc[j.key] || MISSING; return acc; }, raws), died };
}

/** The base commit's .a1/verify.json as an object; null when absent or not parseable (an unparseable file already stopped the run as bad_config). */
function baseSettings(project, baseSha) {
  const text = baseSha ? configTextAt(project, baseSha) : null;
  if (text === null) return null;
  try { return JSON.parse(text); } catch (_e) { return null; }
}

const lostMessage = (cmd) => `pool command ${printable(cmd.id)} (${printable(cmd.argv.join(' ')).slice(0, ARGV_CHARS)}) gave no result: unknown runner or not executable, or its group runner was killed`;

/**
 * The hook of verify-run.cjs lazyHeadSide: runs the first runs of the pool commands side by side and returns them as raw results
 * for runCommand; commands outside the pool have no entry and run alone, in plan order, after this returns.
 * @param {{cwd: string, tmp: string, env: object, serialSuites?: boolean}} ctx
 * @returns {{raws: object[], info: {workers: number|null, used: boolean, reason: string}}} info is the `parallel` field of the report
 */
function firstRuns(project, basePlan, headPlan, baseSha, ctx) {
  const cmds = headPlan.commands;
  const env = ctx.env || {};
  const d = decide({
    enabled: VERIFY_PARALLEL_ENABLED, serialRequested: ctx.serialSuites === true, hull: env[HULL_ENV] === '1',
    plain: cmds.every((c) => !c.wrapper && !c.hull), cfg: baseSettings(project, baseSha),
    knownIds: [...basePlan.commands, ...(basePlan.skipped || [])].map((c) => c.id), headIds: cmds.map((c) => c.id),
  });
  const info = { workers: d.workers, used: d.used, reason: d.reason };
  if (!d.used) return { raws: [], info };
  const entries = entriesOf(cmds, d.pool);
  const pool = runPool(buildJobs(entries, 'h', ctx), d, ctx);
  // A dead pool or any pool command without a result ends the run here, before any command outside the pool starts (a MISSING result is never a pass).
  const lost = entries.find((e) => pool.raws[e.index].spawnError === true);
  if (lost !== undefined) throw new vb.VerifyError('spawn_failed', pool.died || lostMessage(lost.cmd));
  return { raws: pool.raws, info };
}

module.exports = { VERIFY_PARALLEL_ENABLED, checkSettings, decide, pickNext, entriesOf, buildJobs, runPool, firstRuns, killRunnerTree, baseSettings };
