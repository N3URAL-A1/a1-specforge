'use strict';
// Writes pin.json for a fake orchestrator pane the way `owner pin` records it (pane pid and its start time), for the
// route and ask cases. Usage: node pin-fixture.cjs <tree> <socket> [--start-delta N] [--pane-pid N] [--id ID] [--target T]
// (--target: the tmux target whose first pane is pinned, default =orchestrator = the current window; =orchestrator:0 = window 0)
// State dir, HOME and A1_FX_ROOT come from the environment (sandbox). Exits 1 without a pin when the pane is not there.
const path = require('path');
const { execFileSync } = require('child_process');

const [tree, sock, ...rest] = process.argv.slice(2);
if (!tree || !sock) process.exit(1);
const opt = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };
const lib = (n) => require(path.join(tree, '_shared/lib', n));
const proc = lib('owner-proctree.cjs');
const store = lib('owner-store.cjs');

let panePid;
try {
  const out = execFileSync('tmux', ['-S', sock, '-f', '/dev/null', 'list-panes', '-t', opt('--target') || '=orchestrator', '-F', '#{pane_pid}'], { env: { PATH: process.env.PATH }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  panePid = Number(out.split('\n')[0]);
} catch (_e) { process.exit(1); }
const pid = opt('--pane-pid') === undefined ? panePid : Number(opt('--pane-pid'));
const start = proc.readStartTime(panePid);
if (!Number.isInteger(panePid) || start === null) process.exit(1);
const delta = Number(opt('--start-delta') || 0);
const lineage = { pane_pid: pid, matched_pid: pid, cli_pid: process.pid, uid: process.geteuid() };
const w = store.writePin({ version: 1, oskar_id: opt('--id') || 'oskar-fixture', pinned: new Date().toISOString(), pane_pid: pid, pane_start: start + delta, lineage });
process.exit(w.ok ? 0 : 1);
