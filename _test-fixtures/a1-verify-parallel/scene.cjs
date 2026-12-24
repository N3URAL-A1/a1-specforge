'use strict';
// Shared helpers of the a1-verify-parallel checks (spec 059 wave 19). Required by settings-checks.cjs, pool-checks.cjs, settle-checks.cjs.
//
// A scene is a small git repo (main = base, feat = head) whose commands are stub programs (bin/stub.cjs). A stub writes `S <id> <ms>` when
// it starts and `E <id> <ms>` when it ends into $A1_VP_LOG/events.log, so a case reads from real start and end times what overlapped.
// No heavy suite is started anywhere. A run goes through the real runVerify of the tree under test (A1_FX_SHARED, default this checkout),
// the way `pr merge-check` calls it on the lazy path: { base: 'main', noCache: true, lazyBase: true }, inside the hull (A1_OUTER_SANDBOX=1).
//
// Stub modes (argv: id ms mode): ok | red (always exit 1) | redOnBroken (exit 1 when src/app.js says "broken", the head commit does)
// | hangOnBroken (never ends when broken) | killOnBroken (SIGKILLs itself when broken) | flaky (first start of the id fails, later ones pass)
// | hang (sleeps ms, used as a long runner) | killpool (after ms it SIGKILLs the pool process, to play a crashed pool)
// | stallpool (after ms it SIGSTOPs the pool and its group runner, only when both name $A1_VP_OWN, then sleeps)
// | refreeze (as stallpool, and a helper process keeps stopping the runner again until the runner is gone).

const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { mkWork } = require('../lib/safe-tmp.cjs');

const REPO = path.resolve(__dirname, '..', '..');
const SHARED = process.env.A1_FX_SHARED || path.join(REPO, '_shared');
const LIB = path.join(SHARED, 'lib');
const WAP = { dir: 'bin', argv: ['{wrapper_dir}/wrap'] };
const KEEP = Symbol('keep');
const RUN_TIMEOUT_MS = 180 * 1000;

let passN = 0;
let failN = 0;
const pass = (label) => { passN += 1; console.log(`PASS  ${label}`); };
const fail = (label, why) => { failN += 1; console.log(`FAIL  ${label}${why ? `: ${why}` : ''}`); };
/** A case: fn returns nothing (all asserts inside call expect) or throws. A throw is a FAIL line, never a crash of the program. */
function test(label, fn) {
  try { fn(); } catch (e) { fail(label, String(e && e.message ? e.message : e).split('\n')[0].slice(0, 300)); return; }
  pass(label);
}
function expect(cond, why) { if (!cond) throw new Error(why); }
function finish(name) {
  console.log(`${name}: ${passN} passed, ${failN} failed`);
  process.exit(failN === 0 ? 0 : 1);
}

const STUB = `'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const [id, msText, mode] = process.argv.slice(2);
const ms = Number(msText);
const log = process.env.A1_VP_LOG;
const ev = (k) => fs.appendFileSync(path.join(log, 'events.log'), k + ' ' + id + ' ' + Date.now() + '\\n');
fs.appendFileSync(path.join(log, 'pids.log'), id + ' ' + process.pid + '\\n');
const broken = fs.readFileSync('src/app.js', 'utf8').includes('broken');
const counter = path.join(log, 'count-' + id.replace(/[^A-Za-z0-9]/g, '_'));
let n = 0;
try { n = Number(fs.readFileSync(counter, 'utf8')); } catch (e) { n = 0; }
fs.writeFileSync(counter, String(n + 1));
ev('S');
const end = (code) => { ev('E'); if (code !== 0) process.stderr.write('FAIL ' + id + '\\n'); process.exit(code); };
if (mode === 'killOnBroken' && broken) setTimeout(() => process.kill(process.pid, 'SIGKILL'), ms);
else if (mode === 'hangOnBroken' && broken) setTimeout(() => end(0), 600000);
else if (mode === 'killpool') {
  setTimeout(() => {
    const ps = (flag, pid) => cp.spawnSync('ps', ['-ww', '-o', flag, '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
    const pool = ps('ppid=', process.ppid);
    if (ps('args=', pool).includes('verify-parallel-pool.cjs')) process.kill(Number(pool), 'SIGKILL');
    end(0);
  }, ms);
} else if (mode === 'stallpool' || mode === 'refreeze') {
  // plays a head suite of the same uid that freezes the pool and its group runner (SIGSTOP). Only processes of THIS case: both args must name A1_VP_OWN (the private lib copy).
  setTimeout(() => {
    const ps = (flag, pid) => cp.spawnSync('ps', ['-ww', '-o', flag, '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
    const own = process.env.A1_VP_OWN || '';
    const runner = process.ppid;
    const pool = Number(ps('ppid=', runner));
    const mine = (pid, what) => { const a = ps('args=', pid); return own !== '' && a.includes(what) && a.includes(own); };
    if (mine(runner, '--group-runner') && mine(pool, 'verify-parallel-pool.cjs')) {
      fs.appendFileSync(path.join(log, 'stalled.log'), 'runner ' + runner + '\\npool ' + pool + '\\n');
      process.kill(pool, 'SIGSTOP');
      process.kill(runner, 'SIGSTOP');
      if (mode === 'refreeze') { // a helper of this case stops the runner again and again (it ends when the runner is gone); its SIGTERM handler (which would kill the suite group) practically never runs, only SIGKILL helps
        // busy loop, no sleep: after a SIGCONT the runner needs several scheduling steps (libuv signal pipe, event loop, JS handler) before its SIGTERM handler
        // can kill the suite group; a sleep of even 2 ms gave it that time. Each round is one syscall (microseconds); the clock is read every 4096 rounds.
        const code = "const p = Number(process.argv[2]); const end = Date.now() + 60000; let n = 0; for (;;) { try { process.kill(p, 'SIGSTOP'); } catch (e) { break; } n += 1; if (n % 4096 === 0 && Date.now() > end) break; }";
        const helper = cp.spawn(process.execPath, ['-e', code, own, String(runner)], { detached: true, stdio: 'ignore' });
        helper.unref();
        fs.appendFileSync(path.join(log, 'stalled.log'), 'freezer ' + helper.pid + '\\n');
      }
    }
    setTimeout(() => end(0), 600000);
  }, ms);
} else {
  const code = mode === 'red' ? 1 : (mode === 'redOnBroken' && broken) ? 1 : (mode === 'flaky' && n === 0) ? 1 : 0;
  setTimeout(() => end(code), ms);
}
`;

const CHILD = `
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const gate = process.env.A1_VP_GATE;
const order = process.env.A1_VP_ORDER_LOG;
const note = (w) => { if (order) fs.appendFileSync(order, w + '\\n'); };
const orig = cp.spawnSync;
cp.spawnSync = function (...a) { if (a[1] && String(a[1][0]).endsWith('verify-parallel-pool.cjs')) note('pool'); return orig.apply(this, a); };
const vr = require(process.argv[1]);
if (gate) {
  const vdest = require(path.join(path.dirname(process.argv[1]), 'verify-destructive.cjs'));
  const real = vdest.destructiveGate;
  vdest.destructiveGate = (...a) => {
    note('gate');
    if (gate === 'refuse') return { active: true, refuse: true, reason: 'destructive_tests_bare', message: 'destructive_tests_bare: planted by the case', findings: 1, unscannable: 0 };
    return real(...a);
  };
}
const opts = { project: process.argv[2], ...JSON.parse(process.argv[3]) };
try { process.stdout.write(JSON.stringify(vr.runVerify(opts))); } catch (e) { process.stdout.write(JSON.stringify({ error: e.reason || 'crash', message: String(e.message).slice(0, 300) })); process.exitCode = 2; }
`;

function git(dir, ...args) {
  if (typeof dir !== 'string' || dir === '') throw new Error('git: empty directory');
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_CEILING_DIRECTORIES: path.dirname(dir) };
  return cp.execFileSync('git', ['-C', dir, '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
}

const cmdOf = (s) => ({
  id: s.id, argv: ['node', 'bin/stub.cjs', s.id, String(s.ms === undefined ? 100 : s.ms), s.mode || 'ok'],
  ...(s.timeoutMs ? { timeout_ms: s.timeoutMs } : {}), ...(s.requiresHost ? { requires_host: s.requiresHost } : {}),
});

function configOf(o, parallel) {
  return {
    commands: (o.commands || []).map(cmdOf),
    ...(o.each ? { each: 'suites/*.cjs', argv_prefix: ['node'] } : {}),
    ...(o.timeoutMs ? { timeout_ms: o.timeoutMs } : {}),
    ...(o.wrapper ? { wrapper: WAP } : {}),
    ...(parallel === undefined ? {} : { parallel }),
  };
}

function writeEach(p, specs) {
  fs.mkdirSync(path.join(p, 'suites'), { recursive: true });
  for (const s of specs) fs.writeFileSync(path.join(p, 'suites', `${s.id}.cjs`), `process.argv.splice(2, 0, '${s.id}', '${s.ms === undefined ? 100 : s.ms}', '${s.mode || 'ok'}');\nrequire('../bin/stub.cjs');\n`);
}

/**
 * mkScene(label, o): o.commands [{id, ms, mode, timeoutMs, requiresHost}], o.each [{id, ms, mode}] (suites/<id>.cjs, command id `suites/<id>.cjs`),
 * o.parallel (the base value, undefined = no key), o.headParallel (KEEP = unchanged, undefined = the key is removed on the head),
 * o.headEach (suites only the head has), o.headBroken, o.wrapper, o.timeoutMs.
 * @returns {{dir: string}} the project directory, checked out on the head branch
 */
function mkScene(label, o) {
  const dir = path.join(mkWork(label), 'p');
  fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.a1'), { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(dir, 'bin', 'stub.cjs'), STUB);
  fs.writeFileSync(path.join(dir, 'bin', 'wrap'), '#!/usr/bin/env bash\nshift\nexec "$@"\n', { mode: 0o755 });
  if (o.each) writeEach(dir, o.each);
  fs.writeFileSync(path.join(dir, '.a1', 'verify.json'), `${JSON.stringify(configOf(o, o.parallel), null, 1)}\n`);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'checkout', '-q', '-b', 'feat');
  fs.writeFileSync(path.join(dir, 'src', 'app.js'), o.headBroken ? 'module.exports = "broken";\n' : 'module.exports = 2;\n');
  if (o.headEach) writeEach(dir, o.headEach);
  if (o.headParallel !== KEEP && 'headParallel' in o) fs.writeFileSync(path.join(dir, '.a1', 'verify.json'), `${JSON.stringify(configOf(o, o.headParallel), null, 1)}\n`);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'head');
  return { dir };
}

function readEvents(log) {
  let text = '';
  try { text = fs.readFileSync(path.join(log, 'events.log'), 'utf8'); } catch (_e) { return []; }
  return text.split('\n').filter(Boolean).map((l) => { const [k, id, t] = l.split(' '); return { k, id, t: Number(t) }; });
}

/**
 * Runs the real runVerify of the tree under test in a child process and returns { rc, rec, err, log, ev, order }.
 * o.hull false = no A1_OUTER_SANDBOX (a bare run); o.opts = more runVerify options (serialSuites, lazyBase ...); o.env = more environment; o.lib = another lib dir.
 */
function run(scene, o = {}) {
  const log = mkWork('log');
  const env = { ...process.env, ...(o.env || {}), A1_VP_LOG: log, A1_VERIFY_LOCK_DIR: path.join(mkWork('lock'), 'lock'), A1_VERIFY_LOCK_WAIT_MS: '20000', A1_VP_ORDER_LOG: path.join(log, 'order.log') };
  for (const k of ['A1_VERIFY_LOCK_TOKEN', 'A1_VAULT_ROOT', 'A1_VERIFY_SPAWN_LOG']) delete env[k];
  if (o.hull === false) delete env.A1_OUTER_SANDBOX; else env.A1_OUTER_SANDBOX = '1';
  const opts = { base: 'main', noCache: true, lazyBase: true, ...(o.opts || {}) };
  const r = cp.spawnSync(process.execPath, ['-e', CHILD, path.join(o.lib || LIB, 'verify-run.cjs'), scene.dir, JSON.stringify(opts)], { encoding: 'utf8', env, timeout: RUN_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, cwd: scene.dir });
  let rec = null;
  try { rec = JSON.parse(r.stdout); } catch (_e) { rec = { error: 'no_json', message: `${r.stdout.slice(0, 200)} | ${String(r.stderr).slice(0, 300)}` }; }
  let order = [];
  try { order = fs.readFileSync(path.join(log, 'order.log'), 'utf8').split('\n').filter(Boolean); } catch (_e) { order = []; }
  return { rc: r.status, rec, err: r.stderr, log, ev: readEvents(log), order };
}

const GH_STUB = `#!/usr/bin/env bash
case "$1 $2" in
  "pr view")
    case "$*" in
      *headRefOid*) printf '{"headRefOid":"%s"}\\n' "$(git rev-parse HEAD)" ;;
      *createdAt*) printf '{"body":"","createdAt":"2026-01-01T00:00:00Z"}\\n' ;;
      *) printf '{"baseRefName":"main"}\\n' ;;
    esac ;;
  "pr checks") printf '[{"name":"test","bucket":"pass","state":"SUCCESS"}]\\n' ;;
  *) echo "unexpected gh args: $*" >&2; exit 9 ;;
esac
`;
const CLOCK_PIN = path.join(REPO, '_test-fixtures', 'a1-pr-merge-check', 'clock-pin.cjs');

/**
 * Runs the real `a1-tools pr merge-check` (the tree under test) on a scene, with a bash stub for gh (A1_GH_BIN; no network, no real gh), in the hull,
 * on the lazy path (the scene has no runner files at the base, so the runner path falls back to it). args: more flags, e.g. ['--serial-suites'].
 * @returns {{rc: number|null, report: object|null, err: string, log: string, ev: object[]}} report = the one JSON line of stdout (null when none)
 */
function runMergeCheck(scene, args = []) {
  const log = mkWork('mc-log');
  const gh = path.join(mkWork('mc-gh'), 'gh');
  fs.writeFileSync(gh, GH_STUB, { mode: 0o755 });
  const env = { ...process.env, A1_GH_BIN: gh, A1_OUTER_SANDBOX: '1', A1_VP_LOG: log, HOME: mkWork('mc-home'), NODE_OPTIONS: `--require=${CLOCK_PIN}`,
    A1_VERIFY_LOCK_DIR: path.join(mkWork('mc-lock'), 'lock'), A1_VERIFY_LOCK_WAIT_MS: '20000', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
  for (const k of ['A1_VERIFY_LOCK_TOKEN', 'A1_VAULT_ROOT', 'A1_VERIFY_SPAWN_LOG']) delete env[k];
  const r = cp.spawnSync(process.execPath, [path.join(SHARED, 'a1-tools.cjs'), 'pr', 'merge-check', '--pr', '7', '--base', 'main', '--phase', 'fx-w19', ...args], { encoding: 'utf8', env, cwd: scene.dir, timeout: RUN_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  let report = null;
  try { report = JSON.parse(r.stdout); } catch (_e) { report = null; }
  return { rc: r.status, report, err: String(r.stderr).slice(0, 400), log, ev: readEvents(log) };
}

const times = (ev, k, id) => ev.filter((e) => e.k === k && (id === undefined || e.id === id)).map((e) => e.t);
/** Highest number of runs alive at once (over `ids`, or all). At equal times an end counts before a start. */
function maxConc(ev, ids) {
  const own = ev.filter((e) => ids === undefined || ids.includes(e.id)).sort((a, b) => a.t - b.t || (a.k === 'E' ? -1 : 1) - (b.k === 'E' ? -1 : 1));
  let now = 0;
  let top = 0;
  for (const e of own) { now += e.k === 'S' ? 1 : -1; top = Math.max(top, now); }
  return top;
}
/** The end of the last first run: the end of the first E event of every id that started. */
function firstRunsEnd(ev) {
  const ids = [...new Set(ev.map((e) => e.id))];
  return Math.max(...ids.map((id) => times(ev, 'E', id)[0] || 0));
}

const TIME_KEYS = new Set(['duration_ms', 'retry_duration_ms', 'base_duration_ms', 'lock_wait_ms', 'parallel', 'durationMs']);
/** A report without what may differ between a serial and a parallel run of the same tree: times and the `parallel` field. */
function strip(v) {
  if (Array.isArray(v)) return v.map(strip);
  if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !TIME_KEYS.has(k)).map(([k, x]) => [k, strip(x)]));
  return v;
}

module.exports = { runMergeCheck, SHARED, LIB, REPO, KEEP, test, expect, pass, fail, finish, mkScene, run, times, maxConc, firstRunsEnd, strip, mkWork };
