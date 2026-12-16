'use strict';
// Spec 054 (roadmap 033-review-dedupe-verify) FR-003: deterministic evidence check of reviewer BLOCKERs against git
// objects of a worktree. Read only: no network, no agent, no writes. The check is advisory; it never removes an entry.
//
//   checkBlockers({worktree, headSha, baseSha}, entries) -> entries'
//     Returns NEW objects (the input is untouched) holding the known entry fields only (allowlist) plus
//       verification: "verified" | "unverified"
//       verification_reasons: string[]   ([] when verified; the caller decides what to publish)
//     Reasons, in this fixed order: file_missing, file_invalid, file_not_at_head, file_too_large, line_missing,
//     line_out_of_range, evidence_missing, evidence_not_found, evidence_not_near_line, theoretical_blocker.
//     file_too_large: the blob is larger than MAX_BLOB_BYTES (checked with `git cat-file -s` before it is read).
//   FindingsGitError (code "git_failure" | "bad_argument") is thrown on a git failure or an argument of the wrong shape.
//
// Where a file is read: the head blob; or, only for a path with status D in `git diff -M` from the merge-base to head,
// the merge-base blob (the version the PR diff shows as deleted). A renamed file's old path is not at head.
// Git runs through execFileSync with an argument array and `--` before every path; paths are never part of a shell string.

const { execFileSync } = require('child_process');
const { envWithoutGitRedirects } = require('./git-env.cjs');
const { normalizePath, evidenceLines, blobLines, ENTRY_FIELDS, pickFields } = require('./pr-findings-norm.cjs');

const HEX40 = /^[0-9a-f]{40}$/;
const LINE_TOLERANCE = 3;
const MAX_GIT_OUTPUT_BYTES = 64 * 1024 * 1024;
const MAX_BLOB_BYTES = 4 * 1024 * 1024;
const GIT_TIMEOUT_MS = 30000;
const ERR_SNIPPET_CHARS = 200;
const BLOB_MODES = new Set(['100644', '100755']);
const THEORETICAL_MARK = '[theoretical]'; // compared against the lower-cased title
const TOO_LARGE = Symbol('too_large');

class FindingsGitError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'FindingsGitError';
    this.code = code;
  }
}

function gitEnv() {
  return { ...envWithoutGitRedirects(), GIT_LITERAL_PATHSPECS: '1', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' };
}

function snippet(err) {
  const raw = err && err.stderr ? err.stderr.toString('utf8') : String((err && err.message) || err);
  return raw.split('\n')[0].slice(0, ERR_SNIPPET_CHARS);
}

function runGit(worktree, args) {
  try {
    return execFileSync('git', args, {
      cwd: worktree,
      env: gitEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: MAX_GIT_OUTPUT_BYTES,
      timeout: GIT_TIMEOUT_MS,
    });
  } catch (err) {
    throw new FindingsGitError('git_failure', 'git ' + args[0] + ' failed: ' + snippet(err));
  }
}

function assertArguments(c) {
  const ok = c && typeof c.worktree === 'string' && c.worktree.length > 0 && HEX40.test(c.headSha) && HEX40.test(c.baseSha);
  if (!ok) throw new FindingsGitError('bad_argument', 'worktree must be a path, headSha and baseSha 40 lowercase hex');
}

// A tree record: "<mode> SP <type> SP <sha> TAB <path>" (NUL terminated). Exact path match only.
function lookupTree(worktree, treeish, path) {
  const out = runGit(worktree, ['ls-tree', '-z', treeish, '--', path]).toString('utf8');
  for (const record of out.split('\0')) {
    const tab = record.indexOf('\t');
    if (tab === -1 || record.slice(tab + 1) !== path) continue;
    const [mode, type, sha] = record.slice(0, tab).split(' ');
    return { mode, type, sha };
  }
  return null;
}

// Mode alone decides: 120000 symlink, 160000 gitlink and 040000 tree are not file content.
const isBlob = (rec) => BLOB_MODES.has(rec.mode);

// Paths with status D in `git diff -M --name-status -z`. Rename and copy records carry two paths and are skipped.
function parseDeleted(raw) {
  const tokens = raw.split('\0');
  const deleted = new Set();
  for (let i = 0; i < tokens.length; ) {
    const status = tokens[i];
    if (status === '') break;
    const width = status.startsWith('R') || status.startsWith('C') ? 2 : 1;
    if (status === 'D') deleted.add(tokens[i + 1]);
    i += 1 + width;
  }
  return deleted;
}

// Per-call state (closures): merge-base, deleted set and blob lines are each read at most once.
function makeContext(c) {
  assertArguments(c);
  const { worktree, headSha, baseSha } = c;
  for (const sha of [headSha, baseSha]) runGit(worktree, ['cat-file', '-e', sha + '^{commit}']);
  const memo = {};
  const once = (key, fn) => (key in memo ? memo[key] : (memo[key] = fn()));
  const mergeBase = () => once('mergeBase', () => runGit(worktree, ['merge-base', baseSha, headSha]).toString('utf8').trim());
  const deleted = () => once('deleted', () => parseDeleted(
    runGit(worktree, ['diff', '-M', '--no-ext-diff', '--name-status', '-z', mergeBase(), headSha]).toString('utf8')));
  const blobShaOf = (path) => {
    const atHead = lookupTree(worktree, headSha, path);
    if (atHead) return isBlob(atHead) ? atHead.sha : null;
    if (!deleted().has(path)) return null;
    const atBase = lookupTree(worktree, mergeBase(), path);
    return atBase && isBlob(atBase) ? atBase.sha : null;
  };
  const linesByBlob = new Map();
  const sizeOfBlob = (sha) => Number(runGit(worktree, ['cat-file', '-s', sha]).toString('utf8').trim());
  const readBlob = (sha) => (sizeOfBlob(sha) > MAX_BLOB_BYTES ? TOO_LARGE : blobLines(runGit(worktree, ['cat-file', 'blob', sha])));
  const linesOfBlob = (sha) => {
    if (!linesByBlob.has(sha)) linesByBlob.set(sha, readBlob(sha));
    return linesByBlob.get(sha);
  };
  const blobByPath = new Map();
  const linesOf = (path) => {
    if (!blobByPath.has(path)) blobByPath.set(path, blobShaOf(path));
    const sha = blobByPath.get(path);
    return sha === null ? null : linesOfBlob(sha);
  };
  return { linesOf };
}

const absent = (v) => v === undefined || v === null;

function locateFile(ctx, entry) {
  if (absent(entry.file)) return { reason: 'file_missing' };
  const norm = normalizePath(entry.file);
  if (!norm.ok) return { reason: 'file_invalid' };
  const lines = ctx.linesOf(norm.path);
  if (lines === null) return { reason: 'file_not_at_head' };
  return lines === TOO_LARGE ? { reason: 'file_too_large' } : { lines };
}

// -> {reasons, usable}: usable is true when the cited line is a real line of the blob.
function lineCheck(entry, lines) {
  if (absent(entry.line)) return { reasons: ['line_missing'], usable: false };
  const ok = Number.isSafeInteger(entry.line) && entry.line >= 1 && entry.line <= lines.length;
  return ok ? { reasons: [], usable: true } : { reasons: ['line_out_of_range'], usable: false };
}

function startsOf(lines, wanted) {
  const starts = [];
  for (let i = 0; i + wanted.length <= lines.length; i++) {
    let j = 0;
    while (j < wanted.length && lines[i + j] === wanted[j]) j++;
    if (j === wanted.length) starts.push(i + 1);
  }
  return starts;
}

function evidenceCheck(entry, lines, line) {
  if (typeof entry.evidence !== 'string') return ['evidence_missing'];
  const wanted = evidenceLines(entry.evidence);
  // A quote that is empty after normalisation would match any blank line: never evidence.
  if (wanted.every((l) => l === '')) return ['evidence_not_found'];
  const starts = startsOf(lines, wanted);
  if (starts.length === 0) return ['evidence_not_found'];
  const near = line === null || starts.some((s) => Math.abs(s - line) <= LINE_TOLERANCE);
  return near ? [] : ['evidence_not_near_line'];
}

function reasonsOf(ctx, entry) {
  const located = locateFile(ctx, entry);
  const reasons = [];
  if (located.reason) reasons.push(located.reason);
  else {
    const lc = lineCheck(entry, located.lines);
    reasons.push(...lc.reasons, ...evidenceCheck(entry, located.lines, lc.usable ? entry.line : null));
  }
  if (typeof entry.title === 'string' && entry.title.toLowerCase().includes(THEORETICAL_MARK)) reasons.push('theoretical_blocker');
  return reasons;
}

function checkBlockers(c, entries) {
  const ctx = makeContext(c);
  return entries.map((entry) => {
    const verification_reasons = reasonsOf(ctx, entry);
    return { ...pickFields(entry, ENTRY_FIELDS), verification: verification_reasons.length === 0 ? 'verified' : 'unverified', verification_reasons };
  });
}

module.exports = { checkBlockers, FindingsGitError };
