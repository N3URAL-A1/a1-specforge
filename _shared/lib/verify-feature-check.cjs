'use strict';

// Feature-map rule of `verify check` (spec 033 FR-008). Reached only for a VERIFICATION.md that claims PASS and passed
// every spec-017 check. Without a feature map file the rule does not apply (returns null: today's output is unchanged),
// except that a configured `feature_verify` with the map file missing is `feature_map_missing` (block refuses, warn warns).
// Affected entries = map entries whose `paths` match a file changed between the merge-base and the recorded head; a changed
// CLI file that no entry maps, or a change to the map file itself, makes every entry affected (the --affected fallback). An affected entry needs a
// `feature_verify.features.<id>` record with status pass|flaky, a `head_sha` with no code change up to HEAD, and a
// `feature_verify.map_hash` equal to the current map. The map file and `.a1/verify/**` (fixtures) count as code for that
// staleness test. An affected `proposed`/unrunnable entry can have no record, so it is `feature_verify_missing`.
// Mode `block` refuses (exit 1), `warn` (default) only adds `warnings`.

const fs = require('fs');
const path = require('path');
const { loadFeatureMap, readProjectConfig, readFeatureConfig, pathMatches, uncoveredCliFiles } = require('./verify-feature-map.cjs');
const { resolveBase, changedPaths, isRunnable } = require('./verify-feature-run.cjs');
const { diffNames, SHA_RE } = require('./verify-check.cjs');
const { VERIFY_DIR_PREFIX } = require('./verify-base.cjs');

const PASSING = Object.freeze(['pass', 'flaky']);
const A1_PREFIX = '.a1/';

function readRecord(fm) {
  let raw = fm.feature_verify;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (_e) { return { features: {}, mapHash: null }; } }
  const ok = raw && typeof raw === 'object' && raw.features && typeof raw.features === 'object';
  return { features: ok ? raw.features : {}, mapHash: ok && typeof raw.map_hash === 'string' ? raw.map_hash : null };
}

function affectedEntries(map, top, headSha, mapRel) {
  const baseSha = resolveBase(top);
  if (baseSha === null) return [...map.features];
  const changed = [...new Set([...(diffNames(top, baseSha, headSha) || []), ...changedPaths(top, null)])];
  const mapMoved = changed.includes(mapRel) || (diffNames(top, baseSha, 'HEAD') || []).includes(mapRel); // also a map commit made after the recorded head
  if (mapMoved || uncoveredCliFiles(map.features, changed).length > 0) return [...map.features];
  return map.features.filter((f) => [...f.paths, ...(f.load_only || [])].some((g) => changed.some((p) => pathMatches(g, p))));
}

/** Code for staleness: everything outside `.a1/`, plus the map file and `.a1/verify/**` (the entries' fixtures). */
function isStaleMaker(p, self, mapRel) {
  if (p === self) return false;
  return !p.startsWith(A1_PREFIX) || p === mapRel || p.startsWith(VERIFY_DIR_PREFIX);
}

function recordCurrent(rec, top, self, mapRel) {
  if (!rec || typeof rec.head_sha !== 'string' || !SHA_RE.test(rec.head_sha)) return false;
  const names = diffNames(top, rec.head_sha, 'HEAD');
  return names !== null && !names.some((p) => isStaleMaker(p, self, mapRel));
}

/** No map file: only a configured `feature_verify` makes that a finding (an unconfigured project keeps today's output). */
function missingMap(cfg, rel) {
  if (!cfg || cfg.feature_verify === undefined) return null;
  const note = `feature_map_missing: ${rel}`;
  if (readFeatureConfig(cfg).feature_verify === 'block') return { exit: 1, reasons: ['feature_map_missing'], warnings: [], detail: [note], affected: [] };
  return { exit: 0, reasons: [], warnings: [note], affected: [] };
}

/**
 * @param {{top: string, abs: string, fm: object, headSha: string}} ctx repo root, VERIFICATION.md path and frontmatter, recorded head
 * @returns {null|{exit: number, reasons: string[], warnings: string[], affected: string[], detail?: string[]}} null when the project has no feature map
 * @throws {VerifyError} bad_config, bad_map, unsupported_kind (the caller reports exit 2)
 */
function featureVerifyCheck(ctx) {
  const cfg = readProjectConfig(ctx.top);
  const conf = readFeatureConfig(cfg);
  const loaded = loadFeatureMap(ctx.top, cfg);
  if (loaded === null) return missingMap(cfg, conf.feature_map);
  const mapRel = path.posix.normalize(conf.feature_map);
  const self = path.relative(fs.realpathSync(ctx.top), fs.realpathSync(ctx.abs)).split(path.sep).join('/');
  const { features: records, mapHash } = readRecord(ctx.fm);
  const affectedAll = affectedEntries(loaded.map, ctx.top, ctx.headSha, mapRel);
  const affected = affectedAll.filter(isRunnable);
  const hashOk = mapHash === loaded.hash;
  const usable = (e) => hashOk && records[e.id] && recordCurrent(records[e.id], ctx.top, self, mapRel);
  const missing = affectedAll.filter((e) => !isRunnable(e) || !usable(e)).map((e) => e.id);
  const failed = affected.filter((e) => !missing.includes(e.id) && !PASSING.includes(records[e.id].status)).map((e) => e.id);
  const reasons = [];
  const notes = [];
  if (missing.length > 0) { reasons.push('feature_verify_missing'); notes.push(`feature_verify_missing: ${missing.join(', ')}`); }
  if (failed.length > 0) { reasons.push('feature_verify_failed'); notes.push(`feature_verify_failed: ${failed.join(', ')}`); }
  const base = { affected: affectedAll.map((e) => e.id) };
  if (reasons.length === 0) return { exit: 0, reasons: [], warnings: [], ...base };
  if (conf.feature_verify === 'block') return { exit: 1, reasons, warnings: [], detail: notes, ...base };
  return { exit: 0, reasons: [], warnings: notes, ...base };
}

module.exports = { featureVerifyCheck };
