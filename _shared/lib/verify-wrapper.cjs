'use strict';

// Test-sandbox wrapper of `.a1/verify.json` (spec 037-test-sandbox-wrapper).
// A wrapper is `{ argv: [<non-empty strings>], dir?: <project-relative directory>, guard_paths?: [<project-relative paths>] }`.
// A top-level `wrapper` applies to every command; a per-command `wrapper` replaces it for that command. The executed argv is
// `[...wrapper.argv, '--', ...command.argv]`. With `dir`, the token `{wrapper_dir}` in a wrapper argv element is replaced by a
// private read-only export of that directory taken from the BASE commit (the HEAD commit in the bootstrap branch) before every
// spawn: the wrapper does not run from the writable snapshot. Without `dir` the wrapper is external (bwrap, /usr/bin/x).
// Protection level (stated in the help): this guards against changes through the cwd and the snapshot and against accidental
// damage. Against malicious code of the same uid only an isolating wrapper (the shipped hull, spec 043 / feature 047) protects.
// Which file the declaration is read from is decided by the caller (verify-run.cjs): with --base only the merge-base file.
// Nothing here mutates its input; every function returns new values.

const fs = require('fs');
const path = require('path');
const vb = require('./verify-base.cjs');
const rmGuard = require('./rm-guard.cjs');
const { splitNul } = require('./verify-check.cjs');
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

/**
 * The wrapper argv elements that can name the program or script that runs: argv[0] (a program name without a slash is looked up on
 * PATH and is never a project path), and argv[1] only behind such a bare program (an interpreter: `python3 tools/wrap.py`,
 * `bash wrap.sh`). Nothing after a {wrapper_dir} element, and later elements are not inspected (documented limit).
 */
function entryElements(argv) {
  if (argv[0].includes(DIR_TOKEN)) return [];
  const bare = !argv[0].includes('/');
  return bare && argv.length > 1 && !argv[1].includes(DIR_TOKEN) ? [argv[0], argv[1]] : [argv[0]];
}

/** Project path form: a relative token with a slash (`./bin/wrap`, `../x`, `tools/wrap.py`); not an option, not absolute, no `=` (env FOO=a/b, --flag=x), no bare `.5m`. */
function isProjectPathForm(t) {
  return !t.startsWith('-') && !t.includes('=') && !path.isAbsolute(t) && t.includes('/');
}

function checkDir(dir, where) {
  const n = typeof dir === 'string' ? path.posix.normalize(dir).replace(/\/$/, '') : '';
  const bad = typeof dir !== 'string' || dir === '' || dir.includes('\0') || path.isAbsolute(dir) || n === '.' || n === '..' || dir.split('/').some((x) => x === '..');
  if (bad) throw new VerifyError('bad_config', `${where}.dir: ${JSON.stringify(dir)} is not a project-relative directory without .. segments`);
  return n;
}

/**
 * Validates one `wrapper` value. Any other shape is `bad_config` naming the key (FR-001); false, null, {} and other
 * opt-out values are refused the same way (FR-009).
 * @param {*} value the raw `wrapper` value
 * @param {string} where key path for the message, e.g. `wrapper` or `commands[2].wrapper`
 * @returns {{argv: string[], dir?: string, guard_paths: string[]}} dir normalised (no trailing slash); guard_paths [] when absent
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
const SUBMODULE_MODE = '160000';
const SYMLINK_DEPTH = 5;
const refused = (rel, why) => new VerifyError('wrapper_unavailable', `the guarded file ${quote(rel)} ${why}`);

/** The project's `--show-prefix` ('' or 'proj/' below the git root); callers that look up many paths compute it once. */
function showPrefix(project) {
  const out = vb.gitPinned(project, ['rev-parse', '--show-prefix']);
  if (out === null) throw new VerifyError('git_failed', 'cannot read the position of the project in the git work tree');
  return out.trim();
}

/** The direct entries of a tree as `{mode, type, id, name}`; with `-r` in `flags`, every non-tree entry below it. A git failure is an error. */
function listTree(project, treeish, flags = []) {
  const out = vb.gitPinned(project, ['ls-tree', '--full-tree', '-z', ...flags, treeish]);
  if (out === null) throw new VerifyError('git_failed', 'cannot list a tree of the commit');
  return splitNul(out).map((rec) => /^(\d+) (\w+) ([0-9a-f]+)\t(.*)$/s.exec(rec)).filter(Boolean).map((m) => ({ mode: m[1], type: m[2], id: m[3], name: m[4] }));
}

/**
 * Looks up the project-relative `rel` at `sha`, one folder at a time: `{entry}` (`{mode, type, id}` or null when absent), or
 * `{entry: null, blocked}` when a folder part is a link or a submodule. Resolved relative to the project, NOT to the git root (the
 * prefix is added here). Exact names (no pathspec or glob magic).
 */
function lookupEntry(project, sha, rel, prefix = showPrefix(project)) {
  if (!sha) return { entry: null };
  const parent = path.posix.dirname(rel);
  const dir = path.posix.normalize(`${prefix}${parent === '.' ? '' : parent}`).replace(/^\.\/?$/, '').replace(/\/$/, '');
  let treeish = `${sha}:`;
  for (const name of dir === '' ? [] : dir.split('/')) {
    const e = listTree(project, treeish).find((x) => x.name === name);
    if (e && (e.mode === SYMLINK_MODE || e.mode === SUBMODULE_MODE)) return { entry: null, blocked: e.mode === SYMLINK_MODE ? 'a link' : 'a submodule' };
    if (!e || e.type !== 'tree') return { entry: null };
    treeish = e.id;
  }
  return { entry: listTree(project, treeish).find((x) => x.name === path.posix.basename(rel)) || null };
}

/** The entry of a guarded path, or null when absent; a path with a link or a submodule in its folder part cannot be judged. */
function treeEntry(project, sha, rel, prefix) {
  const found = lookupEntry(project, sha, rel, prefix);
  if (found.blocked) throw refused(rel, `has ${found.blocked} in its folder part and cannot be judged`);
  return found.entry;
}

/** True when `rel` is a link, or has a link or a submodule in its folder part, at one of the commits; a git failure counts as true. */
function reachedThroughLink(project, shas, rel) {
  try {
    const prefix = showPrefix(project);
    return shas.some((sha) => {
      const found = lookupEntry(project, sha, rel, prefix);
      return found.blocked !== undefined || (found.entry !== null && found.entry.mode === SYMLINK_MODE);
    });
  } catch (_e) { return true; }
}

/**
 * Classifies the entry `rel` at `sha`: `{kind: 'none'}` (not a symlink or absent), `{kind: 'target', target, text}` (target
 * project-relative, text exactly as stored) or `{kind: 'bad', why}` (absolute, empty, escaping the project or unreadable target).
 * The exact text counts. `plain` (the text without a final line break) is refused and listed as well: on purpose the stricter side.
 */
function classifyLink(project, sha, rel, prefix) {
  const e = treeEntry(project, sha, rel, prefix);
  if (e === null || e.mode !== SYMLINK_MODE) return { kind: 'none' };
  const text = vb.gitPinned(project, ['cat-file', 'blob', e.id]);
  if (text === null || text === '' || text.includes('\0') || path.isAbsolute(text)) return { kind: 'bad', why: 'an absolute, empty or unreadable target' };
  const resolve = (t) => path.posix.normalize(path.posix.join(path.posix.dirname(rel), t));
  const escapes = (r) => r === '.' || r === '..' || r.startsWith('../');
  const resolved = resolve(text);
  const plain = resolve(text.replace(/\n$/, ''));
  if (escapes(resolved) || escapes(plain)) return { kind: 'bad', why: 'a target outside the project' };
  return { kind: 'target', target: resolved.replace(/\/$/, ''), plain: plain.replace(/\/$/, ''), text };
}

/** The project-relative target of the symlink `rel` at `sha`, or null (not a symlink, absolute, unreadable or escaping the project). */
function symlinkTarget(project, sha, rel, prefix) {
  const c = classifyLink(project, sha, rel, prefix);
  return c.kind === 'target' ? c.target : null;
}

/**
 * Resolves the link `start` segment by segment, the way the file system does, and adds every entry used to `walk.out`. A way that
 * leads back to itself, or passes more than SYMLINK_DEPTH links, is refused.
 * @returns {string} the project-relative path reached (no link in it)
 */
function followLink(walk, start) {
  const { project, sha, prefix, out } = walk;
  const seen = new Set();
  let done = start.split('/').slice(0, -1);
  let todo = [path.posix.basename(start)];
  let hops = 0; // counted on its own: the limit holds without the state set
  while (todo.length > 0) {
    const [seg, ...rest] = todo;
    todo = rest;
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (done.length === 0) throw refused(start, 'is a symlink with a target outside the project');
      done = done.slice(0, -1);
      continue;
    }
    const at = [...done, seg].join('/');
    const link = classifyLink(project, sha, at, prefix);
    if (link.kind === 'bad') throw refused(at, `is a symlink with ${link.why}; a wrapper must not depend on a file outside the project`);
    if (link.kind === 'none') { done = [...done, seg]; continue; }
    const state = JSON.stringify([at, todo]);
    if (seen.has(state)) throw refused(start, 'is a symlink that leads back to itself');
    if (hops >= SYMLINK_DEPTH) throw refused(start, `leads through more than ${SYMLINK_DEPTH} symlinks`);
    if (hops > 0) out.add(at); // the first link is the path judged here, listed by its caller
    seen.add(state);
    hops += 1;
    if (todo.every((s) => s === '' || s === '.')) { out.add(link.target); out.add(link.plain); } // only a last step is an entry itself
    todo = [...link.text.split('/'), ...todo];
  }
  if (done.length === 0) throw refused(start, 'is a symlink with a target outside the project');
  out.add(done.join('/'));
  return done.join('/');
}

/** One guarded path at one commit: a link is followed; below a folder every link is followed too. `walked` ends folder cycles. */
function judgeEntry(walk, rel, walked) {
  const at = path.posix.normalize(rel).replace(/\/$/, '');
  const entry = treeEntry(walk.project, walk.sha, at, walk.prefix);
  if (entry === null || walked.has(at)) return;
  walked.add(at);
  if (entry.mode === SYMLINK_MODE) { judgeEntry(walk, followLink(walk, at), walked); return; }
  if (entry.type !== 'tree') return;
  for (const e of listTree(walk.project, entry.id, ['-r'])) {
    if (e.mode === SYMLINK_MODE) judgeEntry(walk, `${at}/${e.name}`, walked);
  }
}

/**
 * The paths whose change between merge-base and HEAD is a wrapper change (FR-008): the declared `guard_paths` (each with every
 * entry it uses, checked at each of `shas`: link targets, links met on the way, links below a guarded folder) and every declared
 * wrapper `dir` (a directory covers every file below it). Sorted, unique. A guarded path that cannot be judged (a link or a
 * submodule in its folder part, a target that is absolute, empty or outside the project, too many links, a cycle) throws
 * wrapper_unavailable (never a silently shorter list). The files of `dir` are the ones the runner exports; a symlink inside
 * `dir` that leaves it is refused by assertSource.
 * @param {{guardPaths: string[], dirs: string[]}} policy from wrapperPolicy
 * @param {(string|null)[]} shas the commits whose trees are searched
 */
function effectiveGuardPaths(project, policy, shas) {
  const out = new Set([...(policy.dirs || []), ...policy.guardPaths]);
  const commits = policy.guardPaths.length === 0 ? [] : shas.filter(Boolean);
  const prefix = commits.length === 0 ? '' : showPrefix(project);
  for (const sha of commits) {
    const walked = new Set();
    for (const g of policy.guardPaths) judgeEntry({ project, sha, prefix, out }, g, walked);
  }
  return [...out].sort();
}

/**
 * Bootstrap (the PR supplies the wrapper): the fingerprint the mandatory disposition covers = the config-change
 * fingerprint plus the HEAD content id of every guarded wrapper file or directory, so a later commit that swaps the wrapper
 * script (or adds a neighbour) invalidates an earlier disposition. Unchanged when the head has no such path.
 * A listed path behind a link holds no entry of its own: the entries really used are listed beside it.
 * @returns {string} fingerprint
 */
function bootstrapFingerprint(project, headSha, policy, configFingerprint) {
  const paths = effectiveGuardPaths(project, policy, [headSha]);
  if (paths.length === 0) return configFingerprint;
  const prefix = showPrefix(project);
  const entries = paths.map((p) => { const e = lookupEntry(project, headSha, p, prefix).entry; return [p, e ? e.id : 'absent']; });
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
  const out = vb.gitPinned(project, ['diff', '--name-only', '--no-renames', '-z', baseSha, headSha, '--', ...guardPaths.map((p) => `:(literal)${p}`)]);
  if (out === null) throw new VerifyError('git_failed', 'cannot diff the wrapper guard_paths between the merge-base and HEAD');
  const paths = splitNul(out).sort();
  if (paths.length === 0) return null;
  const entries = paths.map((p) => [p, (vb.gitPinned(project, ['rev-parse', '--verify', `${headSha}:${p}`]) || 'deleted').trim()]);
  const text = vb.canon({ wrapper_files_changed: entries });
  return { paths, fingerprint: fingerprintOf(vb.CONFIG_RULE, vb.CONFIG_FILE, text), text };
}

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

/** Does the symlink `inside` (path inside dir) with target text `text` leave dir, or traverse (or end at) another symlink of dir? */
function linkLeaves(inside, text, linkSet) {
  if (text === '' || text.includes('\0') || path.isAbsolute(text)) return true;
  const here = path.posix.dirname(inside);
  const cur = here === '.' ? [] : here.split('/');
  for (const seg of text.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') { if (cur.length === 0) return true; cur.pop(); continue; }
    cur.push(seg);
    if (linkSet.has(cur.join('/'))) return true;
  }
  return false;
}

/**
 * Before the first spawn (a git-only check; its tree reads use the pinned env): every used `dir` must be a real directory tree at the commit `sha` the
 * wrapper is exported from (missing, a file or a symlink is bad_config naming wrapper.dir), no symlink inside it may leave it or
 * traverse another symlink (wrapper_unavailable), and no wrapper may name a project file at its entry position outside the token form:
 * argv[1] behind a bare interpreter that is a file of the project root (`bash wrap.sh`) is bad_config.
 * @param {string} project
 * @param {string|null} sha commit the wrapper dirs come from
 * @param {{wrappers: {argv: string[], dir: string|null}[], dirs: string[]}} policy
 */
function assertSource(project, sha, policy) {
  const prefix = sha ? showPrefix(project) : '';
  for (const w of policy.wrappers) {
    const t = entryElements(w.argv)[1];
    const e = t !== undefined && sha && !t.startsWith('-') && !t.includes('=') && !t.includes('/') ? lookupEntry(project, sha, t, prefix).entry : null;
    if (e !== null && e.type === 'blob') throw new VerifyError('bad_config', `the wrapper argv element ${quote(t)} names a project file: the wrapper must not run from the writable snapshot. Declare wrapper.dir and use ${DIR_TOKEN}/...`);
  }
  for (const dir of usedDirs(policy)) {
    if (!sha) throw new VerifyError('wrapper_unavailable', `wrapper.dir ${quote(dir)} needs a git commit to export it from`);
    const e = lookupEntry(project, sha, dir, prefix).entry; // a link or submodule above it: not a directory here
    if (e === null || e.type !== 'tree') throw new VerifyError('bad_config', `wrapper.dir ${quote(dir)} is not a directory at the commit the wrapper is exported from (missing, a file or a symlink)`);
    const out = vb.gitPinned(project, ['ls-tree', '-r', '-z', '--full-tree', sha, '--', `${prefix}${dir}`]);
    if (out === null) throw new VerifyError('wrapper_unavailable', `cannot list wrapper.dir ${quote(dir)}`);
    const links = splitNul(out).map((rec) => /^(\d+) (\w+) ([0-9a-f]+)\t([^]*)$/.exec(rec)).filter((m) => m && m[1] === SYMLINK_MODE)
      .map((m) => ({ inside: m[4].slice(`${prefix}${dir}/`.length), id: m[3] }));
    const linkSet = new Set(links.map((l) => l.inside));
    for (const l of links) {
      const text = (vb.gitPinned(project, ['cat-file', 'blob', l.id]) || '').replace(/\n$/, '');
      if (linkLeaves(l.inside, text, linkSet)) throw new VerifyError('wrapper_unavailable', `${quote(l.inside)} in wrapper.dir ${quote(dir)} is a symlink that leaves the directory or traverses another symlink`);
    }
  }
}

/** The wrapper with the source it is exported from and the tree id of its `dir` there (the cache key), copies only. */
function bindSource(wrapper, project, sha) {
  const e = wrapper.dir && sha ? lookupEntry(project, sha, wrapper.dir).entry : null;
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
 * Exports `dir` of the commit `src.sha` into a fresh private directory under `tmp` (created 0700 by mkdtemp, then directories locked
 * to 0500 and files to 0444/0555) and returns `{root, release}`. `root` holds the CONTENTS of `dir`. The tree is written from
 * `ls-tree` and raw blobs (no git archive: no attribute or filter applies). The wrapper is run from there, not from the writable
 * snapshot; the caller releases it after the spawn on every path (release makes the tree writable again and removes it; it refuses
 * a path that is not a direct child of `tmp`).
 * @param {{project: string, sha: string}} src
 * @param {string} dir project-relative directory
 * @param {string} tmp the run's private temp dir
 * @param {string} label spawn label (part of the directory name)
 * @returns {{root: string, release: () => void}}
 */
function exportDir(src, dir, tmp, label) {
  const root = fs.mkdtempSync(path.join(tmp, `wx-${label}-`));
  const unregister = vb.cleanupOnExit(root);
  const drop = () => { try { vb.rmTree(root, tmp); } finally { unregister(); } };
  try {
    vb.exportTree(src.project, `${src.sha}:${showPrefix(src.project)}${dir}`, root, 'wrapper_unavailable');
    lockTree(root);
  } catch (e) {
    try { drop(); } catch (_e2) { /* the export error is the one to report */ }
    throw e;
  }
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

// ---------------------------------------------------------------------------------------------------------------------------------------
// The outer sandbox hull (spec 043 FR-015..FR-018). When the TRUSTED config (the merge-base's, see verify-base.cjs outerSandboxRecord) says
// `outer_sandbox.required: true`, every verify command is spawned as `[hull, <dir>, options..., --, ...wrapper.argv, --, ...argv]`: the hull outside,
// the 037 wrapper (from the base export) inside, the runner and merge-check process outside (no gh token, no gate-log lock override). The hull is
// the file next to the runner code (never a path from the environment or PATH); there is no switch that skips it.
// ---------------------------------------------------------------------------------------------------------------------------------------
const HULL_BIN = path.join(__dirname, '..', 'bin', 'outer-sandbox.sh');
const HULL_EXITS = Object.freeze([97, 99]);                                    // setup failure, no usable sandbox: the hull never started the command
const HULL_INTEGRITY_EXITS = Object.freeze([95, 96]);                          // git state of the work tree changed (95), run dir not removable (96): the hull's own post-check
const HULL_TERM_GRACE_MS = 30 * 1000;                                          // after SIGTERM the hull forwards it (10 s kill grace) and runs its post-check; SIGKILL only after this
const HULL_GRACE_ENV = 'A1_VERIFY_HULL_GRACE_MS';                              // test seam of the runner process (never of the payload); bounded, shortens only
const HULL_GRACE_MAX_MS = 60 * 1000;
const HULL_SAID_RE = /^outer-sandbox: (?:INTEGRITY|LEFTOVER|exit 9[0-9]).*$/gm; // the lines that explain exit 95/96
const HULL_SAID_MAX = 700;
const HULL_MESSAGE_RE = /^(outer-sandbox: |Usage: outer-sandbox\.sh)/m;         // what the hull itself prints (told apart from a wrapper's own 97/99)
const HULL_ENV_DROP = Object.freeze(['A1_OUTER_NETWORK', 'A1_OUTER_GH', 'A1_OUTER_GH_DIR', 'A1_OUTER_HOST_PATH']); // maintainer opt-ins of the manual mode and the hull's own test seam never reach a per-command hull
const HULL_DEFAULT_SECS = 1800;                                                // RuntimeMaxSec default of the hull (A1_TEST_SECS)
const HULL_CAP_MARGIN_SECS = 120;                                              // the hull cap stays above the runner's timeout: the runner's fires first
const MS_PER_SEC = 1000;
const HULL_HEAD_BYTES = 8192;
const HULL_LINE_MAX = 200;

/** The hull script next to this code, canonical, a regular executable file; else outer_sandbox_unavailable (nothing is started). */
function hullFile() {
  try {
    const real = fs.realpathSync(HULL_BIN);
    const st = fs.statSync(real);
    if (st.isFile() && (st.mode & 0o111) !== 0) return real;
  } catch (_e) { /* named below */ }
  throw new VerifyError('outer_sandbox_unavailable', 'the outer sandbox hull (_shared/bin/outer-sandbox.sh) is missing or not executable; required is true, so nothing is started');
}

/**
 * The hull a run uses: only when the trusted `outer` record says required (never the worktree or head file), or when a hull source was named for a
 * bootstrap run (see hullSource); else null.
 * @param {{required: boolean, config_ref: string}|null} outer the run record's outer_sandbox
 * @param {string} project canonical project directory (the git work tree the hull reads the config from)
 * @param {{bin?: string, export?: {project: string, sha: string}}|null} [src] from hullSource: a known-good file or an export of the base commit
 * @returns {{bin: string|null, export?: object, configRef: string, project: string}|null} `bin` is null while the hull is still to be exported (per spawn)
 */
function hullSpec(outer, project, src) {
  if (!outer) return null;
  const named = !!src && (typeof src.bin === 'string' || !!src.export);
  if (outer.required !== true && !named) return null;
  const common = { configRef: outer.config_ref, project };
  if (src && src.export) return Object.freeze({ ...common, bin: null, export: Object.freeze({ ...src.export }) });
  return Object.freeze({ ...common, bin: src && typeof src.bin === 'string' ? src.bin : hullFile() });
}

// FR-019: which hull may run when the PR itself touches the hull -------------------------------------------------------------------------
const HULL_PATHS = Object.freeze(['_shared/bin/outer-sandbox.sh', '_shared/bin/outer-sandbox-prefix.sh', '_shared/bin/rm-guard.sh']); // the script and its two sourced helpers (the run dir helper and the deletion guard twin), in this order
const WRITABLE_BY_OTHERS = 0o022;
const HULL_EXPORT_FILE_MODE = 0o555;
const HULL_EXPORT_DIR_MODE = 0o500;
const unavailable = (message) => new VerifyError('outer_sandbox_unavailable', `${message}; nothing was started`);

/** Do the hull files differ between the merge-base and HEAD (a file added, changed or removed)? Fail closed when git cannot tell. */
function hullChanged(project, baseSha, head) {
  if (!baseSha || !head) return false;
  const out = vb.gitPinned(project, ['diff', '--name-only', '-z', '--no-renames', baseSha, head, '--', ...HULL_PATHS]);
  if (out === null) throw unavailable('cannot compare the hull files between the merge-base and HEAD');
  return out.length > 0;
}

/**
 * A hull file named by the maintainer (`--known-good-hull`): absolute, canonical, a regular executable file, owned by you or root, in a
 * directory that is owned the same way, neither writable by group or others, and not inside the project's git work tree (the PR tree).
 * @returns {string} the canonical path
 * @throws {VerifyError} outer_sandbox_unavailable
 */
function checkKnownGood(file, project) {
  const bad = (why) => unavailable(`--known-good-hull ${quote(file)} ${why}`);
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw bad('must be an absolute path');
  let real;
  let st;
  let dirSt;
  try { real = fs.realpathSync(file); st = fs.statSync(real); dirSt = fs.statSync(path.dirname(real)); } catch (_e) { throw bad('does not exist'); }
  const top = (vb.gitPinned(project, ['rev-parse', '--show-toplevel']) || '').trim();
  const roots = [fs.realpathSync(project), ...(top ? [fs.realpathSync(top)] : [])];
  const inside = roots.some((r) => real === r || real.startsWith(r + path.sep));
  if (inside) throw bad('lies inside the project tree (the PR tree); name a copy outside it');
  if (!st.isFile() || (st.mode & 0o111) === 0) throw bad('is not an executable regular file');
  const me = process.getuid();
  if ([st, dirSt].some((x) => x.uid !== me && x.uid !== 0)) throw bad('or its directory is not owned by you or root');
  if ((st.mode & WRITABLE_BY_OTHERS) !== 0) throw bad('is writable by group or others');
  if ((dirSt.mode & WRITABLE_BY_OTHERS) !== 0) throw bad('has a directory that is writable by group or others');
  return real;
}

/** The base commit as the hull source: an export per spawn (see exportHull); none at all when the base has no hull. */
function baseHullSource(project, sha, bootstrap) {
  if (vb.gitPinned(project, ['cat-file', '-e', `${sha}:${HULL_PATHS[0]}`]) !== null) return { export: { project, sha } };
  if (bootstrap) return { missing: true };
  throw unavailable(`the base commit has no hull (${HULL_PATHS[0]}), outer_sandbox.required is true and the PR changes the hull; name a known-good copy with --known-good-hull <file>`);
}

/**
 * FR-019, the bootstrap rule. A PR that adds `outer_sandbox` (bootstrap) or changes the hull files while the BASE requires the hull must not be
 * checked by the hull of its own tree: the hull is the one named with --known-good-hull, else an export of the BASE commit; the head side then runs
 * with the network off (a trusted config that says `network: "on"` is refused for such a run). A named hull is validated on every run.
 * @param {object|null} outer the run record's outer_sandbox (trusted base values)
 * @param {{knownGood?: string, project: string, baseSha: string|null, head: string|null}} c
 * @returns {{bin: string}|{export: object}|{missing: true}|null} null: nothing special (the runner's own hull when required, else none); missing: a bootstrap with no hull to use
 */
function hullSource(outer, c) {
  const known = c.knownGood === undefined ? null : checkKnownGood(c.knownGood, c.project);
  const noteIgnored = (k) => { if (k !== null) process.stderr.write('verify: --known-good-hull is ignored: the trusted config has no outer_sandbox record that requires the hull or changes it, so no hull is started\n'); return null; };
  if (!outer) return noteIgnored(known);
  const bootstrap = outer.bootstrap === true;
  const needsTrusted = bootstrap || (outer.required === true && hullChanged(c.project, c.baseSha, c.head));
  if (needsTrusted && outer.network === 'on') throw unavailable('the trusted outer_sandbox config says network "on", but the head side of a bootstrap or hull-changing check must run with the network off');
  if (known !== null && (outer.required === true || needsTrusted)) return { bin: known };
  if (needsTrusted) return baseHullSource(c.project, c.baseSha, bootstrap);
  return noteIgnored(known);
}

/**
 * The base commit's hull files in a fresh private directory under `tmp` (files 0555, directory 0500), created before and removed after every
 * spawn; the helpers are optional (a hull that sources a missing one fails with exit 97, which is outer_sandbox_unavailable).
 * @returns {{bin: string, release: () => void}}
 */
function exportHull(src, tmp, label) {
  const root = fs.mkdtempSync(path.join(tmp, `hx-${label}-`));
  const unregister = vb.cleanupOnExit(root);
  const drop = () => { try { vb.rmTree(root, tmp); } finally { unregister(); } };
  try {
    for (const rel of HULL_PATHS) {
      const text = vb.gitPinned(src.project, ['show', `${src.sha}:${rel}`]);
      if (text !== null) fs.writeFileSync(path.join(root, path.basename(rel)), text, { mode: HULL_EXPORT_FILE_MODE });
    }
    if (!fs.existsSync(path.join(root, path.basename(HULL_PATHS[0])))) throw unavailable('the hull file is missing at the base commit');
    fs.chmodSync(root, HULL_EXPORT_DIR_MODE);
  } catch (e) {
    try { drop(); } catch (_e2) { /* the export error is the one to report */ }
    throw e;
  }
  return { bin: path.join(root, path.basename(HULL_PATHS[0])), release: drop };
}

/** FR-015: with required true every command carries the hull; one that does not would run outside it: outer_sandbox_required naming it, before any spawn. */
function assertHullClosed(outer, commands) {
  if (!outer || outer.required !== true) return;
  const open = commands.find((c) => !c.hull);
  if (open) throw new VerifyError('outer_sandbox_required', `outer_sandbox.required is true but command ${quote(open.id)} would run outside the outer sandbox; nothing was started`);
}

/** The hull's time cap for a command: its default, raised above the runner's timeout so the runner always fires first (037 nested-cap rule). */
function hullCapSecs(timeoutMs) {
  const secs = Number.isFinite(timeoutMs) ? Math.ceil(timeoutMs / MS_PER_SEC) + HULL_CAP_MARGIN_SECS : 0;
  return Math.max(HULL_DEFAULT_SECS, secs);
}

/** The environment of a hull spawn: the caller's, without the manual-mode opt-ins (network, gh), with the cap above the command's timeout. A new object. */
function hullEnv(env, cmd) {
  const kept = Object.entries(env || process.env).filter(([k]) => !HULL_ENV_DROP.includes(k));
  return { ...Object.fromEntries(kept), A1_TEST_SECS: String(hullCapSecs(cmd.timeoutMs)), A1_OUTER_NODE: process.execPath }; // the hull reads the config with the node that runs the runner, found on no PATH
}

/** A private, empty scratch directory for one spawn (the command's report file is written there, bound read-write into the hull). */
function hullScratch(tmp, label) {
  const dir = path.join(tmp, `hull-${label}`);
  fs.mkdirSync(dir, { mode: 0o700 });
  return dir;
}

/**
 * `[hull, <dir>, options..., --, ...inner]`; inner is `wrapArgv(...)`, so the wrapper stays inside the hull. A command in the project tree itself runs
 * as a git work tree; one in a snapshot (verify run --base, merge-check) as a plain directory with the config read from the project.
 * Every option is passed on both sides of a comparison alike (the same config ref, caps, scratch rules).
 * @param {string|null} exportRoot the wrapper export (bound read-only), or null
 */
function hullArgv(cmd, cwd, exportRoot, rwDir, inner) {
  const plain = fs.realpathSync(cwd) !== cmd.hull.project;
  const opts = [...(plain ? ['--config-repo', cmd.hull.project] : []), '--config-ref', cmd.hull.configRef, ...(exportRoot ? ['--ro-path', exportRoot] : []), '--rw-path', rwDir];
  return [cmd.hull.bin, cwd, ...opts, ARGV_SEPARATOR, ...inner];
}

/** The grace period between SIGTERM and SIGKILL for a hull spawn (the hull's post-check runs inside it). A valid A1_VERIFY_HULL_GRACE_MS of the runner's own environment shortens it. */
function hullTermGraceMs() {
  const v = Number(process.env[HULL_GRACE_ENV]);
  return Number.isInteger(v) && v >= 1 && v <= HULL_GRACE_MAX_MS ? Math.min(v, HULL_TERM_GRACE_MS) : HULL_TERM_GRACE_MS;
}

/**
 * The first and the last bytes of a stderr capture, or '' (missing or unreadable). The hull says its piece at the END (post-check, cleanup), after whatever the payload wrote,
 * so the tail matters as much as the head. The file is removed afterwards.
 */
function readHead(file) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const buf = Buffer.alloc(HULL_HEAD_BYTES);
    const head = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, 0));
    const tailFrom = Math.max(size - HULL_HEAD_BYTES, HULL_HEAD_BYTES);
    if (tailFrom >= size) return head;
    const tail = Buffer.alloc(size - tailFrom);
    return `${head}\n${tail.toString('utf8', 0, fs.readSync(fd, tail, 0, tail.length, tailFrom))}`;
  } catch (_e) { return ''; } finally {
    if (fd !== null) fs.closeSync(fd);
    try { rmGuard.rmFile(path.resolve(file), { roots: [path.dirname(path.resolve(file))], force: true }); } catch (_e) { /* the run's tmp dir is removed at the end anyway */ }
  }
}

/** Exit 97 or 99 of a command started through the hull is the hull's only when the hull said so on stderr (a suite or a wrapper may exit 97/99 itself). */
function hullFailed(cmd, r, stderrHead) {
  if (r.spawnError === true) return true;
  return HULL_EXITS.includes(r.status) && HULL_MESSAGE_RE.test(stderrHead);
}

/** Spec 043 SEC-1: the hull's own explanation of an integrity ending (INTEGRITY, LEFTOVER and exit lines), control characters removed, capped. */
function hullSaid(stderrHead) {
  const lines = (stderrHead.match(HULL_SAID_RE) || []).map((l) => l.replace(/[\u0000-\u001f\u007f]/g, '?'));
  return lines.join(' | ').slice(0, HULL_SAID_MAX);
}

/** An integrity ending of a hull spawn: exit 95/96 with the hull's line, a hard kill after the grace period, or the hull killed by a signal (no post-check ran). */
function hullIntegrity(r, stderrHead) {
  if (r.hardKilled === true || (typeof r.signal === 'string' && r.signal !== '')) return 'the hull did not finish its post-check (it was killed)';
  if (HULL_INTEGRITY_EXITS.includes(r.status) && HULL_MESSAGE_RE.test(stderrHead)) return `the hull exited ${r.status}`;
  return null;
}

/**
 * FR-017: a hull that cannot start the command (bwrap, scope, --unshare-net, a bind target, a prefix or the base dir missing: exit 97 or 99) is
 * `outer_sandbox_unavailable` naming the exit code and the command. Throws, so the run stops: never retried, never run outside the hull.
 * @param {{id: string, hull?: object, wrapper?: object|null}} cmd
 * @param {{spawnError?: boolean, status?: number|null}} r the spawn result
 * @param {string} stderrHead the first bytes of the spawn's stderr
 */
function assertHullRan(cmd, r, stderrHead) {
  if (!cmd.hull) return;
  const why = hullIntegrity(r, stderrHead);
  if (why !== null) throw new VerifyError('outer_sandbox_integrity', `${why} for command ${quote(cmd.id)}: ${hullSaid(stderrHead) || 'no explanation on stderr'}; the git state or the run dir cannot be trusted, no verdict, no retry; inspect the work tree by hand`);
  if (!hullFailed(cmd, r, stderrHead)) return;
  const line = (stderrHead.match(/^outer-sandbox: .*$/m) || [''])[0].replace(/[\u0000-\u001f\u007f]/g, '?').slice(0, HULL_LINE_MAX);
  const what = r.spawnError === true ? 'could not be started' : `exited ${r.status}`;
  throw new VerifyError('outer_sandbox_unavailable', `the outer sandbox hull ${what} for command ${quote(cmd.id)}${line ? ` (${line})` : ''}; the command was not run and is never run outside the hull`);
}

const BOOTSTRAP_SIDE = 'base_skipped_bootstrap';

module.exports = { hullSource, hullChanged, checkKnownGood, exportHull, hullSpec, assertHullClosed, hullEnv, hullScratch, hullArgv, hullCapSecs, readHead, hullTermGraceMs, assertHullRan, BOOTSTRAP_SIDE, wrapperFilesChange, wrapperPolicy, effectiveGuardPaths, reachedThroughLink, symlinkTarget, assertSource, bindSource, exportDir, exportFor, exportsDir, DIR_TOKEN, bootstrapFingerprint, assertClosed, assertWrapperRan, parseWrapper, topWrapper, commandWrapper, applyTop, wrapArgv, ARGV_SEPARATOR };
