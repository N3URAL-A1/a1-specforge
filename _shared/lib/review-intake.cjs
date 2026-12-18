'use strict';

// Intake of `review round --kind pr --findings <head>` (spec 057 FR-001..FR-003): reads <root>/.a1-review/findings.json
// (schema 2, written by `pr findings --write`) and turns it into counts and class rows. Everything in the file is
// untrusted text: only the fields the rows need (source, class, caused_by_fix) are copied into new objects; titles,
// details and paths are never read, so they cannot reach an output, a row or a log line.
//
//   readFindings(root)            -> {head, blocker[], major[], minor[]}  or throws IntakeError (findings_untrusted)
//   classProblems(round, findings) -> [{key, reason}]                     keys only, BLOCKER and MAJOR need a class
//   buildRows(round, findings)    -> row objects, order blocker, major, minor; key `<round>.<ordinal>`

const fs = require('fs');
const path = require('path');
const { classSlug } = require('./review-rows.cjs');

const REVIEW_DIR = '.a1-review';
const FINDINGS_FILE = 'findings.json';
const MAX_BYTES = 1024 * 1024;
// `pr findings` caps each reviewer block array at 200 (pr-findings-validate MAX_ENTRIES); the merge of the two sources
// can put every entry of both blocks into one severity, so the merged file holds up to 2 x 200 per severity.
const SOURCE_ARRAY_MAX = 200;
const MAX_ENTRIES = 2 * SOURCE_ARRAY_MAX;
const SCHEMA_VERSION = 2;
const SOURCES = Object.freeze(['reinhard', 'samuel', 'reinhard+samuel']);
const SEVERITIES = Object.freeze([['blocker', 'B'], ['major', 'M'], ['minor', 'm']]);
const UNCLASSIFIED = 'unclassified';

class IntakeError extends Error {
  constructor(reason, detail, extra) {
    super(detail || reason);
    this.reason = reason;
    this.usage = true; // exit 2 in the commands
    this.extra = extra || {};
  }
}

const untrusted = (why) => new IntakeError('findings_untrusted', `findings.json is not trusted (${why})`);

/**
 * Raw text of <root>/.a1-review/<name>: lstat of the directory and the file, O_NOFOLLOW, same inode, regular, size cap.
 * Shared by the findings reader and the sweep reader (review-sweep.cjs); `fail(why)` builds the error of the caller.
 * @param {string} root @param {string} name file name inside .a1-review (the caller checked it) @param {number} maxBytes
 * @param {(why: string) => Error} fail
 */
function readReviewText(root, name, maxBytes, fail) {
  const dir = path.join(root, REVIEW_DIR);
  const file = path.join(dir, name);
  let dst;
  let st;
  try { dst = fs.lstatSync(dir); } catch (_e) { throw fail('review directory missing'); }
  if (dst.isSymbolicLink() || !dst.isDirectory()) throw fail('review directory is a link or not a directory');
  try { st = fs.lstatSync(file); } catch (_e) { throw fail('file missing'); }
  if (!st.isFile()) throw fail('not a regular file');
  if (st.size > maxBytes) throw fail('too large');
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.ino !== st.ino || fst.dev !== st.dev || fst.size > maxBytes) throw fail('changed while opening');
    return fs.readFileSync(fd, 'utf8');
  } catch (e) {
    if (e instanceof IntakeError) throw e;
    throw fail('unreadable');
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

const readText = (root) => readReviewText(root, FINDINGS_FILE, MAX_BYTES, untrusted);

/** A NEW object with the three fields the rows need, or throws. */
function copyEntry(entry) {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) throw untrusted('entry is not an object');
  const own = (k) => (Object.prototype.hasOwnProperty.call(entry, k) ? entry[k] : undefined);
  const source = own('source');
  const cls = own('class');
  const caused = own('caused_by_fix');
  if (!SOURCES.includes(source)) throw untrusted('entry source');
  if (cls !== undefined && cls !== null && typeof cls !== 'string') throw untrusted('entry class');
  if (caused !== undefined && typeof caused !== 'boolean') throw untrusted('entry caused_by_fix');
  return { source, class: typeof cls === 'string' ? cls : null, caused: caused === true };
}

/** @returns {{head: string, blocker: object[], major: object[], minor: object[]}} */
function readFindings(root) {
  let doc;
  try { doc = JSON.parse(readText(root)); } catch (e) {
    if (e instanceof IntakeError) throw e;
    throw untrusted('not JSON');
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) throw untrusted('not an object');
  if (doc.schema_version !== SCHEMA_VERSION) throw untrusted('schema_version');
  if (typeof doc.head_sha !== 'string') throw untrusted('head_sha');
  const out = { head: doc.head_sha };
  for (const [name] of SEVERITIES) {
    const list = Object.prototype.hasOwnProperty.call(doc, name) ? doc[name] : undefined;
    if (!Array.isArray(list) || list.length > MAX_ENTRIES) throw untrusted(`${name} list`);
    out[name] = list.map(copyEntry);
  }
  return out;
}

/** Every finding as {key, sev, entry} in row order (blocker array, then major, then minor), keys `<round>.<ordinal>`. */
function numbered(round, findings) {
  const out = [];
  for (const [name, sev] of SEVERITIES) {
    for (const entry of findings[name]) out.push({ key: `${round}.${out.length + 1}`, sev, entry });
  }
  return out;
}

/** Slug of one entry: MINOR without class is `unclassified`; BLOCKER and MAJOR need one. */
function slugOf(sev, entry) {
  if (sev === 'm' && (entry.class === null || entry.class.trim() === '')) return { ok: true, slug: UNCLASSIFIED };
  return classSlug(entry.class, sev);
}

/** @returns {{key: string, reason: string}[]} problem keys only (never a title or a class text) */
function classProblems(round, findings) {
  const bad = [];
  for (const { key, sev, entry } of numbered(round, findings)) {
    const s = slugOf(sev, entry);
    if (!s.ok) bad.push({ key, reason: s.reason });
  }
  return bad;
}

/** @returns {object[]} finding rows of one round (call classProblems first: a bad class throws here) */
function buildRows(round, findings) {
  return numbered(round, findings).map(({ key, sev, entry }) => {
    const s = slugOf(sev, entry);
    if (!s.ok) throw new IntakeError(s.reason, `class of finding ${key}`);
    return { v: 1, t: 'finding', round, key, reviewer: entry.source, sev, class: s.slug, caused: entry.caused };
  });
}

module.exports = { IntakeError, readReviewText, readFindings, classProblems, buildRows, SEVERITIES };
