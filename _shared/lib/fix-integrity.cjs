'use strict';

// Spec 060: the pure core of `fix integrity-check`: which files are in scope, what a lock key stands for,
// and how the two compare. A lock key is only ever compared with walked keys and other lock keys; it is
// never joined to a path.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SCOPE_ROLES = Object.freeze(['agents', 'skills']);
const ENTRY_LIMIT = 20000;
const SCOPE_SUFFIX = '.md';
const LEARNING_FILE = '_learning.md';
const MODULES_DIR = 'node_modules';
const FULL_HASH_CHARS = 64;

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
    else if (digest.slice(0, expected.length) !== expected) mismatches.push({ file, expected, actual: digest.slice(0, expected.length || FULL_HASH_CHARS) });
  }
  const unreadable = new Set(scope.unreadable);
  const removed = [...entries.keys()].filter((key) => !scope.files.has(key) && !unreadable.has(key));
  const drift = mismatches.length + added.length + removed.length + scope.unreadable.length > 0;
  return {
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
  };
}

// Exit codes of a check: 0 ok, 1 drift or no baseline, 2 everything else (fail closed).
function exitCodeFor(result) {
  if (result.status === 'ok') return 0;
  return result.status === 'mismatch' || result.status === 'no_baseline' ? 1 : 2;
}

module.exports = { walkScope, resolveLegacyKeys, compare, exitCodeFor };
