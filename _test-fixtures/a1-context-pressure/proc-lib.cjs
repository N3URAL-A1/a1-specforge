'use strict';
// Process helper and tiny test runner for the a1-context-pressure suite (spec 056).
//
//   const { runProc, readLog, t, skip, summary, scene } = require('./proc-lib.cjs');
//
// runProc starts the REAL entry as a child process (node), so exit code, stdout, stderr and timing are the
// ones Claude Code would see. Every child gets an explicit minimal environment: nothing leaks in from the caller.
// Test file only; never shipped.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { mkWork } = require('../lib/safe-tmp.cjs');

const DEFAULT_KILL_MS = 5000;
const CLOSE_READER_DELAY_MS = 250;

// stdout modes of the child: 'pipe' (default), 'closed' (fd 1 closed before exec), 'readonly' (fd 1 opened
// read-only, so every write fails with EBADF), 'reader-gone' (the reading end is closed before the child writes).
function stdoutShell(mode) {
  if (mode === 'closed') return 'exec "$@" 1>&-';
  if (mode === 'readonly') return 'exec "$@" 1</dev/null';
  return null;
}

function buildCommand(opts) {
  const nodeArgs = [];
  if (opts.preload) nodeArgs.push('--require', opts.preload);
  nodeArgs.push(opts.entry, ...(opts.args || []));
  const shell = stdoutShell(opts.stdoutMode);
  if (shell) return { cmd: 'bash', argv: ['-c', shell, '_', process.execPath, ...nodeArgs] };
  return { cmd: process.execPath, argv: nodeArgs };
}

function childEnv(extra) {
  return Object.assign({ PATH: process.env.PATH || '/usr/bin:/bin', LC_ALL: 'C' }, extra || {});
}

function feedStdin(child, opts, delayMs) {
  const data = opts.stdin === undefined ? null : opts.stdin;
  child.stdin.on('error', () => {});
  const send = () => {
    if (data !== null) child.stdin.write(data);
    if (!opts.keepStdinOpen) child.stdin.end();
  };
  if (delayMs > 0) setTimeout(send, delayMs); else send();
}

// runProc({ entry, args, stdin, keepStdinOpen, stdoutMode, env, preload, signalAfterMs, signal, killAfterMs })
//   -> Promise<{ code, signal, stdout, stderr, ms }>
function runProc(opts) {
  return new Promise((resolve) => {
    const { cmd, argv } = buildCommand(opts);
    const started = process.hrtime.bigint();
    const child = spawn(cmd, argv, { env: childEnv(opts.env), stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [];
    const err = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.stdout.on('error', () => {});
    child.stderr.on('error', () => {});
    const readerGone = opts.stdoutMode === 'reader-gone';
    if (readerGone) child.stdout.destroy();
    feedStdin(child, opts, readerGone ? CLOSE_READER_DELAY_MS : 0);
    const timers = [];
    if (opts.signalAfterMs !== undefined) {
      timers.push(setTimeout(() => child.kill(opts.signal || 'SIGTERM'), opts.signalAfterMs));
    }
    timers.push(setTimeout(() => child.kill('SIGKILL'), opts.killAfterMs || DEFAULT_KILL_MS));
    child.on('error', (e) => err.push(Buffer.from('spawn error ' + e.code)));
    child.on('close', (code, signal) => {
      timers.forEach(clearTimeout);
      try { child.stdin.destroy(); } catch (_) { /* already gone */ }
      const ms = Number((process.hrtime.bigint() - started) / 1000000n);
      resolve({
        code, signal, ms,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
      });
    });
  });
}

// readLog(dir) -> parsed lines of <dir>/hook-log.jsonl ([] when the file is missing)
function readLog(dir, name) {
  const file = path.join(dir, name || 'hook-log.jsonl');
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (_) { return []; }
  return text.split('\n').filter((l) => l !== '').map((l) => JSON.parse(l));
}

// scene(label) -> a fresh scratch tree with its own HOME and log dir; the child env that goes with it.
function scene(label) {
  const root = mkWork(label);
  const home = path.join(root, 'home');
  const logDir = path.join(root, 'log');
  fs.mkdirSync(home, { recursive: true });
  const env = { HOME: home, A1_HOOK_LOG_DIR: logDir };
  return { root, home, logDir, env };
}

let passed = 0;
let failed = 0;
let skipped = 0;

async function t(label, fn) {
  try {
    await fn();
    console.log('PASS  ' + label);
    passed += 1;
  } catch (e) {
    console.log('FAIL  ' + label);
    console.log('      ' + String((e && e.message) || e).split('\n').join('\n      ').slice(0, 1500));
    failed += 1;
  }
}

function skip(label, reason) {
  console.log('SKIP  ' + label + ' (' + reason + ')');
  skipped += 1;
}

function summary() {
  console.log('# ' + path.basename(process.argv[1]) + ': ' + passed + ' passed, ' + failed + ' failed, ' + skipped + ' skipped');
  process.exitCode = failed === 0 ? 0 : 1;
}

// expectFailOpen(r, stdout) - the contract every runtime case shares: exit 0, no signal, empty stderr, exact stdout.
function expectFailOpen(r, stdout) {
  assert.strictEqual(r.signal, null, 'killed by signal ' + r.signal + ' after ' + r.ms + ' ms');
  assert.strictEqual(r.code, 0, 'exit code ' + r.code);
  assert.strictEqual(r.stderr, '', 'stderr not empty: ' + r.stderr.slice(0, 200));
  assert.strictEqual(r.stdout, stdout, 'stdout ' + JSON.stringify(r.stdout.slice(0, 200)));
}

module.exports = { runProc, readLog, scene, t, skip, summary, expectFailOpen, assert };
