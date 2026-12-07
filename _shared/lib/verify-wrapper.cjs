'use strict';

// Test-sandbox wrapper of `.a1/verify.json` (spec 037-test-sandbox-wrapper).
// A wrapper is `{ argv: [<non-empty strings>], guard_paths: [<repo-relative paths>] }`. A top-level `wrapper` applies to every
// command; a per-command `wrapper` replaces it for that command. The executed argv is `[...wrapper.argv, '--', ...command.argv]`.
// Which file the declaration is read from is decided by the caller (verify-run.cjs): with --base only the merge-base file.
// Nothing here mutates its input; every function returns new values.

const path = require('path');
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

const UNAVAILABLE_EXIT = 99;
const REFUSED_EXITS = Object.freeze([97, 98]);
const ID_MAX = 200;
const quote = (v) => JSON.stringify(String(v).slice(0, ID_MAX));

/**
 * What a config declares about the wrapper, read once from the file that judges the run (the merge-base file with --base).
 * declared: a top-level or any per-command `wrapper` key; destructive: `destructive_tests: true` (FR-011).
 */
function wrapperPolicy(cfg) {
  if (!isPlainObject(cfg)) return { declared: false, destructive: false, guardPaths: [] };
  const own = (o) => isPlainObject(o) && Object.prototype.hasOwnProperty.call(o, 'wrapper');
  const declared = own(cfg) || (Array.isArray(cfg.commands) && cfg.commands.some(own));
  const guards = [cfg, ...(Array.isArray(cfg.commands) ? cfg.commands : [])]
    .filter(own).map((o) => o.wrapper).filter(isPlainObject)
    .flatMap((w) => (Array.isArray(w.guard_paths) ? w.guard_paths.filter((p) => typeof p === 'string') : []));
  return { declared, destructive: cfg.destructive_tests === true, guardPaths: [...new Set(guards)].sort() };
}

/**
 * FR-008: the files of the base wrapper's `guard_paths` that differ between merge-base and HEAD, with a fingerprint over the
 * sorted path list and the HEAD blob ids (so a disposition covers exactly this content). null when none changed.
 * Paths are passed as literal pathspecs. A git failure is an error of the run (fail closed), never "nothing changed".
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

module.exports = { BOOTSTRAP_SIDE, wrapperFilesChange, wrapperPolicy, assertClosed, assertWrapperRan, parseWrapper, topWrapper, commandWrapper, resolveWrapper, applyTop, wrapArgv, wrapperKey, ARGV_SEPARATOR };
