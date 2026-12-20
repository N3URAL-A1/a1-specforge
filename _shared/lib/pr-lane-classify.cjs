'use strict';

// The pure decision of `pr lane` (spec 059 FR-002..FR-004, threats T2 and T3, conditions C5 and C7): parsed diff entries in, lane and reason out.
// No I/O. Order of the reasons: empty_diff, too_many_files, path_invalid, the status and mode reasons, path_outside_allowlist.
// The allowlist holds no code-like file: exactly the generated docs/product files, .a1/reservations.json and a case-sensitive `*.md` under `docs/`.

const path = require('path');

const MAX_FILES = 500;
const EXACT_PATHS = Object.freeze(new Set([
  'docs/product/ROADMAP.md', 'docs/product/index.json', 'docs/product/NEXT.md', 'docs/product/CHANGELOG-archive.md', '.a1/reservations.json',
]));
const FEATURE_RE = /^docs\/product\/features\/[a-z0-9-]+\/feature\.md$/;
const DOCS_DIR = 'docs/';
const MD_SUFFIX = '.md';
const MODE_FILE = '100644';
const MODE_NONE = '000000';
const MODE_SYMLINK = '120000';
const MODE_GITLINK = '160000';
const BYTE_SPACE = 0x20;
const BYTE_DEL = 0x7f;
const FATAL_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }); // ignoreBOM keeps a leading U+FEFF in the text instead of dropping it
// Characters no path of an allowlisted file holds: C0 and C1 controls, DEL, zero-width and direction marks (U+200B-200F), line and paragraph
// separators, bidi embeddings and isolates, the BOM. Built from code points so that the source holds no invisible character.
const CONTROL_RANGES = Object.freeze([[0x0, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x2028, 0x2029], [0x202a, 0x202e], [0x2066, 0x2069], [0xfeff, 0xfeff]]);
const hex4 = (n) => n.toString(16).padStart(4, '0');
const CONTROL_RE = new RegExp(`[${CONTROL_RANGES.map(([a, b]) => `\\u${hex4(a)}-\\u${hex4(b)}`).join('')}]`);

const verdict = (lane, reason, files) => Object.freeze({ lane, reason, files });
const full = (reason, files) => verdict('full', reason, files || 0);

/** True when a raw path holds a byte below 0x20 or DEL (checked on the bytes, before any decoding). */
function hasControlByte(buf) {
  return buf.some((b) => b < BYTE_SPACE || b === BYTE_DEL);
}

/** The path as text, or null for a non-UTF-8 byte sequence. */
function decodePath(buf) {
  try { return FATAL_UTF8.decode(buf); } catch (_e) { return null; }
}

/** True for a path that must never be reasoned about: control or invisible characters, `..`, a leading `/`, a backslash, non-UTF-8, a case variant of an allowlisted directory or file. */
function isInvalidPath(p) {
  if (p === null || p === '' || CONTROL_RE.test(p) || p.includes('\\') || p.startsWith('/')) return true;
  if (p.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) return true;
  const lower = p.toLowerCase();
  if (lower.startsWith(DOCS_DIR) && !p.startsWith(DOCS_DIR)) return true; // `Docs/`, `DOCS/`
  return EXACT_PATHS.has(lower) && !EXACT_PATHS.has(p); // `.A1/reservations.json`, `docs/product/index.JSON`
}

/** The allowlist: exact paths, one shape (features/<id>/feature.md) and a case-sensitive `*.md` under `docs/`. */
function inAllowlist(p) {
  if (EXACT_PATHS.has(p) || FEATURE_RE.test(p)) return true;
  return p.startsWith(DOCS_DIR) && p.endsWith(MD_SUFFIX) && path.posix.basename(p).length > MD_SUFFIX.length;
}

/** The reason enum an entry's status and modes give, or '' when the entry is a plain A / M / D of a 100644 file. */
function entryProblem(e) {
  // defence in depth only: `diff-tree --no-renames` never reports R or C, so this reason cannot come out of the real command line
  if (e.status === 'R' || e.status === 'C') return 'rename_or_copy';
  if (e.status === 'T') return 'type_change';
  if (e.status !== 'A' && e.status !== 'M' && e.status !== 'D') return 'diff_unreadable';
  const modes = [e.oldMode, e.newMode];
  if (modes.includes(MODE_GITLINK)) return 'submodule';
  if (modes.includes(MODE_SYMLINK)) return 'symlink';
  const want = { A: [MODE_NONE, MODE_FILE], M: [MODE_FILE, MODE_FILE], D: [MODE_FILE, MODE_NONE] }[e.status];
  return e.oldMode === want[0] && e.newMode === want[1] ? '' : 'mode_change';
}

/**
 * The pure decision over parsed diff entries ({status, oldMode, newMode, paths: Buffer[]}).
 * @param {ReadonlyArray<{status:string,oldMode:string,newMode:string,paths:Array<Buffer|string>}>|null} entries
 */
function classify(entries) {
  if (!Array.isArray(entries)) return full('diff_unreadable');
  if (entries.length === 0) return full('empty_diff');
  if (entries.length > MAX_FILES) return full('too_many_files', entries.length);
  const raw = entries.flatMap((e) => e.paths.map((p) => Buffer.from(p)));
  if (raw.some(hasControlByte) || raw.map(decodePath).some(isInvalidPath)) return full('path_invalid', entries.length);
  for (const e of entries) {
    const problem = entryProblem(e);
    if (problem !== '') return full(problem, entries.length);
  }
  if (!raw.map(decodePath).every(inAllowlist)) return full('path_outside_allowlist', entries.length);
  return verdict('docs', 'allowlisted', entries.length);
}

module.exports = { classify, isInvalidPath, inAllowlist, full, verdict, MAX_FILES };
