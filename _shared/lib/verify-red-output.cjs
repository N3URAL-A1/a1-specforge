'use strict';
// A red command keeps the masked end of its stdout and stderr in the verify record (bug verify-red-output-discarded).
// Never for a green command. Masking: intent-redact patterns plus the exact values of secret-named variables of the command env.
// ANSI sequences are removed before masking. Named limit: a token split by a real newline (or across stdout and stderr) is not matched.
const fs = require('node:fs');
const redactLib = require('./intent-redact.cjs');

const TAIL_READ_BYTES = 64 * 1024;
const TAIL_MAX_LINES = 60;
const TAIL_MAX_BYTES = 6 * 1024;
const SECRET_NAME_RE = /(KEY|TOKEN|SECRET|PASS|PWD|CRED|AUTH|COOKIE|SESSION)/i;
const NOT_SECRET_NAMES = new Set(['PWD', 'OLDPWD', 'SSH_AUTH_SOCK', 'XAUTHORITY']); // path variables that only match the name pattern
const SECRET_MIN_LEN = 8;
const FAIL_SCAN_BYTES = 4 * 1024 * 1024;
const FAIL_MAX_LINES = 40;
const FAIL_MAX_BYTES = 4 * 1024;
const REPORT_TAIL_LINES = 10;
const REPORT_TAIL_BYTES = 2 * 1024;
// OSC, CSI and short ESC sequences.
const ANSI_RE = /\x1B(?:\][^\x07\x1B\n]*(?:\x07|\x1B\\)|\[[0-?]*[ -\/]*[@-~]|[ -\/]*[0-~])/g;
// Control characters but newline and tab, DEL, C1, bidi controls and the Unicode line separators: a report shows '?' for them.
const UNPRINTABLE_RE = /[\u{0}-\u{8}\u{B}-\u{1F}\u{7F}-\u{9F}\u{61C}\u{200E}\u{200F}\u{2028}\u{2029}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu;
const FAIL_LINE_RE = /(^|[\s[(])(FAIL|FAILED|not ok|ERROR|Error)\b/;
const NO_FOLLOW = fs.constants.O_NOFOLLOW || 0;
const NON_BLOCK = fs.constants.O_NONBLOCK || 0;

// A sequence ending in a word character hid the token boundary behind it, so it simply goes; any other one was a boundary and leaves a space.
const stripAnsi = (text) => text.replace(ANSI_RE, (seq) => (/[A-Za-z0-9_]$/.test(seq) ? '' : ' '));
const printable = (text) => text.replace(UNPRINTABLE_RE, '?');
/** A secret as it can appear in the filtered text: as given, with LF line ends, and without ANSI sequences. */
const spellings = (v) => {
  const lf = v.replace(/\r\n/g, '\n');
  return [v, lf, stripAnsi(lf)].filter((x) => x.length >= SECRET_MIN_LEN);
};

/** Exact-value masks for the secret-named variables of the env the command received. */
function envSecrets(env) {
  const values = Object.entries(env || {}).filter(([k, v]) => SECRET_NAME_RE.test(k) && !NOT_SECRET_NAMES.has(k) && typeof v === 'string' && v.length >= SECRET_MIN_LEN).map(([, v]) => v);
  return redactLib.knownSecrets({}, values.flatMap(spellings));
}

/**
 * The masked end of one capture file of a red command: last 64 KiB read, secrets masked before any cut, last 60 lines, last 6 KiB.
 * Returns {text, cut}; text is '' for a missing, empty, non-regular or unreadable file. Never throws: a red verdict must not turn into a tool error here.
 */
function redTail(file, secrets) {
  let fd = null;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | NO_FOLLOW | NON_BLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return { text: '', cut: false };
    const len = Math.min(st.size, TAIL_READ_BYTES);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    const masked = redactLib.filterOutput({ text: stripAnsi(buf.toString('utf8')), cut: st.size > len }, secrets);
    const lines = redactLib.tailLines(masked, TAIL_MAX_LINES);
    const joined = lines.join('\n');
    const b = Buffer.from(joined, 'utf8');
    const byteCut = b.length > TAIL_MAX_BYTES;
    const text = byteCut ? b.subarray(b.length - TAIL_MAX_BYTES).toString('utf8').replace(/^\uFFFD+/, '') : joined;
    return { text, cut: st.size > len || (masked === '' ? 0 : masked.replace(/\n$/, '').split('\n').length) > lines.length || byteCut };
  } catch (_e) { return { text: '', cut: false }; } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch (_e) { /* nothing to keep */ } }
  }
}

/**
 * The failure lines of one capture file (limits per stream): the first 40 lines (4 KiB) of the first 4 MiB that name a failure (FAIL, FAILED, not ok, ERROR, Error),
 * masked. A tail of 60 lines misses them when the suite prints more after the failing check. '' for a missing, non-regular or unreadable file.
 */
function failLines(file, secrets) {
  let fd = null;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | NO_FOLLOW | NON_BLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return '';
    const len = Math.min(st.size, FAIL_SCAN_BYTES);
    const buf = Buffer.alloc(len);
    const n = fs.readSync(fd, buf, 0, len, 0);
    let text = buf.subarray(0, n).toString('utf8');
    if (st.size > len) text = text.slice(0, Math.max(0, text.lastIndexOf('\n'))); // drop the partial last line: a secret cut by the scan bound must not show its start
    const masked = redactLib.filterOutput({ text: stripAnsi(text), cut: false }, secrets); // mask the whole text before any filter or cut
    const hits = masked.split('\n').filter((l) => FAIL_LINE_RE.test(l)).slice(0, FAIL_MAX_LINES).map((l) => l.slice(0, 300));
    if (hits.length === 0) return '';
    return Buffer.from(hits.join('\n'), 'utf8').subarray(0, FAIL_MAX_BYTES).toString('utf8').replace(/\uFFFD+$/, '');
  } catch (_e) { return ''; } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch (_e) { /* nothing to keep */ } }
  }
}

/** output_tail for a red result (nonzero exit, timeout or signal); {} for a green one or when both streams are empty. */
function redOutput(r, stdoutFile, errFile, env) {
  const red = r.timedOut === true || (typeof r.status === 'number' && r.status !== 0) || (r.signal !== null && r.signal !== undefined);
  if (!red) return {};
  const secrets = envSecrets(env);
  const out = redTail(stdoutFile, secrets);
  const err = errFile ? redTail(errFile, secrets) : { text: '', cut: false };
  if (out.text === '' && err.text === '') return {};
  const fails = [failLines(stdoutFile, secrets), errFile ? failLines(errFile, secrets) : ''].filter((x) => x !== '').join('\n');
  const joined = redactLib.redact(fails, secrets); // a key on one stream and its value on the other match only after the join
  return { output_tail: { stdout: out.text, stderr: err.text, cut: out.cut || err.cut, ...(joined === '' ? {} : { fail_lines: joined }) } };
}

/**
 * What a report shows of a kept (already masked) output_tail: its fail_lines (source "named"), else the last 10 lines of each stream,
 * 2 KiB in all, the end kept (source "tail": plain output, not a named failure). Unprintable characters become '?'.
 * {} without a tail, so a record that kept no output gets no new key.
 */
function redNames(tail) {
  if (!tail) return {};
  if (tail.fail_lines) return { fail_lines: printable(tail.fail_lines), fail_lines_source: 'named' };
  const last = [tail.stdout, tail.stderr].filter((t) => t).map((t) => t.replace(/\n+$/, '').split('\n').slice(-REPORT_TAIL_LINES).join('\n')).join('\n');
  if (last === '') return {};
  const text = Buffer.from(printable(redactLib.redact(last)), 'utf8').subarray(-REPORT_TAIL_BYTES).toString('utf8').replace(/^\u{FFFD}+/u, '');
  return { fail_lines: text, fail_lines_source: 'tail' };
}

module.exports = { redOutput, redTail, failLines, envSecrets, redNames };
