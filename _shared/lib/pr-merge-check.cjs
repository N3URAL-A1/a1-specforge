'use strict';

// `pr merge-check --pr <n> [--base <ref>] [--bug <id>] [--project <dir>] [--slug <project>]`
// (spec 017 FR-036, FR-037, FR-016, FR-025). The last code check before `gh pr merge`.
//   exit 0  nothing red: suites pass (or are red on the base too AND reported with --bug that resolves),
//           no required check red/pending, flaky_base not grown, no pending/overturned/self-reviewed disposition,
//           local HEAD == the PR head (gh headRefOid) on a clean tree, dispositions committed, fidelity and live-probes config unchanged or cleared by a reviewed config_change disposition
//   exit 1  at least one reason; every reason is named in `reasons[]` on stdout
//   exit 2  usage, unreadable state, gh failure, unresolvable base (stdout JSON {ok:false,error,message})
// It runs `verify run --base` in process with noCache (a head cache file is forgeable by the branch author, SEC review round C);
// no nested gate-log line: only the facade logs.
// `gh` is called through the binary seam `A1_GH_BIN` (default `gh`), argv array, no shell. An override is announced on stderr
// (`pr merge-check: gh from A1_GH_BIN=<path>`) and reported as `gh_bin: "override"` (SEC-4).
// The report's `head_sha` is the commit `gh pr merge --match-head-commit` must pin (SEC-1).

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { parseFlags, peekVaultRoot, parseFrontmatter } = require('./io.cjs');
const { emitExit } = require('./emit-exit.cjs');
const { VerifyError, runVerify, resolveCommands, gitSource } = require('./verify-run.cjs');
const hostLib = require('./verify-host.cjs');
const vb = require('./verify-base.cjs');
const { resolveMergeBase, flakyBaseGrown } = vb;
const { pendingOrOverturned, reviewIntegrity, retiredBetween, entriesAt, DispositionError } = require('./disposition-store.cjs');
const G = require('./pr-merge-guards.cjs');
const CE = require('./pr-ci-evidence.cjs');
const { redNames } = require('./verify-red-output.cjs');
const PV = require('./pr-merge-verlauf.cjs');

const KNOWN_FLAGS = { pr: 'string', base: 'string', bug: 'string', project: 'string', slug: 'string', 'no-ci-evidence': 'bool', 'known-good-hull': 'string' };
const MAX_ARG_LENGTH = 4096;
const GH_TIMEOUT_MS = 60 * 1000;
const GH_MAX_BYTES = 8 * 1024 * 1024;
const PR_RE = /^[1-9][0-9]{0,8}$/;
const BUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/;
const { SLUG_RE, projectSlug } = require('./project-slug.cjs');
const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,200}$/;
const GREEN_BUCKETS = Object.freeze(['pass', 'skipping']);
const PENDING_BUCKET = 'pending';
// gh has exactly two wordings here (cli/cli pkg/cmd/pr/checks/checks.go:303 and :308):
//   no checks reported on the '<branch>' branch            — the repo has no PR check at all
//   no required checks reported on the '<branch>' branch   — checks exist, none is required
// Both mean zero required checks (the merge check then rests on the local suites). Matched
// per line (/m) because a pager warning can precede the message on its own line, and anchored
// at both ends so a gh failure that merely CONTAINS the sentence (an HTTP 5xx body, say) stays
// a gh_failed instead of being read as "nothing required". The branch segment is `.*`, not a
// quote-free class: git accepts an apostrophe in a branch name ("rob's-fix") and gh
// interpolates it unescaped, so a quote-free class would reject the genuine message and block
// a legitimate merge. `.` cannot cross a newline, so the per-line guarantee is unchanged.
const NO_REQUIRED_RE = /^no (required )?checks reported on the '.*' branch\s*$/m;

class MergeCheckError extends Error {
  constructor(reason, message) { super(message || reason); this.reason = reason; }
}

/** Report a failure and exit 2 once the streams drained. Callers `return fail2(...)`. */
function fail2(reason, message) {
  return emitExit(2, `${JSON.stringify({ ok: false, error: reason, message })}\n`, `pr merge-check: ${reason}: ${message}\n`);
}

function parseArgs(args) {
  const flags = parseFlags(args, KNOWN_FLAGS);
  if (flags._.length > 0) throw new MergeCheckError('usage', `unexpected argument ${JSON.stringify(flags._[0])}`);
  for (const [k, v] of Object.entries(flags)) {
    if (k !== '_' && k !== 'no-ci-evidence' && (typeof v !== 'string' || v === '' || v.length > MAX_ARG_LENGTH || v.includes('\0'))) throw new MergeCheckError('usage', `--${k} needs a plain value`);
  }
  if (!PR_RE.test(flags.pr || '')) throw new MergeCheckError('usage', '--pr <number> is required (a positive integer)');
  if (flags.bug !== undefined && !BUG_RE.test(flags.bug)) throw new MergeCheckError('usage', '--bug must be a plain fix-report id (letters, digits, dot, dash, underscore)');
  if (flags.slug !== undefined && !SLUG_RE.test(flags.slug)) throw new MergeCheckError('usage', '--slug must be a plain project slug');
  return { pr: flags.pr, base: flags.base, bug: flags.bug, slug: flags.slug, noCiEvidence: flags['no-ci-evidence'] === true, knownGoodHull: flags['known-good-hull'], project: path.resolve(process.cwd(), flags.project || '.') };
}

/** Runs the gh seam. Returns { status, stdout, stderr }; a binary that cannot start is a MergeCheckError (exit 2). */
function runGh(args, cwd) {
  const bin = process.env.A1_GH_BIN || 'gh';
  const r = spawnSync(bin, args, { cwd, shell: false, encoding: 'utf8', timeout: GH_TIMEOUT_MS, maxBuffer: GH_MAX_BYTES, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.error) throw new MergeCheckError('gh_failed', `cannot run ${bin}: ${r.error.code || r.error.message}`);
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

function parseJsonOrNull(text) {
  try { return JSON.parse(text); } catch (_e) { return null; }
}

/** Required checks of the PR on head: { red:[names], pending:[names], total }. gh exits 1/8 with JSON for red/pending. */
function requiredChecks(pr, cwd) {
  const r = runGh(['pr', 'checks', pr, '--required', '--json', 'name,bucket,state'], cwd);
  const list = parseJsonOrNull(r.stdout);
  if (!Array.isArray(list)) {
    if (NO_REQUIRED_RE.test(r.stderr) && r.stdout.trim() === '') return { red: [], pending: [], total: 0 };
    throw new MergeCheckError('gh_failed', `gh pr checks gave no JSON list (exit ${r.status}): ${r.stderr.trim().slice(0, 200)}`);
  }
  return classifyChecks(list);
}

/** { red:[names], pending:[names], total } of a gh check list; an unknown shape fails closed (red). */
function classifyChecks(list) {
  const name = (c) => (c && typeof c.name === 'string' ? c.name : '(unnamed check)');
  const bucket = (c) => (c && typeof c.bucket === 'string' ? c.bucket : 'fail'); // unknown shape fails closed
  return {
    red: list.filter((c) => bucket(c) !== PENDING_BUCKET && !GREEN_BUCKETS.includes(bucket(c))).map(name),
    pending: list.filter((c) => bucket(c) === PENDING_BUCKET).map(name),
    total: list.length,
  };
}

/** All checks of the PR (not only required ones) for the CI-evidence shortcut; null = gh reports no checks at all. */
function allChecks(pr, cwd) {
  const r = runGh(['pr', 'checks', pr, '--json', 'name,bucket,state,workflow,event,link'], cwd);
  const list = parseJsonOrNull(r.stdout);
  if (Array.isArray(list)) return list;
  if (NO_REQUIRED_RE.test(r.stderr) && r.stdout.trim() === '') return null;
  throw new MergeCheckError('gh_failed', `gh pr checks gave no JSON list (exit ${r.status}): ${r.stderr.trim().slice(0, 200)}`);
}

/** True when the committed head has a workflow with a pull_request / pull_request_target trigger (a repo without CI keeps 'nothing reported: ok'). Textual, not a YAML parse. */
function repoHasPrWorkflow(project) {
  const names = vb.gitPinned(project, ['ls-tree', '--full-tree', '--name-only', 'HEAD', '--', '.github/workflows/']); // repo-root paths, like `git show HEAD:<path>`
  if (names === null) return false;
  return names.split('\n').filter((n) => /\.ya?ml$/.test(n)).some((n) => {
    const text = vb.gitPinned(project, ['show', `HEAD:${n}`]);
    return text !== null && /(^|\n)[ \t]*(["']?on["']?[ \t]*:[^\n]*\bpull_request(_target)?\b|["']?pull_request(_target)?["']?[ \t]*:|-[ \t]*["']?pull_request(_target)?["']?[ \t]*(\r?\n|$))/.test(text);
  });
}

/**
 * A PR whose CI is no evidence (the local run decides; a hull PR is checked whole and locally, CI runs the real-hull cases as named SKIPs) must still
 * not be red: `gh pr checks --required` sees only the checks the repo lists as required (here only `checks`, `main` has no branch protection), so a red
 * fixtures job went unseen with --no-ci-evidence. Reads ALL checks; none red, none pending. "No check reported at all" is refused when the repo has CI
 * (see `repoHasPrWorkflow`), never keyed to a flag: a broken workflow file, a paths filter or an outage reports nothing and must not read as green.
 */
function hullCiChecks(pr, cwd) {
  const list = allChecks(pr, cwd);
  if (list === null || list.length === 0) return { red: [], pending: [], total: 0 };
  return classifyChecks(list);
}

/** The PR head commit gh reports (headRefOid): the commit a merge would take. */
function prHeadSha(pr, cwd) {
  const r = runGh(['pr', 'view', pr, '--json', 'headRefOid'], cwd);
  const info = parseJsonOrNull(r.stdout);
  const oid = info && typeof info.headRefOid === 'string' ? info.headRefOid : '';
  if (r.status !== 0 || !G.SHA_RE.test(oid)) throw new MergeCheckError('gh_failed', 'gh pr view gave no headRefOid (40 hex)');
  return oid;
}

/** The PR base ref: `--base`, else the PR's base branch from gh (origin/<name> first, then <name>). */
function resolveBaseRef(opts) {
  if (opts.base !== undefined) return opts.base;
  const r = runGh(['pr', 'view', opts.pr, '--json', 'baseRefName'], opts.project);
  const info = parseJsonOrNull(r.stdout);
  const name = info && typeof info.baseRefName === 'string' ? info.baseRefName : '';
  if (r.status !== 0 || !BRANCH_RE.test(name)) throw new MergeCheckError('base_unresolved', 'gh pr view gave no base branch; pass --base <ref>');
  return vb.gitPinned(opts.project, ['rev-parse', '--verify', `origin/${name}^{commit}`]) !== null ? `origin/${name}` : name;
}

const BUG_REPORT_TYPE = 'bug-report';
const BASE_RED_HINT = 're-run with --bug <fix-report-id> on the first run';
// Spec 047 (FR-003): a command that exited 98 outside the hull refused to run on purpose (a sandbox guard); the fix is a different start, never --bug.
const NEEDS_HULL_REASON = 'needs_hull';
const NEEDS_HULL_HINT = 'the suite refused to run outside a sandbox (exit 98): start pr merge-check inside the outer-sandbox hull, e.g. A1_OUTER_GH=1 A1_OUTER_NETWORK=1 bash <a1-specforge>/_shared/bin/outer-sandbox.sh <worktree> --ro-path <a1-specforge> -- node <a1-specforge>/_shared/a1-tools.cjs pr merge-check --pr <n>; own, reviewed code only (A1_OUTER_GH=1 exposes the gh token to the suites)';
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

/**
 * Does `--bug <id>` resolve to an a1-fix report? Vault `project/<slug>/fixes/<id>.md` (read-only peek) or the repo's
 * `.a1/fixes/<id>.md` AS COMMITTED AT THE BASE: a report the branch itself adds proves nothing (SEC-6).
 */
function bugResolves(opts, baseSha) {
  const stem = opts.bug.replace(/\.md$/, '');
  if (stem.endsWith('.postmortem')) return false; // a postmortem is not the fix report
  const peek = peekVaultRoot();
  const slug = projectSlug(opts);
  if (peek && slug !== null && isFixReportText(readFileOrNull(path.join(peek.root, 'project', slug, 'fixes', `${stem}.md`)))) return true;
  return !!baseSha && isFixReportText(vb.gitPinned(opts.project, ['show', `${baseSha}:.a1/fixes/${stem}.md`]));
}

/** Reasons from a flaky_base change: the head's .a1/verify.json lists ids the base's did not. */
function flakyBaseReasons(project, baseSha) {
  const baseText = vb.gitPinned(project, ['show', `${baseSha}:.a1/verify.json`]);
  const headText = vb.gitPinned(project, ['show', 'HEAD:.a1/verify.json']); // the committed head, never the working tree
  return flakyBaseGrown(baseText, headText).map((id) => ({ reason: 'flaky_base_grown', id }));
}

/** Spec 047 FR-003: the refused commands as one blocking reason (sorted unique ids), or null when none refused. */
function needsHullReason(record) {
  const ids = [...new Set(record.commands.filter((c) => c.reason === NEEDS_HULL_REASON).map((c) => c.id))].sort();
  return ids.length === 0 ? null : { reason: NEEDS_HULL_REASON, commands: ids, hint: NEEDS_HULL_HINT };
}

/** suites.flaky[] of the report: the first entry of each command carries the names of its red first run (one command can have 100 ids). record.flaky itself (read by verify check) stays as it is. */
function namedFlaky(record) {
  const tailOf = (id) => (record.commands.find((c) => c.id === id) || {}).first_run_output_tail;
  return record.flaky.map((f, i) => (record.flaky.findIndex((x) => x.command === f.command) === i ? { ...f, ...redNames(tailOf(f.command)) } : f));
}

function suiteReasons(record, bugOk, bug) {
  const out = [];
  const refused = needsHullReason(record);
  if (refused !== null) out.push(refused);
  if (record.verdict !== 'pass') {
    // FR-004: a refused command is named under needs_hull only; suite_red_on_head stays only when another cause remains
    const causes = record.reasons.filter((r) => r !== NEEDS_HULL_REASON);
    const failed = record.commands.filter((c) => c.reason !== null && c.reason !== NEEDS_HULL_REASON).map((c) => ({ command: c.id, cause: c.reason, ids: c.failed_ids, ...redNames(c.output_tail) })); // no first-run fallback: after a green retry suites.flaky[] holds those names
    if (refused === null || failed.length > 0 || causes.length > 0) out.push({ reason: 'suite_red_on_head', causes, failed });
  }
  // spec 028 FR-005: a red-on-base-and-head command listed in env_red for this platform is named under suites.env_red, not here
  const excused = new Set((record.env_red || []).map((e) => e.id));
  const preRed = record.pre_existing_red.filter((p) => !excused.has(p.command));
  if (preRed.length > 0) {
    if (bug === undefined) out.push({ reason: 'base_red_unreported', red_on_base_and_head: preRed, hint: BASE_RED_HINT });
    else if (!bugOk) out.push({ reason: 'bug_unresolved', bug, red_on_base_and_head: preRed });
  }
  return out;
}

function ghBinMode() { return process.env.A1_GH_BIN ? 'override' : 'default'; }

/** The reasons of the pinning guards (head, committed dispositions, self review, config files: fidelity.json, live-probes.yaml) plus what the report must log. */
function guardReasons(opts, baseSha) {
  const prHead = prHeadSha(opts.pr, opts.project);
  const head = G.headReasons(opts.project, prHead);
  if (head === null) throw new MergeCheckError('git_failed', 'cannot read HEAD or git status of the project');
  const integrity = reviewIntegrity(opts.project, baseSha, 'HEAD');
  const config = G.configChangeChecks(opts.project, baseSha, entriesAt(opts.project, 'HEAD'));
  return {
    prHead,
    reasons: [...head.reasons, ...G.dispositionsUncommitted(opts.project), ...integrity.selfReviewed, ...config.reasons],
    upheld: integrity.upheld,
    retired: retiredBetween(opts.project, baseSha, 'HEAD'),
  };
}

/** The --phase of the call: the hook's scope, else the argv itself (an intent child has no hook scope); null when the call has none. */
function scopeOfCall(argv) {
  const hook = require('./gate-log.cjs').currentScope();
  if (hook) return hook;
  try { return require('./gate-log.cjs').stripPhase(argv).scope; } catch (e) { throw new MergeCheckError('usage', '--phase is not a valid scope'); }
}

/** Spec 057 FR-018: the Review-Verlauf block of the PR body against the gate record; a gh failure, an unreadable createdAt or an untrusted chain is exit 2. */
function verlaufCheck(opts) {
  try {
    return PV.verlaufReasons({ pr: opts.pr, project: opts.project, runGh, scope: scopeOfCall(process.argv.slice(2)) });
  } catch (e) {
    if (e instanceof PV.VerlaufError) throw new MergeCheckError(e.reason, e.message);
    throw e;
  }
}

/** Does any command of the HEAD plan have a counting reporter (kind other than none)? An unresolvable plan counts as yes. */
function headPlanCounts(project, rawCfg) {
  try { return resolveCommands(project, rawCfg, gitSource(project, 'HEAD')).commands.some((c) => c.kind !== 'none'); } catch (_e) { return true; }
}

/** ci_evidence path (no local run): hint naming the host-specific ids of the committed head plan; [] when none or unreadable. */
function ciHostHints(project) {
  let cfg = null;
  try { cfg = vb.parseVerifyJson(vb.gitPinned(project, ['show', 'HEAD:.a1/verify.json']), 'head'); } catch (_e) { return []; }
  return hostLib.ciSkipHints(hostLib.hostSpecificIds(cfg));
}

/** The CI-evidence decision: head config from HEAD, base config from the tip of the base ref; no shortcut under a gh override. */
function ciDecision(opts, baseRef, baseSha) {
  if (opts.noCiEvidence) return { used: false, why: 'disabled_by_flag', checks: [], reasons: [] }; // the forced local run never parses ci_evidence
  const raw = vb.parseVerifyJson(vb.gitPinned(opts.project, ['show', 'HEAD:.a1/verify.json']), 'head'); // the committed head, never the working tree
  const evidence = CE.parseCiEvidence(raw);
  let baseEvidence;
  let baseCfg = null;
  let baseUnreadable = false;
  if (evidence !== null) {
    const baseText = vb.gitPinned(opts.project, ['show', `${baseRef}:.a1/verify.json`]);
    try { const b = baseText === null ? null : vb.parseVerifyJson(baseText, 'base'); baseEvidence = b && typeof b === 'object' ? b.ci_evidence : undefined; } catch (_e) { baseUnreadable = true; }
  }
  if (evidence !== null && !baseUnreadable) { // the wrapper that judges the run is the MERGE-BASE one (not the tip of the base ref)
    const mbText = vb.gitPinned(opts.project, ['show', `${baseSha}:.a1/verify.json`]);
    try { baseCfg = mbText === null ? null : vb.parseVerifyJson(mbText, 'base'); } catch (_e) { baseUnreadable = true; }
  }
  return CE.decide({
    project: opts.project, baseSha, baseCfg, evidence, rawEvidence: evidence === null ? undefined : raw.ci_evidence, baseEvidence, baseUnreadable,
    disabled: false, hasCountingReporter: () => headPlanCounts(opts.project, raw), override: !!process.env.A1_GH_BIN, listChecks: () => allChecks(opts.pr, opts.project),
  });
}

/** @returns {{exit:number, report:object}}; throws VerifyError / MergeCheckError / DispositionError (exit 2). */
function mergeCheck(opts) {
  vb.hostGitPins(opts.project); // spec 043 FR-007: the host-side git pins (git dir, common dir, work tree) are taken before any suite runs
  const baseRef = resolveBaseRef(opts);
  const baseSha = resolveMergeBase(opts.project, baseRef);
  const guards = guardReasons(opts, baseSha);
  const verlaufRes = verlaufCheck(opts); // cheap and early; the reasons join the report at the end, so a red block is also named on stderr now (m1)
  if (verlaufRes.reasons.length > 0) process.stderr.write(`pr merge-check: review verlauf not green: ${verlaufRes.reasons.map((x) => x.reason).join(',')}\n`);
  const ci = ciDecision(opts, baseRef, baseSha);
  const record = ci.used
    ? { verdict: 'ci_evidence', cache: null, pre_existing_red: [], flaky: [], config_changed: null, suite_removed: null, head_sha: guards.prHead, commands: [], host: null, skipped_on_host: null, hints: ciHostHints(opts.project) }
    : runVerify({ project: opts.project, base: baseRef, noCache: true, lazyBase: true, runner: true, knownGoodHull: opts.knownGoodHull });
  const checks = requiredChecks(opts.pr, opts.project);
  // Whenever the CI is no evidence (the local run decides): the PR's CI must still not be red. ALL checks, read AFTER the local run (like the required checks): right after a push the fixtures jobs are not yet registered.
  // Not keyed to --known-good-hull: a protection that depends on the caller remembering a flag is none (PR 243 hole, reopened by the review of the first fix).
  const hullCi = !ci.used ? hullCiChecks(opts.pr, opts.project) : null;
  const headMoved = (ci.used || hullCi !== null) && prHeadSha(opts.pr, opts.project) !== guards.prHead; // TOCTOU: CI was read for a head that is no longer the PR head
  const bugOk = opts.bug !== undefined && bugResolves(opts, baseSha);
  const reasons = [
    ...guards.reasons,
    ...verlaufRes.reasons,
    ...(headMoved ? [{ reason: 'head_moved', was: guards.prHead }] : []),
    ...(ci.used ? ci.reasons : suiteReasons(record, bugOk, opts.bug)),
    ...checks.red.map((name) => ({ reason: 'required_check_red', check: name })),
    ...checks.pending.map((name) => ({ reason: 'required_check_pending', check: name })),
    ...(hullCi === null ? [] : [
      ...hullCi.red.filter((name) => !checks.red.includes(name)).map((name) => ({ reason: 'ci_red_hull_pr', check: name })), // a required check is named once
      ...hullCi.pending.filter((name) => !checks.pending.includes(name)).map((name) => ({ reason: 'ci_pending_hull_pr', check: name })),
      // "no check at all" refuses when the repo has CI (a pull_request workflow at HEAD) or with --known-good-hull; a repo without any workflow keeps the old contract (nothing required: ok)
      ...(hullCi.total === 0 && (opts.knownGoodHull !== undefined || repoHasPrWorkflow(opts.project)) ? [{ reason: 'ci_missing_hull_pr' }] : []),
    ]),
    ...flakyBaseReasons(opts.project, baseSha),
    ...pendingOrOverturned(opts.project, baseSha, 'HEAD'),
  ];
  const report = {
    ok: reasons.length === 0, pr: Number(opts.pr), base: baseRef, base_sha: baseSha, head_sha: record.head_sha, gh_bin: ghBinMode(), reasons,
    suites: {
      lock_wait_ms: typeof record.lock_wait_ms === 'number' ? record.lock_wait_ms : null,
      runner_source: record.runner_source || null, runner: record.runner || null, base_run: record.base_run || null,
      verdict: record.verdict, cache: record.cache, pre_existing_red: record.pre_existing_red, flaky: namedFlaky(record), config_changed: record.config_changed || null, suite_removed: record.suite_removed || null,
      host: record.host || null, skipped_on_host: record.skipped_on_host || null, ...(record.hints && record.hints.length > 0 ? { hints: record.hints } : {}),
      ...(record.base_side ? { base_side: record.base_side, base_pass_count: record.base_pass_count } : {}), ...(record.wrapper_files ? { wrapper_files: record.wrapper_files } : {}),
      ...(record.outer_sandbox ? { outer_sandbox: record.outer_sandbox } : {}),
      ...(record.env_red && record.env_red.length > 0 ? { env_red: record.env_red } : {}), ...(record.warnings && record.warnings.length > 0 ? { warnings: record.warnings } : {}),
    },
    ci_evidence: { used: ci.used, why: ci.why, checks: ci.checks },
    verlauf: { required: verlaufRes.required, required_from: verlaufRes.required_from, exempt_until: verlaufRes.exempt_until },
    required_checks: { total: checks.total, red: checks.red.length, pending: checks.pending.length },
    ...(hullCi === null ? {} : { hull_ci: { total: hullCi.total, red: hullCi.red.length, pending: hullCi.pending.length } }),
    upheld_dispositions: guards.upheld,
    retired_dispositions: guards.retired,
  };
  return { exit: reasons.length === 0 ? 0 : 1, report };
}

/** @param {string|undefined} _sub @param {string[]} rest */
function cmdPrMergeCheck(_sub, rest) {
  let result;
  try {
    if (process.env.A1_GH_BIN) process.stderr.write(`pr merge-check: gh from A1_GH_BIN=${process.env.A1_GH_BIN.replace(/[\u0000-\u001f\u007f]/g, '?')}\n`);
    result = mergeCheck(parseArgs(rest));
  } catch (e) {
    if (e instanceof MergeCheckError || e instanceof VerifyError) return fail2(e.reason, e.message);
    if (e instanceof DispositionError) return fail2(e.code, e.message);
    return fail2('internal', e && e.message ? e.message : String(e));
  }
  require('./gate-log.cjs').setRecordExtra({ ci_evidence_why: result.report.ci_evidence.why });
  return emitExit(result.exit, `${JSON.stringify(result.report)}\n`, '');
}

module.exports = { cmdPrMergeCheck, mergeCheck, scopeOfCall, requiredChecks, bugResolves, ciDecision, MergeCheckError };
