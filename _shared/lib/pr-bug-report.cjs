'use strict';

// Where the report behind `pr merge-check --bug <id>` comes from. A report the PR branch brings must not count (SEC-6):
// a vault that lies in the checked repository, or is reached through it (the outer sandbox points A1_VAULT_ROOT at
// <worktree>/.a1/learnings), and the repo-local fallback are not read from disk; only the committed state at the merge
// base counts then.

const fs = require('fs');
const path = require('path');
const { peekVaultRoot, parseFrontmatter, parseNestedFrontmatter } = require('./io.cjs');
const { SLUG_RE, projectSlug } = require('./project-slug.cjs');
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

/** The project slug: --slug, else ROADMAP.md `project` AS COMMITTED AT THE BASE, else the directory name. Never the work tree. */
function baseSlug(opts, baseSha) {
  const text = opts.slug || !baseSha ? null : vb.gitPinned(opts.project, ['show', `${baseSha}:docs/product/ROADMAP.md`]);
  let named = null;
  try {
    const fm = text === null ? null : parseNestedFrontmatter(text).fm;
    if (fm && typeof fm.project === 'string' && SLUG_RE.test(fm.project)) named = fm.project;
  } catch (_e) { /* no readable roadmap */ }
  return projectSlug({ slug: opts.slug || named || path.basename(opts.project) || '.', project: opts.project });
}

const keyOf = (st) => `${st.dev}:${st.ino}`;
const GONE = Object.freeze(['ENOENT', 'ENOTDIR']);
const MAX_LINK_HOPS = 40;

/** { keys } of every directory that belongs to the checked repository (all work trees and the git dir), or { cause }. */
function repoKeys(project) {
  const pins = vb.hostGitPins(project);
  const list = vb.hostGit(project, ['worktree', 'list', '--porcelain', '-z']);
  if (pins === null || list === null) return { cause: 'git worktree list --porcelain -z failed (it needs git 2.36 or newer)' };
  const trees = list.split('\0').filter((l) => l.startsWith('worktree ')).map((l) => l.slice('worktree '.length));
  const main = path.basename(pins.commonDir) === '.git' ? [path.dirname(pins.commonDir)] : [];
  const keys = new Set();
  for (const dir of [project, pins.workTree, pins.commonDir, ...main, ...trees]) {
    try { keys.add(keyOf(fs.statSync(dir, { bigint: true }))); } catch (e) {
      if (!GONE.includes(e.code)) return { cause: `work tree ${dir}: ${e.code}` }; // a gone work tree holds nothing
    }
  }
  return { keys };
}

/**
 * Walks `p` component by component and follows every link itself, so each directory on the way is checked, not only
 * the final real path: a link inside the repository that points outside again is still the branch's choice.
 * Returns { place: 'inside' } | { place: 'outside', real } (real null: nothing there) | { place: 'unknown', cause }.
 * Directories are compared by device and inode: another spelling, or a bind mount of a repository root, is still the
 * repository. A bind mount of a folder BELOW a root is not recognised.
 */
function walk(p, keys) {
  const full = path.resolve(p);
  let cur = path.parse(full).root;
  const todo = full.slice(cur.length).split(path.sep);
  let hops = 0;
  try {
    while (todo.length > 0) {
      const name = todo.shift();
      if (name === '' || name === '.') continue;
      const next = path.join(cur, name); // cur holds no link, so '..' is its parent
      const st = fs.lstatSync(next, { bigint: true });
      if (st.isSymbolicLink()) {
        hops += 1;
        if (hops > MAX_LINK_HOPS) return { place: 'unknown', cause: `more than ${MAX_LINK_HOPS} links in ${full}` };
        const target = fs.readlinkSync(next);
        if (path.isAbsolute(target)) cur = path.parse(target).root;
        todo.unshift(...target.split(path.sep));
        continue;
      }
      if (keys.has(keyOf(st))) return { place: 'inside' };
      cur = next;
    }
  } catch (e) {
    return GONE.includes(e.code) ? { place: 'outside', real: null } : { place: 'unknown', cause: `${full}: ${e.code}` };
  }
  return { place: 'outside', real: cur };
}

/** A plain file with one name: a second hard link may be a file of the repository. */
function isDiskReport(file) {
  try {
    const st = fs.statSync(file);
    return st.isFile() && st.nlink === 1 && isFixReportText(fs.readFileSync(file, 'utf8'));
  } catch (_e) {
    return false;
  }
}

/** The vault's answer: { found } a trusted report on disk; { learnings } the base .a1/learnings path counts too. */
function readVault(project, report) {
  const peek = peekVaultRoot();
  if (!peek) return { found: false, learnings: false };
  if (peek.source === 'repo-local') return { found: false, learnings: true }; // no vault was named: the base only
  const repo = repoKeys(project);
  let at = repo.keys ? walk(peek.root, repo.keys) : { place: 'unknown', cause: repo.cause };
  if (at.place === 'inside') return { found: false, learnings: true };
  if (at.place === 'outside') at = walk(path.join(peek.root, report), repo.keys);
  if (at.place === 'unknown') {
    const cause = at.cause.replace(/[\x00-\x1f\x7f]/g, '?');
    process.stderr.write(`pr merge-check: --bug: vault not read, its place cannot be determined (${cause}); only the base commit counts\n`);
    return { found: false, learnings: true };
  }
  return { found: at.place === 'outside' && at.real !== null && isDiskReport(at.real), learnings: false };
}

function isBaseReport(project, baseSha, file) {
  return !!baseSha && isFixReportText(vb.gitPinned(project, ['show', `${baseSha}:${file}`]));
}

/** "vault", "base:.a1/fixes", "base:.a1/learnings" or null. */
function findSource(opts, baseSha, slug) {
  const stem = opts.bug.replace(/\.md$/, '');
  if (stem.endsWith('.postmortem')) return null; // a postmortem is not the fix report
  const report = slug === null ? null : path.posix.join('project', slug, 'fixes', `${stem}.md`);
  const vault = report === null ? { found: false, learnings: false } : readVault(opts.project, report);
  if (vault.found) return 'vault';
  if (isBaseReport(opts.project, baseSha, `.a1/fixes/${stem}.md`)) return 'base:.a1/fixes';
  if (vault.learnings && isBaseReport(opts.project, baseSha, `.a1/learnings/${report}`)) return 'base:.a1/learnings';
  return null;
}

/**
 * Where does `--bug <id>` resolve to an a1-fix report? Returns { id, slug, source }. Call it BEFORE any suite runs: the
 * code under review must not be able to write the report it is judged by.
 */
function bugSource(opts, baseSha) {
  const slug = baseSlug(opts, baseSha);
  return { id: opts.bug, slug, source: findSource(opts, baseSha, slug) };
}

module.exports = { bugSource };
