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

const VERIFY_PARALLEL_ENABLED = true;
const MIN_WORKERS = 1;
const MAX_WORKERS = 6;
const SETTINGS_KEYS = Object.freeze(['workers', 'pool', 'never_together']);
const HULL_ENV = 'A1_OUTER_SANDBOX';
const GROUP_RUNNER_FLAG = '--group-runner';
const KILL_GRACE_MS = 10 * 1000; // the grace verify-run.cjs gives a group runner that does not answer after its time limit
const MAX_POOL_OUT_BYTES = 64 * 1024 * 1024;
const MAX_SPAWN_TIMEOUT_MS = 2 ** 31 - 1; // the largest timeout spawnSync takes
const STDERR_TAIL_CHARS = 300;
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

function parseDone(text) {
  try {
    const j = JSON.parse(text);
    return Array.isArray(j.done) ? j.done : null;
  } catch (_e) { return null; } // not a result: every command of the pool then has no result (MISSING), which ends the run with spawn_failed
}

function isGroupRunner(pid) {
  const r = spawnSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8', shell: false });
  return r.status === 0 && r.stdout.includes(GROUP_RUNNER_FLAG) && r.stdout.includes(RUNNER_FILE);
}

/** The pool died: its group runners are not children of anything that watches them. Ends each one still alive (its handler kills the suite's process group). */
function reapGroupRunners(pidFile) {
  let text = '';
  try { text = fs.readFileSync(pidFile, 'utf8'); } catch (_e) { return; } // no file: the pool died before its first start
  for (const pid of text.split('\n').map(Number).filter((n) => Number.isInteger(n) && n > 1)) {
    if (!isGroupRunner(pid)) continue;
    try { process.kill(pid, 'SIGTERM'); } catch (_e) { /* ended on its own in the meantime */ }
  }
}

/**
 * Starts the pool child, waits for it and returns the raw results by job key (a sparse array). A job without a result gets MISSING.
 * The parent ends the pool after the sum of the job time limits plus one grace per job (a pool that hangs ends in the MISSING path).
 * @returns {{raws: object[], died: string|null}} raws: raw group-runner results ({status, signal, timedOut, hardKilled, durationMs} or {spawnError: true}),
 *   indexed by key; died: why the pool gave no result at all (signal, status, stderr tail), null when it answered
 */
function runPool(jobs, d, ctx) {
  const pidFile = path.join(ctx.tmp, 'pool-pids');
  const spec = { workers: d.workers, never: d.never, runnerFile: RUNNER_FILE, flag: GROUP_RUNNER_FLAG, killGraceMs: KILL_GRACE_MS, pidFile, jobs };
  const limit = Math.min(MAX_SPAWN_TIMEOUT_MS, jobs.reduce((sum, j) => sum + j.timeoutMs + KILL_GRACE_MS, 0));
  const r = spawnSync(process.execPath, [POOL_FILE], { input: JSON.stringify(spec), encoding: 'utf8', shell: false, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: MAX_POOL_OUT_BYTES, env: ctx.env, timeout: limit, killSignal: 'SIGKILL' });
  const done = parseDone(r.stdout);
  if (done === null) reapGroupRunners(pidFile);
  const raws = [];
  (done || []).forEach((x) => { raws[x.key] = x.result; });
  const tail = String(r.stderr || '').trim().slice(-STDERR_TAIL_CHARS).replace(/[\u0000-\u001f\u007f-\u009f]/g, '?'); // no control character of a suite's stderr reaches the terminal
  const died = done !== null ? null : `pool process died (signal ${r.signal || 'none'}, status ${r.status === null ? 'none' : r.status}${r.error ? `, ${r.error.code || r.error.message}` : ''}${tail ? `, stderr tail: ${tail}` : ''})`;
  return { raws: jobs.reduce((acc, j) => { acc[j.key] = acc[j.key] || MISSING; return acc; }, raws), died };
}

/** The base commit's .a1/verify.json as an object; null when absent or not parseable (an unparseable file already stopped the run as bad_config). */
function baseSettings(project, baseSha) {
  const text = baseSha ? vb.gitPinned(project, ['show', `${baseSha}:${vb.CONFIG_FILE}`]) : null;
  if (text === null) return null;
  try { return JSON.parse(text); } catch (_e) { return null; }
}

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
  // A dead pool ends the run here, before any command outside the pool starts (a MISSING result is never a pass).
  if (pool.died !== null && pool.raws.some((x) => x.spawnError === true)) throw new vb.VerifyError('spawn_failed', pool.died);
  return { raws: pool.raws, info };
}

module.exports = { VERIFY_PARALLEL_ENABLED, checkSettings, decide, pickNext, entriesOf, buildJobs, runPool, firstRuns };
