'use strict';

// `pr branch-delete --pr <n> [--project <dir>]` (spec 059 FR-024, roadmap 066, threat T8). The only sanctioned way for a skill to delete the head
// branch of a PR: the branch goes only after GitHub itself reports the PR MERGED, in a step of its own (never chained to `gh pr merge`).
//   Reads (read-only gh calls, argv array, no shell, through the A1_GH_BIN seam like `pr merge-check`):
//     gh pr view <n> --json state,mergedAt,mergeCommit,isCrossRepository,headRefName,headRefOid,baseRefName,url
//     gh repo view --json nameWithOwner,defaultBranchRef   (its nameWithOwner must equal the owner/repo of the PR url)
//     gh api repos/<owner/repo>/git/ref/heads/<branch>      (the branch tip: it must still be the merged PR's headRefOid)
//   Then at most ONE write: gh api -X DELETE repos/<owner/repo>/git/refs/heads/<branch>
//   exit 0  deleted; or already_gone (the tip read answered 404, or the delete answered 404 / "Reference does not exist" AND a second tip read
//           confirms the ref is gone)
//   exit 1  refused with the state known: not_merged (OPEN, CLOSED), merge_unproven (MERGED without mergedAt or a 40-hex merge commit),
//           fork (isCrossRepository), protected_branch (the head is the base or the default branch), branch_moved (the branch tip is not the
//           merged PR's head commit: the name was reused or moved, nothing is deleted)
//   exit 2  unverifiable, nothing deleted: usage, gh_failed, gh_output_invalid (not one JSON object of the expected shape or a missing field),
//           branch_name_invalid, repo_invalid, delete_failed (the DELETE call failed or timed out and the ref was not confirmed gone: the
//           delete outcome is unknown, look at the remote before retrying)
//   (exit 77: an intent child never reaches this file, the facade's default-deny refuses first; the command is on no allowlist.)
// stdout is one JSON line of enums: {ok, state?, result: deleted|already_gone|refused|unverifiable, reason?}. It never carries a branch name, a repo
// name or any PR text, and the gh answers are never echoed. The gh call goes through the same seam semantics as pr-merge-check.cjs (that file is not
// edited here); an override is announced on stderr.

const path = require('path');
const { spawnSync } = require('child_process');
const { parseFlags } = require('./io.cjs');
const { emitExit } = require('./emit-exit.cjs');

const KNOWN_FLAGS = { pr: 'string', project: 'string' };
const MAX_ARG_LENGTH = 4096;
const GH_TIMEOUT_MS = 60 * 1000;
const GH_MAX_BYTES = 8 * 1024 * 1024;
const PR_RE = /^[1-9][0-9]{0,8}$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const STATES = Object.freeze(['OPEN', 'CLOSED', 'MERGED']);
const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,200}$/;
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const DOTS_ONLY_RE = /^\.+$/;
const PR_URL_RE = /^https:\/\/[^/\s]+\/([^/\s]+)\/([^/\s]+)\/pull\/[0-9]+$/;
const ALREADY_GONE_RE = /\(HTTP 404\)|Reference does not exist/;
const PR_FIELDS = 'state,mergedAt,mergeCommit,isCrossRepository,headRefName,headRefOid,baseRefName,url';
const EXIT_OK = 0;
const EXIT_REFUSED = 1;
const EXIT_UNVERIFIABLE = 2;

class GuardError extends Error {
  constructor(exit, reason, state) { super(reason); this.exit = exit; this.reason = reason; this.state = state; }
}

const refuse = (reason, state) => new GuardError(EXIT_REFUSED, reason, state);
const unverifiable = (reason, state) => new GuardError(EXIT_UNVERIFIABLE, reason, state);

function parseArgs(args) {
  const flags = parseFlags(args, KNOWN_FLAGS);
  if (flags._.length > 0) throw unverifiable('usage');
  for (const name of Object.keys(KNOWN_FLAGS)) { // a repeated flag is ambiguous: parseFlags would silently keep the last one
    if (args.filter((a) => a === `--${name}` || a.startsWith(`--${name}=`)).length > 1) throw unverifiable('usage');
  }
  for (const [k, v] of Object.entries(flags)) {
    if (k !== '_' && (typeof v !== 'string' || v === '' || v.length > MAX_ARG_LENGTH || v.includes('\0'))) throw unverifiable('usage');
  }
  if (!PR_RE.test(flags.pr || '')) throw unverifiable('usage');
  return { pr: flags.pr, project: path.resolve(process.cwd(), flags.project || '.') };
}

/** One gh call through the A1_GH_BIN seam; a binary that cannot start or a non-zero exit is `gh_failed` (exit 2). Returns stdout. */
function ghCall(args, cwd, allowFailure) {
  const bin = process.env.A1_GH_BIN || 'gh';
  const r = spawnSync(bin, args, { cwd, shell: false, encoding: 'utf8', timeout: GH_TIMEOUT_MS, maxBuffer: GH_MAX_BYTES, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.error) throw unverifiable('gh_failed');
  const result = { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
  if (result.status !== 0 && !allowFailure) throw unverifiable('gh_failed');
  return result;
}

/** The parsed stdout as ONE plain JSON object, else `gh_output_invalid`. */
function jsonObject(text) {
  let doc;
  try { doc = JSON.parse(text); } catch (_e) { throw unverifiable('gh_output_invalid'); }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) throw unverifiable('gh_output_invalid');
  return doc;
}

const isString = (v) => typeof v === 'string';

/** The validated PR facts; any missing field or wrong type is `gh_output_invalid` (exit 2): nothing is guessed. */
function readPr(pr, cwd) {
  const doc = jsonObject(ghCall(['pr', 'view', pr, '--json', PR_FIELDS], cwd).stdout);
  const mc = doc.mergeCommit;
  const mergeOk = mc === null || (mc !== undefined && typeof mc === 'object' && !Array.isArray(mc) && isString(mc.oid));
  const valid = STATES.includes(doc.state) && (doc.mergedAt === null || isString(doc.mergedAt)) && mergeOk
    && typeof doc.isCrossRepository === 'boolean' && isString(doc.headRefName) && isString(doc.baseRefName)
    && isString(doc.headRefOid) && SHA_RE.test(doc.headRefOid) && isString(doc.url);
  if (!valid) throw unverifiable('gh_output_invalid');
  return Object.freeze({
    state: doc.state, mergedAt: doc.mergedAt || '', oid: mc === null ? '' : mc.oid, fork: doc.isCrossRepository,
    head: doc.headRefName, headOid: doc.headRefOid, base: doc.baseRefName, url: doc.url,
  });
}

/** The refusals the PR facts alone decide (exit 1, state known). */
function checkMerged(pr) {
  if (pr.state !== 'MERGED') throw refuse('not_merged', pr.state);
  if (pr.mergedAt.trim() === '' || !SHA_RE.test(pr.oid)) throw refuse('merge_unproven', pr.state);
  if (pr.fork) throw refuse('fork', pr.state);
}

/** A branch name that is safe in a ref URL path; anything else is exit 2 (never URL-encoded into a guess). */
function checkBranchName(name, state) {
  const bad = !BRANCH_RE.test(name) || name.includes('..') || name.includes('//') || name.includes('/.') || /[\/.]$/.test(name) || name.endsWith('.lock');
  if (bad) throw unverifiable('branch_name_invalid', state);
}

function readRepo(cwd, state) {
  const doc = jsonObject(ghCall(['repo', 'view', '--json', 'nameWithOwner,defaultBranchRef'], cwd).stdout);
  const ref = doc.defaultBranchRef;
  if (ref === null || typeof ref !== 'object' || Array.isArray(ref) || !isString(ref.name) || !isString(doc.nameWithOwner)) throw unverifiable('gh_output_invalid', state);
  const [owner, name] = doc.nameWithOwner.split('/');
  if (!REPO_RE.test(doc.nameWithOwner) || DOTS_ONLY_RE.test(owner) || DOTS_ONLY_RE.test(name)) throw unverifiable('repo_invalid', state);
  return Object.freeze({ nameWithOwner: doc.nameWithOwner, defaultBranch: ref.name });
}

/** The PR url must name the repository `repo view` reported (the cwd's repository); a PR of another repository is never deleted from here. */
function checkSameRepo(pr, repo) {
  const m = PR_URL_RE.exec(pr.url);
  if (m === null || `${m[1]}/${m[2]}`.toLowerCase() !== repo.nameWithOwner.toLowerCase()) throw unverifiable('repo_invalid', pr.state);
}

/** The branch tip sha, or `null` when the ref does not exist (HTTP 404). Any other failure is exit 2 (gh_failed / gh_output_invalid). */
function readTip(repo, branch, cwd, state) {
  const r = ghCall(['api', `repos/${repo.nameWithOwner}/git/ref/heads/${branch}`], cwd, true);
  if (r.status !== 0) {
    if (/\(HTTP 404\)/.test(r.stderr)) return null;
    throw unverifiable('gh_failed', state);
  }
  const doc = jsonObject(r.stdout);
  const sha = doc.object !== null && typeof doc.object === 'object' ? doc.object.sha : undefined;
  if (!isString(sha) || !SHA_RE.test(sha)) throw unverifiable('gh_output_invalid', state);
  return sha;
}

/** The single delete call. `deleted`, or `already_gone` only when a second read confirms the ref is gone; anything else is `delete_failed` (outcome unknown). */
function deleteRef(repo, branch, cwd, state) {
  let r;
  try {
    r = ghCall(['api', '-X', 'DELETE', `repos/${repo.nameWithOwner}/git/refs/heads/${branch}`], cwd, true);
  } catch (_e) {
    throw unverifiable('delete_failed', state); // the call could not run or timed out: whether it reached GitHub is unknown
  }
  if (r.status === 0) return 'deleted';
  if (!ALREADY_GONE_RE.test(r.stderr)) throw unverifiable('delete_failed', state);
  let after;
  try { after = readTip(repo, branch, cwd, state); } catch (_e) { throw unverifiable('delete_failed', state); }
  if (after === null) return 'already_gone';
  throw unverifiable('delete_failed', state);
}

/** The whole guarded flow; throws GuardError for every refusal, returns the result enum otherwise. */
function guardedDelete(opts) {
  const pr = readPr(opts.pr, opts.project);
  checkMerged(pr);
  checkBranchName(pr.head, pr.state);
  if (pr.head === pr.base) throw refuse('protected_branch', pr.state);
  const repo = readRepo(opts.project, pr.state);
  checkSameRepo(pr, repo);
  if (pr.head === repo.defaultBranch) throw refuse('protected_branch', pr.state);
  const tip = readTip(repo, pr.head, opts.project, pr.state);
  if (tip === null) return { state: pr.state, result: 'already_gone' };
  if (tip !== pr.headOid) throw refuse('branch_moved', pr.state);
  return { state: pr.state, result: deleteRef(repo, pr.head, opts.project, pr.state) };
}

function outcomeOf(e) {
  if (e instanceof GuardError) {
    const body = { ok: false, ...(e.state ? { state: e.state } : {}), result: e.exit === EXIT_REFUSED ? 'refused' : 'unverifiable', reason: e.reason };
    return { exit: e.exit, body };
  }
  return { exit: EXIT_UNVERIFIABLE, body: { ok: false, result: 'unverifiable', reason: 'internal' } };
}

/** @param {string[]} rest */
function cmdPrBranchDelete(rest) {
  let outcome;
  try {
    if (process.env.A1_GH_BIN) process.stderr.write(`pr branch-delete: gh from A1_GH_BIN=${process.env.A1_GH_BIN.replace(/[\u0000-\u001f\u007f]/g, '?')}\n`);
    const done = guardedDelete(parseArgs(rest));
    outcome = { exit: EXIT_OK, body: { ok: true, state: done.state, result: done.result } };
  } catch (e) {
    outcome = outcomeOf(e);
  }
  const { body } = outcome;
  return emitExit(outcome.exit, `${JSON.stringify(body)}\n`, `pr branch-delete: ${body.result}${body.reason ? `: ${body.reason}` : ''}\n`);
}

module.exports = { cmdPrBranchDelete, guardedDelete, GuardError };
