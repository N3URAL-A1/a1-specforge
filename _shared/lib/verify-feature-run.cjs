'use strict';

// Runner for `a1-tools verify feature` (spec 033, FR-004, FR-006): selection, isolated execution, result cache.
//
// Entries run as argv without a shell (through `runCommand` of verify-run.cjs: detached process group, group SIGKILL
// on timeout), cwd = repo root, env without the vault variables (the group runner drops them via its suiteEnv) and a
// fresh TMPDIR per run that is removed in `finally`. A single failed attempt is retried once through the
// `settle()` rule of verify-base.cjs; red-then-green settles `flaky` (reported, not a failure).
// Every function returns new objects; nothing here mutates its input.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const vb = require('./verify-base.cjs');
const rmGuard = require('./rm-guard.cjs');
const vm = require('vm');
const { VerifyError, runCommand, statusPaths, resolveBase } = require('./verify-run.cjs');
const { gitRaw, headSha, diffNames } = require('./verify-check.cjs');
const { pathMatches, uncoveredCliFiles, loadOnlyFiles } = require('./verify-feature-map.cjs');
const { listFiles } = require('./verify-map-cli.cjs');

const DEFAULT_TIMEOUT_MS = 60 * 1000;
const KIND_PLAIN = 'custom'; // no reporter flags are injected into a map entry's argv
const CACHE_PREFIX = 'feature-';
const MAX_STDOUT_BYTES = 1024 * 1024;
const MAX_FALLBACK_FILES = 20;
const REGEX_TIMEOUT_MS = 500;
const FEATURE_TMP_PREFIX = 'a1-fx-feature-';
const LOAD_STEP_JS = 'for (const f of process.argv.slice(1)) require(require("path").resolve(f))';
const LOAD_ONLY_FAILED = 'load_only_failed';

const isRunnable = (e) => e.proposed !== true && Array.isArray(e.reach);

/** Committed changes since `baseSha` plus the working-tree changes. */
function changedPaths(project, baseSha) {
  const committed = baseSha ? diffNames(project, baseSha, 'HEAD') || [] : [];
  return [...new Set([...committed, ...statusPaths(project)])];
}

/**
 * Which entries to run.
 * @param {{features: ReadonlyArray<object>}} map
 * @param {{mode: 'id'|'all'|'affected', id?: string, base?: string, project: string, mapFile?: string}} sel
 * @returns {{entries: object[], selection: 'id'|'all'|'affected'|'all_fallback', base_sha: string|null, fallback_files?: string[]}}
 *   `all_fallback`: the diff holds a CLI file that no entry's paths match, so every entry runs (PR #158 review, M4)
 * @throws {VerifyError} usage (unknown id), base_unresolved
 */
function selectEntries(map, sel) {
  if (sel.mode === 'id') {
    const hit = map.features.filter((f) => f.id === sel.id);
    if (hit.length === 0) throw new VerifyError('usage', `no feature ${JSON.stringify(sel.id)} in the map`);
    return { entries: hit, selection: 'id', base_sha: null };
  }
  if (sel.mode === 'all') return { entries: [...map.features], selection: 'all', base_sha: null };
  const baseSha = resolveBase(sel.project, sel.base);
  if (baseSha === null) return { entries: [...map.features], selection: 'all', base_sha: null };
  const changed = changedPaths(sel.project, baseSha);
  const mapRel = sel.mapFile ? path.relative(sel.project, sel.mapFile).split(path.sep).join('/') : null;
  // The map file itself changed: a path may have been re-pointed to an entry that passes, so every entry is affected.
  const uncovered = [...(mapRel !== null && changed.includes(mapRel) ? [mapRel] : []), ...uncoveredCliFiles(map.features, changed)];
  if (uncovered.length > 0) return { entries: [...map.features], selection: 'all_fallback', base_sha: baseSha, fallback_files: uncovered.slice(0, MAX_FALLBACK_FILES) };
  const globsOf = (f) => [...f.paths, ...(f.load_only || [])];
  const entries = map.features.filter((f) => globsOf(f).some((g) => changed.some((p) => pathMatches(g, p))));
  const loadOnly = [...new Set(entries.flatMap((f) => loadOnlyFiles(f, changed)))].sort().slice(0, MAX_FALLBACK_FILES);
  return { entries, selection: 'affected', base_sha: baseSha, ...(loadOnly.length > 0 ? { load_only_files: loadOnly } : {}) };
}

function readStdout(file) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return '';
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(Math.min(st.size, MAX_STDOUT_BYTES));
      fs.readSync(fd, buf, 0, buf.length, 0);
      return buf.toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch (_e) { return ''; }
}

/** True/false when the pattern matches; null when evaluating it exceeded REGEX_TIMEOUT_MS (a catastrophic pattern must not hang the runner). */
function boundedTest(pattern, text) {
  try {
    return vm.runInNewContext('new RegExp(p).test(t)', { p: pattern, t: text }, { timeout: REGEX_TIMEOUT_MS });
  } catch (_e) { return null; }
}

function failureReason(rec, expect, stdout) {
  if (rec.timed_out) return 'timeout';
  if (rec.signal !== null) return 'signal';
  if (rec.exit_code !== expect.exit) return 'command_failed';
  if (expect.stdout !== undefined) {
    const hit = boundedTest(expect.stdout, stdout);
    if (hit === null) return 'stdout_regex_timeout';
    if (!hit) return 'stdout_mismatch';
  }
  return null;
}

/**
 * After the entry's own command passed: `require` every `.cjs` module of its `load_only` globs in one node child. A module that throws
 * on load fails the entry (`load_only_failed`); the entry's own exit code and stdout check were already judged.
 */
function loadStepPasses(entry, project, tmp, label, env, files) {
  const targets = loadOnlyFiles(entry, files).filter((f) => f.endsWith('.cjs'));
  if (targets.length === 0) return true;
  const cmd = { id: `${entry.id}-load`, argv: ['node', '-e', LOAD_STEP_JS, ...targets], kind: KIND_PLAIN, timeoutMs: entry.timeout_ms || DEFAULT_TIMEOUT_MS };
  try {
    const rec = runCommand(cmd, project, tmp, `${label}-load`, env);
    return rec.exit_code === 0 && rec.signal === null && !rec.timed_out;
  } catch (e) {
    if (!(e instanceof VerifyError) || e.reason !== 'spawn_failed') throw e;
    return false;
  }
}

/** One attempt: a finished record with `reason` (null = matches `expect`). */
function attempt(entry, project, tmp, label, env, files) {
  const cmd = { id: entry.id, argv: entry.reach, kind: KIND_PLAIN, timeoutMs: entry.timeout_ms || DEFAULT_TIMEOUT_MS };
  let rec;
  try { rec = runCommand(cmd, project, tmp, label, env); } catch (e) {
    if (!(e instanceof VerifyError) || e.reason !== 'spawn_failed') throw e;
    return { id: entry.id, argv: entry.reach, exit_code: null, signal: null, timed_out: false, duration_ms: 0, reason: 'spawn_failed', failed_ids: [entry.id] };
  }
  let reason = failureReason(rec, entry.expect, readStdout(path.join(tmp, `stdout-${label}`)));
  if (reason === null && !loadStepPasses(entry, project, tmp, label, env, files)) reason = LOAD_ONLY_FAILED;
  return { ...rec, reason, failed_ids: reason === null ? [] : [entry.id] };
}

function runEntry(entry, project, tmp, env, files) {
  if (!isRunnable(entry)) return { id: entry.id, status: 'unrunnable', exit_code: null, reason: entry.proposed === true ? 'proposed' : 'no_reach', duration_ms: 0, retried: false };
  const first = attempt(entry, project, tmp, `${entry.id}-1`, env, files);
  const settled = vb.settle(first, () => attempt(entry, project, tmp, `${entry.id}-2`, env, files), null, [entry.id]);
  const flaky = settled.reason === null && settled.flaky_ids.includes(entry.id);
  let status = 'fail';
  if (settled.reason === null) status = flaky ? 'flaky' : 'pass';
  else if (settled.reason === 'timeout') status = 'timeout';
  return { id: entry.id, status, exit_code: settled.exit_code, reason: settled.reason, duration_ms: settled.duration_ms, retried: settled.retried };
}

/**
 * Runs the entries one after another in one fresh temp dir, removed on every way out.
 * @returns {object[]} one result per entry: { id, status: pass|flaky|fail|timeout|unrunnable, exit_code, reason, duration_ms, retried }
 */
function executeEntries(entries, project) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), FEATURE_TMP_PREFIX)));
  const release = vb.cleanupOnExit(tmp);
  try {
    const env = { ...process.env, TMPDIR: tmp };
    const files = entries.some((e) => (e.load_only || []).length > 0) ? listFiles(project) : [];
    return entries.map((e) => runEntry(e, project, tmp, env, files));
  } finally {
    rmGuard.rmTree(tmp, { roots: [vb.tmpRoot()], prefix: FEATURE_TMP_PREFIX, force: true });
    release();
  }
}

function cacheKey(mapHash, entries) {
  const h = crypto.createHash('sha256').update(JSON.stringify([mapHash, process.version, entries.map((e) => e.id)])).digest('hex');
  return `${CACHE_PREFIX}${h.slice(0, 32 - CACHE_PREFIX.length)}`;
}

/** Clean = no code change and no change to the map or its fixtures (the map may live outside .a1/verify/): an entry's verdict depends on them (PR #158 review, M2). */
function cleanTree(project, mapFile) {
  const mapRel = path.relative(project, mapFile).split(path.sep).join('/');
  const status = statusPaths(project);
  return vb.dirtyPaths(status).length === 0 && !status.includes(mapRel); // dirtyPaths already counts everything under .a1/verify/
}

/** Cached all-pass results for exactly this HEAD + map + entry set, or null. Never hits on a dirty tree. */
function readFeatureCache(project, sha, mapHash, entries, mapFile) {
  if (sha === null || entries.length === 0 || !cleanTree(project, mapFile)) return null;
  const hit = vb.readCache(project, sha, cacheKey(mapHash, entries), entries);
  if (hit === null) return null;
  return entries.map((e) => ({ ...hit[e.id].raw, id: e.id }));
}

/** Stores an all-`pass` result set; anything else (fail, flaky, unrunnable) is never cached. */
function writeFeatureCache(project, sha, mapHash, entries, results, mapFile) {
  if (sha === null || entries.length === 0 || !cleanTree(project, mapFile)) return false;
  if (!results.every((r) => r.status === 'pass')) return false;
  const stored = Object.fromEntries(results.map((r) => [r.id, { raw: r }]));
  vb.writeCache(project, sha, cacheKey(mapHash, entries), stored);
  return true;
}

/** Record scope: `all` for a full run (also the all_fallback), `id` for one named entry, `affected` otherwise. */
function scopeOf(sel) {
  if (sel.selection === 'id') return 'id';
  return sel.selection === 'affected' ? 'affected' : 'all';
}

/**
 * Selects, runs (or serves from cache) and verdicts. Exit: 0 all pass/flaky, 1 any fail/timeout or an unrunnable entry
 * under `all`/`id`; an `affected` selection only lists unrunnable entries.
 * @param {{path: string, hash: string, map: object}} loaded result of loadFeatureMap
 * @param {{mode: string, id?: string, base?: string, noCache: boolean, project: string}} opts
 */
function runFeatures(loaded, opts) {
  const sel = selectEntries(loaded.map, { ...opts, mapFile: loaded.path });
  const sha = headSha(opts.project);
  const cached = opts.noCache ? null : readFeatureCache(opts.project, sha, loaded.hash, sel.entries, loaded.path);
  const results = cached || executeEntries(sel.entries, opts.project);
  const wrote = !opts.noCache && cached === null && writeFeatureCache(opts.project, sha, loaded.hash, sel.entries, results, loaded.path);
  const failed = results.some((r) => r.status === 'fail' || r.status === 'timeout');
  const strictUnrunnable = opts.mode !== 'affected' && results.some((r) => r.status === 'unrunnable');
  let cache = 'miss';
  if (opts.noCache) cache = 'off';
  else if (cached !== null) cache = 'hit';
  return {
    exit: failed || strictUnrunnable ? 1 : 0,
    selection: sel.selection, scope: scopeOf(sel), base_sha: sel.base_sha, head_sha: sha,
    ...(sel.fallback_files ? { fallback_files: sel.fallback_files } : {}),
    ...(sel.load_only_files ? { load_only_files: sel.load_only_files } : {}),
    map_hash: loaded.hash, cache, cache_written: wrote, features: results,
  };
}

module.exports = { selectEntries, executeEntries, runFeatures, resolveBase, changedPaths, isRunnable, DEFAULT_TIMEOUT_MS };
