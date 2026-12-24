'use strict';

// Where the report behind `pr merge-check --bug <id>` comes from. A report the PR branch brings must not count (SEC-6):
// a vault inside the checked repository (the outer sandbox points A1_VAULT_ROOT at <worktree>/.a1/learnings, and the
// repo-local fallback does the same) is not read from disk; only the committed state at the merge base counts then.

const fs = require('fs');
const path = require('path');
const { peekVaultRoot, parseFrontmatter } = require('./io.cjs');
const { projectSlug } = require('./project-slug.cjs');
const vb = require('./verify-base.cjs');

const BUG_REPORT_TYPE = 'bug-report';
const NONEMPTY = (v) => typeof v === 'string' && v.trim() !== '';

/**
 * SEC-6: only a real a1-fix report counts: frontmatter type bug-report with bug_slug and status. Read with the FLAT
 * parser: fix reports live in the vault, where basic-memory re-dumps them with PyYAML (folded scalars, unindented
 * lists) - valid YAML that the strict nested parser (docs/product/ contract, F-017) rejects. The three keys checked
 * here are plain scalars, so the flat parser is sufficient.
 */
function isFixReportText(text) {
  if (typeof text !== 'string' || !text.startsWith('---')) return false;
  let fm = null;
  try { fm = parseFrontmatter(text).fm; } catch (_e) { return false; }
  return !!fm && fm.type === BUG_REPORT_TYPE && NONEMPTY(fm.bug_slug) && NONEMPTY(fm.status);
}

function readFileOrNull(file) {
  try { return fs.statSync(file).isFile() ? fs.readFileSync(file, 'utf8') : null; } catch (_e) { return null; }
}

/** Device and inode, so that another spelling (case, bind mount) of a directory is still the same directory. */
function dirKey(dir) {
  const st = fs.statSync(dir, { bigint: true });
  return `${st.dev}:${st.ino}`;
}

/** Keys of every directory that belongs to the checked repository (all work trees and the git dir); null when unknown. */
function repoKeys(project) {
  const pins = vb.hostGitPins(project);
  const list = vb.hostGit(project, ['worktree', 'list', '--porcelain']);
  if (pins === null || list === null) return null;
  const trees = list.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice('worktree '.length));
  const main = path.basename(pins.commonDir) === '.git' ? [path.dirname(pins.commonDir)] : [];
  const keys = new Set();
  for (const dir of [project, pins.workTree, pins.commonDir, ...main, ...trees]) {
    try { keys.add(dirKey(dir)); } catch (e) { if (e.code !== 'ENOENT') return null; } // a pruned work tree holds nothing
  }
  return keys;
}

/** Real path of `p`, or of its nearest existing ancestor; null when it cannot be determined. */
function nearestReal(p) {
  for (let cur = path.resolve(p); ; cur = path.dirname(cur)) {
    try { return fs.realpathSync.native(cur); } catch (e) { if (e.code !== 'ENOENT' || path.dirname(cur) === cur) return null; }
  }
}

/** 'inside' | 'outside' | 'unknown': does the real path lie in the repository? */
function placeOf(real, keys) {
  if (real === null || keys === null) return 'unknown';
  for (let cur = real; ; cur = path.dirname(cur)) {
    try { if (keys.has(dirKey(cur))) return 'inside'; } catch (_e) { return 'unknown'; }
    if (path.dirname(cur) === cur) return 'outside';
  }
}

/** A report file of an outside vault; a link that resolves into the repository is not trusted. */
function isDiskReport(file, keys) {
  let real;
  try { real = fs.realpathSync.native(file); } catch (_e) { return false; }
  return placeOf(real, keys) === 'outside' && isFixReportText(readFileOrNull(real));
}

function isBaseReport(project, baseSha, file) {
  return !!baseSha && isFixReportText(vb.gitPinned(project, ['show', `${baseSha}:${file}`]));
}

/**
 * Where does `--bug <id>` resolve to an a1-fix report? "vault", "base:.a1/fixes", "base:.a1/learnings" or null.
 * Vault `project/<slug>/fixes/<id>.md` only when the vault lies outside the repository; else the repository paths AS
 * COMMITTED AT THE BASE.
 */
function bugSource(opts, baseSha) {
  const stem = opts.bug.replace(/\.md$/, '');
  if (stem.endsWith('.postmortem')) return null; // a postmortem is not the fix report
  const peek = peekVaultRoot();
  const slug = projectSlug(opts);
  const report = slug === null ? null : path.posix.join('project', slug, 'fixes', `${stem}.md`);
  let place = 'unknown';
  if (peek && report !== null) {
    const keys = repoKeys(opts.project);
    place = placeOf(nearestReal(peek.root), keys);
    if (place === 'outside' && isDiskReport(path.join(peek.root, report), keys)) return 'vault';
  }
  if (isBaseReport(opts.project, baseSha, `.a1/fixes/${stem}.md`)) return 'base:.a1/fixes';
  if (place === 'inside' && isBaseReport(opts.project, baseSha, `.a1/learnings/${report}`)) return 'base:.a1/learnings';
  return null;
}

module.exports = { bugSource };
