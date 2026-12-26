'use strict';

// bug-report-file: the rules about ONE fix report file, shared by `pr merge-check --bug` (pr-bug-report.cjs) and the host helper of the hull
// (_shared/bin/outer-bug-report.cjs, spec 065 FR-027).
//   isFixReportText, walk, keyOf, GONE  moved here unchanged from pr-bug-report.cjs (spec 065 wave 1)
//   readReport                          new: one open without following links, judged by fstat, read from the same descriptor
//   walkBelow                           new: walk a root AND the full path of a file below it against the keys of a repository
//   buildExtract                        new (wave 2): the ids of a report and nothing else, for the hull (FR-029)

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { joinFoldedScalar } = require('./io-scalar.cjs');
const { parseFrontmatter } = require('./io-frontmatter.cjs');

const BUG_REPORT_TYPE = 'bug-report';
const NONEMPTY = (v) => typeof v === 'string' && v.trim() !== '';
const MAX_REPORT_BYTES = 256 * 1024;
const OPEN_FLAGS = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;

/**
 * SEC-6: only a real a1-fix report counts: frontmatter type bug-report with bug_slug and status. Read with the FLAT
 * parser: fix reports live in the vault, where basic-memory re-dumps them with PyYAML (folded scalars, unindented
 * lists) - valid YAML that the strict nested parser (docs/product/ contract, F-017) rejects. The three keys checked
 * here are plain scalars, so the flat parser is sufficient.
 */
function isFixReportText(text) {
  if (typeof text !== 'string' || !text.startsWith('---')) return false;
  let fm = null;
  try { fm = parseFrontmatter(text).fm; } catch (_e) { return false; }
  return !!fm && fm.type === BUG_REPORT_TYPE && NONEMPTY(fm.bug_slug) && NONEMPTY(fm.status);
}

const keyOf = (st) => `${st.dev}:${st.ino}`;
const GONE = Object.freeze(['ENOENT', 'ENOTDIR']);
const MAX_LINK_HOPS = 40;

/**
 * Walks `p` component by component and follows every link itself, so each directory on the way is checked, not only
 * the final real path: a link inside the repository that points outside again is still the branch's choice.
 * Returns { place: 'inside' } | { place: 'outside', real } (real null: nothing there) | { place: 'unknown', cause }.
 * Directories are compared by device and inode: another spelling, or a bind mount of a repository root, is still the
 * repository. A bind mount of a folder BELOW a root is not recognised.
 */
function walk(p, keys) {
  const full = path.resolve(p);
  let cur = path.parse(full).root;
  const todo = full.slice(cur.length).split(path.sep);
  let hops = 0;
  try {
    while (todo.length > 0) {
      const name = todo.shift();
      if (name === '' || name === '.') continue;
      const next = path.join(cur, name); // cur holds no link, so '..' is its parent
      const st = fs.lstatSync(next, { bigint: true });
      if (st.isSymbolicLink()) {
        hops += 1;
        if (hops > MAX_LINK_HOPS) return { place: 'unknown', cause: `more than ${MAX_LINK_HOPS} links in ${full}` };
        const target = fs.readlinkSync(next);
        if (path.isAbsolute(target)) cur = path.parse(target).root;
        todo.unshift(...target.split(path.sep));
        continue;
      }
      if (keys.has(keyOf(st))) return { place: 'inside' };
      cur = next;
    }
  } catch (e) {
    return GONE.includes(e.code) ? { place: 'outside', real: null } : { place: 'unknown', cause: `${full}: ${e.code}` };
  }
  return { place: 'outside', real: cur };
}

/**
 * Containment on the FULL path, not on the root only: a checked repository (or one of its work trees) may lie below the root, for
 * example at project/<slug> or at its fixes folder, and would then supply its own report. Walks `root`, then the file at `parts` below
 * its real path, against the same keys.
 * Returns { place: 'inside' } | { place: 'unknown', cause } | { place: 'outside', real, file } (real null: there is no such root;
 * file: the path of the report below the real root).
 */
function walkBelow(root, parts, keys) {
  const at = walk(root, keys);
  if (at.place !== 'outside' || at.real === null) return at;
  const file = path.join(at.real, ...parts);
  const full = walk(file, keys);
  return full.place === 'outside' ? { place: 'outside', real: at.real, file } : full;
}

/** The error code only (EIO, EACCES, ...): never a message, which may name a host path. */
function errorCode(e) {
  return e && typeof e.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(e.code) ? e.code : 'unknown';
}

/** @returns {{text: string, sha256: string}} the text and the SHA-256 (hex) of the bytes that were read */
function readAll(fd, size) {
  const buf = Buffer.alloc(size);
  let got = 0;
  while (got < size) {
    const n = fs.readSync(fd, buf, got, size - got, got);
    if (n === 0) break;
    got += n;
  }
  const bytes = buf.subarray(0, got);
  return { text: bytes.toString('utf8'), sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
}

/**
 * Opens `file` ONCE without following a link (and without blocking on a FIFO), judges the OPEN file by fstat and reads from the same
 * descriptor: nothing can be swapped between the check and the read.
 * @param {string} file
 * @param {{judge?: (st: fs.Stats) => (string|null), maxBytes?: number}} [opts] judge: the owner and mode rule (a reason or null)
 * @returns {{ok: true, text: string, size: number, sha256: string} | {ok: false, reason: string, detail?: string}}
 *   reasons: report_missing, report_link, report_open, report_read (fstat or read failed, detail: the error code), report_not_regular,
 *   report_hard_links, report_too_large, or the reason of judge
 */
function readReport(file, opts = {}) {
  const max = opts.maxBytes === undefined ? MAX_REPORT_BYTES : opts.maxBytes;
  let fd;
  try { fd = fs.openSync(file, OPEN_FLAGS); } catch (e) {
    if (GONE.includes(e.code)) return { ok: false, reason: 'report_missing' };
    return { ok: false, reason: e.code === 'ELOOP' ? 'report_link' : 'report_open', detail: errorCode(e) };
  }
  try {
    let st;
    try { st = fs.fstatSync(fd); } catch (e) { return { ok: false, reason: 'report_read', detail: errorCode(e) }; }
    if (!st.isFile()) return { ok: false, reason: 'report_not_regular' };
    if (st.nlink !== 1) return { ok: false, reason: 'report_hard_links' };
    const why = typeof opts.judge === 'function' ? opts.judge(st) : null;
    if (why) return { ok: false, reason: why };
    if (st.size > max) return { ok: false, reason: 'report_too_large' };
    try { return { ok: true, ...readAll(fd, st.size), size: st.size }; } catch (e) { return { ok: false, reason: 'report_read', detail: errorCode(e) }; }
  } finally {
    fs.closeSync(fd);
  }
}

const WORD_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/; // one word of the id alphabet
const REFUSED_STATUS = Object.freeze(['duplicate', 'wont-fix', 'cant-reproduce']); // compared in lower case
const MAX_RED_IDS = 200;
const MAX_RED_ID_CHARS = 300;
const PRINTABLE_ASCII_RE = /^[\x20-\x7e]+$/;
const RED_IDS_KEY = 'red_ids:';
const TOP_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*:/;
const BLANK_RE = /^[ \t]*$/;
const LINE_BREAKISH_RE = /[\x00-\x08\x0a-\x1f\x7f\u0085\u2028\u2029]/; // a line break that the parser does not split at: it could hide a second key
const ITEM_INDENTS = Object.freeze(['', '  ']); // the two indentations the flat parser reads as a list item: "- x" and "  - x"

/**
 * The raw lines of red_ids, judged line by line, never by the parsed list alone (the parser skips what it does not understand): nothing but blanks after the
 * colon (a block list, never an inline list), and below it, up to the next top-level key, ONLY items of one indentation. An item may continue on the next lines
 * exactly where the parser joins them to it (a folded plain or quoted item, as the vault writer folds at about 80 columns). A comment, a blank line between
 * items, a block scalar, another indentation, a continuation the parser does not join or a line break the parser does not split at is refused.
 * @returns {{ok: true, count: number} | {ok: false, detail: string}} count: the items of the raw lines
 */
function redIdsBlock(lines, at) {
  if (!BLANK_RE.test(lines[at].slice(RED_IDS_KEY.length))) return { ok: false, detail: 'red_ids must be a block list: only blanks may follow the colon' };
  const below = lines.slice(at + 1);
  const next = below.findIndex((l) => TOP_KEY_RE.test(l));
  const block = next === -1 ? below : below.slice(0, next);
  let n = block.length;
  while (n > 0 && BLANK_RE.test(block[n - 1])) n -= 1; // blank lines after the last item are harmless
  const items = block.slice(0, n);
  if (items.length === 0) return { ok: false, detail: 'red_ids is empty' };
  const indent = ITEM_INDENTS.find((ind) => items[0].startsWith(`${ind}- `));
  if (indent === undefined) return { ok: false, detail: 'red_ids is not a block list of "- item" lines' };
  const broken = items.findIndex((l) => LINE_BREAKISH_RE.test(l));
  if (broken !== -1) return { ok: false, detail: `line ${broken + 1} below red_ids holds a line break that the parser does not split at` };
  let count = 0;
  let k = 0;
  while (k < items.length) {
    if (!items[k].startsWith(`${indent}- `)) return { ok: false, detail: `line ${k + 1} below red_ids is no item of the same indentation (a comment, a blank line, a block scalar, another indentation or a continuation the parser does not join)` };
    // the continuation lines of the item are exactly the lines the parser joins to it (the same function, the same lines)
    k = joinFoldedScalar(items, k, items[k].replace(/^\s*-\s*/, ''), true).index + 1;
    count += 1;
  }
  return { ok: true, count };
}

/**
 * The red_ids of a report: a frontmatter block list (indented or not), never an inline list, named exactly once. EVERY line that starts with `red_ids:` counts
 * (the parser also reads a key followed by a line break of its own, such as U+2028, which a pattern with `.` would not see), and the raw lines below must hold
 * exactly the items the parser read.
 * @returns {{ok: true, list: string[]} | {ok: false, detail: string}}
 */
function readRedIds(parsed) {
  const lines = parsed.raw.split('\n');
  const named = lines.flatMap((l, i) => (l.startsWith(RED_IDS_KEY) ? [i] : []));
  if (named.length !== 1) return { ok: false, detail: 'red_ids must be named exactly once' };
  const list = parsed.fm.red_ids;
  const block = redIdsBlock(lines, named[0]);
  if (!block.ok) return block;
  if (!Array.isArray(list) || list.length === 0) return { ok: false, detail: 'red_ids is empty' };
  if (list.length !== block.count) return { ok: false, detail: 'the items read from red_ids differ from the item lines of the report' };
  if (list.length > MAX_RED_IDS) return { ok: false, detail: `red_ids has more than ${MAX_RED_IDS} entries` };
  const entries = list.map((e) => (typeof e === 'string' ? e.trim() : ''));
  const bad = entries.findIndex((e) => e.length > MAX_RED_ID_CHARS || !PRINTABLE_ASCII_RE.test(e));
  if (bad !== -1) return { ok: false, detail: `red_ids entry ${bad + 1} is empty, longer than ${MAX_RED_ID_CHARS} or not printable ASCII` };
  return { ok: true, list: entries };
}

/**
 * The extract of a report that the hull shows to the payload (spec 065 FR-029): the ids and nothing of the body. The report must have passed
 * isFixReportText. bug_slug and status are single words of the id alphabet; a status of a report that excuses nothing (duplicate, wont-fix,
 * cant-reproduce, in lower case) is refused; red_ids is a non-empty block list.
 * @returns {{ok: true, extract: object} | {ok: false, cause: string, detail: string}}
 */
function buildExtract(text, ids) {
  let parsed;
  try { parsed = parseFrontmatter(text); } catch (_e) { return { ok: false, cause: 'report_type', detail: 'the frontmatter cannot be read' }; }
  const { bug_slug: bugSlug, status } = parsed.fm;
  if (typeof bugSlug !== 'string' || !WORD_RE.test(bugSlug)) return { ok: false, cause: 'report_bug_slug', detail: 'bug_slug is not a single word of the id alphabet' };
  if (typeof status !== 'string' || !WORD_RE.test(status)) return { ok: false, cause: 'report_status', detail: 'status is not a single word of the id alphabet' };
  if (REFUSED_STATUS.includes(status.toLowerCase())) return { ok: false, cause: 'report_status', detail: 'a report with this status excuses nothing' };
  const red = readRedIds(parsed);
  if (!red.ok) return { ok: false, cause: 'report_red_ids', detail: red.detail };
  const extract = { id: ids.id, slug: ids.slug, type: BUG_REPORT_TYPE, bug_slug: bugSlug, status, red_ids: red.list, sha256: ids.sha256 };
  return { ok: true, extract };
}

module.exports = { isFixReportText, walk, walkBelow, errorCode, keyOf, GONE, readReport, buildExtract, MAX_REPORT_BYTES };
