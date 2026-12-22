'use strict';

// Spec 060: `fix integrity-check`: which files are in scope, what a lock key stands for, how the two
// compare, and which lock and audit file of this host are read. A check writes nothing. A lock key is only
// ever compared with walked keys and other lock keys; it is never joined to a path.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { vaultRoot } = require('./io-roots.cjs');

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
const NO_BASELINE_HINT = 'no baseline for this host: the owner runs `a1-tools fix integrity-check --refresh-all --reason "<why>"` in a terminal';

const isExcluded = (name) => name.startsWith('.') || name === MODULES_DIR || name === LEARNING_FILE;
const sha256Hex = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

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
    const danglingOtherFile = link && e.code === 'ENOENT' && !key.endsWith(SCOPE_SUFFIX);
    if (!danglingOtherFile) walk.unreadable.push(key);
    return;
  }
  if (stat.isDirectory()) {
    walkDirectory(walk, full, key, ancestors);
  } else if (stat.isFile() && key.endsWith(SCOPE_SUFFIX)) {
    try {
      walk.files.set(key, sha256Hex(readRegularFile(full)));
    } catch (_e) {
      walk.unreadable.push(key);
    }
  }
}

// Loop guard: only a directory that is its own ancestor is skipped, so a second link to an already walked
// directory shows up under its own key.
function walkDirectory(walk, dir, key, ancestors) {
  let real;
  let names;
  try {
    real = fs.realpathSync(dir);
    if (ancestors.includes(real)) return;
    names = fs.readdirSync(dir).filter((name) => !isExcluded(name)).sort();
  } catch (e) {
    // a role directory that does not exist holds no files; anything else is reported
    if (!(ancestors.length === 0 && e.code === 'ENOENT')) walk.unreadable.push(key);
    return;
  }
  for (const name of names) {
    if (walk.exceeded) return;
    if (walk.entries >= walk.limit) {
      walk.exceeded = true;
      return;
    }
    walk.entries += 1;
    visit(walk, path.join(dir, name), `${key}/${name}`, [...ancestors, real]);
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
  });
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

// Control characters and Unicode line separators never reach a human-facing line as they are.
const UNPRINTABLE_RE = new RegExp('[\\x00-\\x1f\\x7f-\\x9f' + String.fromCharCode(0x2028, 0x2029) + ']', 'g');
const oneLine = (text) => String(text).replace(UNPRINTABLE_RE, (c) => `<U+${c.charCodeAt(0).toString(16).padStart(4, '0')}>`);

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
 * @returns {{unusable: boolean, refreshes: Object[]}} the agent refreshes after that line, oldest first
 */
function readAudit(file) {
  const unusable = { unusable: true, refreshes: [] };
  let text;
  try {
    if (!fs.lstatSync(file).isFile()) return unusable;
    text = readRegularFile(file).toString('utf8');
  } catch (e) {
    return e.code === 'ENOENT' ? { unusable: false, refreshes: [] } : unusable;
  }
  const refreshes = [];
  for (const raw of text.split('\n').reverse()) {
    if (raw.trim() === '') continue;
    const line = parseAuditLine(raw);
    if (line === null || (line.action === 'refresh-all' && line.by !== 'owner')) return unusable;
    if (line.action === 'refresh-all') break;
    if (line.by === 'agent') refreshes.push(line);
  }
  return { unusable: false, refreshes: refreshes.reverse() };
}

/**
 * The library entry: never ends the process on drift, no baseline or an unusable lock. Without a
 * learning-store root, vaultRoot() does end it, and that is not caught here.
 */
function runIntegrityCheck({ agentsDir, skillsDir, deps = {} } = {}) {
  const host = hostId((deps.hostname || os.hostname)());
  const dir = path.join(vaultRoot(), 'pattern', 'a1-learnings', '_canonical');
  const hostLockPath = path.join(dir, `agents.lock.${host}.json`);
  const lock = readLock(hostLockPath) ?? readLock(path.join(dir, LEGACY_LOCK_NAME));
  const audit = readAudit(path.join(dir, `agents.lock.${host}.audit.jsonl`));
  const lockReason = lock?.reason ?? (audit.unusable ? 'audit_unusable' : null);
  if (lockReason !== null) {
    const fields = { status: 'lock_unusable', host, lock_path: lock?.path ?? hostLockPath, lock_schema: lock?.schema, lock_generated_at: lock?.generated_at };
    return checkResult(fields, { reason: lockReason });
  }
  const scope = walkScope({
    agentsDir: agentsDir || path.join(os.homedir(), '.claude', 'agents'),
    skillsDir: skillsDir || path.join(os.homedir(), '.claude', 'skills'),
  });
  if (lock === null) {
    const fields = { status: 'no_baseline', host, lock_path: hostLockPath, files_checked: scope.files.size, unreadable: scope.unreadable, agent_refreshes: audit.refreshes };
    return checkResult(fields, { hint: NO_BASELINE_HINT });
  }
  return compare({ scope, lock, host, agentRefreshes: audit.refreshes });
}

// The one stderr line of a check that does not pass.
function summaryLine(result) {
  const detail = result.status === 'mismatch'
    ? `${result.mismatches.length} changed, ${result.added.length} added, ${result.removed.length} removed, ${result.unreadable.length} unreadable`
    : oneLine(result.reason ?? result.hint ?? '');
  return `fix integrity-check: ${result.status}: ${detail}`;
}

// Exit codes of a check: 0 ok, 1 drift or no baseline, 2 everything else (fail closed).
function exitCodeFor(result) {
  if (result.status === 'ok') return 0;
  return result.status === 'mismatch' || result.status === 'no_baseline' ? 1 : 2;
}

module.exports = { walkScope, resolveLegacyKeys, compare, exitCodeFor, runIntegrityCheck, summaryLine };
