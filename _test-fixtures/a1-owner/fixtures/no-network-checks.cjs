'use strict';
// No network and no stray child process in the owner commands (spec 040 FR-016, SC-006, wave 6).
//
//   The guard finds accidental or careless new edges; it does not aim to find code written to hide from it.
//   One exception, one edge: owner-ask.cjs requires review-round.cjs, once, in the function that runs only for class round-limit
//   (bug 2026-12-25-round-limit-card-without-decision); what that module loads and which git calls it makes are pinned in B and C.
//   A. Static scan of every _shared/lib/owner-*.cjs: only fs, path, os, crypto, the owner modules and three xprov modules are
//      required, by literal specifier; child_process only in owner-route and owner-proctree, only `execFileSync`, with the
//      tmux binary and the subcommands has-session and list-panes (read-only), never send-keys, a shell or another subcommand;
//      no fetch, WebSocket, XMLHttpRequest, dynamic import, eval, process.binding, getBuiltinModule. The scanner is run on planted sources first
//      (a scanner that cannot go red proves nothing).
//   B. Require graph of each module in a fresh process (Module._load hook): no network module anywhere in the graph, and
//      child_process only where the static closure reaches owner-route or owner-proctree.
//   C. Behaviour: every owner subcommand runs as its own process with fixtures/net-spy.cjs preloaded. The spy log holds 0 network
//      attempts, the tmux has-session / list-panes spawns (no shell) and the pinned git calls of the round-limit card cases, with
//      their time limit and git variables; no card case changes a file of its repository. The spy is shown to log when it should.
//   D. `unshare -rn` (SC-006): when the sandbox allows it, the same battery runs without a network interface and gives the
//      same exit codes, no network attempt and no child process outside the list. When it does not, an INFO line says so with the error; no PASS line is printed
//      for SC-006 and STATUS records "static require-graph evidence only".
const { assert, t, done, fs, path, requireGraph, mkWork } = require('./test-lib.cjs');
const { spawnSync } = require('child_process');
const O = require('./orch-lib.cjs');
const B = require('./no-network-battery.cjs');
const R = require('./round-repos.cjs');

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
  [/process\.binding/, 'process.binding'], [/getBuiltinModule/, 'getBuiltinModule'], [/\bimport\s*\(/, 'dynamic import'], [/\beval\s*\(/, 'eval'], [/new\s+Function\b/, 'new Function'],
  [/(?<![.\w])(execSync|execFile|exec|spawn|spawnSync|fork)\s*\(|\.(execSync|execFile|spawn|spawnSync|fork)\s*\(/, 'child process other than execFileSync'], [/\bshell\s*:/, 'shell option'],
  [/\.connect\s*\(|\.createConnection\s*\(|\.createServer\s*\(/, 'socket call'], [/\/bin\/(ba)?sh\b|\bsh\s+-c\b/, 'shell binary'],
];

const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1');

// The local modules that review-round.cjs has loaded after the card check ran, itself included. Exact: a change is a decision.
const ROUND_CLOSURE = Object.freeze([
  'emit-exit.cjs', 'fs-safe.cjs', 'gate-ids.cjs', 'gate-log.cjs', 'git-env.cjs', 'intent-child.cjs', 'io-frontmatter.cjs',
  'io-nested-frontmatter.cjs', 'io-roots.cjs', 'io-scalar.cjs', 'io.cjs', 'locks.cjs', 'owner-round-class.cjs', 'owner-text.cjs',
  'review-intake.cjs', 'review-round-proof.cjs', 'review-round.cjs', 'review-rows.cjs', 'rm-guard.cjs', 'vault-common.cjs',
  'xprov-filter.cjs', 'xprov-owner-home.cjs', 'xprov.cjs',
]);
const EDGE_RE = /\brequire\s*\(\s*['"]\.\/review-round\.cjs['"]\s*\)/g;

/** The one allowed edge of owner-ask.cjs: at most one require of review-round.cjs, inside roundRefusal behind its class guard. */
function edgeProblems(src) {
  const count = (src.match(EDGE_RE) || []).length;
  if (count === 0) return [];
  if (count > 1) return [`${count} requires of review-round.cjs (exactly one is allowed)`];
  const body = src.match(/^function roundRefusal\(v\) \{\n {2}if \(!v\.binding\) return null;\n([\s\S]*?)\n\}$/m);
  return body !== null && body[1].match(EDGE_RE) !== null ? [] : ['review-round.cjs is required outside roundRefusal, the function of class round-limit'];
}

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
    if (spec === './review-round.cjs' && file === 'owner-ask.cjs') continue;
    if (ALLOWED_RELATIVE.some((re) => re.test(spec))) continue;
    v.push(`forbidden require ${spec}`);
  }
  if (file === 'owner-ask.cjs') v.push(...edgeProblems(src));
  if (/\brequire\b(?!\s*\()/.test(src)) v.push('require used other than as a direct call');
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
  ['kill-server literal', "const a = ['kill-server'];"], ['process.binding', "process.binding('tcp_wrap')"], ['getBuiltinModule', "process.getBuiltinModule('net');"], ['eval', 'eval(code)'], ['.connect call', 'sock.connect(80)'],
  ['sh -c', "const c = 'sh -c ls';"], ['an xprov module outside the allowlist', "require('./xprov-consent-marker.cjs')"],
];
for (const [name, line] of PLANTED) {
  t(`static scan control: a planted ${name} is reported`, () => assert.notDeepStrictEqual(scan('owner-text.cjs', `'use strict';\n${line}\n`), []));
}
const EDGE = "require('./review-round.cjs')";
const EDGE_FN = `function roundRefusal(v) {\n  if (!v.binding) return null;\n  return ${EDGE};\n}\n`;
t('static scan: owner-ask.cjs holds exactly one require of review-round.cjs', () => {
  assert.strictEqual((stripComments(readLib('owner-ask.cjs')).match(EDGE_RE) || []).length, 1);
});
t('static scan control: the one edge is green, every other shape of it is reported', () => {
  assert.deepStrictEqual(scan('owner-ask.cjs', EDGE_FN), []);
  const red = [
    ['another owner module', 'owner-text.cjs', EDGE_FN],
    ['a top-level require', 'owner-ask.cjs', `const r = ${EDGE};\n`],
    ['a second require', 'owner-ask.cjs', `${EDGE_FN}const r = ${EDGE};\n`],
    ['two in the function', 'owner-ask.cjs', EDGE_FN.replace('  return ', `  ${EDGE};\n  return `)],
    ['another function', 'owner-ask.cjs', EDGE_FN.replace('roundRefusal', 'validate')],
    ['without the class guard', 'owner-ask.cjs', EDGE_FN.replace('  if (!v.binding) return null;\n', '')],
    ['the module without .cjs', 'owner-ask.cjs', EDGE_FN.replace('review-round.cjs', 'review-round')],
    ['another foreign module', 'owner-ask.cjs', EDGE_FN.replace('review-round.cjs', 'gate-log.cjs')],
    ['require under another name', 'owner-ask.cjs', `const load = require;\nload('./gate-log.cjs');\n${EDGE_FN}`],
    ['require passed on', 'owner-ask.cjs', `${EDGE_FN}loadAll(require);\n`],
  ];
  for (const [name, file, source] of red) assert.notDeepStrictEqual(scan(file, source), [], name);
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

// ---- B2. what the one edge loads ----
const LOADED_BY = `
const M = require('module'); const path = require('path'); const o = M._load; const asked = new Set();
M._load = function (r) { asked.add(r); return o.apply(this, arguments); };
const [lib, repo, scope, kind, decision] = process.argv.slice(1);
require(path.join(lib, 'review-round.cjs')).decisionRefusal(repo, scope, kind, decision);
console.log(JSON.stringify({ local: Object.keys(require.cache).map((f) => path.relative(lib, f)).sort(), asked: [...asked] }));
`;

/** Differences between ROUND_CLOSURE and what review-round.cjs of `libDir` loads while it judges one card case. */
function closureOf(libDir, repos, c) {
  const r = spawnSync(process.execPath, ['-e', LOADED_BY, fs.realpathSync(libDir), repos[c.repo], c.scope, c.kind, c.recommended], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const { local, asked } = JSON.parse(r.stdout.trim().split('\n').pop());
  return [
    ...local.filter((f) => !ROUND_CLOSURE.includes(f)).map((f) => `${c.name}: more than listed: ${f}`),
    ...ROUND_CLOSURE.filter((f) => !local.includes(f)).map((f) => `${c.name}: listed but not loaded: ${f}`),
    ...asked.map((s) => s.replace(/^node:/, '')).filter((s) => NET_MODULES.includes(s)).map((s) => `${c.name}: network module ${s}`),
  ];
}
const closureProblems = (libDir, repos) => R.CARDS.flatMap((c) => closureOf(libDir, repos, c));

t('the one edge loads exactly the listed local modules and no network module, in every card case', () => {
  assert.deepStrictEqual(closureProblems(LIB, R.cardRepos()), []);
});

// ---- C. behaviour under the spy ----
// The exact git calls of one card check, measured: the evidence read of the gate log (gate-log.cjs), with its time limit and
// with the two variables that it sets and no other GIT_* variable of the caller.
function gitCalls(c) {
  const log = `.a1/phases/${c.scope}/gate-log.jsonl`;
  const calls = [['rev-parse', '--show-toplevel'], ['ls-files', '-o', '-z', '--', log], ['ls-files', '--error-unmatch', '--', `:(icase)${log}`]];
  return c.reads ? calls.map((args) => ({
    via: 'spawnSync', args: ['-c', 'core.fsmonitor=false', ...args], shell: false,
    timeout: 10000, gitEnv: ['GIT_ALLOW_PROTOCOL', 'GIT_NO_LAZY_FETCH'], fixed: ['1', ''],
  })) : [];
}
const isGit = (r) => /(^|\/)git$/.test(r.file);
const isTmuxRead = (r) => r.via === 'execFileSync' && r.shell === false && /(^|\/)tmux$/.test(r.file) && TMUX_READ_ONLY.includes(firstSub(r.args)) && !r.args.includes('send-keys');

/** Violations of a run with the card cases, from its spy log and from the repository lists of its steps: [] when clean. */
function behaviourProblems(rows, steps) {
  const spawns = rows.filter((r) => r.k === 'spawn');
  const seen = (name) => spawns.filter((r) => r.step === name && isGit(r)).map(({ via, args, shell, timeout, gitEnv, fixed }) => ({ via, args, shell, timeout, gitEnv, fixed }));
  const allowedGit = (r) => R.CARDS.some((c) => c.name === r.step) && isGit(r);
  return [
    ...rows.filter((r) => r.k === 'net').map((r) => `network: ${r.what}`),
    ...R.CARDS.filter((c) => JSON.stringify(seen(c.name)) !== JSON.stringify(gitCalls(c))).map((c) => `git calls of ${c.name}: ${JSON.stringify(seen(c.name))}`),
    ...spawns.filter((r) => !allowedGit(r) && !isTmuxRead(r)).map((r) => `child process outside the list: ${JSON.stringify(r)}`),
    ...steps.filter((x) => x.changed !== undefined && x.changed.length > 0).map((x) => `repository changed by ${x.name}: ${x.changed.join(', ')}`),
  ];
}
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
  const others = res.filter((r) => !R.CARDS.some((c) => c.name === r.name));
  for (const r of others) assert.ok([0, 1, 3, 4, 5].includes(r.rc), `${r.name}: exit ${r.rc} ${r.out.slice(0, 160)}`);
  const by = (n) => res.find((r) => r.name === n);
  assert.strictEqual(by('verify (seeded record)').rc, 0);
  assert.strictEqual(by('answer in the pane tree').rc, 0);
  assert.strictEqual(by('verify the in-pane answer').rc, 0);
  assert.strictEqual(by('ask consent kind (dialog only)').rc, 4);
  assert.strictEqual(by('answer outside the pane tree').rc, 5);
  for (const c of R.CARDS) {
    const r = by(c.name);
    if (c.refusal === null) assert.ok(r.rc === 0 && r.out.startsWith('route=oskar'), `${c.name}: ${r.out}`);
    else assert.ok(r.rc === 2 && r.out.includes(c.refusal), `${c.name}: ${r.out}`);
    assert.strictEqual(r.added, c.refusal === null ? 1 : 0, `${c.name}: records stored`);
  }
});
t('SC-006 behaviour: 0 network attempts (connect, listen, dgram, dns, fetch, WebSocket) over the whole battery', () => {
  const { log } = directRun();
  assert.deepStrictEqual(readSpy(log).filter((r) => r.k === 'net'), []);
});
t('FR-016 behaviour: tmux has-session and list-panes without a shell; git only in the round-limit card cases, with exactly the measured calls, and no repository file changed', () => {
  const rows = readSpy(directRun().log);
  assert.deepStrictEqual(behaviourProblems(rows, directRun().res), []);
  const tmux = rows.filter((r) => r.k === 'spawn' && !isGit(r));
  assert.ok(tmux.length >= 3, `too few probes seen: ${tmux.length}`);
  assert.ok(tmux.some((r) => firstSub(r.args) === 'has-session') && tmux.some((r) => firstSub(r.args) === 'list-panes'), 'both probes should have run');
});
t('spy control: spawnSync is recorded with its arguments and its shell option, so a shell call is seen', () => {
  const log = spyLog('net-spy-sync');
  const run = (opts) => spawnSync(process.execPath, ['-e', `require('child_process').spawnSync('git', ['--version'], ${opts})`],
    { env: { ...process.env, NODE_OPTIONS: `--require=${B.SPY}`, A1_NET_SPY_LOG: log }, encoding: 'utf8' });
  run('{ shell: false }');
  run('{ shell: true }');
  assert.deepStrictEqual(readSpy(log).map((r) => [r.via, r.file, r.args, r.shell]), [['spawnSync', 'git', ['--version'], false], ['spawnSync', 'git', ['--version'], true]]);
});

// ---- controls: each planted change on a tree copy turns the named parts of the guard red; the unchanged copy is green ----
/** The three parts of the guard on one tree: which of them report a problem. */
function guardOn(tree) {
  const libDir = path.join(tree, '_shared/lib');
  const read = (n) => fs.readFileSync(path.join(libDir, n), 'utf8');
  const log = spyLog('net-guard-spy');
  const before = process.env.A1_NET_SPY_LOG;
  process.env.A1_NET_SPY_LOG = log;
  let rows;
  let steps;
  try { steps = B.runRound(path.join(tree, '_shared/a1-tools.cjs')); rows = readSpy(log); } finally { process.env.A1_NET_SPY_LOG = before; }
  const parts = {
    static: fs.readdirSync(libDir).filter((n) => /^owner-.*\.cjs$/.test(n)).flatMap((n) => scan(n, read(n))),
    closure: closureProblems(libDir, R.cardRepos()),
    behaviour: behaviourProblems(rows, steps),
  };
  return Object.keys(parts).filter((k) => parts[k].length > 0);
}
function copyWith(file, anchor, next) {
  const tree = mkWork('net-guard-tree');
  fs.cpSync(path.join(TREE, '_shared'), path.join(tree, '_shared'), { recursive: true });
  if (file === null) return tree;
  const target = path.join(tree, '_shared/lib', file);
  const source = fs.readFileSync(target, 'utf8');
  assert.strictEqual(source.split(anchor).length, 2, `anchor of the control in ${file}: ${anchor}`);
  fs.writeFileSync(target, source.replace(anchor, () => next));
  return tree;
}
const CALL = "return require('./review-round.cjs').decisionRefusal(";
const ANCHOR = '    const res = evaluateDecision(historyFrom(trustedRecords(';
const NET_CALL = "try { require('net').connect(9, '127.0.0.1').on('error', () => {}).destroy(); } catch (_e) { /* control */ }";
const CONTROLS = [
  ['the unchanged copy', null, '', '', []],
  ['a git call for another class', 'owner-ask.cjs', '  const blocked = roundRefusal(v);',
    "  if (!v.binding) require('child_process').spawnSync('git', ['--version']);\n  const blocked = roundRefusal(v);", ['static', 'behaviour']],
  ['one more git subcommand', 'gate-log.cjs', "  if (tracked.status !== 1) return 'tracked by git';", "  gitIn(root, ['status']);\n  if (tracked.status !== 1) return 'tracked by git';", ['behaviour']],
  ['the git call through a shell', 'gate-log.cjs', "{ cwd, shell: false, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, env }", "{ cwd, shell: true, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, env }", ['behaviour']],
  ['the git call without the time limit', 'gate-log.cjs', "{ cwd, shell: false, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, env }", "{ cwd, shell: false, encoding: 'utf8', env }", ['behaviour']],
  ['the git call without the filtered environment', 'gate-log.cjs', "const env = { ...envWithoutGitRedirects(process.env), GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' };", "const env = { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' };", ['behaviour']],
  ['the git call without GIT_NO_LAZY_FETCH', 'gate-log.cjs', "const env = { ...envWithoutGitRedirects(process.env), GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' };", "const env = { ...envWithoutGitRedirects(process.env), GIT_ALLOW_PROTOCOL: '' };", ['behaviour']],
  ['the git call without GIT_ALLOW_PROTOCOL', 'gate-log.cjs', "const env = { ...envWithoutGitRedirects(process.env), GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' };", "const env = { ...envWithoutGitRedirects(process.env), GIT_NO_LAZY_FETCH: '1' };", ['behaviour']],
  ['a git call for kind pr only', 'review-round.cjs', ANCHOR, `    if (kind === 'pr') require('child_process').spawnSync('git', ['status'], { cwd: root });\n${ANCHOR}`, ['behaviour']],
  ['a network call for a log that does not verify only', 'review-round.cjs', '    return { reason: e.reason, message: e.message };', `    if (e.reason === 'untrusted_log') ${NET_CALL}\n    return { reason: e.reason, message: e.message };`, ['closure', 'behaviour']],
  ['a file written by roundRefusal', 'owner-ask.cjs', CALL, `require('fs').writeFileSync(\`\${repo}/planted\`, 'x');\n    ${CALL}`, ['behaviour']],
  ['a network call', 'review-round.cjs', ANCHOR, `    ${NET_CALL}\n${ANCHOR}`, ['closure', 'behaviour']],
  ['a second foreign module', 'owner-ask.cjs', CALL, `require('./gate-log.cjs');\n    ${CALL}`, ['static']],
  ['one more dependency of review-round.cjs', 'review-round.cjs', "const GATE = 'review-round-limit';", "require('./status-constants.cjs');\nconst GATE = 'review-round-limit';", ['closure']],
  ['getBuiltinModule behind a condition that is never true', 'owner-ask.cjs', '  const blocked = roundRefusal(v);',
    "  if (process.pid < 0) process.getBuiltinModule('net');\n  const blocked = roundRefusal(v);", ['static']],
  ['a git call only on the kind and scope refusal', 'review-round.cjs', '    return { reason: e.reason, message: e.message };',
    "    if (e.reason === 'kind_scope_mismatch') require('child_process').spawnSync('git', ['status'], { cwd: root });\n    return { reason: e.reason, message: e.message };", ['behaviour']],
];
for (const [name, file, anchor, next, red] of CONTROLS) {
  t(`guard control: ${name} -> ${red.length ? `red in ${red.join(' and ')}` : 'green'}`, () => assert.deepStrictEqual(guardOn(copyWith(file, anchor, next)), red));
}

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
  t('SC-006: the battery (without the in-pane steps, whose pane lives outside the namespace) under `unshare -rn` gives the direct run\'s exit codes, no network attempt and no child process outside the list', () => {
    const log = spyLog('net-spy-ns');
    const r = spawnSync('unshare', ['-rn', process.execPath, path.join(__dirname, 'no-network-battery.cjs'), '--no-pane'], { encoding: 'utf8', env: { ...process.env, A1_NET_SPY_LOG: log } });
    assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`.slice(0, 400));
    const inNs = JSON.parse(r.stdout.trim().split('\n').pop());
    const want = directRun().res.filter((x) => inNs.some((y) => y.name === x.name));
    assert.strictEqual(inNs.length, want.length, 'every in-namespace step has a direct counterpart');
    const off = inNs.filter((x, i) => x.rc !== want[i].rc).map((x) => `${x.name}: ${x.out.trim().slice(0, 200)}`);
    assert.deepStrictEqual(off, [], `exit codes differ in the namespace: ${off.join(' || ').replace(/\n/g, ' ')}`);
    assert.ok(inNs.length >= 10, `battery too small: ${inNs.length}`);
    assert.deepStrictEqual(behaviourProblems(readSpy(log), inNs), []);
    assert.ok(readSpy(log).some((x) => x.k === 'spawn' && /tmux$/.test(x.file)), 'the in-namespace battery ran no tmux probe: the run is not comparable');
  });
}

process.on('exit', O.cleanup);
done();
