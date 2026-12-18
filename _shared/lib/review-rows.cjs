'use strict';

// Pinned rows file of the review class sweep (spec 057, FR-002..FR-004): <root>/.a1/phases/<scope>/review-rows.jsonl.
//
// One JSON object per line, LF, keys in a fixed order, written ONLY as a whole file through tmp-and-rename. The sha256 of
// the content is pinned by the gate-log record of the call that wrote it (`rows_sha`), so a hand edit, a truncation, a
// swapped file or a removed log line is detected before anything is appended (`rows_untrusted`). The file is not a source
// of truth by itself: it is accepted only when its hash equals the pin of the last PIN record of the chain (a real round or
// sweep line of the gates in PIN_SOURCES, never another record that merely carries `rows_sha`), and an
// absent file equals an empty one (both hash to EMPTY_SHA). Crash window: the rows file is written before the log line
// (the facade appends it at process exit); a kill in between leaves k extra lines, reported as `stray_tail_lines: k`.
//
// Class slug rule: copied in the Review-Verlauf grammar (review-verlauf.cjs) on purpose, no import between the lanes.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeViaTmp } = require('./fs-safe.cjs');
const gateLog = require('./gate-log.cjs');

const ROWS_NAME = 'review-rows.jsonl';
const MAX_ROWS_BYTES = 2 * 1024 * 1024;
const RAW_CLASS_MAX = 80;
const SLUG_MAX = 40;
const SLUG_MIN = 2;
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const UNCLASSIFIED = 'unclassified';
const RESERVED_PARTS = Object.freeze(['reviewverlauf', 'a1verlauf']); // the Review-Verlauf renderer refuses these classes
const KEY_RE = /^[1-9][0-9]*\.[1-9][0-9]*$/;
const PRINTABLE_ASCII_RE = /^[\x20-\x7e]*$/;
const STRAY_SEARCH_MAX = 50;
const REVIEWERS = Object.freeze(['reinhard', 'samuel', 'reinhard+samuel']);
const SEVERITIES = Object.freeze(['B', 'M', 'm']);
const FINDING_KEYS = Object.freeze(['v', 't', 'round', 'key', 'reviewer', 'sev', 'class', 'caused']);
const SWEEP_KEYS = Object.freeze(['v', 't', 'round', 'key', 'fixed', 'instances', 'forms', 'tests']);

const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const EMPTY_SHA = sha256('');

class RowsError extends Error {
  /** @param {string} detail short enum-like word; @param {number} [strayTailLines] */
  constructor(detail, strayTailLines) {
    super(`rows_untrusted: ${detail}${strayTailLines === undefined ? '' : `; stray_tail_lines: ${strayTailLines}`}`);
    this.reason = 'rows_untrusted';
    this.usage = true; // exit 2 in the commands
    this.detail = detail;
    if (strayTailLines !== undefined) this.stray_tail_lines = strayTailLines;
  }
}

function rowsPath(root, scope) {
  return path.join(root, '.a1', 'phases', gateLog.validateScope(scope), ROWS_NAME);
}

/**
 * Slug of a free class string: lower case, runs of other ASCII characters become one `-`, cut to 40 characters, no
 * leading or trailing `-`, at least 2 characters. Non-ASCII (any character outside printable ASCII) and more than 80 raw
 * characters are refused; a missing or blank class is `class_missing`. The slug `unclassified` is the MINOR default
 * only (FR-012): for any `sev` other than `m` it is `class_invalid`. A final slug that contains `reviewverlauf` or
 * `a1verlauf` (letters and digits only) is `class_reserved` for every severity.
 * @param {*} raw @param {string} [sev] row severity `B`, `M` or `m`
 * @returns {{ok: true, slug: string} | {ok: false, reason: 'class_missing'|'class_invalid'|'class_reserved'}}
 */
function classSlug(raw, sev) {
  if (typeof raw !== 'string' || raw.trim() === '') return { ok: false, reason: 'class_missing' };
  if (raw.length > RAW_CLASS_MAX || !PRINTABLE_ASCII_RE.test(raw)) return { ok: false, reason: 'class_invalid' };
  const slug = raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, SLUG_MAX).replace(/-+$/, '');
  if (slug === UNCLASSIFIED && sev !== 'm') return { ok: false, reason: 'class_invalid' };
  if (slug.length < SLUG_MIN) return { ok: false, reason: 'class_invalid' };
  return isReserved(slug) ? { ok: false, reason: 'class_reserved' } : { ok: true, slug };
}

/** True when letters and digits of the slug (lower case, no `-`) contain a name the Review-Verlauf block reserves. */
const isReserved = (slug) => { const flat = slug.toLowerCase().replace(/[^a-z0-9]/g, ''); return RESERVED_PARTS.some((p) => flat.includes(p)); };

const isCount = (v) => Number.isInteger(v) && v >= 0;
const sameKeys = (row, keys) => Object.keys(row).join() === keys.join();

/** @returns {{ok: true} | {ok: false, reason: string}} */
function validateRow(row) {
  if (row === null || typeof row !== 'object' || Array.isArray(row)) return { ok: false, reason: 'not_an_object' };
  const common = row.v === 1 && Number.isInteger(row.round) && row.round >= 1 && typeof row.key === 'string' && KEY_RE.test(row.key) && row.key.split('.')[0] === String(row.round);
  if (row.t === 'finding') {
    const ok = common && sameKeys(row, FINDING_KEYS) && REVIEWERS.includes(row.reviewer) && SEVERITIES.includes(row.sev)
      && typeof row.class === 'string' && row.class.length >= SLUG_MIN && row.class.length <= SLUG_MAX && SLUG_RE.test(row.class)
      && (row.class !== UNCLASSIFIED || row.sev === 'm') && !isReserved(row.class) && typeof row.caused === 'boolean';
    return ok ? { ok: true } : { ok: false, reason: 'finding_row_invalid' };
  }
  if (row.t === 'sweep') {
    const ok = common && sameKeys(row, SWEEP_KEYS) && typeof row.fixed === 'boolean' && isCount(row.instances) && isCount(row.forms) && isCount(row.tests);
    return ok ? { ok: true } : { ok: false, reason: 'sweep_row_invalid' };
  }
  return { ok: false, reason: 'unknown_row_type' };
}

/** Raw text of the rows file: '' when absent. Throws RowsError for a link, a non-regular file, a size above the cap or a path that leaves the repo. */
function readText(root, scope) {
  const file = rowsPath(root, scope);
  let st = null;
  try { st = fs.lstatSync(file); } catch (e) { if (e.code !== 'ENOENT') throw new RowsError(`lstat_${e.code}`); }
  if (st && st.isSymbolicLink()) throw new RowsError('symlink');
  try { gateLog.assertContained(root, scope, file); } catch (_e) { throw new RowsError('path_outside_repo'); }
  if (st === null) return '';
  if (!st.isFile()) throw new RowsError('not_regular');
  if (st.size > MAX_ROWS_BYTES) throw new RowsError('too_large');
  let fd;
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0)); } catch (_e) { throw new RowsError('unreadable'); }
  try {
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.ino !== st.ino || fst.dev !== st.dev || fst.size > MAX_ROWS_BYTES) throw new RowsError('changed_while_reading');
    const buf = Buffer.alloc(fst.size);
    let n = 0;
    while (n < fst.size) {
      const got = fs.readSync(fd, buf, n, fst.size - n, n);
      if (got === 0) break;
      n += got;
    }
    if (n !== fst.size) throw new RowsError('short_read');
    return buf.toString('utf8');
  } catch (e) {
    if (e instanceof RowsError) throw e;
    throw new RowsError('unreadable');
  } finally {
    fs.closeSync(fd);
  }
}

/** Rows of a text: every line must be a valid row; LF only, a final LF. */
function parseRows(text) {
  if (text === '') return [];
  if (!text.endsWith('\n') || text.includes('\r')) throw new RowsError('bad_line_ending');
  const rows = [];
  for (const line of text.slice(0, -1).split('\n')) {
    let row;
    try { row = JSON.parse(line); } catch (_e) { throw new RowsError('row_not_json'); }
    if (!validateRow(row).ok || JSON.stringify(row) !== line) throw new RowsError('row_invalid');
    rows.push(row);
  }
  return rows;
}

/** @returns {{text: string, rows: object[], sha: string}} the file as it is on disk (not yet checked against a pin) */
function readRows(root, scope) {
  const text = readText(root, scope);
  return { text, rows: parseRows(text), sha: sha256(text) };
}

const okVerdictExit = (r) => (r.verdict === 'pass' && r.exit === 0) || (r.verdict === 'fail' && r.exit === 1);

/** A counted `--findings` round of the round gate: the fields a real round writes, not refused, not a decision. */
function isRoundPin(r) {
  return r.round_kind === 'pr' && Number.isInteger(r.round_blockers) && Number.isInteger(r.round_majors) && Number.isInteger(r.round_minors)
    && r.round_state !== 'refused' && typeof r.round_decision !== 'string';
}

const SWEEP_COUNT_KEYS = Object.freeze(['sweep_findings', 'sweep_instances', 'sweep_tests']);
const ROUND_ONLY_KEYS = Object.freeze(['round_blockers', 'round_majors', 'round_minors', 'round_size', 'round_decision', 'round_state']);

/**
 * A sweep line as `review sweep` writes it (review-sweep.cjs): kind pr, a sweep round of at least 1, the three integer counts,
 * a pass with exit 0, and none of the properties of a round or decision line. A line that misses one of them is not a pin.
 */
const isSweepPin = (r) => r.round_kind === 'pr' && Number.isInteger(r.sweep_round) && r.sweep_round >= 1
  && SWEEP_COUNT_KEYS.every((k) => Number.isInteger(r[k]) && r[k] >= 0)
  && r.verdict === 'pass' && r.exit === 0 && ROUND_ONLY_KEYS.every((k) => !(k in r));

// The accept-set of the pin (spec 057 T8, review round 1 SEC-1): gate id -> shape check. A `rows_sha` on any other record
// (another gate, an error line, a decision, a refused round, a plan round) is never a pin. Residual (T12): the chain is
// unkeyed, so an actor who rewrites it can also write a well-formed line of these gates; a forged round line is counted
// as a round, a forged sweep line is not.
const PIN_SOURCES = Object.freeze({ 'review-round-limit': isRoundPin, 'review-sweep': isSweepPin });
const PIN_GATES = Object.freeze(Object.keys(PIN_SOURCES));

/** True when the chain record may carry the rows pin. */
function isPinRecord(r) {
  if (r === null || typeof r !== 'object' || typeof r.rows_sha !== 'string') return false;
  const check = Object.prototype.hasOwnProperty.call(PIN_SOURCES, r.gate) ? PIN_SOURCES[r.gate] : null;
  return check !== null && okVerdictExit(r) && check(r);
}

/**
 * The pin: `rows_sha` of the LAST pin record (see PIN_SOURCES) of the chain; with none, the empty state.
 * @param {object[]} records verified gate-log records, oldest first
 * @param {string} sha sha256 of the file content (EMPTY_SHA for an absent file)
 * @returns {{ok: boolean, expected: string}}
 */
function verifyPin(records, sha) {
  let expected = EMPTY_SHA;
  for (const r of records) if (isPinRecord(r)) expected = r.rows_sha;
  return { ok: sha === expected, expected };
}

/** k when the file is the pinned content plus k trailing lines (k <= STRAY_SEARCH_MAX), else null. */
function strayTailLines(expected, text) {
  const lines = text === '' ? [] : text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  for (let k = 1; k <= Math.min(lines.length, STRAY_SEARCH_MAX); k++) {
    const head = lines.slice(0, lines.length - k);
    if (sha256(head.length === 0 ? '' : `${head.join('\n')}\n`) === expected) return k;
  }
  return null;
}

// The one reason for rows that no pin record of the chain covers. Two causes look the same from here (log deleted, or a crash
// before the first round line reached the log), and the repairs are opposite, so the fixed text names both. Exit 2.
const NO_PIN_TEXT = 'the rows file has content but no round or sweep line of the gate log pins it; log deleted: delete the rows to restart (or restore the gate log); crash on the first round: cut the stray rows from the file';

/** Error of the rows without a pin record: reason `rows_without_pin`, exit 2 in the commands, a fixed message (no file text). */
function noPinError() {
  return Object.assign(new Error(NO_PIN_TEXT), { reason: 'rows_without_pin', usage: true });
}

/**
 * Reads the file and checks it against the chain pin; throws RowsError (with `stray_tail_lines` for a crash-window tail).
 * A non-empty file with NO pin record in the chain (log deleted, no pin line, crash on the first round, counts-only rounds only)
 * is `rows_without_pin` for every caller: there is no pinned content to be a tail of.
 * @returns {{text: string, sha: string}}
 */
function assertPinned(root, scope, records) {
  const text = readText(root, scope);
  const sha = sha256(text);
  if (text !== '' && !records.some(isPinRecord)) throw noPinError();
  const pin = verifyPin(records, sha);
  if (!pin.ok) {
    // A tool writes whole files by rename, so a last line without LF is a hand edit, not a crash window.
    if (text !== '' && !text.endsWith('\n')) throw new RowsError('partial_tail');
    const k = strayTailLines(pin.expected, text);
    throw k === null ? new RowsError('unrecoverable') : new RowsError('stray_tail', k);
  }
  return { text, sha };
}

/**
 * Checks the file against the chain pin, then replaces it by tmp-and-rename with `newRows` added. Throws RowsError before
 * a single byte is written when the file is not what the chain pinned. Returns the new sha256 (the caller records it as
 * `rows_sha` on the gate line, after this write).
 * @param {string} root @param {string} scope @param {object[]} records verified chain records of the scope
 * @param {object[]} newRows rows in contract shape
 */
function appendRows(root, scope, records, newRows) {
  for (const row of newRows) {
    const v = validateRow(row);
    if (!v.ok) throw Object.assign(new Error(`row_invalid: ${v.reason}`), { reason: 'row_invalid', usage: true });
  }
  gateLog.assertHeldLockOwned(); // a hold above 30 s may have been stolen: no rename under a lock that is no longer ours
  const { text, sha } = assertPinned(root, scope, records);
  if (newRows.length === 0) return sha; // a clean round: the file is created only when there is a row to write
  const ctx = gateLog.gitContext(root);
  if (ctx) gateLog.ensureExcluded(ctx.commonDir);
  const next = text + newRows.map((r) => `${JSON.stringify(r)}\n`).join('');
  const file = rowsPath(root, scope);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeViaTmp(file, next);
  return sha256(next);
}

module.exports = { ROWS_NAME, EMPTY_SHA, PIN_GATES, RowsError, rowsPath, classSlug, validateRow, readRows, readText, parseRows, verifyPin, isPinRecord, assertPinned, appendRows, sha256, NO_PIN_TEXT };
