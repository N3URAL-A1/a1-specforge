'use strict';
// One run of every owner subcommand through the CLI of the tree copy, each as its own process with the net spy preloaded
// (spec 040 FR-016, wave 6). Used twice by no-network-checks.cjs: in the test process, and inside `unshare -rn`.
//   runBattery({ pane })  -> [{ name, rc }]   pane: also run the in-pane steps (needs the fake orchestrator socket)
// Run directly (`node no-network-battery.cjs [--no-pane]`) it prints the result as one JSON line.
const { spawnSync } = require('child_process');
const { path } = require('./test-lib.cjs');
const V = require('./verify-lib.cjs');
const O = require('./orch-lib.cjs');

const SPY = path.join(__dirname, 'net-spy.cjs');
const TOOLS = path.join(process.env.A1_TREE, '_shared/a1-tools.cjs');
const NOW = '2026-12-09T10:05:00.000Z';

const spyEnv = () => ({ NODE_OPTIONS: `--require=${SPY}`, A1_NET_SPY_LOG: process.env.A1_NET_SPY_LOG, A1_OWNER_NOW: NOW });

function cli(argv, extra) {
  const r = spawnSync(process.execPath, [TOOLS, 'owner', ...argv], { encoding: 'utf8', env: { ...process.env, ...spyEnv(), ...(extra || {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
  return { rc: r.status, out: `${r.stdout}${r.stderr}` };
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

module.exports = { runBattery, SPY };

if (require.main === module) {
  const pane = !process.argv.includes('--no-pane');
  process.stdout.write(`${JSON.stringify(runBattery({ pane }))}\n`);
}
