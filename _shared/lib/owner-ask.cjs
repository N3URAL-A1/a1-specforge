'use strict';

// ---------------------------------------------------------------------------
// owner-ask — `a1-tools owner ask` (spec 040 FR-001, FR-003, FR-004, FR-005, FR-017; wave 2).
//
//   owner ask --question <text> --option <label> --option <label> [...] --recommended <label>
//             [--class decision|excluded] [--kind <name>] [--header <text>] [--session <id>] [--repo <path>]
//   owner ask --class round-limit --scope <scope> --kind plan|pr --recommended simplify|split|accept
//             [--question <context>] [--session <id>] [--repo <path>]   (fields and question: owner-round-class.cjs)
//
// Order of checks (a refusal never causes a route probe):
//   1. syntax (unknown flag, missing value)                                  exit 2
//   2. dialog-only (FR-005): class `excluded`, a --kind that is an xprov consent kind (`kindNames()` of
//      xprov-consent-question.cjs, read lazily here) or `permit`/`waiver`, or a --header in the xprov namespace
//      -> stdout `route=dialog` + `dialog_only`, audit line `refusal`, no record  exit 4
//   3. validation (FR-003): class, question, 2..8 distinct options, a recommendation that is one of them  exit 2
//   4. text hygiene (FR-017): clean + clip, refuse text matched by the xprov secret filter (names the pattern, never
//      the text; audit line `refusal`)                                       exit 2
//      The session id (--session, else the session env, else `unknown`) is chosen by owner-text `sessionIdOf` (spec 042) and refused the same way.
//   4b. class round-limit: `review round` must accept a decision of this repo, scope and kind now (`decisionRefusal` of
//      review-round.cjs, loaded here only for this class; it reads the gate log, with read-only git calls). Else
//      `no_decision_pending`, `blocker_not_acceptable`, `untrusted_log` or `round_check_failed`; audit line `refusal`  exit 2
//      This is the one require of a module outside the owner set here: only for this class, with read-only git calls only.
//   5. route probe (owner-route.cjs; the only child processes are its two read-only tmux calls)
//      dialog -> stdout `route=dialog`, no record, no audit line               exit 3
//      (FR-018, chosen behaviour: the audit log records questions that went to Oskar and refusals; a route=dialog fallback is
//      the ordinary dialog and leaves no trace, so a session on a foreign host writes nothing)
//   6. record (24 h, qid 128 bit, sha256 binding) + audit line `ask`; stdout: `route=oskar`, then the message block
//      `[owner-question:<qid>]`, question, numbered options, `recommended: <label>`     exit 0
//      A store failure prints `route=dialog`, the store reason on stderr, exit 3 (the session falls back to the dialog).
// This module itself starts no process (the reads of step 4b run git inside gate-log.cjs), opens no socket and sends nothing; the SendMessage is the caller's act.
// ---------------------------------------------------------------------------

const store = require('./owner-store.cjs');
const text = require('./owner-text.cjs');
const audit = require('./owner-audit.cjs');
const route = require('./owner-route.cjs');
const OH = require('./xprov-owner-home.cjs');
const RC = require('./owner-round-class.cjs');

const EXIT_OK = 0;
const EXIT_USAGE = 2;
const EXIT_DIALOG = 3;
const EXIT_DIALOG_ONLY = 4;
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 8;
const TTL_MS = 24 * 60 * 60 * 1000;
const QID_TRIES = 3;
const CLASSES = Object.freeze(['decision', 'excluded', RC.ROUND_CLASS]);
const REQUEST_KINDS = Object.freeze(['permit', 'waiver']);
const FLAGS = Object.freeze(['question', 'option', 'recommended', 'class', 'kind', 'header', 'session', 'repo', 'scope']);
const FORMAT_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\p{Cf}]/gu;
const REPEATABLE_FLAG = 'option';   // every other flag is single-valued: a repeat is a usage error, never "the last one wins"
const XPROV_RE = /^xprov/;

const out = (line) => process.stdout.write(`${line}\n`);
const err = (line) => process.stderr.write(`owner ask: ${line}\n`);

function usage(reason) {
  err(`usage error: ${reason}`);
  process.exitCode = EXIT_USAGE;
}

/** { flags: { name: [values] } } or { error }. Only `--name value` pairs; only --option may repeat (others: "given twice"). */
function parse(args) {
  const flags = {};
  for (let i = 0; i < args.length; i += 2) {
    const a = args[i];
    if (typeof a !== 'string' || !a.startsWith('--') || !FLAGS.includes(a.slice(2))) return { error: `unknown argument ${text.cleanText(a)}` };
    if (i + 1 >= args.length) return { error: `${a} needs a value` };
    const name = a.slice(2);
    if (name !== REPEATABLE_FLAG && name in flags) return { error: `${a} given twice` };
    flags[name] = [...(flags[name] || []), String(args[i + 1])];
  }
  return { flags };
}

const first = (flags, name) => (flags[name] && flags[name].length > 0 ? flags[name][flags[name].length - 1] : undefined);
const fold = (v) => String(v).normalize('NFKC').replace(FORMAT_RE, '').trim().toLowerCase();

/** The reason a question must stay in the dialog, or null. Fails closed when the consent kind list cannot be read. */
function dialogOnlyReason(flags) {
  const cls = first(flags, 'class');
  if (cls !== undefined && fold(cls) === 'excluded') return 'class_excluded';
  let kinds;
  try { kinds = require('./xprov-consent-question.cjs').kindNames().map((k) => fold(k)); } catch (_e) { return 'consent_kinds_unreadable'; }
  const kind = first(flags, 'kind');
  if (kind !== undefined && (kinds.includes(fold(kind)) || REQUEST_KINDS.includes(fold(kind)))) return 'consent_kind';
  const header = first(flags, 'header');
  if (header !== undefined && XPROV_RE.test(fold(header))) return 'xprov_header';
  return null;
}

function refuse(event, reason, sha) {
  const entry = { event, reason, source: 'cli' };
  if (sha) entry.question_sha256 = sha;
  const r = audit.append(entry);
  if (!r.ok) err(`audit line not written (${r.reason})`);
}

/** { problem } or { question, options, recommended } (cleaned); class round-limit also { repo, binding }. */
function validate(flags) {
  const cls = first(flags, 'class');
  if (cls !== undefined && !CLASSES.includes(cls)) return { problem: `unknown class (expected ${CLASSES.join(' or ')})` };
  if (cls === RC.ROUND_CLASS) return RC.askFields(flags, process.cwd());
  if (flags.scope) return { problem: `--scope belongs to class ${RC.ROUND_CLASS}` };
  const question = first(flags, 'question');
  if (question === undefined || text.cleanText(question).trim() === '') return { problem: '--question is required' };
  const options = (flags.option || []).map(text.cleanText);
  if (options.some((o) => o.trim() === '')) return { problem: 'an option is empty' };
  if (options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) return { problem: `${MIN_OPTIONS} to ${MAX_OPTIONS} options are required` };
  if (new Set(options).size !== options.length) return { problem: 'options must be distinct' };
  const rec = first(flags, 'recommended');
  if (rec === undefined) return { problem: '--recommended is required' };
  const recommended = text.cleanText(rec);
  if (!options.includes(recommended)) return { problem: '--recommended must be one of the options' };
  return { question: text.cleanText(question), options, recommended };
}

/**
 * Class round-limit only: why `review round` would not record a decision of these fields now, or null (read only). A check
 * that itself fails refuses too. The require below is the one edge the static guard of the a1-owner suite allows.
 */
function roundRefusal(v) {
  if (!v.binding) return null;
  const { repo, scope, kind } = v.binding;
  try {
    return require('./review-round.cjs').decisionRefusal(repo, scope, kind, v.recommended);
  } catch (e) {
    return { reason: 'round_check_failed', message: `the round check failed (${(e && e.code) || 'unexpected error'})` };
  }
}

function nowMs() {
  const raw = process.env.A1_OWNER_NOW;
  if (OH.TEST_MODE === true && typeof raw === 'string' && raw !== '' && !Number.isNaN(Date.parse(raw))) return Date.parse(raw);
  return Date.now();
}

function buildRecord(v, flags, qid, sessionId) {
  const created = nowMs();
  const rec = {
    version: 1, qid,
    session_id: sessionId,
    repo: text.cleanText(v.repo || first(flags, 'repo') || process.cwd()),
    class: first(flags, 'class') || 'decision',
    question: v.question, options: v.options, recommended: v.recommended,
    created: new Date(created).toISOString(), expires: new Date(created + TTL_MS).toISOString(), state: 'open',
    ...(v.binding ? { binding: v.binding } : {}),
  };
  return { ...rec, question_sha256: text.sha256Question(rec) };
}

function writeNew(v, flags, sessionId) {
  let last = { ok: false, reason: 'store_unsafe' };
  for (let i = 0; i < QID_TRIES; i++) {
    const rec = buildRecord(v, flags, store.newQid(), sessionId);
    last = store.writeQuestion(rec);
    if (last.ok) return { ok: true, record: rec };
    if (last.reason !== 'exists') break;
  }
  return last;
}

function print(rec) {
  out('route=oskar');
  out(`[owner-question:${rec.qid}]`);
  out(rec.question);
  rec.options.forEach((o, i) => out(`${i + 1}. ${o}`));
  out(`recommended: ${rec.recommended}`);
}

function toDialog(reason) {
  out('route=dialog');
  if (reason) err(reason);
  process.exitCode = EXIT_DIALOG;
}

function run(args) {
  const parsed = parse(args);
  if (parsed.error) return usage(parsed.error);
  const { flags } = parsed;
  const only = dialogOnlyReason(flags);
  if (only !== null) {
    refuse('refusal', `dialog_only:${only}`);
    out('route=dialog');
    out('dialog_only');
    process.exitCode = EXIT_DIALOG_ONLY;
    return undefined;
  }
  const v = validate(flags);
  if (v.problem) return usage(v.problem);
  const secret = text.refuseSecret([first(flags, 'question'), v.question, ...(flags.option || []), first(flags, 'recommended')]);
  if (!secret.ok) {
    refuse('refusal', `secret_refused:${secret.pattern_name}`);
    return usage(`secret_refused (${secret.pattern_name}); nothing was stored`);
  }
  const sid = text.sessionIdOf(first(flags, 'session'), process.env);
  if (!sid.ok) return usage('the session id looks like a secret; nothing was stored');   // spec 042 FR-003: nothing written, no audit line either
  const blocked = roundRefusal(v);
  if (blocked !== null) {
    refuse('refusal', blocked.reason);
    return usage(`${blocked.reason}: ${blocked.message}; nothing was stored`);
  }
  const decision = route.probe(process.env);
  if (decision.route !== 'oskar') return toDialog(null);
  const written = writeNew(v, flags, sid.value);
  if (!written.ok) return toDialog(`store_failed (${written.reason})`);
  const logged = audit.append({ qid: written.record.qid, event: 'ask', reason: 'ok', source: 'cli', question_sha256: written.record.question_sha256 });
  if (!logged.ok) err(`audit line not written (${logged.reason})`);
  print(written.record);
  process.exitCode = EXIT_OK;
  return undefined;
}

module.exports = { run, dialogOnlyReason, validate, nowMs, EXIT_DIALOG, EXIT_DIALOG_ONLY };
