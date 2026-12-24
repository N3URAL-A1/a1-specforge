'use strict';

// ---------------------------------------------------------------------------
// `a1-tools disposition add | review` — spec 017 FR-025 (Wave 8).
//   add     records an entry with review: pending
//             --kind fidelity|skip_increase|class_sweep|config_change --reason <t> --by <who>
//             (--fingerprint <fp> | --rule <id> --file <path> [--line <n> | --text <t>]) [--project <dir>]
//   retire  <fingerprint> --reason <t> --by <who> [--project <dir>]   (spec 045: append-only; never deletes, needs no second reviewer)
//   stale   [--base <ref>] [--project <dir>]   (spec 045: read-only report, stale | live | unevaluated; see disposition-stale.cjs)
//   fingerprint --kind config_change [--base <ref>] [--project <dir>]   (read-only; see disposition-fingerprint.cjs)
//   review  <fingerprint> --verdict upheld|overturned --reason <t> --by <who> [--project <dir>]
// Exit 0 recorded / 1 refused (duplicate, unknown fingerprint; JSON `error` on stdout) / 2 usage or
// unreadable store. There is no --skip and no --ignore: every unknown option is a usage error.
// The store, the fingerprint grammar and the merge-check feed live in disposition-store.cjs.
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const { parseFlags, nowIso } = require('./io.cjs');
const S = require('./disposition-store.cjs');

const SNIPPET_MAX = 160; // the same cut test-fidelity applies to a finding's line text
const ADD_FLAGS = { kind: 'string', fingerprint: 'string', rule: 'string', file: 'string', line: 'string', text: 'string', reason: 'string', by: 'string', project: 'string' };
const REVIEW_FLAGS = { verdict: 'string', reason: 'string', by: 'string', project: 'string' };
const RETIRE_FLAGS = { reason: 'string', by: 'string', project: 'string' };
const CAUSE_RULES = Object.freeze(['unresolved_ci_match']); // bound to the finding's detail via --text, never to a line
const FILE_LEVEL_RULES = Object.freeze(['test-not-in-ci']);
const USAGE = 'usage: a1-tools disposition add --kind <fidelity|skip_increase|class_sweep|config_change> (--fingerprint <fp> | --rule <id> --file <path> [--line <n> | --text <t>]) --reason <t> --by <who> [--project <dir>]\n'
  + '       a1-tools disposition review <fingerprint> --verdict <upheld|overturned> --reason <t> --by <who> [--project <dir>]\n'
  + '       a1-tools disposition retire <fingerprint> --reason <t> --by <who> [--project <dir>]\n'
  + '       a1-tools disposition stale [--base <ref>] [--project <dir>]\n'
  + '       a1-tools disposition fingerprint --kind config_change [--base <ref>] [--project <dir>]\n';

class UsageError extends Error {}

function emit(obj, code) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
  process.exitCode = code;
}

/** Strict flag parse: unknown options, stray positionals and empty values are usage errors. */
function parseStrict(args, schema, positionals) {
  const flags = parseFlags(args, schema);
  const stray = flags._.filter((a, i) => i >= positionals || a.startsWith('-'));
  if (stray.length > 0) throw new UsageError(`unexpected argument ${JSON.stringify(String(stray[0]).slice(0, 60))} (no --skip or --ignore exists)`);
  for (const k of Object.keys(schema)) {
    if (flags[k] !== undefined && (typeof flags[k] !== 'string' || flags[k] === '')) throw new UsageError(`--${k} needs a value`);
    if (typeof flags[k] === 'string' && flags[k].includes('\0')) throw new UsageError(`--${k} contains a NUL byte`);
  }
  return flags;
}

function projectOf(flags) {
  const dir = path.resolve(process.cwd(), flags.project || '.');
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new UsageError(`--project is not a directory: ${dir}`);
  return dir;
}

/** The text of line `n` of `rel` inside the project, cut like a finding's snippet. */
function lineText(project, rel, n) {
  if (!/^[1-9]\d{0,8}$/.test(n)) throw new UsageError('--line must be a positive integer');
  const root = fs.realpathSync(project);
  let abs;
  try { abs = fs.realpathSync(path.join(root, rel)); } catch (_e) { throw new UsageError(`--file does not exist: ${JSON.stringify(rel)}`); }
  if (abs !== root && !abs.startsWith(root + path.sep)) throw new UsageError('--file resolves outside the project');
  if (!fs.statSync(abs).isFile()) throw new UsageError('--file is not a regular file');
  const lines = fs.readFileSync(abs, 'utf8').split('\n');
  const text = (lines[Number(n) - 1] || '').trim().slice(0, SNIPPET_MAX);
  if (text === '') throw new UsageError(`line ${n} of ${JSON.stringify(rel)} is empty or past the end of the file`);
  return text;
}

function fingerprintFromFlags(flags, project) {
  const parts = ['rule', 'file', 'line', 'text'].filter((k) => flags[k] !== undefined);
  if (flags.fingerprint !== undefined) {
    if (parts.length > 0) throw new UsageError('--fingerprint cannot be combined with --rule/--file/--line/--text');
    return flags.fingerprint;
  }
  if (flags.rule === undefined || flags.file === undefined) throw new UsageError('give --fingerprint or both --rule and --file');
  if (flags.line !== undefined && flags.text !== undefined) throw new UsageError('give --line or --text, not both');
  if (CAUSE_RULES.includes(flags.rule) && (flags.line !== undefined || flags.text === undefined)) throw new UsageError(`rule ${flags.rule} needs --text <the detail of the finding> (no --line)`);
  const fileLevel = FILE_LEVEL_RULES.includes(flags.rule);
  if (fileLevel && (flags.line !== undefined || flags.text !== undefined)) throw new UsageError(`rule ${flags.rule} is file-level: no --line or --text`);
  if (!fileLevel && flags.line === undefined && flags.text === undefined) throw new UsageError(`rule ${flags.rule} needs --line <n> or --text <t>`);
  if (!S.isSafeFile(flags.file)) throw new UsageError('--file is not a plain repo-relative path ("*", "?", "..", "|", backslash and control characters are refused)');
  const text = flags.line !== undefined ? lineText(project, flags.file, flags.line) : (flags.text || '');
  return S.fingerprintOf(flags.rule, flags.file, text);
}

function wrap(fn) {
  try { fn(); } catch (e) {
    const known = e instanceof UsageError || e instanceof S.DispositionError;
    process.stderr.write(`disposition: ${known ? '' : 'internal error: '}${e && e.message ? e.message : String(e)}\n`);
    process.exitCode = 2;
  }
}

function cmdAdd(args) {
  const flags = parseStrict(args, ADD_FLAGS, 0);
  const project = projectOf(flags);
  if (flags.kind === undefined) throw new UsageError('--kind is required');
  const fingerprint = fingerprintFromFlags(flags, project);
  S.checkFingerprint(flags.kind, fingerprint);
  const entry = {
    kind: flags.kind, fingerprint, reason: S.checkText('--reason', flags.reason, S.MAX_REASON), date: nowIso().slice(0, 10),
    by: S.checkText('--by', flags.by, S.MAX_BY), review: 'pending',
  };
  const outcome = S.withEntries(project, (list) => {
    const existing = list.find((e) => e.fingerprint === fingerprint);
    if (existing) return { next: null, result: S.isRetired(existing) ? 'retired' : 'duplicate' };
    return { next: [...list, entry], result: 'added' };
  });
  if (outcome !== 'added') return emit({ ok: false, error: outcome, fingerprint }, 1);
  return emit({ ok: true, action: 'add', fingerprint, kind: entry.kind, review: 'pending' }, 0);
}

function cmdReview(args) {
  const flags = parseStrict(args, REVIEW_FLAGS, 1);
  if (flags._.length !== 1) throw new UsageError('review needs exactly one <fingerprint>');
  const fingerprint = flags._[0];
  S.parseFingerprint(fingerprint);
  if (!S.VERDICTS.includes(flags.verdict)) throw new UsageError(`--verdict must be ${S.VERDICTS.join(' | ')}`);
  const reason = S.checkText('--reason', flags.reason, S.MAX_REASON);
  if (flags.by === undefined) throw new UsageError('--by <reviewer> is required: merge-check refuses a verdict without a named reviewer');
  const by = S.checkText('--by', flags.by, S.MAX_BY);
  const found = S.withEntries(projectOf(flags), (list) => {
    const hit = list.find((e) => e.fingerprint === fingerprint);
    if (!hit) return { next: null, result: 'not_found' };
    if (S.isRetired(hit)) return { next: null, result: 'retired' }; // the audit trail of a retired entry is not rewritten
    const next = list.map((e) => (e !== hit ? e : { ...e, review: flags.verdict, review_reason: reason, reviewed_at: nowIso(), reviewed_by: by }));
    return { next, result: 'reviewed' };
  });
  if (found !== 'reviewed') return emit({ ok: false, error: found, fingerprint }, 1);
  return emit({ ok: true, action: 'review', fingerprint, review: flags.verdict }, 0);
}

/** Spec 045 FR-002/003: marks one entry retired. The three keys go directly after `by`, so the file gains three lines and no line changes. */
function withRetired(e, retired) {
  const out = {};
  for (const k of Object.keys(e)) {
    out[k] = e[k];
    if (k === 'by') Object.assign(out, retired);
  }
  return out;
}

function cmdRetire(args) {
  const flags = parseStrict(args, RETIRE_FLAGS, 1);
  if (flags._.length !== 1) throw new UsageError('retire needs exactly one <fingerprint>');
  const fingerprint = flags._[0];
  S.parseFingerprint(fingerprint);
  const retiredReason = S.checkText('--reason', flags.reason, S.MAX_REASON);
  if (flags.by === undefined) throw new UsageError('--by <who> is required');
  const retiredBy = S.checkText('--by', flags.by, S.MAX_BY);
  const outcome = S.withEntries(projectOf(flags), (list) => {
    const hit = list.find((e) => e.fingerprint === fingerprint);
    if (!hit) return { next: null, result: { error: 'not_found' } };
    if (S.isRetired(hit)) return { next: null, result: { error: 'already_retired' } };
    const retired = { retired_at: nowIso(), retired_by: retiredBy, retired_reason: retiredReason };
    return { next: list.map((e) => (e === hit ? withRetired(e, retired) : e)), result: { kind: hit.kind } };
  });
  if (outcome.error) return emit({ ok: false, error: outcome.error, fingerprint }, 1);
  return emit({ ok: true, action: 'retire', fingerprint, kind: outcome.kind, retired: true }, 0);
}

/** @param {string|undefined} sub @param {string[]} rest */
function cmdDisposition(sub, rest) {
  const commands = { add: cmdAdd, review: cmdReview, retire: cmdRetire, stale: (rest) => require('./disposition-stale.cjs').cmdStale(rest), fingerprint: (rest) => require('./disposition-fingerprint.cjs').cmdFingerprint(rest) }; // lazy: the reports pull in git and scan code
  if (!Object.prototype.hasOwnProperty.call(commands, sub)) {
    process.stderr.write(USAGE);
    process.exitCode = 2;
    return;
  }
  wrap(() => commands[sub](rest));
}

module.exports = {
  cmdDisposition,
  _cli: { parseStrict, projectOf, emit, UsageError }, // for disposition-stale.cjs and disposition-fingerprint.cjs (required lazily, so no load-time cycle)
  pendingOrOverturned: S.pendingOrOverturned,
  changedBetween: S.changedBetween,
  loadEntries: S.loadEntries,
  clearedFingerprints: S.clearedFingerprints,
  fingerprintOf: S.fingerprintOf,
  DispositionError: S.DispositionError,
};
