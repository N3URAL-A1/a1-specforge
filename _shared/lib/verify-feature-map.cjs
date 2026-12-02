'use strict';

// Feature map for `a1-tools verify map|feature` (spec 033, FR-002, FR-005, FR-010).
//
// The map is one JSON file (default `.a1/verify/feature-map.json`):
//   { "schema_version": 1, "features": [ { id, title, kind, reach?, expect?, paths, load_only?, spec?, timeout_ms?, proposed? } ] }
// `load_only` (globs, validated like `paths`): modules the entry loads (the runner `require`s them after the entry's command) but whose
// behaviour it does not probe. They count as covered for `verify map check` but are reported there as a map gap.
// `kind` is closed to `cli` in this feature: any other kind throws `unsupported_kind` before any other
// per-entry check, so a later adapter adds a kind without a schema version bump. `reach` is an argv array,
// never a shell string. An entry without `reach` (a `proposed` entry from `verify map init`) is valid here;
// the runner reports it `unrunnable`.
//
// The two optional `.a1/verify.json` keys `feature_map` and `feature_verify` are read ONLY here, so
// `verify run` never sees them. Every function returns new frozen objects and never mutates its input.
// Failures throw VerifyError; the CLI layer maps them to exit 2 with the reason as the named error.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { VerifyError } = require('./verify-base.cjs');
const { MAX_TIMEOUT_MS } = require('./verify-run.cjs');

const SCHEMA_VERSION = 1;
const DEFAULT_MAP_PATH = '.a1/verify/feature-map.json';
const KINDS = Object.freeze(['cli']);
const FEATURE_VERIFY_MODES = Object.freeze(['warn', 'block']);
const DEFAULT_FEATURE_VERIFY = 'warn';
const MAX_MAP_BYTES = 1024 * 1024;
const MAX_CONFIG_BYTES = 1024 * 1024;
const MAX_FEATURES = 1000;
const MAX_LIST_ITEMS = 200;
const MAX_STRING = 4096;
const MAX_EXIT_CODE = 255;
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TOP_KEYS = Object.freeze(['schema_version', 'features']);
const ENTRY_KEYS = Object.freeze(['id', 'title', 'kind', 'reach', 'expect', 'paths', 'spec', 'timeout_ms', 'proposed', 'load_only']);
const EXPECT_KEYS = Object.freeze(['exit', 'stdout']);

const bad = (message) => new VerifyError('bad_map', message);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const plainString = (v) => typeof v === 'string' && v !== '' && v.length <= MAX_STRING && !v.includes('\0');

function unsafeRelPath(p) {
  return !plainString(p) || path.isAbsolute(p) || p.includes('\\') || p.split('/').some((s) => s === '..' || s === '');
}

function checkKeys(obj, allowed, where) {
  const extra = Object.keys(obj).filter((k) => !allowed.includes(k));
  if (extra.length > 0) throw bad(`${where}: unknown key ${JSON.stringify(extra[0])}`);
}

function checkReach(reach, where) {
  if (!Array.isArray(reach)) throw bad(`${where}: reach must be an argv array, not ${typeof reach}`);
  if (reach.length === 0 || reach.length > MAX_LIST_ITEMS) throw bad(`${where}: reach must hold 1..${MAX_LIST_ITEMS} items`);
  if (!reach.every((a) => typeof a === 'string' && a.length <= MAX_STRING && !a.includes('\0')) || !plainString(reach[0])) {
    throw bad(`${where}: reach items must be strings and reach[0] a non-empty executable`);
  }
  return Object.freeze([...reach]);
}

function checkExpect(expect, where) {
  if (!isObj(expect)) throw bad(`${where}: expect must be an object`);
  checkKeys(expect, EXPECT_KEYS, `${where}.expect`);
  if (!Number.isInteger(expect.exit) || expect.exit < 0 || expect.exit > MAX_EXIT_CODE) throw bad(`${where}: expect.exit must be an integer in 0..${MAX_EXIT_CODE}`);
  if (expect.stdout === undefined) return Object.freeze({ exit: expect.exit });
  if (!plainString(expect.stdout)) throw bad(`${where}: expect.stdout must be a non-empty pattern string`);
  try { new RegExp(expect.stdout); } catch (e) { throw bad(`${where}: expect.stdout is not a valid pattern: ${e.message}`); }
  return Object.freeze({ exit: expect.exit, stdout: expect.stdout });
}

function checkPaths(paths, where) {
  if (!Array.isArray(paths) || paths.length > MAX_LIST_ITEMS) throw bad(`${where}: paths must be an array of at most ${MAX_LIST_ITEMS} globs`);
  for (const p of paths) if (unsafeRelPath(p)) throw bad(`${where}: unsafe path glob ${JSON.stringify(p)}`);
  return Object.freeze([...paths]);
}

function validateEntry(e, i) {
  const where = `features[${i}]`;
  if (!isObj(e)) throw bad(`${where} must be an object`);
  checkKeys(e, ENTRY_KEYS, where);
  if (typeof e.id !== 'string' || !ID_RE.test(e.id) || e.id.length > 100) throw bad(`${where}: id must be kebab-case (a-z, 0-9, single hyphens)`);
  if (!plainString(e.title)) throw bad(`${where} (${e.id}): title must be a non-empty string`);
  const w = `${where} (${e.id})`;
  if (!KINDS.includes(e.kind)) throw bad(`${w}: kind is required`);
  const out = { id: e.id, title: e.title, kind: e.kind, paths: checkPaths(e.paths, w) };
  if (e.reach !== undefined) {
    out.reach = checkReach(e.reach, w);
    if (e.expect === undefined) throw bad(`${w}: expect is required when reach is set`);
  }
  if (e.expect !== undefined) out.expect = checkExpect(e.expect, w);
  if (e.load_only !== undefined) out.load_only = checkPaths(e.load_only, `${w}.load_only`);
  if (e.spec !== undefined) {
    if (!plainString(e.spec)) throw bad(`${w}: spec must be a non-empty string`);
    out.spec = e.spec;
  }
  if (e.timeout_ms !== undefined) {
    if (!Number.isInteger(e.timeout_ms) || e.timeout_ms < 1 || e.timeout_ms > MAX_TIMEOUT_MS) throw bad(`${w}: timeout_ms must be an integer in 1..${MAX_TIMEOUT_MS}`);
    out.timeout_ms = e.timeout_ms;
  }
  if (e.proposed !== undefined) {
    if (typeof e.proposed !== 'boolean') throw bad(`${w}: proposed must be a boolean`);
    out.proposed = e.proposed;
  }
  return Object.freeze(out);
}

/**
 * Validates a parsed map and returns a frozen copy.
 * @param {unknown} obj
 * @returns {Readonly<{schema_version: number, features: ReadonlyArray<object>}>}
 * @throws {VerifyError} `unsupported_kind` (kind outside KINDS, checked first) or `bad_map`
 */
function validateFeatureMap(obj) {
  if (!isObj(obj)) throw bad('the feature map must be a JSON object');
  checkKeys(obj, TOP_KEYS, 'map');
  if (obj.schema_version !== SCHEMA_VERSION) throw bad(`schema_version must be ${SCHEMA_VERSION}`);
  if (!Array.isArray(obj.features) || obj.features.length > MAX_FEATURES) throw bad(`features must be an array of at most ${MAX_FEATURES} entries`);
  obj.features.forEach((e, i) => {
    if (isObj(e) && e.kind !== undefined && !KINDS.includes(e.kind)) {
      throw new VerifyError('unsupported_kind', `features[${i}]${typeof e.id === 'string' ? ` (${e.id})` : ''}: kind ${JSON.stringify(e.kind)} is not supported (only ${KINDS.map((k) => JSON.stringify(k)).join(', ')})`);
    }
  });
  const features = obj.features.map(validateEntry);
  const seen = new Set();
  for (const f of features) {
    if (seen.has(f.id)) throw bad(`duplicate feature id ${JSON.stringify(f.id)}`);
    seen.add(f.id);
  }
  return Object.freeze({ schema_version: SCHEMA_VERSION, features: Object.freeze(features) });
}

/**
 * The two optional `.a1/verify.json` keys of this feature.
 * @param {object|null|undefined} cfg parsed `.a1/verify.json`
 * @returns {Readonly<{feature_map: string, feature_verify: 'warn'|'block'}>}
 * @throws {VerifyError} `bad_config`
 */
function readFeatureConfig(cfg) {
  if (cfg !== null && cfg !== undefined && !isObj(cfg)) throw new VerifyError('bad_config', '.a1/verify.json must be an object');
  const c = cfg || {};
  let featureMap = DEFAULT_MAP_PATH;
  if (c.feature_map !== undefined) {
    if (unsafeRelPath(c.feature_map)) throw new VerifyError('bad_config', 'feature_map must be a repo-relative path without ".." segments');
    featureMap = c.feature_map;
  }
  let mode = DEFAULT_FEATURE_VERIFY;
  if (c.feature_verify !== undefined) {
    if (!FEATURE_VERIFY_MODES.includes(c.feature_verify)) throw new VerifyError('bad_config', `feature_verify must be one of ${FEATURE_VERIFY_MODES.join(', ')}`);
    mode = c.feature_verify;
  }
  return Object.freeze({ feature_map: featureMap, feature_verify: mode });
}

/** Parsed `.a1/verify.json` of a project (null = none); size-capped; malformed content throws `bad_config`. */
function readProjectConfig(project) {
  const file = path.join(project, '.a1', 'verify.json');
  let st;
  try { st = fs.statSync(file); } catch (_e) { return null; }
  if (!st.isFile() || st.size > MAX_CONFIG_BYTES) throw new VerifyError('bad_config', '.a1/verify.json is not a readable regular file under 1 MiB');
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    throw new VerifyError('bad_config', `.a1/verify.json is not valid JSON: ${e.message}`);
  }
  if (!isObj(cfg)) throw new VerifyError('bad_config', '.a1/verify.json must be an object');
  return cfg;
}

/** sha256 (hex) of the map file text; the cache key part of FR-006. */
function mapHash(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/**
 * Loads and validates the feature map of a project.
 * @param {string} project absolute repo root
 * @param {object|null} cfg parsed `.a1/verify.json`
 * @returns {Readonly<{path: string, hash: string, map: object}>|null} null when the map file does not exist
 * @throws {VerifyError} `bad_config`, `bad_map`, `unsupported_kind`
 */
function loadFeatureMap(project, cfg) {
  const rel = readFeatureConfig(cfg).feature_map;
  const file = path.resolve(project, rel);
  let st;
  try { st = fs.lstatSync(file); } catch (_e) { return null; }
  let real;
  try { real = fs.realpathSync(file); } catch (e) { throw bad(`the feature map ${rel} cannot be resolved: ${e.message}`); }
  const root = fs.realpathSync(project);
  if (real !== root && !real.startsWith(root + path.sep)) throw bad(`the feature map ${rel} resolves outside the project`);
  st = fs.statSync(real);
  if (!st.isFile()) throw bad(`the feature map ${rel} is not a regular file`);
  if (st.size > MAX_MAP_BYTES) throw bad(`the feature map ${rel} is larger than 1 MiB`);
  const text = fs.readFileSync(real, 'utf8');
  let parsed;
  try { parsed = JSON.parse(text); } catch (e) { throw bad(`the feature map ${rel} is not valid JSON: ${e.message}`); }
  return Object.freeze({ path: file, hash: mapHash(text), map: validateFeatureMap(parsed) });
}

/** `*` stays inside one path segment, `**` crosses segments, everything else is literal. */
function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      const slash = glob[i + 2] === '/';
      re += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (c === '*') re += '[^/]*';
    else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** @returns {boolean} true when the repo-relative `file` matches `glob` */
function pathMatches(glob, file) {
  return globToRegExp(glob).test(file);
}

const CLI_FILE_RE = /^_shared\/(?:.*\/)?[^/]+\.cjs$/;

/**
 * CLI source files (`_shared/**\/*.cjs`, the dispatcher included) among `files` that no entry's `paths` match. A change to
 * one of them cannot be mapped to a feature, so `--affected` must not silently skip it (PR #158 review, M4).
 * @param {ReadonlyArray<{paths: ReadonlyArray<string>}>} features
 * @param {ReadonlyArray<string>} files repo-relative paths
 * @returns {string[]} sorted, unique
 */
function uncoveredCliFiles(features, files) {
  const globs = features.flatMap((f) => [...f.paths, ...(f.load_only || [])]).map((g) => globToRegExp(g));
  return [...new Set(files.filter((p) => CLI_FILE_RE.test(p) && !globs.some((re) => re.test(p))))].sort();
}

/** Files matched by an entry's `load_only` globs only (not by its `paths`): modules the entry loads but whose behaviour it does not probe. */
function loadOnlyFiles(entry, files) {
  const own = (entry.paths || []).map((g) => globToRegExp(g));
  return (entry.load_only || []).length === 0 ? [] : files.filter((f) => entry.load_only.some((g) => pathMatches(g, f)) && !own.some((re) => re.test(f)));
}

module.exports = {
  uncoveredCliFiles, loadOnlyFiles,
  KINDS, SCHEMA_VERSION, DEFAULT_MAP_PATH, FEATURE_VERIFY_MODES,
  loadFeatureMap, validateFeatureMap, readFeatureConfig, readProjectConfig, pathMatches, mapHash,
};
