'use strict';

// Test-sandbox wrapper of `.a1/verify.json` (spec 037-test-sandbox-wrapper).
// A wrapper is `{ argv: [<non-empty strings>], guard_paths: [<repo-relative paths>] }`. A top-level `wrapper` applies to every
// command; a per-command `wrapper` replaces it for that command. The executed argv is `[...wrapper.argv, '--', ...command.argv]`.
// Which file the declaration is read from is decided by the caller (verify-run.cjs): with --base only the merge-base file.
// Nothing here mutates its input; every function returns new values.

const path = require('path');
const { VerifyError } = require('./verify-base.cjs');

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
  if (unsafe) throw new VerifyError('bad_config', `${where}.guard_paths: ${JSON.stringify(p)} is not a repo-relative path without ..`);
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
  if (value.guard_paths !== undefined && !Array.isArray(value.guard_paths)) throw new VerifyError('bad_config', `${where}.guard_paths must be an array of repo-relative paths`);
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

/** The wrapper that applies to a raw command entry of `cfg`: the per-command one over the top-level one, else null. */
function resolveWrapper(cfg, entry, where) {
  const own = commandWrapper(entry, where);
  return own === undefined ? topWrapper(cfg) : own;
}

/** Fills the commands that carry no wrapper decision (`wrapper === undefined`) with `top`; commands are copied, never mutated. */
function applyTop(commands, top) {
  return commands.map((c) => (c.wrapper === undefined ? { ...c, wrapper: top } : c));
}

/** `[...wrapper.argv, '--', ...argv]` as a new array; a command without a wrapper keeps its argv (copy). */
function wrapArgv(wrapper, argv) {
  return wrapper ? [...wrapper.argv, ARGV_SEPARATOR, ...argv] : argv.slice();
}

/** Stable text of a command's wrapper for the cache key; '' for none. */
function wrapperKey(wrapper) {
  return wrapper ? JSON.stringify([wrapper.argv, wrapper.guard_paths]) : '';
}

module.exports = { parseWrapper, topWrapper, commandWrapper, resolveWrapper, applyTop, wrapArgv, wrapperKey, ARGV_SEPARATOR };
