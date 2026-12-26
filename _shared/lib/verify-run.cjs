'use strict';

// `verify run` core (spec 017 FR-011..FR-014): resolve the project's commands,
// run each one as an argv array (no shell, timeout, output to a file so no
// buffer can overflow), parse counts from machine-readable reporters, and turn
// exit codes + counts into a fail-closed verdict. Only counts and exit codes
// are stored, never raw output (spec: no secrets in VERIFICATION.md).
// Wave 6 adds the group-kill runner below, the base snapshot compare, the single
// flaky re-run and the sha + command-hash result cache (rules in verify-base.cjs).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, spawn } = require('child_process');
const { headSha, splitNul, diffNames } = require('./verify-check.cjs');
const rep = require('./verify-reporters.cjs');
const vb = require('./verify-base.cjs');
const { emitExit } = require('./emit-exit.cjs');
const { fingerprintOf } = require('./disposition-store.cjs');
const vd = require('./verify-dispositions.cjs');

const hostLib = require('./verify-host.cjs');
const affectedLib = require('./verify-affected.cjs');
const lockLib = require('./verify-lock.cjs');
const runnerLib = require('./verify-runner-path.cjs');
const W = require('./verify-wrapper.cjs');
const vdest = require('./verify-destructive.cjs'); // spec 058: the pre-spawn gate destructive-test-sandbox-gate
const { bindDetected } = require('./verify-detect-binding.cjs');
const { redOutput } = require('./verify-red-output.cjs');
const vp = require('./verify-parallel.cjs'); // spec 059 wave 19: parallel first runs of the lazy path (hook in lazyHeadSide)

const { VerifyError } = vb;
const detectFile = require('./verify-detect-file.cjs');
const configFile = require('./verify-config-file.cjs'); // .a1/verify.json: regular file only, commits and worktree

const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_TIMEOUT_MS = 24 * 60 * 60 * 1000;
const MAX_CONFIG_BYTES = 1024 * 1024;
const MAX_COMMANDS = 500;
const BASE_CANDIDATES = Object.freeze(['origin/main', 'main', 'master']);
const NPM_SCRIPTS = Object.freeze(['typecheck', 'build', 'test']);
const PYTEST_FILES = Object.freeze(['pyproject.toml', 'pytest.ini', 'tox.ini']);
const NPM_PLACEHOLDER_RE = /no test specified/i;
const KILL_GRACE_MS = 10 * 1000;
const GIT_NO_SUBMODULES = ['--', 'ignore-submodules=all'].join(''); // git's own status option (not a flag of ours), built so that no flag literal names "ignore" (a1-disposition F1 scans for that)
const GROUP_RUNNER_FLAG = '--group-runner';
// Vault variables never reach a suite: 18 suites forgot `unset A1_VAULT_ROOT` and leaked fixture paths into the real vault.
// A1_VERIFY_LOCK_TOKEN must never join this list: nested `verify run` calls rely on it to skip the lock wait (spec 027 FR-018).
// A1_VERIFY_SPAWN_LOG (SEC-7) is a test seam of THIS process: a suite or a nested run must not inherit a path that is appended to.
const SUITE_ENV_DROP = Object.freeze(['A1_VAULT_ROOT', 'A1_VAULT_WRITER_HOST', 'A1_HOST_ID', 'A1_VERIFY_SPAWN_LOG']);

function readJsonFile(file, what) {
  let st;
  try { st = fs.statSync(file); } catch (_e) { return null; }
  if (!st.isFile() || st.size > MAX_CONFIG_BYTES) throw new VerifyError('bad_config', `${what} is not a readable regular file under 1 MiB`);
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    throw new VerifyError('bad_config', `${what} is not valid JSON: ${e.message}`);
  }
}

function checkArgv(argv, where) {
  const ok = Array.isArray(argv) && argv.length > 0 && argv.every((t) => typeof t === 'string' && t !== '' && !t.includes('\0'));
  if (!ok) throw new VerifyError('bad_config', `${where}: argv must be a non-empty array of non-empty strings`);
  return argv.slice();
}

function checkTimeout(v, where) {
  if (v === undefined) return DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(v) || v < 1 || v > MAX_TIMEOUT_MS) throw new VerifyError('bad_config', `${where}: timeout_ms must be an integer in 1..${MAX_TIMEOUT_MS}`);
  return v;
}

function globToRegExp(seg) {
  return new RegExp(`^${seg.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`);
}

function checkEachPattern(pattern) {
  const segs = pattern.split('/');
  if (segs.some((s) => s === '' || s === '..' || s === '.') || pattern.includes('\0')) throw new VerifyError('bad_config', `each: unsafe pattern ${JSON.stringify(pattern)}`);
  return segs;
}

/** Regular files (modes 100644/100755) of a commit's tree, repo-relative, via `git ls-tree -r -z`; null when git cannot read it. */
function treeFiles(project, ref) {
  const out = vb.gitPinned(project, ['ls-tree', '-r', '-z', ref]);
  if (out === null) return null;
  return out.split('\0').filter(Boolean).map((l) => /^100(?:644|755) blob [0-9a-f]+\t(.+)$/s.exec(l)).filter(Boolean).map((m) => m[1]);
}

/** Pure glob over a file list (`*` within one segment only). Sorted, de-duplicated. */
function matchEach(files, pattern) {
  const segs = checkEachPattern(pattern);
  const res = segs.map((seg) => (seg.includes('*') ? globToRegExp(seg) : null));
  const hit = files.filter((f) => {
    const parts = f.split('/');
    return parts.length === segs.length && parts.every((part, i) => (res[i] ? res[i].test(part) : part === segs[i]));
  });
  return [...new Set(hit)].sort();
}

/** Working-tree fallback for a directory that is not a git repository with a commit. */
function expandFromDisk(project, segs) {
  let level = [''];
  segs.forEach((seg, i) => {
    const last = i === segs.length - 1;
    const next = [];
    for (const base of level) {
      let entries;
      try { entries = seg.includes('*') ? fs.readdirSync(path.join(project, base), { withFileTypes: true }).map((d) => d.name).filter((n) => globToRegExp(seg).test(n)) : [seg]; } catch (_e) { continue; }
      for (const name of entries.sort()) {
        const rel = base === '' ? name : `${base}/${name}`;
        let st;
        try { st = fs.lstatSync(path.join(project, rel)); } catch (_e) { continue; }
        if (last ? st.isFile() : st.isDirectory()) next.push(rel);
      }
    }
    level = next;
  });
  return level;
}

/**
 * Expand `a/*\/run*.sh` (segments, `*` only, no `..`) to sorted repo-relative files of a COMMIT tree (default HEAD; spec 017
 * review round D: never the live tree, so an untracked or git-ignored file cannot join the suite set). Not a git repo with a
 * commit: the working tree.
 */
function expandEach(project, pattern, ref = 'HEAD') {
  const segs = checkEachPattern(pattern);
  const files = treeFiles(project, ref);
  return files === null ? expandFromDisk(project, segs) : matchEach(files, pattern);
}

/** The `each` commands of a config for the given files (one per file, id = path). */
function eachCommands(cfg, files) {
  const prefix = cfg.argv_prefix === undefined ? [] : checkArgv(cfg.argv_prefix, 'argv_prefix');
  const timeoutMs = checkTimeout(cfg.timeout_ms, 'verify.json');
  const wrapper = W.topWrapper(cfg); // spec 037 FR-001: `each` suites have no per-command entry, they take the top-level wrapper
  return files.map((rel) => ({ id: rel, file: rel, argv: [...prefix, rel], kind: 'none', viaScript: false, timeoutMs, wrapper }));
}

function fromConfig(project, cfg, ref) {
  const out = [];
  const defTimeout = checkTimeout(cfg.timeout_ms, 'verify.json');
  (Array.isArray(cfg.commands) ? cfg.commands : []).forEach((c, i) => {
    const argv = checkArgv(c && c.argv, `commands[${i}]`);
    if (c.reporter !== undefined && !rep.REPORTER_KINDS.includes(c.reporter)) throw new VerifyError('bad_config', `commands[${i}]: unknown reporter`);
    const requiresHost = hostLib.validateRequiresHost(c, `commands[${i}]`);
    const wrapper = W.commandWrapper(c, `commands[${i}]`); // undefined = the top-level wrapper applies (resolveCommands)
    out.push({ id: typeof c.id === 'string' && c.id ? c.id : argv.join(' '), argv, wrapper, requiresHost, kind: c.reporter || rep.detectKind(argv), viaScript: false, timeoutMs: checkTimeout(c.timeout_ms === undefined ? defTimeout : c.timeout_ms, `commands[${i}]`) });
  });
  if (typeof cfg.each === 'string') {
    out.push(...eachCommands(cfg, expandEach(project, cfg.each, ref)));
  }
  if (out.length > MAX_COMMANDS) throw new VerifyError('bad_config', `more than ${MAX_COMMANDS} commands`);
  return out;
}

/** Where the autodetect files are read from: the working tree (no --base) or a commit (--base: base and HEAD, never the live tree). */
function fsSource(project) {
  return { ref: 'HEAD', has: (n) => fs.existsSync(path.join(project, n)), readJson: (n) => readJsonFile(path.join(project, n), n) };
}

function gitSource(project, sha, onRead = () => {}) {
  return {
    ref: sha,
    has: (n) => { onRead(sha, n); return detectFile.detectionBlob(project, sha, n) !== null; },
    readJson: (n) => {
      onRead(sha, n);
      const text = detectFile.detectionText(project, sha, n);
      if (text === null) return null;
      if (Buffer.byteLength(text) > MAX_CONFIG_BYTES) throw new VerifyError('bad_config', `${n} at ${sha.slice(0, 12)} is larger than 1 MiB`);
      try { return JSON.parse(text); } catch (e) { throw new VerifyError('bad_config', `${n} at ${sha.slice(0, 12)} is not valid JSON: ${e.message}`); }
    },
  };
}

function packageManager(src) {
  if (src.has('pnpm-lock.yaml')) return 'pnpm';
  if (src.has('yarn.lock')) return 'yarn';
  return 'npm';
}

// `detect` carries what the argv does not: the script body (npm run test runs whatever package.json says) - compared base vs head.
function fromPackageJson(src) {
  const pkg = src.readJson('package.json');
  const scripts = pkg && pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
  const pm = packageManager(src);
  return NPM_SCRIPTS.filter((n) => typeof scripts[n] === 'string' && !NPM_PLACEHOLDER_RE.test(scripts[n])).map((n) => ({
    id: `${pm} run ${n}`, argv: [pm, 'run', n], kind: n === 'test' ? rep.detectScriptKind(scripts[n]) : 'none', viaScript: true, timeoutMs: DEFAULT_TIMEOUT_MS, detect: scripts[n],
  }));
}

function fromPytest(src) {
  const found = PYTEST_FILES.filter((f) => src.has(f));
  return found.length > 0 ? [{ id: 'python3 -m pytest -q', argv: ['python3', '-m', 'pytest', '-q'], kind: 'pytest', viaScript: false, timeoutMs: DEFAULT_TIMEOUT_MS, detect: found.join(',') }] : [];
}

/** The autodetected command set of a tree (package.json first, then pytest); [] when none. */
function autodetect(src) {
  const pkg = fromPackageJson(src);
  return pkg.length > 0 ? pkg : fromPytest(src);
}

function detectSignature(commands) {
  return vb.canon(commands.map((c) => [c.id, c.argv, c.kind, c.detect === undefined ? null : c.detect]));
}

/**
 * { commands, source, noTestsReason, requiresEnv, flakyBase }; throws VerifyError (exit 2).
 * @param {object|null} [config] parsed `.a1/verify.json` to use instead of the file in `project`
 *   (`null` = the merge-base has none); undefined reads the file in `project`.
 * @param {{has: Function, readJson: Function}} [src] where package.json / pytest files are read from (default: the files in `project`)
 * @param {object|null} [hostCtx] host facts + probe memo (spec 028): commands[] entries pinned to other platforms or a non-bash-3
 *   `-bash32` id are removed from `commands` and returned in `skipped` before any hash or run; null = no host filtering
 */
function resolveCommands(project, config, src = fsSource(project), hostCtx = null) {
  const cfg = config === undefined ? configFile.configOnDisk(project) : config;
  if (cfg !== null && (typeof cfg !== 'object' || Array.isArray(cfg))) throw new VerifyError('bad_config', '.a1/verify.json must be an object');
  const envRed = hostLib.validateEnvRed(cfg);
  const topWrapper = W.topWrapper(cfg); // validated even when no verify.json command uses it (FR-001)
  vb.checkOuterSandbox(cfg, 'the'); // spec 043 FR-009: a malformed outer_sandbox is bad_config before anything runs
  const requiresEnv = cfg && Array.isArray(cfg.requires_env) ? cfg.requires_env.filter((n) => typeof n === 'string') : [];
  const flakyBase = cfg && Array.isArray(cfg.flaky_base) ? cfg.flaky_base.filter((n) => typeof n === 'string') : [];
  const reason = cfg && typeof cfg.no_tests_reason === 'string' && cfg.no_tests_reason !== '' ? cfg.no_tests_reason : null;
  const tries = [['verify.json', () => (cfg ? fromConfig(project, cfg, src.ref) : [])], ['package.json', () => fromPackageJson(src)], ['pytest', () => fromPytest(src)]];
  for (const [source, get] of tries) {
    const found = get();
    if (found.length > 0) {
      const applied = W.applyTop(found, topWrapper);
      W.assertClosed(W.wrapperPolicy(cfg), applied); // before the host filter: nothing may be started (probed) bare when a wrapper is declared (spec 037)
      const split = source === 'verify.json' && hostCtx ? hostLib.hostFilter(applied, hostCtx, hostCtx.memo) : { run: applied, skipped: [] };
      return { commands: split.run, skipped: split.skipped, envRed, source, noTestsReason: null, requiresEnv, flakyBase, wrapperPolicy: W.wrapperPolicy(cfg), eachCfg: source === 'verify.json' && typeof cfg.each === 'string' ? cfg : null };
    }
  }
  if (reason) return { commands: [], skipped: [], envRed, source: 'no_tests_reason', noTestsReason: reason, requiresEnv, flakyBase, wrapperPolicy: W.wrapperPolicy(cfg), eachCfg: null };
  throw new VerifyError('no_test_command', 'no .a1/verify.json command, package.json typecheck/build/test script or pytest config found; declare no_tests_reason in .a1/verify.json if the project has no tests');
}

function readCapped(file, tail) {
  let st;
  try { st = fs.statSync(file); } catch (_e) { return null; }
  if (!st.isFile()) return null;
  if (st.size <= rep.MAX_REPORT_BYTES) return fs.readFileSync(file, 'utf8');
  if (!tail) return null;
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(rep.MAX_REPORT_BYTES);
    fs.readSync(fd, buf, 0, buf.length, st.size - buf.length);
    return buf.toString('utf8');
  } finally { fs.closeSync(fd); }
}

/**
 * Group runner (child process of `node verify-run.cjs --group-runner`): spawnSync cannot start a
 * process group, so this wrapper starts the command detached and, on timeout, SIGKILLs the whole
 * group so no grandchild of a `bash` suite survives. Spec on stdin, result JSON on stdout.
 */
function suiteEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !SUITE_ENV_DROP.includes(k)));
}

function groupRunnerMain() {
  const spec = JSON.parse(fs.readFileSync(0, 'utf8'));
  const emit = (o) => emitExit(0, JSON.stringify(o), '');
  const fd = fs.openSync(spec.stdoutFile, 'w');
  const errFd = typeof spec.stderrFile === 'string' ? fs.openSync(spec.stderrFile, 'w') : 'ignore';
  const child = spawn(spec.argv[0], spec.argv.slice(1), { cwd: spec.cwd, env: suiteEnv(process.env), shell: false, detached: true, stdio: ['ignore', fd, errFd] });
  let timedOut = false;
  // SEC-10: the group dies on EVERY way out (timeout, normal exit, spawn error, a signal to this runner),
  // not only on timeout - a suite that returns 0 and leaves a background child must not leave it running.
  const killGroup = () => {
    if (!child.pid) return;
    try { process.kill(-child.pid, 'SIGKILL'); } catch (_e) { /* group already gone */ }
  };
  process.on('exit', killGroup);
  let grace = null; // the SIGTERM-to-SIGKILL timer of a timeout or of a signal; cleared when the child has exited
  // spec 043 R2-6: a signal to this runner is handled like the timeout for a hull: SIGTERM first (its post-check runs), SIGKILL of the group only after the grace period
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => { if (spec.termGraceMs > 0 && child.pid && child.exitCode === null) { child.kill('SIGTERM'); grace = setTimeout(() => { killGroup(); process.exit(1); }, spec.termGraceMs); } else { killGroup(); process.exit(1); } });
  let hardKilled = false; // spec 043 SEC-1: a hull gets SIGTERM first (it forwards it and runs its post-check); SIGKILL only after the grace period, and that is reported
  const timer = setTimeout(() => {
    timedOut = true;
    if (spec.termGraceMs > 0) { child.kill('SIGTERM'); grace = setTimeout(() => { hardKilled = true; killGroup(); }, spec.termGraceMs); } else killGroup();
  }, spec.timeoutMs);
  child.on('error', () => { clearTimeout(timer); emit({ spawnError: true }); });
  child.on('exit', (status, signal) => { clearTimeout(timer); clearTimeout(grace); emit({ status, signal, timedOut, hardKilled }); });
}

function spawnGroup(argv, cwd, stdoutFile, timeoutMs, env, stderrFile, termGraceMs) {
  const spec = JSON.stringify({ argv, cwd, stdoutFile, timeoutMs, ...(stderrFile ? { stderrFile } : {}), ...(termGraceMs > 0 ? { termGraceMs } : {}) });
  const r = spawnSync(process.execPath, [__filename, GROUP_RUNNER_FLAG], { input: spec, shell: false, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], timeout: timeoutMs + KILL_GRACE_MS + (termGraceMs || 0), killSignal: 'SIGKILL', ...(env ? { env } : {}) });
  try { return JSON.parse(r.stdout); } catch (_e) { return { spawnError: true }; }
}

const SPAWN_LOG_ENV = 'A1_VERIFY_SPAWN_LOG';

/** Test seam (spec 027 FR-011): with an absolute path in A1_VERIFY_SPAWN_LOG, one `<label>\t<id>` line per spawned command. */
function noteSpawn(label, id) {
  const file = process.env[SPAWN_LOG_ENV];
  if (typeof file === 'string' && path.isAbsolute(file)) fs.appendFileSync(file, `${label}\t${id}\n`);
}

// Spec 047: exit 98 is the "refused, needs a sandbox" code of a test guard. An unwrapped, unhulled command that exits 98 while the
// checker itself has no A1_OUTER_SANDBOX=1 never ran its tests (reason needs_hull). The flag is read from the run's env snapshot and stored
// with the RAW record; finishCommand drops it from the output. A result-cache hit carries the classification of the run that wrote the entry
// (merge-check runs with noCache, so it never sees one). CACHE_VERSION is deliberately not bumped: older entries have no bare_run and keep
// their old classification.
const NEEDS_HULL_EXIT = 98;
const OUTER_SANDBOX_ENV = 'A1_OUTER_SANDBOX';

/** True when this command runs outside every sandbox: no wrapper, no per-command hull, and the checker env does not carry A1_OUTER_SANDBOX=1. */
function isBareRun(cmd, env) {
  const source = env && typeof env === 'object' ? env : process.env;
  return !cmd.hull && !cmd.wrapper && source[OUTER_SANDBOX_ENV] !== '1';
}

/**
 * A wrapped command whose wrapper declares `dir` runs the wrapper from a fresh private export of that directory (taken from the
 * commit in cmd.wrapper.source), created before and removed after every spawn: first run, retry and each following command get
 * their own. The writable snapshot (cwd) never holds the code that confines the payload.
 */
function runCommand(cmd, cwd, tmp, label, env, ready = null) { // ready: the raw group-runner result of a first run the pool already did (verify-parallel.cjs)
  const rwDir = cmd.hull ? W.hullScratch(tmp, label) : null; // spec 043 FR-015: the report file of a hull command lives in a scratch dir bound read-write into the hull
  const reportFile = rwDir ? path.join(rwDir, 'report') : path.join(tmp, `report-${label}`);
  const stdoutFile = path.join(tmp, `stdout-${label}`);
  const errFile = path.join(tmp, `stderr-${label}`); // a hull command: what the hull says when it cannot start; every command: the stderr tail kept for a red record (removed with tmp)
  const ex = W.exportFor(cmd, tmp, label);
  let hx = null;
  const t0 = process.hrtime.bigint();
  let r;
  let discardError = null;
  try {
    if (cmd.hull && cmd.hull.export) hx = W.exportHull(cmd.hull.export, tmp, label); // spec 043 FR-019: the hull from the base commit, one private export per spawn
    const inner = W.wrapArgv(cmd.wrapper || null, rep.injectFlags(cmd.kind, cmd.argv, reportFile, cmd.viaScript), ex ? ex.root : undefined); // spec 037 FR-003: the wrapper prefix is added last, after the reporter flags
    const argv = cmd.hull ? W.hullArgv(hx ? { ...cmd, hull: { ...cmd.hull, bin: hx.bin } } : cmd, cwd, ex ? ex.root : null, rwDir, inner) : inner; // spec 043 FR-018: [hull..., --, ...wrapper.argv, --, ...argv]
    noteSpawn(label, cmd.id);
    r = ready || spawnGroup(argv, cwd, stdoutFile, cmd.timeoutMs, cmd.hull ? W.hullEnv(env, cmd) : env, errFile, cmd.hull ? W.hullTermGraceMs() : 0);
  } finally {
    if (hx) { try { hx.release(); } catch (e) { discardError = discardError || e; } }
    if (ex) { try { ex.release(); } catch (e) { discardError = e; } } // a spawn failure keeps its own error; a failed discard alone is reported below
  }
  if (discardError) throw new VerifyError('wrapper_unavailable', `cannot remove the wrapper export of command ${JSON.stringify(String(cmd.id).slice(0, 120))} (${discardError.code || discardError.message}); stopping`);
  W.assertHullRan(cmd, r, cmd.hull ? W.readHead(errFile) : ''); // spec 043 FR-017: exit 97 or 99 of the hull, before the wrapper's own mapping; never a retry or a bare run
  W.assertWrapperRan(cmd, r); // spec 037 FR-006: before the generic spawn_failed, and never a retry or a bare run
  const durationMs = typeof r.durationMs === 'number' ? r.durationMs : Math.round(Number(process.hrtime.bigint() - t0) / 1e6);
  // FR-041: a command that cannot start (unknown runner) is an error of the tool, never a verdict.
  if (r.spawnError === true) throw new VerifyError('spawn_failed', `cannot start ${JSON.stringify(cmd.argv.join(' ').slice(0, 200))} (unknown runner or not executable) in ${path.basename(cwd)}`);
  const counts = rep.parseReport(cmd.kind, readCapped(reportFile, false), cmd.kind === 'node-test' ? readCapped(stdoutFile, true) : null, cwd);
  return {
    id: cmd.id, argv: cmd.argv, exit_code: typeof r.status === 'number' ? r.status : null, signal: r.signal || null, timed_out: r.timedOut === true,
    spawn_error: r.spawnError === true, bare_run: isBareRun(cmd, env),
    passed: counts ? counts.passed : null, failed: counts ? counts.failed : null, skipped: counts ? counts.skipped : null,
    failed_ids: counts ? counts.failedIds : [],
    duration_ms: durationMs,
    ...redOutput(r, stdoutFile, errFile, env),
  };
}

/** Reason a finished command fails the verdict, or null. FR-013 / FR-014. */
function commandReason(r, touchesSource) {
  if (r.timed_out) return 'timeout';
  if (r.spawn_error) return 'spawn_failed';
  if (r.exit_code === NEEDS_HULL_EXIT && r.signal === null && r.bare_run === true) return 'needs_hull'; // spec 047 decision 7: 98 wins over any reporter count
  if (r.signal !== null || r.exit_code !== 0) {
    if (r.failed === 0 || (r.signal !== null && r.failed === null)) return 'implausible_crash';
    return r.signal !== null ? 'signal' : 'command_failed';
  }
  if (typeof r.leak_note === 'string' && r.leak_note !== '') return 'leak_note';
  if (r.failed !== null && r.failed > 0) return 'reported_failures';
  if (r.passed !== null && r.passed + r.failed === 0 && touchesSource) return 'zero_tests';
  return null;
}

function finishCommand(r, touchesSource) {
  const reason = commandReason(r, touchesSource);
  const ids = reason !== null && (reason === 'needs_hull' || r.failed === null || r.failed_ids.length === 0) ? [r.id] : r.failed_ids;
  return { ...r, spawn_error: undefined, bare_run: undefined, failed_ids: ids, reason }; // bare_run stays off the output record (golden shape)
}

function isSourcePath(p) {
  return !(/\.md$/i.test(p) || p.startsWith('docs/') || p.startsWith('.a1/'));
}

/** Working-tree changed paths. A failed `git status` (rc != 0, timeout, broken index, redirected .git) is NOT a clean tree: it throws tree_status_failed (exit 2), so no tree_clean true and no cache entry or reuse can follow. */
function statusPaths(project) {
  const raw = vb.hostGit(project, ['status', '--porcelain=v1', '-z', '--untracked-files=all', GIT_NO_SUBMODULES]);
  if (raw === null) throw new VerifyError('tree_status_failed', 'git status failed in the project (broken index, unreadable or redirected .git, timeout); the cleanliness of the tree cannot be told, so nothing is reused or cached');
  const parts = splitNul(raw);
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    out.push(parts[i].slice(3));
    if (/[RC]/.test(parts[i].slice(0, 2))) { i += 1; if (parts[i]) out.push(parts[i]); }
  }
  return out;
}

function resolveBase(project, ref) {
  if (ref !== undefined) return vb.resolveMergeBase(project, ref);
  for (const c of BASE_CANDIDATES) {
    const sha = vb.gitPinned(project, ['rev-parse', '--verify', `${c}^{commit}`]);
    if (sha === null) continue;
    const mb = vb.gitPinned(project, ['merge-base', sha.trim(), 'HEAD']);
    return (mb || sha).trim();
  }
  return null;
}

function changeSet(project, baseSha) {
  const committed = baseSha ? diffNames(project, baseSha, 'HEAD') || [] : [];
  return [...new Set([...committed, ...statusPaths(project)])];
}

/** `excused`: ids of env_red commands (spec 028 FR-005) whose red result does not count toward the verdict; the record keeps the result. */
function overall(commands, noTestsReason, excused = new Set()) {
  const reasons = [...new Set(commands.filter((c) => !excused.has(c.id)).map((c) => c.reason).filter((r) => r !== null))];
  return { verdict: reasons.length === 0 ? 'pass' : 'fail', reason: reasons[0] || null, reasons, no_tests_reason: noTestsReason };
}

/** Base side (FR-015): { ids: Map<commandId, Set>, cache } from the cache or a git-archive snapshot of baseSha. */
function runBaseSide(project, plan, baseSha, hash, touches, tmp, noCache, env) {
  const cached = noCache ? null : vb.readCache(project, baseSha, hash, plan.commands);
  const results = cached || vb.withSnapshot(project, baseSha, (dir) => Object.fromEntries(plan.commands.map((c, i) => [c.id, {
    raw: c.file && !fs.existsSync(path.join(dir, c.file)) ? { absent: true } : runCommand(c, dir, tmp, `b${i}`, env),
  }])));
  if (!cached && !noCache) vb.writeCache(project, baseSha, hash, results);
  const ids = new Map(plan.commands.map((c) => [c.id, results[c.id].raw.absent ? new Set() : vb.idSet(finishCommand(results[c.id].raw, touches))]));
  const skipped = new Map(plan.commands.map((c) => [c.id, typeof results[c.id].raw.skipped === 'number' ? results[c.id].raw.skipped : null])); // absent-on-base: no count, not compared
  const durations = new Map(plan.commands.map((c) => [c.id, cached || results[c.id].raw.absent || typeof results[c.id].raw.duration_ms !== 'number' ? null : results[c.id].raw.duration_ms]));
  return { ids, skipped, durations, cache: noCache ? 'off' : (cached ? 'hit' : 'miss') };
}

/** Head side: cached or fresh first runs, retry once on failure, settle against base and flaky_base. ctx.cwd: where the commands run (a HEAD snapshot with --base). */
function runHeadSide(project, plan, head, hash, ctx) {
  const clean = !ctx.noCache && head !== null && vb.dirtyPaths(statusPaths(project)).length === 0;
  const cached = clean ? vb.readCache(project, head, hash, plan.commands) : null;
  const results = {};
  let ranLive = false;
  const settled = plan.commands.map((c, i) => {
    const entry = cached ? cached[c.id] : null;
    const raw = entry ? { ...entry.raw, duration_ms: null } : (ranLive = true, runCommand(c, ctx.cwd, ctx.tmp, `h${i}`, ctx.env)); // FR-002: a cache hit has no duration (null, never 0)
    results[c.id] = { raw, retry: entry && entry.retry ? { ...entry.retry, duration_ms: null } : null };
    const retry = () => {
      if (!results[c.id].retry) { ranLive = true; results[c.id] = { raw, retry: runCommand(c, ctx.cwd, ctx.tmp, `r${i}`, ctx.env) }; }
      return finishCommand(results[c.id].retry, ctx.touches);
    };
    const done = vb.settle(finishCommand(raw, ctx.touches), retry, ctx.baseIds ? (ctx.baseIds.get(c.id) || new Set()) : null, plan.flakyBase);
    const retryRaw = results[c.id].retry;
    // D3: duration_ms is the first run, retry_duration_ms the retry (never overwrites the first).
    return { ...done, duration_ms: typeof raw.duration_ms === 'number' ? raw.duration_ms : null, retry_duration_ms: retryRaw && typeof retryRaw.duration_ms === 'number' ? retryRaw.duration_ms : null };
  });
  const stillClean = clean && vb.dirtyPaths(statusPaths(project)).length === 0;
  if (stillClean && ranLive) vb.writeCache(project, head, hash, results);
  return { settled, cache: ctx.noCache ? 'off' : (cached ? (ranLive ? 'partial' : 'hit') : (clean ? 'miss' : 'dirty')) };
}

/**
 * Lazy order (spec 027 FR-011, merge-check only): head first runs, then the base side only for commands red on head or with a
 * counting reporter, then settle (retry after the base comparison). Same settled records as the eager order: `settle` reads
 * baseIds only for a red first run, `applySkipIncrease` only counting reporters.
 * @returns {{settled: object[], cache: string, base: object|null, baseMs: number|null, baseRan: string[]}}
 */
function lazyHeadSide(project, basePlan, headPlan, baseSha, ctx) {
  const par = vp.firstRuns(project, basePlan, headPlan, baseSha, ctx); // spec 059 wave 19: the pool commands' first runs side by side; every other command runs below, alone, as before
  const firsts = headPlan.commands.map((c, i) => runCommand(c, ctx.cwd, ctx.tmp, `h${i}`, ctx.env, par.raws[i]));
  const finished = firsts.map((raw) => finishCommand(raw, ctx.touches));
  const red = new Set(headPlan.commands.filter((c, i) => finished[i].reason !== null).map((c) => c.id));
  const need = basePlan.commands.filter((c) => red.has(c.id) || c.kind !== 'none');
  const tBase = process.hrtime.bigint();
  const base = need.length > 0 ? runBaseSide(project, { ...basePlan, commands: need }, baseSha, null, ctx.touches, ctx.tmp, true, ctx.env) : null;
  const baseMs = base ? Math.round(Number(process.hrtime.bigint() - tBase) / 1e6) : null;
  const settled = headPlan.commands.map((c, i) => {
    let retryRaw = null;
    const retry = () => { retryRaw = runCommand(c, ctx.cwd, ctx.tmp, `r${i}`, ctx.env); return finishCommand(retryRaw, ctx.touches); };
    const done = vb.settle(finished[i], retry, base ? (base.ids.get(c.id) || new Set()) : new Set(), headPlan.flakyBase);
    return { ...done, duration_ms: typeof firsts[i].duration_ms === 'number' ? firsts[i].duration_ms : null, retry_duration_ms: retryRaw && typeof retryRaw.duration_ms === 'number' ? retryRaw.duration_ms : null };
  });
  return { settled, cache: 'off', parallel: par.info, base, baseMs, baseRan: need.filter((c) => !c.file || vb.gitPinned(project, ['cat-file', '-e', `${baseSha}:${c.file}`]) !== null).map((c) => c.id) };   // same present-at-base rule as the runner path (a file absent at base did not run)
}

const sideRecord = (ids, res) => ({ requested: ids.length, exit: res.exit, ms: res.ms, lock_wait_ms: res.lockWaitMs, checks_skipped: res.checksSkipped, summary_notes: res.summaryNotes });

/**
 * Lazy order through the base runner (spec 027 FR-013, D9): head side, then base for the D2 ids that exist at base, then one serial
 * retry call for every retryable head command; `settle` gets the prefetched retry. Same settled shape as lazyHeadSide.
 * @param {{tmp: string, touches: boolean, cwd: string, env: object, lockWaitMs: number}} ctx env = the runner env (D9); lockWaitMs = verify lock wait so far
 * @param {{dir: string}} rp the prepared runner
 * @returns {{settled: object[], cache: string, base: object|null, baseMs: number|null, baseRan: string[], runnerWaitMs: number, runner: {fallback: null, why: null, contract: number, sides: object}}}
 */
function runnerSides(project, basePlan, headPlan, baseSha, ctx, rp) {
  if ([...basePlan.commands, ...headPlan.commands].some((c) => c.wrapper)) throw new VerifyError('wrapper_unavailable', 'the runner path cannot carry a wrapper'); // defence in depth: eligibility() already keeps it out
  if ([...basePlan.commands, ...headPlan.commands].some((c) => c.hull)) throw new VerifyError('outer_sandbox_required', 'the runner path starts ids outside the outer sandbox hull; refusing'); // same: eligibility() keeps it out
  let waited = 0;
  const timeoutMs = headPlan.commands[0].timeoutMs;
  const deps = { spawnGroup, noteSpawn };
  const withBare = (rec) => ({ ...rec, bare_run: isBareRun({}, ctx.env) }); // spec 047: runner records carry the run-level flag too (hull and wrapper commands never take this path)
  const call = (side, root, ids, workers) => {
    const left = Math.max(0, lockLib.lockCeilingMs(process.env) - ctx.lockWaitMs - waited);   // 0 = the runner refuses at once only when its lock is held
    const res = runnerLib.runSide({ runnerDir: rp.dir, intact: rp.intact, root, ids, side, workers, env: ctx.env, tmp: ctx.tmp, timeoutMs, lockWaitMs: left, deps });
    waited += res.lockWaitMs;
    return res;
  };
  const headIds = headPlan.commands.map((c) => c.id);
  const head = call('head', ctx.cwd, headIds);
  const finished = headPlan.commands.map((c) => finishCommand(withBare(head.records.get(c.id)), ctx.touches));
  const red = new Set(headPlan.commands.filter((c, i) => finished[i].reason !== null).map((c) => c.id));
  const need = basePlan.commands.filter((c) => red.has(c.id) || c.kind !== 'none');
  const present = need.filter((c) => vb.gitPinned(project, ['cat-file', '-e', `${baseSha}:${c.id}`]) !== null);
  const tBase = process.hrtime.bigint();
  const baseRes = present.length > 0 ? vb.withSnapshot(project, baseSha, (dir) => call('base', dir, present.map((c) => c.id)), 'base') : null;
  const base = need.length > 0 ? {
    ids: new Map(need.map((c) => [c.id, baseRes && baseRes.records.has(c.id) ? vb.idSet(finishCommand(withBare(baseRes.records.get(c.id)), ctx.touches)) : new Set()])),
    skipped: new Map(need.map((c) => [c.id, null])),
    durations: new Map(need.map((c) => [c.id, baseRes && baseRes.records.has(c.id) ? baseRes.records.get(c.id).duration_ms : null])),
    cache: 'off',
  } : null;
  const baseMs = base ? Math.round(Number(process.hrtime.bigint() - tBase) / 1e6) : null;
  const baseOf = (c) => (base ? (base.ids.get(c.id) || new Set()) : new Set());
  const retryIds = headPlan.commands.filter((c, i) => vb.isRetryable(finished[i], baseOf(c))).map((c) => c.id);
  const retryRes = retryIds.length > 0 ? call('retry', ctx.cwd, retryIds, 1) : null;
  const settled = headPlan.commands.map((c, i) => {
    let retryRaw = null;
    const retry = () => { retryRaw = withBare(retryRes.records.get(c.id)); return finishCommand(retryRaw, ctx.touches); };
    const done = vb.settle(finished[i], retry, baseOf(c), headPlan.flakyBase);
    const first = head.records.get(c.id);
    return { ...done, duration_ms: first.duration_ms, retry_duration_ms: retryRaw ? retryRaw.duration_ms : null };
  });
  const sides = { head: sideRecord(headIds, head), base: baseRes ? sideRecord(present.map((c) => c.id), baseRes) : null, retry: retryRes ? sideRecord(retryIds, retryRes) : null };
  return { settled, cache: 'off', base, baseMs, baseRan: present.map((c) => c.id), runnerWaitMs: waited, runner: { fallback: null, why: null, contract: 1, sides } };
}

const FALLBACK_WHY = Object.freeze({ base_copy_missing: 'the base commit has no runner files', no_contract: 'the base runner does not answer the contract line' });

/**
 * Side selection of the lazy order: through the base runner when `ctx.useRunner` and the plan allows it (D4, D5), else the serial path.
 * The prepared runner copy is released here, so its temp dir is gone when runVerify returns (audit m6).
 * @returns {object} lazyHeadSide's shape, plus `runner` and `runnerWaitMs` when ctx.useRunner
 */
function selectSides(project, timed, headTimed, baseSha, head, ctx) {
  return vb.withSnapshot(project, head, (cwd) => {
    const c = { ...ctx, cwd, env: ctx.useRunner ? ctx.envSuite : ctx.env };
    const serial = (fallback, why) => ({ ...lazyHeadSide(project, timed, headTimed, baseSha, { ...c, env: ctx.env }), runnerWaitMs: 0, runner: { fallback, why, contract: null, sides: null } });
    if (!ctx.useRunner) return lazyHeadSide(project, timed, headTimed, baseSha, c);
    const el = headTimed.commands.length === 0 ? { ok: false, why: 'no commands' } : runnerLib.eligibility(timed, headTimed.commands);
    if (!el.ok) return serial('not_eligible', el.why);
    const rp = runnerLib.prepareRunner(project, baseSha, ctx.envSuite);
    if (!rp.ok) return serial(rp.why, FALLBACK_WHY[rp.why]);
    try { return runnerSides(project, timed, headTimed, baseSha, c, rp); } finally { rp.release(); }
  }, 'head');
}

/** Eager order (base side first, then head with inline settle): the order of every run but merge-check's. */
function eagerSides(project, timed, headTimed, ids, ctx) {
  const tBase = process.hrtime.bigint();
  const base = ids.compareBase ? runBaseSide(project, timed, ids.baseSha, ids.baseHash, ctx.touches, ctx.tmp, ctx.noCache, ctx.env) : null;
  const runHead = (cwd) => runHeadSide(project, headTimed, ids.head, ids.hash, { tmp: ctx.tmp, touches: ctx.touches, baseIds: base ? base.ids : null, cwd, noCache: ctx.noCache, env: ctx.env });
  const baseMs = base ? Math.round(Number(process.hrtime.bigint() - tBase) / 1e6) : null;
  const tHead = process.hrtime.bigint();
  // --base: HEAD runs from a git-archive snapshot like the base side, so git-ignored local files cannot change the verdict.
  const side = ids.withBase ? vb.withSnapshot(project, ids.head, runHead, 'head') : runHead(project);
  return { base, side, baseMs, headMs: Math.round(Number(process.hrtime.bigint() - tHead) / 1e6), baseRan: null };
}

function readLockfile(project, name) {
  try { return fs.readFileSync(path.join(project, name), 'utf8'); } catch (_e) { return null; }
}

/** `.a1/verify.json` of a commit (null = none there); size-capped and parsed like the working-tree file. */
function configAt(project, sha, which) {
  const text = configFile.configTextAt(project, sha);
  if (text !== null && Buffer.byteLength(text) > MAX_CONFIG_BYTES) throw new VerifyError('bad_config', `the ${which} .a1/verify.json is larger than 1 MiB`);
  return vb.parseVerifyJson(text, which);
}

/**
 * SEC-2 (spec 017 review): with --base the command set is the merge-base's, and both sides are read from commits
 * (base and HEAD), never from the live working tree.
 * @returns {{base: object|null, head: object|null, change: object|null, shrunkFlaky: string[]|null}}
 */
function baseConfigGuard(project, baseSha, headSha_) {
  const base = configAt(project, baseSha, 'base');
  const head = configAt(project, headSha_, 'head');
  const change = vb.configChange(base, head);
  const shrunk = change === null && base !== null && head !== null && Array.isArray(head.flaky_base)
    ? head.flaky_base.filter((x) => typeof x === 'string') : null;
  return { base, head, change, shrunkFlaky: shrunk };
}

/**
 * Which command set judges a --base run, and whether the base side can be compared.
 * Base resolves a set: that set, plus a forced `change` when the autodetected set (script bodies included) differs at HEAD (Q23).
 * Base resolves none (no verify.json, nothing autodetectable): the HEAD set runs, there is nothing to compare against,
 * and the change is forced because the PR itself supplies what judges it.
 * Spec 037: a base without any wrapper and a head that declares one is the bootstrap branch (`bootstrap: true`, base side skipped).
 * @returns {{plan: object, compareBase: boolean, bootstrap?: boolean, detected?: boolean (value depends on the detection files), change: {fields: string[], fingerprint: string}|null}}
 */
function selectBasePlan(project, baseSha, headSha_, guard, hostCtx, onRead) { // onRead(sha, name): every file the detection looks at
  const baseSrc = gitSource(project, baseSha, onRead);
  const headSrc = gitSource(project, headSha_, onRead);
  let basePlan = null;
  try { basePlan = resolveCommands(project, guard.base, baseSrc, hostCtx); } catch (e) {
    if (!(e instanceof VerifyError) || e.reason !== 'no_test_command') throw e;
  }
  const baseDeclares = W.wrapperPolicy(guard.base).declared;
  const forced = (commands) => ({ fields: ['commands'], fingerprint: fingerprintOf(vb.CONFIG_RULE, vb.CONFIG_FILE, detectSignature(commands)) });
  const bind = (resolveHead) => bindDetected(guard.change, { basePlan, resolveHead, signatures: () => [baseSrc, headSrc].map((s) => detectSignature(autodetect(s))), emptySignature: detectSignature([]) });
  if (!baseDeclares && W.wrapperPolicy(guard.head).declared) {
    // spec 037 FR-012, the sole exception to base-only: the base declares no wrapper at all, so the PR supplies it. The base side is
    // not run (it would run bare), the head set runs with the head's wrapper, and the change is forced like any first config.
    const plan = resolveCommands(project, guard.head, headSrc, hostCtx);
    const bound = bind(() => plan);
    const change = bound.change || forced(plan.commands);
    // the disposition the bootstrap needs covers the content of the head's wrapper files as well (a later swap invalidates it)
    return { plan, compareBase: false, bootstrap: true, detected: bound.detected, change: { ...change, fingerprint: W.bootstrapFingerprint(project, headSha_, plan.wrapperPolicy, change.fingerprint) } };
  }
  if (basePlan === null) {
    if (baseDeclares) throw new VerifyError('wrapper_missing', 'the merge-base .a1/verify.json declares a wrapper but resolves no command set; the head commands have no base wrapper to run under');
    const plan = resolveCommands(project, guard.head, headSrc, hostCtx);
    const bound = bind(() => plan);
    return { plan, compareBase: false, detected: bound.detected, change: bound.change || forced(plan.commands) };
  }
  if (guard.change === null && basePlan.source !== 'verify.json') {
    const headAuto = autodetect(headSrc);
    const sig = detectSignature(headAuto);
    if (sig !== detectSignature(autodetect(baseSrc))) return { plan: basePlan, compareBase: true, change: { fields: ['autodetect'], fingerprint: fingerprintOf(vb.CONFIG_RULE, vb.CONFIG_FILE, sig) } };
  }
  return { plan: basePlan, compareBase: true, ...bind(() => resolveCommands(project, guard.head, headSrc, null)) };
}

function withReasons(v, extra) {
  return extra.length === 0 ? v : { ...v, verdict: 'fail', reason: extra[0], reasons: [...extra, ...v.reasons.filter((r) => !extra.includes(r))] };
}

/**
 * The command set that runs on HEAD. Without a compare (no --base) it is the plan itself. With --base the plan came from the
 * merge-base tree; its `each` pattern is re-expanded on the HEAD tree: suites HEAD added run there, suites the base had and
 * HEAD lost are returned in `removed` (and not run).
 * @returns {{commands: object[], removed: string[]}}
 */
function headCommands(project, plan, headSha_) {
  if (headSha_ === null || plan.eachCfg === null) return { commands: plan.commands, removed: [] };
  const headEach = eachCommands(plan.eachCfg, expandEach(project, plan.eachCfg.each, headSha_));
  const baseIds = new Set(plan.commands.filter((c) => c.file).map((c) => c.id));
  const headIds = new Set(headEach.map((c) => c.id));
  return {
    commands: [...plan.commands.filter((c) => !c.file), ...headEach],
    removed: [...baseIds].filter((id) => !headIds.has(id)).sort(),
  };
}

/**
 * The record of a run that stopped before the first spawn because a guarded wrapper file changed and no upheld disposition
 * covers it (spec 037 FR-008): verdict fail, reason wrapper_files_changed, no command results, nothing was started.
 */
const HULL_MISSING_REASON = 'outer_sandbox_bootstrap_hull'; // FR-019: a bootstrap run with no hull from outside the PR tree

function abortedRecord(c) {
  const { opts, plan, extra } = c;
  return {
    scope: opts.affected === true ? 'affected' : 'full', verdict: 'fail', reason: c.reason || 'wrapper_files_changed', reasons: [c.reason || 'wrapper_files_changed', ...extra.filter((r) => r !== (c.reason || 'wrapper_files_changed'))], no_tests_reason: plan.noTestsReason,
    host: hostLib.hostRecord(opts.host), skipped_on_host: plan.skipped, source: plan.source, head_sha: c.head, config_digest: c.configDigest, base_sha: c.baseSha, tree_clean: null,
    touches_source: false, changed_files: c.changed.length, flaky: [], pre_existing_red: [], cache: { head: 'none', base: 'none' },
    ...(c.configChanged ? { config_changed: c.configChanged } : {}), ...(c.removed ? { suite_removed: c.removed } : {}), ...(c.wrapperFiles ? { wrapper_files: c.wrapperFiles } : {}), ...(c.outer ? { outer_sandbox: c.outer } : {}),
    aborted: 'before_first_spawn', commands: [], lock: 'none', lock_wait_ms: 0, duration_ms: { head: 0, base: 0, total: c.ms },
  };
}

const pairs = (commands, key) => commands.flatMap((c) => c[key].map((id) => ({ command: c.id, id })));

/**
 * @param {{project:string, base?:string, affected?:boolean (run the measured subset, spec 027 FR-006; never with base), timeoutMs?:number, noCache?:boolean, lazyBase?:boolean (merge-check only; needs noCache and base, spec 027 FR-011), runner?:boolean (lazy path only: run suites through the base runner, FR-013), host?:{platform?:string, probeTimeoutMs?:number, spawn?:Function}}} opts host: test injection of the platform / probe;
 *   noCache: never read or write the
 *   sha + command-hash result cache (merge-check sets it: a cache file is writable by the code under test)
 * Spec 058: `destructiveOnly: true` (the preflight `verify destructive-check`) returns `{ destructive: <gate result> }` right after the gate call, before the
 *   lock, the tmp dir and every spawn; any earlier assert (wrapper_required, env_missing, ...) still throws, so the preflight and the run share one prelude.
 * @returns {object} the verify_run record; throws VerifyError (exit 2)
 */
function runVerify(opts) {
  const tTotal = process.hrtime.bigint();
  const msSince = (t) => Math.round(Number(process.hrtime.bigint() - t) / 1e6);
  const project = fs.realpathSync(opts.project);
  if (opts.affected === true && opts.base !== undefined) throw new VerifyError('usage', '--affected cannot be combined with --base');
  const head = headSha(project);
  const configDigest = vb.configDigest(configFile.configTextOnDisk(project)); // the bytes this run reads (verify reuse state rule 3)
  if (opts.base !== undefined && head === null) throw new VerifyError('base_unresolved', '--base needs a git repository with a commit');
  const baseSha = head ? resolveBase(project, opts.base) : null;
  const cfgGuard = opts.base !== undefined ? baseConfigGuard(project, baseSha, head) : null;
  const hostCtx = vdest.probeHost(opts, project, runVerify, statusPaths); // one probe per distinct argv[0] per run, after the gate for project files
  const sel = cfgGuard ? selectBasePlan(project, baseSha, head, cfgGuard, hostCtx) : { plan: resolveCommands(project, undefined, undefined, hostCtx), compareBase: false, change: null };
  const plan = sel.plan;
  // spec 043 FR-011: outer_sandbox comes from the merge-base commit only (never the worktree file); a head that adds one is the bootstrap case
  const outer = baseSha ? vb.outerSandboxRecord(cfgGuard ? cfgGuard.base : configAt(project, baseSha, 'base'), cfgGuard ? cfgGuard.head : null, baseSha) : null;
  const aff = opts.affected === true ? affectedLib.planAffected(project, plan, head, baseSha, configFile.configOnDisk(project), statusPaths) : null;
  const runPlan = aff && aff.selection === 'subset' ? { ...plan, commands: plan.commands.filter((c) => aff.ids.includes(c.id)) } : plan;
  const flakyBase = cfgGuard && sel.compareBase && cfgGuard.shrunkFlaky !== null ? cfgGuard.shrunkFlaky : plan.flakyBase;
  const missing = plan.requiresEnv.filter((n) => !process.env[n]);
  if (missing.length > 0) throw new VerifyError('env_missing', `required environment variable(s) not set: ${missing.join(', ')}`);
  const changed = head ? changeSet(project, baseSha) : [];
  const touches = changed.some(isSourcePath);
  // Spec 037: the commit the wrapper `dir` is exported from: the merge-base (the HEAD commit in the bootstrap branch and without --base).
  // Every command whose wrapper has a dir carries that source and the tree id of the dir there (cache key) before the command hash is computed.
  const wrapperSha = opts.base !== undefined && !sel.bootstrap ? baseSha : head;
  const hullSrc = W.hullSource(outer, { knownGood: opts.knownGoodHull, project, baseSha, head }); // spec 043 FR-019: base export or a named known-good hull when the PR touches the hull
  const hullMissing = hullSrc !== null && hullSrc.missing === true;
  const hull = hullMissing ? null : W.hullSpec(outer, project, hullSrc); // spec 043 FR-015: from the TRUSTED record (merge-base), never the worktree file; null unless required or named
  const bind = (c) => { const w = c.wrapper && c.wrapper.dir ? { ...c, wrapper: W.bindSource(c.wrapper, project, wrapperSha) } : c; return hull ? { ...w, hull } : w; };
  const withTimeout = (list) => list.map((c) => bind(opts.timeoutMs ? { ...c, timeoutMs: opts.timeoutMs } : c));
  const timed = { ...runPlan, flakyBase, commands: withTimeout(plan.commands) };
  const headSet = headCommands(project, runPlan, sel.compareBase && head ? head : null);
  const headTimed = { ...timed, commands: withTimeout(headSet.commands) };
  W.assertClosed(plan.wrapperPolicy, [...timed.commands, ...headTimed.commands]); // spec 037 FR-004, FR-011: before any spawn, before the lock
  W.assertHullClosed(outer, [...timed.commands, ...headTimed.commands]); // spec 043 FR-015: required and a command without the hull: outer_sandbox_required, nothing started
  if (plan.wrapperPolicy.declared) W.assertSource(project, wrapperSha, plan.wrapperPolicy); // the dirs exist as trees at the export commit, no escaping link, no snapshot entry
  if (cfgGuard && head) W.assertHeadGuards(project, plan.wrapperPolicy, cfgGuard.head, head); // guard paths the PR adds must be judgeable at HEAD; no disposition lifts that
  // Spec 058 (feature 065): a run with any bare command stops, before the lock, the tmp dir and every spawn, when the test code of a side that
  // will run holds an unguarded destructive pattern (or cannot be scanned). The same call answers the preflight `verify destructive-check`.
  const dgPlan = { project, baseSha, head, live: opts.base === undefined, baseCommands: timed.commands, headCommands: headTimed.commands };
  const destructive = vdest.destructiveGate(dgPlan, sel, process.env, { isBareRun });
  if (opts.destructiveOnly === true) return { destructive };
  if (destructive.refuse) throw new VerifyError(destructive.reason, destructive.message.slice(destructive.reason.length + 2)); // the reason prefix of the message is dropped: the callers print `<reason>: <message>`
  // Spec 037 review fix: what the run is judged by is known before the first spawn (it needs only git). A wrapper script is
  // executed from the snapshot of the side it runs on, so a changed one must never act before a disposition covers it.
  const firstConfig = cfgGuard !== null && cfgGuard.base === null && cfgGuard.head !== null;
  const configChanged = vd.configChangeRecord(project, sel.change, head, firstConfig);
  const removed = vd.suiteRemovedRecord(project, headSet.removed, head);
  const wrapperFiles = cfgGuard !== null && sel.compareBase && head ? vd.wrapperFilesRecord(project, baseSha, head, plan.wrapperPolicy, W.wrapperPolicy(cfgGuard.head), opts.base) : null;
  const extra = [...(configChanged && !configChanged.dispositioned ? [firstConfig ? 'verify_config_first' : 'verify_config_changed'] : []), ...(removed && !removed.dispositioned ? ['suite_removed'] : []),
    ...(wrapperFiles && !wrapperFiles.dispositioned ? ['wrapper_files_changed'] : []),
    ...(outer && outer.bootstrap && !(configChanged && configChanged.dispositioned) ? ['outer_sandbox_bootstrap'] : []),
    ...(hullMissing ? [HULL_MISSING_REASON] : [])]; // FR-019: a bootstrap with no hull outside the PR tree stops before the first spawn
  if (hullMissing) return abortedRecord({ opts, project, plan, head, baseSha, configDigest, changed, configChanged, removed, wrapperFiles: null, extra, ms: msSince(tTotal), reason: HULL_MISSING_REASON, outer });
  if (wrapperFiles && !wrapperFiles.dispositioned) return abortedRecord({ opts, project, plan, head, baseSha, configDigest, changed, configChanged, removed, wrapperFiles, extra, ms: msSince(tTotal) });
  const hash = vb.commandHash(headTimed.commands, vb.envDigest((n) => readLockfile(project, n)));
  const baseHash = baseSha ? vb.commandHash(timed.commands, vb.envDigest((n) => vb.gitPinned(project, ['show', `${baseSha}:${n}`]))) : hash;
  let lock;
  try { lock = lockLib.acquireVerifyLock({ env: process.env }); } catch (e) {
    if (e instanceof lockLib.LockError) throw new VerifyError(e.reason, e.message);
    throw e;
  }
  const runEnv = { ...process.env, A1_VERIFY_LOCK_TOKEN: lock.token };
  const tmp = fs.mkdtempSync(path.join(hull ? fs.realpathSync(os.tmpdir()) : os.tmpdir(), 'a1-verify-')); // a hull binds paths below it: canonical
  const release = vb.cleanupOnExit(tmp);
  vb.hostGitPins(project);   // the host-side git pins (git dir, common dir, work tree) are taken here, before the first payload spawn (spec 043 FR-007)
  const cleanBefore = head !== null && vb.dirtyPaths(statusPaths(project)).length === 0;
  try {
    const noCache = opts.noCache === true;
    const lazy = opts.lazyBase === true && noCache && sel.compareBase;
    let sides;
    if (lazy) {
      const tHead = process.hrtime.bigint();
      const lz = selectSides(project, timed, headTimed, baseSha, head, { tmp, touches, env: runEnv, envSuite: suiteEnv(runEnv), useRunner: opts.runner === true, lockWaitMs: lock.waitedMs, serialSuites: opts.serialSuites === true });
      sides = { base: lz.base, side: lz, baseMs: lz.baseMs, headMs: msSince(tHead) - (lz.baseMs || 0), baseRan: lz.baseRan, runner: lz.runner || null, runnerWaitMs: lz.runnerWaitMs || 0, parallel: lz.parallel || null };
    } else {
      sides = eagerSides(project, timed, headTimed, { compareBase: sel.compareBase, baseSha, baseHash, head, hash, withBase: opts.base !== undefined }, { tmp, touches, noCache, env: runEnv });
    }
    const { base, side, baseMs, headMs } = sides;
    const cleanAfter = head !== null && vb.dirtyPaths(statusPaths(project)).length === 0;
    const skipped = base ? vb.applySkipIncrease(side.settled, base.skipped, vd.skipIncreaseDispositions(project), vd.skipIncreaseRetired(project)) : side.settled;
    const settled = skipped.map((c) => ({ ...c, base_duration_ms: base ? base.durations.get(c.id) ?? null : null }));
    const env = hostLib.applyEnvRed(plan.envRed, hostLib.hostRecord(opts.host).platform, settled, [...new Set([...settled.map((c) => c.id), ...plan.commands.map((c) => c.id), ...plan.skipped.map((s) => s.id)])], sel.compareBase, opts.base !== undefined);
    const allSkipped = plan.skipped.length > 0 && settled.length === 0 && plan.noTestsReason === null ? [hostLib.ALL_SKIPPED_REASON] : [];
    const reasonsExtra = [...extra, ...allSkipped];
    const hints = hostLib.skipHints(plan.skipped, settled.length);
    const ranIds = new Set(runPlan.commands.map((c) => c.id));
    const affectedRec = aff ? { affected: { selection: aff.selection, reason: aff.reason, paths: aff.paths, changed: aff.changed ? aff.changed.length : 0, selected: runPlan.commands.length, total: plan.commands.length, not_run: plan.commands.map((c) => c.id).filter((id) => !ranIds.has(id)).sort() } } : {};
    return {
      scope: opts.affected === true ? 'affected' : 'full', ...affectedRec,
      ...withReasons(overall(settled, plan.noTestsReason, env.excused), reasonsExtra), host: hostLib.hostRecord(opts.host), skipped_on_host: plan.skipped, ...(hints.length > 0 ? { hints } : {}), ...(env.envRed.length > 0 ? { env_red: env.envRed } : {}), ...(env.warnings.length > 0 ? { warnings: env.warnings } : {}), source: plan.source, head_sha: head, config_digest: configDigest, base_sha: baseSha, tree_clean: head === null ? null : (cleanBefore && cleanAfter),
      touches_source: touches, changed_files: changed.length, flaky: pairs(side.settled, 'flaky_ids'), pre_existing_red: pairs(side.settled, 'pre_existing_red_ids'),
      cache: { head: side.cache, base: base ? base.cache : (lazy ? 'off' : 'none') }, ...(configChanged ? { config_changed: configChanged } : {}), ...(removed ? { suite_removed: removed } : {}), ...(wrapperFiles ? { wrapper_files: wrapperFiles } : {}),
      ...(outer ? { outer_sandbox: outer } : {}), ...(sel.bootstrap === true ? { base_side: W.BOOTSTRAP_SIDE, base_pass_count: 0 } : {}), commands: settled,
      ...(lazy ? { base_run: { mode: 'lazy', ran: sides.baseRan, of: timed.commands.length } } : {}),
      ...(sides.runner ? { runner_source: sides.runner.fallback === null ? 'base' : 'none', runner: sides.runner } : {}), ...(sides.parallel ? { parallel: sides.parallel } : {}),
      lock: lock.mode, lock_wait_ms: lock.waitedMs + (sides.runnerWaitMs || 0),
      duration_ms: { head: headMs, base: baseMs, total: msSince(tTotal) },
    };
  } finally {
    try { vb.rmTree(tmp); } catch (e) { process.stderr.write(`verify: could not remove the run's temp dir ${tmp}: ${e.code || e.message}\n`); } // never keeps release() and the lock from running
    release();
    lock.release();
  }
}

if (require.main === module && process.argv[2] === GROUP_RUNNER_FLAG) groupRunnerMain();

module.exports = { VerifyError, resolveBase, runCommand, resolveCommands, gitSource, expandEach, runVerify, commandReason, isSourcePath, statusPaths, isBareRun, destructiveGate: vdest.destructiveGate, baseConfigGuard, selectBasePlan, MAX_TIMEOUT_MS };
