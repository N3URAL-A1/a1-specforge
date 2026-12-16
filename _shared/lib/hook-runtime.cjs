'use strict';
// Fail-open runtime for Claude Code hooks (spec 056-context-pressure-gate, Wave 1 core).
//
//   const { runHook } = require('../_shared/lib/hook-runtime.cjs');
//   runHook({ id: 'my-gate', handle: async (payload) => ({ systemMessage: 'one short line' }) });
//
// The contract, in one place: the process exits 0 on EVERY path and never throws to its caller. Stdout is empty
// or exactly one line {"systemMessage":"<text>"} (one line, at most 300 characters); every other key a handler
// returns is dropped, so this module has no code path that can write a blocking key. Stdin is read
// asynchronously under a byte cap, a watchdog ends the run when the budget is spent (also when stdin never
// closes), and an elapsed check after the handler returns catches synchronous overruns the timer cannot preempt.
// No hook or transcript content is ever logged or printed: only counters and fixed enums leave this module.
//
// Requires only node built-ins (fs here; path and os arrive with the log writer). No network, no child process.

const fs = require('fs');

const DEFAULT_BUDGET_MS = 1000;
const DEFAULT_MAX_INPUT_BYTES = 2 * 1024 * 1024;
const MAX_MESSAGE_CHARS = 300;
const STDOUT_FD = 1;
const C1_FIRST = 0x7f;
const C1_LAST = 0x9f;
const LINE_SEPARATOR = 0x2028;
const PARAGRAPH_SEPARATOR = 0x2029;
const SPACE = 0x20;

const OUTCOMES = Object.freeze([
  'skipped_event', 'advised', 'silent', 'input_too_large', 'bad_input', 'timeout', 'error', 'disabled',
]);
const ERROR_CLASSES = Object.freeze(['ENOENT', 'EACCES', 'EISDIR', 'ELOOP', 'EMFILE', 'json', 'range', 'other']);
const CODE_CLASSES = Object.freeze(['ENOENT', 'EACCES', 'EISDIR', 'ELOOP', 'EMFILE']);
const END_SIGNALS = Object.freeze(['SIGTERM', 'SIGPIPE', 'SIGHUP', 'SIGINT']);

// errorClassOf(err) -> one value of ERROR_CLASSES. The error message is never part of the result.
function errorClassOf(err) {
  if (err !== null && typeof err === 'object') {
    if (typeof err.code === 'string' && CODE_CLASSES.includes(err.code)) return err.code;
    if (err instanceof SyntaxError) return 'json';
    if (err instanceof RangeError) return 'range';
  }
  return 'other';
}

function nowMs() {
  return Number(process.hrtime.bigint() / 1000000n);
}

function positiveInt(value, fallback) {
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// A control character is any C0 code (line breaks included), DEL, any C1 code, U+2028 and U+2029.
// Compared by code unit, so this file needs no escape sequences and no non-ASCII text.
function hasControlChar(text) {
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c < SPACE || (c >= C1_FIRST && c <= C1_LAST) || c === LINE_SEPARATOR || c === PARAGRAPH_SEPARATOR) return true;
  }
  return false;
}

function isValidMessage(text) {
  return typeof text === 'string' && text.length <= MAX_MESSAGE_CHARS && !hasControlChar(text);
}

// readStdin(maxBytes) -> Promise<{ text } | { tooLarge: true }>. Never blocks the event loop.
function readStdin(maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const settle = (value) => { if (!settled) { settled = true; resolve(value); } };
    const stdin = process.stdin;
    stdin.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        stdin.pause();
        settle({ tooLarge: true });
        return;
      }
      chunks.push(chunk);
    });
    const finishText = () => settle({ text: Buffer.concat(chunks).toString('utf8') });
    stdin.on('end', finishText);
    stdin.on('close', finishText);
    stdin.on('error', (err) => { if (!settled) { settled = true; reject(err); } });
  });
}

function parsePayload(text) {
  if (text.trim() === '') return null;
  let value;
  try {
    value = JSON.parse(text);
  } catch (_) {
    return null;
  }
  return isPlainObject(value) && typeof value.hook_event_name === 'string' ? value : null;
}

// Only these fields of a handler result are ever read; everything else is ignored and never written.
function outputOf(result) {
  if (!isPlainObject(result)) return { outcome: 'silent' };
  if (result.skipped === true) return { outcome: 'skipped_event' };
  const message = result.systemMessage;
  const measure = result.measure;
  if (message === undefined || message === '') return { outcome: 'silent', measure };
  if (!isValidMessage(message)) return { outcome: 'error', errorClass: 'range' };
  return { outcome: 'advised', message, measure };
}

async function execute(config) {
  const input = await readStdin(config.maxInputBytes);
  if (input.tooLarge) return { outcome: 'input_too_large' };
  const payload = parsePayload(input.text);
  if (payload === null) return { outcome: 'bad_input' };
  const result = await config.handle(payload);
  if (nowMs() - config.startedAt > config.budgetMs) return { outcome: 'timeout' };
  return outputOf(result);
}

function writeStdoutLine(message) {
  try {
    fs.writeSync(STDOUT_FD, JSON.stringify({ systemMessage: message }) + '\n');
  } catch (_) {
    // EPIPE, EAGAIN, EBADF: the reader is gone or busy. The advice is lost, the exit code stays 0.
  }
}

// Replaced by the counter log writer in Wave 2. Receives counters and enums only.
function writeLog(_fields) {}

function exitZero() {
  try {
    process.exit(0);
  } catch (_) {
    // nothing left to do: the process is already ending
  }
}

// runHook({ id, handle, budgetMs = 1000, maxInputBytes = 2 MiB }): see the header for the contract.
function runHook(options) {
  const opts = isPlainObject(options) ? options : {};
  const config = {
    id: typeof opts.id === 'string' ? opts.id : 'unknown',
    handle: typeof opts.handle === 'function' ? opts.handle : () => ({}),
    budgetMs: positiveInt(opts.budgetMs, DEFAULT_BUDGET_MS),
    maxInputBytes: positiveInt(opts.maxInputBytes, DEFAULT_MAX_INPUT_BYTES),
    startedAt: nowMs(),
  };
  let done = false;
  let watchdog = null;

  const finish = (outcome) => {
    if (done) return;
    done = true;
    clearTimeout(watchdog);
    if (typeof outcome.message === 'string') writeStdoutLine(outcome.message);
    writeLog({ hook: config.id, outcome: outcome.outcome, errorClass: outcome.errorClass, measure: outcome.measure, durationMs: nowMs() - config.startedAt });
    exitZero();
  };
  const fail = (err) => finish({ outcome: 'error', errorClass: errorClassOf(err) });

  process.on('uncaughtException', fail);
  process.on('unhandledRejection', fail);
  END_SIGNALS.forEach((signal) => process.on(signal, () => finish({ outcome: 'error', errorClass: 'other' })));
  watchdog = setTimeout(() => finish({ outcome: 'timeout' }), config.budgetMs);
  execute(config).then(finish, fail);
}

module.exports = { runHook, OUTCOMES, ERROR_CLASSES, errorClassOf };
