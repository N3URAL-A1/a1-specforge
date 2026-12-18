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

const DUPLICATE_KEY_REASON = 'json_duplicate_key';
const duplicateKeyError = () => new IntakeError(DUPLICATE_KEY_REASON, 'the JSON file repeats an object key (the key name is not echoed)');

/** Decoded text of a JSON string body that holds a backslash (the caller knows the text parsed, so this only decodes). */
function decodeKey(raw) {
  try { return JSON.parse(`"${raw}"`); } catch (_e) { return raw; }
}

/**
 * True when some object of the JSON text repeats a key. `JSON.parse` keeps the last value and hides the repeat, so a
 * file could show a reviewer one value and the reader another. One linear pass, one key set per open object; keys are
 * compared after decoding escapes (`"a"` equals `"\u0061"`), `__proto__` is a plain key. Meant for text that
 * `JSON.parse` already accepted; on any other text it still ends after one pass.
 * @param {string} text @returns {boolean}
 */
function duplicateKey(text) {
  const open = []; // a Set per open object, null per open array
  let expectKey = false;
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === 34) { // a string: skip to its closing quote
      let j = i + 1;
      while (j < n) {
        const d = text.charCodeAt(j);
        if (d === 92) j += 2;
        else if (d === 34) break;
        else j += 1;
      }
      if (expectKey) {
        const raw = text.slice(i + 1, j);
        const key = raw.indexOf('\\') < 0 ? raw : decodeKey(raw);
        const seen = open[open.length - 1];
        if (seen.has(key)) return true;
        seen.add(key);
        expectKey = false;
      }
      i = j + 1;
      continue;
    }
    if (c === 123) { open.push(new Set()); expectKey = true; } // {
    else if (c === 91) { open.push(null); expectKey = false; } // [
    else if (c === 125 || c === 93) { open.pop(); expectKey = false; } // } ]
    else if (c === 44) expectKey = open.length > 0 && open[open.length - 1] !== null; // ,
    i += 1;
  }
  return false;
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
  const text = readText(root);
  let doc;
  try { doc = JSON.parse(text); } catch (_e) { throw untrusted('not JSON'); }
  if (duplicateKey(text)) throw duplicateKeyError();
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

module.exports = { IntakeError, readReviewText, readFindings, duplicateKey, duplicateKeyError, classProblems, buildRows, SEVERITIES };
