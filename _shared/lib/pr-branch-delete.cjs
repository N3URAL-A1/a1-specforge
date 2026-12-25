'use strict';

// `pr branch-delete --pr <n> [--project <dir>]` (spec 059 FR-024, roadmap 066, threat T8). The only sanctioned way for a skill to delete the head
// branch of a PR: the branch goes only after GitHub itself reports the PR MERGED, in a step of its own (never chained to `gh pr merge`).
//   Reads (read-only gh calls, argv array, no shell, through the A1_GH_BIN seam like `pr merge-check`):
//     gh pr view <n> --json state,mergedAt,mergeCommit,isCrossRepository,headRefName,headRefOid,baseRefName,url
//     gh repo view --json nameWithOwner,defaultBranchRef   (its nameWithOwner must equal the owner/repo of the PR url)
//     gh api repos/<owner/repo>/git/ref/heads/<branch>      (the branch tip: it must still be the merged PR's headRefOid)
//   Then at most ONE write (spec 059 FR-032), from --project, argv array, no shell, never `gh api -X DELETE`:
//     git push --force-with-lease=refs/heads/<branch>:<headRefOid> origin --delete refs/heads/<branch>
//   The push URL of origin (`git remote get-url --push --all origin`, insteadOf applied; exactly one URL must exist) must be the repository of the PR url, else
//   repo_invalid and no push. Only https, ssh:// and scp-like URLs count; a local path passes only under A1_BRANCH_DELETE_LOCAL_OK=1 (TEST ONLY, never set in a skill run). After the push (ok or failed) the tip is read again (git's text is never parsed): the same oid
//   = delete_failed (also after a push that exited 0: GitHub still shows the branch); gone = deleted (push ok) or already_gone; another oid after a failed push = branch_moved.
//   exit 0  deleted; or already_gone (the tip read answered 404, or the push failed and a second tip read answers 404)
//   exit 1  refused with the state known: not_merged (OPEN, CLOSED), merge_unproven (MERGED without mergedAt or a 40-hex merge commit),
//           fork (isCrossRepository), protected_branch (the head is the base or the default branch), branch_moved (the branch tip is not the
//           merged PR's head commit: the name was reused or moved, or it moved between the read and the push and the lease refused it)
//   exit 2  unverifiable, nothing deleted: usage, gh_failed, gh_output_invalid (not one JSON object of the expected shape or a missing field),
//           branch_name_invalid, repo_invalid (also: the push URL of origin is not the PR's repository)
//           delete_failed is NOT in that group: the delete outcome is UNKNOWN, look at the remote before a retry. Causes: the push failed or timed out and the
//           tip is still the merged head; the push exited 0 but GitHub still shows the merged oid; a tip read after the push failed.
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
const PR_URL_RE = /^https:\/\/([^/\s]+)\/([^/\s]+)\/([^/\s]+)\/pull\/[0-9]+$/;
const URL_FORM_RE = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/]*)(\/.*)$/;
const SCP_FORM_RE = /^(?:([^@/\s:]+)@)?([^@:/\s]+):(?!\/\/)(.+)$/; // user and host never hold '@': a second '@' is no match
const USER_RE = /^[A-Za-z0-9._][A-Za-z0-9._-]*$/; // an ssh or scp-like user name, as git reads it; no percent-encoding, no password, no leading '-'
const DEFAULT_PORT = Object.freeze({ https: '443', ssh: '22' });
const ALLOWED_SCHEMES = new Set(['https', 'ssh']);
const HOST_RE = /^[a-z0-9.-]+$/;
const SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;
const LOCAL_PATH_RE = /^\/[^\s:]*$/;
const LOCAL_OK_ENV = 'A1_BRANCH_DELETE_LOCAL_OK';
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
  if (m === null || `${m[2]}/${m[3]}`.toLowerCase() !== repo.nameWithOwner.toLowerCase()) throw unverifiable('repo_invalid', pr.state);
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

/** A git spawn without a shell; a binary that cannot start or a timeout gives `status: null`. Never prompts. */
function gitCall(args, cwd) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  const r = spawnSync('git', args, { cwd, shell: false, encoding: 'utf8', timeout: GH_TIMEOUT_MS, maxBuffer: GH_MAX_BYTES, stdio: ['ignore', 'pipe', 'pipe'], env });
  return { status: r.error ? null : r.status, stdout: r.stdout || '' };
}

/** The lower-case host of the authority of a `scheme://` url, or null. The userinfo is checked, not dropped (git reads ssh authorities its own way):
 *  no brackets anywhere, at most one '@', never an empty userinfo; an ssh user must be a plain name (USER_RE), an https userinfo may be percent-encoded;
 *  no port or only the default one of the scheme (443, 22). */
function authorityHost(scheme, auth) {
  if (/[[\]]/.test(auth)) return null;
  const parts = auth.split('@');
  if (parts.length > 2) return null;
  const user = parts.length === 2 ? parts[0] : null;
  if (user === '' || (user !== null && scheme === 'ssh' && !USER_RE.test(user))) return null;
  const m = /^([^:]*)(?::([0-9]*))?$/.exec(parts[parts.length - 1]);
  if (m === null || (m[2] !== undefined && m[2] !== DEFAULT_PORT[scheme])) return null;
  const host = m[1].toLowerCase();
  return HOST_RE.test(host) ? host : null;
}

/** `{host, slug, local}` of a remote url: https or ssh:// (no other scheme), scp-like (`host:/o/r` too) or an absolute local path (host ''); null when it names no host/owner/repo.
 *  Refused anywhere: whitespace, '#', '?', a backslash, a '.' or '..' path segment, a segment outside [A-Za-z0-9_.-].
 *  Refused in the authority: see authorityHost; scp-like: a user that is not a plain name, a second '@', a bracket (the host must match HOST_RE). */
function parseRemoteUrl(raw) {
  const text = raw.trim().replace(/\/+$/, '').replace(/\.git$/, '');
  if (/[\s#?\\]/.test(text)) return null;
  const u = URL_FORM_RE.exec(text);
  const scp = u === null ? SCP_FORM_RE.exec(text) : null;
  if (u !== null && !ALLOWED_SCHEMES.has(u[1].toLowerCase())) return null;
  const remote = u !== null || scp !== null;
  if (!remote && !LOCAL_PATH_RE.test(text)) return null;
  let host = '';
  if (u !== null) host = authorityHost(u[1].toLowerCase(), u[2]);
  else if (scp !== null) host = (scp[1] === undefined || USER_RE.test(scp[1])) && HOST_RE.test(scp[2].toLowerCase()) ? scp[2].toLowerCase() : null;
  if (host === null) return null;
  const segs = (u !== null ? u[3] : (scp !== null ? scp[3] : text)).split('/').filter((x) => x !== '');
  if (segs.some((x) => x === '.' || x === '..' || !SEGMENT_RE.test(x))) return null;
  if (segs.length < 2 || (remote && segs.length !== 2)) return null;
  return { host, local: !remote, slug: segs.slice(-2).join('/').toLowerCase() };
}

/** The ONE push URL of origin (all of them are asked for) must be the repository of the PR url: the one delete goes there. Else exit 2 `repo_invalid`, no push. A local path passes only under ${LOCAL_OK_ENV}=1 (the tests' bare remote). */
function checkPushUrl(pr, project) {
  const r = gitCall(['remote', 'get-url', '--push', '--all', 'origin'], project);
  const lines = r.stdout.split('\n').filter((l) => l.trim() !== '');
  const remote = r.status === 0 && lines.length === 1 ? parseRemoteUrl(lines[0]) : null;
  const want = PR_URL_RE.exec(pr.url);
  const hostOk = remote !== null && want !== null && (remote.local ? process.env[LOCAL_OK_ENV] === '1' : remote.host === want[1].toLowerCase());
  if (!hostOk || remote.slug !== `${want[2]}/${want[3]}`.toLowerCase()) throw unverifiable('repo_invalid', pr.state);
}

/** The single delete call: a push with a lease on the merged head, then ONE more tip read (the push exit code alone proves nothing about GitHub). */
function deleteRef(pr, repo, project) {
  const ref = `refs/heads/${pr.head}`;
  const pushed = gitCall(['push', `--force-with-lease=${ref}:${pr.headOid}`, 'origin', '--delete', ref], project).status === 0;
  let after;
  try { after = readTip(repo, pr.head, project, pr.state); } catch (_e) { throw unverifiable('delete_failed', pr.state); }
  if (after === pr.headOid) throw unverifiable('delete_failed', pr.state); // still there at the merged head: outcome unknown
  if (after !== null && !pushed) throw refuse('branch_moved', pr.state);
  return pushed ? 'deleted' : 'already_gone';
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
  checkPushUrl(pr, opts.project);
  return { state: pr.state, result: deleteRef(pr, repo, opts.project) };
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
    if (process.env[LOCAL_OK_ENV] === '1') process.stderr.write('pr branch-delete: local push URL allowed\n');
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
