'use strict';

const fs = require('fs');
const path = require('path');

const { usage } = require('./help.cjs');
const { parseFlags, fail, nowIso } = require('./io.cjs');

// registry read/write + entry lookup + findings read live in lib/worktree-registry.cjs
const {
  readRegistry,
  registryTransactionOrExit,
  findEntryBySlugOrId,
  readFindings,
  sameRepo,
} = require('./worktree-registry.cjs');

// PR_STATUSES is local to this group only (its single consumer, cmdPrMarkStatus,
// lives in this same file) — it does NOT belong in status-constants.cjs.
const PR_STATUSES = new Set([
  'handoff',
  'in-review',
  'reviewed',
  'pr-open',
]);

function cmdPrListHandoff(args) {
  const flags = parseFlags(args, { 'repo-root': 'string' });
  const reg = readRegistry();
  let entries = reg.worktrees.filter((w) => w.status === 'handoff');
  if (flags['repo-root']) {
    entries = entries.filter((w) => sameRepo(w.repo_root, flags['repo-root']));
  }
  return {
    count: entries.length,
    entries: entries.map((w) => ({
      id: w.id,
      slug: w.slug,
      repo_root: w.repo_root,
      worktree_path: w.worktree_path,
      branch: w.branch,
      created_at: w.created_at,
      base: w.base || 'main',
      last_phase_note:
        Array.isArray(w.phase_history) && w.phase_history.length > 0
          ? w.phase_history[w.phase_history.length - 1]
          : null,
    })),
  };
}

/**
 * The status change of one entry, decided against the registry as read under the lock (registry mutator: no exit
 * inside; the caller fails after the lock is released). `extra` fields (pr_url) go on the entry and on the history line.
 * -> { error } when no entry matches, else { entry, previous, registry }.
 */
function markInRegistry(reg, slugOrId, status, extra) {
  const entry = findEntryBySlugOrId(reg, slugOrId);
  if (!entry) return { error: `no registry entry for "${slugOrId}"` };
  const history = Array.isArray(entry.phase_history) ? entry.phase_history : [];
  const line = { at: nowIso(), from: entry.status, to: status, by: 'a1-pr-review', ...extra };
  const next = { ...entry, status, ...extra, phase_history: [...history, line] };
  return { entry: next, previous: entry.status, registry: { ...reg, worktrees: reg.worktrees.map((w) => (w === entry ? next : w)) } };
}

function cmdPrMarkStatus(args) {
  if (args.length < 2) usage('pr mark-status requires <id-or-slug> <new-status>');
  const [slugOrId, newStatus] = args;
  if (!PR_STATUSES.has(newStatus)) {
    fail(`invalid pr status "${newStatus}". valid: ${[...PR_STATUSES].join(', ')}`);
  }
  const txn = registryTransactionOrExit((reg) => markInRegistry(reg, slugOrId, newStatus, {}));
  if (txn.error) fail(txn.error);
  return { id: txn.entry.id, slug: txn.entry.slug, status: newStatus, previous: txn.previous };
}

function cmdPrMarkPrOpen(args) {
  if (args.length < 2) usage('pr mark-pr-open requires <id-or-slug> <pr-url>');
  const [slugOrId, prUrl] = args;
  if (!/^https?:\/\//.test(prUrl)) fail(`pr-url must start with http(s)://: ${prUrl}`);
  const txn = registryTransactionOrExit((reg) => markInRegistry(reg, slugOrId, 'pr-open', { pr_url: prUrl }));
  if (txn.error) fail(txn.error);
  return { id: txn.entry.id, slug: txn.entry.slug, status: 'pr-open', pr_url: prUrl };
}

// Spec 054 FR-011: ` (<source>)`, the other source's title of a merged entry and the unverified line show only in a
// schema_version 2 file and only for entries that carry the field. A legacy file (also one whose entries carry `source`)
// renders byte-identical to the legacy output.
const ALSO_MAX_CHARS = 200;
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();

// The title of the second reviewer of a merged entry, when it differs from the displayed one (one line, cut). '' when none.
function otherTitle(f) {
  if (!Array.isArray(f.merged_from)) return '';
  const own = oneLine(f.title === undefined || f.title === null ? '' : f.title);
  const other = f.merged_from.find((o) => o && typeof o.title === 'string' && oneLine(o.title) !== own);
  return other ? Array.from(oneLine(other.title)).slice(0, ALSO_MAX_CHARS).join('') : '';
}

function sourceLabel(f, v2) {
  if (!v2 || typeof f.source !== 'string' || !f.source) return '';
  const also = otherTitle(f);
  return ` (${f.source}${also ? `; also: ${also}` : ''})`;
}

function unverifiedLine(f, v2) {
  if (!v2 || f.verification !== 'unverified') return '';
  const reasons = Array.isArray(f.verification_reasons) && f.verification_reasons.length > 0 ? f.verification_reasons.join(', ') : 'no reason recorded';
  return `\n  > unverified: ${reasons}`;
}

function formatFindingMd(f, v2) {
  const loc = f.file ? (f.line ? `${f.file}:${f.line}` : f.file) : '(no location)';
  const title = f.title || '(no title)';
  const detail = f.detail ? `\n  > ${String(f.detail).replace(/\n/g, '\n  > ')}` : '';
  return `- **${title}** — \`${loc}\`${sourceLabel(f, v2)}${detail}${unverifiedLine(f, v2)}`;
}

function formatInlineMinorMd(f, v2) {
  const loc = f.file ? (f.line ? `${f.file}:${f.line}` : f.file) : '(no location)';
  const title = f.title || '(no title)';
  const detail = f.detail ? `: ${f.detail}` : '';
  return `- \`${loc}\` — ${title}${sourceLabel(f, v2)}${detail}`;
}

const asArray = (v) => (Array.isArray(v) ? v : []);
const isV2 = (findings) => Number.isInteger(findings.schema_version) && findings.schema_version >= 2;

/** The part of the summary both branches share (one place, so a field is never added to one branch only). */
function summarizeFindings(findings) {
  const blocker = asArray(findings.blocker);
  const major = asArray(findings.major);
  const minor = asArray(findings.minor);
  const v2 = isV2(findings);
  return {
    summary: findings.summary || '',
    schema_version: v2 ? findings.schema_version : 1,
    source_counts: v2 && findings.source_counts !== undefined ? findings.source_counts : null,
    merged_count: v2 && Number.isInteger(findings.merged_count) ? findings.merged_count : null,
    unverified_blocker_count: v2 ? blocker.filter((f) => f && f.verification === 'unverified').length : null,
    counts: {
      blocker: blocker.length,
      major: major.length,
      minor: minor.length,
    },
    blocker_md: blocker.map((f) => formatFindingMd(f, v2)).join('\n'),
    major_md: major.map((f) => formatFindingMd(f, v2)).join('\n'),
    inline_minor_md: minor.map((f) => formatInlineMinorMd(f, v2)).join('\n'),
  };
}

function cmdPrFindingsSummary(args) {
  const flags = parseFlags(args, { 'worktree-path': 'string' });
  if (!flags['worktree-path'] && flags._.length < 1) {
    usage('pr findings-summary requires <id-or-slug> or --worktree-path');
  }
  const [slugOrId] = flags._;

  if (flags['worktree-path']) {
    const wtPath = path.resolve(flags['worktree-path']);
    if (!fs.existsSync(wtPath)) fail(`worktree path does not exist: ${wtPath}`);
    const findings = readFindings(wtPath);
    if (!findings) {
      fail(`no findings.json in ${wtPath}/.a1-review/ — run Phase 2 first`);
    }
    return {
      id: null,
      slug: path.basename(wtPath),
      worktree_path: wtPath,
      source: 'direct-path',
      ...summarizeFindings(findings),
    };
  }

  const reg = readRegistry();
  const entry = findEntryBySlugOrId(reg, slugOrId);
  if (!entry) fail(`no registry entry for "${slugOrId}"`);
  const findings = readFindings(entry.worktree_path);
  if (!findings) {
    fail(`no findings.json in ${entry.worktree_path}/.a1-review/ — run Phase 2 first`);
  }
  return {
    id: entry.id,
    slug: entry.slug,
    worktree_path: entry.worktree_path,
    ...summarizeFindings(findings),
  };
}

module.exports = {
  cmdPrListHandoff,
  cmdPrMarkStatus,
  cmdPrMarkPrOpen,
  cmdPrFindingsSummary,
};
