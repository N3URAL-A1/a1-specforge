'use strict';
// Spec 054 (roadmap 033-review-dedupe-verify) FR-004 and FR-010: `pr findings --check|--write`.
//
//   check  validates both reviewer blocks, checks every BLOCKER against git objects and prints the verdict as JSON.
//          exit 0 every BLOCKER verified, 1 an unverified BLOCKER or an invalid block, 2 usage / hostile input / git failure.
//   write  does the same, merges the two sources and writes <worktree>/.a1-review/findings.json (schema_version 2)
//          atomically. exit 0 written (also with unverified BLOCKERs, the BLOCKER stays), 1 invalid block (nothing written),
//          2 refusal or usage (nothing written).
//
// The check is advisory: it never removes or downgrades an entry. A verified BLOCKER carries verification "verified" and no
// verification_reasons; an unverified one carries both. MAJOR and MINOR entries carry no verification field.
//
// --previous-reinhard / --previous-samuel <file> (review round 1): the reviewer's block BEFORE the 2.3f re-prompt. It gets the same
// evidence check. A previous VERIFIED BLOCKER the replacement lacks is a `dropped_blockers[]` entry (write mode restores it into
// the written blocker array, original entry plus `restored: true`); a previous UNVERIFIED one the replacement lacks is a
// `withdrawn_blockers[]` entry (reported only: it is the reviewer's answer). The exit code does not change.
// Input files: every one sits directly in <worktree>/.a1-review (a real directory); --worktree is the top level of its repository.
// Self-exiting through emitExit, like pr-review-record.cjs. Exported: cmdPrFindings and the pure buildFindings.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { emitExit } = require('./emit-exit.cjs');
const { envWithoutGitRedirects } = require('./git-env.cjs');
const { writeViaTmp } = require('./fs-safe.cjs');
const { setRecordExtra } = require('./gate-log.cjs');
const { ensurePrReviewDir } = require('./worktree-registry.cjs');
const { validateBlockText } = require('./pr-findings-validate.cjs');
const { checkBlockers, FindingsGitError } = require('./pr-findings-evidence.cjs');
const { mergeBlocks, compareBlockers } = require('./pr-findings-merge.cjs');

const HEX40_RE = /^[0-9a-f]{40}$/;
const MAX_INPUT_BYTES = 1024 * 1024;
const GIT_TIMEOUT_MS = 30000;
const SCHEMA_VERSION = 2;
const REVIEW_DIR = '.a1-review';
const FINDINGS_FILE = 'findings.json';
const SUMMARY_SEPARATOR = '\n\n';
const MODE_FLAGS = ['--check', '--write'];
const VALUE_FLAGS = ['--worktree', '--head', '--base', '--reinhard', '--samuel', '--previous-reinhard', '--previous-samuel'];
const REQUIRED = ['worktree', 'head', 'base', 'reinhard'];
const USAGE = 'a1-tools pr findings (--check | --write) --worktree <abs path> --head <40-hex> --base <40-hex> --reinhard <file> [--samuel <file>] '
  + '[--previous-reinhard <file>] [--previous-samuel <file>]  (every file directly inside <worktree>/.a1-review)';

class UsageError extends Error {
  constructor(reason, detail) {
    super(detail || reason);
    this.reason = reason;
  }
}

// ---- flags -----------------------------------------------------------------------------------------------------------

function takeFlag(rest, i, out) {
  const a = rest[i];
  if (!VALUE_FLAGS.includes(a)) throw new UsageError('unknown_flag', `unknown argument ${JSON.stringify(String(a).slice(0, 60))}`);
  if (i + 1 >= rest.length) throw new UsageError('missing_value', `${a} needs a value`);
  const name = a.slice(2);
  if (Object.prototype.hasOwnProperty.call(out, name)) throw new UsageError('duplicate_flag', `${a} given twice`);
  return { name, value: rest[i + 1] };
}

function checkFlagValues(flags) {
  for (const name of REQUIRED) if (typeof flags[name] !== 'string') throw new UsageError('missing_flag', `--${name} is required`);
  if (!HEX40_RE.test(flags.head)) throw new UsageError('head_invalid', '--head must be 40 lowercase hex characters');
  if (!HEX40_RE.test(flags.base)) throw new UsageError('base_invalid', '--base must be 40 lowercase hex characters');
  if (!path.isAbsolute(flags.worktree)) throw new UsageError('worktree_invalid', '--worktree must be an absolute path');
  if (typeof flags['previous-samuel'] === 'string' && typeof flags.samuel !== 'string') {
    throw new UsageError('previous_without_source', '--previous-samuel needs --samuel');
  }
}

/** Strict parse: exactly one mode, only the named flags, each value flag once. @returns {{mode:string, ...flags}} */
function parseArgs(rest) {
  const flags = {};
  let mode = null;
  for (let i = 0; i < rest.length; i++) {
    if (MODE_FLAGS.includes(rest[i])) {
      if (mode !== null) throw new UsageError('mode_conflict', 'give exactly one of --check / --write, once');
      mode = rest[i].slice(2);
      continue;
    }
    const { name, value } = takeFlag(rest, i, flags);
    flags[name] = value;
    i += 1;
  }
  if (mode === null) throw new UsageError('mode_missing', 'give one of --check / --write');
  checkFlagValues(flags);
  return { ...flags, mode };
}

// ---- inputs ----------------------------------------------------------------------------------------------------------

function revParse(worktree, args) {
  try {
    return execFileSync('git', ['-C', worktree, 'rev-parse', ...args], {
      env: envWithoutGitRedirects(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: GIT_TIMEOUT_MS,
    }).trim();
  } catch (_e) {
    throw new UsageError('git_failure', `git rev-parse ${args[args.length - 1]} failed in the worktree`);
  }
}

/** HEAD of the worktree. The worktree must be the top level of its repository (not a subdirectory of one): realpath equal. */
function worktreeHead(worktree) {
  let st;
  try { st = fs.statSync(worktree); } catch (_e) { throw new UsageError('worktree_invalid', 'worktree does not exist'); }
  if (!st.isDirectory()) throw new UsageError('worktree_invalid', 'worktree is not a directory');
  const head = revParse(worktree, ['--verify', 'HEAD']);
  const top = revParse(worktree, ['--show-toplevel']);
  if (fs.realpathSync(top) !== fs.realpathSync(worktree)) {
    throw new UsageError('worktree_invalid', '--worktree is not the top level of its repository');
  }
  return head;
}

/** <realpath(worktree)>/.a1-review; the directory must be a real directory (lstat), never a symlink. */
function reviewDirOf(worktree) {
  let st;
  try { st = fs.lstatSync(path.join(worktree, REVIEW_DIR)); } catch (_e) { throw new UsageError('input_path_invalid', `${REVIEW_DIR} is missing`); }
  if (st.isSymbolicLink() || !st.isDirectory()) throw new UsageError('input_path_invalid', `${REVIEW_DIR} is a symlink or not a directory`);
  return path.join(fs.realpathSync(worktree), REVIEW_DIR);
}

/** The input file must sit directly in the review directory (directory realpath equal), whatever path spelling it came with. */
function assertInputDir(file, label, reviewDir) {
  let dir;
  try { dir = fs.realpathSync(path.dirname(path.resolve(file))); } catch (_e) { throw new UsageError('input_path_invalid', `${label}: its directory does not exist`); }
  if (dir !== reviewDir) throw new UsageError('input_path_invalid', `${label}: not directly inside ${REVIEW_DIR} of the worktree`);
}

function assertSafeFile(st, label) {
  if (!st.isFile()) throw new UsageError('input_not_regular', `${label}: not a regular file`);
  if (st.size > MAX_INPUT_BYTES) throw new UsageError('input_too_large', `${label}: larger than ${MAX_INPUT_BYTES} bytes`);
}

/** Reads one reviewer block file: lstat first (no symlink, no directory, no FIFO), size cap, O_NOFOLLOW, same inode after open. */
function readInput(file, label, reviewDir) {
  assertInputDir(file, label, reviewDir);
  let fd;
  try {
    const st = fs.lstatSync(file);
    assertSafeFile(st, label);
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    const opened = fs.fstatSync(fd);
    assertSafeFile(opened, label);
    if (opened.ino !== st.ino || opened.dev !== st.dev) throw new UsageError('input_changed', `${label}: changed while opening`);
    return fs.readFileSync(fd, 'utf8');
  } catch (e) {
    if (e instanceof UsageError) throw e;
    throw new UsageError('input_unreadable', `${label}: ${e.code || e.message}`);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// ---- validate, check, annotate ----------------------------------------------------------------------------------------

function sourcesOf(flags) {
  const out = [{ source: 'reinhard', file: flags.reinhard }];
  if (typeof flags.samuel === 'string') out.push({ source: 'samuel', file: flags.samuel });
  return out;
}

/** @returns {{ok:boolean, blocks:object, reasons:object[]}} blocks keyed by source (a missing Samuel is null) */
function validateInputs(flags, reviewDir) {
  const blocks = { reinhard: null, samuel: null };
  const reasons = [];
  for (const { source, file } of sourcesOf(flags)) {
    const res = validateBlockText(source, readInput(file, `--${source}`, reviewDir));
    if (res.ok) blocks[source] = res.block;
    else reasons.push(...res.reasons);
  }
  return { ok: reasons.length === 0, blocks, reasons };
}

/** The previous blocks (--previous-<source>): valid blocks keyed by source, null when not given. An invalid one is a usage error. */
function loadPrevious(flags, reviewDir) {
  const blocks = { reinhard: null, samuel: null };
  for (const { source } of sourcesOf(flags)) {
    const file = flags[`previous-${source}`];
    if (typeof file !== 'string') continue;
    const res = validateBlockText(source, readInput(file, `--previous-${source}`, reviewDir));
    if (!res.ok) throw new UsageError('previous_invalid', `--previous-${source} is not a valid reviewer block (${res.reasons[0].reason})`);
    blocks[source] = res.block;
  }
  return blocks;
}

function publicEntry(entry) {
  if (entry.verification === 'verified') {
    const { verification_reasons: _dropped, ...rest } = entry;
    return rest;
  }
  return entry;
}

/** A new block whose BLOCKER entries carry verification (and, when unverified, verification_reasons). Input untouched. */
function annotate(ctx, block) {
  return { ...block, blocker: checkBlockers(ctx, block.blocker).map(publicEntry) };
}

const countsOf = (block) => ({ blocker: block.blocker.length, major: block.major.length, minor: block.minor.length });

function unverifiedOf(source, block) {
  const out = [];
  block.blocker.forEach((e, index) => {
    if (e.verification !== 'unverified') return;
    out.push({
      source, index, title: e.title,
      file: e.file === undefined ? null : e.file,
      line: e.line === undefined ? null : e.line,
      reasons: e.verification_reasons,
    });
  });
  return out;
}

// ---- previous blocks (--previous-<source>) ---------------------------------------------------------------------------

const orNull = (v) => (v === undefined ? null : v);
const EMPTY_COMPARE = { dropped: { reinhard: [], samuel: [] }, withdrawn: { reinhard: [], samuel: [] } };

/** Per source: the previous block gets the same evidence check; compareBlockers splits what the replacement lost. */
function comparePrevious(ctx, previous, annotated) {
  const out = { dropped: { reinhard: [], samuel: [] }, withdrawn: { reinhard: [], samuel: [] } };
  for (const source of ['reinhard', 'samuel']) {
    if (previous[source] === null || annotated[source] === null) continue;
    const { dropped, withdrawn } = compareBlockers(annotate(ctx, previous[source]), annotated[source]);
    out.dropped[source] = dropped;
    out.withdrawn[source] = withdrawn;
  }
  return out;
}

/** A NEW annotated pair whose blocks also hold the dropped verified BLOCKERs, the original entry plus `restored: true`. */
function restoreDropped(annotated, compare) {
  const out = { ...annotated };
  for (const source of ['reinhard', 'samuel']) {
    if (annotated[source] === null || compare.dropped[source].length === 0) continue;
    const restored = compare.dropped[source].map(({ entry }) => ({ ...entry, restored: true }));
    out[source] = { ...annotated[source], blocker: [...annotated[source].blocker, ...restored] };
  }
  return out;
}

const listedOf = (byAnySource) => ['reinhard', 'samuel'].flatMap((source) => byAnySource[source].map(({ index, entry }) => (
  { source, index, title: entry.title, file: orNull(entry.file), line: orNull(entry.line) })));

// ---- result shapes ---------------------------------------------------------------------------------------------------

/** Pure: the findings.json v2 object from two annotated blocks. source_counts is taken BEFORE the merge. */
function buildFindings({ head, reinhard, samuel }) {
  const sourceCounts = { reinhard: countsOf(reinhard), samuel: samuel === null ? null : countsOf(samuel) };
  const merged = mergeBlocks(reinhard, samuel);
  const summaries = [reinhard, samuel].map((b) => (b !== null && typeof b.summary === 'string' ? b.summary : '')).filter((s) => s !== '');
  return {
    schema_version: SCHEMA_VERSION,
    head_sha: head,
    summary: summaries.join(SUMMARY_SEPARATOR),
    blocker: merged.blocker,
    major: merged.major,
    minor: merged.minor,
    source_counts: sourceCounts,
    merged_count: merged.merged_count,
  };
}

function invalidResult(mode, head, reasons) {
  const payload = {
    ok: false, mode, status: 'invalid', head_sha: head, blockers_checked: 0, unverified: 0,
    sources: { reinhard: null, samuel: null }, unverified_list: [], dropped_blockers: [], withdrawn_blockers: [], reasons,
  };
  return { code: 1, payload, stderr: `pr findings: invalid block (${reasons.length} reason(s))\n` };
}

function checkResult(head, annotated, compare) {
  const list = [...unverifiedOf('reinhard', annotated.reinhard), ...(annotated.samuel ? unverifiedOf('samuel', annotated.samuel) : [])];
  const checked = annotated.reinhard.blocker.length + (annotated.samuel ? annotated.samuel.blocker.length : 0);
  const verified = list.length === 0;
  const payload = {
    ok: verified, mode: 'check', status: verified ? 'verified' : 'unverified', head_sha: head,
    blockers_checked: checked, unverified: list.length,
    sources: { reinhard: countsOf(annotated.reinhard), samuel: annotated.samuel ? countsOf(annotated.samuel) : null },
    unverified_list: list, dropped_blockers: listedOf(compare.dropped), withdrawn_blockers: listedOf(compare.withdrawn), reasons: [],
  };
  const stderr = verified ? '' : `pr findings: ${list.length} of ${checked} BLOCKER(s) unverified\n`;
  return { code: verified ? 0 : 1, payload, stderr };
}

// ---- atomic write ----------------------------------------------------------------------------------------------------

function lstatOrNull(p) {
  try { return fs.lstatSync(p); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new UsageError('write_refused', `cannot inspect ${path.basename(p)}: ${e.code || e.message}`);
  }
}

/** Refuses before anything is created: .a1-review must be a real directory (or absent), its two files real files (or absent). */
function assertWritable(worktree) {
  const dir = path.join(worktree, REVIEW_DIR);
  const dirStat = lstatOrNull(dir);
  if (dirStat !== null && (dirStat.isSymbolicLink() || !dirStat.isDirectory())) {
    throw new UsageError('review_dir_unsafe', `${REVIEW_DIR} is a symlink or not a directory`);
  }
  for (const name of ['.gitignore', FINDINGS_FILE]) {
    const st = lstatOrNull(path.join(dir, name));
    if (st !== null && !st.isFile()) throw new UsageError('review_file_unsafe', `${REVIEW_DIR}/${name} is a symlink or not a regular file`);
  }
  return path.join(dir, FINDINGS_FILE);
}

function writeFindings(worktree, findings) {
  assertWritable(worktree);
  ensurePrReviewDir(worktree);
  const file = path.join(worktree, REVIEW_DIR, FINDINGS_FILE);
  writeViaTmp(file, `${JSON.stringify(findings, null, 2)}\n`);
  return file;
}

// ---- command ---------------------------------------------------------------------------------------------------------

function writeResult(flags, annotated, compare) {
  const restored = restoreDropped(annotated, compare);
  const findings = buildFindings({ head: flags.head, reinhard: restored.reinhard, samuel: restored.samuel });
  const file = writeFindings(flags.worktree, findings);
  const payload = {
    ok: true, mode: 'write', path: file, head_sha: flags.head, counts: countsOf(findings),
    source_counts: findings.source_counts, merged_count: findings.merged_count,
    unverified: findings.blocker.filter((e) => e.verification === 'unverified').length,
    dropped_blockers: listedOf(compare.dropped), withdrawn_blockers: listedOf(compare.withdrawn),
  };
  return { code: 0, payload, stderr: '' };
}

function run(flags) {
  const head = worktreeHead(flags.worktree);
  if (head !== flags.head) throw new UsageError('head_mismatch', `--head ${flags.head} is not HEAD ${head}`);
  const reviewDir = reviewDirOf(flags.worktree);
  const previous = loadPrevious(flags, reviewDir);
  const checked = validateInputs(flags, reviewDir);
  if (!checked.ok) return invalidResult(flags.mode, flags.head, checked.reasons);
  const ctx = { worktree: flags.worktree, headSha: flags.head, baseSha: flags.base };
  const { reinhard, samuel } = checked.blocks;
  const annotated = { reinhard: annotate(ctx, reinhard), samuel: samuel === null ? null : annotate(ctx, samuel) };
  const compare = previous.reinhard === null && previous.samuel === null ? EMPTY_COMPARE : comparePrevious(ctx, previous, annotated);
  return flags.mode === 'check' ? checkResult(flags.head, annotated, compare) : writeResult(flags, annotated, compare);
}

/** @param {string[]} rest the arguments after `pr findings` */
function cmdPrFindings(rest) {
  try {
    const res = run(parseArgs(rest));
    // Check mode only (the registry invoke matches `--check`): the gate-log line carries the counts (FR-013).
    if (res.payload.mode === 'check') setRecordExtra({ blockers_checked: res.payload.blockers_checked, unverified: res.payload.unverified });
    return emitExit(res.code, `${JSON.stringify(res.payload)}\n`, res.stderr);
  } catch (e) {
    const known = e instanceof UsageError || e instanceof FindingsGitError;
    // Anything else is a defect or an environment failure: exit 2, no stack trace, no message that could echo reviewer text.
    const reason = known ? e.reason || e.code : 'internal_error';
    const message = known ? e.message : `unexpected ${(e && (e.code || e.name)) || 'error'}`;
    return emitExit(2, `${JSON.stringify({ ok: false, reason })}\n`, `pr findings: ${reason}: ${message}\nusage: ${USAGE}\n`);
  }
}

module.exports = { cmdPrFindings, buildFindings };
