'use strict';
// One run of every owner subcommand through the CLI of the tree copy, each as its own process with the net spy preloaded
// (spec 040 FR-016, wave 6). Used twice by no-network-checks.cjs: in the test process, and inside `unshare -rn`.
//   runBattery({ pane })  -> [{ name, rc }]   pane: also run the in-pane steps (needs the fake orchestrator socket)
// Run directly (`node no-network-battery.cjs [--no-pane]`) it prints the result as one JSON line.
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { assert, fs, lib, mkWork, path, scene } = require('./test-lib.cjs');
const V = require('./verify-lib.cjs');
const O = require('./orch-lib.cjs');
const R = require('./round-repos.cjs');

const SPY = path.join(__dirname, 'net-spy.cjs');
const TOOLS = path.join(process.env.A1_TREE, '_shared/a1-tools.cjs');
const NOW = '2026-12-09T10:05:00.000Z';

const spyEnv = () => ({ NODE_OPTIONS: `--require=${SPY}`, A1_NET_SPY_LOG: process.env.A1_NET_SPY_LOG, A1_OWNER_NOW: NOW });

function cli(argv, extra, tools, base) {
  const r = spawnSync(process.execPath, [tools || TOOLS, 'owner', ...argv], { encoding: 'utf8', env: { ...(base || process.env), ...spyEnv(), ...(extra || {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
  return { rc: r.status, out: `${r.stdout}${r.stderr}` };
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

// The card cases (bug 2026-12-25-round-limit-card-without-decision) are the only steps that may start git. Each gets variables
// that the evidence read must drop or override, and no other GIT_* variable, so the spy sees exactly what is handed on.
const CALLER_GIT = Object.freeze({ GIT_INDEX_FILE: '/nonexistent/index', GIT_NO_LAZY_FETCH: '0', GIT_ALLOW_PROTOCOL: 'ssh:file' });
const withoutGit = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));

/** Every file below `root` with the hash of its bytes (a link with its target, a directory by name). */
function snapshot(root, rel = '') {
  return fs.readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap((e) => {
    const name = path.join(rel, e.name);
    if (e.isDirectory()) return [`${name}/`, ...snapshot(root, name)];
    const bytes = e.isSymbolicLink() ? fs.readlinkSync(path.join(root, name)) : fs.readFileSync(path.join(root, name));
    return [`${name} ${crypto.createHash('sha256').update(bytes).digest('hex')}`];
  }).sort();
}

const storedCards = () => fs.readdirSync(process.env.A1_OWNER_STATE_DIR).filter((n) => n.startsWith('q-')).length;

/** Every card case with the CLI `tools`; `changed` lists what differs in the repository afterwards, `added` counts new records. */
function roundSteps(tools, repos) {
  pinPane();
  return R.CARDS.map((c) => {
    const repo = repos[c.repo];
    const before = snapshot(repo);
    const records = storedCards();
    const r = cli(['ask', '--class', 'round-limit', '--scope', c.scope, '--kind', c.kind, '--recommended', c.recommended, '--repo', repo],
      { ...CALLER_GIT, A1_HOST_ID: 'aiserver', A1_NET_SPY_STEP: c.name }, tools, withoutGit());
    const after = snapshot(repo);
    const changed = [...after.filter((l) => !before.includes(l)), ...before.filter((l) => !after.includes(l))];
    return { name: c.name, ...r, changed, added: storedCards() - records };
  });
}

/** The card cases alone, on a fresh state dir and on copies of the repositories (used by the controls on a mutated tree). */
function runRound(tools) {
  const repos = R.copiedRepos();
  scene('net-round');
  const other = cli(['ask', '--question', 'q', '--option', 'a', '--option', 'b', '--recommended', 'a'], {}, tools);
  return [{ name: 'ask (class decision)', ...other }, ...roundSteps(tools, repos)];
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
  res.push(...roundSteps(TOOLS, R.cardRepos()));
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

module.exports = { runBattery, runRound, SPY };

if (require.main === module) {
  const pane = !process.argv.includes('--no-pane');
  process.stdout.write(`${JSON.stringify(runBattery({ pane }))}\n`);
}
