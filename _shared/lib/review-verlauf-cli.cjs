'use strict';

// `review verlauf` - the Review-Verlauf block of a PR body, produced from the trusted chain (spec 057 FR-013, FR-015..FR-017).
//
//   review verlauf render --kind pr [--out <file>] --phase <scope>                      the block (stdout, or the file)
//   review verlauf check  --kind pr --pr-body-file <file> --phase <scope>                body block == rendered block, byte for byte
//   review verlauf parse  --pr-body-file <file>                                         the grammar fields of the block
//   review verlauf splice --kind pr --body-file <in> --out <file> --phase <scope>        the body with the rendered block
//
// The block is never typed by hand: `loadModel` reads the verified gate-log chain and the pinned rows file (assertPinned: a
// changed byte, a removed log line or a swapped file is exit 2) and nothing else; PR text, findings text and sweep text never
// enter the model. The commands are read-only for the chain and the rows (no lock, no gate-log line); the only write is `--out`,
// tmp-and-rename, directly inside <git root>/.a1-review/. No output holds a line of a body: results carry enums, integers, keys
// and slugs that passed the grammar. Exit 0 ok, 1 the block is missing, ambiguous, malformed, stale or unverifiable (or too many
// rows), 2 usage error, untrusted chain or rows, a file that is not trusted, an unrenderable model.
// Without a gate log (new host, new worktree, deleted log) nothing can be verified: render prints the all-zero block, check is
// green only for that block (verifiable false), splice refuses (`no_gate_log`) so a real block is never overwritten by zeros.

const fs = require('fs');
const path = require('path');
const gateLog = require('./gate-log.cjs');
const { emitExit } = require('./emit-exit.cjs');
const { writeViaTmp } = require('./fs-safe.cjs');
const rowsLib = require('./review-rows.cjs');
const roundLib = require('./review-round.cjs');
const verlauf = require('./review-verlauf.cjs');
const { MAX_BODY_BYTES } = require('./review-verlauf-scan.cjs');

const GATE = 'review-round-limit';
const REVIEW_DIR = '.a1-review';
const OUT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const SEVERITY_ORDER = Object.freeze({ B: 0, M: 1, m: 2 });
const FLAGS = Object.freeze({
  render: ['--kind', '--out'],
  check: ['--kind', '--pr-body-file'],
  parse: ['--pr-body-file'],
  splice: ['--kind', '--body-file', '--out'],
});
const USAGE = 'a1-tools review verlauf render|check|splice --kind pr ... --phase <scope> | review verlauf parse --pr-body-file <file> (render: --out <file>, check: --pr-body-file <file>, splice: --body-file <in> --out <file>)';
const NULL_BODY = 'null';

/** An expected non-success outcome: printed as JSON on stdout, exit 1. */
class Refusal extends Error {
  constructor(reason, extra) {
    super(reason);
    this.reason = reason;
    this.extra = extra || {};
  }
}

const usage = (reason, detail, extra) => new roundLib.UsageError(reason, detail, extra);

// ---- arguments ---------------------------------------------------------------------------------------------------
function parseFlags(sub, argv) {
  const allowed = FLAGS[sub];
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!allowed.includes(a)) throw usage('unknown_flag', `unknown argument ${JSON.stringify(String(a).slice(0, 60))}`);
    if (i + 1 >= argv.length) throw usage('missing_value', `${a} needs a value`);
    const key = a.slice(2);
    if (key in out) throw usage('duplicate_flag', `${a} given twice`);
    out[key] = argv[i + 1];
    i += 1;
  }
  return out;
}

/** Flags and scope of one call. `--phase` is not stripped by the facade for these calls, so it is read here. */
function parseCall(sub, rest) {
  const stripped = gateLog.stripPhase(rest);
  const flags = parseFlags(sub, stripped.argv);
  const needsChain = FLAGS[sub].includes('--kind');
  if (needsChain && flags.kind !== 'pr') throw usage('kind_invalid', '--kind must be pr');
  if (FLAGS[sub].includes('--pr-body-file') && flags['pr-body-file'] === undefined) throw usage('body_file_required', '--pr-body-file <file> is required');
  if (FLAGS[sub].includes('--body-file') && flags['body-file'] === undefined) throw usage('body_file_required', '--body-file <file> is required');
  if (sub === 'splice' && flags.out === undefined) throw usage('out_required', '--out <file> is required');
  const scope = gateLog.currentScope() || stripped.scope;
  if (needsChain && !scope) throw usage('phase_required', '--phase <scope> is required: the block is rendered from that scope\'s gate log');
  return { flags, scope };
}

// ---- trusted model -----------------------------------------------------------------------------------------------
function loadChain(root, scope) {
  const trusted = gateLog.readTrustedChain(root, scope);
  if (trusted.ok) return { records: trusted.chain.records, noLog: false };
  if (trusted.reason === 'no_log') return { records: [], noLog: true };
  throw usage('untrusted_log', 'the gate log of the scope does not verify; fix or restore it, the block cannot be rendered from it');
}

const compare = (a, b) => (a < b ? -1 : (a > b ? 1 : 0));
const ordinalOf = (key) => Number(key.split('.')[1]);

/** Canonical order: round, severity (B, M, m), class, reviewer, key. Returns a new array. */
function sortedRows(rows) {
  return [...rows].sort((a, b) => (a.round - b.round) || (SEVERITY_ORDER[a.sev] - SEVERITY_ORDER[b.sev])
    || compare(a.class, b.class) || compare(a.reviewer, b.reviewer) || (ordinalOf(a.key) - ordinalOf(b.key)));
}

/** The finding rows as model rows; `fixed` is the sweep row of the same key. */
function modelRows(rows) {
  const fixed = new Set(rows.filter((r) => r.t === 'sweep' && r.fixed === true).map((r) => r.key));
  const findings = rows.filter((r) => r.t === 'finding').map((r) => ({ round: r.round, reviewer: r.reviewer, sev: r.sev, class: r.class, fixed: fixed.has(r.key), caused: r.caused, key: r.key }));
  return sortedRows(findings);
}

const decisionsOf = (records, kind) => records
  .filter((r) => r.gate === GATE && r.round_kind === kind && r.verdict !== 'error' && typeof r.round_decision === 'string')
  .map((r) => r.round_decision);

/** The model of a scope: rounds and legacy from the chain, decisions in order, rows from the pinned file. */
function loadModel(root, scope, kind) {
  const { records, noLog } = loadChain(root, scope);
  // Rows without a gate log: the chain pins nothing, so assertPinned would call the file "stray rows" and the documented repair
  // (cut the stray rows) would destroy the only evidence. Refuse first, with a reason that says to restore the log.
  if (noLog && rowsLib.readText(root, scope) !== '') {
    throw usage('no_log_with_rows', 'the rows file has content but the gate log is missing; restore the gate log, do not cut rows');
  }
  const pinned = rowsLib.assertPinned(root, scope, records);
  const rounds = roundLib.roundRecords(records, kind);
  const model = {
    rounds: rounds.length,
    legacy: rounds.filter((r) => typeof r.rows_sha !== 'string').length,
    decisions: decisionsOf(records, kind),
    rows: modelRows(rowsLib.parseRows(pinned.text)),
  };
  if (model.rows.length > verlauf.MAX_ROWS) throw new Refusal('too_many_rows', { rows: model.rows.length });
  return { model, noLog };
}

/** The rendered block; a model the grammar cannot carry is exit 2 `model_invalid` with the detail enum, never a stack trace. */
function renderModel(model) {
  try {
    return verlauf.renderBlock(model);
  } catch (e) {
    const m = /^model_invalid:([a-z_]+)$/.exec(e && e.message ? e.message : '');
    if (m === null) throw e;
    throw usage('model_invalid', 'the chain holds a value the Review-Verlauf grammar cannot carry', { detail: m[1] });
  }
}

const ZERO_MODEL = Object.freeze({ rounds: 0, legacy: 0, decisions: [], rows: [] });

// ---- files -------------------------------------------------------------------------------------------------------
/**
 * Text of a PR body file: lstat (no link), regular file, same inode after open (O_NOFOLLOW, O_NONBLOCK), size cap of the scanner.
 * A file above the cap is not read: `{oversize: true}`. A body that reads `null` (an empty PR through gh) is empty text.
 */
function readBodyFile(file) {
  const untrusted = (why) => usage('body_file_untrusted', `the body file is not trusted (${why})`);
  const resolved = path.resolve(file);
  let st;
  try { st = fs.lstatSync(resolved); } catch (_e) { throw untrusted('missing'); }
  if (!st.isFile()) throw untrusted('not a regular file');
  if (st.size > MAX_BODY_BYTES) return { oversize: true };
  let fd;
  try {
    fd = fs.openSync(resolved, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.ino !== st.ino || fst.dev !== st.dev || fst.size > MAX_BODY_BYTES) throw untrusted('changed while opening');
    const text = fs.readFileSync(fd, 'utf8');
    return { text: text.trim() === NULL_BODY ? '' : text };
  } catch (e) {
    if (e instanceof roundLib.UsageError) throw e;
    throw untrusted('unreadable');
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** The `--out` file: directly inside <git root>/.a1-review/ (a real directory), a plain name, an absent or regular target. */
function resolveOut(root, out) {
  const bad = (why) => usage('out_invalid', `--out must be a plain file name directly inside <git root>/${REVIEW_DIR}/ (${why})`);
  const realRoot = fs.realpathSync(root);
  const dir = path.join(realRoot, REVIEW_DIR);
  const file = path.resolve(out);
  const name = path.basename(file);
  if (!OUT_NAME_RE.test(name)) throw bad('name');
  // The one directory this command may create: <git root>/.a1-review/, when `--out` points straight into it.
  if (path.dirname(file) === dir || path.dirname(file) === path.join(root, REVIEW_DIR)) {
    try { fs.mkdirSync(dir); } catch (e) { if (e.code !== 'EEXIST') throw bad('directory'); }
  }
  let parent;
  try { parent = fs.realpathSync(path.dirname(file)); } catch (_e) { throw bad('directory'); }
  const dst = fs.lstatSync(dir);
  if (parent !== dir || dst.isSymbolicLink() || !dst.isDirectory()) throw bad('directory');
  const target = path.join(dir, name);
  let st = null;
  try { st = fs.lstatSync(target); } catch (e) { if (e.code !== 'ENOENT') throw bad('target'); }
  if (st !== null && !st.isFile()) throw bad('target');
  return target;
}

// ---- results -----------------------------------------------------------------------------------------------------
const ok = (obj, text) => emitExit(0, text === undefined ? `${JSON.stringify({ ok: true, ...obj })}\n` : text, '');

/** Exit 1 for a parser refusal: reason, detail and hint are enums of the grammar, never text of the body. */
function parserRefusal(cmd, parsed) {
  const res = { ok: false, reason: parsed.reason, ...(parsed.detail ? { detail: parsed.detail } : {}), ...(parsed.hint ? { hint: parsed.hint } : {}) };
  return emitExit(1, `${JSON.stringify(res)}\n`, `review verlauf ${cmd}: ${parsed.reason}${parsed.detail ? ` (${parsed.detail})` : ''}${parsed.hint ? `; ${parsed.hint}` : ''}\n`);
}

const OVERSIZE = Object.freeze({ ok: false, reason: 'malformed', detail: 'too_large' });
const parseOf = (file) => (file.oversize ? OVERSIZE : verlauf.parseBody(file.text));

// ---- subcommands -------------------------------------------------------------------------------------------------
function runRender(flags, scope, root) {
  const { model } = loadModel(root, scope, flags.kind);
  const block = renderModel(model);
  if (flags.out === undefined) return ok({}, block);
  writeViaTmp(resolveOut(root, flags.out), block);
  return ok({ state: 'rendered', rounds: model.rounds, rows: model.rows.length, legacy: model.legacy });
}

function runCheck(flags, scope, root) {
  const { model, noLog } = loadModel(root, scope, flags.kind);
  const parsed = parseOf(readBodyFile(flags['pr-body-file']));
  if (!parsed.ok) return parserRefusal('check', parsed);
  if (noLog) {
    if (parsed.blockText === renderModel(ZERO_MODEL)) return ok({ state: 'unverified', verifiable: false });
    return emitExit(1, `${JSON.stringify({ ok: false, reason: 'unverifiable_mismatch' })}\n`, 'review verlauf check: unverifiable_mismatch (no gate log in this checkout: only the all-zero block can pass)\n');
  }
  const cmp = verlauf.compareBlocks(parsed, model);
  if (cmp.ok) return ok({ state: 'verified', verifiable: true, rounds: model.rounds, rows: model.rows.length });
  return emitExit(1, `${JSON.stringify({ ok: false, reason: 'mismatch', field: cmp.field })}\n`, `review verlauf check: mismatch (${cmp.field}); run review verlauf splice\n`);
}

function runParse(flags) {
  const parsed = parseOf(readBodyFile(flags['pr-body-file']));
  if (!parsed.ok) return parserRefusal('parse', parsed);
  return ok({ state: 'parsed', rounds: parsed.rounds, legacy: parsed.legacy, decisions: parsed.decisions, rows: parsed.rows });
}

function runSplice(flags, scope, root) {
  const { model, noLog } = loadModel(root, scope, flags.kind);
  if (noLog) throw new Refusal('no_gate_log');
  const file = readBodyFile(flags['body-file']);
  const out = resolveOut(root, flags.out); // last: resolveOut creates <git root>/.a1-review/, a refused call writes nothing
  const result = file.oversize ? OVERSIZE : verlauf.spliceBody(file.text, renderModel(model));
  if (!result.ok) return parserRefusal('splice', result);
  writeViaTmp(out, result.text);
  return ok({ state: 'spliced', rounds: model.rounds, rows: model.rows.length });
}

const RUNNERS = Object.freeze({ render: runRender, check: runCheck, splice: runSplice });

function run(rest) {
  const sub = rest[0];
  if (!Object.prototype.hasOwnProperty.call(FLAGS, sub || '')) throw usage('unknown_subcommand', `unknown verlauf subcommand: ${JSON.stringify(String(sub || '(none)').slice(0, 30))}`);
  const { flags, scope } = parseCall(sub, rest.slice(1));
  if (sub === 'parse') return runParse(flags);
  const ctx = gateLog.gitContext(process.cwd());
  if (!ctx) throw usage('not_a_repo', 'not inside a git work tree');
  return RUNNERS[sub](flags, scope, ctx.root);
}

/** @param {string[]} rest the words after `review verlauf` are `rest`: subcommand first */
function cmdReviewVerlauf(rest) {
  try {
    return run(rest);
  } catch (e) {
    if (e instanceof Refusal) {
      return emitExit(1, `${JSON.stringify({ ok: false, reason: e.reason, ...e.extra })}\n`, `review verlauf: ${e.reason}\n`);
    }
    if (e && (e.usage === true || e.code === 'A1_INPUT')) return roundLib.reportUsage(e, USAGE, 'review verlauf');
    // Any other failure: a fixed reason, no message (a message could hold file text).
    return emitExit(2, `${JSON.stringify({ ok: false, reason: 'internal_error' })}\n`, 'review verlauf: internal_error\n');
  }
}

module.exports = { cmdReviewVerlauf, loadModel, readBodyFile, sortedRows, modelRows, Refusal };
