'use strict';

// `pr lane --pr <n> --repo <owner/name> --repo-dir <main clone dir> [--no-ci-evidence]` (spec 059 FR-001..FR-004, FR-008 and FR-009, threats T1 to T3, roadmap 066, redesign A).
// Decides from git objects only whether a PR may take the docs lane (a lane that starts no suites of the host's plan). The PR work tree is
// NOT opened or read: the trusted caller names the main clone, and every read is a plumbing call against that clone's object store.
//   - the repository must be in PR_LANE_REPOS (`repo_not_allowed`) and the clone must be plain (`repo_state_suspect`, pr-lane-repo-check.cjs);
//   - gh runs with `--repo`, in a neutral cwd, with an environment of HOME, PATH and the token only; it reads `pr view --json
//     baseRefName,baseRefOid,headRefOid` and `api repos/<repo>/branches/<base>` (the LIVE tip of the base): never PR text, never a ref name of the PR;
//   - only a base in PR_LANE_BASES can take the docs lane (`base_not_allowed`); the head, the live tip and baseRefOid must be in the store
//     (`not_fetched`: the caller fetches and retries) and the live tip must contain baseRefOid (`base_stale`); local origin/* refs are never used;
//   - a local `docs` verdict is confirmed by GitHub's own compare (pr-lane-compare.cjs: `compare_unreadable`, `compare_mismatch`);
//   - the diff is what GitHub's squash applies (merge-tree --write-tree of live tip and head, then diff-tree), see pr-lane-diff.cjs;
//   - the whole run has one deadline; every doubt is lane `full` with a reason from the fixed enum below; `full` is exit 0 as well.
// stdout (exit 0) is exactly one JSON object {lane, reason, files, head_sha, base_sha, base, base_oid, ci_evidence, carry}: `files` is the NUMBER of
// changed entries (a path of a PR is never echoed), `head_sha` the PR head (headRefOid: the merge must be bound to exactly this commit),
// `base_sha` the live base tip that was used, `base` the base branch name, `base_oid` the baseRefOid of the PR (empty strings until known).
// `ci_evidence` (FR-008) is `configured` only when the live base tip and the PR head carry the same valid `ci_evidence` value in
// `.a1/verify.json`, and never with --no-ci-evidence, under A1_GH_BIN, or after a refusal of the store checks or an earlier one; it is a hint
// for the choice of the lock, never a verdict (merge-check decides again). `carry` is `none` until a later wave computes it. exit 2: usage error ({ok:false, reason} on stdout).
// Reasons of lane `full`: disabled, repo_not_allowed, repo_state_suspect, ref_unresolved, base_not_allowed, not_fetched, base_stale,
// compare_unreadable, compare_mismatch, merge_conflict, merge_base_ambiguous, diff_unreadable, empty_diff, too_many_files, path_invalid, rename_or_copy, type_change, submodule,
// symlink, mode_change, path_outside_allowlist. Reason of lane `docs`: allowlisted.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { parseFlags } = require('./io.cjs');
const { emitExit } = require('./emit-exit.cjs');
const diff = require('./pr-lane-diff.cjs');
const { classify, isInvalidPath, inAllowlist, full, MAX_FILES } = require('./pr-lane-classify.cjs');
const { repoStateSuspect } = require('./pr-lane-repo-check.cjs');
const { compareProblem } = require('./pr-lane-compare.cjs');
const { parseCiEvidence } = require('./pr-ci-evidence.cjs');
const { canon } = require('./verify-base.cjs');
const { configTextAt, attrPairs } = require('./verify-config-file.cjs');

const PR_LANE_ENABLED = true;
const PR_LANE_BASES = Object.freeze(['main']);
const PR_LANE_REPOS = Object.freeze(['N3URAL-A1/a1-specforge', 'N3URAL-A1/ai-harness']);

const KNOWN_FLAGS = { pr: 'string', repo: 'string', 'repo-dir': 'string' };
const NO_CI_EVIDENCE_FLAG = 'no-ci-evidence';
const CI_CONFIG_FILE = '.a1/verify.json'; // for the notice only; the read itself is configTextAt
const CI_CONFIGURED = 'configured';
const CI_NOT_CONFIGURED = 'not_configured';
const NO_HINT_REASONS = Object.freeze(['ref_unresolved', 'diff_unreadable']); // the diff step could not read what it judges
const MAX_ARG_LENGTH = 4096;
const GH_MAX_BYTES = 1024 * 1024;
const GH_CWD = '/';
const GH_ENV_KEEP = Object.freeze(['HOME', 'PATH', 'GH_TOKEN', 'GITHUB_TOKEN']);
const PR_RE = /^[1-9][0-9]{0,8}$/;
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const BASE_RE = /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,200}$/;
const COMPARE_JQ = '{files: [.files[] | {filename, status} + (if has("previous_filename") then {previous_filename} else {} end)]}';
const EXIT_OK = 0;
const EXIT_USAGE = 2;

/** The environment of every gh call: HOME, PATH and the token variables only (no GH_REPO, GH_HOST, GH_CONFIG_DIR, enterprise token ...). */
function ghEnv() {
  const env = {};
  for (const k of GH_ENV_KEEP) if (process.env[k] !== undefined) env[k] = process.env[k];
  return env;
}

/**
 * One read-only gh call through the A1_GH_BIN seam (argv array, no shell) in a neutral cwd with the reduced environment, within what is left of
 * the deadline. Returns stdout, or null on any failure.
 */
function ghRead(args, deadline, name) {
  const left = deadline.remaining();
  const bin = process.env.A1_GH_BIN || 'gh';
  const r = left <= 0 ? null : spawnSync(bin, args, { cwd: GH_CWD, env: ghEnv(), shell: false, encoding: 'utf8', timeout: left, maxBuffer: GH_MAX_BYTES, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r !== null && !r.error && !r.signal && r.status === 0) return r.stdout || '';
  process.stderr.write(`pr lane: gh call failed: ${name || args[0]}\n`); // the name of the call only, never its output
  return null;
}

const isSha = (v) => typeof v === 'string' && diff.SHA_RE.test(v);

function parseObject(text) {
  if (text === null) return null;
  let doc;
  try { doc = JSON.parse(text); } catch (_e) { return null; }
  return doc !== null && typeof doc === 'object' && !Array.isArray(doc) ? doc : null;
}

/** A base branch name that is safe in a URL path and holds no revision syntax. */
function baseNameOk(base) {
  return typeof base === 'string' && BASE_RE.test(base) && !base.includes('..') && !base.includes('//') && !/[\/.]$/.test(base) && !base.endsWith('.lock');
}

/** { base, baseOid, headOid } from the one PR read, or null (reason `ref_unresolved`) for any failure or a value of the wrong shape. */
function readPrRefs(pr, repo, deadline) {
  const doc = parseObject(ghRead(['pr', 'view', pr, '--repo', repo, '--json', 'baseRefName,baseRefOid,headRefOid'], deadline, 'pr view'));
  if (doc === null || !baseNameOk(doc.baseRefName) || !isSha(doc.baseRefOid) || !isSha(doc.headRefOid)) return null;
  return Object.freeze({ base: doc.baseRefName, baseOid: doc.baseRefOid, headOid: doc.headRefOid });
}

/** The live tip of the base branch (`.commit.sha` of the branches API), or null. `base` was validated and is in PR_LANE_BASES. */
function readLiveTip(repo, base, deadline) {
  const doc = parseObject(ghRead(['api', `repos/${repo}/branches/${base}`], deadline, 'api branches'));
  const sha = doc !== null && doc.commit !== null && typeof doc.commit === 'object' ? doc.commit.sha : undefined;
  return isSha(sha) ? sha : null;
}

const EMPTY_FACTS = Object.freeze({ head_sha: '', base_sha: '', base: '', base_oid: '', ci_evidence: CI_NOT_CONFIGURED });

/** The compare of GitHub for a local `docs` verdict: the same verdict, or `full` with compare_unreadable / compare_mismatch. */
function confirmWithGithub(run, entries, local) {
  // The answer is projected at the source (--jq) to filename, status and, only when present, previous_filename: the full answer of a large docs
  // PR passes the 1 MiB cap of ghRead (a plain projection would give previous_filename: null, which the strict shape check refuses).
  const args = ['api', `repos/${run.opts.repo}/compare/${run.tip}...${run.head}`, '--jq', COMPARE_JQ];
  const problem = compareProblem(parseObject(ghRead(args, run.deadline, 'api compare')), entries);
  return problem === '' ? local : full(problem, local.files);
}

/** The diff part of the decision: { lane, reason, files }; a local `docs` is confirmed by GitHub's compare. `run` = { ctx, opts, tip, head, deadline }. */
function decideDiff(run) {
  const d = diff.squashDiff(run.ctx, run.tip, run.head);
  if (d.reason) return full(d.reason);
  if (d.overflow) return full('too_many_files', MAX_FILES + 1);
  const local = classify(d.entries);
  return local.lane === 'docs' ? confirmWithGithub(run, d.entries, local) : local;
}

/** The reasons the store alone gives: head, live tip or base commit missing (`not_fetched`), base not contained. '' when the store is fine. */
function storeProblem(ctx, pr, tip) {
  if (![pr.headOid, tip, pr.baseOid].every((oid) => diff.commitExists(ctx, oid))) return 'not_fetched';
  const anc = diff.isAncestor(ctx, pr.baseOid, tip);
  if (anc === 'no') return 'base_stale';
  return anc === 'yes' ? '' : 'diff_unreadable';
}

/** The canonical `ci_evidence` value of the committed `.a1/verify.json` of one commit, or null (no file, not JSON, no or an invalid key). */
function readCiEvidence(ctx, sha) {
  const git = (args) => { const r = diff.gitRun(ctx, args); return r.ok ? r.stdout.toString('utf8') : null; };
  const attrs = (name) => { const out = git(['check-attr', `--source=${sha}`, '-z', 'working-tree-encoding', 'filter', 'ident', '--', name]); return out === null ? null : attrPairs(out); };
  try {
    const text = configTextAt(null, sha, '', git, attrs);
    if (text === null) return null;
    const cfg = JSON.parse(text);
    return parseCiEvidence(cfg) === null ? null : canon(cfg.ci_evidence);
  } catch (_e) {
    process.stderr.write(`pr lane: ${CI_CONFIG_FILE} is not usable, ci_evidence is ${CI_NOT_CONFIGURED}\n`); // never its content: it is PR-controlled
    return null;
  }
}

/** `configured` only when the live base `tip` and the live `head` carry the same value; the flag and a gh override switch it off. */
function ciEvidenceState(ctx, opts, tip, head) {
  if (opts.noCiEvidence || process.env.A1_GH_BIN) return CI_NOT_CONFIGURED;
  const base = readCiEvidence(ctx, tip);
  return base !== null && readCiEvidence(ctx, head) === base ? CI_CONFIGURED : CI_NOT_CONFIGURED;
}

/** The whole decision: { lane, reason, files, head_sha, base_sha, base, base_oid, ci_evidence }, lane `full` / `disabled` when the switch is off. */
function decide(opts) {
  if (!PR_LANE_ENABLED) return { ...full('disabled'), ...EMPTY_FACTS };
  const deadline = diff.createDeadline(diff.LANE_DEADLINE_MS);
  if (!PR_LANE_REPOS.includes(opts.repo)) return { ...full('repo_not_allowed'), ...EMPTY_FACTS };
  let ctx = null;
  try {
    ctx = diff.createGitCtx(opts.repoDir, deadline);
    return decideIn(ctx, opts, deadline);
  } finally {
    if (ctx !== null) diff.disposeGitCtx(ctx);
  }
}

/** The decision with a git context (its scratch object directory is removed by the caller). */
function decideIn(ctx, opts, deadline) {
  if (repoStateSuspect(ctx)) return { ...full('repo_state_suspect'), ...EMPTY_FACTS };
  const pr = readPrRefs(opts.pr, opts.repo, deadline);
  if (pr === null) return { ...full('ref_unresolved'), ...EMPTY_FACTS };
  const facts = { ...EMPTY_FACTS, head_sha: pr.headOid, base: pr.base, base_oid: pr.baseOid };
  if (!PR_LANE_BASES.includes(pr.base)) return { ...full('base_not_allowed'), ...facts };
  const tip = readLiveTip(opts.repo, pr.base, deadline);
  if (tip === null) return { ...full('ref_unresolved'), ...facts };
  const known = { ...facts, base_sha: tip };
  const problem = storeProblem(ctx, pr, tip);
  if (problem !== '') return { ...full(problem), ...known };
  const verdict = decideDiff(Object.freeze({ ctx, opts, tip, head: pr.headOid, deadline }));
  // after the lane verdict, so that this hint never takes time from it
  const ciEvidence = NO_HINT_REASONS.includes(verdict.reason) ? CI_NOT_CONFIGURED : ciEvidenceState(ctx, opts, tip, pr.headOid);
  return { ...verdict, ...known, ci_evidence: ciEvidence };
}

function usageError(reason) {
  const err = new Error(reason);
  err.laneUsage = true;
  return err;
}

/** The clone dir must be absolute, canonical (no symlink, no `..`, no trailing slash) and hold a real `.git` directory (not a gitfile). */
function checkRepoDir(dir) {
  const ok = path.isAbsolute(dir) && fs.existsSync(dir) && fs.realpathSync(dir) === dir;
  let dotGit = null;
  try { dotGit = ok ? fs.lstatSync(path.join(dir, '.git')) : null; } catch (_e) { dotGit = null; }
  if (dotGit === null || !dotGit.isDirectory()) throw usageError('usage');
}

function parseArgs(args) {
  const flags = parseFlags(args, { ...KNOWN_FLAGS, [NO_CI_EVIDENCE_FLAG]: 'bool' });
  if (flags._.length > 0) throw usageError('usage');
  for (const name of Object.keys(KNOWN_FLAGS)) { // a repeated flag is ambiguous: parseFlags would silently keep the last one
    if (args.filter((a) => a === `--${name}` || a.startsWith(`--${name}=`)).length > 1) throw usageError('usage');
    const v = flags[name];
    if (typeof v !== 'string' || v === '' || v.length > MAX_ARG_LENGTH || v.includes('\0')) throw usageError('usage');
  }
  if (!PR_RE.test(flags.pr) || !REPO_RE.test(flags.repo)) throw usageError('usage');
  checkRepoDir(flags['repo-dir']);
  return { pr: flags.pr, repo: flags.repo, repoDir: flags['repo-dir'], noCiEvidence: flags[NO_CI_EVIDENCE_FLAG] === true };
}

/** The exact JSON object of FR-001 (with the base binding the later waves recheck). */
function render(v) {
  return {
    lane: v.lane, reason: v.reason, files: v.files, head_sha: v.head_sha, base_sha: v.base_sha, base: v.base, base_oid: v.base_oid,
    ci_evidence: v.ci_evidence, carry: 'none',
  };
}

/** @param {string[]} rest */
function cmdPrLane(rest) {
  try {
    if (process.env.A1_GH_BIN) process.stderr.write(`pr lane: gh from A1_GH_BIN=${process.env.A1_GH_BIN.replace(/[\u0000-\u001f\u007f]/g, '?')}\n`);
    const opts = parseArgs(rest);
    const out = render(decide(opts));
    return emitExit(EXIT_OK, `${JSON.stringify(out)}\n`, `pr lane: ${out.lane} (${out.reason})\n`);
  } catch (e) {
    const reason = e && e.laneUsage ? e.message : 'internal';
    return emitExit(EXIT_USAGE, `${JSON.stringify({ ok: false, reason })}\n`, `pr lane: ${reason}\n`);
  }
}

// decide(opts) is the entry of a direct caller: opts = { pr, repo, repoDir, noCiEvidence }. The caller validates them as parseArgs does (decide
// does not) and passes noCiEvidence; the kill switch is applied inside.
module.exports = { cmdPrLane, decide, classify, isInvalidPath, inAllowlist, ghRead, baseNameOk, PR_LANE_ENABLED, PR_LANE_BASES, PR_LANE_REPOS };
