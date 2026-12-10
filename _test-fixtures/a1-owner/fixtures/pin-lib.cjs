'use strict';
// Shared helpers of the spec 042 wave 2 cases (pin --check, pin --self). Needs the fake orchestrator (A1_OWNER_TMUX_SOCKET) like orch-lib.
//
//   world(label)                     fresh scratch dir below the suite root; state/, ss/ (sessions) and sk/ (sockets) paths below its g/ (the watched tree); points A1_OWNER_STATE_DIR at state/
//   paneRun(w, runs)                 runs each { argv, env?, nested?, preload? } as `a1-tools owner <argv>` as a child of the pane process of the
//                                    fake orchestrator (nested: through one extra `bash -c`, so the lineage holds a middle process), the
//                                    preload spec (fixtures/pin-preload.cjs) per run; returns [{ rc, out, spy, token }] and leaves the pane alive
//   outsideRun(w, argv, opts)        the same from this process (outside the tree)
//   withSecondPane(w, fn)            splits a second pane (a copy of bash named `claude`, waiting) next to pane 0.0 of =orchestrator, runs fn(otherPid), kills the pane
//   roles(w)                         the role pids of the last run that planted fixtures (preload spec setup)
//   panePidNow()                     the pid of the live pane
//   probeRoute()                     owner-route.probe of the tree copy for the current pane and state dir
// Spy and token logs are per run (truncated before each run).
const O = require('./orch-lib.cjs');
const { path, fs, mkWork, lib } = require('./test-lib.cjs');
const { spawnSync } = require('child_process');

const PRELOAD = path.join(__dirname, 'pin-preload.cjs');
const WAIT_TRIES = 150;
const WAIT_STEP_MS = 100;
const RUN_TIMEOUT_MS = 60000;
const sh = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const lines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) : []);

function world(label) {
  const work = mkWork(label);
  const guard = path.join(work, 'g');   // state, sessions and sockets live below it: this is the watched tree; logs and pane output stay outside
  fs.mkdirSync(guard);
  const w = { work, guard, state: path.join(guard, 'state'), sessions: path.join(guard, 'ss'), socks: path.join(guard, 'sk'), spyLog: path.join(work, 'spy.log'), rolesLog: path.join(work, 'roles.json'), tokenLog: path.join(work, 'token.log') };
  process.env.A1_OWNER_STATE_DIR = w.state;
  return w;
}

function envFor(w, run) {
  const spec = { ...(run.preload || {}) };
  if (spec.setup && !('rolesLog' in spec.setup)) spec.setup = { ...spec.setup, rolesLog: w.rolesLog };
  if (!('spyLog' in spec)) Object.assign(spec, { spyLog: w.spyLog, watch: w.guard });
  if (!('tokenLog' in spec)) spec.tokenLog = w.tokenLog;
  return {
    A1_OWNER_SESSIONS_DIR: w.sessions, A1_OWNER_SOCKS_DIR: w.socks, A1_TREE: process.env.A1_TREE,
    NODE_OPTIONS: `--require=${PRELOAD}`, PIN_PRELOAD: JSON.stringify(spec), ...(run.env || {}),
  };
}

// The tmux server (and so the pane) inherits the environment of the suite shell, which can hold the REAL harness address and credential of the session
// running the suite: every run starts with them removed, a case sets what it needs.
const SCRUB = Object.freeze(['CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_PID', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_SESSION_ID']);
const scrub = SCRUB.map((k) => `-u ${k}`).join(' ');

function words(env) { return Object.keys(env).map((k) => `${k}=${sh(env[k])}`).join(' '); }

/** A copy of bash named `claude` below the world: the pane then reads as a `claude` pane (owner-route needs that) while the script waits between runs. */
function claudeShell(w) {
  const bin = path.join(w.work, 'claude');
  if (fs.existsSync(bin)) return bin;
  const found = spawnSync('sh', ['-c', 'command -v bash'], { encoding: 'utf8' }).stdout.trim();
  if (found === '') throw new Error('pin-lib: no bash on PATH');
  fs.copyFileSync(found, bin);
  fs.chmodSync(bin, 0o755);
  return bin;
}

function paneRun(w, runs) {
  const done = path.join(w.work, 'pane-done');
  try { fs.unlinkSync(done); } catch (_e) { /* first call */ }
  const body = ['#!/usr/bin/env bash'];
  runs.forEach((run, i) => {
    const o = path.join(w.work, `pane-${i}.out`);
    const env = O.ownerEnvForTest(envFor(w, run));
    const cmd = `env ${scrub} ${words(env)} node ${sh(O.TOOLS)} owner ${run.argv.map(sh).join(' ')} > ${sh(o)} 2>&1; echo $? > ${sh(`${o}.rc`)}`;
    body.push(`: > ${sh(w.spyLog)}; : > ${sh(w.tokenLog)}`);
    body.push(run.nested ? `bash -c ${sh(cmd)}` : cmd);
    body.push(`cp ${sh(w.spyLog)} ${sh(`${o}.spy`)}; cp ${sh(w.tokenLog)} ${sh(`${o}.token`)}`);
  });
  body.push(`: > ${sh(done)}`, 'read -t 60 _x', '');
  const script = path.join(w.work, 'pane.sh');
  fs.writeFileSync(script, body.join('\n'), { mode: 0o700 });
  O.tmux('respawn-pane', '-k', '-t', '=orchestrator:0.0', `${sh(claudeShell(w))} ${sh(script)}`);
  for (let i = 0; i < WAIT_TRIES && !fs.existsSync(done); i++) sleepMs(WAIT_STEP_MS);
  if (!fs.existsSync(done)) throw new Error('the pane script did not finish');
  return runs.map((_r, i) => {
    const o = path.join(w.work, `pane-${i}.out`);
    return { rc: Number(fs.readFileSync(`${o}.rc`, 'utf8').trim()), out: fs.readFileSync(o, 'utf8'), spy: lines(`${o}.spy`), token: lines(`${o}.token`) };
  });
}

function outsideRun(w, argv, opts) {
  const o = opts || {};
  fs.writeFileSync(w.spyLog, ''); fs.writeFileSync(w.tokenLog, '');
  const env = { PATH: process.env.PATH, ...O.ownerEnvForTest({ ...envFor(w, o), ...(o.env || {}) }) };
  const r = spawnSync(process.execPath, [O.TOOLS, 'owner', ...argv], { encoding: 'utf8', env, timeout: RUN_TIMEOUT_MS });
  return { rc: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, stdout: r.stdout || '', spy: lines(w.spyLog), token: lines(w.tokenLog) };
}

const SECOND_PANE_TRIES = 100;
/** A second live `claude` pane in the same window (kept inactive: pane 0.0 stays the first and the active one). Removed again, even when fn throws. */
function withSecondPane(w, fn) {
  const target = '=orchestrator:0.0';
  const id = O.tmux('split-window', '-d', '-P', '-F', '#{pane_id}', '-t', target, `${sh(claudeShell(w))} -c 'read -t 120 _x'`).trim();
  try {
    for (let i = 0; i < SECOND_PANE_TRIES; i++) {
      const cmds = O.tmux('list-panes', '-t', '=orchestrator', '-F', '#{pane_current_command}').trim().split('\n');
      if (cmds.length === 2 && cmds.every((c) => c === 'claude')) break;
      sleepMs(WAIT_STEP_MS);
    }
    const pids = O.tmux('list-panes', '-t', '=orchestrator', '-F', '#{pane_pid}').trim().split('\n').map(Number);
    if (pids.length !== 2) throw new Error(`pin-lib: expected two panes, got ${pids.length}`);
    return fn(pids[1]);
  } finally { try { O.tmux('kill-pane', '-t', id); } catch (_e) { /* already gone */ } }
}

/** The role pids (cli, mid, pane, other, above, dead) of the last run that had a setup. */
const roles = (w) => JSON.parse(fs.readFileSync(w.rolesLog, 'utf8'));

function panePidNow() {
  return Number(O.tmux('list-panes', '-t', '=orchestrator', '-F', '#{pane_pid}').trim().split('\n')[0]);
}

function probeRoute() {
  return lib('owner-route.cjs').probe({ A1_HOST_ID: 'aiserver', A1_OWNER_TMUX_SOCKET: O.SOCK, PATH: process.env.PATH });
}

/** Spy lines that mean "something was written or the watched tree changed". */
const writes = (res) => res.spy.filter((l) => /^(write|changed):/.test(l));

module.exports = { world, paneRun, withSecondPane, roles, outsideRun, panePidNow, probeRoute, writes, lines, PRELOAD };
