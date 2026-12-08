'use strict';

// Test-sandbox wrapper of `.a1/verify.json` (spec 037-test-sandbox-wrapper).
// A wrapper is `{ argv: [<non-empty strings>], guard_paths: [<project-relative paths>] }`. A top-level `wrapper` applies to every
// command; a per-command `wrapper` replaces it for that command. The executed argv is `[...wrapper.argv, '--', ...command.argv]`.
// Which file the declaration is read from is decided by the caller (verify-run.cjs): with --base only the merge-base file.
// Nothing here mutates its input; every function returns new values.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const vb = require('./verify-base.cjs');
const { gitRaw, splitNul } = require('./verify-check.cjs');
const { fingerprintOf } = require('./disposition-store.cjs');

const { VerifyError } = vb;

const WRAPPER_KEYS = Object.freeze(['argv', 'dir', 'guard_paths']);
const DIR_TOKEN = '{wrapper_dir}';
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

const ENTRY_POSITIONS = 2; // argv[0] and, behind an interpreter, argv[1] (documented limit: later elements are not inspected)

/** The wrapper argv elements that can name the program or script that runs: up to ENTRY_POSITIONS, ending at the first {wrapper_dir} element. */
function entryElements(argv) {
  const out = [];
  for (const t of argv.slice(0, ENTRY_POSITIONS)) {
    if (t.includes(DIR_TOKEN)) break;
    out.push(t);
  }
  return out;
}

/** A relative path with a slash or a ./ prefix (not an option, not absolute): `./bin/wrap`, `tools/wrap.py`. */
function isProjectPathForm(t) {
  return !t.startsWith('-') && !path.isAbsolute(t) && (t.includes('/') || t.startsWith('.'));
}

function checkDir(dir, where) {
  const n = typeof dir === 'string' ? path.posix.normalize(dir).replace(/\/$/, '') : '';
  const bad = typeof dir !== 'string' || dir === '' || dir.includes('\0') || path.isAbsolute(dir) || n === '.' || n === '..' || n.startsWith('../') || n.split('/').some((x) => x === '..');
  if (bad) throw new VerifyError('bad_config', `${where}.dir: ${JSON.stringify(dir)} is not a project-relative directory without ..`);
  return n;
}

/**
 * Validates one `wrapper` value. Any other shape is `bad_config` naming the key (FR-001); false, null, {} and other
 * opt-out values are refused the same way (FR-009).
 * @param {*} value the raw `wrapper` value
 * @param {string} where key path for the message, e.g. `wrapper` or `commands[2].wrapper`
 * @returns {{argv: string[], guard_paths: string[]}}
 */
function parseWrapper(value, where) {
  if (!isPlainObject(value)) throw new VerifyError('bad_config', `${where} must be an object {argv, dir, guard_paths} (no opt-out value)`);
  const extra = Object.keys(value).filter((k) => !WRAPPER_KEYS.includes(k));
  if (extra.length > 0) throw new VerifyError('bad_config', `${where}: unknown key ${JSON.stringify(extra[0])}`);
  const argv = checkWrapperArgv(value.argv, where);
  if (value.guard_paths !== undefined && !Array.isArray(value.guard_paths)) throw new VerifyError('bad_config', `${where}.guard_paths must be an array of project-relative paths`);
  const guard = (value.guard_paths || []).map((p) => checkGuardPath(p, where));
  const dir = value.dir === undefined ? undefined : checkDir(value.dir, where);
  if (dir === undefined && argv.some((t) => t.includes(DIR_TOKEN))) throw new VerifyError('bad_config', `${where}.argv uses ${DIR_TOKEN} but declares no ${where}.dir`);
  const entry = entryElements(argv).find(isProjectPathForm);
  if (entry !== undefined) throw new VerifyError('bad_config', `${where}.argv element ${JSON.stringify(entry)} is a project-relative path: the wrapper must not run from the writable snapshot. Declare ${where}.dir (the directory holding the wrapper files) and use ${DIR_TOKEN}/... in argv`);
  return { argv, ...(dir === undefined ? {} : { dir }), guard_paths: guard };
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

/**
 * `[...wrapper.argv, '--', ...argv]` as a new array; a command without a wrapper keeps its argv (copy). `root`: the private export
 * that replaces the token {wrapper_dir} in the wrapper argv elements (never in the command argv).
 */
function wrapArgv(wrapper, argv, root) {
  if (!wrapper) return argv.slice();
  return [...wrapper.argv.map((t) => (root === undefined ? t : t.split(DIR_TOKEN).join(root))), ARGV_SEPARATOR, ...argv];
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
  const none = { declared: false, destructive: false, guardPaths: [], dirs: [], wrappers: [] };
  if (!isPlainObject(cfg)) return none;
  const own = (o) => isPlainObject(o) && Object.prototype.hasOwnProperty.call(o, 'wrapper');
  const declared = own(cfg) || (Array.isArray(cfg.commands) && cfg.commands.some(own));
  const wrappers = [cfg, ...(Array.isArray(cfg.commands) ? cfg.commands : [])].filter(own).map((o) => o.wrapper).filter(isPlainObject);
  const guards = wrappers.flatMap((w) => (Array.isArray(w.guard_paths) ? w.guard_paths.filter((p) => typeof p === 'string') : []));
  const dirs = wrappers.map((w) => w.dir).filter((d) => typeof d === 'string').map((d) => path.posix.normalize(d).replace(/\/$/, ''));
  const argvs = wrappers.map((w) => ({ argv: Array.isArray(w.argv) ? w.argv.filter((t) => typeof t === 'string') : [], dir: typeof w.dir === 'string' ? path.posix.normalize(w.dir).replace(/\/$/, '') : null }));
  return { declared, destructive: cfg.destructive_tests === true, guardPaths: [...new Set(guards)].sort(), dirs: [...new Set(dirs)].sort(), wrappers: argvs };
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
 * The paths whose change between merge-base and HEAD is a wrapper change (FR-008): the declared `guard_paths` (each with the
 * target of a symlink among them, checked at each of `shas`, up to 5 links deep) and every declared wrapper `dir` (a directory
 * covers every file below it). Sorted, unique. A guard_paths symlink whose target is absolute, empty or outside the project throws
 * wrapper_unavailable (never a silently shorter list). The files of `dir` are the ones the runner exports; a symlink inside
 * `dir` that leaves it is refused by assertSource.
 * @param {{guardPaths: string[], dirs: string[]}} policy from wrapperPolicy
 * @param {(string|null)[]} shas the commits whose trees are searched
 */
function effectiveGuardPaths(project, policy, shas) {
  const out = new Set(policy.dirs || []);
  const prefix = showPrefix(project);
  const follow = (rel, depth) => {
    if (depth >= SYMLINK_DEPTH) return;
    for (const sha of shas) {
      const link = classifyLink(project, sha, rel, prefix);
      if (link.kind === 'bad') throw new VerifyError('wrapper_unavailable', `the guarded file ${quote(rel)} is a symlink with ${link.why}; a wrapper must not depend on a file outside the project`);
      if (link.kind === 'none') continue;
      out.add(link.target);
      follow(link.target, depth + 1);
    }
  };
  for (const g of policy.guardPaths) { out.add(g); follow(g, 0); }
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

const ARCHIVE_TIMEOUT_MS = 60000;
const MODE_DIR_LOCKED = 0o500;
const MODE_FILE_LOCKED = 0o444;
const MODE_EXEC_LOCKED = 0o555;

/** The wrapper `dir`s a policy declares and whose argv really uses the token: the only ones that are exported. */
function usedDirs(policy) {
  return [...new Set(policy.wrappers.filter((w) => w.dir && w.argv.some((t) => t.includes(DIR_TOKEN))).map((w) => w.dir))];
}

/** Does this validated wrapper export its `dir` (the token is in its argv)? */
function exportsDir(wrapper) {
  return !!wrapper && typeof wrapper.dir === 'string' && wrapper.argv.some((t) => t.includes(DIR_TOKEN));
}

/**
 * Before the first spawn (a git-only check): the commit `sha` the wrappers are exported from must hold every used `dir` as a
 * real directory tree (not a symlink), no symlink inside it may leave it (absolute or `..` past the dir), and no wrapper may
 * name a project file at argv[0] or argv[1] (an interpreter script such as `bash wrap.sh`) outside the token form.
 * @param {string} project
 * @param {string|null} sha commit the wrapper dirs come from
 * @param {{wrappers: {argv: string[], dir: string|null}[], dirs: string[]}} policy
 */
function assertSource(project, sha, policy) {
  const prefix = showPrefix(project);
  for (const w of policy.wrappers) {
    const name = entryElements(w.argv).find((t) => !t.startsWith('-') && !t.includes('=') && !path.isAbsolute(t) && !t.includes('/') && sha && treeEntry(project, sha, t, prefix) !== null);
    if (name !== undefined) throw new VerifyError('bad_config', `the wrapper argv element ${quote(name)} names a project file: the wrapper must not run from the writable snapshot. Declare wrapper.dir and use ${DIR_TOKEN}/...`);
  }
  for (const dir of usedDirs(policy)) {
    if (!sha) throw new VerifyError('wrapper_unavailable', `wrapper.dir ${quote(dir)} needs a git commit to export it from`);
    const e = treeEntry(project, sha, dir, prefix);
    if (e === null || e.type !== 'tree') throw new VerifyError('wrapper_unavailable', `wrapper.dir ${quote(dir)} is not a directory at the commit the wrapper is exported from (missing, a file or a symlink)`);
    const out = gitRaw(project, ['ls-tree', '-r', '-z', '--full-tree', sha, '--', `${prefix}${dir}`]);
    if (out === null) throw new VerifyError('wrapper_unavailable', `cannot list wrapper.dir ${quote(dir)}`);
    for (const rec of splitNul(out)) {
      const m = /^(\d+) (\w+) ([0-9a-f]+)\t(.*)$/s.exec(rec);
      if (!m || m[1] !== SYMLINK_MODE) continue;
      const inside = m[4].slice(`${prefix}${dir}/`.length);
      const text = (gitRaw(project, ['cat-file', 'blob', m[3]]) || '').replace(/\n$/, '');
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(inside), text));
      if (text === '' || text.includes('\0') || path.isAbsolute(text) || resolved === '..' || resolved.startsWith('../')) throw new VerifyError('wrapper_unavailable', `${quote(inside)} in wrapper.dir ${quote(dir)} is a symlink that leaves the directory`);
    }
  }
}

/** The wrapper with the source it is exported from and the tree id of its `dir` there (the cache key), copies only. */
function bindSource(wrapper, project, sha) {
  const e = wrapper.dir && sha ? treeEntry(project, sha, wrapper.dir) : null;
  return { ...wrapper, source: { project, sha }, tree: e ? e.id : null };
}

function lockTree(p) {
  const st = fs.lstatSync(p);
  if (st.isSymbolicLink()) return;
  if (st.isDirectory()) {
    fs.readdirSync(p).forEach((n) => lockTree(path.join(p, n)));
    fs.chmodSync(p, MODE_DIR_LOCKED);
  } else fs.chmodSync(p, (st.mode & 0o111) !== 0 ? MODE_EXEC_LOCKED : MODE_FILE_LOCKED);
}

/**
 * Exports `dir` of the commit `src.sha` into a fresh private directory under `tmp` (mode 700 from mkdtemp; files 0444/0555, dirs
 * 0500) and returns `{root, release}`. `root` holds the CONTENTS of `dir`. The wrapper is run from there, never from the writable
 * snapshot; the caller releases it after the spawn on every path (release makes the tree writable again and removes it).
 * @param {{project: string, sha: string}} src
 * @param {string} dir project-relative directory
 * @param {string} tmp the run's private temp dir
 * @param {string} label spawn label (part of the directory name)
 * @returns {{root: string, release: () => void}}
 */
function exportDir(src, dir, tmp, label) {
  const root = fs.mkdtempSync(path.join(tmp, `wx-${label}-`));
  const tar = `${root}.tar`;
  const unregister = vb.cleanupOnExit(root);
  const drop = () => { vb.rmTree(root); fs.rmSync(tar, { force: true }); unregister(); };
  try {
    const treeish = `${src.sha}:${showPrefix(src.project)}${dir}`;
    const top = (gitRaw(src.project, ['rev-parse', '--show-toplevel']) || '').trim() || src.project; // git archive limits itself to the cwd prefix: run it at the top
    const a = spawnSync('git', ['-C', top, 'archive', '--format=tar', '-o', tar, treeish], { shell: false, stdio: 'ignore', timeout: ARCHIVE_TIMEOUT_MS, env: vb.verifyGitEnv(src.project) });
    if (a.status !== 0) throw new VerifyError('wrapper_unavailable', `cannot export wrapper.dir ${quote(dir)} from ${String(src.sha).slice(0, 12)}`);
    const x = spawnSync('tar', ['-xf', tar, '-C', root], { shell: false, stdio: 'ignore', timeout: ARCHIVE_TIMEOUT_MS });
    if (x.status !== 0) throw new VerifyError('wrapper_unavailable', `cannot unpack the export of wrapper.dir ${quote(dir)}`);
    fs.rmSync(tar, { force: true });
    lockTree(root);
  } catch (e) { drop(); throw e; }
  return { root, release: drop };
}

/** The export a wrapped command needs for this spawn (null when its wrapper has no `{wrapper_dir}` use). */
function exportFor(cmd, tmp, label) {
  if (!exportsDir(cmd.wrapper)) return null;
  if (!cmd.wrapper.source) throw new VerifyError('wrapper_unavailable', `wrapper.dir of command ${quote(cmd.id)} has no commit to be exported from`);
  return exportDir(cmd.wrapper.source, cmd.wrapper.dir, tmp, label);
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

module.exports = { BOOTSTRAP_SIDE, wrapperFilesChange, wrapperPolicy, effectiveGuardPaths, symlinkTarget, assertSource, bindSource, exportDir, exportFor, exportsDir, DIR_TOKEN, bootstrapFingerprint, assertClosed, assertWrapperRan, parseWrapper, topWrapper, commandWrapper, applyTop, wrapArgv, ARGV_SEPARATOR };
