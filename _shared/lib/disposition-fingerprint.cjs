'use strict';

// ---------------------------------------------------------------------------
// `a1-tools disposition fingerprint --kind config_change [--base <ref>] [--project <dir>]` (read-only).
// Prints the fingerprint `verify run --base` / `pr merge-check` would report as config_changed.fingerprint for
// `.a1/verify.json`, without running a suite. The change is chosen by the run's own two functions (verify-run.cjs
// baseConfigGuard + selectBasePlan: vb.configChange, plus the wrapper bootstrap and autodetect cases); nothing is recomputed.
// Base and merge-base as in `disposition stale`; head is the committed HEAD, never the work tree. No write, no lock.
// Exit 0 report / 2 usage, unresolved base, or a config the run itself would refuse.
// ---------------------------------------------------------------------------

const fs = require('fs');
const { DEFAULT_BASE } = require('./disposition-stale.cjs');

const KIND = 'config_change';
const FINGERPRINT_FLAGS = { kind: 'string', base: 'string', project: 'string' };
const DIRTY_HINT = '.a1/verify.json in the work tree or index differs from HEAD: the fingerprint covers the committed state only';

/** Lazy: disposition.cjs dispatches to this module, so it cannot be required at load time. */
function cli() { return require('./disposition.cjs')._cli; }

/** True when .a1/verify.json differs from HEAD (index, work tree, untracked or ignored). Does not refresh .git/index. */
function isConfigDirty(project, vb) {
  const out = vb.gitPinned(project, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=all', '--ignored', '--', vb.CONFIG_FILE]);
  if (out === null) throw new vb.VerifyError('git_failed', `git status of ${vb.CONFIG_FILE} failed`);
  return out.trim() !== '';
}

/** The run's choice. No verify.json change and no command set on either side: the run would not start, and there is no change to name. */
function chosenChange(run, project, mergeBase, head, guard) {
  try { return run.selectBasePlan(project, mergeBase, head, guard, null).change; } catch (e) { // null: no host filter, so nothing is probed or spawned
    if (e instanceof run.VerifyError && e.reason === 'no_test_command' && guard.change === null) return null;
    throw e;
  }
}

/** @param {string} project realpath @param {string} base ref. Pure over git; writes nothing. */
function fingerprintReport(project, base) {
  const vb = require('./verify-base.cjs');
  const run = require('./verify-run.cjs');
  const mergeBase = vb.resolveMergeBase(project, base);
  const head = vb.gitPinned(project, ['rev-parse', '--verify', 'HEAD^{commit}']).trim(); // resolveMergeBase proved HEAD
  const guard = run.baseConfigGuard(project, mergeBase, head);
  const change = chosenChange(run, project, mergeBase, head, guard);
  const dirty = isConfigDirty(project, vb);
  return {
    ok: true, kind: KIND, file: vb.CONFIG_FILE, base_ref: base, merge_base: mergeBase, head,
    changed: change !== null, fields: change === null ? [] : change.fields, fingerprint: change === null ? null : change.fingerprint,
    dirty, ...(dirty ? { hint: DIRTY_HINT } : {}),
  };
}

/** @param {string[]} args */
function cmdFingerprint(args) {
  const { parseStrict, projectOf, emit, UsageError } = cli();
  const flags = parseStrict(args, FINGERPRINT_FLAGS, 0);
  for (const k of Object.keys(FINGERPRINT_FLAGS)) if (flags[k] === undefined && args.includes(`--${k}`)) throw new UsageError(`--${k} needs a value`); // a trailing flag parses as undefined
  if (flags.kind !== KIND) throw new UsageError(`disposition fingerprint needs --kind ${KIND} (the only kind it computes)`);
  const project = fs.realpathSync(projectOf(flags));
  const { VerifyError } = require('./verify-base.cjs');
  try { emit(fingerprintReport(project, flags.base === undefined ? DEFAULT_BASE : flags.base), 0); } catch (e) {
    if (!(e instanceof VerifyError)) throw e;
    throw new UsageError(e.message.startsWith(`${e.reason}: `) ? e.message : `${e.reason}: ${e.message}`);
  }
}

module.exports = { cmdFingerprint };
