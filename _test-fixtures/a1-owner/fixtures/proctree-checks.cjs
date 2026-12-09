'use strict';
// owner-proctree tests (spec 040 FR-006, F1 process-tree check, wave 3). Real chain: a CLI started as a child of the
// pane process of the private fake orchestrator (respawn-pane) must be "in tree"; one started from this test is not.
const { execFileSync, spawnSync } = require('child_process');
const { assert, t, done, lib, fs, path, mkWork } = require('./test-lib.cjs');

const P = lib('owner-proctree.cjs');
const OH = lib('xprov-owner-home.cjs');
const LIVE_P = require(path.join(process.env.A1_REPO_ROOT, '_shared/lib/owner-proctree.cjs'));
const SOCK = process.env.A1_OWNER_TMUX_SOCKET;
const TOOLS = path.join(process.env.A1_TREE, '_shared/lib/owner-proctree.cjs');
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, '-f', '/dev/null', ...a], { env: { PATH: process.env.PATH }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const WAIT_TRIES = 100;

function sleepMs(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
function waitFile(p) { for (let i = 0; i < WAIT_TRIES; i++) { if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8'); sleepMs(100); } return null; }

/** Runs `node <script>` as a child of the pane process of =orchestrator; returns what the script printed. */
function runInPane(work, body) {
  const out = path.join(work, 'pane-out.txt');
  const script = path.join(work, 'pane.sh');
  fs.writeFileSync(script, `#!/usr/bin/env bash\nA1_OWNER_TMUX_SOCKET='${SOCK}' ${body} > '${out}.tmp' 2>&1; echo "rc=$?" >> '${out}.tmp'; mv '${out}.tmp' '${out}'\nread -t 30 _x\n`, { mode: 0o700 });
  tmux('respawn-pane', '-k', '-t', '=orchestrator:0.0', `bash ${script}`);
  return waitFile(out);
}
const probeJs = (work) => {
  const f = path.join(work, 'probe.cjs');
  fs.writeFileSync(f, `const P=require(${JSON.stringify(TOOLS)});console.log(JSON.stringify(P.inOrchestratorTree()));`);
  return f;
};

t('the sandbox has a private orchestrator socket below the suite root', () => {
  assert.ok(SOCK && SOCK.startsWith(`${process.env.A1_FX_ROOT}${path.sep}`), `socket: ${SOCK}`);
  assert.ok(tmux('list-panes', '-t', '=orchestrator', '-F', '#{pane_pid}').trim().match(/^\d+$/));
});

t('tmux args: test mode adds the private socket; the live module ignores A1_OWNER_TMUX_SOCKET', () => {
  const env = { A1_OWNER_TMUX_SOCKET: SOCK };
  assert.strictEqual(OH.TEST_MODE, true);
  assert.deepStrictEqual(P.tmuxArgs(env), ['-S', SOCK, 'list-panes', '-s', '-t', '=orchestrator', '-F', '#{pane_pid}']);
  assert.strictEqual(LIVE_P.tmuxArgs(env).includes('-S'), false);
  assert.deepStrictEqual(LIVE_P.tmuxArgs(env), ['list-panes', '-s', '-t', '=orchestrator', '-F', '#{pane_pid}']);
  assert.deepStrictEqual(P.tmuxArgs({}), ['list-panes', '-s', '-t', '=orchestrator', '-F', '#{pane_pid}']);
});

t('the child environment carries no TMUX, TMUX_TMPDIR or caller PATH', () => {
  const e = P.tmuxEnv({ TMUX: '/x/y,1,0', TMUX_TMPDIR: '/x', PATH: '/evil', HOME: '/h' });
  assert.deepStrictEqual(Object.keys(e).sort(), ['PATH']);
  assert.ok(!e.PATH.includes('evil'));
});

t('parsePanePids accepts positive integers only, else null (fail closed)', () => {
  assert.deepStrictEqual(P.parsePanePids('123\n'), [123]);
  assert.deepStrictEqual(P.parsePanePids('123\n456\n'), [123, 456]);
  for (const bad of ['', '\n', 'abc\n', '12x\n', '-5\n', '0\n', '1\n', '1.5\n', '123\nfoo\n', ' 12\n', '99999999999999999999\n', '0x10\n']) {
    assert.strictEqual(P.parsePanePids(bad), null, JSON.stringify(bad));
  }
});

t('parsePpid reads the ppid after the LAST ")" (a command name may hold ")" and spaces)', () => {
  assert.strictEqual(P.parsePpid('4242 (node) S 77 4242 4242 0 -1'), 77);
  assert.strictEqual(P.parsePpid('4242 (a) 1 (b) S 88 4242'), 88);
  for (const bad of ['', 'garbage', '1 (x) S', '1 (x) S abc 3', '1 (x) S -4 3', '1 (x) S 0 3']) assert.strictEqual(P.parsePpid(bad), null, bad);
});

t('walkUp finds a pane pid among the ancestors and stops at pid 1, a loop, a read error and the depth limit', () => {
  const chain = { 500: 400, 400: 300, 300: 200, 200: 1 };
  const reader = (m) => (pid) => (pid in m ? m[pid] : null);
  assert.deepStrictEqual(P.walkUp(500, [300], reader(chain)), { ok: true, matched_pid: 300 });
  assert.deepStrictEqual(P.walkUp(300, [300], reader(chain)), { ok: true, matched_pid: 300 });
  assert.strictEqual(P.walkUp(500, [999], reader(chain)).ok, false);
  assert.strictEqual(P.walkUp(500, [1], reader(chain)).ok, false);        // pid 1 is never a pane match
  assert.strictEqual(P.walkUp(500, [200], reader({ 500: 400, 400: null })).ok, false);   // read error mid-chain
  assert.strictEqual(P.walkUp(500, [200], reader({ 500: 400, 400: 500 })).ok, false);    // loop
  const deep = {}; for (let i = 2; i < 500; i++) deep[i] = i - 1; deep[500] = 499;
  assert.strictEqual(P.walkUp(500, [1], reader(deep)).ok, false);
  assert.strictEqual(P.walkUp(500, [], reader(chain)).ok, false);
  assert.strictEqual(P.walkUp('x', [3], reader(chain)).ok, false);
});

t('the real /proc reader returns this process parent', () => {
  assert.strictEqual(P.readPpid(process.pid), process.ppid);
  assert.strictEqual(P.readPpid(2147483646), null);
});

t('a process with ")" in its command name still parses (real /proc/<pid>/stat)', () => {
  const work = mkWork('pt-comm');
  const weird = path.join(work, 'x) 1 (y');
  fs.copyFileSync(process.execPath, weird); fs.chmodSync(weird, 0o700);
  const r = spawnSync(weird, ['-e', `const P=require(${JSON.stringify(TOOLS)});console.log(P.readPpid(process.pid)===process.ppid)`], { encoding: 'utf8', env: { ...process.env } });
  assert.strictEqual(r.stdout.trim(), 'true', `${r.stdout}${r.stderr}`);
});

t('positive: a process started inside the pane process tree is in tree', () => {
  const work = mkWork('pt-pos');
  const out = runInPane(work, `node ${probeJs(work)}`);
  assert.ok(out, 'no pane output');
  const line = JSON.parse(out.split('\n')[0]);
  assert.strictEqual(line.ok, true, out);
  assert.ok(Number.isInteger(line.pane_pid) && Number.isInteger(line.matched_pid), out);
});

t('negative: the same call from outside the pane tree is not in tree', () => {
  const work = mkWork('pt-neg');
  const r = execFileSync(process.execPath, [probeJs(work)], { encoding: 'utf8', env: { ...process.env, A1_OWNER_TMUX_SOCKET: SOCK } });
  const o = JSON.parse(r);
  assert.strictEqual(o.ok, false, r);
  assert.strictEqual(o.reason, 'not_oskar');
});

t('orch-lib refuses to load with an empty A1_OWNER_TMUX_SOCKET and its tmux() refuses without one (never `tmux -S \'\'`)', () => {
  const lib = path.join(__dirname, 'orch-lib.cjs');
  const base = { PATH: process.env.PATH, A1_FX_ROOT: process.env.A1_FX_ROOT, A1_REPO_ROOT: process.env.A1_REPO_ROOT, A1_TREE: process.env.A1_TREE };
  const empty = spawnSync(process.execPath, ['-e', 'require(process.argv[1])', lib], { encoding: 'utf8', env: { ...base, A1_OWNER_TMUX_SOCKET: '' } });
  assert.notStrictEqual(empty.status, 0, 'loaded with an empty socket');
  assert.ok(/A1_OWNER_TMUX_SOCKET is empty/.test(empty.stderr), empty.stderr);
  const unset = spawnSync(process.execPath, ['-e', 'try{require(process.argv[1]).tmux("list-sessions");console.log("RAN")}catch(e){console.log(e.message)}', lib], { encoding: 'utf8', env: base });
  assert.ok(/no A1_OWNER_TMUX_SOCKET/.test(unset.stdout), `${unset.stdout}${unset.stderr}`);
});

t('m3: a process in a pane of a NON-current window of the session is in tree (list-panes -s covers the whole session)', () => {
  const work = mkWork('pt-win');
  tmux('new-window', '-t', '=orchestrator:', 'read -t 60 _x');   // window 1 becomes current; the CLI runs in window 0
  assert.strictEqual(tmux('display-message', '-p', '-t', '=orchestrator:', '#{window_index}').trim(), '1');
  const out = runInPane(work, `node ${probeJs(work)}`);
  assert.ok(out, 'no pane output');
  const line = JSON.parse(out.split('\n')[0]);
  assert.strictEqual(line.ok, true, out);
});

t('m4: the tmux binary is the fixed list; A1_OWNER_TMUX_BIN counts in test mode only, as an absolute path', () => {
  const env = { A1_OWNER_TMUX_BIN: '/opt/shim/tmux' };
  assert.strictEqual(P.tmuxBinary(env), '/opt/shim/tmux');
  assert.strictEqual(P.tmuxBinary({ A1_OWNER_TMUX_BIN: 'tmux' }), null);   // a relative name would be a PATH lookup: refused
  assert.notStrictEqual(LIVE_P.tmuxBinary(env), '/opt/shim/tmux');
  assert.ok(LIVE_P.tmuxBinary(env) === null || ['/usr/bin/tmux', '/usr/local/bin/tmux', '/opt/homebrew/bin/tmux', '/bin/tmux'].includes(LIVE_P.tmuxBinary(env)));
  assert.ok(['/usr/bin/tmux', '/usr/local/bin/tmux', '/opt/homebrew/bin/tmux', '/bin/tmux'].includes(P.tmuxBinary({})), String(P.tmuxBinary({})));
});

t('fail closed: no session named orchestrator, no server, an unreadable socket', () => {
  const work = mkWork('pt-fc');
  const run = (sock) => JSON.parse(execFileSync(process.execPath, [probeJs(work)], { encoding: 'utf8', env: { ...process.env, A1_OWNER_TMUX_SOCKET: sock } }));
  assert.strictEqual(run(path.join(work, 'no-server.sock')).ok, false);
  assert.strictEqual(run(path.join(work, 'dir-not-socket')).ok, false);
  tmux('new-session', '-d', '-s', 'other', 'read -t 60 _x');
  tmux('kill-session', '-t', '=orchestrator');
  assert.strictEqual(run(SOCK).ok, false);   // only session "other" remains: =orchestrator is missing
});

t('the live tree never reads A1_OWNER_TMUX_SOCKET (no private socket outside test mode)', () => {
  const src = fs.readFileSync(path.join(process.env.A1_REPO_ROOT, '_shared/lib/owner-proctree.cjs'), 'utf8');
  assert.ok(/TEST_MODE\s*===\s*true/.test(src));
  assert.ok(!/shell\s*:\s*true|\bexec\(|execSync\(|spawnSync\(|spawn\(/.test(src.replace(/\/\/.*$/gm, '')), 'must use execFileSync with an argument array only');
});

process.on('exit', () => { try { tmux('kill-server'); } catch (_e) { /* already gone */ } });
done();
