'use strict';

// Feature-map rule of `verify check` (spec 033 FR-008). Reached only for a VERIFICATION.md that claims PASS and passed
// every spec-017 check. Without a feature map file the rule does not apply (returns null: today's output is unchanged).
// Affected entries = map entries whose `paths` match a file changed between the merge-base and the recorded head.
// An affected, runnable entry needs a `feature_verify.features.<id>` record with status pass|flaky whose `head_sha` has
// no code change outside `.a1/` (other than the VERIFICATION.md itself) up to HEAD. Mode `block` refuses (exit 1,
// `feature_verify_missing` / `feature_verify_failed`), `warn` (default) only adds `warnings`.

const fs = require('fs');
const path = require('path');
const { loadFeatureMap, readProjectConfig, readFeatureConfig } = require('./verify-feature-map.cjs');
const { resolveBase, changedPaths } = require('./verify-feature-run.cjs');
const { pathMatches } = require('./verify-feature-map.cjs');
const { diffNames, SHA_RE, changedOutsideA1 } = require('./verify-check.cjs');

const PASSING = Object.freeze(['pass', 'flaky']);

function readRecord(fm) {
  let raw = fm.feature_verify;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (_e) { return {}; } }
  return raw && typeof raw === 'object' && raw.features && typeof raw.features === 'object' ? raw.features : {};
}

function affectedEntries(map, top, headSha) {
  const baseSha = resolveBase(top);
  if (baseSha === null) return [...map.features];
  const changed = new Set([...(diffNames(top, baseSha, headSha) || []), ...changedPaths(top, null)]);
  return map.features.filter((f) => f.paths.some((g) => [...changed].some((p) => pathMatches(g, p))));
}

function recordCurrent(rec, top, self) {
  if (!rec || typeof rec.head_sha !== 'string' || !SHA_RE.test(rec.head_sha)) return false;
  const outside = changedOutsideA1(top, rec.head_sha, 'HEAD');
  return outside !== null && outside.every((p) => p === self);
}

/**
 * @param {{top: string, abs: string, fm: object, headSha: string}} ctx repo root, VERIFICATION.md path and frontmatter, recorded head
 * @returns {null|{exit: number, reasons: string[], warnings: string[], affected: string[], detail?: string[]}} null when the project has no feature map
 * @throws {VerifyError} bad_config, bad_map, unsupported_kind (the caller reports exit 2)
 */
function featureVerifyCheck(ctx) {
  const cfg = readProjectConfig(ctx.top);
  const loaded = loadFeatureMap(ctx.top, cfg);
  if (loaded === null) return null;
  const mode = readFeatureConfig(cfg).feature_verify;
  const self = path.relative(fs.realpathSync(ctx.top), fs.realpathSync(ctx.abs)).split(path.sep).join('/');
  const records = readRecord(ctx.fm);
  const affected = affectedEntries(loaded.map, ctx.top, ctx.headSha).filter((e) => e.proposed !== true && Array.isArray(e.reach));
  const missing = affected.filter((e) => !records[e.id] || !recordCurrent(records[e.id], ctx.top, self)).map((e) => e.id);
  const failed = affected.filter((e) => !missing.includes(e.id) && !PASSING.includes(records[e.id].status)).map((e) => e.id);
  const reasons = [];
  const notes = [];
  if (missing.length > 0) { reasons.push('feature_verify_missing'); notes.push(`feature_verify_missing: ${missing.join(', ')}`); }
  if (failed.length > 0) { reasons.push('feature_verify_failed'); notes.push(`feature_verify_failed: ${failed.join(', ')}`); }
  const base = { affected: affected.map((e) => e.id) };
  if (reasons.length === 0) return { exit: 0, reasons: [], warnings: [], ...base };
  if (mode === 'block') return { exit: 1, reasons, warnings: [], detail: notes, ...base };
  return { exit: 0, reasons: [], warnings: notes, ...base };
}

module.exports = { featureVerifyCheck };
