'use strict';
// Spec 054 (roadmap 033-review-dedupe-verify), FR-008 / FR-009: cross-source merge of the two reviewer blocks.
// Pure: no IO, no state, never mutates its input, shares no object with it.
//
//   mergeBlocks(reinhard, samuelOrNull) -> {blocker, major, minor, merged_count}
//
// Reinhard is the outer loop (blocker, major, minor, then index); each of his entries takes the FIRST unmerged Samuel entry
// (same order) that matches, so every entry merges at most once and never with an entry of its own source. Two entries match
// when both carry a file that normalises to the same valid path, and either their lines are equal or both carry a non-blank
// evidence that is equal after normalisation, unless both carry a class and the classes differ (trim, lower-case).
// A merged finding sits once, in the array of the stricter severity (Reinhard's on a tie), keeps both originals in
// `merged_from` and is never weaker than either of them.

const { normalizePath, evidenceLines, normalizeClass } = require('./pr-findings-norm.cjs');

const SEVERITIES = ['blocker', 'major', 'minor']; // strictest first
const SRC_R = 'reinhard';
const SRC_S = 'samuel';
const SRC_BOTH = 'reinhard+samuel';
const VERIFIED = 'verified';
const UNVERIFIED = 'unverified';

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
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
  return Object.assign({}, clone(item.entry), { source, severity: item.severity });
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
  const top = stripVerification(Object.assign({}, clone(win.entry), { source: SRC_BOTH }));
  const entry = win.severity === 'blocker'
    ? Object.assign(top, mergedVerification(origins), { merged_from: origins })
    : Object.assign(top, { merged_from: origins });
  return { severity: win.severity, entry };
}

function single(item, source) {
  const entry = Object.assign({}, clone(item.entry), { source });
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

module.exports = { mergeBlocks };
