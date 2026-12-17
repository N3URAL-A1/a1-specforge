'use strict';
// Spec 054 (roadmap 033-review-dedupe-verify): shared normalisation for the reviewer-findings modules.
// Contract of the evidence check and the cross-source merge; no IO, no state.
//
//   normalizePath(raw)   -> {ok:true, path} | {ok:false}   repo-relative posix path, no traversal
//   normalizeLine(s)     -> string                          trim both ends, collapse whitespace runs
//   evidenceLines(text)  -> string[]                        CRLF to LF, one trailing newline dropped, normalised lines
//   blobLines(buf)       -> string[]                        raw blob bytes split on LF, normalised lines
//   normalizeClass(s)    -> string                          trim plus lower-case
//   pickFields(e, names) -> object                          new object with the listed own fields only (allowlist copy)

const SEP = '/';
const NEWLINE = '\n';

function normalizePath(raw) {
  if (typeof raw !== 'string' || raw.length === 0) return { ok: false };
  if (raw.indexOf('\0') !== -1 || raw.indexOf('\\') !== -1) return { ok: false };
  if (raw.charAt(0) === SEP) return { ok: false };
  const segments = raw.split(SEP);
  if (segments.indexOf('..') !== -1) return { ok: false };
  const kept = segments.filter((seg) => seg !== '' && seg !== '.');
  if (kept.length === 0) return { ok: false };
  return { ok: true, path: kept.join(SEP) };
}

function normalizeLine(s) {
  return String(s).replace(/\s+/g, ' ').trim();
}

function stripOneTrailingNewline(text) {
  return text.endsWith(NEWLINE) ? text.slice(0, -1) : text;
}

function evidenceLines(text) {
  if (typeof text !== 'string') return [];
  const body = stripOneTrailingNewline(text.replace(/\r\n/g, NEWLINE));
  if (body.length === 0) return [];
  return body.split(NEWLINE).map(normalizeLine);
}

function blobLines(buf) {
  const text = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf);
  const body = stripOneTrailingNewline(text);
  if (body.length === 0) return [];
  return body.split(NEWLINE).map(normalizeLine);
}

function normalizeClass(s) {
  return typeof s === 'string' ? s.trim().toLowerCase() : '';
}

// The fields of one reviewer entry (spec 054 FR-001). Everything else a reviewer sends is dropped (review round 1, SEC-1/SEC-3).
// `caused_by_fix` (spec 057 FR-020): optional boolean, set by the reviewer when the previous fix caused the finding.
const ENTRY_FIELDS = ['title', 'file', 'line', 'detail', 'evidence', 'class', 'caused_by_fix'];

/**
 * A NEW plain object holding only the own enumerable `fields` of `entry`, in the order the entry has them. An array value
 * (verification_reasons) is copied, never shared. Reserved keys such as `__proto__` and `constructor` are not in any field list.
 */
function pickFields(entry, fields) {
  const out = {};
  if (entry === null || typeof entry !== 'object') return out;
  const wanted = new Set(fields);
  for (const key of Object.keys(entry)) {
    if (!wanted.has(key) || entry[key] === undefined) continue;
    out[key] = Array.isArray(entry[key]) ? entry[key].slice() : entry[key];
  }
  return out;
}

module.exports = { normalizePath, normalizeLine, evidenceLines, blobLines, normalizeClass, ENTRY_FIELDS, pickFields };
