'use strict';

// `verify run --base` support (spec 017 FR-015, FR-016, FR-039):
//   - merge-base resolution that fails closed (shallow clone without the base: exit 2, message names the fetch),
//   - a snapshot (ls-tree + raw blobs, no git archive) of the merge-base in a guarded temp dir (never a checkout in the live tree),
//   - the pure settle rules: single retry -> flaky, flaky_base, head-vs-base failing-set subset compare,
//   - the result cache `.a1/verify-cache/<sha>-<command hash>.json` (git-excluded like the gate log),
//   - flakyBaseGrown(): the frozen-list check `pr merge-check` uses (reason flaky_base_grown, wave 10).
// No raw command output is ever stored: only the per-command records `runCommand` returns (counts, ids, codes).

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { pinnedGitEnv } = require('./xprov-common.cjs');

/** pinnedGitEnv for the verify git calls on the user's project: GIT_CONFIG_GLOBAL=/dev/null drops a global safe.directory, so the
 * project path is pinned as safe (appended after the existing pinned keys; the xprov callers keep the plain pinnedGitEnv). */
let lazyFetchOff = false; // set only inside withoutLazyFetch: a read-only command must not let a partial clone download objects

/** Runs the synchronous `fn` with GIT_NO_LAZY_FETCH=1 on every verify git call made inside it; other callers keep their environment. */
function withoutLazyFetch(fn) {
  lazyFetchOff = true;
  try { return fn(); } finally { lazyFetchOff = false; }
}

function verifyGitEnv(project) {
  const env = pinnedGitEnv(process.env);
  if (lazyFetchOff) env.GIT_NO_LAZY_FETCH = '1';
  const n = Number(env.GIT_CONFIG_COUNT) || 0;
  env[`GIT_CONFIG_KEY_${n}`] = 'safe.directory';
  env[`GIT_CONFIG_VALUE_${n}`] = path.resolve(project);
  env.GIT_CONFIG_COUNT = String(n + 1);
  return env;
}
const { fingerprintOf } = require('./disposition-store.cjs');
const rmGuard = require('./rm-guard.cjs');

const CACHE_DIR = '.a1/verify-cache';
const CACHE_EXCLUDE = '.a1/verify-cache/';
const CACHE_VERSION = 1;
const MAX_CACHE_BYTES = 8 * 1024 * 1024;
const A1_PREFIX = '.a1/';
const LOCKFILES = Object.freeze(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock']);
// A head failure with one of these reasons is never recorded as pre_existing_red, whatever the base shows:
// a crash or a timeout tells nothing about which tests were red before, and a command that refused to run outside the
// outer-sandbox hull (needs_hull, spec 047) never ran its tests at all. (A command that cannot start is not listed:
// runCommand throws VerifyError spawn_failed, exit 2, before any record reaches settle().) needs_hull is not in RETRYABLE.
const NEVER_PRE_EXISTING = Object.freeze(['timeout', 'implausible_crash', 'needs_hull']);
const CONFIG_FILE = '.a1/verify.json';
const CONFIG_RULE = 'verify-config';
const SHA_RE = /^[0-9a-f]{40}$/;
const RETRYABLE = Object.freeze(['command_failed', 'reported_failures', 'signal', 'implausible_crash']);
const ARCHIVE_TIMEOUT_MS = 10 * 60 * 1000;

class VerifyError extends Error {
  constructor(reason, message) { super(message || reason); this.reason = reason; }
}

/** Merge-base sha of `ref` and HEAD; exit 2 (VerifyError) when git cannot resolve it. */
function resolveMergeBase(project, ref) {
  if (typeof ref !== 'string' || ref.startsWith('-') || /[\0\s]/.test(ref)) throw new VerifyError('base_unresolved', `unsafe --base ${JSON.stringify(ref)}`);
  const sha = gitPinned(project, ['rev-parse', '--verify', `${ref}^{commit}`]);
  if (sha === null) throw new VerifyError('base_unresolved', `--base ${ref} does not resolve to a commit; in a shallow clone run: git fetch origin ${ref} (and deepen with --unshallow)`);
  const mb = gitPinned(project, ['merge-base', sha.trim(), 'HEAD']);
  if (mb === null || !SHA_RE.test(mb.trim())) throw new VerifyError('base_unresolved', `no merge-base between ${ref} and HEAD (shallow clone?); run: git fetch --unshallow origin ${ref}`);
  return mb.trim();
}

/** realpath of the deepest existing ancestor of `abs`, with the not-yet-existing tail appended. */
function realWithTail(abs) {
  let dir = abs;
  const tail = [];
  for (;;) {
    try { return path.join(fs.realpathSync(dir), ...tail.reverse()); } catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw new VerifyError('usage', `--out cannot be resolved: ${e.message}`);
      const up = path.dirname(dir);
      if (up === dir) return abs;
      tail.push(path.basename(dir));
      dir = up;
    }
  }
}

const inside = (root, p) => p === root || p.startsWith(root + path.sep);

/**
 * Refuses an `--out` target a committed symlink could redirect (PR #158 review, SEC-2): the file itself being a symlink or
 * not a regular file, and a path inside the project whose realpath leaves it. `strictRoot` also refuses a path that is
 * outside the project lexically (`verify feature`); `verify run` keeps accepting an explicit outside path (an owner choice).
 * @throws {VerifyError} usage (exit 2); the target is untouched
 */
function assertSafeOut(abs, project, strictRoot) {
  let st = null;
  try { st = fs.lstatSync(abs); } catch (e) {
    if (e.code !== 'ENOENT') throw new VerifyError('usage', `--out cannot be inspected: ${e.message}`);
  }
  if (st !== null && st.isSymbolicLink()) throw new VerifyError('usage', `--out ${abs} is a symlink; refusing to write through it`);
  if (st !== null && !st.isFile()) throw new VerifyError('usage', `--out ${abs} is not a regular file`);
  const root = fs.realpathSync(project);
  const lexicalInside = inside(path.resolve(project), abs) || inside(root, abs);
  if (strictRoot || lexicalInside) {
    if (!inside(root, realWithTail(abs))) throw new VerifyError('usage', `--out ${abs} resolves outside the project ${root}`);
  }
}

// Paths removed when the process exits through process.exit() (an intent child refused mid-run exits 77
// without unwinding the stack, so `finally` never runs): spec 017 review SEC-5.
const exitCleanup = new Set();
let exitHookInstalled = false;

function makeWritable(p) {
  let st;
  try { st = fs.lstatSync(p); } catch (_e) { return; }
  if (!st.isDirectory()) return;
  fs.chmodSync(p, 0o700);
  fs.readdirSync(p).forEach((n) => makeWritable(path.join(p, n)));
}

// The temp dir names this module's callers register for removal (a1-fx-verify-: snapshots, a1-verify-: the run's tmp dir (also the
// prefix of a1-verify-runner-), a1-fx-feature-: feature runs). The guard checks the first name below the temp dir against one of them.
const TMP_PREFIXES = Object.freeze(['a1-fx-verify-', 'a1-verify-', 'a1-fx-feature-']);
const SNAPSHOT_PREFIX = TMP_PREFIXES[0];

/** The canonical temp dir (the allowed root of the dirs this module creates); the plain path when it cannot be resolved. */
function tmpRoot() {
  try { return fs.realpathSync(os.tmpdir()); } catch (_e) { return path.resolve(os.tmpdir()); }
}

function tmpPrefixOf(p) {
  const segs = path.resolve(p).split(path.sep);
  return TMP_PREFIXES.find((pre) => segs.some((s) => s.startsWith(pre))) || SNAPSHOT_PREFIX;
}

/**
 * Removes a tree, also a read-only one (a wrapper export has 0500 directories): a refused removal makes the directories writable first.
 * `parent`: when given, `p` must be a direct child of it (a refusal is an Error, nothing is removed).
 */
function rmTree(p, parent) {
  if (parent !== undefined && path.dirname(path.resolve(p)) !== path.resolve(parent)) throw new Error(`refusing to remove ${p}: not a direct child of ${parent}`);
  if (!rmGuard.lexists(path.resolve(p))) return;   // nothing there, nothing to remove (what `force` did)
  const opts = parent !== undefined
    ? { roots: [path.resolve(parent)], force: true }
    : { roots: [tmpRoot()], prefix: tmpPrefixOf(p), force: true };   // no parent: only the run's own temp dirs, below the temp dir
  for (let attempt = 0; ; attempt += 1) {   // one guarded call: a refused removal makes the tree writable and tries once more
    try { rmGuard.rmTree(path.resolve(p), opts); return; } catch (e) {
      if (e instanceof rmGuard.RmGuardError || attempt > 0) throw e;   // a refusal never reaches makeWritable: it must not chmod a hostile target
      makeWritable(p);
    }
  }
}

function removeAll() {
  for (const p of exitCleanup) { try { rmTree(p); } catch (_e) { /* best effort at exit */ } }
}

/** Registers `p` for removal at process exit; returns the release function (call after removing it normally). */
function cleanupOnExit(p) {
  if (!exitHookInstalled) { process.on('exit', removeAll); exitHookInstalled = true; }
  exitCleanup.add(p);
  return () => { exitCleanup.delete(p); };
}

/** True inside an `intent run` child: it writes nothing outside its project (spec 017 Q20). */
function inIntentChild() {
  try { return require('./intent-child.cjs').inChildMode() === true; } catch (_e) { return false; }
}

/**
 * Gives the snapshot the project's node_modules. A copy, not a symlink: Next 16 Turbopack refuses a node_modules
 * symlink that points outside the snapshot root, so `next build` fails in the snapshot only (ccc PR #1). darwin clones
 * (APFS clonefile), elsewhere reflink where the filesystem has it, else a plain copy. The symlink stays as fallback.
 */
function provideNodeModules(project, dir) {
  const nm = path.join(project, 'node_modules');
  const target = path.join(dir, 'node_modules');
  if (!fs.existsSync(nm) || fs.existsSync(target)) return;
  const args = process.platform === 'darwin' ? ['-cR', nm, target] : ['-R', '--reflink=auto', nm, target];
  const c = spawnSync('cp', args, { shell: false, stdio: 'ignore', timeout: ARCHIVE_TIMEOUT_MS });
  if (c.status === 0) return;
  process.stderr.write(`verify: node_modules copy failed (status ${c.status}, signal ${c.signal}), snapshot uses a symlink\n`);
  rmGuard.rmTree(target, { roots: [dir], force: true });
  fs.symlinkSync(nm, target);
}

const GIT_MAX_BUFFER = 256 * 1024 * 1024;
const BLOB_CHUNK_BYTES = 64 * 1024 * 1024;
const BLOB_CHUNK_COUNT = 4000;
const MODE_EXEC_FILE = 0o755;
const MODE_PLAIN_FILE = 0o644;
const TREE_ENTRY_RE = /^(\d+) (\w+) ([0-9a-f]+) +(\d+|-)\t([^]*)$/;

/**
 * The user's real global ignore file, read OUTSIDE the worktree: `core.excludesFile` of the user's global config (run with cwd outside
 * any repo, GIT_* dropped, so no repo-local config can answer), else $XDG_CONFIG_HOME/git/ignore, else ~/.config/git/ignore.
 * Returns '/dev/null' when it is unreadable or absent. Never taken from the repo-local config.
 */
function globalExcludesFile() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^GIT_/.test(k)) env[k] = v;
  const home = env.HOME || os.homedir();
  const r = spawnSync('git', ['config', '--global', '--get', 'core.excludesFile'], { shell: false, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], cwd: os.tmpdir(), env, timeout: ARCHIVE_TIMEOUT_MS });
  const configured = r.status === 0 ? r.stdout.trim() : '';
  const xdg = path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'git', 'ignore');
  const expanded = configured.startsWith('~/') ? path.join(home, configured.slice(2)) : configured;
  const file = configured !== '' && path.isAbsolute(expanded) ? expanded : xdg;
  try { return fs.statSync(file).isFile() ? file : '/dev/null'; } catch (_e) { return '/dev/null'; }
}

/**
 * stdout of a git call under the pinned env (no global or system config, no replace objects, core.fsmonitor=false,
 * core.hooksPath=/dev/null, core.excludesFile=/dev/null), or null on failure. Export and snapshot tree reads use this.
 * `opts.userExcludes`: set core.excludesFile to the user's global ignore file instead (the status call; see globalExcludesFile).
 * `opts.maxBuffer` / `opts.overflow`: a smaller output bound, and the value returned for an output above it (never a cut-off one).
 */
function gitPinned(project, args, opts = {}) {
  const env = verifyGitEnv(project);
  if (opts.userExcludes === true) {
    const n = Number(env.GIT_CONFIG_COUNT);
    env[`GIT_CONFIG_KEY_${n}`] = 'core.excludesFile';
    env[`GIT_CONFIG_VALUE_${n}`] = globalExcludesFile();
    env.GIT_CONFIG_COUNT = String(n + 1);
  }
  if (opts.hostPins) {   // host-side git after a payload ran (spec 043 FR-007): the git dir, common dir and work tree come from the state taken before the first spawn
    const pins = opts.hostPins;
    Object.assign(env, { GIT_DIR: pins.gitDir, GIT_COMMON_DIR: pins.commonDir, GIT_WORK_TREE: pins.workTree });
    Object.assign(env, { GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' });
  }
  const r = spawnSync('git', ['-C', project, ...args], { shell: false, encoding: opts.encoding || 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: opts.maxBuffer || GIT_MAX_BUFFER, env, timeout: ARCHIVE_TIMEOUT_MS });
  if (r.error && r.error.code === 'ENOBUFS' && opts.overflow !== undefined) return opts.overflow;
  return r.status === 0 && !r.error ? r.stdout : null;
}

const EMPTY_TREE_SHA1 = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const hostPinMemo = new Map();

/**
 * The git dir, common dir and work tree of `project`, plus the empty tree id of its object format, taken ONCE per process and kept: the
 * first call must come before the first payload spawn (runVerify does that), so a `.git` file the payload rewrites later cannot redirect
 * the host-side git calls of hostGit. Null when `project` is not a git work tree (not remembered, so a later call retries).
 */
function hostGitPins(project) {
  const key = path.resolve(project);
  if (hostPinMemo.has(key)) return hostPinMemo.get(key);
  const out = gitPinned(project, ['rev-parse', '--path-format=absolute', '--absolute-git-dir', '--git-common-dir', '--show-toplevel']);
  const lines = out === null ? [] : out.split('\n').filter((l) => l !== '');
  if (lines.length !== 3) return null;
  const tree = (gitPinned(project, ['hash-object', '-t', 'tree', '/dev/null']) || '').trim();
  const pins = Object.freeze({ gitDir: lines[0], commonDir: lines[1], workTree: lines[2], emptyTree: /^[0-9a-f]{40,64}$/.test(tree) ? tree : EMPTY_TREE_SHA1 });
  hostPinMemo.set(key, pins);
  return pins;
}

/**
 * stdout of a git call on `project` that runs AFTER a payload may have touched the worktree (status): everything gitPinned pins, plus the
 * git dir, common dir and work tree from hostGitPins, GIT_NO_LAZY_FETCH, no optional locks, and attributes read from the EMPTY tree
 * (--attr-source), so a .gitattributes the payload wrote cannot attach a clean filter. Null on failure, also when the pins are unknown.
 * Residual: the repo's own .git/info/attributes and .git/config are still read; only the hull makes them read-only for the payload.
 */
function hostGit(project, args) {
  const pins = hostGitPins(project);
  if (pins === null) return null;
  return gitPinned(project, ['--no-optional-locks', '--attr-source=' + pins.emptyTree, ...args], { userExcludes: true, hostPins: pins });
}

function safeEntryPath(p) {
  const segs = p.split('/');
  const bad = p === '' || path.isAbsolute(p) || segs.some((x) => x === '' || x === '.' || x === '..' || x.toLowerCase() === '.git');
  if (bad) throw new VerifyError('internal', `refusing the tree entry path ${JSON.stringify(p.slice(0, 200))}`);
  return p;
}

/** The blobs `ids` (in order) as raw buffers through one `git cat-file --batch`; no attribute, filter or eol conversion exists on this path. */
function readBlobs(project, ids, sizes, fail) {
  const total = sizes.reduce((a, n) => a + n, 0);
  const r = spawnSync('git', ['-C', project, 'cat-file', '--batch'], { shell: false, input: `${ids.join('\n')}\n`, maxBuffer: total + ids.length * 100 + 4096, env: verifyGitEnv(project), timeout: ARCHIVE_TIMEOUT_MS });
  if (r.status !== 0) throw fail('git cat-file failed');
  const out = r.stdout;
  const blobs = [];
  let at = 0;
  for (const id of ids) {
    const nl = out.indexOf(0x0a, at);
    const head = nl < 0 ? [] : out.toString('latin1', at, nl).split(' ');
    if (head.length !== 3 || head[0] !== id || head[1] !== 'blob') throw fail(`unexpected cat-file answer for ${id}`);
    const size = Number(head[2]);
    if (size !== sizes[blobs.length]) throw fail(`blob ${id} has ${size} bytes, the tree listing says ${sizes[blobs.length]}`);
    blobs.push(out.subarray(nl + 1, nl + 1 + size));
    at = nl + 1 + size + 1;
  }
  return blobs;
}

/**
 * Writes the tree `treeish` (for example `<sha>:<prefix><dir>`, or `<sha>:` for the root) into the existing empty directory `dest`
 * WITHOUT git archive: `ls-tree -r -l -z` lists it and every blob is written raw from `cat-file --batch`, so no repo-local attribute
 * (export-ignore, export-subst, eol) and no filter.<x>.smudge applies or runs. Modes come from the tree: 100755 -> 0755, other files 0644
 * (the process umask applies to the mode passed to open, e.g. 0644 -> 0640 under umask 027; tar applied the same umask), symlinks are symlinks (written last), a gitlink is an empty directory. Entry paths with
 * `..`, `.git` or empty segments are refused. The git reads of the export use the pinned env. Every fs failure is a VerifyError(reason); a path that is not valid UTF-8 is refused.
 * @param {string} reason VerifyError reason for a git or write failure
 */
function exportTree(project, treeish, dest, reason) {
  const fail = (msg) => new VerifyError(reason, `${msg} (exporting ${treeish.slice(0, 80)})`);
  const r = spawnSync('git', ['-C', project, 'ls-tree', '-r', '-l', '-z', '--full-tree', treeish], { shell: false, maxBuffer: GIT_MAX_BUFFER, env: verifyGitEnv(project), timeout: ARCHIVE_TIMEOUT_MS });
  if (r.status !== 0) throw fail('git ls-tree failed (object missing in a shallow clone? run: git fetch --unshallow)');
  const records = [];
  for (let at = 0; at < r.stdout.length;) {
    let end = r.stdout.indexOf(0, at);
    if (end < 0) end = r.stdout.length;
    if (end > at) {
      const buf = r.stdout.subarray(at, end);
      const text = buf.toString('utf8');
      if (!Buffer.from(text, 'utf8').equals(buf)) throw fail(`a tree entry name is not valid UTF-8 (${JSON.stringify(buf.toString('latin1').slice(0, 80))}); refusing to write it`);
      records.push(text);
    }
    at = end + 1;
  }
  const entries = records.map((rec) => {
    const m = TREE_ENTRY_RE.exec(rec);
    if (!m) throw fail('unreadable tree entry');
    return { mode: m[1], type: m[2], id: m[3], size: m[4] === '-' ? 0 : Number(m[4]), rel: safeEntryPath(m[5]) };
  });
  const blobs = entries.filter((e) => e.type === 'blob');
  const bad = blobs.find((e) => !['100644', '100755', '120000'].includes(e.mode));
  if (bad) throw fail(`unsupported mode ${bad.mode}`);
  const wrote = (what, rel, fn) => {
    try { return fn(); } catch (e) { throw e instanceof VerifyError ? e : fail(`cannot ${what} ${JSON.stringify(rel.slice(0, 120))}: ${e.code || e.message}`); }
  };
  entries.filter((e) => e.type === 'commit').forEach((e) => wrote('create the directory', e.rel, () => fs.mkdirSync(path.join(dest, e.rel), { recursive: true })));
  const links = [];
  for (let i = 0; i < blobs.length;) {
    let j = i;
    let bytes = 0;
    while (j < blobs.length && (j === i || (bytes + blobs[j].size <= BLOB_CHUNK_BYTES && j - i < BLOB_CHUNK_COUNT))) { bytes += blobs[j].size; j += 1; }
    const part = blobs.slice(i, j);
    const data = readBlobs(project, part.map((e) => e.id), part.map((e) => e.size), fail);
    part.forEach((e, k) => {
      const full = path.join(dest, e.rel);
      wrote('create the directory of', e.rel, () => fs.mkdirSync(path.dirname(full), { recursive: true }));
      if (e.mode === '120000') links.push({ full, rel: e.rel, text: data[k].toString('utf8') });
      else wrote('write', e.rel, () => fs.writeFileSync(full, data[k], { flag: 'wx', mode: e.mode === '100755' ? MODE_EXEC_FILE : MODE_PLAIN_FILE }));
    });
    i = j;
  }
  links.forEach((l) => wrote('create the symlink', l.rel, () => fs.symlinkSync(l.text, l.full)));
}

/** Writes the project tree of `sha` (the project folder below the git root, see --show-prefix) into a fresh guarded temp dir (a1-fx-verify-<label>-*); returns the dir. Caller removes it. */
function extractSnapshot(project, sha, label = 'base') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `a1-fx-verify-${label}-`)));
  const release = cleanupOnExit(dir);
  try {
    const prefix = (gitPinned(project, ['rev-parse', '--show-prefix']) || '').trim();
    exportTree(project, `${sha}:${prefix}`, dir, 'base_unresolved');
    provideNodeModules(project, dir);
    return dir;
  } catch (e) {
    rmTree(dir);
    release();
    throw e;
  }
}

/** Runs fn(snapshotDir) on a snapshot of `sha`; the dir is removed on every path. */
function withSnapshot(project, sha, fn, label = 'base') {
  const dir = extractSnapshot(project, sha, label);
  const release = cleanupOnExit(dir);
  try { return fn(dir); } finally { rmGuard.rmTree(dir, { roots: [tmpRoot()], prefix: SNAPSHOT_PREFIX, force: true }); release(); }
}

// `.a1/` files that decide what a run covers: for report reuse (and the tree_clean of a run) they are code.
const CODE_IN_A1 = Object.freeze(['.a1/verify.json', '.a1/dispositions.json']);
// Directory form (spec 033, PR #158 review round 2): the feature map and the fixtures its entries read live in `.a1/verify/`.
const VERIFY_DIR_PREFIX = '.a1/verify/';
const CODE_DIRS_IN_A1 = Object.freeze([VERIFY_DIR_PREFIX]);

/** True for a path outside `.a1/`, for the command-set files inside it and for anything under `.a1/verify/`. */
function isCodeForReuse(p) {
  return !p.startsWith(A1_PREFIX) || CODE_IN_A1.includes(p) || CODE_DIRS_IN_A1.some((d) => p.startsWith(d));
}

/**
 * Paths from `git status` that count as a dirty tree: everything outside `.a1/` plus CODE_IN_A1. The rest of `.a1/`
 * does not (FR-039, Q12): the gate log, the cache and phase files change on every run. The command set cannot be
 * exempt: a green run of an uncommitted verify.json says nothing about the committed one (review round 2).
 */
function dirtyPaths(paths) {
  return paths.filter(isCodeForReuse);
}

/** sha256 hex of the `.a1/verify.json` text; 'none' when the file does not exist. The one digest `verify run` records and `verify reuse` recomputes. */
function configDigest(text) {
  return text === null ? 'none' : crypto.createHash('sha256').update(text).digest('hex');
}

/**
 * Digest of what a cached result depends on besides the sha and the command set: the node version and the
 * lockfiles present (SEC-10 - a dependency bump changes results without changing the sha of a clean tree).
 * @param {(name: string) => string|null} read content of a lockfile in the tree the commands run in
 */
function envDigest(read) {
  const h = crypto.createHash('sha256').update(process.version);
  for (const name of LOCKFILES) {
    const body = read(name);
    h.update(`\0${name}\0${body === null ? '-' : crypto.createHash('sha256').update(body).digest('hex')}`);
  }
  return h.digest('hex');
}

function commandHash(commands, env) {
  // spec 037: the wrapper joins the key only when there is one, so a repo without a wrapper keeps its old keys; a bare cached result never serves a wrapped run
  // spec 043: the hull joins the key only when there is one (its config ref), so a repo without outer_sandbox keeps its old keys; a bare cached result never serves a hull run
  const norm = commands.map((c) => {
    const key = c.wrapper ? [c.id, c.argv, c.kind, c.timeoutMs, [c.wrapper.argv, c.wrapper.guard_paths, ...(c.wrapper.dir ? [c.wrapper.dir, c.wrapper.tree || null] : [])]] : [c.id, c.argv, c.kind, c.timeoutMs];
    return c.hull ? [...key, { outer_sandbox: c.hull.configRef }] : key;
  });
  return crypto.createHash('sha256').update(JSON.stringify([norm, env || ''])).digest('hex').slice(0, 32);
}

function cacheFile(project, sha, hash) { return path.join(project, CACHE_DIR, `${sha}-${hash}.json`); }

/** Cached { id: {raw, retry} } for exactly this sha + command set, else null. */
function readCache(project, sha, hash, commands) {
  try {
    const file = cacheFile(project, sha, hash);
    if (!fs.statSync(file).isFile() || fs.statSync(file).size > MAX_CACHE_BYTES) return null;
    const e = JSON.parse(fs.readFileSync(file, 'utf8'));
    const ok = e && e.version === CACHE_VERSION && e.sha === sha && e.command_hash === hash && e.results && typeof e.results === 'object';
    if (!ok) return null;
    return commands.every((c) => e.results[c.id] && typeof e.results[c.id].raw === 'object') ? e.results : null;
  } catch (_e) { return null; }
}

function ensureCacheExcluded(project) {
  if (inIntentChild()) return; // an intent child writes no info/exclude (Q20)
  const common = (gitPinned(project, ['rev-parse', '--git-common-dir']) || '').trim();
  if (common === '') return;
  const file = path.resolve(project, common, 'info', 'exclude');
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (_e) { /* created below */ }
  if (text.split('\n').some((l) => l.trim() === CACHE_EXCLUDE)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${text === '' || text.endsWith('\n') ? '' : '\n'}${CACHE_EXCLUDE}\n`, 'utf8');
}

function writeCache(project, sha, hash, results) {
  if (inIntentChild()) return; // no exclude entry, so no untracked cache files either
  ensureCacheExcluded(project);
  const file = cacheFile(project, sha, hash);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ version: CACHE_VERSION, sha, command_hash: hash, results }), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** The ids a finished command contributes to a failing set (the command id when nothing finer is known). */
function failingIds(f) {
  if (f.reason === null) return [];
  const ids = Array.isArray(f.failed_ids) ? f.failed_ids : [];
  return ids.length === 0 || (typeof f.failed === 'number' && f.failed > ids.length) ? [...new Set([...ids, f.id])] : ids;
}

function isRetryable(f, baseIds) {
  if (!RETRYABLE.includes(f.reason)) return false;
  return baseIds === null || failingIds(f).some((i) => !baseIds.has(i));
}

/**
 * Settles one head command (FR-015, FR-016).
 * @param {object} first finished record (reason set)
 * @param {() => object} retry runs the command once more and returns a finished record
 * @param {Set<string>|null} baseIds failing ids on the base side, null without --base (or absent there)
 * @param {string[]} flakyBase frozen list
 */
function settle(first, retry, baseIds, flakyBase) {
  const retried = isRetryable(first, baseIds);
  const second = retried ? retry() : null;
  const final = second || first;
  const finalIds = failingIds(final);
  const stillFailing = new Set(finalIds);
  const flaky = retried ? failingIds(first).filter((i) => !stillFailing.has(i)) : [];
  const never = NEVER_PRE_EXISTING.includes(final.reason);
  const preExisting = baseIds === null || never ? [] : finalIds.filter((i) => baseIds.has(i));
  const fresh = finalIds.filter((i) => baseIds === null || !baseIds.has(i));
  let reason = final.reason;
  if (reason !== null && fresh.length === 0 && baseIds !== null && !never) reason = null;
  if (reason === null && flaky.some((i) => !flakyBase.includes(i))) reason = 'new_flaky';
  // A green retry carries no output of its own: the red first run keeps its (masked, bounded) tail under its own key, or the failing check has no name.
  const firstRun = retried && first.output_tail ? { first_run_output_tail: first.output_tail } : {};
  return { ...final, ...firstRun, reason, failed_ids: final.failed_ids, flaky_ids: flaky, pre_existing_red_ids: preExisting, retried };
}

/** Failing-id set for one finished base command; a base crash, timeout or spawn failure names no red test. */
function idSet(f) { return NEVER_PRE_EXISTING.includes(f.reason) ? new Set() : new Set(failingIds(f)); }

function parseVerifyJson(v, which) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch (e) { throw new VerifyError('bad_config', `${which} .a1/verify.json is not valid JSON: ${e.message}`); }
}

/**
 * Frozen flaky_base (FR-016): ids in the head's list that the base's list lacks.
 * A missing base file means the PR creates .a1/verify.json and may set the initial list.
 * @returns {string[]} the grown ids; non-empty means merge-check reason flaky_base_grown
 */
function flakyBaseGrown(baseVerifyJson, headVerifyJson) {
  const base = parseVerifyJson(baseVerifyJson, 'base');
  const head = parseVerifyJson(headVerifyJson, 'head');
  if (base === null || head === null) return [];
  const list = (cfg) => (Array.isArray(cfg.flaky_base) ? cfg.flaky_base.filter((x) => typeof x === 'string') : []);
  const had = new Set(list(base));
  return [...new Set(list(head).filter((i) => !had.has(i)))];
}

function canon(v) {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v !== null && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

/**
 * SEC-2: the command set comes from the merge-base's `.a1/verify.json`, so a PR cannot choose what judges it.
 * The head file may differ from the base file only by a shorter `flaky_base` (FR-016, frozen list).
 * @returns {{fields: string[], fingerprint: string}|null} null when nothing but a shrunk flaky_base changed
 */
function configChange(baseCfg, headCfg) {
  const base = parseVerifyJson(baseCfg, 'base');
  const head = parseVerifyJson(headCfg, 'head');
  if (base === null && head === null) return null;
  const text = canon(head === null ? null : head);
  const fingerprint = fingerprintOf(CONFIG_RULE, CONFIG_FILE, text);
  if (base === null || head === null) return { fields: [head === null ? 'removed' : 'added'], fingerprint };
  const strip = (c) => Object.fromEntries(Object.entries(c).filter(([k]) => k !== 'flaky_base'));
  const bs = strip(base);
  const hs = strip(head);
  const fields = [...new Set([...Object.keys(bs), ...Object.keys(hs)])].filter((k) => canon(bs[k]) !== canon(hs[k])).sort();
  if (flakyBaseGrown(base, head).length > 0) fields.push('flaky_base');
  return fields.length === 0 ? null : { fields, fingerprint };
}

const OUTER_KEYS = Object.freeze(['required', 'tmp_prefixes', 'network']);
const MAX_OUTER_PREFIXES = 8;
const isOuterPrefix = (p) => typeof p === 'string' && p.startsWith('/') && p !== '/' && !/[\0\n]/.test(p) && !p.endsWith('/') && path.posix.normalize(p) === p;

/**
 * Spec 043 FR-009: the shape of the top-level `outer_sandbox` object of a verify.json (strict: unknown keys are errors). Only the shape; the
 * file system rules of a prefix (symlinks, owner, system dirs) are the hull's (exit 97).
 * @returns {{required: boolean, network: 'off'|'on', tmp_prefixes: string[]}|null} null when the config has no outer_sandbox
 * @throws {VerifyError} bad_config
 */
function checkOuterSandbox(cfg, which) {
  const o = cfg === null || cfg === undefined ? undefined : cfg.outer_sandbox;
  if (o === undefined) return null;
  const bad = (m) => new VerifyError('bad_config', `${which} .a1/verify.json: outer_sandbox ${m}`);
  if (o === null || typeof o !== 'object' || Array.isArray(o)) throw bad('must be an object');
  const unknown = Object.keys(o).find((k) => !OUTER_KEYS.includes(k));
  if (unknown !== undefined) throw bad(`has an unknown key ${JSON.stringify(unknown)}`);
  if (o.required !== undefined && typeof o.required !== 'boolean') throw bad('required must be a boolean');
  const network = o.network === undefined ? 'off' : o.network;
  if (network !== 'off' && network !== 'on') throw bad('network must be "off" or "on"');
  const prefixes = o.tmp_prefixes === undefined ? [] : o.tmp_prefixes;
  if (!Array.isArray(prefixes) || prefixes.length > MAX_OUTER_PREFIXES || !prefixes.every(isOuterPrefix)) {
    throw bad(`tmp_prefixes must be an array of at most ${MAX_OUTER_PREFIXES} absolute, normalised paths (no "..", no trailing "/", not "/")`);
  }
  return Object.freeze({ required: o.required === true, network, tmp_prefixes: Object.freeze(prefixes.slice()) });
}

/**
 * The `outer_sandbox` field of a record (FR-011): the values come from the TRUSTED config (the merge-base's, never the head's or the worktree's)
 * with the commit they were read from; `bootstrap` marks a head that adds outer_sandbox where the base has none (it cannot pass without an
 * upheld config_change disposition). null when neither side declares one.
 */
function outerSandboxRecord(baseCfg, headCfg, ref) {
  const b = checkOuterSandbox(baseCfg, 'base');
  const h = checkOuterSandbox(headCfg, 'head');
  if (b === null && h === null) return null;
  return { required: b ? b.required : false, network: b ? b.network : 'off', tmp_prefixes: b ? [...b.tmp_prefixes] : [], config_ref: ref, bootstrap: b === null && h !== null };
}

/** Fingerprint of one skip increase: rule skip-increase, the command id, and the exact `base->head` counts. */
function skipFingerprint(commandId, baseSkipped, headSkipped) {
  return fingerprintOf('skip-increase', commandId, `${baseSkipped}->${headSkipped}`);
}

/**
 * Skip-increase rule (FR-017). More skipped tests on head than on base fails the command with reason
 * `skip_increase` unless a `skip_increase` disposition with the fingerprint of exactly this increase is
 * recorded. Counts that are unknown on either side (no report) are not judged.
 * @param {object[]} commands settled head records
 * @param {Map<string, number|null>} baseSkipped skipped count per command id on the base side
 * @param {Set<string>} cleared fingerprints of non-overturned, not retired skip_increase dispositions
 * @param {Map<string, object>} [retired] spec 045: retired skip_increase entries by fingerprint; a returning one is named in `skip_increase.retired_disposition`
 * @returns {object[]} new records; a record with an increase carries `skip_increase: {base, head, fingerprint, dispositioned}`
 */
function applySkipIncrease(commands, baseSkipped, cleared, retired = new Map()) {
  return commands.map((c) => {
    const base = baseSkipped.get(c.id);
    if (typeof c.skipped !== 'number' || typeof base !== 'number' || c.skipped <= base) return c;
    const fingerprint = skipFingerprint(c.id, base, c.skipped);
    const dispositioned = cleared.has(fingerprint);
    const retiredInfo = !dispositioned && retired.has(fingerprint) ? { retired_disposition: retired.get(fingerprint) } : {}; // spec 045 FR-009
    return { ...c, reason: c.reason === null && !dispositioned ? 'skip_increase' : c.reason, skip_increase: { base, head: c.skipped, fingerprint, dispositioned, ...retiredInfo } };
  });
}

module.exports = {
  verifyGitEnv,
  checkOuterSandbox, outerSandboxRecord, VerifyError, rmTree, gitPinned, withoutLazyFetch, hostGitPins, hostGit, exportTree, assertSafeOut, VERIFY_DIR_PREFIX, skipFingerprint, applySkipIncrease, RETRYABLE, NEVER_PRE_EXISTING, canon, CACHE_DIR, CONFIG_FILE, CONFIG_RULE, configChange, envDigest, cleanupOnExit, tmpRoot, parseVerifyJson, resolveMergeBase, extractSnapshot, withSnapshot, dirtyPaths, isCodeForReuse, CODE_IN_A1, configDigest, commandHash,
  readCache, writeCache, failingIds, settle, idSet, flakyBaseGrown, isRetryable,
};
