'use strict';

// ---------------------------------------------------------------------------
// `a1-tools disposition stale [--base <ref>] [--project <dir>]` — spec 045 FR-010..FR-014 (read-only).
// One JSON line classifies every NON-retired entry of `.a1/dispositions.json`:
//   stale        provably no longer needed (its finding or config change cannot occur any more)
//   live         the finding or config change is still there
//   unevaluated  this command cannot prove either way; the reason says why
// `stale` only appears where it is proven. Whatever is unclear (scan limit, dirty tree, unresolved base, a verify-config fingerprint
// that only a verify run computes, class_sweep, skip_increase) is `unevaluated`. The command never writes: it loads the store
// with loadEntries (no lock, no .a1 directory) and reads git and the working tree.
// Exit 0 report / 2 usage, unreadable store. Retirement is a separate, explicit act (`disposition retire`).
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const S = require('./disposition-store.cjs');

const DEFAULT_BASE = 'origin/main';
const STALE = 'stale';
const LIVE = 'live';
const UNEVALUATED = 'unevaluated';
const STALE_FLAGS = { base: 'string', project: 'string' };
const MAX_CONFIG_BYTES = 1024 * 1024; // the same cap verify run applies to a verify.json read from a commit
const VERIFY_RULE = 'verify-config';

const verdict = (status, reason) => ({ status, reason });

/** Lazy: disposition.cjs dispatches to this module, so it cannot be required at load time. */
function cli() { return require('./disposition.cjs')._cli; }

/** Merge-base sha of `base` and HEAD, or null when it cannot be resolved (config entries then become base_unresolved). */
function mergeBaseOf(project, base) {
  const vb = require('./verify-base.cjs');
  try { return vb.resolveMergeBase(project, base); } catch (e) {
    if (e instanceof vb.VerifyError) return null;
    throw e;
  }
}

/** True when the working tree has a change to a tracked file (D3). null when git cannot say. Does not refresh .git/index (SEC-2). */
function isDirty(project) {
  const out = require('./verify-base.cjs').gitPinned(project, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=no']); // SEC-2: git status would refresh .git/index; gitPinned drops GIT_OPTIONAL_LOCKS from the environment, so the flag carries it. Every other git call here is read-only plumbing
  return out === null ? null : out.trim() !== '';
}

/** One verdict for all fidelity entries from the full scan: dirty_tree, scan_limit, scan_failed, or the fingerprint set. */
function fidelityScan(project, scanOpts) {
  const dirty = isDirty(project);
  if (dirty === null) return { all: verdict(UNEVALUATED, 'scan_failed') };
  if (dirty) return { all: verdict(UNEVALUATED, 'dirty_tree') };
  let r;
  try { r = require('./test-fidelity.cjs').fullScan(project, scanOpts); } catch (_e) { return { all: verdict(UNEVALUATED, 'scan_failed') }; }
  if (r.limit !== undefined) return { all: verdict(UNEVALUATED, 'scan_limit') };
  return { fingerprints: r.fingerprints };
}

function fidelityVerdict(scanned, entry) {
  if (scanned.all) return scanned.all;
  return scanned.fingerprints.has(entry.fingerprint) ? verdict(LIVE, 'finding_at_head') : verdict(STALE, 'no_finding_at_head');
}

/** `.a1/verify.json` text of a commit as the verify run would read it; null = absent there; throws on a bad or oversized file. */
function verifyConfigAt(project, sha) {
  const vb = require('./verify-base.cjs');
  const text = require('./verify-config-file.cjs').configTextAt(project, sha);
  if (text !== null && Buffer.byteLength(text) > MAX_CONFIG_BYTES) throw new vb.VerifyError('bad_config', 'verify.json is larger than 1 MiB');
  return vb.parseVerifyJson(text, 'commit');
}

/** D1: verify-config is stale only with identical trees, live only on the fingerprint vb.configChange computes, otherwise unproven. */
function verifyConfigVerdict(project, mb, entry) {
  const vb = require('./verify-base.cjs');
  const treeOf = (rev) => vb.gitPinned(project, ['rev-parse', '--verify', `${rev}^{tree}`]);
  const mbTree = treeOf(mb);
  const headTree = treeOf('HEAD');
  if (mbTree === null || headTree === null) return verdict(UNEVALUATED, 'needs_verify_run');
  if (mbTree.trim() === headTree.trim()) return verdict(STALE, 'no_config_change');
  try {
    const change = vb.configChange(verifyConfigAt(project, mb), verifyConfigAt(project, 'HEAD'));
    if (change !== null && change.fingerprint === entry.fingerprint) return verdict(LIVE, 'fingerprint_matches');
  } catch (e) {
    if (!(e instanceof vb.VerifyError)) throw e;
  }
  return verdict(UNEVALUATED, 'needs_verify_run');
}

/** FR-012: fidelity-config / probes-config come from the merge-check guard; verify-config follows D1. */
function configVerdict(project, mb, guards, entry) {
  if (mb === null) return verdict(UNEVALUATED, 'base_unresolved');
  const { rule } = S.parseFingerprint(entry.fingerprint);
  if (rule === VERIFY_RULE) return verifyConfigVerdict(project, mb, entry);
  const state = guards.get(rule);
  if (state === undefined || state === null) return verdict(STALE, 'no_config_change');
  if (state.unreadable) return verdict(UNEVALUATED, 'scan_failed'); // SEC-3: a tree or attribute set that cannot be read proves nothing
  if (state.notClearable) return verdict(UNEVALUATED, 'link_not_clearable'); // the guarded file or `.a1` is a symlink/gitlink/submodule in HEAD: no entry can clear it
  return state.fingerprint === entry.fingerprint ? verdict(LIVE, 'fingerprint_matches') : verdict(STALE, 'fingerprint_differs');
}

/**
 * The report for `project` against `base`. Pure over git and the working tree; writes nothing.
 * @param {string} project @param {string} base @param {{scan?: {maxFiles?: number, deadlineMs?: number}}} [opts] scan limits (function options, fixtures)
 */
function staleReport(project, base, opts = {}) {
  const all = S.loadEntries(project);
  const open = all.filter((e) => !S.isRetired(e));
  const needs = (kind) => open.some((e) => e.kind === kind);
  const scanned = needs('fidelity') ? fidelityScan(project, opts.scan) : null;
  const mb = needs('config_change') ? mergeBaseOf(project, base) : null;
  const guards = mb === null ? new Map() : require('./pr-merge-guards.cjs').configGuardStates(project, mb);
  const decide = (e) => {
    if (e.kind === 'fidelity') return fidelityVerdict(scanned, e);
    if (e.kind === 'config_change') return configVerdict(project, mb, guards, e);
    return verdict(UNEVALUATED, e.kind === 'class_sweep' ? 'needs_bug_files' : 'needs_verify_run');
  };
  const entries = open.map((e) => ({ kind: e.kind, fingerprint: e.fingerprint, ...decide(e) })); // key order of FR-010
  const count = (status) => entries.filter((e) => e.status === status).length;
  const summary = { total: all.length, retired: all.length - open.length, stale: count(STALE), live: count(LIVE), unevaluated: count(UNEVALUATED) };
  return { ok: true, action: 'stale', base, summary, entries };
}

/** @param {string[]} args @param {{scan?: object}} [opts] */
function cmdStale(args, opts = {}) {
  const { parseStrict, projectOf, emit, UsageError } = cli();
  const flags = parseStrict(args, STALE_FLAGS, 0);
  for (const k of Object.keys(STALE_FLAGS)) if (flags[k] === undefined && args.includes(`--${k}`)) throw new UsageError(`--${k} needs a value`); // a trailing flag parses as undefined
  const project = projectOf(flags);
  const base = flags.base === undefined ? DEFAULT_BASE : flags.base;
  emit(staleReport(fs.realpathSync(path.resolve(project)), base, opts), 0);
}

module.exports = { cmdStale, staleReport, DEFAULT_BASE };
