'use strict';

// `.a1/verify.json` of a commit and of the worktree, read as a regular file only: `.a1` has to be a real folder and the file a
// regular file. Absent is null; every other entry is bad_config; a failing git call is git_failed, never "absent".

const fs = require('fs');
const path = require('path');
const vb = require('./verify-base.cjs');

const CONFIG_DIR = path.posix.dirname(vb.CONFIG_FILE);
const TREE_MODES = Object.freeze(['040000']);
const REGULAR_MODES = Object.freeze(['100644', '100755']);
const MAX_DISK_BYTES = 1024 * 1024;

const refuse = (message) => new vb.VerifyError('bad_config', message);

function gitOut(git, args, what) {
  const out = git(args);
  if (out === null) throw new vb.VerifyError('git_failed', `cannot read ${what}: git ${args[0]} failed`);
  return out;
}

/** The blob or tree id of `name` in the tree of `rev`, only with one of `modes`; null when the tree has no such entry. */
function entryId(git, rev, name, modes, kind) {
  const what = `${name} at ${rev.slice(0, 12)}`;
  const records = gitOut(git, ['--literal-pathspecs', 'ls-tree', '--full-tree', '-z', rev, '--', name], what).split('\0');
  const record = records.find((r) => r.slice(r.indexOf('\t') + 1) === name);
  if (record === undefined) return null;
  const [mode, , oid] = record.slice(0, record.indexOf('\t')).split(' ');
  if (!modes.includes(mode)) throw refuse(`${what} is not a ${kind} (mode ${mode}); ${vb.CONFIG_FILE} is read as a regular file only (an entry already on the base branch has to be repaired there first)`);
  return oid;
}

/**
 * The text of `<prefix>.a1/verify.json` in the commit `rev`; null when absent. `prefix` is '' or a folder ending in '/', looked up
 * from the tree root like `git show <rev>:<path>`.
 * @param {(args: string[]) => string|null} [git] runner of one git call (stdout, null on failure)
 */
function configTextAt(project, rev, prefix = '', git = (args) => vb.gitPinned(project, args)) {
  if (entryId(git, rev, `${prefix}${CONFIG_DIR}`, TREE_MODES, 'real folder') === null) return null;
  const name = `${prefix}${vb.CONFIG_FILE}`;
  const oid = entryId(git, rev, name, REGULAR_MODES, 'regular file');
  return oid === null ? null : gitOut(git, ['cat-file', 'blob', oid], `${name} at ${rev.slice(0, 12)}`);
}

function lstatOrNull(file, what) {
  try { return fs.lstatSync(file); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw refuse(`${what} unreadable: ${e.code || e.message}`);
  }
}

/** The text of `.a1/verify.json` in the worktree `project`; null when absent. A link is refused, also one that leads nowhere. */
function configTextOnDisk(project) {
  const where = `in the worktree ${project}`;
  const dir = lstatOrNull(path.join(project, CONFIG_DIR), `${CONFIG_DIR} ${where}`);
  if (dir === null) return null;
  if (!dir.isDirectory()) throw refuse(`${CONFIG_DIR} ${where} is not a real folder; ${vb.CONFIG_FILE} is read as a regular file only`);
  const file = path.join(project, vb.CONFIG_FILE);
  const st = lstatOrNull(file, `${vb.CONFIG_FILE} ${where}`);
  if (st === null) return null;
  if (!st.isFile() || st.size > MAX_DISK_BYTES) throw refuse(`${vb.CONFIG_FILE} ${where} is not a readable regular file under 1 MiB`);
  try { return fs.readFileSync(file, 'utf8'); } catch (e) { throw refuse(`${vb.CONFIG_FILE} ${where} unreadable: ${e.code || e.message}`); }
}

/** The parsed worktree config; null when absent; bad_config when it is not JSON. */
function configOnDisk(project) {
  const text = configTextOnDisk(project);
  if (text === null) return null;
  try { return JSON.parse(text); } catch (e) { throw refuse(`${vb.CONFIG_FILE} is not valid JSON: ${e.message}`); }
}

module.exports = { configTextAt, configTextOnDisk, configOnDisk };
