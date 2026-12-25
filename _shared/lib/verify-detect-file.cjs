'use strict';

// Detection files (package.json, lockfiles, pytest files) of a commit, read as regular files only; every other tree entry is
// bad_config. Paths are looked up from the tree root, like `git show <sha>:<name>`. A failing git call is an error, never "absent".

const vb = require('./verify-base.cjs');

const REGULAR_MODES = Object.freeze(['100644', '100755']);

function gitOut(project, args, what) {
  const out = vb.gitPinned(project, args);
  if (out === null) throw new vb.VerifyError('git_failed', `cannot read ${what}: git ${args[0]} failed`);
  return out;
}

/** The blob id of `name` in the tree of `sha`; null when the tree has no such entry. */
function detectionBlob(project, sha, name) {
  const what = `${name} at ${sha.slice(0, 12)}`;
  const records = gitOut(project, ['--literal-pathspecs', 'ls-tree', '--full-tree', '-z', sha, '--', name], what).split('\0');
  const record = records.find((r) => r.slice(r.indexOf('\t') + 1) === name);
  if (record === undefined) return null;
  const [mode, , oid] = record.slice(0, record.indexOf('\t')).split(' ');
  if (!REGULAR_MODES.includes(mode)) throw new vb.VerifyError('bad_config', `${what} is not a regular file (mode ${mode}); commit it as a regular file (an entry already on the base branch has to be repaired there first)`);
  return oid;
}

/** The content of the regular file `name` in the tree of `sha`; null when absent. */
function detectionText(project, sha, name) {
  const oid = detectionBlob(project, sha, name);
  return oid === null ? null : gitOut(project, ['cat-file', 'blob', oid], `${name} at ${sha.slice(0, 12)}`);
}

module.exports = { detectionBlob, detectionText };
