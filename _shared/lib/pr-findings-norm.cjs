'use strict';
// Spec 054 (roadmap 033-review-dedupe-verify): shared normalisation for the reviewer-findings modules.
// Contract of the evidence check and the cross-source merge; no IO, no state.
//
//   normalizePath(raw)   -> {ok:true, path} | {ok:false}   repo-relative posix path, no traversal
//   normalizeLine(s)     -> string                          trim both ends, collapse whitespace runs
//   evidenceLines(text)  -> string[]                        CRLF to LF, one trailing newline dropped, normalised lines
//   blobLines(buf)       -> string[]                        raw blob bytes split on LF, normalised lines
//   normalizeClass(s)    -> string                          trim plus lower-case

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

module.exports = { normalizePath, normalizeLine, evidenceLines, blobLines, normalizeClass };
