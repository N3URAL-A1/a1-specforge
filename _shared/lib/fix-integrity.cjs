'use strict';

// Spec 060: `fix integrity-check`: which files are in scope, what a lock key stands for, how the two
// compare, which lock and audit file of this host are read, and the refresh that writes them. A check writes
// nothing; a refresh writes the audit line first, then the host lock. A lock key is only ever compared with
// walked keys and other lock keys; it is never joined to a path.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const tty = require('tty');
const { execFileSync } = require('child_process');
const { vaultRootInfo, peekVaultRoot } = require('./io-roots.cjs');
const { envWithoutGitRedirects } = require('./git-env.cjs');
const { acquireLockOrThrow, releaseReservationsLock, LOCK_TIMEOUT_CODE, LOCK_UNSAFE_CODE } = require('./locks.cjs');

const SCOPE_ROLES = Object.freeze(['agents', 'skills']);
const ENTRY_LIMIT = 20000;
const SCOPE_SUFFIX = '.md';
const LEARNING_FILE = '_learning.md';
const MODULES_DIR = 'node_modules';
const HASH_RE = /^([0-9a-f]{16}|[0-9a-f]{64})$/;
const LOCK_SCHEMA = 2;
const LEGACY_LOCK_NAME = 'agents.lock.json';
const AUDIT_ACTIONS = Object.freeze(['refresh', 'refresh-all']);
const AUDIT_AUTHORS = Object.freeze(['owner', 'agent']);
const REASON_MAX = 300;
const TTY_PATH = '/dev/tty';
const ANSWER_MAX_BYTES = 64;
const NOTE_REFRESH = 'one known cause per entry: `a1-tools fix integrity-check --refresh <entry key> --reason "<why>" --phase fix-<bug-slug>`';
const NOTE_REFRESH_ALL = 'the owner runs `a1-tools fix integrity-check --refresh-all --reason "<why>"` in a terminal';
const NO_BASELINE_HINT = 'no baseline for this host: the owner runs `a1-tools fix integrity-check --refresh-all --reason "<why>"` in a terminal';

const isExcluded = (name) => name.startsWith('.') || name === MODULES_DIR || name === LEARNING_FILE;
const sha256Hex = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const isInScope = (name) => name.toLowerCase().endsWith(SCOPE_SUFFIX);

// Reads a regular file without ever blocking on a FIFO that replaced it after the stat.
function readRegularFile(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  try {
    if (!fs.fstatSync(fd).isFile()) throw Object.assign(new Error('not a regular file'), { code: 'A1_NOT_REGULAR' });
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

// One name below a role directory. Nothing in scope is skipped silently: what cannot be judged is unreadable.
function visit(walk, full, key, ancestors) {
  let link;
  let stat;
  try {
    link = fs.lstatSync(full);
    stat = link.isSymbolicLink() ? fs.statSync(full) : link;
  } catch (e) {
    const danglingOtherFile = link && e.code === 'ENOENT' && !isInScope(key);
    if (!danglingOtherFile) walk.unreadable.push(key);
    return;
  }
  if (stat.isDirectory()) {
    walkDirectory(walk, full, key, ancestors);
  } else if (isInScope(key)) {
    try {
      // a FIFO, device or socket makes readRegularFile (or the open before it) throw
      walk.files.set(key, sha256Hex(readRegularFile(full)));
    } catch (_e) {
      walk.unreadable.push(key);
    }
  }
}

// A name that is not UTF-8 decodes to U+FFFD and may collide with another file: never hashed, and reported
// when it could be in scope (an .md name, or a directory or link).
function reportUndecodable(walk, dir, bytes, key) {
  let stat = null;
  try {
    stat = fs.lstatSync(Buffer.concat([Buffer.from(`${dir}${path.sep}`), bytes]));
  } catch (_e) {
    // what cannot even be looked at is reported too
  }
  if (stat === null || !stat.isFile() || isInScope(key)) walk.unreadable.push(key);
}

// Loop guard: only a directory that is its own ancestor is skipped, so a second link to an already walked
// directory shows up under its own key.
function walkDirectory(walk, dir, key, ancestors) {
  let real;
  let names;
  try {
    real = fs.realpathSync(dir);
    if (ancestors.includes(real)) return;
    names = fs.readdirSync(dir, { encoding: 'buffer' })
      .map((bytes) => ({ bytes, name: bytes.toString('utf8') }))
      .filter(({ name }) => !isExcluded(name))
      .sort((a, b) => (a.name < b.name ? -1 : Number(a.name > b.name)));
  } catch (e) {
    // a role directory that does not exist holds no files; anything else is reported
    if (!(ancestors.length === 0 && e.code === 'ENOENT')) walk.unreadable.push(key);
    return;
  }
  for (const { bytes, name } of names) {
    if (walk.exceeded) return;
    if (walk.entries >= walk.limit) {
      walk.exceeded = true;
      return;
    }
    walk.entries += 1;
    if (Buffer.from(name, 'utf8').equals(bytes)) visit(walk, path.join(dir, name), `${key}/${name}`, [...ancestors, real]);
    else reportUndecodable(walk, dir, bytes, `${key}/${name}`);
  }
}

/**
 * Every `.md` file below the two directories, links followed. Exclusions apply below the directories only.
 * @returns {{files: Map<string, string>, unreadable: string[]}} entry key -> sha256 of the bytes
 */
function walkScope({ agentsDir, skillsDir, limit = ENTRY_LIMIT }) {
  const files = new Map();
  const unreadable = [];
  const dirs = [agentsDir, skillsDir];
  SCOPE_ROLES.forEach((role, i) => {
    const walk = { files, unreadable, limit, entries: 0, exceeded: false };
    walkDirectory(walk, dirs[i], role, []);
    if (walk.exceeded) unreadable.push(role);
  });
  return { files, unreadable: [...unreadable].sort() };
}

/**
 * A legacy key without `/` stands for `agents/<key>` when that file is in scope, else for `skills/<key>`.
 * @returns {Map<string, string>} a new map keyed by entry keys
 */
function resolveLegacyKeys(hashes, scope) {
  const inScope = (key) => scope.files.has(key) || scope.unreadable.includes(key);
  return new Map([...hashes].map(([key, hash]) => {
    if (key.includes('/')) return [key, hash];
    const agent = `agents/${key}`;
    return [inScope(agent) ? agent : `skills/${key}`, hash];
  }));
}

/**
 * @param {Object} input
 * @param {{files: Map<string, string>, unreadable: string[]}} input.scope result of walkScope
 * @param {{path: string, schema: number, generated_at: ?string, hashes: Map<string, string>}} input.lock
 * @returns the full result of a check
 */
function compare({ scope, lock, host, agentRefreshes = [] }) {
  const entries = lock.schema === 1 ? resolveLegacyKeys(lock.hashes, scope) : lock.hashes;
  const mismatches = [];
  const added = [];
  for (const [file, digest] of scope.files) {
    const expected = entries.get(file);
    if (expected === undefined) added.push(file);
    // 16 hex (legacy) is compared with the same prefix, 64 hex with the whole digest
    else if (digest.slice(0, expected.length) !== expected) mismatches.push({ file, expected, actual: digest.slice(0, expected.length) });
  }
  const unreadable = new Set(scope.unreadable);
  const removed = [...entries.keys()].filter((key) => !scope.files.has(key) && !unreadable.has(key));
  const drift = mismatches.length + added.length + removed.length + scope.unreadable.length > 0;
  return checkResult({
    status: drift ? 'mismatch' : 'ok',
    host,
    lock_path: lock.path,
    lock_schema: lock.schema,
    lock_generated_at: lock.generated_at ?? null,
    files_checked: scope.files.size,
    mismatches: mismatches.sort((a, b) => (a.file < b.file ? -1 : 1)),
    added: added.sort(),
    removed: removed.sort(),
    unreadable: [...scope.unreadable].sort(),
    agent_refreshes: [...agentRefreshes],
  }, drift ? { hint: lock.schema === 1 ? `this lock is the legacy one: ${NOTE_REFRESH_ALL}` : NOTE_REFRESH } : {});
}

// The fixed field set of a result (FR-009); `extra` is `hint` or `reason` when the status is not ok.
function checkResult(fields, extra = {}) {
  return {
    status: fields.status,
    host: fields.host,
    lock_path: fields.lock_path,
    lock_schema: fields.lock_schema ?? null,
    lock_generated_at: fields.lock_generated_at ?? null,
    files_checked: fields.files_checked ?? 0,
    mismatches: fields.mismatches ?? [],
    added: fields.added ?? [],
    removed: fields.removed ?? [],
    unreadable: fields.unreadable ?? [],
    agent_refreshes: fields.agent_refreshes ?? [],
    ...extra,
  };
}

// ---------- host id, lock and audit file ----------

const hostId = (hostname) => String(hostname).toLowerCase().split('.')[0].replace(/[^a-z0-9-]/g, '-');

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Control, format and line separator characters never reach a human-facing line as they are.
const oneLine = (text) => String(text).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => `<U+${c.codePointAt(0).toString(16).padStart(4, '0')}>`);

// The same allowlist as the owner listings: anything it would not show as it is comes out as \u{hex}.
const visible = (value) => require('./intent-approve.cjs').terminalSafe(value);
const quoted = (value) => `"${visible(value).replace(/"/g, '\\"')}"`;

// Result JSON without raw DEL, C1, format or line separator characters; parsing gives the same values.
const escapeUnit = (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`;
const printedJson = (result) => `${JSON.stringify(result, null, 2)
  .replace(/[\x7f-\x9f\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => c.split('').map(escapeUnit).join(''))}\n`;

function parseLock(file, bytes) {
  let doc;
  try {
    doc = JSON.parse(bytes.toString('utf8'));
  } catch (e) {
    return { path: file, reason: `invalid_json: ${oneLine(e.message)}` };
  }
  if (!isPlainObject(doc)) return { path: file, reason: 'hashes_missing' };
  // anything but no schema, 1 or 2 is a lock this version cannot judge
  if (doc.schema !== undefined && doc.schema !== 1 && doc.schema !== LOCK_SCHEMA) return { path: file, reason: 'schema_unsupported' };
  if (!isPlainObject(doc.hashes)) return { path: file, reason: 'hashes_missing' };
  const hashes = new Map(Object.entries(doc.hashes));
  if (![...hashes.values()].every((h) => typeof h === 'string' && HASH_RE.test(h))) return { path: file, reason: 'hash_invalid' };
  const generatedAt = typeof doc.generated_at === 'string' ? doc.generated_at : null;
  return { path: file, schema: doc.schema === LOCK_SCHEMA ? LOCK_SCHEMA : 1, generated_at: generatedAt, hashes };
}

// null: the file does not exist. Anything that exists but cannot be read is unusable, never absent.
function readLock(file) {
  try {
    fs.lstatSync(file);
  } catch (e) {
    return e.code === 'ENOENT' ? null : { path: file, reason: `unreadable: ${e.code}` };
  }
  try {
    return parseLock(file, readRegularFile(file));
  } catch (e) {
    return { path: file, reason: `unreadable: ${e.code || oneLine(e.message)}` };
  }
}

// What a check shows of one agent refresh (FR-020).
const openRefresh = (line) => ({
  id: line.id ?? null,
  ts: line.ts ?? null,
  file: line.changes?.[0]?.file ?? null,
  scope: line.scope ?? null,
  reason: line.reason ?? null,
});

function parseAuditLine(text) {
  try {
    const line = JSON.parse(text);
    return isPlainObject(line) && AUDIT_ACTIONS.includes(line.action) && AUDIT_AUTHORS.includes(line.by) ? line : null;
  } catch (_e) {
    return null; // the caller reports the file as unusable
  }
}

/**
 * Reads the audit file backwards up to the owner's last `refresh-all` line, which acknowledges what is older.
 * With `acknowledged` the older lines are read too; they are not validated any more, so a bad one is skipped.
 * @returns {{unusable: boolean, refreshes: Object[]}} the agent refreshes, oldest first
 */
function readAudit(file, { acknowledged = false } = {}) {
  const unusable = { unusable: true, empty: false, refreshes: [] };
  let text;
  try {
    if (!fs.lstatSync(file).isFile()) return unusable;
    text = readRegularFile(file).toString('utf8');
  } catch (e) {
    return e.code === 'ENOENT' ? { unusable: false, empty: true, refreshes: [] } : unusable;
  }
  const refreshes = [];
  let older = false;
  for (const raw of text.split('\n').reverse()) {
    if (raw.trim() === '') continue;
    const line = parseAuditLine(raw);
    if (line === null || (line.action === 'refresh-all' && line.by !== 'owner')) {
      if (older) continue;
      return unusable;
    }
    if (line.action === 'refresh-all') {
      if (!acknowledged) break;
      older = true;
    } else if (line.by === 'agent') refreshes.push(openRefresh(line));
  }
  return { unusable: false, empty: text.trim() === '', refreshes: refreshes.reverse() };
}

// Every write of a schema-2 host lock follows its audit line, so one without any line has lost its history.
const auditLost = (hostLock, audit) => hostLock?.schema === LOCK_SCHEMA && audit.empty;

// The repo-local store of the main checkout (parent of the git common dir), or null when git names no such
// directory: a submodule or a bare repository keeps the store of the current checkout.
function mainCheckoutStore() {
  try {
    const options = { env: envWithoutGitRedirects(), stdio: ['ignore', 'pipe', 'ignore'] };
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], options).toString().trim();
    return path.basename(common) === '.git' ? path.join(path.dirname(common), '.a1', 'learnings') : null;
  } catch (_e) {
    return null;
  }
}

/** Where the locks and audit files are. Without A1_VAULT_ROOT all worktrees of a repo share one baseline. */
function lockStoreDir() {
  const { root, source } = vaultRootInfo();
  const base = source === 'repo-local' ? mainCheckoutStore() ?? root : root;
  return path.join(base, 'pattern', 'a1-learnings', '_canonical');
}

// The same place for a read that creates nothing; null when there is no store at all.
function peekStoreDir() {
  const peek = peekVaultRoot();
  if (peek === null) return null;
  const base = peek.source === 'repo-local' ? mainCheckoutStore() ?? peek.root : peek.root;
  return path.join(base, 'pattern', 'a1-learnings', '_canonical');
}

/**
 * Every agent refresh of one run in the audit file of this host, acknowledged ones too (FR-021). Read-only.
 * @returns {{unusable: boolean, refreshes: Object[]}}
 */
function refreshesOfRun(scope) {
  const dir = peekStoreDir();
  if (dir === null) return { unusable: false, refreshes: [] };
  const audit = readAudit(path.join(dir, `agents.lock.${hostId(os.hostname())}.audit.jsonl`), { acknowledged: true });
  return { unusable: audit.unusable, refreshes: audit.refreshes.filter((r) => r.scope === scope) };
}

// Host id and the paths of the files of this host. Without a learning store vaultRootInfo() ends the process;
// that is not caught here.
function storeOfHost(deps) {
  const host = hostId((deps.hostname || os.hostname)());
  const dir = lockStoreDir();
  return {
    host,
    hostLockPath: path.join(dir, `agents.lock.${host}.json`),
    legacyLockPath: path.join(dir, LEGACY_LOCK_NAME),
    auditPath: path.join(dir, `agents.lock.${host}.audit.jsonl`),
  };
}

const defaultDir = (role) => path.join(os.homedir(), '.claude', role);
const effectiveDirs = ({ agentsDir, skillsDir }) => ({
  agents: path.resolve(agentsDir || defaultDir('agents')),
  skills: path.resolve(skillsDir || defaultDir('skills')),
});
const walkDirs = (dirs) => {
  const { agents, skills } = effectiveDirs(dirs);
  return walkScope({ agentsDir: agents, skillsDir: skills });
};

// `{scope_dirs}` when another directory than the default is checked, so that it never goes unnoticed.
function scopeNote(dirs) {
  const used = effectiveDirs(dirs);
  const isDefault = SCOPE_ROLES.every((role) => used[role] === path.resolve(defaultDir(role)));
  return isDefault ? {} : { scope_dirs: used };
}

/** The library entry: never ends the process on drift, no baseline or an unusable lock. */
const runIntegrityCheck = ({ agentsDir, skillsDir, deps = {} } = {}) => ({
  ...checkHost({ agentsDir, skillsDir, deps }),
  ...scopeNote({ agentsDir, skillsDir }),
});

function checkHost({ agentsDir, skillsDir, deps }) {
  const { host, hostLockPath, legacyLockPath, auditPath } = storeOfHost(deps);
  const lock = readLock(hostLockPath) ?? readLock(legacyLockPath);
  const audit = readAudit(auditPath);
  const lost = auditLost(lock?.path === hostLockPath ? lock : null, audit);
  const lockReason = lock?.reason ?? (audit.unusable || lost ? 'audit_unusable' : null);
  if (lockReason !== null) {
    const fields = { status: 'lock_unusable', host, lock_path: lock?.path ?? hostLockPath, lock_schema: lock?.schema, lock_generated_at: lock?.generated_at, agent_refreshes: audit.refreshes };
    return checkResult(fields, { reason: lockReason });
  }
  const scope = walkDirs({ agentsDir, skillsDir });
  if (lock === null) {
    const fields = { status: 'no_baseline', host, lock_path: hostLockPath, files_checked: scope.files.size, unreadable: scope.unreadable, agent_refreshes: audit.refreshes };
    return checkResult(fields, { hint: NO_BASELINE_HINT });
  }
  return compare({ scope, lock, host, agentRefreshes: audit.refreshes });
}

// ---------- refresh: arguments ----------

const VALUE_FLAGS = Object.freeze(['refresh', 'reason', 'agents-dir', 'skills-dir', 'fix-id']);
const SWITCH_FLAGS = Object.freeze(['refresh-all']);

const isRefreshCall = (args) => args.some((a) => /^--refresh(-all)?(=|$)/.test(a));

// The raw argument list, because parseFlags keeps the last of a repeated flag and ignores the unknown one.
// -> {flags: Map} or null on anything that is not exactly one known flag each.
function parseRefreshArgs(args) {
  const flags = new Map();
  for (let i = 0; i < args.length; i += 1) {
    const match = /^--([a-z-]+)(?:=([\s\S]*))?$/.exec(args[i]);
    if (match === null) return null;
    const [, name, inline] = match;
    if (flags.has(name)) return null;
    if (SWITCH_FLAGS.includes(name) && inline === undefined) {
      flags.set(name, true);
      continue;
    }
    if (!VALUE_FLAGS.includes(name)) return null;
    // a missing value is kept as null and refused by the flag that needs one
    const next = args[i + 1];
    const takesNext = inline === undefined && next !== undefined && !next.startsWith('--');
    flags.set(name, inline ?? (takesNext ? next : null));
    if (takesNext) i += 1;
  }
  const forms = Number(flags.has('refresh')) + Number(flags.has('refresh-all'));
  if (forms !== 1 || flags.has('fix-id') || flags.get('refresh') === null) return null;
  return dirFlagsValid(args) ? { flags } : null;
}

// A directory flag without a value would silently check, and record, the default directory.
const dirFlagsValid = (args) => args.every((arg, i) => {
  if (arg === '--agents-dir' || arg === '--skills-dir') return Boolean(args[i + 1]) && !args[i + 1].startsWith('--');
  return arg !== '--agents-dir=' && arg !== '--skills-dir=';
});

// the backslash is left out of the comparison: the allowlist doubles it
function isReason(text) {
  if (typeof text !== 'string' || text.length === 0 || [...text].length > REASON_MAX) return false;
  const bare = text.split('\\').join('');
  return visible(bare) === bare;
}

// ---------- refresh: who calls, what is refused, what is written ----------

// null when this call may act as the owner, else why not. Fails closed: any error means "agent".
function ownerRefusal(deps) {
  try {
    const isTty = deps.isTty || (() => tty.isatty(0) && tty.isatty(1));
    if (!isTty()) return 'owner_terminal_required';
    const context = deps.contextRefusal || (() => require('./xprov-approve.cjs').claudeContextRefusal(process.env));
    return context() === null ? null : 'claude_code_context';
  } catch (_e) {
    return 'claude_code_context';
  }
}

const refused = (host, reason, hint) => ({
  code: 2,
  result: { status: 'refresh_refused', reason, host, ...(hint ? { hint } : {}) },
});

// Append-only, never through a planted link; one write call, on a line of its own.
function appendAuditLine(file, line) {
  const { O_RDWR, O_APPEND, O_CREAT, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  const fd = fs.openSync(file, O_RDWR | O_APPEND | O_CREAT | O_NOFOLLOW | O_NONBLOCK, 0o644);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new Error('the audit path is not a regular file');
    const last = Buffer.alloc(1);
    const open = stat.size > 0 && fs.readSync(fd, last, 0, 1, stat.size - 1) === 1 && last[0] !== 0x0a;
    const bytes = Buffer.from(`${open ? '\n' : ''}${JSON.stringify(line)}\n`, 'utf8');
    if (fs.writeSync(fd, bytes) !== bytes.length) throw new Error('short write on the audit file');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

// Temporary file and rename. The name is random and opened exclusively, so a planted link is never followed.
function writeLockFile(file, doc) {
  const tmp = `${file}.tmp.${crypto.randomBytes(8).toString('hex')}`;
  fs.writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  fs.renameSync(tmp, file);
}

const lockDocument = ({ host, hashes, generatedAt, now }) => ({
  schema: LOCK_SCHEMA,
  host,
  generated_at: generatedAt ?? now,
  updated_at: now,
  hashes: Object.fromEntries(hashes),
});

// The audit line always precedes the lock: a crash over-reports, it never hides a change.
function record(ctx, { action, changes, hashes, generatedAt }) {
  const id = `r-${crypto.randomBytes(6).toString('hex')}`;
  const now = new Date().toISOString();
  const line = { id, ts: now, host: ctx.host, by: ctx.by, action, scope: ctx.scope, reason: ctx.reason, changes, ...scopeNote(ctx.dirs) };
  try {
    (ctx.deps.appendAudit || appendAuditLine)(ctx.auditPath, line);
  } catch (_e) {
    return { reason: 'audit_write_failed' };
  }
  try {
    (ctx.deps.writeLock || writeLockFile)(ctx.hostLockPath, lockDocument({ host: ctx.host, hashes, generatedAt, now }));
  } catch (_e) {
    return { reason: 'lock_write_failed' };
  }
  return { id };
}

// Runs fn while holding the exclusive lock of the host lock file. -> fn's value, or a refusal.
function withHostLock(ctx, fn) {
  let held;
  try {
    held = acquireLockOrThrow(ctx.hostLockPath);
  } catch (e) {
    if (e.code === LOCK_TIMEOUT_CODE) return refused(ctx.host, 'lock_busy');
    if (e.code === LOCK_UNSAFE_CODE) return refused(ctx.host, 'lock_unsafe');
    throw e;
  }
  try {
    return fn();
  } finally {
    releaseReservationsLock(held);
  }
}

// ---------- the message about a refresh ----------

const shortHash = (hash) => (hash === null ? 'none' : hash.slice(0, 12));

// What a mass approval did, as counts: its entries stay in the JSON.
function massCounts(changes) {
  const added = changes.filter((c) => c.old === null).length;
  const removed = changes.filter((c) => c.new === null).length;
  return changes.length === 0 ? 'no change' : `${changes.length - added - removed} changed, ${added} added, ${removed} removed`;
}

// One line; every value from disk or from the command line is escaped.
function refreshMessage(ctx, id, action, changes) {
  const what = action === 'refresh-all'
    ? `refresh-all: ${massCounts(changes)} lock=${visible(ctx.hostLockPath)}`
    : changes.map((c) => `file=${quoted(c.file)} old=${shortHash(c.old)} new=${shortHash(c.new)}`).join(' ');
  return `[lock-refresh:${id}] host=${ctx.host} scope=${visible(ctx.scope ?? 'none')} ${what} reason=${quoted(ctx.reason)}`;
}

// Who the run has to tell. Nothing is sent here; a probe that fails means the final report.
function notifyRoute(deps) {
  try {
    const probe = deps.probe || (() => require('./owner-route.cjs').probe(process.env));
    return probe().route === 'oskar' ? 'oskar' : 'report';
  } catch (_e) {
    return 'report';
  }
}

// After a recorded refresh: the full check, what changed, and exit 3 (never 0 or 1). A mass approval also
// prints its line (`note`), because its JSON is long.
function recorded(ctx, { id, action, changes }) {
  const result = runIntegrityCheck({ ...ctx.dirs, deps: ctx.deps });
  const refreshed = changes.map(({ file, old, new: next }) => ({ id, file, old, new: next }));
  const notify = { route: notifyRoute(ctx.deps), message: refreshMessage(ctx, id, action, changes) };
  return { code: 3, result: { ...result, refreshed, notify }, ...(action === 'refresh-all' ? { note: notify.message } : {}) };
}

// ---------- refresh of one entry ----------

const keyRefusal = (key) => ((key.includes('..') || !SCOPE_ROLES.some((role) => key.startsWith(`${role}/`))) ? 'key_invalid' : null);

// Why the host state does not allow a single refresh: {reason, hint} or the usable lock.
function singleRefreshState(ctx) {
  const lock = readLock(ctx.hostLockPath);
  if (lock === null) return { reason: 'no_host_lock', hint: NOTE_REFRESH_ALL };
  if (lock.reason !== undefined) return { reason: lock.reason };
  // the first baseline is the owner's: a host lock without schema 2 is none
  if (lock.schema !== LOCK_SCHEMA) return { reason: 'no_host_lock', hint: NOTE_REFRESH_ALL };
  const audit = readAudit(ctx.auditPath);
  return audit.unusable || auditLost(lock, audit) ? { reason: 'audit_unusable' } : { lock };
}

// A key that lies on or below an unreadable path cannot be judged, so it is never taken as deleted.
const isUnreadable = (scope, key) => scope.unreadable.some((u) => u === key || key.startsWith(`${u}/`));

// Inside the exclusive lock: read, hash, audit, write. -> {changes: []} when the entry already matches.
function refreshUnderLock(ctx, key) {
  const state = singleRefreshState(ctx);
  if (state.reason) return refused(ctx.host, state.reason, state.hint);
  const scope = walkDirs(ctx.dirs);
  if (isUnreadable(scope, key)) return refused(ctx.host, 'entry_unreadable');
  const { hashes, generated_at: generatedAt } = state.lock;
  const old = hashes.get(key) ?? null;
  const next = scope.files.get(key) ?? null;
  if (old === null && next === null) return refused(ctx.host, 'unknown_key');
  if (old !== null && next !== null && next.startsWith(old)) return { changes: [] };
  const entries = [...hashes].filter(([k]) => next !== null || k !== key);
  const updated = new Map(next === null ? entries : [...entries, [key, next]]);
  const changes = [{ file: key, old, new: next }];
  const written = record(ctx, { action: 'refresh', changes, hashes: updated, generatedAt });
  return written.reason ? refused(ctx.host, written.reason) : { id: written.id, changes };
}

function refreshOne(ctx, key) {
  if (ctx.by === 'agent' && ctx.scope === null) return refused(ctx.host, 'phase_required');
  const bad = keyRefusal(key);
  if (bad) return refused(ctx.host, bad);
  // before the exclusive lock, which would create the directory
  const early = singleRefreshState(ctx);
  if (early.reason) return refused(ctx.host, early.reason, early.hint);
  const outcome = withHostLock(ctx, () => refreshUnderLock(ctx, key));
  if (outcome.result) return outcome;
  if (outcome.changes.length > 0) return recorded(ctx, { id: outcome.id, action: 'refresh', changes: outcome.changes });
  const result = runIntegrityCheck({ ...ctx.dirs, deps: ctx.deps });
  return { code: exitCodeFor(result), result: { ...result, refreshed: [] } };
}

// ---------- the owner's mass approval ----------

// What the listing is built from. The fingerprint is taken first, so a change while reading is noticed too.
function takeSnapshot(ctx) {
  const bytesOf = (file) => {
    try {
      fs.lstatSync(file);
    } catch (e) {
      return e.code === 'ENOENT' ? null : `!${e.code}`;
    }
    try {
      return readRegularFile(file).toString('base64');
    } catch (e) {
      return `!${e.code || 'error'}`;
    }
  };
  const scope = walkDirs(ctx.dirs);
  const fingerprint = JSON.stringify([[...scope.files], scope.unreadable, bytesOf(ctx.hostLockPath), bytesOf(ctx.auditPath)]);
  return { fingerprint, scope, lock: readLock(ctx.hostLockPath), audit: readAudit(ctx.auditPath) };
}

// Every entry the new host lock changes, adds or drops. A missing or unusable lock counts as empty.
function massChanges(lock, scope) {
  const usable = lock !== null && lock.reason === undefined;
  const old = !usable ? new Map() : lock.schema === 1 ? resolveLegacyKeys(lock.hashes, scope) : lock.hashes;
  return [...new Set([...old.keys(), ...scope.files.keys()])].sort().flatMap((file) => {
    const before = old.get(file) ?? null;
    const after = scope.files.get(file) ?? null;
    return before !== null && after !== null && after.startsWith(before) ? [] : [{ file, old: before, new: after }];
  });
}

// Where a write really lands: links in the directory resolved; a store that does not exist yet stays as named.
function resolvedPath(file) {
  try {
    return path.join(fs.realpathSync(path.dirname(file)), path.basename(file));
  } catch (_e) {
    return path.resolve(file);
  }
}

// What the owner reads before the question. Names and reasons come from disk, so every value is escaped.
function listingText(ctx, { lock, audit }, changes) {
  const { terminalSafe } = require('./intent-approve.cjs');
  const open = audit.refreshes.map((r) => `  ${[r.id, r.ts, r.file].map(terminalSafe).join(' ')} scope=${terminalSafe(r.scope)} reason=${terminalSafe(r.reason)}`);
  return [
    `fix integrity-check --refresh-all on host ${ctx.host}`,
    `reason: ${terminalSafe(ctx.reason)}`,
    `host lock: ${terminalSafe(resolvedPath(ctx.hostLockPath))}`,
    `audit file: ${terminalSafe(resolvedPath(ctx.auditPath))}`,
    ...Object.entries(scopeNote(ctx.dirs).scope_dirs ?? {}).map(([role, dir]) => `not the default ${role} directory: ${terminalSafe(dir)}`),
    ...(auditLost(lock, audit) ? ['the audit file is missing or empty: earlier refreshes cannot be shown'] : []),
    ...(lock?.reason ? [`the host lock is unusable (${terminalSafe(lock.reason)}) and is replaced`] : []),
    ...(audit.unusable ? ['the audit file is unusable: its lines are acknowledged unread'] : []),
    `${changes.length} change(s), key: old -> new`,
    ...changes.map((c) => `  ${terminalSafe(c.file)}: ${c.old ?? 'none'} -> ${c.new ?? 'none'}`),
    `${open.length} unacknowledged agent refresh(es)`,
    ...open,
    '',
  ].join('\n');
}

// Discards what was typed or pasted before the prompt, with or without Enter: raw mode makes a partial line
// readable. A second, non-blocking descriptor; reads until EAGAIN.
function drainTty() {
  const fd = fs.openSync(TTY_PATH, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  const stream = new tty.ReadStream(fd);
  const buf = Buffer.alloc(ANSWER_MAX_BYTES);
  try {
    stream.setRawMode(true);
    while (fs.readSync(fd, buf, 0, buf.length, null) > 0);
  } catch (e) {
    if (e.code !== 'EAGAIN' && e.code !== 'EWOULDBLOCK') throw e;
  } finally {
    stream.setRawMode(false);
    stream.destroy(); // closes fd
  }
}

// One line from the terminal, blocking.
function readTtyLine(fd) {
  const buf = Buffer.alloc(ANSWER_MAX_BYTES);
  let got = 0;
  let n = 1;
  while (got < ANSWER_MAX_BYTES && n > 0 && !buf.subarray(0, got).includes(0x0a)) {
    n = fs.readSync(fd, buf, got, ANSWER_MAX_BYTES - got, null);
    got += n;
  }
  return buf.subarray(0, got).toString('utf8').split('\n')[0].trim();
}

function confirmOnTty(listing) {
  const fd = fs.openSync(TTY_PATH, 'r+');
  try {
    fs.writeFileSync(fd, listing);
    drainTty();
    fs.writeFileSync(fd, 'Replace the host lock? Type yes: ');
    return readTtyLine(fd) === 'yes';
  } finally {
    fs.closeSync(fd);
  }
}

// Inside the exclusive lock: nothing the owner saw may have changed since the listing.
function writeAllUnderLock(ctx, seen, changes) {
  if (takeSnapshot(ctx).fingerprint !== seen.fingerprint) return refused(ctx.host, 'changed_since_listing');
  const generatedAt = seen.lock?.generated_at ?? null;
  const written = record(ctx, { action: 'refresh-all', changes, hashes: seen.scope.files, generatedAt });
  return written.reason ? refused(ctx.host, written.reason) : { id: written.id };
}

// Listing and question run outside the exclusive lock, so a waiting owner blocks nobody.
function refreshAll(ctx) {
  const seen = takeSnapshot(ctx);
  // every schema this version cannot judge; a malformed lock is replaced
  if (seen.lock?.reason === 'schema_unsupported') return refused(ctx.host, 'schema_unsupported');
  if (seen.scope.unreadable.length > 0) return refused(ctx.host, 'entry_unreadable');
  const changes = massChanges(seen.lock, seen.scope);
  let yes;
  try {
    yes = (ctx.deps.confirm || confirmOnTty)(listingText(ctx, seen, changes));
  } catch (_e) {
    return refused(ctx.host, 'tty_unusable');
  }
  if (!yes) return refused(ctx.host, 'not_confirmed');
  const outcome = withHostLock(ctx, () => writeAllUnderLock(ctx, seen, changes));
  return outcome.result ? outcome : recorded(ctx, { id: outcome.id, action: 'refresh-all', changes });
}

const runScope = (deps) => (deps.scope || (() => require('./gate-log.cjs').currentScope()))();

/**
 * `--refresh <key>` and `--refresh-all`. `deps` is for library cases only: no flag or variable sets one.
 * @returns {{code: number, result: Object}}
 */
function runRefresh({ args, deps = {} }) {
  const host = hostId((deps.hostname || os.hostname)());
  const parsed = parseRefreshArgs(args);
  if (parsed === null) return refused(host, 'arguments_invalid');
  const { flags } = parsed;
  if (!isReason(flags.get('reason'))) return refused(host, 'reason_invalid', `--reason needs one line of 1 to ${REASON_MAX} characters`);
  const notOwner = ownerRefusal(deps);
  if (flags.has('refresh-all') && notOwner !== null) return refused(host, notOwner);
  const dirs = { agentsDir: flags.get('agents-dir'), skillsDir: flags.get('skills-dir') };
  const ctx = {
    ...storeOfHost(deps),
    deps,
    dirs,
    reason: flags.get('reason'),
    scope: runScope(deps),
    by: notOwner === null ? 'owner' : 'agent',
  };
  const outcome = flags.has('refresh-all') ? refreshAll(ctx) : refreshOne(ctx, flags.get('refresh'));
  return { ...outcome, result: { ...outcome.result, ...scopeNote(dirs) } };
}

// The one stderr line of a check that does not pass.
function summaryLine(result) {
  const detail = result.status === 'mismatch'
    ? `${result.mismatches.length} changed, ${result.added.length} added, ${result.removed.length} removed, ${result.unreadable.length} unreadable`
    : oneLine(result.reason ?? result.hint ?? '');
  return `fix integrity-check: ${result.status}: ${detail}`;
}

// The stderr lines of a result: why it does not pass, and how many refreshes the owner has not seen.
function stderrNotes(result) {
  const open = result.agent_refreshes?.length ?? 0;
  const lines = [
    ...(result.status === 'ok' ? [] : [summaryLine(result)]),
    ...(result.scope_dirs ? [`fix integrity-check scope: not the default directories: agents=${oneLine(result.scope_dirs.agents)} skills=${oneLine(result.scope_dirs.skills)}`] : []),
    ...(open === 0 ? [] : [`fix integrity-check: ${open} unacknowledged agent refresh(es), listed in agent_refreshes`]),
  ];
  return lines.map((line) => `${line}\n`).join('');
}

// Exit codes of a check: 0 ok, 1 drift or no baseline, 2 everything else (fail closed).
function exitCodeFor(result) {
  if (result.status === 'ok') return 0;
  return result.status === 'mismatch' || result.status === 'no_baseline' ? 1 : 2;
}

module.exports = { walkScope, resolveLegacyKeys, compare, exitCodeFor, runIntegrityCheck, runRefresh, isRefreshCall, dirFlagsValid, printedJson, lockStoreDir, stderrNotes, refreshesOfRun };
