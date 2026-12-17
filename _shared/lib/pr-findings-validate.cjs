'use strict';
// Spec 054 (roadmap 033-review-dedupe-verify) FR-002: strict validation of one reviewer's JSON block.
// Pure functions, no IO. Collects every reason; never stops at the first.
//
//   validateBlockText(source, text) -> {ok, block, reasons[]}   text is parsed first (json_invalid on failure)
//   validateBlock(source, obj)      -> {ok, block, reasons[]}   block is a NEW object when valid (summary, the three arrays,
//                                                               known entry fields only: allowlist), else null
//
// Reason: {source, array, index, field, reason}. Order: summary, then arrays blocker, major, minor; inside an array by
// index; inside an entry by field order title, file, line, detail, evidence, class. An array of more than MAX_ENTRIES
// entries is one reason `too_many_entries` (array set, index and field null) and its entries are not looked at.

const { evidenceLines, ENTRY_FIELDS, pickFields } = require('./pr-findings-norm.cjs');

const ARRAYS = ['blocker', 'major', 'minor'];
const MAX_ENTRIES = 200;
const EVIDENCE_MIN_LINES = 1;
const EVIDENCE_MAX_LINES = 20;
const CLASS_MIN_CHARS = 1;
const CLASS_MAX_CHARS = 80;

const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
// A null value counts as absent for file and line (a whole-PR finding); any other wrong type is invalid.
const isAbsent = (obj, key) => !has(obj, key) || obj[key] === null;
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function reason(source, array, index, field, why) {
  return { source, array, index, field, reason: why };
}

function checkTitle(entry) {
  return typeof entry.title === 'string' && entry.title.length > 0 ? null : 'title_invalid';
}

function checkFile(entry) {
  return isAbsent(entry, 'file') || typeof entry.file === 'string' ? null : 'file_not_string';
}

function checkLine(entry) {
  if (isAbsent(entry, 'line')) return null;
  return Number.isSafeInteger(entry.line) && entry.line >= 1 ? null : 'line_not_positive_int';
}

function stringChecker(field, why) {
  return (entry) => (!has(entry, field) || typeof entry[field] === 'string' ? null : why);
}

function checkEvidence(entry) {
  if (!has(entry, 'evidence')) return null;
  if (typeof entry.evidence !== 'string') return 'evidence_not_string';
  const n = evidenceLines(entry.evidence).length;
  return n >= EVIDENCE_MIN_LINES && n <= EVIDENCE_MAX_LINES ? null : 'evidence_lines_out_of_range';
}

function checkClass(entry) {
  if (!has(entry, 'class')) return null;
  if (typeof entry.class !== 'string') return 'class_not_string';
  const n = Array.from(entry.class).length;
  return n >= CLASS_MIN_CHARS && n <= CLASS_MAX_CHARS ? null : 'class_length_out_of_range';
}

function checkCausedByFix(entry) {
  return !has(entry, 'caused_by_fix') || typeof entry.caused_by_fix === 'boolean' ? null : 'caused_by_fix_not_boolean';
}

// Field checks in the documented order.
const FIELD_CHECKS = [
  ['title', checkTitle],
  ['file', checkFile],
  ['line', checkLine],
  ['detail', stringChecker('detail', 'detail_not_string')],
  ['evidence', checkEvidence],
  ['class', checkClass],
  ['caused_by_fix', checkCausedByFix],
];

function entryReasons(source, array, index, entry) {
  if (!isPlainObject(entry)) return [reason(source, array, index, null, 'entry_not_object')];
  const out = [];
  for (const [field, check] of FIELD_CHECKS) {
    const why = check(entry);
    if (why) out.push(reason(source, array, index, field, why));
  }
  return out;
}

function arrayReasons(source, obj, array) {
  if (!has(obj, array)) return [reason(source, array, null, null, 'array_missing')];
  if (!Array.isArray(obj[array])) return [reason(source, array, null, null, 'array_not_array')];
  if (obj[array].length > MAX_ENTRIES) return [reason(source, array, null, null, 'too_many_entries')];
  return obj[array].flatMap((entry, index) => entryReasons(source, array, index, entry));
}

// A valid block as a NEW object: summary, the three arrays, and in every entry the known fields only (allowlist, SEC-1/SEC-3).
function copyBlock(obj) {
  const block = has(obj, 'summary') ? { summary: obj.summary } : {};
  for (const array of ARRAYS) block[array] = obj[array].map((entry) => pickFields(entry, ENTRY_FIELDS));
  return block;
}

function validateBlock(source, obj) {
  if (!isPlainObject(obj)) {
    return { ok: false, block: null, reasons: [reason(source, null, null, null, 'block_not_object')] };
  }
  const reasons = [];
  if (has(obj, 'summary') && typeof obj.summary !== 'string') {
    reasons.push(reason(source, null, null, 'summary', 'summary_not_string'));
  }
  for (const array of ARRAYS) reasons.push(...arrayReasons(source, obj, array));
  const ok = reasons.length === 0;
  return { ok, block: ok ? copyBlock(obj) : null, reasons };
}

function validateBlockText(source, text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (_err) {
    return { ok: false, block: null, reasons: [reason(source, null, null, null, 'json_invalid')] };
  }
  return validateBlock(source, parsed);
}

module.exports = { validateBlock, validateBlockText };
