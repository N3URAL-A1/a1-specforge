'use strict';

// `verify` command group (spec 017 FR-011..FR-014, FR-018). Every path ends in
// process.exit with 0 / 1 / 2:
//   verify run   0 verdict pass / 1 verdict fail / 2 usage, no_test_command,
//                env_missing, bad config, unreadable project (JSON error on stdout)
//   verify check 0 ok / 1 refused / 2 usage (see verify-check.cjs)
// stdout is one JSON object; `--out <file>` also writes it as `verify_run` into
// the frontmatter of that VERIFICATION.md (other keys and the body are kept).

const fs = require('fs');
const path = require('path');
const { parseFlags } = require('./io.cjs');
const { emitExit } = require('./emit-exit.cjs');
const { readMd, writeMdAtomic } = require('./io-frontmatter.cjs');
const { VerifyError, runVerify, MAX_TIMEOUT_MS } = require('./verify-run.cjs');
const vb = require('./verify-base.cjs');
const { assertSafeOut } = vb;
const { cmdVerifyCheck } = require('./verify-check.cjs');
const { writeReportCopy, cmdVerifyReuse } = require('./verify-reuse.cjs');

const KNOWN_FLAGS = { project: 'string', base: 'string', out: 'string', 'timeout-ms': 'string', 'no-cache': 'bool', affected: 'bool', 'known-good-hull': 'string' };
const MAX_ARG_LENGTH = 4096;
const DESTRUCTIVE_FLAGS = { project: 'string', base: 'string', pr: 'string' };
const PR_RE = /^[1-9][0-9]{0,8}$/;

/** Report a failure and exit 2 once the streams drained. Callers `return fail(...)`. */
function fail(reason, message) {
  return emitExit(2, `${JSON.stringify({ ok: false, error: reason, message })}\n`, `verify: ${reason}: ${message}\n`);
}

function parseArgs(args) {
  const flags = parseFlags(args, KNOWN_FLAGS);
  if (flags._.length > 0) throw new VerifyError('usage', `unexpected argument ${JSON.stringify(flags._[0])}`);
  for (const [k, v] of Object.entries(flags)) {
    if (k === '_' || k === 'no-cache' || k === 'affected') continue;
    if (typeof v !== 'string' || v === '' || v.length > MAX_ARG_LENGTH || v.includes('\0')) throw new VerifyError('usage', `--${k} needs a plain value`);
  }
  let timeoutMs;
  if (flags['timeout-ms'] !== undefined) {
    timeoutMs = Number(flags['timeout-ms']);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) throw new VerifyError('usage', '--timeout-ms must be an integer in 1..86400000');
  }
  return { project: path.resolve(process.cwd(), flags.project || '.'), base: flags.base, out: flags.out, timeoutMs, noCache: flags['no-cache'] === true, affected: flags.affected === true, knownGoodHull: flags['known-good-hull'] };
}

/** Writes `verify_run` into the frontmatter of `file`, keeping every other key and the body. */
function writeOut(file, record, project = process.cwd()) {
  const abs = path.resolve(process.cwd(), file);
  assertSafeOut(abs, project, false);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const existing = fs.existsSync(abs) ? readMd(abs) : { fm: {}, body: '' };
  // output_tail and first_run_output_tail (a red command's masked output) stay out of the committed evidence file: they live in the stdout JSON and the 0600 report copy only.
  const committed = { ...record, commands: Array.isArray(record.commands) ? record.commands.map(({ output_tail: _t, first_run_output_tail: _f, ...c }) => c) : record.commands };
  writeMdAtomic(abs, { ...existing.fm, verify_run: committed }, existing.body);
  return abs;
}

function cmdVerifyRun(args) {
  let opts;
  try {
    opts = parseArgs(args);
  } catch (e) {
    if (e instanceof VerifyError) return fail(e.reason, e.message);
    throw e;
  }
  if (opts.affected && opts.out) return fail('usage', '--affected cannot be combined with --out (an affected run is never Verify evidence)');
  let isDir = false;
  try {
    isDir = fs.statSync(opts.project).isDirectory();
  } catch (_e) {
    return fail('usage', `--project not found: ${opts.project}`);
  }
  if (!isDir) return fail('usage', `--project is not a directory: ${opts.project}`);
  let record;
  let text;
  try {
    if (opts.out) assertSafeOut(path.resolve(process.cwd(), opts.out), opts.project, false); // before any command runs
    record = runVerify(opts);
    const written = opts.out ? writeOut(opts.out, record, opts.project) : null;
    const copy = opts.base === undefined ? writeReportCopy(opts.project, record) : null;
    text = `${JSON.stringify({ ok: record.verdict === 'pass', ...record, out: written, report_copy: copy })}\n`;
  } catch (e) {
    if (e instanceof VerifyError) return fail(e.reason, e.message);
    return fail('internal', e.message);
  }
  return emitExit(record.verdict === 'pass' ? 0 : 1, text, '');
}

function parseDestructiveArgs(args) {
  const flags = parseFlags(args, DESTRUCTIVE_FLAGS);
  if (flags._.length > 0) throw new VerifyError('usage', `unexpected argument ${JSON.stringify(flags._[0])}`);
  for (const [k, v] of Object.entries(flags)) {
    if (k !== '_' && (typeof v !== 'string' || v === '' || v.length > MAX_ARG_LENGTH || v.includes('\0'))) throw new VerifyError('usage', `--${k} needs a plain value`);
  }
  if (flags.pr !== undefined && !PR_RE.test(flags.pr)) throw new VerifyError('usage', '--pr must be a positive integer');
  if (flags.pr !== undefined && flags.base === undefined) throw new VerifyError('usage', '--pr needs --base <ref> (the ci_evidence decision compares against a base)');
  return { project: path.resolve(process.cwd(), flags.project || '.'), base: flags.base, pr: flags.pr };
}

const sideView = (s) => ({ scanned: s.scanned, why: s.why, files: s.files, filtered: s.filtered, findings: s.findings, unscannable: s.unscannable });

/**
 * The ci_evidence arm (Q1 = A): with --pr and a refusal at hand, the one function that decides the real merge-check (ciDecision, exported by
 * pr-merge-check.cjs) says whether the CI shortcut is used; then the real run starts nothing and scans nothing, so the preflight exits 0.
 * Without --pr the shortcut counts as not used: the preflight may say "refuse" where the real run takes the CI path, never the other way round.
 */
function ciFor(opts, d) {
  if (opts.pr === undefined) return { checked: false, used: false, why: 'no_pr' };
  if (!d.refuse) return { checked: false, used: false, why: 'not_needed' };
  const ci = require('./pr-merge-check.cjs').ciDecision({ project: opts.project, pr: opts.pr, noCiEvidence: false }, opts.base, vb.resolveMergeBase(opts.project, opts.base));
  return { checked: true, used: ci.used === true, why: ci.why };
}

const PRELUDE_KEPT = Object.freeze(['base_unresolved', 'usage']); // the real merge-check fails on these before it looks at CI evidence

/**
 * A prelude assert (env_missing, wrapper_required, ...) stopped the scan. With --pr the real merge-check asks ciDecision first and then
 * runs nothing, so the preflight exits 0 when the CI shortcut is used and names the prelude reason as info; else the error stands.
 */
function ciInsteadOfPrelude(opts, e) {
  if (opts === undefined || opts.pr === undefined || !(e instanceof VerifyError) || PRELUDE_KEPT.includes(e.reason)) return null;
  const ci = ciFor(opts, { refuse: true });
  if (!ci.used) return null;
  const report = { ok: true, would_refuse: false, active: null, reason: null, findings: 0, unscannable: 0, message: null, sides: null, ci_evidence: ci, prelude: { reason: e.reason, message: e.message } };
  emitExit(0, `${JSON.stringify(report)}\n`, '');
  return true;
}

/** `verify destructive-check`: the preflight of the gate destructive-test-sandbox-gate (spec 058). Starts nothing; exit 0 / 1 findings / 2 usage or unscannable. */
function cmdVerifyDestructive(args) {
  let d;
  let ci;
  let opts;
  try {
    opts = parseDestructiveArgs(args);
    let isDir = false;
    try { isDir = fs.statSync(opts.project).isDirectory(); } catch (_e) { return fail('usage', `--project not found: ${opts.project}`); }
    if (!isDir) return fail('usage', `--project is not a directory: ${opts.project}`);
    d = runVerify({ project: opts.project, base: opts.base, destructiveOnly: true }).destructive;
    ci = ciFor(opts, d);
  } catch (e) {
    try {
      if (ciInsteadOfPrelude(opts, e) !== null) return undefined;
    } catch (ciError) {
      return fail(ciError.reason || 'internal', `${ciError.message} (after ${e.reason || 'internal'}: ${e.message})`);
    }
    if (e && typeof e.reason === 'string') return fail(e.reason, e.message);
    return fail('internal', e && e.message ? e.message : String(e));
  }
  const wouldRefuse = d.refuse && !ci.used;
  const code = !wouldRefuse ? 0 : (d.unscannable > 0 ? 2 : 1);
  const report = { ok: !wouldRefuse, would_refuse: wouldRefuse, active: d.active, reason: wouldRefuse ? d.reason : null, findings: d.findings, unscannable: d.unscannable, message: d.message, sides: { base: sideView(d.base), head: sideView(d.head) }, ci_evidence: ci };
  return emitExit(code, `${JSON.stringify(report)}\n`, wouldRefuse ? `verify destructive-check: would refuse: ${d.message}\n` : '');
}

/** @param {string|undefined} sub @param {string[]} rest */
function cmdVerify(sub, rest) {
  if (sub === 'run') return cmdVerifyRun(rest);
  if (sub === 'destructive-check') return cmdVerifyDestructive(rest);
  if (sub === 'check') return cmdVerifyCheck(rest);
  if (sub === 'reuse') return cmdVerifyReuse(rest);
  if (sub === 'affected-map') return require('./verify-affected-map.cjs').cmdAffectedMap(rest);
  if (sub === 'map') {
    return require('./verify-map-cli.cjs').cmdVerifyMap(rest);
  }
  if (sub === 'feature') {
    return require('./verify-feature-cli.cjs').cmdVerifyFeature(rest);
  }
  return emitExit(2, '', 'usage: a1-tools verify run [--project <dir>] [--base <ref>] [--out <VERIFICATION.md>] [--timeout-ms <n>] [--no-cache] [--affected] [--known-good-hull <file>] | verify destructive-check [--base <ref>] [--project <dir>] [--pr <n>] | verify check <VERIFICATION.md> | verify reuse --head <sha> [--project <dir>] | verify map (init [--write] | check | sync [--prune]) [--project <dir>] | verify feature (<id> | --all | --affected) [--base <ref>] [--out <VERIFICATION.md>] [--no-cache] [--project <dir>] | verify affected-map (--traces <dir> [--allow-red <id,...>] | --check | --list-ids) [--project <dir>]\n');
}

module.exports = { cmdVerify, writeOut };
