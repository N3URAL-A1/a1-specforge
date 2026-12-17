'use strict';
// Spec 054 (roadmap 033-review-dedupe-verify), FR-008 / FR-009: cross-source merge of the two reviewer blocks.
// Pure: no IO, no state, never mutates its input, shares no object with it.
//
//   mergeBlocks(reinhard, samuelOrNull) -> {blocker, major, minor, merged_count}
//   compareBlockers(previous, replacement) -> {dropped[], withdrawn[]}   (BLOCKERs of one reviewer's two blocks, see below)
//
// Reinhard is the outer loop (blocker, major, minor, then index); each of his entries takes the FIRST unmerged Samuel entry
// (same order) that matches, so every entry merges at most once and never with an entry of its own source. Two entries match
// when both carry a file that normalises to the same valid path, and either their lines are equal or both carry a non-blank
// evidence that is equal after normalisation, unless both carry a class and the classes differ (trim, lower-case).
// A merged finding sits once, in the array of the stricter severity (Reinhard's on a tie), keeps both originals in
// `merged_from` and is never weaker than either of them.

const { normalizePath, normalizeLine, evidenceLines, normalizeClass, ENTRY_FIELDS, pickFields } = require('./pr-findings-norm.cjs');

const SEVERITIES = ['blocker', 'major', 'minor']; // strictest first
const SRC_R = 'reinhard';
const SRC_S = 'samuel';
const SRC_BOTH = 'reinhard+samuel';
const VERIFIED = 'verified';
const UNVERIFIED = 'unverified';

// The fields an entry may carry into the merge: the reviewer fields plus the annotation of the evidence check and the
// `restored` mark of a restored BLOCKER. Allowlist copy: any other key (extra, severity, merged_from, __proto__ ...) is dropped.
const MERGE_FIELDS = [...ENTRY_FIELDS, 'verification', 'verification_reasons', 'restored'];

function copyEntry(entry) {
  return pickFields(entry, MERGE_FIELDS);
}

// Entries of a block in merge order: blocker, major, minor; then index.
function flatten(block) {
  const items = [];
  for (const severity of SEVERITIES) {
    const list = block && Array.isArray(block[severity]) ? block[severity] : [];
    list.forEach((entry) => {
      items.push({ severity, entry, used: false });
    });
  }
  return items;
}

function pathOf(entry) {
  const n = normalizePath(entry.file);
  return n.ok ? n.path : null;
}

function evidenceKey(entry) {
  const lines = typeof entry.evidence === 'string' ? evidenceLines(entry.evidence) : [];
  return lines.some((l) => l !== '') ? lines.join('\n') : null;
}

function sameLine(a, b) {
  return Number.isInteger(a.line) && Number.isInteger(b.line) && a.line === b.line;
}

function classesClash(a, b) {
  const ca = normalizeClass(a.class);
  const cb = normalizeClass(b.class);
  return ca !== '' && cb !== '' && ca !== cb;
}

function matches(a, b) {
  const pa = pathOf(a);
  if (pa === null || pa !== pathOf(b)) return false;
  if (classesClash(a, b)) return false;
  if (sameLine(a, b)) return true;
  const ea = evidenceKey(a);
  return ea !== null && ea === evidenceKey(b);
}

function firstMatch(entry, candidates) {
  return candidates.find((c) => !c.used && matches(entry, c.entry)) || null;
}

function original(item, source) {
  return Object.assign({}, copyEntry(item.entry), { source, severity: item.severity });
}

function blockerContributors(origins) {
  return origins.filter((o) => o.severity === 'blocker');
}

// Verification of a merged BLOCKER: verified when a BLOCKER contributor is verified, else unverified with the union of reasons.
function mergedVerification(origins) {
  const contrib = blockerContributors(origins);
  if (!contrib.some((o) => typeof o.verification === 'string')) return {};
  if (contrib.some((o) => o.verification === VERIFIED)) return { verification: VERIFIED };
  const reasons = [];
  for (const o of contrib) {
    for (const r of Array.isArray(o.verification_reasons) ? o.verification_reasons : []) {
      if (!reasons.includes(r)) reasons.push(r);
    }
  }
  return { verification: UNVERIFIED, verification_reasons: reasons };
}

function stripVerification(entry) {
  const out = Object.assign({}, entry);
  delete out.verification;
  delete out.verification_reasons;
  return out;
}

function placed(rItem, sItem) {
  const sStricter = SEVERITIES.indexOf(sItem.severity) < SEVERITIES.indexOf(rItem.severity);
  const win = sStricter ? sItem : rItem;
  const origins = [original(rItem, SRC_R), original(sItem, SRC_S)];
  // caused_by_fix (spec 057 FR-020): true when either source says true, whichever entry wins the severity
  const caused = rItem.entry.caused_by_fix === true || sItem.entry.caused_by_fix === true ? { caused_by_fix: true } : {};
  const top = stripVerification(Object.assign({}, copyEntry(win.entry), caused, { source: SRC_BOTH }));
  const entry = win.severity === 'blocker'
    ? Object.assign(top, mergedVerification(origins), { merged_from: origins })
    : Object.assign(top, { merged_from: origins });
  return { severity: win.severity, entry };
}

function single(item, source) {
  const entry = Object.assign({}, copyEntry(item.entry), { source });
  return { severity: item.severity, entry: item.severity === 'blocker' ? entry : stripVerification(entry) };
}

function mergeBlocks(reinhard, samuel) {
  const rItems = flatten(reinhard);
  const sItems = flatten(samuel);
  const placedItems = [];
  let mergedCount = 0;
  for (const r of rItems) {
    const s = firstMatch(r.entry, sItems);
    if (s === null) {
      placedItems.push(single(r, SRC_R));
      continue;
    }
    s.used = true;
    mergedCount += 1;
    placedItems.push(placed(r, s));
  }
  for (const s of sItems) {
    if (!s.used) placedItems.push(single(s, SRC_S));
  }
  const out = { blocker: [], major: [], minor: [], merged_count: mergedCount };
  for (const p of placedItems) out[p.severity].push(p.entry);
  return out;
}

// ---- previous block comparison (review round 1) -------------------------------------------------------------------------

const titleKey = (entry) => (typeof entry.title === 'string' ? normalizeLine(entry.title) : '');

// A whole-PR BLOCKER has no valid path: its line is null (equal) or the same integer.
const sameNullLine = (a, b) => (Number.isInteger(a.line) ? a.line === b.line : !Number.isInteger(b.line));

// Same BLOCKER in two blocks of one reviewer: same normalised path and line and normalised title, or same normalised path
// and the same non-blank quote (a reviewer who re-words a title or moves a line keeps the quote).
function sameBlocker(a, b) {
  const pa = pathOf(a);
  const pb = pathOf(b);
  if (pa !== pb) return false;
  if (pa === null) return sameNullLine(a, b) && titleKey(a) === titleKey(b);
  if (sameLine(a, b) && titleKey(a) === titleKey(b)) return true;
  const ea = evidenceKey(a);
  return ea !== null && ea === evidenceKey(b);
}

/**
 * Compares the BLOCKERs of the previous annotated block of a reviewer with his replacement block. Pure.
 * A previous BLOCKER the replacement does not carry (each replacement entry matches at most once) is `dropped` when it was
 * verified (the reviewer was never asked about it) and `withdrawn` when it was unverified (his answer to the re-prompt).
 * @returns {{dropped: {index:number, entry:object}[], withdrawn: {index:number, entry:object}[]}}
 */
function compareBlockers(previous, replacement) {
  const taken = replacement.blocker.map(() => false);
  const dropped = [];
  const withdrawn = [];
  previous.blocker.forEach((entry, index) => {
    const at = replacement.blocker.findIndex((c, i) => !taken[i] && sameBlocker(entry, c));
    if (at !== -1) {
      taken[at] = true;
      return;
    }
    (entry.verification === VERIFIED ? dropped : withdrawn).push({ index, entry });
  });
  return { dropped, withdrawn };
}

module.exports = { mergeBlocks, compareBlockers };
