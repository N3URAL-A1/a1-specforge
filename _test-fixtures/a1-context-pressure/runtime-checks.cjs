'use strict';
// Wave 1 checks for _shared/lib/hook-runtime.cjs (spec 056, FR-001/002/003/005/019): every case starts the real
// fixture entry as a child process and asserts exit code, exact stdout and empty stderr.
//
//   node runtime-checks.cjs        (run by run-tests.sh; HOME and TMPDIR come from the runner)

const fs = require('fs');
const path = require('path');
const { runProc, scene, t, summary, expectFailOpen, assert } = require('./proc-lib.cjs');

const FIXTURE = path.join(__dirname, 'fixture-hook.cjs');
const RUNTIME = path.join(__dirname, '..', '..', '_shared', 'lib', 'hook-runtime.cjs');
const MIB = 1024 * 1024;
const STOP = '{"hook_event_name":"Stop"}';
const CALLED = '{"systemMessage":"called"}\n';
const BUDGET_MS = 1000;
const SLACK_MS = 500;
const scenes = [];

function run(mode, extra) {
  const sc = scene('rt');
  scenes.push(sc);
  return runProc(Object.assign({ entry: FIXTURE, args: [mode], env: sc.env, stdin: STOP }, extra || {}));
}

function sized(totalBytes) {
  const head = '{"hook_event_name":"Stop","pad":"';
  const tail = '"}';
  return head + 'a'.repeat(totalBytes - head.length - tail.length) + tail;
}

async function checkStdinCap() {
  await t('RT-CAP 3 MiB of stdin: handler not called, no stdout, exit 0', async () => {
    const r = await run('echo', { stdin: sized(3 * MIB) });
    expectFailOpen(r, '');
    assert.ok(r.ms < BUDGET_MS + SLACK_MS, 'took ' + r.ms + ' ms: the read did not stop at the cap');
  });
  await t('RT-CAP-EXACT exactly 2 MiB reaches the handler', async () => {
    const body = sized(2 * MIB);
    assert.strictEqual(Buffer.byteLength(body), 2 * MIB);
    expectFailOpen(await run('echo', { stdin: body }), CALLED);
  });
  await t('RT-CAP-PLUS1 2 MiB + 1 byte does not', async () => {
    expectFailOpen(await run('echo', { stdin: sized(2 * MIB + 1) }), '');
  });
}

async function checkBadInput() {
  const bad = [
    ['RT-BAD-EMPTY empty stdin', ''],
    ['RT-BAD-WHITESPACE only whitespace', ' \n\t '],
    ['RT-BAD-JSON truncated JSON', '{'],
    ['RT-BAD-JSON-TEXT text that is not JSON', 'hello'],
    ['RT-BAD-ARRAY array', '[1]'],
    ['RT-BAD-ARRAY-OBJ array holding a payload', '[{"hook_event_name":"Stop"}]'],
    ['RT-BAD-SCALAR string', '"x"'],
    ['RT-BAD-SCALAR-NUM number', '123'],
    ['RT-BAD-NULL null', 'null'],
    ['RT-BAD-EVENT missing event', '{}'],
    ['RT-BAD-EVENT-NUM event is a number', '{"hook_event_name":5}'],
    ['RT-BAD-EVENT-NULL event is null', '{"hook_event_name":null}'],
    ['RT-BAD-EVENT-OBJ event is an object', '{"hook_event_name":{}}'],
  ];
  for (const [label, stdin] of bad) {
    await t(label + ': handler not called, no stdout, exit 0', async () => {
      expectFailOpen(await run('echo', { stdin }), '');
    });
  }
}

async function checkTimeouts() {
  await t('RT-STDIN-OPEN stdin never closes: exit 0, empty stdout, within 1500 ms', async () => {
    const r = await run('echo', { stdin: undefined, keepStdinOpen: true, killAfterMs: 3000 });
    expectFailOpen(r, '');
    assert.ok(r.ms < 1500, 'took ' + r.ms + ' ms');
    assert.ok(r.ms >= 900, 'ended after ' + r.ms + ' ms: not the watchdog');
  });
  await t('RT-TIMEOUT-EXIT half a payload, stdin held open: exit code is 0', async () => {
    const r = await run('echo', { stdin: '{"hook_event_name":', keepStdinOpen: true, killAfterMs: 3000 });
    expectFailOpen(r, '');
    assert.ok(r.ms < 1500, 'took ' + r.ms + ' ms');
  });
  await t('RT-SYNC-OVERRUN a handler that spins 1500 ms: no stdout, exit 0 (elapsed check)', async () => {
    const r = await run('spin1500', { killAfterMs: 4000 });
    expectFailOpen(r, '');
    assert.ok(r.ms >= 1400, 'ended after ' + r.ms + ' ms: the handler did not run to its end');
  });
  await t('RT-NEVER a promise that never settles ends at the budget with exit 0', async () => {
    const r = await run('never', { killAfterMs: 3000 });
    expectFailOpen(r, '');
    assert.ok(r.ms < 1500, 'took ' + r.ms + ' ms');
  });
  await t('RT-SIGTERM SIGTERM while waiting for stdin: exit 0, empty stdout and stderr', async () => {
    const r = await run('echo', { stdin: undefined, keepStdinOpen: true, signalAfterMs: 300, killAfterMs: 3000 });
    expectFailOpen(r, '');
    assert.ok(r.ms < 900, 'took ' + r.ms + ' ms: the signal was not handled');
  });
}

async function checkHandlerFailures() {
  for (const mode of ['throw', 'reject', 'float-reject']) {
    await t('RT-' + mode.toUpperCase() + ' handler failure (' + mode + '): exit 0, nothing on stdout or stderr', async () => {
      const r = await run(mode);
      assert.strictEqual(r.code, 0);
      assert.strictEqual(r.stderr, '');
      assert.ok(r.stdout === '' || r.stdout === '{"systemMessage":"after-float"}\n', 'stdout ' + r.stdout);
      if (mode !== 'float-reject') assert.strictEqual(r.stdout, '');
    });
  }
}

async function checkOutput() {
  await t('RT-BLOCK-KEYS blocking keys are dropped: stdout is exactly {"systemMessage":"x"} + LF', async () => {
    expectFailOpen(await run('block-keys'), '{"systemMessage":"x"}\n');
  });
  await t('RT-ONLY-BLOCK a result with blocking keys only prints nothing', async () => {
    expectFailOpen(await run('only-block'), '');
  });
  await t('RT-SILENT an empty result prints nothing', async () => {
    expectFailOpen(await run('silent'), '');
  });
  await t('RT-EDGE-MSG a 300 char message is printed', async () => {
    expectFailOpen(await run('edge'), '{"systemMessage":"' + 'a'.repeat(300) + '"}\n');
  });
  await t('RT-LONG-MSG a 301 char message prints nothing', async () => {
    expectFailOpen(await run('long'), '');
  });
  await t('RT-NONSTRING a non-string message prints nothing', async () => {
    expectFailOpen(await run('nonstring'), '');
  });
  const codes = { LF: 0x0a, CR: 0x0d, NUL: 0x00, TAB: 0x09, ESC: 0x1b, DEL: 0x7f, C1: 0x85, LS: 0x2028, PS: 0x2029 };
  await t('RT-MULTILINE a message with a line break prints nothing', async () => {
    expectFailOpen(await run('multiline'), '');
  });
  for (const [name, code] of Object.entries(codes)) {
    await t('RT-MULTILINE-' + name + ' control character U+' + code.toString(16).padStart(4, '0') + ' prints nothing', async () => {
      expectFailOpen(await run('ctl:' + code.toString(16)), '');
    });
  }
}

async function checkStdoutFailures() {
  await t('RT-EPIPE the reader closed the pipe before the write: exit 0, stderr empty', async () => {
    const r = await run('block-keys', { stdoutMode: 'reader-gone' });
    assert.strictEqual(r.signal, null);
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.stderr, '');
  });
  await t('RT-STDOUT-CLOSED fd 1 is read-only (every write fails): exit 0, stderr empty', async () => {
    const r = await run('block-keys', { stdoutMode: 'readonly' });
    assert.strictEqual(r.signal, null);
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.stderr, '');
  });
  await t('RT-STDOUT-CLOSED-FD fd 1 closed before exec: exit 0, stderr empty', async () => {
    const r = await run('block-keys', { stdoutMode: 'closed' });
    assert.strictEqual(r.signal, null);
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.stderr, '');
  });
}

// The source without // comments: the scans look at code, not at the usage example in the header.
function runtimeSource() {
  return fs.readFileSync(RUNTIME, 'utf8').split('\n').map((l) => l.replace(/^\s*\/\/.*$/, '')).join('\n');
}

async function checkStatic() {
  await t('RT-NO-SYNC-STDIN the source holds no synchronous stdin read', async () => {
    const src = runtimeSource();
    assert.ok(!/readFileSync\(\s*0\b/.test(src), 'readFileSync on fd 0');
    assert.ok(!/readFileSync\(\s*['"]\/dev\/stdin/.test(src), 'readFileSync on /dev/stdin');
    assert.ok(!/readSync\(\s*0\b/.test(src), 'readSync on fd 0');
  });
  await t('RT-EXIT0-SCAN every exit is 0: no other process.exit argument, no exitCode other than 0, no kill/abort', async () => {
    const src = runtimeSource();
    const exits = [...src.matchAll(/process\.exit\(([^)]*)\)/g)].map((m) => m[1].trim());
    assert.ok(exits.length >= 1, 'no process.exit call found');
    assert.deepStrictEqual(exits.filter((a) => a !== '0'), []);
    const codes = [...src.matchAll(/exitCode\s*=\s*([^;\s]+)/g)].map((m) => m[1]);
    assert.deepStrictEqual(codes.filter((a) => a !== '0'), []);
    assert.ok(!/reallyExit|process\.abort|process\.kill\(/.test(src), 'a way around exit 0');
  });
  await t('RT-REQUIRES the runtime requires only fs, path, os', async () => {
    const mods = [...runtimeSource().matchAll(/require\(\s*(['"])([^'"]+)\1\s*\)/g)].map((m) => m[2].replace(/^node:/, ''));
    const allowed = new Set(['fs', 'path', 'os']);
    assert.deepStrictEqual(mods.filter((m) => !allowed.has(m)), []);
    assert.ok(!/require\(\s*[^'"\s]/.test(runtimeSource()), 'a require with a non-literal argument');
  });
}

async function checkNoHomeClaude() {
  await t('RT-NO-HOME-CLAUDE-CASES no case created a .claude dir in its scratch HOME', async () => {
    assert.ok(scenes.length > 10, 'only ' + scenes.length + ' scenes ran');
    const found = scenes.filter((s) => fs.existsSync(path.join(s.home, '.claude')));
    assert.strictEqual(found.length, 0);
  });
}

async function main() {
  await checkStdinCap();
  await checkBadInput();
  await checkTimeouts();
  await checkHandlerFailures();
  await checkOutput();
  await checkStdoutFailures();
  await checkStatic();
  await checkNoHomeClaude();
  summary();
}

main();
