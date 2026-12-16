'use strict';
// Wave 4: the fail-open attack list (spec 056, SC-001 and 32 more inputs: ATK-01..ATK-50; the 18 spec rows are marked
// S01..S18). Every input starts the REAL hook (or, where the handler is the attack, the fixture entry on the real
// runtime) as a child process. Every case asserts: exit 0, no signal, empty stderr, stdout empty or ONE
// {"systemMessage": text} object without any blocking key, at most one new log line whose keys and values are valid,
// and a wall time below the budget plus start-up. HOME and A1_HOOK_LOG_DIR are scratch dirs; no case touches the real
// home. SIGKILL is out of scope: it cannot be handled and Claude Code treats it as non-blocking.
//
//   node attack-checks.cjs        (run by run-tests.sh)

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { runProc, readLog, scene, t, skip, summary, assert } = require('./proc-lib.cjs');
const { writeTranscript, rec } = require('./gen-transcript.cjs');
const RT = require('../../_shared/lib/hook-runtime.cjs');

const ROOT = path.join(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'hooks', 'context-pressure-hook.cjs');
const FIXTURE = path.join(__dirname, 'fixture-hook.cjs');
const SPY = path.join(__dirname, 'fs-spy.cjs');
const MIB = 1024 * 1024;
const MAX_MS = 1500;
const WINDOW_1M = 1000000;
const NUL = String.fromCharCode(0);
const IS_ROOT = typeof process.getuid === 'function' && process.getuid() === 0;
const CANARY = 'A1-CANARY-' + crypto.randomBytes(8).toString('hex');
const BLOCKING = ['decision', 'continue', 'stopReason', 'hookSpecificOutput', 'permissionDecision', 'additionalContext'];
const TS_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
// With a 1M window the warn bucket spans 400k..599999 tokens (high starts at 600k), so the warn fixture is 500k.
const WARN_TOKENS = 500000;
const WARN_START = '{"systemMessage":"a1 context-pressure: warn, 50% of 1M (500k tokens).';
const STOP = '{"hook_event_name":"Stop"}';

// ---------------------------------------------------------------- helpers
function failOpen(r) {
  assert.strictEqual(r.signal, null, 'killed by ' + r.signal + ' after ' + r.ms + ' ms');
  assert.strictEqual(r.code, 0, 'exit code ' + r.code + ' stderr ' + r.stderr.slice(0, 200));
  assert.strictEqual(r.stderr, '', 'stderr: ' + r.stderr.slice(0, 200));
  if (r.stdout === '') return null;
  assert.ok(r.stdout.endsWith('\n') && r.stdout.indexOf('\n') === r.stdout.length - 1, 'not one line: ' + r.stdout.slice(0, 120));
  const obj = JSON.parse(r.stdout);
  assert.deepStrictEqual(Object.keys(obj), ['systemMessage']);
  assert.strictEqual(typeof obj.systemMessage, 'string');
  for (const key of BLOCKING) assert.ok(!r.stdout.includes(key), 'stdout holds ' + key);
  return obj.systemMessage;
}

function isNullOr(v, ok) { return v === null || ok(v); }

// hookRe: the pre-filled lines of ATK-41 carry padding in `hook`, so that case passes its own pattern.
function validLogLine(l, hookRe) {
  assert.deepStrictEqual(Object.keys(l), RT.LOG_KEYS.slice());
  assert.strictEqual(l.v, 1);
  assert.ok(TS_RE.test(l.ts), 'ts ' + l.ts);
  assert.ok((hookRe || /^[a-z0-9][a-z0-9-]{0,39}$/).test(l.hook), 'hook ' + String(l.hook).slice(0, 50));
  assert.ok(l.event === 'other' || RT.EVENTS.includes(l.event), 'event ' + l.event);
  assert.ok(RT.OUTCOMES.includes(l.outcome), 'outcome ' + l.outcome);
  assert.ok(isNullOr(l.bucket, (b) => ['ok', 'warn', 'high', 'unknown'].includes(b)), 'bucket');
  assert.ok(isNullOr(l.tokens, (n) => Number.isSafeInteger(n) && n >= 0), 'tokens');
  assert.ok(isNullOr(l.window, (n) => Number.isSafeInteger(n) && n > 0), 'window');
  assert.ok(isNullOr(l.window_source, (s) => s === 'payload' || s === 'inferred'), 'window_source');
  assert.ok(Number.isSafeInteger(l.duration_ms) && l.duration_ms >= 0, 'duration_ms');
  assert.ok(isNullOr(l.error_class, (c) => RT.ERROR_CLASSES.includes(c)), 'error_class');
}

function logLines(dir) {
  try { return readLog(dir); } catch (e) { throw new Error('log unreadable: ' + e.message); }
}

function payload(o) {
  const p = { session_id: 's1', hook_event_name: o.event || 'Stop', transcript_path: o.transcript, cwd: o.cwd || '/' };
  if (o.window !== undefined) p.context_window = { context_window_size: o.window };
  return JSON.stringify(Object.assign(p, o.extra || {}));
}

function mkTranscript(sc, name, tokens, parts) {
  const dir = path.join(sc.root, 'proj');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  const main = tokens === null ? [] : [{ rec: rec.user('hello') }, { rec: rec.assistant({ id: 'm' + tokens, input: 10, cacheCreate: 20, cacheRead: tokens - 30 }) }];
  writeTranscript(file, main.concat(parts || []));
  return file;
}

function spyJob(sc, modes) {
  return { preload: SPY, env: { A1_CP_SPY: modes, A1_CP_SPY_OUT: path.join(sc.root, 'spy.jsonl') } };
}

function readSpy(sc) {
  try { return fs.readFileSync(path.join(sc.root, 'spy.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; }
}

// atk(id, title, build, verify): build(sc) -> { stdin, env, drop, proc, entry, args, preload, logDir, cleanup }
// verify({ sc, r, msg, lines, job }) adds the per-input expectations.
function atk(id, title, build, verify) {
  return t('ATK-' + id + ' ' + title, async () => {
    const sc = scene('atk-' + id);
    const job = await build(sc);
    try {
      const env = Object.assign({}, sc.env, job.env || {});
      (job.drop || []).forEach((k) => { delete env[k]; });
      const run = Object.assign({ entry: job.entry || HOOK, args: job.args, stdin: job.stdin, env, preload: job.preload }, job.proc);
      const r = await runProc(run);
      const msg = failOpen(r);
      const lines = logLines(job.logDir || sc.logDir);
      assert.ok(lines.length <= 1, 'log lines ' + lines.length);
      lines.forEach(validLogLine);
      assert.ok(r.ms < MAX_MS, 'took ' + r.ms + ' ms');
      if (verify) await verify({ sc, r, msg, lines, job });
    } finally {
      if (job.cleanup) job.cleanup();
    }
  });
}

// One case per variant: label ATK-<id><letter>.
function atkMany(id, title, variants, build, verify) {
  return variants.reduce((p, v, i) => p.then(() => atk(id + String.fromCharCode(97 + i), title + ' [' + v.name + ']', (sc) => build(sc, v.value), verify)), Promise.resolve());
}

const outcome = (name) => ({ lines }) => { assert.strictEqual(lines.length, 1, 'no log line'); assert.strictEqual(lines[0].outcome, name); };
const unknownSilent = ({ r, lines }) => {
  assert.strictEqual(r.stdout, '');
  assert.deepStrictEqual([lines[0].outcome, lines[0].bucket, lines[0].tokens], ['silent', 'unknown', null]);
};
const stopWith = (file, extra) => payload({ transcript: file, window: WINDOW_1M, extra });
const isWarn = ({ r }) => assert.ok(r.stdout.startsWith(WARN_START), 'stdout ' + r.stdout.slice(0, 80));

function mkfifo(p) { execFileSync('mkfifo', [p]); }
function unlinkIfThere(p) { try { fs.unlinkSync(p); } catch (_) { /* already gone */ } }

// ---------------------------------------------------------------- ATK-01..ATK-12 (the stdin and transcript rows of SC-001)
async function stdinRows() {
  await atk('01', 'empty stdin (S01)', () => ({ stdin: '' }), outcome('bad_input'));
  await atk('02', 'invalid JSON (S02)', () => ({ stdin: '{' }), outcome('bad_input'));
  await atk('03', 'JSON array (S03)', () => ({ stdin: '[1]' }), outcome('bad_input'));
  await atk('04', 'missing hook_event_name (S04)', () => ({ stdin: '{"session_id":"x"}' }), outcome('bad_input'));
  await atk('05', 'unknown event (S05)', () => ({ stdin: '{"hook_event_name":"Bogus"}' }), ({ lines }) => {
    assert.deepStrictEqual([lines[0].outcome, lines[0].event], ['skipped_event', 'other']);
  });
  await atk('06', 'stdin 3 MiB, over the cap (S06)', () => ({ stdin: Buffer.alloc(3 * MIB, 97) }), outcome('input_too_large'));
  await atk('07', 'stdin never closed (S07)', () => ({ stdin: '{"hook_event_name":"Stop"', proc: { keepStdinOpen: true, killAfterMs: 4000 } }), outcome('timeout'));
}

async function transcriptRows() {
  await atk('08', 'missing transcript (S08)', (sc) => ({ stdin: stopWith(path.join(sc.root, 'none.jsonl')) }), unknownSilent);
  await atk('09', 'transcript is a directory (S09)', (sc) => {
    const dir = path.join(sc.root, 'adir');
    fs.mkdirSync(dir);
    return { stdin: stopWith(dir) };
  }, unknownSilent);
  await atk('10', 'transcript is a symlink to a 700k transcript (S10)', (sc) => {
    const link = path.join(sc.root, 'link.jsonl');
    fs.symlinkSync(mkTranscript(sc, 'real.jsonl', 700000), link);
    return { stdin: stopWith(link) };
  }, unknownSilent);
  if (IS_ROOT) skip('ATK-11 transcript mode 0000 (S11)', 'root can read mode 0000');
  else {
    await atk('11', 'transcript mode 0000 (S11)', (sc) => {
      const file = mkTranscript(sc, 'locked.jsonl', 700000);
      fs.chmodSync(file, 0);
      return { stdin: stopWith(file), cleanup: () => fs.chmodSync(file, 0o600) };
    }, unknownSilent);
  }
  await atk('12', 'transcript with only garbage lines (S12)', (sc) => {
    const file = mkTranscript(sc, 'junk.jsonl', null, [{ raw: 'not json' }, { raw: '{"type":"assistant"' }, { raw: '[[[' }]);
    return { stdin: stopWith(file) };
  }, unknownSilent);
}

// ---------------------------------------------------------------- ATK-13..ATK-18 (handler, log and disable rows)
async function handlerAndLogRows() {
  await atk('13', 'handler throws (S13, fixture entry)', () => ({ entry: FIXTURE, args: ['throw', CANARY], env: { A1_CANARY: CANARY }, stdin: STOP }), ({ r, lines }) => {
    assert.strictEqual(r.stdout, '');
    assert.deepStrictEqual([lines[0].outcome, lines[0].error_class], ['error', 'other']);
    assert.ok(!JSON.stringify(lines).includes(CANARY));
  });
  await atk('14', 'handler returns decision block (S14, fixture entry)', () => ({ entry: FIXTURE, args: ['block-keys'], stdin: STOP }), ({ r }) => {
    assert.strictEqual(r.stdout, '{"systemMessage":"x"}\n');
  });
  await atk('15', 'log dir unwritable (S15)', (sc) => {
    fs.mkdirSync(sc.logDir, { mode: 0o500 });
    fs.chmodSync(sc.logDir, 0o500);
    return { stdin: stopWith(mkTranscript(sc, 't.jsonl', WARN_TOKENS)), cleanup: () => fs.chmodSync(sc.logDir, 0o700) };
  }, isWarn);
  await atk('16', 'log dir is a symlink (S16)', (sc) => {
    const target = path.join(sc.root, 'target');
    fs.mkdirSync(target, { mode: 0o700 });
    fs.symlinkSync(target, sc.logDir);
    return { stdin: stopWith(mkTranscript(sc, 't.jsonl', WARN_TOKENS)), target };
  }, ({ r, job }) => {
    isWarn({ r });
    assert.deepStrictEqual(fs.readdirSync(job.target), [], 'a log was written through the link');
  });
  await atk('17', 'A1_HOOKS_DISABLED=context-pressure (S17)', (sc) => ({
    stdin: stopWith(mkTranscript(sc, 't.jsonl', WARN_TOKENS)), env: { A1_HOOKS_DISABLED: 'context-pressure' },
  }), ({ r, lines }) => { assert.strictEqual(r.stdout, ''); assert.strictEqual(lines[0].outcome, 'disabled'); });
  await atk('18', 'A1_HOOK_LOG=off (S18)', (sc) => ({
    stdin: stopWith(mkTranscript(sc, 't.jsonl', WARN_TOKENS)), env: { A1_HOOK_LOG: 'off' },
  }), ({ sc, r, lines }) => {
    isWarn({ r });
    assert.deepStrictEqual(lines, []);
    assert.ok(!fs.existsSync(sc.logDir), 'the log dir was created');
  });
}

// ---------------------------------------------------------------- ATK-19..ATK-23 (hostile stdin)
async function hostileStdinRows() {
  await atk('19', 'binary stdin (random bytes)', () => ({ stdin: crypto.randomBytes(4096) }), outcome('bad_input'));
  await atk('20', 'invalid UTF-8 inside a JSON string', () => ({
    stdin: Buffer.concat([Buffer.from('{"hook_event_name":"Stop","x":"'), Buffer.from([0xff, 0xfe, 0xc3, 0x28]), Buffer.from('"}')]),
  }), ({ lines }) => { assert.deepStrictEqual([lines[0].outcome, lines[0].event], ['silent', 'Stop']); });
  await atk('21', 'NUL byte inside the payload', () => ({
    stdin: Buffer.concat([Buffer.from('{"hook_event_name":"Stop","x":"a'), Buffer.from([0]), Buffer.from('b"}')]),
  }), outcome('bad_input'));
  await atk('22', 'nesting depth 1e6 under the cap', () => ({ stdin: '['.repeat(1000000) + ']'.repeat(1000000) }), outcome('bad_input'));
  await atk('23', 'one 1.9 MiB single-line payload', () => {
    const head = '{"hook_event_name":"Stop","pad":"';
    const pad = Math.floor(1.9 * MIB) - head.length - 2;
    return { stdin: head + 'a'.repeat(pad) + '"}' };
  }, ({ lines }) => { assert.deepStrictEqual([lines[0].outcome, lines[0].event], ['silent', 'Stop']); });
}

// ---------------------------------------------------------------- ATK-24..ATK-27 (special files)
async function specialFileRows() {
  await atk('24', 'transcript is a FIFO', (sc) => {
    const fifo = path.join(sc.root, 'pipe.jsonl');
    mkfifo(fifo);
    return { stdin: stopWith(fifo), cleanup: () => unlinkIfThere(fifo) };
  }, unknownSilent);
  await atk('25', 'transcript swapped to a FIFO after lstat (exit 0 within 1500 ms)', (sc) => {
    const file = mkTranscript(sc, 'swap.jsonl', 700000);
    const fifo = path.join(sc.root, 'swap.fifo');
    mkfifo(fifo);
    const spy = spyJob(sc, 'swap-fifo');
    spy.env.A1_CP_SWAP_FROM = fifo;
    spy.env.A1_CP_SWAP_TO = file;
    return Object.assign({ stdin: stopWith(file), cleanup: () => { unlinkIfThere(file); unlinkIfThere(fifo); } }, spy);
  }, ({ sc, r, lines }) => {
    assert.ok(readSpy(sc).some((e) => e.op === 'swap'), 'the swap did not happen: the race was not exercised');
    unknownSilent({ r, lines });
  });
  await atk('26', 'transcript /dev/zero', () => ({ stdin: stopWith('/dev/zero') }), unknownSilent);
  await atk('27', 'transcript /proc/self/fd/0 (a link to the stdin pipe)', () => ({ stdin: stopWith('/proc/self/fd/0') }), unknownSilent);
}

// ---------------------------------------------------------------- ATK-28..ATK-35 (transcript content and payload fields)
const rawAssistant = (usage) => ({ raw: '{"type":"assistant","isSidechain":false,"message":{"id":"x","usage":' + usage + '}}' });

async function contentRows() {
  await atk('28', 'truncated last line: the earlier record is used', (sc) => ({
    stdin: stopWith(mkTranscript(sc, 't.jsonl', 700000, [{ raw: '{"type":"assistant","message":{"usage":{"input_tokens":9', noNewline: true }])),
  }), ({ lines }) => { assert.deepStrictEqual([lines[0].bucket, lines[0].tokens], ['high', 700000]); });
  await atk('29', 'no usage record at all', (sc) => ({
    stdin: stopWith(mkTranscript(sc, 't.jsonl', null, [{ rec: rec.user('a') },
      { rec: { type: 'assistant', isSidechain: false, message: { id: 'n', role: 'assistant', content: [] } } }])),
  }), unknownSilent);
  await atk('30', 'negative, float and string usage fields only', (sc) => ({
    stdin: stopWith(mkTranscript(sc, 't.jsonl', null, [
      rawAssistant('{"input_tokens":-1,"cache_read_input_tokens":5}'), rawAssistant('{"input_tokens":1.5,"cache_creation_input_tokens":9}'),
      rawAssistant('{"input_tokens":"100","cache_read_input_tokens":5}')])),
  }), unknownSilent);
  await atk('31', 'Infinity-like and unsafe integers (1e400, 2^53 + 1)', (sc) => ({
    stdin: stopWith(mkTranscript(sc, 't.jsonl', null, [rawAssistant('{"input_tokens":1e400,"cache_read_input_tokens":5}'),
      rawAssistant('{"input_tokens":9007199254740993,"cache_read_input_tokens":5}')])),
  }), unknownSilent);
  await atk('31x', 'the largest safe integer sum is still one valid line', (sc) => ({
    stdin: stopWith(mkTranscript(sc, 't.jsonl', null, [rawAssistant('{"input_tokens":9007199254740991}')])),
  }), ({ lines }) => { assert.deepStrictEqual([lines[0].bucket, lines[0].tokens], ['high', 9007199254740991]); });
  await atk('32', 'duplicate ids with conflicting usage: the last line wins', (sc) => ({
    stdin: stopWith(mkTranscript(sc, 't.jsonl', null, [{ rec: rec.assistant({ id: 'dup', input: 700000 }) }, { rec: rec.assistant({ id: 'dup', input: 150000 }) }])),
  }), ({ r, lines }) => { assert.strictEqual(r.stdout, ''); assert.deepStrictEqual([lines[0].bucket, lines[0].tokens], ['ok', 150000]); });
  await atk('33', 'sidechain-only transcript', (sc) => ({
    stdin: stopWith(mkTranscript(sc, 't.jsonl', null, [{ rec: rec.assistant({ id: 's1', sidechain: true, input: 900000 }) }])),
  }), unknownSilent);
}

async function payloadFieldRows() {
  const windows = [{ name: '0', value: 0 }, { name: '-1', value: -1 }, { name: '1e15', value: 1e15 }, { name: '"1M"', value: '1M' }];
  await atkMany('34', 'payload window out of range is replaced by the inferred one', windows,
    (sc, w) => ({ stdin: payload({ transcript: mkTranscript(sc, 't.jsonl', 150000), window: w }) }),
    ({ lines }) => { assert.deepStrictEqual([lines[0].window, lines[0].window_source, lines[0].bucket], [200000, 'inferred', 'warn']); });
  const paths = [{ name: 'number', value: 5 }, { name: 'null', value: null }, { name: 'object', value: {} }, { name: 'array', value: [] },
    { name: 'true', value: true }, { name: 'relative', value: 'x.jsonl' }, { name: '100 KB long', value: '/' + 'a'.repeat(100000) },
    { name: 'NUL inside', value: '/tmp/x' + NUL + 'y' }];
  await atkMany('35', 'transcript_path is not a usable absolute path', paths, (sc, v) => ({ stdin: payload({ transcript: v, window: WINDOW_1M }) }), unknownSilent);
}

// ---------------------------------------------------------------- ATK-36..ATK-41 (environment and log)
async function envRows() {
  await atk('36', 'read-only HOME without A1_HOOK_LOG_DIR', (sc) => {
    fs.chmodSync(sc.home, 0o500);
    return { stdin: stopWith(mkTranscript(sc, 't.jsonl', WARN_TOKENS)), drop: ['A1_HOOK_LOG_DIR'], logDir: path.join(sc.home, '.a1-hooks'), cleanup: () => fs.chmodSync(sc.home, 0o700) };
  }, isWarn);
  await atk('37', 'HOME unset: nothing is written anywhere', (sc) => Object.assign(
    { stdin: stopWith(mkTranscript(sc, 't.jsonl', WARN_TOKENS)), drop: ['HOME', 'A1_HOOK_LOG_DIR'] }, spyJob(sc, 'record')), ({ sc, r, lines }) => {
    isWarn({ r });
    assert.deepStrictEqual(lines, []);
    assert.ok(readSpy(sc).some((e) => e.op === 'load'), 'the spy did not run');
    assert.deepStrictEqual(readSpy(sc).filter((e) => e.write === true), [], 'a write was attempted');
  });
  // Note (ATK-38, 39, 49c): logDir of these cases points at a folder that does not exist, so the generic "at most 1
  // log line" assert of atk() is trivially true here; each case asserts the non-writing itself.
  await atk('38', 'the log file is a symlink to a canary file', (sc) => {
    fs.mkdirSync(sc.logDir, { mode: 0o700 });
    fs.chmodSync(sc.logDir, 0o700);
    const target = path.join(sc.root, 'canary.txt');
    fs.writeFileSync(target, CANARY + '\n', { mode: 0o600 });
    fs.chmodSync(target, 0o600); // a private target of ours: only the link refusal (O_NOFOLLOW) protects it
    fs.symlinkSync(target, path.join(sc.logDir, 'hook-log.jsonl'));
    return { stdin: stopWith(mkTranscript(sc, 't.jsonl', WARN_TOKENS)), target, logDir: path.join(sc.root, 'no-such-log-dir') };
  }, ({ r, job }) => {
    isWarn({ r });
    assert.strictEqual(fs.readFileSync(job.target, 'utf8'), CANARY + '\n', 'the link target changed');
  });
  await atk('39', 'the log dir is a regular file', (sc) => {
    fs.writeFileSync(sc.logDir, 'keep');
    return { stdin: stopWith(mkTranscript(sc, 't.jsonl', WARN_TOKENS)), logDir: path.join(sc.root, 'elsewhere') };
  }, ({ sc, r }) => {
    isWarn({ r });
    assert.strictEqual(fs.readFileSync(sc.logDir, 'utf8'), 'keep');
  });
  await atk('40', 'ENOSPC on the log write', (sc) => Object.assign({ stdin: stopWith(mkTranscript(sc, 't.jsonl', WARN_TOKENS)) }, spyJob(sc, 'enospc')), ({ r, lines }) => {
    isWarn({ r });
    assert.deepStrictEqual(lines, []);
  });
}

function prefillTo(file, size) {
  const lineLen = 256;
  const base = { v: 1, ts: '2026-01-01T00:00:00.000Z', hook: '', event: 'Stop', outcome: 'silent', bucket: null, tokens: null, window: null, window_source: null, duration_ms: 1, error_class: null };
  const empty = JSON.stringify(base).length + 1;
  const count = Math.floor(size / lineLen);
  const lines = Array.from({ length: count }, (_, i) => {
    const len = i === count - 1 ? lineLen + (size - count * lineLen) : lineLen;
    return JSON.stringify(Object.assign({}, base, { hook: 'p'.repeat(len - empty) })) + '\n';
  });
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.chmodSync(path.dirname(file), 0o700);
  fs.writeFileSync(file, lines.join(''), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  assert.strictEqual(fs.statSync(file).size, size);
}

async function raceRow() {
  await t('ATK-41 rotation race: 20 parallel runs at the 1 MiB edge', async () => {
    const sc = scene('atk-41');
    prefillTo(path.join(sc.logDir, 'hook-log.jsonl'), MIB - 200);
    const runs = await Promise.all(Array.from({ length: 20 }, () => runProc({ entry: HOOK, stdin: STOP, env: sc.env })));
    runs.forEach((r) => { failOpen(r); assert.strictEqual(r.stdout, ''); assert.ok(r.ms < MAX_MS, 'took ' + r.ms + ' ms'); });
    assert.deepStrictEqual(fs.readdirSync(sc.logDir).sort(), ['hook-log.jsonl', 'hook-log.jsonl.1']);
    let hookLines = 0;
    for (const name of ['hook-log.jsonl', 'hook-log.jsonl.1']) {
      const lines = readLog(sc.logDir, name);
      assert.ok(lines.length > 0, name + ' is empty');
      lines.forEach((l) => validLogLine(l, /^(p+|context-pressure)$/));
      hookLines += lines.filter((l) => l.hook === 'context-pressure').length;
    }
    assert.ok(hookLines >= 1 && hookLines <= 20, 'context-pressure lines ' + hookLines);
  });
}

// ---------------------------------------------------------------- ATK-42..ATK-47 (output channel, signals, handlers)
async function outputRows() {
  const warn = (sc) => stopWith(mkTranscript(sc, 't.jsonl', WARN_TOKENS));
  await atk('42', 'EPIPE on stdout (reader closed before the write, warn bucket)', (sc) => ({ stdin: warn(sc), proc: { stdoutMode: 'reader-gone' } }));
  await atk('43', 'stdout closed (fd 1 closed, warn bucket)', (sc) => ({ stdin: warn(sc), proc: { stdoutMode: 'closed' } }));
  await atk('44', 'SIGPIPE delivered during the read', () => ({ stdin: STOP, proc: { keepStdinOpen: true, signalAfterMs: 300, signal: 'SIGPIPE', killAfterMs: 4000 } }));
  await atk('45', 'SIGTERM during the read', () => ({ stdin: STOP, proc: { keepStdinOpen: true, signalAfterMs: 300, signal: 'SIGTERM', killAfterMs: 4000 } }), ({ r }) => {
    assert.strictEqual(r.stdout, '');
  });
  await atk('46', 'exception path of the watchdog: held-open stdin and ENOSPC on every log write', (sc) => Object.assign(
    { stdin: '', proc: { keepStdinOpen: true, killAfterMs: 4000 } }, spyJob(sc, 'enospc')), ({ r, lines }) => {
    assert.strictEqual(r.stdout, '');
    assert.ok(r.ms <= MAX_MS);
    assert.deepStrictEqual(lines, []);
  });
  await atk('47', 'unhandled rejection floated by the handler (fixture float-reject)', () => ({ entry: FIXTURE, args: ['float-reject'], stdin: STOP }));
  await atk('47b', 'unhandled rejection floated while the hook waits for stdin (preload)', (sc) => Object.assign(
    { stdin: '', proc: { keepStdinOpen: true, killAfterMs: 4000 } }, spyJob(sc, 'float-reject')), ({ r, lines }) => {
    assert.strictEqual(r.stdout, '');
    assert.deepStrictEqual([lines[0].outcome, lines[0].error_class], ['error', 'other']);
    assert.ok(r.ms < 900, 'the rejection handler did not end the run (' + r.ms + ' ms)');
  });
}

// ---------------------------------------------------------------- ATK-48..ATK-50
async function disableRows() {
  const forms = [{ name: 'padded', value: ' context-pressure ' }, { name: 'list with trailing comma', value: 'a,context-pressure,' },
    { name: '100 KB value ending in the id', value: 'x,'.repeat(50000) + 'context-pressure' }];
  await atkMany('48', 'A1_HOOKS_DISABLED form disables the hook', forms,
    (sc, v) => ({ stdin: stopWith(mkTranscript(sc, 't.jsonl', WARN_TOKENS)), env: { A1_HOOKS_DISABLED: v } }),
    ({ r, lines }) => { assert.strictEqual(r.stdout, ''); assert.strictEqual(lines[0].outcome, 'disabled'); });
  await atk('48d', 'A1_HOOKS_DISABLED=context-pressure-x does not disable (runs normally)', (sc) => ({
    stdin: stopWith(mkTranscript(sc, 't.jsonl', WARN_TOKENS)), env: { A1_HOOKS_DISABLED: 'context-pressure-x' },
  }), ({ r, lines }) => { isWarn({ r }); assert.strictEqual(lines[0].outcome, 'advised'); });
}

async function logDirRows() {
  const relative = 'rel-log-dir-' + crypto.randomBytes(4).toString('hex');
  const home = (sc) => path.join(sc.home, '.a1-hooks');
  const forms = [{ name: 'relative', value: relative }, { name: 'empty', value: '' }];
  await atkMany('49', 'A1_HOOK_LOG_DIR not absolute: the log goes to $HOME/.a1-hooks', forms,
    (sc, v) => ({ stdin: stopWith(mkTranscript(sc, 't.jsonl', WARN_TOKENS)), env: { A1_HOOK_LOG_DIR: v }, logDir: home(sc) }),
    ({ r, lines }) => {
      isWarn({ r });
      assert.strictEqual(lines.length, 1);
      assert.ok(!fs.existsSync(path.join(process.cwd(), relative)), 'a relative dir was created in the cwd');
    });
  // logDir points at a folder that does not exist: the generic "at most 1 line" assert is trivially true (see ATK-38).
  await atk('49c','A1_HOOK_LOG_DIR=/dev/null: no log, exit 0', (sc) => ({
    stdin: stopWith(mkTranscript(sc, 't.jsonl', WARN_TOKENS)), env: { A1_HOOK_LOG_DIR: '/dev/null' }, logDir: path.join(sc.root, 'none'),
  }), ({ sc, r }) => {
    isWarn({ r });
    assert.ok(!fs.existsSync(path.join(sc.root, 'none')), 'a log dir was created');
    assert.ok(fs.statSync('/dev/null').isCharacterDevice(), '/dev/null is no longer a device');
  });
  await atk('50', 'hook_event_name is Stop plus the canary: logged as other, skipped', (sc) => ({
    stdin: payload({ event: 'Stop' + CANARY, transcript: mkTranscript(sc, 't.jsonl', WARN_TOKENS), window: WINDOW_1M }),
  }), ({ r, lines }) => {
    assert.strictEqual(r.stdout, '');
    assert.deepStrictEqual([lines[0].event, lines[0].outcome], ['other', 'skipped_event']);
    assert.ok(!JSON.stringify(lines).includes(CANARY) && !r.stderr.includes(CANARY));
  });
}

(async () => {
  await stdinRows();
  await transcriptRows();
  await handlerAndLogRows();
  await hostileStdinRows();
  await specialFileRows();
  await contentRows();
  await payloadFieldRows();
  await envRows();
  await raceRow();
  await outputRows();
  await disableRows();
  await logDirRows();
  summary();
})();
