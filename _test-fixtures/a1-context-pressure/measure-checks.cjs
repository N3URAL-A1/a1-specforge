'use strict';
// measure-checks.cjs: transcript measurement and buckets (spec 056-context-pressure-gate, Wave 3, lane measure).
// Self-contained: run directly with `node measure-checks.cjs` inside the hull. Prints PASS/FAIL/SKIP lines.
// Every case calls the real exported functions of _shared/lib/context-pressure.cjs on transcripts generated at run time.
// Synthetic data only; scratch only below mkWork(); no network.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { mkWork } = require('../lib/safe-tmp.cjs');
const { writeTranscript, rec } = require('./gen-transcript.cjs');

const LIB_PATH = path.join(__dirname, '..', '..', '_shared', 'lib', 'context-pressure.cjs');
let LIB = null;
let LOAD_ERR = null;
try { LIB = require(LIB_PATH); } catch (e) { LOAD_ERR = e; }

const MIB = 1024 * 1024;
const REASONS = ['not_absolute', 'missing', 'not_regular_file', 'read_error', 'no_usage_in_window'];

const results = { pass: 0, fail: 0, skip: 0 };
function t(label, fn) {
  try { fn(); results.pass += 1; console.log('PASS  ' + label); } catch (e) {
    results.fail += 1;
    console.log('FAIL  ' + label + ': ' + String(e && e.message ? e.message : e).split('\n')[0]);
  }
}
function skip(label, why) { results.skip += 1; console.log('SKIP  ' + label + ' (' + why + ')'); }
function lib() { if (!LIB) throw new Error('module missing: ' + (LOAD_ERR ? LOAD_ERR.code : 'unknown')); return LIB; }
function eq(a, b, what) {
  const x = JSON.stringify(a);
  const y = JSON.stringify(b);
  if (x !== y) throw new Error((what || 'value') + ': got ' + x + ' want ' + y);
}

let work = null;
let seq = 0;
function dir() { if (!work) work = mkWork('measure'); return work; }
function mk(parts) {
  lib();
  seq += 1;
  const f = path.join(dir(), 't' + seq + '.jsonl');
  writeTranscript(f, parts);
  return f;
}
function A(spec) { return { rec: rec.assistant(spec) }; }
function read(parts) { return lib().latestUsage(mk(parts)); }
function expectTokens(parts, tokens, what) { eq(read(parts), { found: true, tokens }, what); }
function expectNone(parts, reason, what) { eq(read(parts), { found: false, reason }, what); }

// ---------------------------------------------------------------- FR-010 (reading rules)
t('MS-BASIC sum of the three fields of the last qualifying line', () => {
  expectTokens([A({ id: 'a', input: 1, cacheCreate: 20, cacheRead: 300, output: 9999 }), { rec: rec.user('x') }], 321);
});
t('MS-LAST-WINS duplicate message.id: the last line wins', () => {
  expectTokens([A({ id: 'dup', input: 10 }), A({ id: 'dup', input: 20 })], 20, 'adjacent');
  expectTokens([A({ id: 'dup', input: 10 }), A({ id: 'other', input: 5 }), A({ id: 'dup', input: 30 })], 30, 'apart');
  expectTokens([A({ id: 'x', input: 99 }), A({ id: 'dup', input: 10 }), { rec: rec.user('p') }, A({ id: 'dup', input: 11 })], 11, 'user between');
});
t('MS-SIDECHAIN a later sidechain record is skipped', () => {
  expectTokens([A({ input: 1000 }), A({ input: 900000, sidechain: true })], 1000);
});
t('MS-NONINT-SKIP a later record with a non-integer field is skipped', () => {
  const bad = [
    { input: 1.5 }, { input: '100' }, { input: -1 }, { cacheRead: 1.5 }, { cacheRead: '100' }, { cacheCreate: null },
    { cacheCreate: true }, { input: [] }, { input: {} },
  ];
  for (const b of bad) {
    // A valid companion field keeps the sum above 0, so only the non-integer rule can disqualify the line.
    const companion = 'input' in b ? { cacheRead: 5000 } : { input: 5000 };
    const usage = Object.assign({ output_tokens: 1 }, mapUsage(Object.assign({}, companion, b)));
    expectTokens([A({ input: 1000 }), A({ usage })], 1000, JSON.stringify(b));
  }
  expectTokens([A({ input: 1000 }), { raw: '{"type":"assistant","isSidechain":false,"message":{"usage":{"input_tokens":1e400,"cache_read_input_tokens":5000}}}' }], 1000, 'Infinity');
  expectTokens([A({ input: 1000 }), { raw: '{"type":"assistant","isSidechain":false,"message":{"usage":{"input_tokens":1e300,"cache_read_input_tokens":5000}}}' }], 1000, 'unsafe integer');
  expectTokens([A({ input: 1000 }), { raw: '{"type":"assistant","isSidechain":false,"message":{"usage":{"input_tokens":9007199254740991,"cache_read_input_tokens":9007199254740991}}}' }], 1000, 'sum overflow');
});
function mapUsage(b) {
  const o = {};
  if ('input' in b) o.input_tokens = b.input;
  if ('cacheCreate' in b) o.cache_creation_input_tokens = b.cacheCreate;
  if ('cacheRead' in b) o.cache_read_input_tokens = b.cacheRead;
  return o;
}
t('MS-MISSING-ZERO a missing field counts 0', () => {
  expectTokens([A({ usage: { cache_read_input_tokens: 42 } })], 42);
  expectTokens([A({ usage: { input_tokens: 7, output_tokens: 3 } })], 7);
});
t('MS-SYNTHETIC a later record with a usage sum of 0 is skipped', () => {
  expectTokens([A({ input: 1234 }), A({ id: 's', model: '<synthetic>', usage: { input_tokens: 0, output_tokens: 0 } })], 1234, 'zero fields');
  expectTokens([A({ input: 1234 }), A({ id: 's', usage: {} })], 1234, 'empty usage');
  expectNone([A({ usage: { input_tokens: 0 } })], 'no_usage_in_window', 'only zero');
});
t('MS-TYPE-FILTER only assistant records with a usage object qualify', () => {
  const u = { input_tokens: 500 };
  expectTokens([A({ input: 10 }), { rec: { type: 'user', isSidechain: false, message: { usage: u } } }], 10, 'user type');
  expectTokens([A({ input: 10 }), { rec: { type: 'assistant', message: { content: [] } } }], 10, 'no usage');
  expectTokens([A({ input: 10 }), { rec: { type: 'assistant', message: { usage: null } } }], 10, 'usage null');
  expectTokens([A({ input: 10 }), { rec: { type: 'assistant', message: 'x' } }], 10, 'message string');
  expectTokens([A({ input: 10 }), { raw: '[1,2,3]' }, { raw: '"text"' }, { raw: 'null' }, { raw: '7' }], 10, 'non-object json');
});
t('MS-GARBAGE garbage and a truncated last line are skipped', () => {
  expectTokens([A({ input: 60 }), { raw: 'not json at all' }, { raw: '{"type":"assistant","message":{"usage":{"input_tokens":9' , noNewline: true }], 60, 'truncated last');
  expectTokens([A({ input: 61 }), { raw: '{{{{' }, { raw: '' }, { raw: '   ' }], 61, 'blank and garbage');
  expectNone([{ raw: 'garbage one' }, { raw: '}{' }, { raw: '{"type":"assistant"' , noNewline: true }], 'no_usage_in_window', 'only garbage');
});
t('MS-NOUSAGE no usage record at all and an empty file', () => {
  expectNone([{ rec: rec.user('hi') }, { rec: rec.toolUse({ command: 'ls' }) }, { rec: rec.toolResult('out') }], 'no_usage_in_window');
  expectNone([], 'no_usage_in_window', 'empty file');
});
t('MS-CRLF a CRLF line ending still parses', () => {
  expectTokens([{ raw: JSON.stringify(rec.assistant({ input: 33 })) + '\r' }], 33);
});
t('MS-COMPACT usage stays at the last usage record across compact boundaries', () => {
  const L = lib();
  const base = [A({ id: 'big', input: 650000 }), { rec: rec.compactBoundary() }, { rec: rec.user('summary') }];
  const r1 = read(base);
  eq(L.classify({ tokens: r1.tokens, window: 1000000 }), 'high', 'before the next API call');
  const r2 = read(base.concat([A({ id: 'after', input: 90000 })]));
  eq(L.classify({ tokens: r2.tokens, window: 1000000 }), 'ok', 'after one later lower record');
});

// ---------------------------------------------------------------- FR-010 (window and chunk mechanics)
t('MS-CHUNK-SPAN a record spanning a chunk boundary is found', () => {
  const L = lib();
  const size = 3 * MIB;
  const line = JSON.stringify(rec.assistant({ id: 'span', input: 4242, text: 'y'.repeat(1500) })) + '\n';
  for (const k of [1, 2, 3]) {
    const start = size - k * L.CHUNK_BYTES - Math.floor(line.length / 2);
    expectTokens([{ padTo: start }, { raw: line.slice(0, -1) }, { padTo: size }], 4242, 'boundary ' + k);
  }
  const huge = JSON.stringify(rec.assistant({ id: 'span2', input: 777, text: 'z'.repeat(700 * 1024) })).length;
  expectTokens([{ padTo: size - huge - 1 - 200 }, A({ id: 'span2', input: 777, text: 'z'.repeat(700 * 1024) }), { padTo: size }], 777, 'line over two chunks');
});
t('MS-PARTIAL-FIRST the partial first line of the window is never parsed', () => {
  const L = lib();
  const size = L.MAX_TAIL_BYTES + 2 * MIB;
  const start = size - L.MAX_TAIL_BYTES;
  const inner = JSON.stringify(rec.assistant({ id: 'p', input: 777 }));
  expectNone([{ padTo: start - 7 }, { raw: 'GARBAGE' + inner }, { padTo: size }], 'no_usage_in_window', 'cut inside a line');
  expectTokens([{ padTo: start + 1000 }, { raw: inner }, { padTo: size }], 777, 'control: whole line inside the window');
});
t('MS-FIRST-LINE-AT-0 line 1 is parsed when the window starts at offset 0', () => {
  const L = lib();
  expectTokens([A({ id: 'first', input: 321 }), { padTo: 2 * MIB }], 321, 'small file');
  expectTokens([A({ id: 'first', input: 321 }), { padTo: L.MAX_TAIL_BYTES }], 321, 'exactly the window size');
  expectNone([A({ id: 'first', input: 321 }), { padTo: L.MAX_TAIL_BYTES + 1 }], 'no_usage_in_window', 'window starts at 1');
  expectTokens([{ raw: JSON.stringify(rec.assistant({ input: 5 })), noNewline: true }], 5, 'single line without LF');
});
t('MS-REASON-BEYOND the last record farther than 4 MiB from the end', () => {
  const L = lib();
  expectNone([{ padTo: 1000 }, A({ input: 9 }), { padTo: L.MAX_TAIL_BYTES + 5 * MIB }], 'no_usage_in_window');
});
t('MS-HUGE-LINE a final line over the window is no_usage_in_window, a 3.5 MB record is found', () => {
  expectNone([A({ input: 5 }), { padTo: 6 * MIB }, { hugeLine: 5 * MIB }], 'no_usage_in_window', '5 MiB final line');
  expectTokens([{ padTo: 5 * MIB }, A({ input: 8, text: 'q'.repeat(3.5 * MIB) })], 8, '3.5 MB record');
});

const BIG = 100 * MIB;
const BIG_BEFORE_END = 512 * 1024;
let bigFile = null;
let bigGenMs = 0;
function bigTranscript() {
  if (bigFile) return bigFile;
  lib();
  seq += 1;
  bigFile = path.join(dir(), 'big' + seq + '.jsonl');
  const r = writeTranscript(bigFile, [A({ id: 'old', input: 1 }), { padTo: BIG - BIG_BEFORE_END }, A({ id: 'target', input: 555000, cacheRead: 1 }), { padTo: BIG }]);
  bigGenMs = r.ms;
  return bigFile;
}
t('MS-512K a record 512 KB before the end of a 100 MB file is found, fast', () => {
  const L = lib();
  const f = bigTranscript();
  eq(fs.statSync(f).size, BIG, 'size');
  const times = [];
  for (let i = 0; i < 5; i += 1) {
    const t0 = Date.now();
    eq(L.latestUsage(f), { found: true, tokens: 555001 });
    times.push(Date.now() - t0);
  }
  if (Math.max.apply(null, times) > 1000) throw new Error('too slow: ' + times.join(','));
  console.log('INFO  MS-512K generation ' + bigGenMs + ' ms, read ms ' + times.join(','));
});
const MEMORY_PROBE = [
  "const L = require(process.argv[1]);",
  "const out = [L.latestUsage(process.argv[2]), L.latestUsage(process.argv[3]), L.latestUsage(process.argv[2])];",
  "console.log(JSON.stringify({ out, rssKiB: process.resourceUsage().maxRSS }));",
].join('\n');
const MEMORY_LIMIT_MIB = 128; // node itself takes 46 MiB; reading the whole 100 MB file would need more than 146
t('MS-MEMORY a fresh process stays bounded for a 100 MB transcript and 4 MB lines', () => {
  lib();
  const f = bigTranscript();
  const g = mk([A({ input: 4 }), { padTo: 20 * MIB }, { hugeLine: 4 * MIB - 2000 }, { hugeLine: 4 * MIB - 2000 }]);
  const text = execFileSync(process.execPath, ['-e', MEMORY_PROBE, LIB_PATH, f, g], { encoding: 'utf8', timeout: 20000 });
  const got = JSON.parse(text);
  eq(got.out, [{ found: true, tokens: 555001 }, { found: false, reason: 'no_usage_in_window' }, { found: true, tokens: 555001 }]);
  const peakMiB = got.rssKiB / 1024;
  if (peakMiB > MEMORY_LIMIT_MIB) throw new Error('peak RSS ' + Math.round(peakMiB) + ' MiB');
  console.log('INFO  MS-MEMORY child peak RSS ' + Math.round(peakMiB) + ' MiB (limit ' + MEMORY_LIMIT_MIB + ')');
});

// ---------------------------------------------------------------- FR-011 (reasons, never throws)
t('MS-REASON-NOT-ABSOLUTE relative path and every non-string', () => {
  const L = lib();
  const want = { found: false, reason: 'not_absolute' };
  const inputs = ['relative/x.jsonl', './x', '', 'x', 5, 0, NaN, null, undefined, {}, [], ['/abs'], true, () => '/abs', Symbol('s'), 10n, { toString: () => '/abs' }];
  for (const v of inputs) eq(L.latestUsage(v), want, String(typeof v));
});
t('MS-REASON-MISSING a missing file', () => {
  eq(lib().latestUsage(path.join(dir(), 'no', 'such.jsonl')), { found: false, reason: 'missing' });
  eq(lib().latestUsage(path.join(dir(), 'absent.jsonl')), { found: false, reason: 'missing' }, 'absent leaf');
});
t('MS-REASON-SYMLINK a symlink to a real transcript is refused', () => {
  const real = mk([A({ input: 5 })]);
  const link = path.join(dir(), 'link' + (seq += 1));
  fs.symlinkSync(real, link);
  eq(lib().latestUsage(link), { found: false, reason: 'not_regular_file' });
  const dl = path.join(dir(), 'dlink' + seq);
  fs.symlinkSync(path.join(dir(), 'nowhere'), dl);
  eq(lib().latestUsage(dl), { found: false, reason: 'not_regular_file' }, 'dangling link');
});
t('MS-REASON-DIR a directory', () => {
  const d = path.join(dir(), 'adir' + (seq += 1));
  fs.mkdirSync(d);
  eq(lib().latestUsage(d), { found: false, reason: 'not_regular_file' });
});
t('MS-REASON-FIFO a FIFO returns at once without blocking', () => {
  const p = path.join(dir(), 'fifo' + (seq += 1));
  execFileSync('mkfifo', [p]);
  try {
    const t0 = Date.now();
    eq(lib().latestUsage(p), { found: false, reason: 'not_regular_file' });
    if (Date.now() - t0 > 100) throw new Error('took ' + (Date.now() - t0) + ' ms');
  } finally {
    // The scratch cleaner opens every entry without O_NONBLOCK and would hang on a FIFO at exit: remove it here.
    fs.unlinkSync(p);
  }
});
t('MS-REASON-DEVICE /dev/zero and /dev/null', () => {
  const t0 = Date.now();
  eq(lib().latestUsage('/dev/zero'), { found: false, reason: 'not_regular_file' }, '/dev/zero');
  eq(lib().latestUsage('/dev/null'), { found: false, reason: 'not_regular_file' }, '/dev/null');
  if (Date.now() - t0 > 100) throw new Error('slow');
});
if (typeof process.getuid === 'function' && process.getuid() === 0) {
  skip('MS-REASON-MODE0000', 'root can read mode 0000');
} else {
  t('MS-REASON-MODE0000 a file with mode 0000 is read_error', () => {
    const f = mk([A({ input: 5 })]);
    fs.chmodSync(f, 0);
    eq(lib().latestUsage(f), { found: false, reason: 'read_error' });
  });
}
t('MS-REASON-NUL a path with a NUL byte gives a reason, not an exception', () => {
  const r = lib().latestUsage(path.join(dir(), 'a' + String.fromCharCode(0) + 'b'));
  if (r.found !== false || REASONS.indexOf(r.reason) < 0) throw new Error(JSON.stringify(r));
});
function lcg(seed) { let s = seed; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; }
t('MS-NEVER-THROWS 200 random inputs never throw and keep the result shape', () => {
  const L = lib();
  const rnd = lcg(56);
  const valid = mk([A({ input: 12 })]);
  const pool = [null, undefined, 0, -1, 1.5, NaN, Infinity, '', ' ', '/', '//', '/dev/zero', valid, dir(), '/proc/self/mem', true, {}, [], [valid], { length: 1 }];
  for (let i = 0; i < 200; i += 1) {
    let v;
    const k = Math.floor(rnd() * 5);
    if (k === 0) v = pool[Math.floor(rnd() * pool.length)];
    else if (k === 1) v = Array.from({ length: 1 + Math.floor(rnd() * 40) }, () => String.fromCharCode(Math.floor(rnd() * 128))).join('');
    else if (k === 2) v = '/' + Array.from({ length: 1 + Math.floor(rnd() * 30) }, () => String.fromCharCode(32 + Math.floor(rnd() * 90))).join('');
    else if (k === 3) v = path.join(dir(), String(Math.floor(rnd() * 1e9)));
    else v = valid + (rnd() < 0.5 ? '/x' : '');
    let r;
    try { r = L.latestUsage(v); } catch (e) { throw new Error('threw on input ' + i + ': ' + e.message); }
    const okShape = r && ((r.found === true && Number.isSafeInteger(r.tokens) && r.tokens >= 0) || (r.found === false && REASONS.indexOf(r.reason) >= 0));
    if (!okShape) throw new Error('bad shape for input ' + i + ': ' + JSON.stringify(r));
  }
});

// ---------------------------------------------------------------- FR-012 (window)
t('MS-WIN-PAYLOAD a payload window inside the range is used', () => {
  const L = lib();
  eq(L.resolveWindow({ context_window: { context_window_size: 1000000 } }, 5), { window: 1000000, source: 'payload' });
  eq(L.resolveWindow({ context_window: { context_window_size: 200000 } }, 900000), { window: 200000, source: 'payload' }, 'payload beats tokens');
});
t('MS-WIN-RANGE bounds 1000 and 10000000 are in, 999 and 10000001 are out', () => {
  const L = lib();
  eq(L.resolveWindow({ context_window: { context_window_size: 1000 } }, 5), { window: 1000, source: 'payload' }, '1000');
  eq(L.resolveWindow({ context_window: { context_window_size: 10000000 } }, 5), { window: 10000000, source: 'payload' }, '1e7');
  eq(L.resolveWindow({ context_window: { context_window_size: 999 } }, 5), { window: 200000, source: 'inferred' }, '999');
  eq(L.resolveWindow({ context_window: { context_window_size: 10000001 } }, 5), { window: 200000, source: 'inferred' }, '10000001');
});
t('MS-WIN-INFER everything else infers: 1M above 200000 tokens, else 200k', () => {
  const L = lib();
  const bad = [{}, null, undefined, 'x', 7, [], { context_window: null }, { context_window: 'big' }, { context_window: {} },
    { context_window: { context_window_size: '1000000' } }, { context_window: { context_window_size: 1.5 } }, { context_window: { context_window_size: null } },
    { context_window: { context_window_size: -5 } }, { context_window: { context_window_size: 0 } }, { context_window: { context_window_size: NaN } },
    { context_window: { context_window_size: Infinity } }, { context_window: { context_window_size: [1000000] } }, { context_window: { context_window_size: 1e15 } },
    { context_window: { context_window_size: true } }, { context_window: { context_window_size: {} } }];
  for (const p of bad) {
    eq(L.resolveWindow(p, 200000), { window: 200000, source: 'inferred' }, 'at 200000 ' + JSON.stringify(p));
    eq(L.resolveWindow(p, 200001), { window: 1000000, source: 'inferred' }, 'at 200001 ' + JSON.stringify(p));
  }
  for (const tk of [undefined, null, 'x', NaN, -1, 0]) eq(L.resolveWindow({}, tk), { window: 200000, source: 'inferred' }, 'tokens ' + String(tk));
  eq(L.resolveWindow({}, 5000000), { window: 1000000, source: 'inferred' }, 'large tokens');
});
t('MS-WIN-HOSTILE a throwing getter or a proxy never throws', () => {
  const L = lib();
  const evil = { get context_window() { throw new Error('boom'); } };
  eq(L.resolveWindow(evil, 5), { window: 200000, source: 'inferred' }, 'getter');
  const px = new Proxy({}, { get() { throw new Error('boom'); } });
  eq(L.resolveWindow(px, 5), { window: 200000, source: 'inferred' }, 'proxy');
});

// ---------------------------------------------------------------- FR-013 (buckets)
function bucketCases(window, rows) {
  for (const row of rows) eq(lib().classify({ tokens: row[0], window }), row[1], window + ' @ ' + row[0]);
}
t('MS-BOUND-200K 119999 ok, 120000 warn, 159999 warn, 160000 high', () => {
  bucketCases(200000, [[0, 'ok'], [119999, 'ok'], [120000, 'warn'], [159999, 'warn'], [160000, 'high'], [199999, 'high'], [300000, 'high']]);
});
t('MS-BOUND-1M 399999 ok, 400000 warn, 599999 warn, 600000 high', () => {
  bucketCases(1000000, [[399999, 'ok'], [400000, 'warn'], [599999, 'warn'], [600000, 'high'], [640000, 'high']]);
});
t('MS-CAP-2M the 400k and 600k caps hold for a 2M window', () => {
  bucketCases(2000000, [[399999, 'ok'], [400000, 'warn'], [599999, 'warn'], [600000, 'high']]);
  bucketCases(1e15, [[399999, 'ok'], [400000, 'warn'], [600000, 'high'], [Number.MAX_SAFE_INTEGER, 'high']]);
});
t('MS-ODD-WINDOW window 1001: 600 ok, 601 warn (exact integer arithmetic)', () => {
  bucketCases(1001, [[600, 'ok'], [601, 'warn'], [800, 'warn'], [801, 'high']]);
  bucketCases(1000, [[599, 'ok'], [600, 'warn'], [799, 'warn'], [800, 'high']]);
  bucketCases(3, [[1, 'ok'], [2, 'warn'], [3, 'high']]);
});
t('MS-UNKNOWN not found or invalid input gives unknown', () => {
  const L = lib();
  eq(L.classify({ found: false, reason: 'missing' }), 'unknown', 'found false');
  eq(L.classify({ found: false, tokens: 900000, window: 1000000 }), 'unknown', 'found false with tokens');
  for (const a of [undefined, null, 5, 'x', [], {}, { tokens: 5 }, { window: 200000 }]) eq(L.classify(a), 'unknown', JSON.stringify(a));
  for (const tk of [-1, 1.5, NaN, Infinity, '100', null, true, [], 1e300]) eq(L.classify({ tokens: tk, window: 200000 }), 'unknown', 'tokens ' + String(tk));
  for (const w of [0, -1, -200000, 1.5, NaN, Infinity, '200000', null, true, 1e300]) eq(L.classify({ tokens: 150000, window: w }), 'unknown', 'window ' + String(w));
});
t('MS-CONSTANTS thresholds are exported constants and classify reads no state', () => {
  const L = lib();
  eq([L.WARN_PCT, L.WARN_CAP, L.HIGH_PCT, L.HIGH_CAP, L.CHUNK_BYTES, L.MAX_TAIL_BYTES], [60, 400000, 80, 600000, 262144, 4194304]);
  const before = JSON.stringify(process.env);
  L.classify({ tokens: 130000, window: 200000 });
  eq(JSON.stringify(process.env), before, 'env untouched');
});

// ---------------------------------------------------------------- FR-015 text (formatMessage lives here)
const WARN_ADVICE = 'Finish the current a1 phase, then run /clear; the next phase reads STATUS/PLAN.';
const HIGH_ADVICE = 'Run /clear (or /compact) before the next a1 phase; the next phase reads STATUS/PLAN.';
t('MS-FORMAT the warn and high templates are exact', () => {
  const L = lib();
  eq(L.formatMessage({ bucket: 'warn', tokens: 640000, window: 1000000 }), 'a1 context-pressure: warn, 64% of 1M (640k tokens). ' + WARN_ADVICE);
  eq(L.formatMessage({ bucket: 'high', tokens: 650000, window: 1000000 }), 'a1 context-pressure: high, 65% of 1M (650k tokens). ' + HIGH_ADVICE);
  eq(L.formatMessage({ bucket: 'warn', tokens: 120000, window: 200000 }), 'a1 context-pressure: warn, 60% of 200k (120k tokens). ' + WARN_ADVICE);
  eq(L.formatMessage({ bucket: 'warn', tokens: 640499, window: 1000000 }), 'a1 context-pressure: warn, 64% of 1M (640k tokens). ' + WARN_ADVICE, 'k rounds down');
  eq(L.formatMessage({ bucket: 'warn', tokens: 640500, window: 1000000 }), 'a1 context-pressure: warn, 64% of 1M (641k tokens). ' + WARN_ADVICE, 'k rounds up');
  eq(L.formatMessage({ bucket: 'warn', tokens: 639999, window: 1000000 }), 'a1 context-pressure: warn, 63% of 1M (640k tokens). ' + WARN_ADVICE, 'percent floors');
  eq(L.formatMessage({ bucket: 'warn', tokens: 601, window: 1001 }), 'a1 context-pressure: warn, 60% of 1001 (1k tokens). ' + WARN_ADVICE, 'odd window label');
});
t('MS-FORMAT-CLAMP the percentage is clamped to 999', () => {
  const L = lib();
  const line = (pct, k) => 'a1 context-pressure: high, ' + pct + '% of 1M (' + k + 'k tokens). ' + HIGH_ADVICE;
  eq(L.formatMessage({ bucket: 'high', tokens: 9989999, window: 1000000 }), line(998, 9990), '998 stays');
  eq(L.formatMessage({ bucket: 'high', tokens: 9990000, window: 1000000 }), line(999, 9990), '999 stays');
  eq(L.formatMessage({ bucket: 'high', tokens: 10000000, window: 1000000 }), line(999, 10000), '1000 is clamped');
  eq(L.formatMessage({ bucket: 'high', tokens: 9007199254740991, window: 1000000 }), line(999, 9007199254741), 'largest token count');
});
t('MS-SWITCH a model switch: payload window 200000 with 300000 tokens is high at 150 percent', () => {
  const L = lib();
  const w = L.resolveWindow({ context_window: { context_window_size: 200000 } }, 300000);
  eq(L.classify({ tokens: 300000, window: w.window }), 'high');
  eq(L.formatMessage({ bucket: 'high', tokens: 300000, window: w.window }), 'a1 context-pressure: high, 150% of 200k (300k tokens). ' + HIGH_ADVICE);
});
t('MS-FORMAT-NONE only warn and high produce a line; the line is one short ASCII line', () => {
  const L = lib();
  for (const b of ['ok', 'unknown', 'evil', undefined, null, 5]) eq(L.formatMessage({ bucket: b, tokens: 640000, window: 1000000 }), null, String(b));
  for (const a of [undefined, null, 5, 'x', {}, { bucket: 'warn' }, { bucket: 'warn', tokens: -1, window: 1000 }, { bucket: 'warn', tokens: 5, window: 0 }, { bucket: 'high', tokens: 1.5, window: 10 }]) {
    eq(L.formatMessage(a), null, JSON.stringify(a));
  }
  const m = L.formatMessage({ bucket: 'high', tokens: 9007199254740991, window: 1000 });
  if (m !== null && (m.length > 300 || /[^\x20-\x7e]/.test(m))) throw new Error('bad line');
});

// ---------------------------------------------------------------- privacy and no-IO
t('MS-CANARY no transcript content, path or cwd in any result', () => {
  const L = lib();
  const canary = 'A1-CANARY-' + crypto.randomBytes(8).toString('hex');
  const d = path.join(dir(), canary);
  fs.mkdirSync(d);
  const f = path.join(d, canary + '.jsonl');
  writeTranscript(f, [{ rec: rec.user(canary) }, { rec: rec.toolUse({ command: canary }) }, { rec: rec.toolResult(canary) }, A({ input: 11, text: canary }), { raw: canary + ' garbage' }]);
  const seen = [];
  const cap = (s) => { seen.push(String(s)); return true; };
  const origOut = process.stdout.write;
  const origErr = process.stderr.write;
  const origLog = console.log;
  const origErrLog = console.error;
  process.stdout.write = cap;
  process.stderr.write = cap;
  console.log = (...a) => cap(a.join(' '));
  console.error = (...a) => cap(a.join(' '));
  let out;
  try {
    out = [L.latestUsage(f), L.latestUsage(path.join(d, canary + '.missing')), L.latestUsage(d), L.latestUsage(canary + '/rel.jsonl'), L.latestUsage(5),
      L.resolveWindow({ cwd: d, prompt: canary, context_window: { context_window_size: canary } }, 5), L.classify({ tokens: 1, window: canary }), L.formatMessage({ bucket: canary, tokens: 1, window: 2 })];
  } finally {
    process.stdout.write = origOut;
    process.stderr.write = origErr;
    console.log = origLog;
    console.error = origErrLog;
  }
  const blob = JSON.stringify(out);
  if (blob.indexOf('CANARY') >= 0) throw new Error('canary in a result');
  if (blob.indexOf(d) >= 0) throw new Error('path in a result');
  if (seen.length !== 0) throw new Error('the module wrote ' + seen.length + ' times to stdout/stderr');
  eq(out[0], { found: true, tokens: 11 }, 'found still works with the canary');
});
t('MS-NO-IO static scan: fs/path/os only, no output, no env, no network, no process spawn', () => {
  const src = fs.readFileSync(LIB_PATH, 'utf8');
  const reqs = [];
  const re = /require\s*\(([^)]*)\)/g;
  let m;
  while ((m = re.exec(src)) !== null) reqs.push(m[1].trim());
  const allowed = new Set(["'fs'", "'path'", "'os'", "'node:fs'", "'node:path'", "'node:os'"]);
  const badReq = reqs.filter((r) => !allowed.has(r));
  if (badReq.length) throw new Error('require: ' + badReq.join(','));
  const tokens = ['console.', 'process.stdout', 'process.stderr', 'process.env', 'child_process', 'fetch(', 'WebSocket', 'import(', 'eval(', 'new Function',
    'process.binding', 'process.dlopen', 'createRequire', 'writeSync', 'writeFile', 'appendFile', 'unlink', 'rm' + 'Sync', 'renameSync', 'mkdirSync', 'chmod', 'process.exit', 'setTimeout'];
  const hit = tokens.filter((x) => src.indexOf(x) >= 0);
  if (hit.length) throw new Error('forbidden token: ' + hit.join(','));
  if (/[^\x00-\x7f]/.test(src)) throw new Error('non-ASCII in the module');
  const lines = src.split('\n').length;
  if (lines >= 300) throw new Error('module has ' + lines + ' lines');
});
t('MS-OPEN-FLAGS the module opens with O_NOFOLLOW and O_NONBLOCK after lstat, then fstat', () => {
  const src = fs.readFileSync(LIB_PATH, 'utf8');
  for (const need of ['lstatSync', 'O_NOFOLLOW', 'O_NONBLOCK', 'fstatSync', 'closeSync']) {
    const n = src.split(need).length - 1;
    if (n < 1) throw new Error('missing ' + need);
  }
  if (src.indexOf('readFileSync') >= 0 || src.indexOf('createReadStream') >= 0) throw new Error('whole-file read');
});

console.log('measure-checks: ' + results.pass + ' passed, ' + results.fail + ' failed, ' + results.skip + ' skipped');
process.exitCode = results.fail === 0 ? 0 : 1;
