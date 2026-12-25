'use strict';
// No network and no stray child process in the owner commands (spec 040 FR-016, SC-006, wave 6).
//
//   A. Static scan of every _shared/lib/owner-*.cjs: only fs, path, os, crypto, the owner modules and three xprov modules are
//      required, by literal specifier; child_process only in owner-route and owner-proctree, only `execFileSync`, with the
//      tmux binary and the subcommands has-session and list-panes (read-only), never send-keys, a shell or another subcommand;
//      no fetch, WebSocket, XMLHttpRequest, dynamic import, eval, process.binding. The scanner is run on planted sources first
//      (a scanner that cannot go red proves nothing).
//   B. Require graph of each module in a fresh process (Module._load hook): no network module anywhere in the graph, and
//      child_process only where the static closure reaches owner-route or owner-proctree.
//   C. Behaviour: every owner subcommand runs as its own process with fixtures/net-spy.cjs preloaded. The spy log holds 0 network
//      attempts and only tmux has-session / list-panes spawns (no shell). The spy is shown to log when it should.
//   D. `unshare -rn` (SC-006): when the sandbox allows it, the same battery runs without a network interface and gives the
//      same exit codes and an empty spy log. When it does not, an INFO line says so with the error; no PASS line is printed
//      for SC-006 and STATUS records "static require-graph evidence only".
const { assert, t, done, fs, path, requireGraph, mkWork } = require('./test-lib.cjs');
const { spawnSync } = require('child_process');
const O = require('./orch-lib.cjs');
const B = require('./no-network-battery.cjs');

const REPO = process.env.A1_REPO_ROOT;
const TREE = process.env.A1_TREE;
const LIB = path.join(REPO, '_shared/lib');
const SPAWN_MODULES = ['owner-route.cjs', 'owner-proctree.cjs'];
const ALLOWED_BUILTINS = ['fs', 'path', 'os', 'crypto'];
const ALLOWED_RELATIVE = [/^\.\/owner-[a-z-]+\.cjs$/, /^\.\/xprov-owner-home\.cjs$/, /^\.\/xprov-filter\.cjs$/, /^\.\/xprov-oskar-delegation\.cjs$/, /^\.\/rm-guard\.cjs$/];
const NET_MODULES = ['net', 'http', 'https', 'http2', 'tls', 'dns', 'dns/promises', 'dgram', 'worker_threads', 'cluster', 'vm', 'inspector'];
const TMUX_READ_ONLY = ['has-session', 'list-panes'];
const TMUX_OTHER = ['send-keys', 'send-prefix', 'run-shell', 'if-shell', 'new-session', 'new-window', 'kill-server', 'kill-session', 'kill-pane', 'kill-window',
  'respawn-pane', 'respawn-window', 'pipe-pane', 'set-option', 'set-environment', 'source-file', 'attach-session', 'split-window', 'capture-pane',
  'paste-buffer', 'load-buffer', 'set-buffer', 'display-message', 'display-popup', 'command-prompt', 'confirm-before', 'bind-key', 'copy-mode'];
const FORBIDDEN_TOKENS = [
  [/\bfetch\s*\(/, 'fetch'], [/\bWebSocket\b/, 'WebSocket'], [/\bXMLHttpRequest\b/, 'XMLHttpRequest'], [/\bEventSource\b/, 'EventSource'],
  [/process\.binding/, 'process.binding'], [/\bimport\s*\(/, 'dynamic import'], [/\beval\s*\(/, 'eval'], [/new\s+Function\b/, 'new Function'],
  [/(?<![.\w])(execSync|execFile|exec|spawn|spawnSync|fork)\s*\(|\.(execSync|execFile|spawn|spawnSync|fork)\s*\(/, 'child process other than execFileSync'], [/\bshell\s*:/, 'shell option'],
  [/\.connect\s*\(|\.createConnection\s*\(|\.createServer\s*\(/, 'socket call'], [/\/bin\/(ba)?sh\b|\bsh\s+-c\b/, 'shell binary'],
];

const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1');

/** Violations of the FR-016 rules in one module source: [] when clean. `file` is the base name (decides child_process). */
function scan(file, source) {
  const src = stripComments(source);
  const v = [];
  const mayBeSpawn = SPAWN_MODULES.includes(file);
  for (const m of src.matchAll(/\brequire\s*\(\s*([^)]*)\)/g)) {
    const lit = m[1].trim().match(/^(['"])([^'"]+)\1$/);
    if (lit === null) { v.push(`non-literal require(${m[1].trim()})`); continue; }
    const spec = lit[2].replace(/^node:/, '');
    if (spec === 'child_process') { if (!mayBeSpawn) v.push(`child_process in ${file}`); continue; }
    if (ALLOWED_BUILTINS.includes(spec)) continue;
    if (spec === './xprov-consent-question.cjs' && file === 'owner-ask.cjs') continue;
    // bug 2026-12-25-round-limit-card-without-decision: the card of class round-limit asks review round's own rule (read only, lazy).
    if (spec === './review-round.cjs' && file === 'owner-ask.cjs') continue;
    if (ALLOWED_RELATIVE.some((re) => re.test(spec))) continue;
    v.push(`forbidden require ${spec}`);
  }
  for (const [re, name] of FORBIDDEN_TOKENS) if (re.test(src)) v.push(`forbidden: ${name}`);
  for (const sub of TMUX_OTHER) if (src.includes(`'${sub}'`) || src.includes(`"${sub}"`) || src.includes(`\`${sub}`)) v.push(`tmux subcommand ${sub}`);
  const cpDestructure = src.match(/const\s*\{([^}]*)\}\s*=\s*require\(\s*['"](?:node:)?child_process['"]\s*\)/);
  if (/child_process/.test(src)) {
    if (cpDestructure === null || cpDestructure[1].split(',').map((s) => s.trim()).filter(Boolean).join() !== 'execFileSync') v.push('child_process import is not exactly { execFileSync }');
    for (const m of src.matchAll(/execFileSync\s*\(\s*([^,)]*)/g)) if (m[1].trim() !== 'bin') v.push(`execFileSync of ${m[1].trim()} (a bare name is a PATH lookup)`);
    if (file === 'owner-proctree.cjs' && !/function tmuxBinary\(\w*\)[\s\S]*TMUX_CANDIDATES/.test(src)) v.push('execFileSync binary not from the fixed candidate list');
    if (file === 'owner-route.cjs' && !/proctree\.tmuxBinary\(/.test(src)) v.push('route probe binary not from the fixed candidate list of owner-proctree');
    if (file === 'owner-route.cjs' && !/env:\s*proctree\.tmuxEnv\(/.test(src)) v.push('route probe environment is not the fixed one of owner-proctree');
    const subs = [...src.matchAll(/['"]([a-z]+(?:-[a-z]+)+)['"]/g)].map((m) => m[1]).filter((s) => TMUX_READ_ONLY.includes(s));
    if (subs.length === 0) v.push('no tmux read-only subcommand found beside execFileSync');
  }
  return v;
}

const ownerFiles = () => fs.readdirSync(LIB).filter((n) => /^owner-.*\.cjs$/.test(n)).sort();
const readLib = (n) => fs.readFileSync(path.join(LIB, n), 'utf8');

// ---- A. static scan ----
t('there are owner modules and every one is listed in the feature map (a new module cannot dodge this case)', () => {
  const files = ownerFiles();
  assert.ok(files.length >= 11, files.join());
  const map = fs.readFileSync(path.join(REPO, '.a1/verify/feature-map.json'), 'utf8');
  for (const f of files) assert.ok(map.includes(`_shared/lib/${f}`), `${f} is not in .a1/verify/feature-map.json`);
});
t('static scan: every owner module is clean (no network module, no shell, no stray child process, tmux read-only)', () => {
  for (const f of ownerFiles()) assert.deepStrictEqual(scan(f, readLib(f)), [], f);
});
t('static scan: child_process is loaded by owner-route and owner-proctree only, and each runs exactly the two read-only subcommands in total', () => {
  const users = ownerFiles().filter((f) => /child_process/.test(stripComments(readLib(f))));
  assert.deepStrictEqual(users, SPAWN_MODULES.slice().sort());
  const subs = new Set();
  for (const f of users) for (const m of stripComments(readLib(f)).matchAll(/['"]([a-z]+(?:-[a-z]+)+)['"]/g)) if (TMUX_READ_ONLY.includes(m[1])) subs.add(m[1]);
  assert.deepStrictEqual([...subs].sort(), TMUX_READ_ONLY.slice().sort());
});
const PLANTED = [
  ['require net', "const n = require('net');"], ['require node:https', "const h = require('node:https');"], ['require dgram', "require('dgram')"],
  ['require dns', "const d = require(\"dns\");"], ['require tls', "require('tls')"], ['fetch call', 'const r = fetch(url);'], ['WebSocket', 'new WebSocket(u)'],
  ['dynamic import', "await import('http')"], ['non-literal require', 'require(name)'], ['unknown module', "require('left-pad')"],
  ['child_process in a non-spawn module', "const { execFileSync } = require('child_process');"], ['spawn', "const cp = require('child_process'); cp.spawn('tmux', [])"], ['cp.execSync method', 'cp.execSync(cmd)'], ['bare exec call', 'exec(cmd)'],
  ['execSync with a shell string', "execSync('tmux send-keys x')"], ['shell option', "const o = { shell: true };"], ['send-keys literal', "const a = ['send-keys', '-t', 'x'];"],
  ['kill-server literal', "const a = ['kill-server'];"], ['process.binding', "process.binding('tcp_wrap')"], ['eval', 'eval(code)'], ['.connect call', 'sock.connect(80)'],
  ['sh -c', "const c = 'sh -c ls';"], ['an xprov module outside the allowlist', "require('./xprov-consent-marker.cjs')"],
];
for (const [name, line] of PLANTED) {
  t(`static scan control: a planted ${name} is reported`, () => assert.notDeepStrictEqual(scan('owner-text.cjs', `'use strict';\n${line}\n`), []));
}
t('static scan control: review-round.cjs is allowed for owner-ask.cjs only', () => {
  const line = "require('./review-round.cjs');\n";
  assert.deepStrictEqual(scan('owner-ask.cjs', line), []);
  assert.notDeepStrictEqual(scan('owner-text.cjs', line), []);
  assert.notDeepStrictEqual(scan('owner-ask.cjs', "require('./gate-log.cjs');\n"), []);
});
t('static scan control: child_process other than { execFileSync } is reported in a spawn module', () => {
  assert.notDeepStrictEqual(scan('owner-route.cjs', "const { execFileSync, spawn } = require('child_process');\nexecFileSync(bin, ['has-session']);\n"), []);
  assert.notDeepStrictEqual(scan('owner-route.cjs', "const { execFileSync } = require('child_process');\nexecFileSync('sh', ['has-session']);\n"), []);
  const ROUTE_OK = "const { execFileSync } = require('child_process');\nconst bin = proctree.tmuxBinary(e);\nexecFileSync(bin, ['has-session', 'list-panes'], { env: proctree.tmuxEnv(e) });\n";
  assert.deepStrictEqual(scan('owner-route.cjs', ROUTE_OK), []);
  // m4: the route probe must use the fixed binary list and the clean environment of owner-proctree
  assert.notDeepStrictEqual(scan('owner-route.cjs', "const { execFileSync } = require('child_process');\nexecFileSync('tmux', ['has-session', 'list-panes']);\n"), []);
  assert.notDeepStrictEqual(scan('owner-route.cjs', ROUTE_OK.replace('proctree.tmuxBinary(e)', "'tmux'")), []);
  assert.notDeepStrictEqual(scan('owner-route.cjs', ROUTE_OK.replace('{ env: proctree.tmuxEnv(e) }', '{ env: process.env }')), []);
});
t('static scan control: a send-keys mention in a comment is not a finding, in code it is', () => {
  assert.deepStrictEqual(scan('owner-text.cjs', "// tmux send-keys is never used\nconst x = 1;\n"), []);
  assert.notDeepStrictEqual(scan('owner-text.cjs', "const x = 'send-keys';\n"), []);
});

// ---- B. require graph ----
function closure(file, seen) {
  const out = seen || new Set();
  if (out.has(file)) return out;
  out.add(file);
  for (const m of stripComments(readLib(file)).matchAll(/require\(\s*['"]\.\/(owner-[a-z]+\.cjs)['"]/g)) closure(m[1], out);
  return out;
}
for (const f of ownerFiles()) {
  t(`require graph of ${f}: no network module; child_process only inside the closure of route or proctree`, () => {
    const g = requireGraph(path.join(TREE, '_shared/lib', f)).map((s) => s.replace(/^node:/, ''));
    for (const n of NET_MODULES) assert.ok(!g.includes(n), `${n} in the graph of ${f}: ${g}`);
    const reaches = [...closure(f)].some((m) => SPAWN_MODULES.includes(m));
    if (g.includes('child_process')) assert.ok(reaches, `${f} loads child_process but its closure reaches no spawn module`);
    if (SPAWN_MODULES.includes(f)) assert.ok(g.includes('child_process'), `${f} should load child_process`);
  });
}
t('require graph control: the hook sees a network module a module pulls in (the graph can go red)', () => {
  const dir = mkWork('net-graph');
  fs.writeFileSync(path.join(dir, 'leaf.cjs'), "require('node:https');\n");
  fs.writeFileSync(path.join(dir, 'entry.cjs'), "require('./leaf.cjs');\n");
  const g = requireGraph(path.join(dir, 'entry.cjs')).map((s) => s.replace(/^node:/, ''));
  assert.ok(g.includes('https'), String(g));
});

// ---- C. behaviour under the spy ----
const readSpy = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const firstSub = (args) => { const i = args[0] === '-S' ? 2 : 0; return args[i]; };
const spyLog = (label) => path.join(mkWork(label), 'spy.jsonl');

let direct = null;
function directRun() {
  if (direct === null) {
    const log = spyLog('net-spy-direct');
    process.env.A1_NET_SPY_LOG = log;
    direct = { log, res: B.runBattery({ pane: true }) };
  }
  return direct;
}

t('the spy sees a connection attempt, a DNS lookup, fetch and a child process (the spy can go red)', () => {
  const log = spyLog('net-spy-ctl');
  const run = (code) => spawnSync(process.execPath, ['-e', `try{${code}}catch(e){}`], { env: { ...process.env, NODE_OPTIONS: `--require=${B.SPY}`, A1_NET_SPY_LOG: log }, encoding: 'utf8' });
  run("require('net').connect(9, '192.0.2.1')");
  run("require('dns').lookup('example.invalid', () => {})");
  run(['globalThis.fetch', "('ht" + "tp://192.0.2.1:9/')"].join(''));
  run("require('child_process').execFileSync('true', [])");
  const rows = readSpy(log);
  assert.ok(rows.filter((r) => r.k === 'net').length >= 3, JSON.stringify(rows));
  assert.ok(rows.some((r) => r.k === 'spawn' && r.file === 'true'), JSON.stringify(rows));
});
t('the battery ran every subcommand to a defined end: no crash, and ask, verify and the in-pane answer succeeded', () => {
  const { res } = directRun();
  for (const r of res) assert.ok([0, 1, 3, 4, 5].includes(r.rc), `${r.name}: exit ${r.rc} ${r.out.slice(0, 160)}`);
  const by = (n) => res.find((r) => r.name === n);
  assert.strictEqual(by('verify (seeded record)').rc, 0);
  assert.strictEqual(by('answer in the pane tree').rc, 0);
  assert.strictEqual(by('verify the in-pane answer').rc, 0);
  assert.strictEqual(by('ask consent kind (dialog only)').rc, 4);
  assert.strictEqual(by('answer outside the pane tree').rc, 5);
});
t('SC-006 behaviour: 0 network attempts (connect, listen, dgram, dns, fetch, WebSocket) over the whole battery', () => {
  const { log } = directRun();
  assert.deepStrictEqual(readSpy(log).filter((r) => r.k === 'net'), []);
});
t('FR-016 behaviour: the only child processes are tmux has-session and list-panes, without a shell', () => {
  const rows = readSpy(directRun().log).filter((r) => r.k === 'spawn');
  assert.ok(rows.length >= 3, `too few probes seen: ${rows.length}`);
  for (const r of rows) {
    assert.strictEqual(r.via, 'execFileSync', JSON.stringify(r));
    assert.strictEqual(r.shell, false, JSON.stringify(r));
    assert.ok(/(^|\/)tmux$/.test(r.file), JSON.stringify(r));
    assert.ok(TMUX_READ_ONLY.includes(firstSub(r.args)), JSON.stringify(r));
    assert.ok(!r.args.includes('send-keys'), JSON.stringify(r));
  }
  assert.ok(rows.some((r) => firstSub(r.args) === 'has-session') && rows.some((r) => firstSub(r.args) === 'list-panes'), 'both probes should have run');
});

// ---- D. unshare -rn ----
const probe = spawnSync('unshare', ['-rn', 'true'], { encoding: 'utf8' });
const unshareWorks = probe.status === 0;
if (!unshareWorks) {
  const why = `${probe.error ? probe.error.message : ''}${probe.stderr || ''}`.trim().replace(/\s+/g, ' ') || `exit ${probe.status}`;
  console.log(`INFO  unshare: not available: ${why}`);
  console.log(`INFO  SC-006: static require-graph evidence only, unshare -rn not available: ${why}`);
} else {
  t('SC-006 control: inside `unshare -rn` a connection attempt fails at once (the namespace has no network)', () => {
    const r = spawnSync('unshare', ['-rn', process.execPath, '-e', "const s=require('net').connect(9,'192.0.2.1');s.on('error',e=>{console.log(e.code);process.exit(0)});setTimeout(()=>{console.log('NO_ERROR');process.exit(0)},3000)"], { encoding: 'utf8' });
    assert.ok(/ENETUNREACH|EADDRNOTAVAIL|ENETDOWN/.test(r.stdout), `${r.stdout}${r.stderr}`);
  });
  t('SC-006: the battery (without the in-pane steps, whose pane lives outside the namespace) under `unshare -rn` gives the direct run\'s exit codes and an empty spy log', () => {
    const log = spyLog('net-spy-ns');
    const r = spawnSync('unshare', ['-rn', process.execPath, path.join(__dirname, 'no-network-battery.cjs'), '--no-pane'], { encoding: 'utf8', env: { ...process.env, A1_NET_SPY_LOG: log } });
    assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`.slice(0, 400));
    const inNs = JSON.parse(r.stdout.trim().split('\n').pop());
    const want = directRun().res.filter((x) => inNs.some((y) => y.name === x.name));
    assert.strictEqual(inNs.length, want.length, 'every in-namespace step has a direct counterpart');
    const off = inNs.filter((x, i) => x.rc !== want[i].rc).map((x) => `${x.name}: ${x.out.trim().slice(0, 200)}`);
    assert.deepStrictEqual(off, [], 'exit codes differ in the namespace');
    assert.ok(inNs.length >= 10, `battery too small: ${inNs.length}`);
    assert.deepStrictEqual(readSpy(log).filter((x) => x.k === 'net'), []);
    assert.ok(readSpy(log).some((x) => x.k === 'spawn' && /tmux$/.test(x.file)), 'the in-namespace battery ran no tmux probe: the run is not comparable');
  });
}

process.on('exit', O.cleanup);
done();
