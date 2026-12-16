'use strict';
// Fail-open runtime for Claude Code hooks (spec 056-context-pressure-gate). Use:
//   const { runHook } = require('../_shared/lib/hook-runtime.cjs');
//   runHook({ id: 'my-gate', handle: async (payload) => ({ systemMessage: 'one short line' }) });
// Contract: the process exits 0 on EVERY path. Stdout is empty or exactly one line {"systemMessage":"<text>"}
// (at most 300 characters); every other handler key is dropped, so no blocking key can be written. Stdin is read
// asynchronously under a byte cap; a watchdog and an elapsed check end overruns; A1_HOOKS_DISABLED ends the run
// before stdin is read. Counter log: at most one line per run, only the fixed LOG_KEYS with typed or enum values;
// no payload, transcript text, path, cwd, session id or error message is ever logged (errors become an
// ERROR_CLASSES value); every log failure is swallowed. Details: _shared/hook-runtime.md. Requires fs and path only.

const fs = require('fs');
const path = require('path');

const DEFAULT_BUDGET_MS = 1000;
const DEFAULT_MAX_INPUT_BYTES = 2 * 1024 * 1024;
const MAX_MESSAGE_CHARS = 300;
const STDOUT_FD = 1;
// Refused code units (inclusive ranges): C0, DEL and C1; zero-width and direction marks U+200B-U+200F; line and
// paragraph separators plus bidi embeddings and overrides U+2028-U+202E; bidi isolates U+2066-U+2069; BOM U+FEFF.
const REJECTED_RANGES = [[0, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x2028, 0x202e], [0x2066, 0x2069], [0xfeff, 0xfeff]];
const HIGH_SURROGATES = [0xd800, 0xdbff];
const LOW_SURROGATES = [0xdc00, 0xdfff];

const LOG_VERSION = 1;
const LOG_FILE_NAME = 'hook-log.jsonl';
const LOG_HOME_DIR = '.a1-hooks';
const LOG_ROTATE_BYTES = 1024 * 1024;
const LOG_MAX_LINE_BYTES = 4096;
const LOG_DIR_MODE = 0o700;
const LOG_FILE_MODE = 0o600;
const DIR_FORBIDDEN_BITS = 0o077;
const FILE_FORBIDDEN_BITS = 0o177;
const HOOK_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

const OUTCOMES = Object.freeze(['skipped_event', 'advised', 'silent', 'input_too_large', 'bad_input', 'timeout',
  'error', 'disabled']);
const ERROR_CLASSES = Object.freeze(['ENOENT', 'EACCES', 'EISDIR', 'ELOOP', 'EMFILE', 'json', 'range', 'other']);
const CODE_CLASSES = Object.freeze(['ENOENT', 'EACCES', 'EISDIR', 'ELOOP', 'EMFILE']);
const END_SIGNALS = Object.freeze(['SIGTERM', 'SIGPIPE', 'SIGHUP', 'SIGINT']);
const EVENTS = Object.freeze([
  'SessionStart', 'SessionEnd', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure',
  'PermissionRequest', 'Notification', 'Stop', 'SubagentStart', 'SubagentStop', 'PreCompact',
]);
const BUCKETS = Object.freeze(['ok', 'warn', 'high', 'unknown']);
const WINDOW_SOURCES = Object.freeze(['payload', 'inferred']);
const LOG_KEYS = Object.freeze(['v', 'ts', 'hook', 'event', 'outcome', 'bucket', 'tokens', 'window', 'window_source',
  'duration_ms', 'error_class']);

// errorClassOf(err) -> one value of ERROR_CLASSES, never the message. Guarded: a thrown value may throw again on access.
function errorClassOf(err) {
  try {
    if (err !== null && typeof err === 'object') {
      if (typeof err.code === 'string' && CODE_CLASSES.includes(err.code)) return err.code;
      if (err instanceof SyntaxError) return 'json';
      if (err instanceof RangeError) return 'range';
    }
  } catch (_) { /* a hostile value is no class */ }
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

const inRange = (c, [first, last]) => c >= first && c <= last;

// A rejected character is a control or invisible code of REJECTED_RANGES or an unpaired surrogate.
// Compared by code unit, so this file needs no escape sequences and no non-ASCII text.
function hasRejectedChar(text) {
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (REJECTED_RANGES.some((range) => inRange(c, range))) return true;
    if (inRange(c, HIGH_SURROGATES) && i + 1 < text.length && inRange(text.charCodeAt(i + 1), LOW_SURROGATES)) i += 1;
    else if (inRange(c, HIGH_SURROGATES) || inRange(c, LOW_SURROGATES)) return true;
  }
  return false;
}

function isValidMessage(text) {
  return typeof text === 'string' && text.length <= MAX_MESSAGE_CHARS && !hasRejectedChar(text);
}

// A1_HOOKS_DISABLED: comma list of hook ids; each item is trimmed and compared exactly (case-sensitive).
function isDisabled(id, env) {
  const raw = env.A1_HOOKS_DISABLED;
  return typeof raw === 'string' && raw.split(',').some((item) => item.trim() === id);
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

// `seen` is the one mutable holder of a run: it carries the event name out to the log line.
async function execute(config, seen) {
  if (isDisabled(config.id, process.env)) return { outcome: 'disabled' };
  const input = await readStdin(config.maxInputBytes);
  if (input.tooLarge) return { outcome: 'input_too_large' };
  const payload = parsePayload(input.text);
  if (payload === null) return { outcome: 'bad_input' };
  seen.event = payload.hook_event_name;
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

const asEnum = (list, value) => (typeof value === 'string' && list.includes(value) ? value : null);
const asNonNegInt = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);

// buildLogRecord(fields, date) -> the log object: exactly LOG_KEYS, every value typed or enum, a failing value is null.
function buildLogRecord(fields, date) {
  const f = isPlainObject(fields) ? fields : {};
  const m = isPlainObject(f.measure) ? f.measure : {};
  const values = {
    v: LOG_VERSION,
    ts: date.toISOString(),
    hook: typeof f.hook === 'string' && HOOK_ID_PATTERN.test(f.hook) ? f.hook : null,
    event: asEnum(EVENTS, f.event) || 'other',
    outcome: asEnum(OUTCOMES, f.outcome),
    bucket: asEnum(BUCKETS, m.bucket),
    tokens: asNonNegInt(m.tokens),
    window: positiveInt(m.window, null),
    window_source: asEnum(WINDOW_SOURCES, m.window_source),
    duration_ms: asNonNegInt(f.durationMs),
    error_class: asEnum(ERROR_CLASSES, f.errorClass),
  };
  return Object.fromEntries(LOG_KEYS.map((key) => [key, values[key]]));
}

// The log dir: A1_HOOK_LOG_DIR when absolute, else $HOME/.a1-hooks when HOME is absolute, else none.
// A1_HOOK_LOG=off disables the log. There is no passwd-home fallback: an unset HOME must not write anywhere.
function logDirOf(env) {
  if (env.A1_HOOK_LOG === 'off') return null;
  const override = env.A1_HOOK_LOG_DIR;
  if (typeof override === 'string' && path.isAbsolute(override)) return override;
  const home = env.HOME;
  if (typeof home === 'string' && path.isAbsolute(home)) return path.join(home, LOG_HOME_DIR);
  return null;
}

function lstatOrNull(target) {
  try {
    return fs.lstatSync(target);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

function ownedByUs(st) {
  return typeof process.getuid !== 'function' || st.uid === process.getuid();
}

function isPrivateFile(st) {
  return st.isFile() && st.nlink === 1 && (st.mode & FILE_FORBIDDEN_BITS) === 0 && ownedByUs(st);
}

// Creates the dir with 0700 when missing. An existing dir is never changed (no chmod): a symlink, a wider mode or a
// foreign owner means "do not write".
function usablePrivateDir(dir) {
  let st = lstatOrNull(dir);
  if (st === null) {
    fs.mkdirSync(dir, { mode: LOG_DIR_MODE });
    st = fs.lstatSync(dir);
  }
  return st.isDirectory() && (st.mode & DIR_FORBIDDEN_BITS) === 0 && ownedByUs(st);
}

// One rotation: a full log is renamed over <file>.1 (atomic; the old .1 is replaced, never deleted).
function rotateIfFull(file) {
  const st = lstatOrNull(file);
  if (st !== null && isPrivateFile(st) && st.size >= LOG_ROTATE_BYTES) fs.renameSync(file, file + '.1');
}

function closeQuietly(fd) { try { if (fd !== null) fs.closeSync(fd); } catch (_) { /* written or lost */ } }

// writeLogLine(fields, env) -> boolean. fields: { hook, event, outcome, errorClass, measure, durationMs }.
// Never throws: a failing filesystem, a refused dir or file, or a full disk only means no line.
function writeLogLine(fields, env) {
  let fd = null;
  try {
    const dir = logDirOf(isPlainObject(env) ? env : process.env);
    if (dir === null || !usablePrivateDir(dir)) return false;
    const file = path.join(dir, LOG_FILE_NAME);
    rotateIfFull(file);
    const line = JSON.stringify(buildLogRecord(fields, new Date())) + '\n';
    if (Buffer.byteLength(line) > LOG_MAX_LINE_BYTES) return false;
    const c = fs.constants;
    fd = fs.openSync(file, c.O_WRONLY | c.O_APPEND | c.O_CREAT | c.O_NOFOLLOW | c.O_NONBLOCK, LOG_FILE_MODE);
    if (!isPrivateFile(fs.fstatSync(fd))) return false;
    fs.writeSync(fd, line);
    return true;
  } catch (_) {
    return false;
  } finally {
    closeQuietly(fd);
  }
}

function exitZero() { try { process.exit(0); } catch (_) { /* the process is already ending */ } }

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
  const seen = { event: null };
  let done = false;
  let watchdog = null;

  const finish = (outcome) => {
    if (done) return;
    done = true;
    try { // whatever throws in here, the exit(0) below still runs
      clearTimeout(watchdog);
      if (typeof outcome.message === 'string') writeStdoutLine(outcome.message);
      writeLogLine({
        hook: config.id, event: seen.event, outcome: outcome.outcome, errorClass: outcome.errorClass,
        measure: outcome.measure, durationMs: nowMs() - config.startedAt,
      }, process.env);
    } finally {
      exitZero();
    }
  };
  const fail = (err) => finish({ outcome: 'error', errorClass: errorClassOf(err) });

  process.on('uncaughtException', fail);
  process.on('unhandledRejection', fail);
  END_SIGNALS.forEach((signal) => process.on(signal, () => finish({ outcome: 'error', errorClass: 'other' })));
  watchdog = setTimeout(() => finish({ outcome: 'timeout' }), config.budgetMs);
  execute(config, seen).then(finish, fail);
}

module.exports = { runHook, LOG_KEYS, OUTCOMES, ERROR_CLASSES, EVENTS, errorClassOf, writeLogLine };
