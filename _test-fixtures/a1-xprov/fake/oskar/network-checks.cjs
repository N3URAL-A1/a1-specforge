'use strict';

// No network, no stray child process in the modules of the Oskar route (spec 041 wave 7: FR-021). Usage:
//   node network-checks.cjs <tree-copy-root> <fixture-repo> <design-doc>
// run by parts/58-oskar-adversarial.sh with the environment of corpus-checks.cjs plus A1_XP_SPY (the net-spy preload of the a1-owner suite).
//   A  static scan of the seven new modules: only fs, path, crypto and the repo's own modules by literal specifier, no child_process, no fetch, WebSocket,
//      socket call, shell, dynamic import or eval. The scanner is first run on planted sources (a scanner that cannot go red proves nothing).
//   B  require graph of the ask and the claim module in a fresh process: no net, http(s), http2, tls, dns, dgram or worker module anywhere in the graph.
//   C  the real chain (ask, answer in the pane, claim) with the spy preloaded into every CLI process: 0 network attempts, every child process is tmux or git, no shell.
//   D  the same chain with the ask and the claim in a network namespace (`unshare -U --map-user=<own uid> -n`: like -rn, but the uid stays, which the lineage check of
//      the answer needs; the pane lives outside the namespace) when the sandbox allows it; a named SKIP line otherwise.
// XP_ONLY=<name>[,<name>] runs only those checks (mutant arms). Prints PASS / FAIL / SKIP lines; exit 1 on any FAIL.

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');
const CL = require('./chain-lib.cjs');

const [tree, repo, doc] = process.argv.slice(2);
const L = CL.init({ tree, repo, doc });
const ONLY = process.env.XP_ONLY ? process.env.XP_ONLY.split(',') : null;
let failed = 0;
function t(name, fn) {
  if (ONLY && !ONLY.some((n) => name === n || name.startsWith(`${n} `) || name.startsWith(`${n}:`))) return;
  try { fn(); console.log(`PASS  ${name}`); } catch (e) { failed += 1; console.log(`FAIL  ${name}: ${String(e && e.message ? e.message : e).split('\n').slice(0, 4).join(' | ')}`); }
}

const MODULES = ['xprov-consent-oskar.cjs', 'xprov-consent-oskar-claim.cjs', 'xprov-oskar-binding.cjs', 'xprov-oskar-delegation.cjs', 'xprov-oskar-pin.cjs', 'xprov-vodafone.cjs', 'owner-consent-class.cjs'];
const ALLOWED_BUILTINS = ['fs', 'path', 'crypto'];
const OWN_RE = /^\.\/(xprov|owner)-[a-z-]+\.cjs$/;
const NET_MODULES = ['net', 'http', 'https', 'http2', 'tls', 'dns', 'dns/promises', 'dgram', 'worker_threads', 'cluster', 'vm', 'inspector'];
const FORBIDDEN = [[/\bfetch\s*\(/, 'fetch'], [/\bWebSocket\b/, 'WebSocket'], [/\bXMLHttpRequest\b/, 'XMLHttpRequest'], [/process\.binding/, 'process.binding'], [/\bimport\s*\(/, 'dynamic import'], [/\beval\s*\(/, 'eval'],
  [/new\s+Function\b/, 'new Function'], [/(?<![.\w])(execSync|execFileSync|execFile|exec|spawn|spawnSync|fork)\s*\(|\.(execSync|execFileSync|execFile|spawn|spawnSync|fork)\s*\(/, 'child process call'],
  [/\bshell\s*:/, 'shell option'], [/\.connect\s*\(|\.createConnection\s*\(|\.createServer\s*\(/, 'socket call'], [/\/bin\/(ba)?sh\b|\bsh\s+-c\b/, 'shell binary']];
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1');

/** Violations in one module source: [] when clean. */
function scan(source) {
  const src = stripComments(source); const v = [];
  for (const m of src.matchAll(/\brequire\s*\(\s*([^)]*)\)/g)) {
    const lit = m[1].trim().match(/^(['"])([^'"]+)\1$/);
    if (lit === null) { v.push(`non-literal require(${m[1].trim()})`); continue; }
    const spec = lit[2].replace(/^node:/, '');
    if (ALLOWED_BUILTINS.includes(spec) || OWN_RE.test(spec)) continue;
    v.push(`forbidden require ${spec}`);
  }
  for (const [re, name] of FORBIDDEN) if (re.test(src)) v.push(`forbidden: ${name}`);
  return v;
}
const read = (n) => fs.readFileSync(path.join(tree, '_shared', 'lib', n), 'utf8');

t('network A: every module of the Oskar route is clean (fs, path, crypto and own modules only, no child process, no socket, no shell)', () => { for (const m of MODULES) assert.deepStrictEqual(scan(read(m)), [], m); });
const PLANTED = [['require net', "const n = require('net');"], ['require node:https', "const h = require('node:https');"], ['require dns', "require('dns')"], ['require tls', "require('tls')"], ['require dgram', "require('dgram')"],
  ['require child_process', "const { execFileSync } = require('child_process');"], ['fetch', 'const r = fetch(url);'], ['WebSocket', 'new WebSocket(u)'], ['dynamic import', "await import('http')"],
  ['non-literal require', 'require(name)'], ['unknown package', "require('left-pad')"], ['spawn call', 'cp.spawn(bin, [])'], ['shell option', 'const o = { shell: true };'], ['socket connect', 'sock.connect(80)'], ['eval', 'eval(code)']];
for (const [name, line] of PLANTED) t(`network A control: a planted ${name} is reported`, () => assert.notDeepStrictEqual(scan(`'use strict';\n${line}\n`), []));
t('network A control: a mention of net or fetch in a comment is not a finding', () => assert.deepStrictEqual(scan("'use strict';\n// require('net') and fetch(url) are never used\nconst x = 1;\n"), []));

function graph(entry) {
  const hook = "const M=require('module');const o=M._load;const seen=new Set();M._load=function(r){seen.add(String(r).replace(/^node:/,''));return o.apply(this,arguments)};process.on('exit',()=>console.log(JSON.stringify([...seen])));require(process.argv[1]);";
  const r = spawnSync(process.execPath, ['-e', hook, entry], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME } });
  assert.strictEqual(r.status, 0, r.stderr.slice(0, 300)); return JSON.parse(r.stdout.trim().split('\n').pop());
}
for (const m of ['xprov-consent-oskar.cjs', 'xprov-consent-oskar-claim.cjs']) {
  t(`network B: the require graph of ${m} reaches no network module`, () => { const g = graph(path.join(tree, '_shared', 'lib', m)); assert.ok(g.length >= 5, `graph too small: ${g.join()}`); assert.deepStrictEqual(g.filter((x) => NET_MODULES.includes(x)), []); });
}

const spyLog = (label) => path.join(L.scratch(label), 'spy.log');
const spyRead = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const SPY = process.env.A1_XP_SPY;
t('network C control: the spy logs a network attempt when there is one (a spy that cannot log proves nothing)', () => {
  const log = spyLog('spyctl'); const r = spawnSync(process.execPath, ['--require', SPY, '-e', "try { require('net').connect(9, '192.0.2.1') } catch (e) { console.log('blocked') }"], { encoding: 'utf8', env: { PATH: process.env.PATH, A1_NET_SPY_LOG: log } });
  assert.ok(r.stdout.includes('blocked'), r.stdout + r.stderr); assert.ok(spyRead(log).some((x) => x.k === 'net'), 'no net entry');
});
/** ask + answer + claim with the spy in every CLI process; returns the spy entries. */
function chain(label, ns) {
  const log = spyLog(label); process.env.XP_SPY_LOG = log; process.env.XP_UNSHARE = ns ? '1' : '0';
  try { const f = L.flow(); const r = L.claim(f); assert.strictEqual(r.rc, 0, `${r.out} ${r.err}`); assert.strictEqual(r.json.ok, true); return spyRead(log); } finally { delete process.env.XP_SPY_LOG; process.env.XP_UNSHARE = '0'; }
}
function judge(entries) {
  assert.deepStrictEqual(entries.filter((x) => x.k === 'net'), [], 'network attempts');
  const spawns = entries.filter((x) => x.k === 'spawn'); assert.ok(spawns.length > 0, 'the spy saw no child process: the run is not comparable');
  for (const s of spawns) { assert.ok(/^(\S*\/)?(tmux|git)( |$)/.test(s.file), `child process ${s.file}`); assert.strictEqual(s.shell, false, 'a shell child'); }
}
t('network C: ask, answer and claim run with 0 network attempts; every child process is tmux or git without a shell', () => judge(chain('spy-direct', false)));
const NS = ['-U', `--map-user=${process.geteuid()}`, '-n'];   // like -rn, but the uid stays the same (the lineage check of the answer compares it)
const probe = spawnSync('unshare', [...NS, 'true'], { encoding: 'utf8' });
if (probe.status !== 0) {
  const why = `${probe.error ? probe.error.message : ''}${probe.stderr || ''}`.trim().replace(/\s+/g, ' ') || `exit ${probe.status}`;
  console.log(`SKIP  network D (FR-021 unshare -rn / -U -n): the sandbox does not allow a network namespace (${why}); the static require-graph and spy evidence stands alone`);
} else {
  t('network D control: inside the network namespace a connection attempt fails at once (no interface)', () => {
    const r = spawnSync('unshare', [...NS, process.execPath, '-e', "const s=require('net').connect(9,'192.0.2.1');s.on('error',e=>{console.log(e.code);process.exit(0)});setTimeout(()=>{console.log('NO_ERROR');process.exit(0)},3000)"], { encoding: 'utf8' });
    assert.ok(/ENETUNREACH|EADDRNOTAVAIL|ENETDOWN/.test(r.stdout), `${r.stdout}${r.stderr}`);
  });
  t('network D: the ask and the claim in `unshare -U --map-user=<uid> -n` give the same accepted claim and an empty network log', () => judge(chain('spy-ns', true)));
}
process.exitCode = failed === 0 ? 0 : 1;
