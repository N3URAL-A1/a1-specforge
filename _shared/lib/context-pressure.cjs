'use strict';
// context-pressure.cjs: transcript measurement and buckets for the context-pressure gate (spec 056, FR-010..FR-013).
//
//   latestUsage(path)            -> { found: true, tokens } | { found: false, reason }   never throws
//   resolveWindow(payload, tokens) -> { window, source: 'payload' | 'inferred' }          never throws
//   classify({ tokens, window }) -> 'ok' | 'warn' | 'high' | 'unknown'                    pure, never throws
//   formatMessage({ bucket, tokens, window }) -> one advisory line, or null               never throws
//
// Privacy: results and reasons are counters and enums only. No transcript content, path or cwd is ever returned,
// logged or written; the module has no output channel, reads no environment, and uses no network or process spawn.
// It requires only the node built-ins fs and path.
// Reading: lstat, then open with O_NOFOLLOW|O_NONBLOCK, then fstat (regular files only), then backward blocks of
// CHUNK_BYTES up to MAX_TAIL_BYTES from the end; memory stays below the window plus one block.

const fs = require('fs');
const path = require('path');

const WARN_PCT = 60;
const WARN_CAP = 400000;
const HIGH_PCT = 80;
const HIGH_CAP = 600000;
const CHUNK_BYTES = 256 * 1024;
const MAX_TAIL_BYTES = 4 * 1024 * 1024;
const MAX_PCT_SHOWN = 999;
const WINDOW_MIN = 1000;
const WINDOW_MAX = 10000000;
const WINDOW_SMALL = 200000;
const WINDOW_LARGE = 1000000;
const NEWLINE = 10;
const USAGE_FIELDS = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'];
const WARN_ADVICE = 'Finish the current a1 phase, then run /clear; the next phase reads STATUS/PLAN.';
const HIGH_ADVICE = 'Run /clear (or /compact) before the next a1 phase; the next phase reads STATUS/PLAN.';

function fail(reason) {
  return { found: false, reason };
}

// Sum of the three fields, or null when a present field is not a non-negative safe integer (a missing field counts 0).
function usageSum(usage) {
  if (usage === null || typeof usage !== 'object') return null;
  let sum = 0;
  for (const field of USAGE_FIELDS) {
    const v = usage[field];
    if (v === undefined) continue;
    if (!Number.isSafeInteger(v) || v < 0) return null;
    sum += v;
  }
  return Number.isSafeInteger(sum) ? sum : null;
}

// Tokens of one transcript line when it is a qualifying main-chain assistant record, else null.
// A record whose usage sums to 0 (a synthetic record) does not qualify.
function tokensOfLine(bytes) {
  if (bytes.length === 0) return null;
  let obj;
  try { obj = JSON.parse(bytes.toString('utf8')); } catch (_) { return null; }
  if (obj === null || typeof obj !== 'object' || obj.type !== 'assistant' || obj.isSidechain === true) return null;
  const msg = obj.message;
  if (msg === null || typeof msg !== 'object') return null;
  const sum = usageSum(msg.usage);
  return sum === null || sum === 0 ? null : sum;
}

// [start, end) of every line segment of buf, in file order. The last segment is the text after the last LF.
function lineBounds(buf) {
  const out = [];
  let start = 0;
  for (;;) {
    const nl = buf.indexOf(NEWLINE, start);
    if (nl < 0) { out.push([start, buf.length]); return out; }
    out.push([start, nl]);
    start = nl + 1;
  }
}

// Newest qualifying line of buf. keepFirst: the first segment is a whole line (the window reaches offset 0);
// otherwise it is a partial line: never parsed, handed back as the carry for the next older block.
function scanBuffer(buf, keepFirst) {
  const segs = lineBounds(buf);
  const firstWhole = keepFirst ? 0 : 1;
  for (let i = segs.length - 1; i >= firstWhole; i -= 1) {
    const tokens = tokensOfLine(buf.subarray(segs[i][0], segs[i][1]));
    if (tokens !== null) return { tokens, carry: null };
  }
  return { tokens: null, carry: keepFirst ? null : buf.subarray(0, segs[0][1]) };
}

function readFully(fd, buf, from) {
  let off = 0;
  while (off < buf.length) {
    const n = fs.readSync(fd, buf, off, buf.length - off, from + off);
    if (n === 0) throw new Error('short read');
    off += n;
  }
}

function readTail(fd, size) {
  const windowStart = Math.max(0, size - MAX_TAIL_BYTES);
  let pos = size;
  let carry = []; // the unfinished first line of the newer blocks, in file order
  while (pos > windowStart) {
    const from = Math.max(windowStart, pos - CHUNK_BYTES);
    const chunk = Buffer.allocUnsafe(pos - from);
    readFully(fd, chunk, from);
    pos = from;
    // A block without a line break (inside a long line) is only collected: each long line is joined once.
    if (from > 0 && chunk.indexOf(NEWLINE) < 0) { carry = [chunk].concat(carry); continue; }
    const res = scanBuffer(carry.length === 0 ? chunk : Buffer.concat([chunk].concat(carry)), from === 0);
    if (res.tokens !== null) return res.tokens;
    carry = res.carry === null ? [] : [res.carry];
  }
  return null;
}

function measureFile(p) {
  let st;
  try { st = fs.lstatSync(p); } catch (e) {
    return fail(e && (e.code === 'ENOENT' || e.code === 'ENOTDIR') ? 'missing' : 'read_error');
  }
  if (!st.isFile()) return fail('not_regular_file');
  let fd = null;
  try {
    fd = fs.openSync(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const fst = fs.fstatSync(fd);
    if (!fst.isFile()) return fail('not_regular_file');
    const tokens = readTail(fd, fst.size);
    return tokens === null ? fail('no_usage_in_window') : { found: true, tokens };
  } catch (_) {
    return fail('read_error');
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* nothing to report */ } }
  }
}

function latestUsage(transcriptPath) {
  try {
    if (typeof transcriptPath !== 'string' || !path.isAbsolute(transcriptPath)) return fail('not_absolute');
    return measureFile(transcriptPath);
  } catch (_) {
    return fail('read_error');
  }
}

function declaredWindow(payload) {
  try {
    const cw = payload === null || typeof payload !== 'object' ? undefined : payload.context_window;
    const size = cw === null || typeof cw !== 'object' ? undefined : cw.context_window_size;
    return Number.isInteger(size) && size >= WINDOW_MIN && size <= WINDOW_MAX ? size : null;
  } catch (_) {
    return null;
  }
}

function resolveWindow(payload, tokens) {
  const declared = declaredWindow(payload);
  if (declared !== null) return { window: declared, source: 'payload' };
  const large = Number.isSafeInteger(tokens) && tokens > WINDOW_SMALL;
  return { window: large ? WINDOW_LARGE : WINDOW_SMALL, source: 'inferred' };
}

// tokens >= min(window * pct / 100, cap), exact: the cap is tested first, so the product stays small.
function atLeast(tokens, window, pct, cap) {
  return tokens >= cap || tokens * 100 >= window * pct;
}

function validCounts(tokens, window) {
  return Number.isSafeInteger(tokens) && tokens >= 0 && Number.isSafeInteger(window) && window > 0;
}

function classify(input) {
  try {
    if (input === null || typeof input !== 'object' || input.found === false) return 'unknown';
    const tokens = input.tokens;
    const window = input.window;
    if (!validCounts(tokens, window)) return 'unknown';
    if (atLeast(tokens, window, HIGH_PCT, HIGH_CAP)) return 'high';
    if (atLeast(tokens, window, WARN_PCT, WARN_CAP)) return 'warn';
    return 'ok';
  } catch (_) {
    return 'unknown';
  }
}

function windowLabel(window) {
  if (window === WINDOW_SMALL) return '200k';
  if (window === WINDOW_LARGE) return '1M';
  return String(window);
}

function formatMessage(input) {
  try {
    if (input === null || typeof input !== 'object') return null;
    const bucket = input.bucket;
    const tokens = input.tokens;
    const window = input.window;
    const advice = bucket === 'warn' ? WARN_ADVICE : bucket === 'high' ? HIGH_ADVICE : null;
    if (advice === null || !validCounts(tokens, window)) return null;
    const pct = Math.min(Number(BigInt(tokens) * 100n / BigInt(window)), MAX_PCT_SHOWN);
    const k = Math.round(tokens / 1000);
    return 'a1 context-pressure: ' + bucket + ', ' + pct + '% of ' + windowLabel(window) + ' (' + k + 'k tokens). ' + advice;
  } catch (_) {
    return null;
  }
}

module.exports = Object.freeze({
  latestUsage, resolveWindow, classify, formatMessage,
  WARN_PCT, WARN_CAP, HIGH_PCT, HIGH_CAP, CHUNK_BYTES, MAX_TAIL_BYTES,
});
