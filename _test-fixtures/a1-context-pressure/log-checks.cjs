'use strict';
// Wave 2 checks for the counter log, the disable list and the error classes of _shared/lib/hook-runtime.cjs, and for
// the contract document _shared/hook-runtime.md (spec 056, FR-004/006/007/008/018). Every case starts the real fixture
// entry as a child process. No case touches the real home: HOME and A1_HOOK_LOG_DIR point at scratch dirs, and a
// small preload (generated below the scratch dir) records and blocks every write outside it.
//
//   node log-checks.cjs        (run by run-tests.sh; HOME and TMPDIR come from the runner)

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { runProc, readLog, scene, t, skip, summary, expectFailOpen, assert } = require('./proc-lib.cjs');
const RT = require('../../_shared/lib/hook-runtime.cjs');

const FIXTURE = path.join(__dirname, 'fixture-hook.cjs');
const ROOT = path.join(__dirname, '..', '..');
const STOP = '{"hook_event_name":"Stop"}';
const CALLED = '{"systemMessage":"called"}\n';
const MIB = 1024 * 1024;
const KEYS = ['v', 'ts', 'hook', 'event', 'outcome', 'bucket', 'tokens', 'window', 'window_source', 'duration_ms', 'error_class'];
const TS_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const HOOKS_JSON_SHA = '3487a06f4b20eac83a5e4e779e1a9f40a0ac2ee011a4a7a73f9d8c84b562150f';
const CANARY = 'A1-CANARY-' + crypto.randomBytes(8).toString('hex');
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
const LOG = 'hook-log.jsonl';
const WARN_MEASURE = { bucket: 'warn', tokens: 640000, window: 1000000, window_source: 'payload' };

// The preload: records every write-type fs call and the explicit process.exit; blocks writes outside A1_SPY_ALLOW;
// mode `enospc` makes every write to a file descriptor other than 1 and 2 fail with ENOSPC.
const SPY_SOURCE = [
  "const fs = require('fs'); const path = require('path');",
  'const out = process.env.A1_SPY_OUT; const allow = process.env.A1_SPY_ALLOW || "";',
  'const modes = String(process.env.A1_SPY_MODE || "").split(",");',
  'const raw = { open: fs.openSync, write: fs.writeSync, close: fs.closeSync };',
  'const note = (o) => { try { const fd = raw.open.call(fs, out, "a"); raw.write.call(fs, fd, JSON.stringify(o) + "\\n"); raw.close.call(fs, fd); } catch (_) {} };',
  'const c = fs.constants;',
  'const writeFlags = (f) => (typeof f === "number" ? (f & (c.O_WRONLY | c.O_RDWR | c.O_CREAT | c.O_APPEND)) !== 0 : /[wa+]/.test(String(f)));',
  'const ok = (p) => allow !== "" && path.resolve(String(p)).startsWith(allow);',
  'const deny = (p) => Object.assign(new Error("EACCES: blocked by spy " + p), { code: "EACCES" });',
  'function guard(name, pick, isWrite) { const raw = fs[name];',
  '  fs[name] = function (...a) { const p = pick(a); if (isWrite(a)) { note({ op: name, path: String(p) }); if (!ok(p)) throw deny(p); }',
  '    return raw.apply(fs, a); }; }',
  'guard("openSync", (a) => a[0], (a) => writeFlags(a[1]));',
  'guard("mkdirSync", (a) => a[0], () => true);',
  'guard("renameSync", (a) => a[1], () => true);',
  'guard("writeFileSync", (a) => a[0], () => typeof a[0] === "string");',
  'guard("appendFileSync", (a) => a[0], () => typeof a[0] === "string");',
  'if (modes.includes("enospc")) { const w = fs.writeSync;',
  '  fs.writeSync = function (fd, ...r) { if (fd !== 1 && fd !== 2) throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });',
  '    return w.call(fs, fd, ...r); }; }',
  'const exit = process.exit; process.exit = function (code) { note({ op: "exit", code }); return exit.call(process, code); };',
].join('\n');

// A case that needs a non-root user (root ignores file modes): reported as SKIP, counted neither way.
function tUser(label, fn) {
  if (IS_ROOT) { skip(label.split(' ')[0], 'root ignores file modes'); return Promise.resolve(); }
  return t(label, fn);
}

function withZeroUmask(fn) {
  const old = process.umask(0);
  try { return fn(); } finally { process.umask(old); }
}

function spyOptions(sc, modes) {
  const file = path.join(sc.root, 'spy.cjs');
  fs.writeFileSync(file, SPY_SOURCE);
  return {
    preload: file,
    env: { A1_SPY_OUT: path.join(sc.root, 'spy.jsonl'), A1_SPY_MODE: modes, A1_SPY_ALLOW: sc.root },
  };
}

function readSpy(sc) {
  try {
    return fs.readFileSync(path.join(sc.root, 'spy.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch (_) { return []; }
}

// go(mode, { sc, env, drop, args, stdin, spy, proc }) -> { sc, r, log }
async function go(mode, o) {
  const opt = o || {};
  const sc = opt.sc || scene('lg');
  const env = Object.assign({}, sc.env, opt.env);
  (opt.drop || []).forEach((k) => { delete env[k]; });
  const spy = opt.spy ? spyOptions(sc, opt.spy) : { preload: undefined, env: {} };
  const run = Object.assign({
    entry: FIXTURE, args: opt.args || [mode], env: Object.assign(env, spy.env), preload: spy.preload,
    stdin: opt.stdin === undefined ? STOP : opt.stdin,
  }, opt.proc);
  const r = await withZeroUmask(() => runProc(run));
  // noLog: the log path may be a FIFO, and reading a FIFO would block the test itself.
  return { sc, r, log: opt.noLog ? [] : readLog(env.A1_HOOK_LOG_DIR || path.join(sc.home, '.a1-hooks')) };
}

function oneLine(g, outcome) {
  assert.strictEqual(g.log.length, 1, 'log lines: ' + g.log.length);
  assert.strictEqual(g.log[0].outcome, outcome);
  assert.deepStrictEqual(Object.keys(g.log[0]), KEYS);
  return g.log[0];
}

function sized(totalBytes) {
  const head = '{"hook_event_name":"Stop","pad":"';
  return head + 'a'.repeat(totalBytes - head.length - 2) + '"}';
}

function modeOf(p) { return fs.statSync(p).mode & 0o777; }
function lines(file) { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); }

// A log file of exactly `size` bytes whose every line parses and holds exactly the log keys.
function prefill(file, size, marker) {
  const lineLen = 256;
  const base = { v: 1, ts: '2026-01-01T00:00:00.000Z', hook: '', event: marker || 'Stop', outcome: 'silent', bucket: null, tokens: null, window: null, window_source: null, duration_ms: 1, error_class: null };
  const mk = (len) => JSON.stringify(Object.assign({}, base, { hook: 'p'.repeat(len - JSON.stringify(base).length - 1) })) + '\n';
  const count = Math.floor(size / lineLen);
  const parts = Array.from({ length: count }, (_, i) => mk(i === count - 1 ? lineLen + (size - count * lineLen) : lineLen));
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.chmodSync(path.dirname(file), 0o700);
  fs.writeFileSync(file, parts.join(''), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  assert.strictEqual(fs.statSync(file).size, size, 'prefill size');
}

const ECLASS_ROWS = [
  ['ENOENT', 'err:ENOENT', 'ENOENT'], ['EACCES', 'err:EACCES', 'EACCES'], ['EISDIR', 'err:EISDIR', 'EISDIR'],
  ['ELOOP', 'err:ELOOP', 'ELOOP'], ['EMFILE', 'err:EMFILE', 'EMFILE'], ['SyntaxError', 'syntaxerr', 'json'],
  ['RangeError', 'rangeerr', 'range'], ['EPERM', 'err:EPERM', 'other'], ['string-reject', 'rejectstr', 'other'],
  ['null-reject', 'rejectnull', 'other'], ['string-throw', 'throwstr', 'other'], ['ENUM', 'err:EWEIRD', 'other'],
  ['selfthrow-error', 'selfthrow', 'other'], ['selfthrow-plain', 'selfthrow-plain', 'other'],
  ['selfthrow-proxy', 'selfthrow-proxy', 'other'], ['selfthrow-reject', 'selfthrow-reject', 'other'],
];

// Values whose property access or prototype lookup throws (the value itself or another error).
function hostileValues() {
  const withGetter = (target, key, thrown) => Object.defineProperty(target, key, { get() { throw thrown(); } });
  const e = new Error('m');
  const o = {};
  const p = new Proxy({}, { getPrototypeOf() { throw p; }, get() { throw p; } });
  return [
    withGetter(e, 'code', () => e), withGetter(new SyntaxError('m'), 'code', () => new Error('x')), withGetter(o, 'code', () => o), p,
    new Proxy({}, { getPrototypeOf() { throw new Error('x'); } }),
  ];
}

async function checkErrorClasses() {
  for (const [name, mode, expected] of ECLASS_ROWS) {
    await t('LG-ECLASS-' + name + ' ' + mode + ' -> outcome error, error_class ' + expected, async () => {
      const g = await go(mode, { args: [mode, CANARY], env: { A1_CANARY: CANARY } });
      expectFailOpen(g.r, '');
      const rec = oneLine(g, 'error');
      assert.strictEqual(rec.error_class, expected);
      assert.deepStrictEqual([rec.bucket, rec.tokens, rec.window, rec.window_source], [null, null, null, null]);
    });
  }
  await t('LG-ECLASS-ENUM every logged error_class is a member of ERROR_CLASSES', async () => {
    assert.deepStrictEqual([...RT.ERROR_CLASSES], ['ENOENT', 'EACCES', 'EISDIR', 'ELOOP', 'EMFILE', 'json', 'range', 'other']);
    for (const [, mode] of ECLASS_ROWS) {
      const g = await go(mode, { args: [mode, CANARY] });
      assert.ok(RT.ERROR_CLASSES.includes(g.log[0].error_class), mode + ' -> ' + g.log[0].error_class);
    }
  });
  await t('LG-ECLASS-FN errorClassOf maps a code, SyntaxError, RangeError and anything else', async () => {
    assert.strictEqual(RT.errorClassOf(Object.assign(new Error('m'), { code: 'EACCES' })), 'EACCES');
    assert.strictEqual(RT.errorClassOf(new SyntaxError('m')), 'json');
    assert.strictEqual(RT.errorClassOf(new RangeError('m')), 'range');
    for (const odd of [null, undefined, 5, 'ENOENT', {}, { code: 5 }, { code: 'EWEIRD' }]) assert.strictEqual(RT.errorClassOf(odd), 'other');
  });
  await t('LG-ECLASS-HOSTILE errorClassOf returns other for a value that throws on property access or prototype lookup', async () => {
    for (const hostile of hostileValues()) assert.strictEqual(RT.errorClassOf(hostile), 'other');
  });
  await t('LG-NO-MESSAGE the error message (canary, argv, env) is in no output channel and no log file', async () => {
    const g = await go('throw', { args: ['throw', CANARY], env: { A1_CANARY: CANARY } });
    expectFailOpen(g.r, '');
    const logText = fs.readFileSync(path.join(g.sc.logDir, LOG), 'utf8');
    for (const bad of [CANARY, 'secret', 'boom']) {
      assert.ok(!logText.includes(bad) && !g.r.stdout.includes(bad) && !g.r.stderr.includes(bad), bad + ' leaked');
    }
  });
}

async function checkDisabled() {
  const forms = ['fixture', ' fixture ', 'x,fixture', 'fixture,', ',,fixture,,', 'a, fixture ,b'];
  for (const value of forms) {
    await t('LG-DISABLED-FORMS ' + JSON.stringify(value) + ': handler not called, outcome disabled', async () => {
      const g = await go('echo', { env: { A1_HOOKS_DISABLED: value } });
      expectFailOpen(g.r, '');
      oneLine(g, 'disabled');
    });
  }
  for (const value of ['fixture-x', 'FIXTURE', '', 'fix', 'ixture', 'fixtur', 'fixture2', 'x,fixture-x']) {
    await t('LG-DISABLED-PREFIX ' + JSON.stringify(value) + ': exact match only, the hook runs', async () => {
      const g = await go('echo', { env: { A1_HOOKS_DISABLED: value } });
      expectFailOpen(g.r, CALLED);
      oneLine(g, 'advised');
    });
  }
  await t('LG-DISABLED-NO-READ disabled with stdin held open: exits at once (< 300 ms), stdin never read', async () => {
    const g = await go('echo', { stdin: null, env: { A1_HOOKS_DISABLED: 'fixture' }, proc: { keepStdinOpen: true, killAfterMs: 3000 } });
    expectFailOpen(g.r, '');
    assert.ok(g.r.ms < 300, 'took ' + g.r.ms + ' ms');
    oneLine(g, 'disabled');
  });
  await t('LG-DISABLED-LONG a 100 KB disable value is handled, the hook still runs', async () => {
    const g = await go('echo', { env: { A1_HOOKS_DISABLED: 'a,'.repeat(50000) + 'fixture-y' } });
    expectFailOpen(g.r, CALLED);
  });
}

async function checkSchema() {
  await t('LG-KEYS-EXACT exported LOG_KEYS and every logged line have exactly the 11 keys, in order, with typed values', async () => {
    assert.deepStrictEqual([...RT.LOG_KEYS], KEYS);
    const extras = Object.assign({ extra: 'x', path: '/etc/passwd', cwd: '/x' }, WARN_MEASURE);
    const g = await go('advise:' + JSON.stringify(extras));
    expectFailOpen(g.r, CALLED);
    const rec = oneLine(g, 'advised');
    assert.deepStrictEqual(rec, Object.assign({}, rec, WARN_MEASURE, { v: 1, hook: 'fixture', event: 'Stop', error_class: null }));
    assert.ok(TS_RE.test(rec.ts), 'ts ' + rec.ts);
    assert.ok(Number.isInteger(rec.duration_ms) && rec.duration_ms >= 0);
  });
  const rows = [
    ['bucket', { bucket: 'evil', tokens: 5, window: 200000, window_source: 'payload' }, { bucket: null, tokens: 5, window: 200000, window_source: 'payload' }],
    ['tokens-negative', { bucket: 'ok', tokens: -5, window: 200000, window_source: 'inferred' }, { bucket: 'ok', tokens: null, window: 200000, window_source: 'inferred' }],
    ['tokens-float', { tokens: 1.5 }, { bucket: null, tokens: null, window: null, window_source: null }],
    ['tokens-string', { tokens: '100' }, { bucket: null, tokens: null, window: null, window_source: null }],
    ['tokens-zero', { tokens: 0 }, { bucket: null, tokens: 0, window: null, window_source: null }],
    ['window-zero', { window: 0 }, { bucket: null, tokens: null, window: null, window_source: null }],
    ['window-big', { window: 1e12 }, { bucket: null, tokens: null, window: 1e12, window_source: null }],
    ['window-unsafe', { window: Number.MAX_SAFE_INTEGER + 1 }, { bucket: null, tokens: null, window: null, window_source: null }],
    ['window_source', { window_source: 'x' }, { bucket: null, tokens: null, window: null, window_source: null }],
    ['all-bad', { bucket: 'evil', tokens: -5, window: 0, window_source: 'x' }, { bucket: null, tokens: null, window: null, window_source: null }],
    ['not-an-object', 'x', { bucket: null, tokens: null, window: null, window_source: null }],
  ];
  for (const [name, measure, expected] of rows) {
    await t('LG-VALIDATE-' + name + ' measure ' + JSON.stringify(measure).slice(0, 60), async () => {
      const g = await go('measure:' + JSON.stringify(measure));
      expectFailOpen(g.r, '');
      const rec = oneLine(g, 'silent');
      assert.deepStrictEqual({ bucket: rec.bucket, tokens: rec.tokens, window: rec.window, window_source: rec.window_source }, expected);
    });
  }
  await t('LG-EVENT-OTHER every listed event is logged as itself, anything else (also a canary) as other', async () => {
    for (const ev of RT.EVENTS) {
      const g = await go('silent', { stdin: JSON.stringify({ hook_event_name: ev }) });
      assert.strictEqual(oneLine(g, 'silent').event, ev);
    }
    for (const ev of [CANARY, 'stop', 'Stop ', 'Unknown', '']) {
      const g = await go('silent', { stdin: JSON.stringify({ hook_event_name: ev }) });
      assert.strictEqual(oneLine(g, 'silent').event, 'other', JSON.stringify(ev));
    }
    assert.strictEqual(RT.EVENTS.length, 12);
  });
}

async function checkOutcomes() {
  const seen = new Set();
  const rows = [
    ['input_too_large', 'echo', { stdin: sized(3 * MIB) }],
    ['bad_input', 'echo', { stdin: '{' }],
    ['bad_input', 'echo', { stdin: '' }],
    ['bad_input', 'echo', { stdin: 'null' }],
    ['bad_input', 'echo', { stdin: '[1]' }],
    ['bad_input', 'echo', { stdin: '{"hook_event_name":5}' }],
    ['timeout', 'echo', { stdin: null, proc: { keepStdinOpen: true, killAfterMs: 3000 } }],
    ['timeout', 'spin1500', { proc: { killAfterMs: 4000 } }],
    ['advised', 'echo', {}],
    ['silent', 'silent', {}],
    ['error', 'throw', {}],
    ['error', 'nonstring', {}],
    ['skipped_event', 'skip', {}],
    ['disabled', 'echo', { env: { A1_HOOKS_DISABLED: 'fixture' } }],
  ];
  for (const [outcome, mode, o] of rows) {
    await t('LG-OUTCOME-' + outcome + ' ' + mode + ' ' + JSON.stringify(o.stdin === null ? '(open)' : String(o.stdin === undefined ? 'stop' : o.stdin).slice(0, 12)), async () => {
      const g = await go(mode, o);
      assert.strictEqual(g.r.code, 0);
      assert.strictEqual(g.r.stderr, '');
      oneLine(g, outcome);
      seen.add(outcome);
    });
  }
  await t('LG-OUTCOME-ALL the rows above logged every one of the 8 outcomes; null input is bad_input, not error', async () => {
    assert.deepStrictEqual([...seen].sort(), [...RT.OUTCOMES].sort());
    const g = await go('echo', { stdin: 'null' });
    assert.strictEqual(oneLine(g, 'bad_input').error_class, null);
  });
  await t('LG-OUTCOME-RANGE a handler message that is not valid: no stdout, outcome error, class range', async () => {
    const g = await go('long');
    expectFailOpen(g.r, '');
    assert.strictEqual(oneLine(g, 'error').error_class, 'range');
  });
}

async function checkStdoutFailureLogs() {
  for (const stdoutMode of ['readonly', 'reader-gone']) {
    await t('LG-STDOUT-FAIL-ONE-LINE stdout ' + stdoutMode + ': exit 0, stderr empty, exactly one log line', async () => {
      const g = await go('echo', { proc: { stdoutMode } });
      assert.strictEqual(g.r.signal, null);
      assert.strictEqual(g.r.code, 0);
      assert.strictEqual(g.r.stderr, '');
      oneLine(g, 'advised');
    });
  }
  await t('LG-ONE-LINE every run adds exactly one line, in order', async () => {
    const sc = scene('lg-one');
    for (let i = 1; i <= 3; i += 1) {
      const g = await go('echo', { sc });
      assert.strictEqual(g.log.length, i);
    }
  });
}

async function checkModes() {
  await t('LG-MODES a fresh log dir is 0700 and the file 0600 (child umask 0)', async () => {
    const g = await go('echo');
    oneLine(g, 'advised');
    assert.strictEqual(modeOf(g.sc.logDir), 0o700);
    assert.strictEqual(modeOf(path.join(g.sc.logDir, LOG)), 0o600);
  });
  await t('LG-DEFAULT-ON no A1_HOOK_LOG_DIR and no A1_HOOK_LOG: one line in $HOME/.a1-hooks/hook-log.jsonl, dir 0700', async () => {
    const g = await go('echo', { drop: ['A1_HOOK_LOG_DIR'] });
    expectFailOpen(g.r, CALLED);
    oneLine(g, 'advised');
    assert.strictEqual(modeOf(path.join(g.sc.home, '.a1-hooks')), 0o700);
    assert.strictEqual(modeOf(path.join(g.sc.home, '.a1-hooks', LOG)), 0o600);
  });
  await t('LG-MODES-WIDE an existing dir with group/other bits is not written and not chmod-ed', async () => {
    const sc = scene('lg-wide');
    fs.mkdirSync(sc.logDir);
    fs.chmodSync(sc.logDir, 0o755);
    const g = await go('echo', { sc });
    expectFailOpen(g.r, CALLED);
    assert.deepStrictEqual(fs.readdirSync(sc.logDir), []);
    assert.strictEqual(modeOf(sc.logDir), 0o755);
  });
  await t('LG-MODES-WIDE-FILE an existing 0644 log file is not appended to and not chmod-ed', async () => {
    const sc = scene('lg-widefile');
    prefill(path.join(sc.logDir, LOG), 1000);
    fs.chmodSync(path.join(sc.logDir, LOG), 0o644);
    const before = fs.readFileSync(path.join(sc.logDir, LOG));
    const g = await go('echo', { sc });
    expectFailOpen(g.r, CALLED);
    assert.ok(before.equals(fs.readFileSync(path.join(sc.logDir, LOG))), 'file changed');
    assert.strictEqual(modeOf(path.join(sc.logDir, LOG)), 0o644);
  });
}

async function checkSwitches() {
  await t('LG-OFFA1_HOOK_LOG=off writes nothing: no dir, no file, also not under HOME', async () => {
    const g = await go('echo', { env: { A1_HOOK_LOG: 'off' } });
    expectFailOpen(g.r, CALLED);
    assert.ok(!fs.existsSync(g.sc.logDir));
    const h = await go('echo', { env: { A1_HOOK_LOG: 'off' }, drop: ['A1_HOOK_LOG_DIR'] });
    assert.ok(!fs.existsSync(path.join(h.sc.home, '.a1-hooks')));
  });
  await t('LG-RELATIVE-DIR relative, empty or /dev/null A1_HOOK_LOG_DIR: relative and empty fall back to $HOME/.a1-hooks, /dev/null writes nothing', async () => {
    const rel = 'a1-cp-rel-' + process.pid;
    for (const value of [rel + '/log', '']) {
      const g = await go('echo', { env: { A1_HOOK_LOG_DIR: value } });
      expectFailOpen(g.r, CALLED);
      assert.strictEqual(readLog(path.join(g.sc.home, '.a1-hooks')).length, 1, JSON.stringify(value));
    }
    assert.ok(!fs.existsSync(path.join(process.cwd(), rel)), 'relative dir created in cwd');
    const d = await go('echo', { env: { A1_HOOK_LOG_DIR: '/dev/null' } });
    expectFailOpen(d.r, CALLED);
    assert.ok(!fs.existsSync(path.join(d.sc.home, '.a1-hooks')));
  });
}

async function checkSymlinks() {
  await t('LG-SYMLINK-DIR the log dir is a symlink to a private dir: nothing is written through it', async () => {
    const sc = scene('lg-symdir');
    const target = path.join(sc.root, 'target');
    fs.mkdirSync(target, { mode: 0o700 });
    fs.chmodSync(target, 0o700);
    fs.symlinkSync(target, sc.logDir);
    const g = await go('echo', { sc });
    expectFailOpen(g.r, CALLED);
    assert.deepStrictEqual(fs.readdirSync(target), []);
  });
  await t('LG-SYMLINK-FILE the log file is a symlink to a 0600 file: the target stays byte-identical', async () => {
    const sc = scene('lg-symfile');
    fs.mkdirSync(sc.logDir, { mode: 0o700 });
    fs.chmodSync(sc.logDir, 0o700);
    const target = path.join(sc.root, 'target.txt');
    fs.writeFileSync(target, 'keep me\n', { mode: 0o600 });
    fs.chmodSync(target, 0o600);
    fs.symlinkSync(target, path.join(sc.logDir, LOG));
    const g = await go('echo', { sc, noLog: true });
    expectFailOpen(g.r, CALLED);
    assert.strictEqual(fs.readFileSync(target, 'utf8'), 'keep me\n');
  });
  await t('LG-SYMLINK-DANGLING a dangling symlink as log file: the missing target is not created', async () => {
    const sc = scene('lg-symdangle');
    fs.mkdirSync(sc.logDir, { mode: 0o700 });
    fs.chmodSync(sc.logDir, 0o700);
    const target = path.join(sc.root, 'not-created.txt');
    fs.symlinkSync(target, path.join(sc.logDir, LOG));
    const g = await go('echo', { sc });
    expectFailOpen(g.r, CALLED);
    assert.ok(!fs.existsSync(target), 'target was created through the link');
  });
}

// A second name for a file is no private log file: the append would also change the other name.
async function checkHardlinks() {
  const linked = (label, size) => {
    const sc = scene(label);
    fs.mkdirSync(sc.logDir, { mode: 0o700 });
    fs.chmodSync(sc.logDir, 0o700);
    const target = path.join(sc.root, 'target.jsonl');
    prefill(target, size);
    try { fs.linkSync(target, path.join(sc.logDir, LOG)); } catch (_) { return null; }
    return { sc, target };
  };
  await t('LG-HARDLINK the log file is a hard link to another 0600 file: the other file stays byte-identical, exit 0', async () => {
    const l = linked('lg-hardlink', 1000);
    if (l === null) return skip('LG-HARDLINK', 'hard links unavailable');
    const before = fs.readFileSync(l.target);
    const g = await go('echo', { sc: l.sc });
    expectFailOpen(g.r, CALLED);
    assert.ok(before.equals(fs.readFileSync(l.target)), 'the linked file changed');
    assert.strictEqual(fs.readFileSync(path.join(l.sc.logDir, LOG)).length, before.length, 'the log name changed');
  });
  await t('LG-HARDLINK-FULL a hard-linked log of 1 MiB is not renamed away and not appended to', async () => {
    const l = linked('lg-hardlink-full', MIB);
    if (l === null) return skip('LG-HARDLINK-FULL', 'hard links unavailable');
    const g = await go('echo', { sc: l.sc });
    expectFailOpen(g.r, CALLED);
    assert.deepStrictEqual(fs.readdirSync(l.sc.logDir), [LOG]);
    assert.strictEqual(fs.statSync(l.target).size, MIB);
  });
}

async function checkNonLinks() {
  await t('LG-DIR-IS-FILEthe log dir path is a regular file: untouched, exit 0', async () => {
    const sc = scene('lg-dirfile');
    fs.writeFileSync(sc.logDir, 'plain\n', { mode: 0o600 });
    const g = await go('echo', { sc });
    expectFailOpen(g.r, CALLED);
    assert.strictEqual(fs.readFileSync(sc.logDir, 'utf8'), 'plain\n');
  });
  await t('LG-FILE-IS-DIR a directory in place of the log file: nothing written, exit 0', async () => {
    const sc = scene('lg-filedir');
    fs.mkdirSync(path.join(sc.logDir, LOG), { recursive: true, mode: 0o700 });
    fs.chmodSync(sc.logDir, 0o700);
    const g = await go('echo', { sc });
    expectFailOpen(g.r, CALLED);
    assert.deepStrictEqual(fs.readdirSync(path.join(sc.logDir, LOG)), []);
  });
  await t('LG-FIFO a FIFO in place of the log file does not block the hook', async () => {
    const sc = scene('lg-fifo');
    fs.mkdirSync(sc.logDir, { mode: 0o700 });
    fs.chmodSync(sc.logDir, 0o700);
    const fifo = path.join(sc.logDir, LOG);
    try { execFileSync('mkfifo', [fifo]); } catch (_) { return skip('LG-FIFO', 'mkfifo unavailable'); }
    try {
      const g = await go('echo', { sc, noLog: true, proc: { killAfterMs: 3000 } });
      expectFailOpen(g.r, CALLED);
      assert.ok(g.r.ms < 1500, 'took ' + g.r.ms + ' ms');
    } finally {
      // The scratch cleanup of safe-tmp opens every file it chmods; opening a FIFO without a writer blocks it forever.
      fs.unlinkSync(fifo);
    }
  });
}

async function checkRotation() {
  await t('LG-ROTATE a log of 1 MiB is renamed to .1 before the next append', async () => {
    const sc = scene('lg-rot');
    prefill(path.join(sc.logDir, LOG), MIB, 'SessionStart');
    const g = await go('echo', { sc });
    expectFailOpen(g.r, CALLED);
    assert.strictEqual(fs.statSync(path.join(sc.logDir, LOG + '.1')).size, MIB);
    assert.strictEqual(lines(path.join(sc.logDir, LOG)).length, 1);
    assert.deepStrictEqual(fs.readdirSync(sc.logDir).sort(), [LOG, LOG + '.1']);
  });
  await t('LG-ROTATE-EDGE 1 MiB minus 1 byte is not rotated; the next run (now over 1 MiB) rotates', async () => {
    const sc = scene('lg-edge');
    prefill(path.join(sc.logDir, LOG), MIB - 1);
    await go('echo', { sc });
    assert.ok(!fs.existsSync(path.join(sc.logDir, LOG + '.1')), 'rotated one byte early');
    await go('echo', { sc });
    assert.ok(fs.existsSync(path.join(sc.logDir, LOG + '.1')), 'not rotated at >= 1 MiB');
  });
  await t('LG-ROTATE-TWICE a second rotation leaves exactly one .1 (the newer one)', async () => {
    const sc = scene('lg-rot2');
    prefill(path.join(sc.logDir, LOG), MIB, 'SessionStart');
    await go('echo', { sc });
    prefill(path.join(sc.logDir, LOG), MIB, 'SessionEnd');
    await go('echo', { sc });
    assert.deepStrictEqual(fs.readdirSync(sc.logDir).sort(), [LOG, LOG + '.1']);
    assert.strictEqual(lines(path.join(sc.logDir, LOG + '.1'))[0].event, 'SessionEnd');
  });
  await t('LG-ROTATE-RACE 20 parallel runs at the 1 MiB edge: all exit 0, two files, every line parses with exactly the log keys', async () => {
    const sc = scene('lg-race');
    prefill(path.join(sc.logDir, LOG), MIB - 200);
    const runs = await Promise.all(Array.from({ length: 20 }, () => go('echo', { sc })));
    runs.forEach((g) => expectFailOpen(g.r, CALLED));
    assert.deepStrictEqual(fs.readdirSync(sc.logDir).sort(), [LOG, LOG + '.1']);
    for (const name of [LOG, LOG + '.1']) {
      for (const rec of lines(path.join(sc.logDir, name))) assert.deepStrictEqual(Object.keys(rec), KEYS);
    }
  });
}

async function checkBrokenFilesystems() {
  await tUser('LG-UNWRITABLE a log dir that cannot be created or written: exit 0, stdout unchanged, no line', async () => {
    const sc = scene('lg-unwr');
    const parent = path.join(sc.root, 'ro');
    fs.mkdirSync(parent);
    fs.chmodSync(parent, 0o500);
    const a = await go('echo', { sc, env: { A1_HOOK_LOG_DIR: path.join(parent, 'log') } });
    expectFailOpen(a.r, CALLED);
    fs.chmodSync(parent, 0o700);
    fs.mkdirSync(sc.logDir, { mode: 0o700 });
    fs.chmodSync(sc.logDir, 0o500);
    const b = await go('echo', { sc });
    expectFailOpen(b.r, CALLED);
    fs.chmodSync(sc.logDir, 0o700);
    assert.deepStrictEqual(fs.readdirSync(sc.logDir), []);
    assert.deepStrictEqual(fs.readdirSync(parent), []);
  });
  await t('LG-HOME-UNSET no HOME and no A1_HOOK_LOG_DIR: no write anywhere (spy), exit 0, stdout unchanged', async () => {
    const g = await go('echo', { drop: ['HOME', 'A1_HOOK_LOG_DIR'], spy: 'record' });
    expectFailOpen(g.r, CALLED);
    assert.deepStrictEqual(readSpy(g.sc).filter((e) => e.op !== 'exit'), []);
    assert.ok(readSpy(g.sc).some((e) => e.op === 'exit' && e.code === 0), 'no explicit exit(0)');
  });
  await t('LG-HOME-RELATIVE a relative HOME writes nothing either', async () => {
    const rel = 'a1-cp-home-' + process.pid;
    const g = await go('echo', { env: { HOME: rel }, drop: ['A1_HOOK_LOG_DIR'], spy: 'record' });
    expectFailOpen(g.r, CALLED);
    assert.deepStrictEqual(readSpy(g.sc).filter((e) => e.op !== 'exit'), []);
    assert.ok(!fs.existsSync(path.join(process.cwd(), rel)));
  });
  await tUser('LG-HOME-RO a read-only HOME and no A1_HOOK_LOG_DIR: exit 0, stdout unchanged, nothing created', async () => {
    const sc = scene('lg-horo');
    fs.chmodSync(sc.home, 0o500);
    const g = await go('echo', { sc, drop: ['A1_HOOK_LOG_DIR'] });
    fs.chmodSync(sc.home, 0o700);
    expectFailOpen(g.r, CALLED);
    assert.deepStrictEqual(fs.readdirSync(sc.home), []);
  });
}

async function checkWriteFailures() {
  await t('LG-ENOSPCevery log write fails with ENOSPC: exit 0 through process.exit(0), stdout unchanged, no line', async () => {
    const g = await go('echo', { spy: 'enospc' });
    expectFailOpen(g.r, CALLED);
    assert.deepStrictEqual(g.log, []);
    assert.ok(readSpy(g.sc).some((e) => e.op === 'exit' && e.code === 0), 'the run did not end through process.exit(0)');
  });
  await t('LG-WATCHDOG-LOG the watchdog fires while the log write fails: exit 0 within 1500 ms, empty stderr, at most one line', async () => {
    const g = await go('echo', { stdin: null, spy: 'enospc', proc: { keepStdinOpen: true, killAfterMs: 3000 } });
    expectFailOpen(g.r, '');
    assert.ok(g.r.ms < 1500, 'took ' + g.r.ms + ' ms');
    assert.ok(g.log.length <= 1);
    assert.ok(readSpy(g.sc).some((e) => e.op === 'exit' && e.code === 0), 'the run did not end through process.exit(0)');
  });
}

function leakStdin(extra) {
  const secret = { prompt: CANARY, last_assistant_message: CANARY, cwd: '/tmp/' + CANARY, transcript_path: '/tmp/' + CANARY + '/' + CANARY + '.jsonl' };
  return JSON.stringify(Object.assign({ hook_event_name: 'Stop' }, secret, extra));
}

async function checkCanary() {
  await t('LG-CANARY a canary in stdin, argv, env, cwd, transcript path and error text appears 0 times in the log, .1, stdout, stderr', async () => {
    const sc = scene('lg-canary');
    prefill(path.join(sc.logDir, LOG), MIB - 100);
    const runs = [['echo', leakStdin()], ['silent', leakStdin()], ['skip', leakStdin()], ['throw', leakStdin()], ['syntaxerr', leakStdin()],
      ['rejectstr', leakStdin()], ['err:EACCES', leakStdin()], ['advise:' + JSON.stringify(WARN_MEASURE), leakStdin()],
      ['echo', leakStdin({ hook_event_name: CANARY })], ['echo', 'not json ' + CANARY], ['echo', CANARY.repeat(100000)]];
    let seenOut = '';
    for (const [mode, stdin] of runs) {
      const g = await go(mode, { sc, args: [mode, CANARY], env: { A1_CANARY: CANARY }, stdin });
      seenOut += g.r.stdout + g.r.stderr;
    }
    const files = fs.readdirSync(sc.logDir);
    assert.deepStrictEqual(files.sort(), [LOG, LOG + '.1']);
    const all = files.map((f) => fs.readFileSync(path.join(sc.logDir, f), 'utf8')).join('') + seenOut;
    for (const bad of [CANARY, 'secret', sc.root, '/tmp/A1']) assert.strictEqual(all.split(bad).length - 1, 0, JSON.stringify(bad) + ' leaked');
  });
}

function docText() { return fs.readFileSync(path.join(ROOT, '_shared', 'hook-runtime.md'), 'utf8'); }

function section(text, heading) {
  const start = text.indexOf('\n' + heading + '\n');
  assert.ok(start >= 0, 'heading ' + heading + ' missing');
  const rest = text.slice(start + heading.length + 2);
  const next = rest.search(/\n## /);
  return next < 0 ? rest : rest.slice(0, next);
}

function tableKeys(body) {
  return body.split('\n').map((l) => /^\|\s*`([A-Za-z0-9_-]+)`\s*\|/.exec(l)).filter(Boolean).map((m) => m[1]);
}

async function checkDoc() {
  await t('DOC-SNIPPET exactly one json block: valid JSON, hooks.Stop command with placeholder path, || exit 0, timeout 5', async () => {
    const blocks = [...docText().matchAll(/```json\n([\s\S]*?)\n```/g)];
    assert.strictEqual(blocks.length, 1, 'json blocks: ' + blocks.length);
    const entry = JSON.parse(blocks[0][1]).hooks.Stop[0].hooks[0];
    assert.strictEqual(entry.type, 'command');
    assert.strictEqual(entry.command, 'node --disable-sigusr1 /ABSOLUTE/PATH/TO/a1-specforge/hooks/context-pressure-hook.cjs || exit 0');
    assert.strictEqual(entry.timeout, 5);
  });
  await t('DOC-LIMITS the doc states the watchdog limit, the SIGUSR1 inspector, SIGQUIT, the stderr limit and the outer timeout', async () => {
    const text = docText();
    const contract = section(text, '## Fail-open contract');
    assert.ok(/synchronous/i.test(contract) && /outer/i.test(contract) && /timeout/.test(contract), 'watchdog limit');
    assert.ok(/stderr/.test(contract) && /\|\| exit 0/.test(contract) && /before `runHook`/.test(contract), 'stderr limit');
    assert.ok(/keep running/.test(contract), 'child keeps running after an outer timeout');
    const optIn = section(text, '## Opt-in activation');
    for (const word of ['SIGUSR1', '127.0.0.1:9229', '--disable-sigusr1', '22.14', 'SIGQUIT']) assert.ok(optIn.includes(word), word);
  });
  await t('DOC-DEACTIVATE the deactivation section names removing the entry and A1_HOOKS_DISABLED=context-pressure', async () => {
    const body = section(docText(), '## Deactivation');
    assert.strictEqual(body.split('A1_HOOKS_DISABLED=context-pressure').length - 1, 1);
    assert.ok(/remove the entry/i.test(body));
  });
  await t('DOC-SCHEMA-EQ-CODE the key column of the log schema table equals the exported LOG_KEYS in order', async () => {
    assert.deepStrictEqual(tableKeys(section(docText(), '## Log schema')), [...RT.LOG_KEYS]);
  });
  await t('DOC-IDS the registered hook ids table lists exactly context-pressure', async () => {
    assert.deepStrictEqual(tableKeys(section(docText(), '## Registered hook ids')), ['context-pressure']);
  });
  await t('DOC-ENV the environment table lists A1_HOOKS_DISABLED, A1_HOOK_LOG and A1_HOOK_LOG_DIR once each', async () => {
    assert.deepStrictEqual(tableKeys(section(docText(), '## Environment variables')).sort(), ['A1_HOOKS_DISABLED', 'A1_HOOK_LOG', 'A1_HOOK_LOG_DIR']);
  });
  await t('DOC-API the runtime API section names runHook, budgetMs and maxInputBytes; the contract section says exit 0', async () => {
    const api = section(docText(), '## Runtime API');
    for (const word of ['runHook', 'budgetMs', 'maxInputBytes']) assert.ok(api.includes(word), word);
    assert.ok(/exit(s)? 0/.test(section(docText(), '## Fail-open contract')));
  });
  await t('DOC-NO-PERSONAL-PATH the public doc holds no home path and the placeholder path exactly once in the snippet', async () => {
    const text = docText();
    for (const bad of ['/home/', '/Users/', 'C:\\Users']) assert.strictEqual(text.split(bad).length - 1, 0, bad);
    assert.strictEqual(text.split('/ABSOLUTE/PATH/TO/a1-specforge').length - 1, 1);
  });
  await t('DOC-HOOKSJSON-SHA hooks/hooks.json has the pinned sha256 and no context-pressure reference', async () => {
    const buf = fs.readFileSync(path.join(ROOT, 'hooks', 'hooks.json'));
    assert.strictEqual(crypto.createHash('sha256').update(buf).digest('hex'), HOOKS_JSON_SHA);
    assert.strictEqual(buf.toString('utf8').split('context-pressure').length - 1, 0);
  });
}

async function main() {
  await checkErrorClasses();
  await checkDisabled();
  await checkSchema();
  await checkOutcomes();
  await checkStdoutFailureLogs();
  await checkModes();
  await checkSwitches();
  await checkSymlinks();
  await checkHardlinks();
  await checkNonLinks();
  await checkRotation();
  await checkBrokenFilesystems();
  await checkWriteFailures();
  await checkCanary();
  await checkDoc();
  summary();
}

main();
