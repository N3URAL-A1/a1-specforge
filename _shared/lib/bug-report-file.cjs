'use strict';

// bug-report-file: the rules about ONE fix report file, shared by `pr merge-check --bug` (pr-bug-report.cjs) and the host helper of the hull
// (_shared/bin/outer-bug-report.cjs, spec 065 FR-027).
//   isFixReportText, walk, keyOf, GONE  moved here unchanged from pr-bug-report.cjs (spec 065 wave 1)
//   readReport                          new: one open without following links, judged by fstat, read from the same descriptor

const fs = require('fs');
const path = require('path');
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

function readAll(fd, size) {
  const buf = Buffer.alloc(size);
  let got = 0;
  while (got < size) {
    const n = fs.readSync(fd, buf, got, size - got, got);
    if (n === 0) break;
    got += n;
  }
  return buf.subarray(0, got).toString('utf8');
}

/**
 * Opens `file` ONCE without following a link (and without blocking on a FIFO), judges the OPEN file by fstat and reads from the same
 * descriptor: nothing can be swapped between the check and the read.
 * @param {string} file
 * @param {{judge?: (st: fs.Stats) => (string|null), maxBytes?: number}} [opts] judge: the owner and mode rule (a reason or null)
 * @returns {{ok: true, text: string, size: number} | {ok: false, reason: string, detail?: string}}
 *   reasons: report_missing, report_link, report_open, report_not_regular, report_hard_links, report_too_large, or the reason of judge
 */
function readReport(file, opts = {}) {
  const max = opts.maxBytes === undefined ? MAX_REPORT_BYTES : opts.maxBytes;
  let fd;
  try { fd = fs.openSync(file, OPEN_FLAGS); } catch (e) {
    if (GONE.includes(e.code)) return { ok: false, reason: 'report_missing' };
    return { ok: false, reason: e.code === 'ELOOP' ? 'report_link' : 'report_open', detail: e.code };
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return { ok: false, reason: 'report_not_regular' };
    if (st.nlink !== 1) return { ok: false, reason: 'report_hard_links' };
    const why = typeof opts.judge === 'function' ? opts.judge(st) : null;
    if (why) return { ok: false, reason: why };
    if (st.size > max) return { ok: false, reason: 'report_too_large' };
    return { ok: true, text: readAll(fd, st.size), size: st.size };
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { isFixReportText, walk, keyOf, GONE, readReport, MAX_REPORT_BYTES };
