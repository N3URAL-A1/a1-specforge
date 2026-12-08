'use strict';

// Test-sandbox wrapper of `.a1/verify.json` (spec 037-test-sandbox-wrapper).
// A wrapper is `{ argv: [<non-empty strings>], guard_paths: [<project-relative paths>] }`. A top-level `wrapper` applies to every
// command; a per-command `wrapper` replaces it for that command. The executed argv is `[...wrapper.argv, '--', ...command.argv]`.
// Which file the declaration is read from is decided by the caller (verify-run.cjs): with --base only the merge-base file.
// Nothing here mutates its input; every function returns new values.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const vb = require('./verify-base.cjs');
const { gitRaw, splitNul } = require('./verify-check.cjs');
const { fingerprintOf } = require('./disposition-store.cjs');

const { VerifyError } = vb;

const WRAPPER_KEYS = Object.freeze(['argv', 'guard_paths']);
const ARGV_SEPARATOR = '--';

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function checkWrapperArgv(argv, where) {
  const ok = Array.isArray(argv) && argv.length > 0 && argv.every((t) => typeof t === 'string' && t !== '' && !t.includes('\0'));
  if (!ok) throw new VerifyError('bad_config', `${where}.argv must be a non-empty array of non-empty strings`);
  return argv.slice();
}

function checkGuardPath(p, where) {
  const unsafe = typeof p !== 'string' || p === '' || p.includes('\0') || path.isAbsolute(p) || p.startsWith('/') || p.split('/').some((s) => s === '..');
  if (unsafe) throw new VerifyError('bad_config', `${where}.guard_paths: ${JSON.stringify(p)} is not a project-relative path without ..`);
  return p;
}

/**
 * Validates one `wrapper` value. Any other shape is `bad_config` naming the key (FR-001); false, null, {} and other
 * opt-out values are refused the same way (FR-009).
 * @param {*} value the raw `wrapper` value
 * @param {string} where key path for the message, e.g. `wrapper` or `commands[2].wrapper`
 * @returns {{argv: string[], guard_paths: string[]}}
 */
function parseWrapper(value, where) {
  if (!isPlainObject(value)) throw new VerifyError('bad_config', `${where} must be an object {argv, guard_paths} (no opt-out value)`);
  const extra = Object.keys(value).filter((k) => !WRAPPER_KEYS.includes(k));
  if (extra.length > 0) throw new VerifyError('bad_config', `${where}: unknown key ${JSON.stringify(extra[0])}`);
  const argv = checkWrapperArgv(value.argv, where);
  if (value.guard_paths !== undefined && !Array.isArray(value.guard_paths)) throw new VerifyError('bad_config', `${where}.guard_paths must be an array of project-relative paths`);
  const guard = (value.guard_paths || []).map((p) => checkGuardPath(p, where));
  return { argv, guard_paths: guard };
}

/** The top-level wrapper of a config (null when the key is absent or there is no config); a present key must be valid. */
function topWrapper(cfg) {
  if (!isPlainObject(cfg) || !Object.prototype.hasOwnProperty.call(cfg, 'wrapper')) return null;
  return parseWrapper(cfg.wrapper, 'wrapper');
}

/** The wrapper of one raw `commands[]` entry: undefined when it declares none (the top-level one applies), else the validated object. */
function commandWrapper(entry, where) {
  if (!isPlainObject(entry) || !Object.prototype.hasOwnProperty.call(entry, 'wrapper')) return undefined;
  return parseWrapper(entry.wrapper, `${where}.wrapper`);
}

/** Fills the commands that carry no wrapper decision (`wrapper === undefined`) with `top`; commands are copied, never mutated. */
function applyTop(commands, top) {
  return commands.map((c) => (c.wrapper === undefined ? { ...c, wrapper: top } : c));
}

/** `[...wrapper.argv, '--', ...argv]` as a new array; a command without a wrapper keeps its argv (copy). */
function wrapArgv(wrapper, argv) {
  return wrapper ? [...wrapper.argv, ARGV_SEPARATOR, ...argv] : argv.slice();
}

const UNAVAILABLE_EXIT = 99;
const REFUSED_EXITS = Object.freeze([97, 98]);
const ID_MAX = 200;
const quote = (v) => JSON.stringify(String(v).slice(0, ID_MAX));

/**
 * What a config declares about the wrapper, read once from the file that judges the run (the merge-base file with --base).
 * declared: a top-level or any per-command `wrapper` key; destructive: `destructive_tests: true` (FR-011).
 */
function wrapperPolicy(cfg) {
  if (!isPlainObject(cfg)) return { declared: false, destructive: false, guardPaths: [], argvs: [] };
  const own = (o) => isPlainObject(o) && Object.prototype.hasOwnProperty.call(o, 'wrapper');
  const declared = own(cfg) || (Array.isArray(cfg.commands) && cfg.commands.some(own));
  const wrappers = [cfg, ...(Array.isArray(cfg.commands) ? cfg.commands : [])].filter(own).map((o) => o.wrapper).filter(isPlainObject);
  const guards = wrappers.flatMap((w) => (Array.isArray(w.guard_paths) ? w.guard_paths.filter((p) => typeof p === 'string') : []));
  const argvs = wrappers.map((w) => (Array.isArray(w.argv) ? w.argv.filter((t) => typeof t === 'string') : [])).filter((a) => a.length > 0);
  return { declared, destructive: cfg.destructive_tests === true, guardPaths: [...new Set(guards)].sort(), argvs };
}

/** `bin/wrap` for `./bin/wrap`; null when the element cannot name a project file (absolute, option-like, escaping, empty). */
function projectRelative(token) {
  if (typeof token !== 'string' || token === '' || token.startsWith('-') || path.isAbsolute(token) || token.includes('\0')) return null;
  const n = path.posix.normalize(token);
  return n === '.' || n === '..' || n.startsWith('../') || n.startsWith('/') ? null : n.replace(/\/$/, '');
}

const SYMLINK_MODE = '120000';
const SYMLINK_DEPTH = 5;

/**
 * The tree entry `{mode, type, id}` of the project-relative `rel` at `sha`, or null. Resolved relative to the project (cwd),
 * NOT to the git root: a project below the git root names its files without the prefix (the prefix is added here). Exact names (no pathspec or glob
 * magic): the parent directory is listed and the entry is looked up by name. A git failure counts as no entry.
 * `prefix` is the project's `--show-prefix`; callers that look up many paths compute it once (showPrefix).
 */
function showPrefix(project) {
  return (gitRaw(project, ['rev-parse', '--show-prefix']) || '').trim(); // '' or 'proj/' (the project below the git root)
}

function treeEntry(project, sha, rel, prefix = showPrefix(project)) {
  if (!sha) return null;
  const parent = path.posix.dirname(rel);
  const dir = path.posix.normalize(`${prefix}${parent === '.' ? '' : parent}`).replace(/^\.\/?$/, '').replace(/\/$/, '');
  const out = gitRaw(project, ['ls-tree', '--full-tree', '-z', dir === '' ? `${sha}:` : `${sha}:${dir}`]);
  if (out === null) return null;
  const name = path.posix.basename(rel);
  for (const rec of out.split('\0')) {
    const m = /^(\d+) (\w+) ([0-9a-f]+)\t(.*)$/s.exec(rec);
    if (m && m[4] === name) return { mode: m[1], type: m[2], id: m[3] };
  }
  return null;
}

/** Is the project-relative `rel` a blob or a tree at `sha` (looked up through treeEntry, relative to the project)? */
function existsAt(project, sha, rel, prefix) {
  const e = treeEntry(project, sha, rel, prefix);
  return e !== null && (e.type === 'blob' || e.type === 'tree');
}

/**
 * Classifies the entry `rel` at `sha`: `{kind: 'none'}` (not a symlink or absent), `{kind: 'target', target}` (project-relative) or
 * `{kind: 'bad', why}` (absolute, empty, escaping the project or unreadable target).
 */
function classifyLink(project, sha, rel, prefix) {
  const e = treeEntry(project, sha, rel, prefix);
  if (e === null || e.mode !== SYMLINK_MODE) return { kind: 'none' };
  const text = gitRaw(project, ['cat-file', 'blob', e.id]);
  if (text === null || text === '' || text.includes('\0') || path.isAbsolute(text)) return { kind: 'bad', why: 'an absolute, empty or unreadable target' };
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(rel), text.replace(/\n$/, '')));
  if (resolved === '.' || resolved === '..' || resolved.startsWith('../')) return { kind: 'bad', why: 'a target outside the project' };
  return { kind: 'target', target: resolved.replace(/\/$/, '') };
}

/** The project-relative target of the symlink `rel` at `sha`, or null (not a symlink, absolute, unreadable or escaping the project). */
function symlinkTarget(project, sha, rel, prefix) {
  const c = classifyLink(project, sha, rel, prefix);
  return c.kind === 'target' ? c.target : null;
}

/**
 * The paths whose change between merge-base and HEAD is a wrapper change (spec 037, review fixes):
 *  - the declared `guard_paths`;
 *  - every project-relative element of a wrapper argv that is a file or directory of the project: argv[0] when it carries
 *    a `/` (it runs from the snapshot of the side it runs on), any later element that exists at one of `shas`. Declared or
 *    not, `guard_paths` [] or absent does not take argv files out;
 *  - the parent directory tree of every such argv file (an interpreter script loads its neighbours: tools/json.py,
 *    tools/node_modules/...). A file in the project root adds no directory (that would guard the whole project);
 *  - the target of every symlink among these paths (checked at each of `shas`, up to 5 links deep), with the target's
 *    parent directory tree when the link came from an argv file.
 * Sorted, unique. A symlink among these paths whose target is absolute, empty or outside the project throws
 * wrapper_unavailable (never a silently shorter list). Not covered: an option of the form --flag=path (no element names a file), a symlinked directory
 * component, a file outside the project.
 * @param {{guardPaths: string[], argvs: string[][]}} policy from wrapperPolicy
 * @param {(string|null)[]} shas the commits whose trees are searched
 */
function effectiveGuardPaths(project, policy, shas) {
  const out = new Set();
  const prefix = showPrefix(project);
  const addDir = (rel) => { const d = path.posix.dirname(rel); if (d !== '.' && d !== '..' && !d.startsWith('../')) out.add(d); };
  const follow = (rel, withDir, depth) => {
    if (depth >= SYMLINK_DEPTH) return;
    for (const sha of shas) {
      const link = classifyLink(project, sha, rel, prefix);
      if (link.kind === 'bad') throw new VerifyError('wrapper_unavailable', `the guarded file ${quote(rel)} is a symlink with ${link.why}; a wrapper must not depend on a file outside the project`);
      if (link.kind === 'none') continue;
      const target = link.target;
      out.add(target);
      if (withDir) addDir(target);
      follow(target, withDir, depth + 1);
    }
  };
  for (const g of policy.guardPaths) { out.add(g); follow(g, false, 0); }
  for (const argv of policy.argvs || []) {
    argv.forEach((tok, i) => {
      const rel = projectRelative(tok);
      if (rel === null) return;
      if (!((i === 0 && tok.includes('/')) || shas.some((sha) => existsAt(project, sha, rel, prefix)))) return;
      out.add(rel); addDir(rel); follow(rel, true, 0);
    });
  }
  return [...out].sort();
}

/**
 * Bootstrap (the PR supplies the wrapper): the fingerprint the mandatory disposition covers = the config-change
 * fingerprint plus the HEAD content id of every guarded wrapper file or directory, so a later commit that swaps the wrapper
 * script (or adds a neighbour) invalidates an earlier disposition. Unchanged when the head has no such path.
 * @returns {string} fingerprint
 */
function bootstrapFingerprint(project, headSha, policy, configFingerprint) {
  const prefix = showPrefix(project);
  const entries = effectiveGuardPaths(project, policy, [headSha]).map((p) => { const e = treeEntry(project, headSha, p, prefix); return [p, e ? e.id : 'absent']; });
  if (entries.length === 0) return configFingerprint;
  return fingerprintOf(vb.CONFIG_RULE, vb.CONFIG_FILE, vb.canon({ bootstrap_config: configFingerprint, wrapper_files: entries }));
}

/**
 * FR-008: the guarded paths that differ between merge-base and HEAD, with a fingerprint over the sorted list of changed paths
 * and their HEAD blob ids (so a disposition covers exactly this content). null when none changed (or no commit pair).
 * A path that names a directory covers every file below it. Paths are passed as literal pathspecs. A git failure is an error
 * of the run (fail closed), never "nothing changed".
 * @param {string} project the project directory (cwd of every git call)
 * @param {string|null} baseSha merge-base commit
 * @param {string|null} headSha HEAD commit
 * @param {string[]} guardPaths the EFFECTIVE guard paths (effectiveGuardPaths), not only the declared guard_paths
 * @returns {{paths: string[], fingerprint: string, text: string}|null}
 */
function wrapperFilesChange(project, baseSha, headSha, guardPaths) {
  if (!baseSha || !headSha || guardPaths.length === 0) return null;
  const out = gitRaw(project, ['diff', '--name-only', '--no-renames', '-z', baseSha, headSha, '--', ...guardPaths.map((p) => `:(literal)${p}`)]);
  if (out === null) throw new VerifyError('git_failed', 'cannot diff the wrapper guard_paths between the merge-base and HEAD');
  const paths = splitNul(out).sort();
  if (paths.length === 0) return null;
  const entries = paths.map((p) => [p, (gitRaw(project, ['rev-parse', '--verify', `${headSha}:${p}`]) || 'deleted').trim()]);
  const text = vb.canon({ wrapper_files_changed: entries });
  return { paths, fingerprint: fingerprintOf(vb.CONFIG_RULE, vb.CONFIG_FILE, text), text };
}

const SHA256_HEX = 64;
const BLOB_NUL = '\0';

function blobId(buf, hexLen) {
  return crypto.createHash(hexLen === SHA256_HEX ? 'sha256' : 'sha1').update(`blob ${buf.length}${BLOB_NUL}`).update(buf).digest('hex');
}

/** What commit `sha` holds at `p` and below: Map path -> "mode id" (blobs and symlinks only), plus the gitlink paths. */
function expectedTree(project, sha, p) {
  const out = gitRaw(project, ['ls-tree', '-r', '-z', sha, '--', p]);
  if (out === null) throw new VerifyError('wrapper_unavailable', `cannot read ${quote(p)} of the snapshot's commit to re-verify the wrapper files`);
  const files = new Map();
  const links = [];
  for (const rec of splitNul(out)) {
    const m = /^(\d+) (\w+) ([0-9a-f]+)\t(.*)$/s.exec(rec);
    if (!m) continue;
    if (m[2] === 'commit') links.push(m[4]); else files.set(m[4], `${m[1] === '100755' ? '100755' : m[1] === SYMLINK_MODE ? SYMLINK_MODE : '100644'} ${m[3]}`);
  }
  return { files, links };
}

/** "mode id" of what the snapshot directory really holds at `rel` (lstat, no symlink followed), or undefined when nothing is there. */
function actualEntry(dir, rel, hexLen) {
  const full = path.join(dir, rel);
  let st;
  try { st = fs.lstatSync(full); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return undefined; throw e; }
  if (st.isSymbolicLink()) return `${SYMLINK_MODE} ${blobId(Buffer.from(fs.readlinkSync(full)), hexLen)}`;
  if (st.isFile()) return `${(st.mode & 0o111) !== 0 ? '100755' : '100644'} ${blobId(fs.readFileSync(full), hexLen)}`;
  return 'special';
}

/** A gitlink path is an empty directory in a snapshot (git archive); anything else there is a change. */
function gitlinkIntact(dir, rel) {
  try {
    const st = fs.lstatSync(path.join(dir, rel));
    return st.isDirectory() && fs.readdirSync(path.join(dir, rel)).length === 0;
  } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return true; throw e; }
}

/**
 * Review rounds 1 and 2 (MAJOR S): a payload can write into the snapshot it runs in, so a guarded wrapper file may be replaced
 * between two spawns of the same snapshot (first run, retry, next command). Returns a checker `check(dir)` that re-verifies, in
 * the snapshot `dir`, every file the commit `sha` holds at or below each effective guard path (lstat: mode class, content id,
 * symlink text; a missing file is a change) and throws wrapper_unavailable on any difference. Files that are EXTRA in the
 * snapshot (wrapper-written logs, __pycache__, markers) do not count; so a NEW module planted by a test is not seen at run time
 * (the PR-added ones are, before the first spawn). A gitlink path must stay an empty directory. Any read error (EACCES and the
 * like) is wrapper_unavailable as well. Called before EVERY spawn of a wrapped command; nothing is spawned after a mismatch.
 * The commit side is read once.
 * @param {string} project
 * @param {string} sha the commit the snapshot holds
 * @param {string[]} paths effective guard paths
 * @returns {(dir: string) => void}
 */
function guardChecker(project, sha, paths) {
  let expected = null;
  const fail = (what) => new VerifyError('wrapper_unavailable', `the guarded wrapper file ${quote(what)} was changed by the wrapper or a test inside the snapshot (it no longer matches the commit); nothing was started`);
  return (dir) => {
    if (expected === null) {
      const hexLen = (gitRaw(project, ['rev-parse', '--verify', `${sha}^{commit}`]) || '').trim().length;
      expected = { hexLen, byPath: paths.map((p) => expectedTree(project, sha, p)) };
    }
    try {
      for (const exp of expected.byPath) {
        for (const [name, want] of exp.files) if (actualEntry(dir, name, expected.hexLen) !== want) throw fail(name);
        for (const l of exp.links) if (!gitlinkIntact(dir, l)) throw fail(l);
      }
    } catch (e) {
      if (e instanceof VerifyError) throw e;
      throw new VerifyError('wrapper_unavailable', `cannot re-verify the guarded wrapper files in the snapshot (${e.code || 'read error'}); nothing was started`);
    }
  };
}

/**
 * Pre-run check (FR-004, FR-011), called before the first spawn: a declared risk without any wrapper is `wrapper_required`;
 * a declared wrapper with a command that resolves none is `wrapper_missing` naming that command.
 * @param {{declared: boolean, destructive: boolean}} policy from wrapperPolicy
 * @param {{id: string, wrapper?: object|null}[]} commands every command that can run on either side
 */
function assertClosed(policy, commands) {
  if (policy.destructive && !policy.declared) throw new VerifyError('wrapper_required', 'destructive_tests is true but .a1/verify.json declares no wrapper');
  if (!policy.declared) return;
  const open = commands.find((c) => !c.wrapper);
  if (open) throw new VerifyError('wrapper_missing', `command ${quote(open.id)} resolves no wrapper, but .a1/verify.json declares one`);
}

/**
 * Exit mapping after the spawn (FR-006): for a wrapped command, a wrapper that cannot start or exits 99 is `wrapper_unavailable`,
 * exit 97 or 98 is `wrapper_refused`. Throws, so the run stops; the command is never retried and never run bare.
 * Exit 97/98/99 of a wrapped command is always attributed to the wrapper.
 * @param {{id: string, wrapper?: object|null}} cmd
 * @param {{spawnError?: boolean, status?: number|null}} r the spawn result
 */
function assertWrapperRan(cmd, r) {
  if (!cmd.wrapper) return;
  const name = quote(cmd.wrapper.argv[0]);
  if (r.spawnError === true) throw new VerifyError('wrapper_unavailable', `cannot start wrapper ${name} for command ${quote(cmd.id)} (missing or not executable)`);
  if (r.status === UNAVAILABLE_EXIT) throw new VerifyError('wrapper_unavailable', `wrapper ${name} exited ${UNAVAILABLE_EXIT} (sandbox unavailable) for command ${quote(cmd.id)}`);
  if (REFUSED_EXITS.includes(r.status)) throw new VerifyError('wrapper_refused', `wrapper ${name} refused command ${quote(cmd.id)} (exit ${r.status})`);
}

const BOOTSTRAP_SIDE = 'base_skipped_bootstrap';

module.exports = { BOOTSTRAP_SIDE, wrapperFilesChange, wrapperPolicy, effectiveGuardPaths, guardChecker, symlinkTarget, bootstrapFingerprint, assertClosed, assertWrapperRan, parseWrapper, topWrapper, commandWrapper, applyTop, wrapArgv, ARGV_SEPARATOR };
