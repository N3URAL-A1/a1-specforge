'use strict';

// ---------------------------------------------------------------------------
// `a1-tools disposition fingerprint --kind config_change [--base <ref>] [--project <dir>]` (read-only).
// Prints the fingerprint `verify run --base` / `pr merge-check` would report as config_changed.fingerprint for
// `.a1/verify.json`, without running a suite. The change is chosen by the run's own two functions (verify-run.cjs
// baseConfigGuard + selectBasePlan: vb.configChange, plus the wrapper bootstrap and autodetect cases); nothing is recomputed.
// Base and merge-base as in `disposition stale`; head is the committed HEAD, never the work tree. No write, no lock, no lazy fetch,
// no `git status` and no filter. --base must be the PR's base branch: the value covers the head content and does not bind the base.
// It is the value of the local suite run; with ci_evidence `pr merge-check` may report no config change at all.
// inputs[] = the files the value was built from; dirty_files[] = those of them whose index entry or work-tree bytes differ from HEAD.
// Exit 0 report / 2 usage, not the top level of the work tree, unresolved base, missing object, or a config the run would refuse.
// ---------------------------------------------------------------------------

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DEFAULT_BASE } = require('./disposition-stale.cjs');

const KIND = 'config_change';
const FINGERPRINT_FLAGS = { kind: 'string', base: 'string', project: 'string' };
const DIRTY_HINT = 'dirty_files differ from HEAD: the fingerprint covers the committed state only. Index and raw work-tree bytes are compared without filters, '
  + 'so a file rewritten only by autocrlf or a clean filter reads as dirty too, and so does a link';

/** Lazy: disposition.cjs dispatches to this module, so it cannot be required at load time. */
function cli() { return require('./disposition.cjs')._cli; }

/** stdout of a pinned git call; a failure is an error of the command, never an empty answer. */
function gitOut(vb, project, args, reason = 'git_failed') {
  const out = vb.gitPinned(project, args);
  if (out === null) throw new vb.VerifyError(reason, `git ${args.join(' ').slice(0, 200)} failed`);
  return out;
}

/** The run reads paths relative to the project and the tree from the root: they agree only at the top level. */
function assertTopLevel(vb, project) {
  const out = vb.gitPinned(project, ['rev-parse', '--show-toplevel']);
  if (out === null) return; // no work tree: resolveMergeBase names that
  const top = fs.realpathSync(out.replace(/\n$/, ''));
  if (top !== project) throw new vb.VerifyError('not_top_level', `${project} is not the top level of its git work tree; use --project ${top}`);
}

/** path -> {mode, oid} of the records "<mode> [<type>] <oid> [<stage>]\t<path>" (ls-tree -z, ls-files -s -z). */
function gitEntries(out, oidAt) {
  return new Map(out.split('\0').filter(Boolean).map((rec) => {
    const tab = rec.indexOf('\t');
    const meta = rec.slice(0, tab).split(' ');
    return [rec.slice(tab + 1), { mode: meta[0], oid: meta[oidAt], stage: oidAt === 1 ? meta[2] : '0' }];
  }));
}

/** path -> blob id of the whole tree of `sha`; a missing tree object is an error (partial clone). */
function treeOf(vb, project, sha) {
  return gitEntries(gitOut(vb, project, ['ls-tree', '-r', '-z', sha], 'missing_object'), 2);
}

/** A file that the tree lists but the object store lacks must never read as "file absent". */
function assertPresent(vb, project, trees, reads) {
  for (const [sha, name] of reads) {
    const entry = trees.get(sha).get(name);
    if (entry && vb.gitPinned(project, ['cat-file', '-e', entry.oid]) === null) {
      throw new vb.VerifyError('missing_object', `${name} at ${sha.slice(0, 12)} is not in this clone (partial clone?): fetch it and run again`);
    }
  }
}

/** The run's choice. No verify.json change and no command set on either side: the run would not start, and there is no change to name. */
function chosenPlan(run, project, mergeBase, head, guard, onRead) {
  try { return run.selectBasePlan(project, mergeBase, head, guard, null, onRead); } catch (e) { // null: no host filter, so nothing is probed or spawned
    if (e instanceof run.VerifyError && e.reason === 'no_test_command' && guard.change === null) return { change: null };
    throw e;
  }
}

/** The change the run would name and the files its value (or its absence) was built from. */
function changeAndInputs(vb, project, mergeBase, head) {
  const run = require('./verify-run.cjs');
  const trees = new Map([mergeBase, head].map((sha) => [sha, treeOf(vb, project, sha)]));
  assertPresent(vb, project, trees, [[mergeBase, vb.CONFIG_FILE], [head, vb.CONFIG_FILE]]);
  const guard = run.baseConfigGuard(project, mergeBase, head);
  const reads = [];
  let sel;
  try { sel = chosenPlan(run, project, mergeBase, head, guard, (sha, name) => reads.push([sha, name])); } finally {
    assertPresent(vb, project, trees, reads); // also over an error: a blob read as absent can cause one
  }
  const more = [];
  if (guard.change === null) { // no verify.json change: the value, or "no change", comes from the detection
    more.push(...reads.map(([, name]) => name));
    if (sel.change !== null) more.push(...sel.plan.commands.filter((c) => c.file).map((c) => c.file));
  }
  else if (sel.detected) more.push(...reads.map(([, name]) => name)); // verify.json changed and the detection is bound into the value
  if (sel.bootstrap) more.push(...require('./verify-wrapper.cjs').effectiveGuardPaths(project, sel.plan.wrapperPolicy, [head]));
  const rest = [...new Set(more)].filter((n) => n !== vb.CONFIG_FILE).sort();
  return { change: sel.change, inputs: [vb.CONFIG_FILE, ...rest] };
}

/** Every non-directory below `rel` in the work tree (a link is listed, never followed). */
function workTreeFiles(project, rel) {
  let st;
  try { st = fs.lstatSync(path.join(project, rel)); } catch (e) { return e.code === 'ENOENT' || e.code === 'ENOTDIR' ? [] : [rel]; }
  if (!st.isDirectory()) return [rel];
  try {
    return fs.readdirSync(path.join(project, rel)).filter((n) => n !== '.git').flatMap((n) => workTreeFiles(project, path.posix.join(rel, n)));
  } catch (_e) { return [rel]; }
}

/** Blob id of the raw bytes (no filter, no eol conversion); null for anything but a readable regular file reached without a link. */
function rawBlobId(project, rel, algorithm) {
  const abs = path.join(project, rel);
  try {
    if (!fs.lstatSync(abs).isFile() || fs.realpathSync(abs) !== abs) return null;
    const bytes = fs.readFileSync(abs);
    return crypto.createHash(algorithm).update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  } catch (_e) { return null; }
}

/** The files at or below the inputs that differ from HEAD in the index or in the work tree. No `git status`: no filter, no index refresh. */
function dirtyFiles(vb, project, head, inputs) {
  const algorithm = head.length === 40 ? 'sha1' : 'sha256';
  const dirty = new Set();
  for (const input of inputs) {
    const committed = gitEntries(gitOut(vb, project, ['ls-tree', '-r', '-z', head, '--', input]), 2);
    const staged = gitEntries(gitOut(vb, project, ['--literal-pathspecs', 'ls-files', '-s', '-z', '--', input]), 1);
    const onDisk = new Set(workTreeFiles(project, input));
    for (const file of new Set([...committed.keys(), ...staged.keys(), ...onDisk])) {
      const h = committed.get(file);
      const i = staged.get(file);
      const clean = h && i && i.stage === '0' && i.oid === h.oid && i.mode === h.mode && rawBlobId(project, file, algorithm) === h.oid;
      if (!clean) dirty.add(file);
    }
  }
  return [...dirty].sort();
}

/** @param {string} project realpath @param {string} base ref. Pure over git; writes nothing. */
function fingerprintReport(project, base) {
  const vb = require('./verify-base.cjs');
  assertTopLevel(vb, project);
  const mergeBase = vb.resolveMergeBase(project, base);
  const head = gitOut(vb, project, ['rev-parse', '--verify', 'HEAD^{commit}']).trim();
  const { change, inputs } = changeAndInputs(vb, project, mergeBase, head);
  const dirty = dirtyFiles(vb, project, head, inputs);
  return {
    ok: true, kind: KIND, file: vb.CONFIG_FILE, base_ref: base, merge_base: mergeBase, head,
    changed: change !== null, fields: change === null ? [] : change.fields, fingerprint: change === null ? null : change.fingerprint,
    inputs, dirty: dirty.length > 0, dirty_files: dirty, ...(dirty.length > 0 ? { hint: DIRTY_HINT } : {}),
  };
}

/** @param {string[]} args */
function cmdFingerprint(args) {
  const { parseStrict, projectOf, emit, UsageError } = cli();
  const flags = parseStrict(args, FINGERPRINT_FLAGS, 0);
  for (const k of Object.keys(FINGERPRINT_FLAGS)) if (flags[k] === undefined && args.includes(`--${k}`)) throw new UsageError(`--${k} needs a value`); // a trailing flag parses as undefined
  if (flags.kind !== KIND) throw new UsageError(`disposition fingerprint needs --kind ${KIND} (the only kind it computes)`);
  const project = fs.realpathSync(projectOf(flags));
  const { VerifyError, withoutLazyFetch } = require('./verify-base.cjs');
  try { emit(withoutLazyFetch(() => fingerprintReport(project, flags.base === undefined ? DEFAULT_BASE : flags.base)), 0); } catch (e) {
    if (!(e instanceof VerifyError)) throw e;
    throw new UsageError(e.message.startsWith(`${e.reason}: `) ? e.message : `${e.reason}: ${e.message}`);
  }
}

module.exports = { cmdFingerprint };
