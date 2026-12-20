'use strict';

// `pr lane` (spec 059, redesign A, condition C3): the object store of the trusted main clone must be a plain one before any object is believed.
// The clone is suspect, and the lane is `full` with reason `repo_state_suspect`, when its git dir holds any of:
//   - history rewrites: `shallow`, `info/grafts`, `commondir`, any entry below `refs/replace` (loose, or a `refs/replace/` line in packed-refs);
//   - other object stores: `objects/info/alternates`, `objects/info/http-alternates`;
//   - local attribute rules: `info/attributes` with any line but the two union-merge lines of the phase logs the real main clone carries;
//   - a config key outside the allowlist below (`git config --file <git>/config --list -z`, includes not followed). The list is an allowlist:
//     include*, extensions.*, core.worktree, core.fsmonitor, core.hooksPath, diff.*, merge.*, *.promisor, filter.*, uploadpack.*, url.*, protocol.*
//     and everything else not named here is refused.

const fs = require('fs');
const path = require('path');
const { gitRun } = require('./pr-lane-diff.cjs');

const MAX_PACKED_REFS_BYTES = 16 * 1024 * 1024;
const REWRITE_PATHS = Object.freeze(['shallow', 'info/grafts', 'commondir', 'objects/info/alternates', 'objects/info/http-alternates']);
// The only lines `info/attributes` may hold: the union merge of the append-only phase logs, which the main clone has had since spec 009 and which
// names no path of the allowlist (a merge driver on a docs file could change what a squash applies). Any other line, or a big file, is suspect.
const ALLOWED_ATTRIBUTE_LINES = Object.freeze(new Set(['.a1/phases/*/observations.jsonl merge=union', '.a1/phases/*/GOAL.md merge=union']));
const MAX_ATTRIBUTES_BYTES = 4096;
const ALLOWED_KEYS = Object.freeze(new Set([
  'core.repositoryformatversion', 'core.filemode', 'core.bare', 'core.logallrefupdates', 'core.ignorecase', 'core.precomposeunicode', 'core.symlinks',
  'remote.origin.url', 'remote.origin.fetch', 'user.name', 'user.email',
]));
// branch.<name>.remote / .merge / .vscode-merge-base; gc.<anything> (housekeeping knobs, none expected)
const ALLOWED_PATTERNS = Object.freeze([/^branch\..+\.(remote|merge|vscode-merge-base)$/, /^gc\.[^.]+$/]);

/** True for a config key (git lowercases section and variable names) that the allowlist names. */
function keyAllowed(key) {
  return ALLOWED_KEYS.has(key) || ALLOWED_PATTERNS.some((re) => re.test(key));
}

const exists = (p) => { try { fs.lstatSync(p); return true; } catch (e) { return e.code !== 'ENOENT'; } };

/** True when `<git>/refs/replace` holds any entry, or is not a plain directory. */
function looseReplaceRefs(gitDir) {
  const dir = path.join(gitDir, 'refs', 'replace');
  let st;
  try { st = fs.lstatSync(dir); } catch (e) { return e.code !== 'ENOENT'; }
  return !st.isDirectory() || fs.readdirSync(dir).length > 0;
}

/** True when packed-refs names a replace ref (or is too large to read here). */
function packedReplaceRefs(gitDir) {
  const file = path.join(gitDir, 'packed-refs');
  let st;
  try { st = fs.lstatSync(file); } catch (e) { return e.code !== 'ENOENT'; }
  if (!st.isFile() || st.size > MAX_PACKED_REFS_BYTES) return true;
  return /^[0-9a-f]+ refs\/replace\//m.test(fs.readFileSync(file, 'latin1'));
}

/** True when `<git>/info/attributes` exists and holds anything but the allowed lines (or cannot be read). */
function attributesSuspect(gitDir) {
  const file = path.join(gitDir, 'info', 'attributes');
  let st;
  try { st = fs.lstatSync(file); } catch (e) { return e.code !== 'ENOENT'; }
  if (!st.isFile() || st.size > MAX_ATTRIBUTES_BYTES) return true;
  const lines = fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l !== '');
  return !lines.every((l) => ALLOWED_ATTRIBUTE_LINES.has(l));
}

/** The config keys of the clone's own config file, or null when git could not list them. */
function configKeys(ctx) {
  const r = gitRun(ctx, ['config', '--file', path.join(ctx.gitDir, 'config'), '--no-includes', '--list', '-z']);
  if (!r.ok) return null;
  return r.stdout.toString('utf8').split('\0').filter((e) => e !== '').map((e) => e.split('\n')[0]);
}

/**
 * True when the clone is suspect (any doubt counts, including an unreadable config).
 * @param {{gitDir:string}} ctx
 */
function repoStateSuspect(ctx) {
  if (REWRITE_PATHS.some((p) => exists(path.join(ctx.gitDir, p)))) return true;
  if (looseReplaceRefs(ctx.gitDir) || packedReplaceRefs(ctx.gitDir) || attributesSuspect(ctx.gitDir)) return true;
  const keys = configKeys(ctx);
  return keys === null || !keys.every(keyAllowed);
}

module.exports = { repoStateSuspect, keyAllowed };
