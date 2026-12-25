'use strict';

// CI-evidence shortcut of `pr merge-check`: when the project opted in (`.a1/verify.json` key `ci_evidence`) and GitHub CI is green
// on the exact PR head, the local suite runs (head and merge-base) are skipped. Pure decision logic; the gh seam is injected.
// `ci_evidence` = { workflow: <GitHub Actions workflow name>, checks: [non-empty names], unchanged?: [repo-relative paths], full_only?: [job names] }.
// `full_only` names jobs that run only in the manual full run (workflow_dispatch): their `skipping` entry in a pull_request run is neutral,
// not a reason to fall back to the local run. A full_only job that is red/pending/cancelled still counts as such.
// Read from the committed HEAD, and it must equal the one at the tip of the base ref (a PR cannot opt itself in).
// Only entries of that workflow, event pull_request, linked to github.com/.../actions/runs/ count (commit statuses and other apps are ignored).
// Only for plans without a counting reporter (those verdicts exist only in `verify run`). EVERY counted entry must pass (`checks` is the minimum set that must be present). Under an A1_GH_BIN override there is no shortcut.
// Any doubt (config or protected path changed, a configured check missing/duplicated, git failure) means NO shortcut: the local run.

const path = require('path');
const { spawnSync } = require('child_process');
const { VerifyError } = require('./verify-run.cjs');
const vb = require('./verify-base.cjs');
const W = require('./verify-wrapper.cjs');

const CONFIG_FILE = '.a1/verify.json';
const ALLOWED_KEYS = Object.freeze(['workflow', 'checks', 'unchanged', 'full_only']);
const RUN_LINK_PREFIX = 'https://github.com/';
const RUN_LINK_PART = '/actions/runs/';
const PR_EVENT = 'pull_request';
const MAX_ENTRIES = 200;
const MAX_NAME_LENGTH = 512;
const GIT_TIMEOUT_MS = 60 * 1000;

function bad(msg) { return new VerifyError('bad_config', `.a1/verify.json ci_evidence: ${msg}`); }

function checkName(v, where) {
  if (typeof v !== 'string' || v.trim() === '' || v.length > MAX_NAME_LENGTH || v.includes('\0')) throw bad(`${where} needs a non-empty string`);
}

function checkRelPath(v, where) {
  checkName(v, where);
  if (v.startsWith('/') || v.startsWith('-') || v.startsWith(':') || v.includes('\\') || /^[A-Za-z]:/.test(v) || v.split('/').includes('..')) throw bad(`${where} must be a repo-relative path without ".." (got ${JSON.stringify(v)})`);
}

/**
 * Validate the `ci_evidence` value of a parsed verify.json (undefined = not configured).
 * @returns {{workflow: string, checks: string[], unchanged: string[], full_only: string[]}|null}
 */
function parseCiEvidence(cfg) {
  if (cfg === null || cfg === undefined || typeof cfg !== 'object' || cfg.ci_evidence === undefined) return null;
  const ev = cfg.ci_evidence;
  if (ev === null || typeof ev !== 'object' || Array.isArray(ev)) throw bad('must be an object');
  for (const k of Object.keys(ev)) if (!ALLOWED_KEYS.includes(k)) throw bad(`unknown key ${JSON.stringify(k)}`);
  checkName(ev.workflow, 'workflow');
  if (!Array.isArray(ev.checks) || ev.checks.length === 0 || ev.checks.length > MAX_ENTRIES) throw bad('checks must be a non-empty array');
  ev.checks.forEach((c, i) => checkName(c, `checks[${i}]`));
  const unchanged = ev.unchanged === undefined ? [] : ev.unchanged;
  if (!Array.isArray(unchanged) || unchanged.length > MAX_ENTRIES) throw bad('unchanged must be an array');
  unchanged.forEach((p, i) => checkRelPath(p, `unchanged[${i}]`));
  const fullOnly = ev.full_only === undefined ? [] : ev.full_only;
  if (!Array.isArray(fullOnly) || fullOnly.length > MAX_ENTRIES) throw bad('full_only must be an array');
  fullOnly.forEach((n, i) => checkName(n, `full_only[${i}]`));
  if (fullOnly.some((n) => ev.checks.includes(n))) throw bad('full_only must not repeat a name of checks');
  return { workflow: ev.workflow, checks: [...ev.checks], unchanged: [...unchanged], full_only: [...fullOnly] };
}

/** True when any of the paths differs between the commits (as written or in plain form), or is reached through a link at one of them; any failure counts as changed. */
function pathsChanged(project, baseSha, paths) {
  if (paths.length === 0) return false;
  const r = spawnSync('git', ['-C', project, '--literal-pathspecs', 'diff', '--quiet', baseSha, 'HEAD', '--', ...paths, ...paths.map((p) => path.posix.normalize(p).replace(/\/$/, ''))], { shell: false, stdio: 'ignore', timeout: GIT_TIMEOUT_MS, env: vb.verifyGitEnv(project) });
  return r.error || r.status !== 0 || W.anyThroughLink(project, [baseSha, 'HEAD'], paths);
}

const BUCKET_PASS = 'pass';
const BUCKET_PENDING = 'pending';
const BUCKET_SKIPPING = 'skipping';
const BUCKETS_RED = Object.freeze(['fail', 'cancel']);

/** An entry counts as CI evidence only when it is a pull_request run of the configured workflow on github.com. */
function isCounted(c, workflow) {
  return !!c && typeof c.name === 'string' && c.workflow === workflow && c.event === PR_EVENT
    && typeof c.link === 'string' && c.link.startsWith(RUN_LINK_PREFIX) && c.link.includes(RUN_LINK_PART);
}

/** Reasons from the counted entries: every one must pass; a configured name that is absent while something is pending is pending. */
function judge(evidence, counted) {
  const bucket = (c) => (typeof c.bucket === 'string' ? c.bucket : 'fail');
  const names = new Set(counted.map((c) => c.name));
  const listedBad = (c) => evidence.checks.includes(c.name);
  const reasons = [];
  for (const c of counted) {
    const b = bucket(c);
    if (b === BUCKET_PASS) continue;
    if (b === BUCKET_SKIPPING && (evidence.full_only || []).includes(c.name)) continue; // runs only in the manual full run
    if (b === BUCKET_PENDING) reasons.push({ reason: 'ci_check_pending', check: c.name });
    else if (BUCKETS_RED.includes(b) || listedBad(c)) reasons.push({ reason: 'ci_check_red', check: c.name });
    else return { fallback: 'workflow_entry_not_pass' }; // an unlisted skipped job: not proof, run locally
  }
  const missing = evidence.checks.filter((n) => !names.has(n));
  if (missing.length > 0 && !counted.some((c) => bucket(c) === BUCKET_PENDING)) return { fallback: 'check_missing' };
  for (const n of missing) reasons.push({ reason: 'ci_check_pending', check: n });
  return { reasons };
}

/**
 * True when a file the base wrapper executes (declared guard_paths with their symlink targets, every file below the wrapper dir) differs
 * between the merge-base and HEAD. An unusable wrapper source (git failure, missing dir, escaping symlink) counts as changed: the local run
 * then reports the real error. No wrapper at the base: false.
 */
function wrapperFilesDiffer(project, baseSha, baseCfg) {
  const policy = W.wrapperPolicy(baseCfg);
  if (!policy.declared) return false;
  try {
    W.assertSource(project, baseSha, policy); // a wrapper that cannot be exported (missing dir, escaping symlink) is for the local run to report
    return W.wrapperFilesChange(project, baseSha, 'HEAD', W.effectiveGuardPaths(project, policy, [baseSha, 'HEAD'])) !== null;
  } catch (_e) { return true; }
}

/**
 * @param {{project:string, baseSha:string, baseCfg:(object|null|undefined), evidence:object|null, baseEvidence:object|null|undefined, baseUnreadable:boolean, disabled:boolean,
 *   override:boolean, hasCountingReporter:()=>boolean, listChecks:()=>(Array|null)}} a
 *   baseEvidence = raw ci_evidence of the base ref tip (undefined = none there); listChecks = all PR checks as gh reports them, or null when gh reports none.
 * @returns {{used:boolean, why:string, checks:object[], reasons:object[]}}
 */
function decide(a) {
  const no = (why, checks = []) => ({ used: false, why, checks, reasons: [] });
  if (a.evidence === null) return no('not_configured');
  if (a.disabled) return no('disabled_by_flag');
  if (a.override) return no('gh_override');
  if (a.baseUnreadable || a.baseEvidence === undefined) return no('base_not_configured');
  if (vb.canon(a.baseEvidence) !== vb.canon(a.rawEvidence)) return no('base_config_differs');
  if (pathsChanged(a.project, a.baseSha, [CONFIG_FILE])) return no('verify_config_changed');
  if (pathsChanged(a.project, a.baseSha, a.evidence.unchanged)) return no('protected_path_changed');
  if (wrapperFilesDiffer(a.project, a.baseSha, a.baseCfg)) return no('wrapper_files_changed'); // spec 037 FR-008: only `verify run` reports and gates a changed wrapper file
  if (a.hasCountingReporter()) return no('counting_reporter'); // skip_increase, zero_tests, implausible_crash, retry and --bug exist only in `verify run`
  const list = a.listChecks();
  if (!Array.isArray(list)) return no('check_missing');
  const counted = list.filter((c) => isCounted(c, a.evidence.workflow));
  const seen = counted.map((c) => ({ name: c.name, bucket: typeof c.bucket === 'string' ? c.bucket : 'fail' }));
  if (a.evidence.checks.some((n) => counted.filter((c) => c.name === n).length > 1)) return no('check_missing', seen);
  const j = judge(a.evidence, counted);
  if (j.fallback) return no(j.fallback, seen);
  return { used: true, why: 'ok', checks: seen, reasons: j.reasons };
}

module.exports = { parseCiEvidence, decide, pathsChanged };
