'use strict';

// `.a1/verify.json` of a commit and of the worktree, read as a regular file only: `.a1` has to be a real folder and the file a
// regular file without the attributes working-tree-encoding, filter or ident. Absent is null; everything else is bad_config; a
// failing git call is git_failed, never "absent".

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const rmGuard = require('./rm-guard.cjs');
const vb = require('./verify-base.cjs');
const { attrKeyOf } = require('./pr-merge-guards.cjs');

const CONFIG_DIR = path.posix.dirname(vb.CONFIG_FILE);
const TREE_MODES = Object.freeze(['040000']);
const REGULAR_MODES = Object.freeze(['100644', '100755']);
const MAX_DISK_BYTES = 1024 * 1024;
const REFUSED_ATTRS = Object.freeze(['working-tree-encoding', 'filter', 'ident']); // eol, crlf and text only change line ends
const ATTR_TIMEOUT_MS = 20000;
const ATTR_SCRATCH_PREFIX = 'a1-attr-src-';
const OPEN_FLAGS = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;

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

/** [name, value] pairs of a `check-attr -z` output (path, name, value). */
function attrPairs(out) {
  const f = out.split('\0');
  const pairs = [];
  for (let i = 0; i + 2 < f.length; i += 3) pairs.push([f[i + 1], f[i + 2]]);
  return pairs;
}

function assertPlainAttrs(pairs, what) {
  const hit = pairs.find(([name, value]) => REFUSED_ATTRS.includes(name) && value !== 'unspecified' && value !== 'unset');
  if (hit !== undefined) throw refuse(`${what} has the attribute ${hit[0]}; ${vb.CONFIG_FILE} is read as a regular file only`);
}

/** Every committed `.gitattributes` above `name` has to be readable: git treats an unreadable one as "no attributes". */
function attrFilesReadable(project, sha, name) {
  const files = name.split('/').map((_, i, parts) => [...parts.slice(0, i), '.gitattributes'].join('/'));
  const listed = vb.gitPinned(project, ['--literal-pathspecs', 'ls-tree', '--full-tree', '-z', sha, '--', ...files]);
  if (listed === null) return false;
  return listed.split('\0').filter(Boolean).every((line) => vb.gitPinned(project, ['cat-file', 'blob', line.split(/\s+/)[2]]) !== null);
}

/** attrKeyOf in an empty repository that only borrows the objects, so that nothing local to this clone takes part. */
function attrKeyInScratch(objects, sha, name) {
  const scratch = fs.mkdtempSync(path.join(vb.tmpRoot(), ATTR_SCRATCH_PREFIX));
  try {
    const env = { ...vb.verifyGitEnv(scratch), GIT_ALTERNATE_OBJECT_DIRECTORIES: objects };
    const format = `--object-format=${sha.length === 64 ? 'sha256' : 'sha1'}`;
    const init = spawnSync('git', ['init', '--bare', '-q', format, scratch], { shell: false, env, timeout: ATTR_TIMEOUT_MS });
    return init.status === 0 ? attrKeyOf(scratch, sha, [name], env) : null;
  } finally { rmGuard.rmTree(scratch, { roots: [vb.tmpRoot()], prefix: ATTR_SCRATCH_PREFIX, force: true }); }
}

/** The attributes of `name` (from the tree root) as the files committed in `rev` set them; null when git fails. */
function commitAttrs(project, rev, name) {
  const facts = vb.gitPinned(project, ['rev-parse', '--path-format=absolute', '--git-path', 'objects', `${rev}^{commit}`]);
  if (facts === null) return null;
  const [objects, sha] = facts.split('\n');
  if (!attrFilesReadable(project, sha, name)) return null;
  const key = attrKeyInScratch(objects, sha, name);
  if (typeof key !== 'string') return null;
  return key.split('\n').filter((line) => line !== '').map((line) => line.slice(line.indexOf('\0') + 1).split('='));
}

/**
 * The text of `<prefix>.a1/verify.json` in the commit `rev`; null when absent. `prefix` is '' or a folder ending in '/', looked up
 * from the tree root like `git show <rev>:<path>`.
 * @param {(args: string[]) => string|null} [git] runner of one git call (stdout, null on failure)
 * @param {(name: string) => Array<[string, string]>|null} [attrsOf] attribute pairs of `name` in `rev`, null on failure
 */
function configTextAt(project, rev, prefix = '', git = (args) => vb.gitPinned(project, args), attrsOf = (name) => commitAttrs(project, rev, name)) {
  if (entryId(git, rev, `${prefix}${CONFIG_DIR}`, TREE_MODES, 'real folder') === null) return null;
  const name = `${prefix}${vb.CONFIG_FILE}`;
  const oid = entryId(git, rev, name, REGULAR_MODES, 'regular file');
  if (oid === null) return null;
  const what = `${name} at ${rev.slice(0, 12)}`;
  const attrs = attrsOf(name);
  if (attrs === null) throw new vb.VerifyError('git_failed', `cannot read ${what}: the attribute lookup failed`);
  assertPlainAttrs(attrs, what);
  return gitOut(git, ['cat-file', 'blob', oid], what);
}

function lstatOrNull(file, what) {
  try { return fs.lstatSync(file); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw refuse(`${what} unreadable: ${e.code || e.message}`);
  }
}

// git's own words for "no repository here" and for a repository it cannot read; there is nothing to look up then, and the
// checks of the run that need git (tree status, destructive scan) refuse such a repository under their own reasons.
// A .git file that leads nowhere: "not a git repository" in git 2.53, "gitfile does not point to ..." in git 2.56.
const NO_ATTR_SOURCE = /^fatal: (not a git repository|gitfile does not point to a valid repository|invalid gitfile format|.*index file (corrupt|smaller than expected))/m;

/** The same refusal for the attributes that apply in the worktree (one git call). */
function assertPlainWorktreeAttrs(project, what) {
  const env = { ...vb.verifyGitEnv(project), LC_ALL: 'C' };
  const r = spawnSync('git', ['-C', project, 'check-attr', '-z', ...REFUSED_ATTRS, '--', vb.CONFIG_FILE], { shell: false, encoding: 'utf8', env, timeout: ATTR_TIMEOUT_MS });
  if (r.status === 0) return assertPlainAttrs(attrPairs(r.stdout), what);
  if (r.status === 128 && NO_ATTR_SOURCE.test(r.stderr)) return undefined;
  throw new vb.VerifyError('git_failed', `cannot read ${what}: the attribute lookup failed`);
}

/** Bytes of the regular file behind `file`, checked and read on one descriptor; null when absent. */
function readRegular(file, what) {
  const unreadable = () => refuse(`${what} is not a readable regular file under 1 MiB`);
  let fd;
  try { fd = fs.openSync(file, OPEN_FLAGS); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw unreadable();
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > MAX_DISK_BYTES) throw unreadable();
    return fs.readFileSync(fd, 'utf8');
  } catch (e) {
    throw e instanceof vb.VerifyError ? e : unreadable();
  } finally { fs.closeSync(fd); }
}

/** The text of `.a1/verify.json` in the worktree `project`; null when absent. A link is refused, also one that leads nowhere. */
function configTextOnDisk(project) {
  const where = 'in the worktree';
  const dir = lstatOrNull(path.join(project, CONFIG_DIR), `${CONFIG_DIR} ${where}`);
  if (dir === null) return null;
  if (!dir.isDirectory()) throw refuse(`${CONFIG_DIR} ${where} is not a real folder; ${vb.CONFIG_FILE} is read as a regular file only`);
  const what = `${vb.CONFIG_FILE} ${where}`;
  const text = readRegular(path.join(project, vb.CONFIG_FILE), what);
  if (text !== null) assertPlainWorktreeAttrs(project, what);
  return text;
}

/** The parsed worktree config; null when absent; bad_config when it is not JSON. */
function configOnDisk(project) {
  const text = configTextOnDisk(project);
  if (text === null) return null;
  try { return JSON.parse(text); } catch (e) { throw refuse(`${vb.CONFIG_FILE} is not valid JSON: ${e.message}`); }
}

module.exports = { attrPairs, configTextAt, configTextOnDisk, configOnDisk };
