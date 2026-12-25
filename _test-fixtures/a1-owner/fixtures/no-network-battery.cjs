'use strict';
// One run of every owner subcommand through the CLI of the tree copy, each as its own process with the net spy preloaded
// (spec 040 FR-016, wave 6). Used twice by no-network-checks.cjs: in the test process, and inside `unshare -rn`.
//   runBattery({ pane })  -> [{ name, rc }]   pane: also run the in-pane steps (needs the fake orchestrator socket)
// Run directly (`node no-network-battery.cjs [--no-pane]`) it prints the result as one JSON line.
const { spawnSync } = require('child_process');
const { assert, fs, lib, mkWork, path, scene } = require('./test-lib.cjs');
const V = require('./verify-lib.cjs');
const O = require('./orch-lib.cjs');

const SPY = path.join(__dirname, 'net-spy.cjs');
const TOOLS = path.join(process.env.A1_TREE, '_shared/a1-tools.cjs');
const NOW = '2026-12-09T10:05:00.000Z';

const spyEnv = () => ({ NODE_OPTIONS: `--require=${SPY}`, A1_NET_SPY_LOG: process.env.A1_NET_SPY_LOG, A1_OWNER_NOW: NOW });

function cli(argv, extra, tools) {
  const r = spawnSync(process.execPath, [tools || TOOLS, 'owner', ...argv], { encoding: 'utf8', env: { ...process.env, ...spyEnv(), ...(extra || {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
  return { rc: r.status, out: `${r.stdout}${r.stderr}` };
}

// The two round-limit steps (bug 2026-12-25-round-limit-card-without-decision): the only steps that may start git.
const ROUND_STEPS = Object.freeze({ stored: 'round card (stored)', refused: 'round card (refused)' });
const ROUND_SCOPE = 'phase-net';
const GIT_ID = ['-c', 'user.name=fx', '-c', 'user.email=fx@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null'];

/** A scratch repository whose gate log holds `rounds` plan rounds without a pass (built without the spy). */
function roundRepo(tools, label, rounds) {
  const repo = fs.realpathSync(mkWork(label));
  const run = (cmd, args) => spawnSync(cmd, args, { cwd: repo, encoding: 'utf8', env: { ...process.env, A1_HOST_ID: 'fixture-host' } });
  assert.strictEqual(run('git', ['init', '-q']).status, 0);
  assert.strictEqual(run('git', [...GIT_ID, 'commit', '-q', '--allow-empty', '-m', 'base']).status, 0);
  for (let i = 1; i <= rounds; i++) {
    const r = run(process.execPath, [tools, 'review', 'round', '--kind', 'plan', '--blockers', '1', '--majors', '0', '--phase', ROUND_SCOPE]);
    assert.strictEqual(r.status, i < 2 ? 0 : 1, r.stdout + r.stderr);
  }
  return repo;
}

/** A pane whose command reads `claude` again (the in-pane steps of an earlier run leave a shell there). */
function claudePane() {
  const bin = path.join(mkWork('net-claude'), 'claude');
  fs.copyFileSync('/bin/bash', bin);
  fs.chmodSync(bin, 0o755);
  O.tmux('respawn-pane', '-k', '-t', '=orchestrator:0.0', `${bin} -c 'read -t 600 _x'`);
  const command = () => O.tmux('list-panes', '-t', '=orchestrator', '-F', '#{pane_current_command}').trim();
  for (let i = 0; i < 100 && command() !== 'claude'; i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  assert.strictEqual(command(), 'claude', 'the fake orchestrator pane did not come back');
}

/** The pin names the pane of the fake orchestrator, so the route is oskar. */
function pinPane() {
  claudePane();
  const pid = Number(O.tmux('list-panes', '-t', '=orchestrator', '-F', '#{pane_pid}').split('\n')[0]);
  const lineage = { pane_pid: pid, matched_pid: pid, cli_pid: process.pid, uid: process.geteuid() };
  const start = lib('owner-proctree.cjs').readStartTime(pid);
  assert.strictEqual(V.S.writePin({ version: 1, oskar_id: 'oskar-9', pinned: V.at(1), pane_pid: pid, pane_start: start, lineage }).ok, true);
}

/** One decision question, one round-limit card that is stored and one that is refused, with the CLI `tools`. */
function roundSteps(tools) {
  const stored = roundRepo(TOOLS, 'net-round-2', 2);   // the logs are built with the unchanged tree, only the cards run `tools`
  const refused = roundRepo(TOOLS, 'net-round-1', 1);
  pinPane();
  const card = (name, repo) => ({
    name,
    ...cli(['ask', '--class', 'round-limit', '--scope', ROUND_SCOPE, '--kind', 'plan', '--recommended', 'split', '--repo', repo],
      { A1_HOST_ID: 'aiserver', A1_NET_SPY_STEP: name }, tools),
  });
  return [card(ROUND_STEPS.stored, stored), card(ROUND_STEPS.refused, refused)];
}

/** The round steps alone on a fresh state dir (used by the controls on a mutated tree copy). */
function runRound(tools) {
  scene('net-round');
  const other = cli(['ask', '--question', 'q', '--option', 'a', '--option', 'b', '--recommended', 'a'], {}, tools);
  return [{ name: 'ask (class decision)', ...other }, ...roundSteps(tools)];
}

function runBattery(opts) {
  const res = [];
  const step = (name, r) => res.push({ name, rc: r.rc, out: r.out });
  const sc = V.seed('net-battery');
  const q2 = O.mkQuestion();
  const ask = ['ask', '--question', 'Which database for the report job?', '--option', 'Postgres', '--option', 'SQLite', '--recommended', 'Postgres'];
  step('ask (dialog route)', cli(ask));
  step('ask (aiserver host id)', cli(ask, { A1_HOST_ID: 'aiserver' }));
  step('ask consent kind (dialog only)', cli([...ask, '--kind', 'consent']));
  step('answer outside the pane tree', cli(['answer', q2.qid, '--choice', 'yes', '--source', V.ROBERT]));
  step('pin outside the pane tree', cli(['pin', 'oskar-x']));
  step('status', cli(['status', q2.qid]));
  step('list', cli(['list']));
  step('remind', cli(['remind', q2.qid]));
  step('verify (seeded record)', cli(['verify', sc.q.qid]));
  step('withdraw', cli(['withdraw', q2.qid]));
  res.push(...roundSteps(TOOLS));
  if (opts && opts.pane) {
    const work = path.dirname(sc.dir);
    const q3 = O.mkQuestion();
    const [pin, ans] = O.inPane(work, [['pin', 'oskar-net'], ['answer', q3.qid, '--choice', 'no', '--source', V.ROBERT]], spyEnv());
    step('pin in the pane tree', pin);
    step('answer in the pane tree', ans);
    step('verify the in-pane answer', cli(['verify', q3.qid]));
    step('ask (host id aiserver, private socket, pin from the pane)', cli(ask, { A1_HOST_ID: 'aiserver' }));
  }
  return res;
}

module.exports = { runBattery, runRound, ROUND_STEPS, ROUND_SCOPE, SPY };

if (require.main === module) {
  const pane = !process.argv.includes('--no-pane');
  process.stdout.write(`${JSON.stringify(runBattery({ pane }))}\n`);
}
