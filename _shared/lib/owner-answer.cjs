'use strict';

// ---------------------------------------------------------------------------
// owner-answer — `owner answer` and `owner pin`, Oskar's writer side (spec 040 FR-006, FR-012, FR-014, wave 3).
//
//   owner answer <qid> --choice <label|other> --source <src> [--text <free text>]
//   owner answer <qid> --choice <canonical label> --source delegation:<path> --reason <text>     (class consent-request, spec 041: see "class consent-request" below)
//   owner pin <oskar-id>
//
// Both commands succeed only inside the process tree of the pane of tmux session `=orchestrator` (owner-proctree.cjs,
// F1); anywhere else they exit 5 `not_oskar` and write no record. The lineage check runs before anything is read from
// the store, so an outsider learns nothing about questions.
//
// answer: exit 0 recorded (stdout `answered`) · 5 not_oskar · 1 refused (stdout: exactly one reason) · 2 usage.
//   Reasons: bad_qid, no_question, withdrawn, expired (24 h after `created`, same rule as verify), already_used, bad_source, bad_choice, secret_refused, already_answered,
//   store_unsafe, bad_record, write_failed.
//   source (Oskar's attestation; it does not prove Robert's identity, see the routing doc): `record:<path of an existing file
//   inside the vault root>` (absolute, or relative to the root; the root is A1_VAULT_ROOT, else <owner home>/N3URAL-Vault, resolved
//   with realpath) that contains the qid string and whose mtime is >= the question's `created`, or
//   `robert:<remote-control|terminal>:<ISO 8601 time>` with created <= time <= now + 5 min. A session, peer or dialog-text
//   reference never matches either form. The resolved vault root is pinned in the answer record (`vault_root`): verify re-checks
//   the source against THAT root and reads no environment variable (the verifier's A1_VAULT_ROOT cannot change the result).
//   choice: one option label exactly, or `other` with --text; free text is stored as `other` (field `text`) and is never
//   mapped to an option. Text is cleaned like all owner text (control characters, 300-character clip) and refused when
//   the xprov secret filter matches (the reason carries no match).
//   Record a-<qid>.json: version, qid, question_sha256 (of the stored question), choice, [text], source, vault_root, oskar_id (the
//   pinned id at answer time or null), lineage { pane_pid, pane_start, matched_pid, cli_pid, uid }, answered (ISO time).
//   An answer never consumes the question; `verify` does.
// pin: exit 0 (stdout `pinned`) · 5 not_oskar · 1 bad_id | store_unsafe | write_failed · 2 usage. Writes pin.json
//   { version, oskar_id, pinned, pane_pid, pane_start, lineage } 0600 through the store (replaces; an Oskar restart pins
//   a new id and a new pane). pane_start is the start time of the pane process, field 22 of /proc/<pane_pid>/stat (clock
//   ticks); it binds the pin to the real pane: a restart or a reused pid has another one (owner-route, owner-verify).
//   An unreadable start time refuses the pin (write_failed) and the answer (not_oskar): fail closed.
//
// Clock: A1_OWNER_NOW (an ISO time) only when the owner-home module exports TEST_MODE === true; else the real clock.
// Every outcome appends one audit line (owner-audit); a successful pin is event `pin` (qid null, source `pin`, the id is not logged).
// No stdin, no network. The only environment reads: A1_OWNER_NOW (test mode), A1_VAULT_ROOT (answer time only: the
// recorded-root path, read in vaultRoot()).
// ---------------------------------------------------------------------------

const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const OH = require('./xprov-owner-home.cjs');
const store = require('./owner-store.cjs');
const text = require('./owner-text.cjs');
const audit = require('./owner-audit.cjs');
const proctree = require('./owner-proctree.cjs');
const lifecycle = require('./owner-lifecycle.cjs');
const CC = require('./owner-consent-class.cjs');
const DELEGATION = require('./xprov-oskar-delegation.cjs');

const EXIT_REFUSED = 1;
const EXIT_USAGE = 2;
const EXIT_NOT_OSKAR = 5;
const OTHER = 'other';
const VAULT_DIR_NAME = 'N3URAL-Vault';
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
const ROBERT_RE = /^robert:(remote-control|terminal):(.+)$/;
const OSKAR_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:@/+=-]{0,127}$/;
const MAX_SOURCE_CHARS = 1024;
const MAX_RECORD_BYTES = 1024 * 1024;
const FUTURE_SKEW_MS = 5 * 60 * 1000;
const LINE_SEPARATORS = String.fromCharCode(0x2028, 0x2029);
const CONTROL_RE = new RegExp(`[\\u0000-\\u001f\\u007f-\\u009f${LINE_SEPARATORS}\\p{Cf}]`, 'u');
const ANSWER_FLAGS = Object.freeze(['--choice', '--source', '--text', '--reason']);

const out = (line) => process.stdout.write(`${line}\n`);
const usage = (msg) => { process.stderr.write(`owner: usage error: ${msg}\n`); process.exitCode = EXIT_USAGE; };
const isTestMode = () => OH.TEST_MODE === true;

function nowIso() {
  const raw = process.env.A1_OWNER_NOW;
  if (isTestMode() && typeof raw === 'string' && raw !== '' && ISO_RE.test(raw) && !Number.isNaN(Date.parse(raw))) return raw;
  return new Date().toISOString();
}

/** { positional: string[], flags: object } or { error }; every flag takes exactly one value, none twice. */
function parseArgs(args, allowed) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (typeof a !== 'string') return { error: 'arguments must be strings' };
    if (!a.startsWith('--')) { positional.push(a); continue; }
    if (!allowed.includes(a)) return { error: `unknown option ${a.slice(0, 40)}` };
    if (a in flags) return { error: `${a} given twice` };
    if (i + 1 >= args.length) return { error: `${a} needs a value` };
    flags[a] = args[i + 1];
    i += 1;
  }
  return { positional, flags };
}

/** The writer lineage; pane_start is the pane process's /proc start time (the pin binds it, wave 5), null when unreadable. */
function lineage(hit) {
  return {
    pane_pid: hit.pane_pid, pane_start: proctree.readStartTime(hit.pane_pid), matched_pid: hit.matched_pid, cli_pid: process.pid,
    uid: typeof process.geteuid === 'function' ? process.geteuid() : -1,
  };
}

/** Records the outcome in the audit log; a failing audit never changes the command result. */
function note(event, qid, reason, source, sha) {
  const entry = { event, qid: qid === undefined ? null : qid, reason, source: source === undefined ? '' : source };
  if (sha) entry.question_sha256 = sha;
  const r = audit.append(entry);
  if (!r.ok) process.stderr.write(`owner: audit line not written (${r.reason})\n`);
}

function refuse(reason, qid, source, sha) {
  note('refusal', qid, reason, source, sha);
  out(reason);
  process.exitCode = EXIT_REFUSED;
}

function notOskar(qid, source) {
  note('refusal', qid, 'not_oskar', source);
  out('not_oskar');
  process.exitCode = EXIT_NOT_OSKAR;
}

// ---------- source ----------
// `source` is Oskar's ATTESTATION of where Robert's answer came from. These checks make a careless or replayed source fail
// (wrong file, stale file, wrong time); they cannot prove that Robert said it. Residual: Oskar must relay only what Robert said.

/** The resolved vault root of THIS process (answer time), or null. Read once by `answer` and pinned in the answer record. */
function vaultRoot() {
  const env = process.env.A1_VAULT_ROOT;
  let root = null;
  if (typeof env === 'string' && env !== '') root = env;
  else { try { root = path.join(OH.ownerHome(), VAULT_DIR_NAME); } catch (_e) { return null; } }
  if (!path.isAbsolute(root)) return null;
  try { return fs.realpathSync(root); } catch (_e) { return null; }
}

/**
 * The vault root of the CONSENT route (spec 041, review round 1 SEC-1). Outside test mode it is the realpath of `<owner home>/N3URAL-Vault` and
 * nothing in the environment can move it (A1_VAULT_ROOT is ignored): the delegation record and the Vodafone hub are read from the real vault only.
 * In test mode (the swapped owner-home module of the fixture trees, which exports TEST_MODE) it is `vaultRoot()`, the fixture root. null on any error.
 */
function consentVaultRoot() {
  if (isTestMode()) return vaultRoot();
  try { return fs.realpathSync(path.join(OH.ownerHome(), VAULT_DIR_NAME)); } catch (_e) { return null; }
}

/** A record: source names a regular file inside `ctx.root`, written at/after the question was created, and naming its qid. */
function recordSourceOk(rest, ctx) {
  if (rest === '' || CONTROL_RE.test(rest) || rest !== rest.trim()) return false;
  if (typeof ctx.root !== 'string' || !path.isAbsolute(ctx.root)) return false;
  try {
    const realRoot = fs.realpathSync(ctx.root);
    const real = fs.realpathSync(path.isAbsolute(rest) ? rest : path.join(realRoot, rest));
    if (!real.startsWith(`${realRoot}${path.sep}`)) return false;
    const st = fs.statSync(real);
    if (!st.isFile() || st.size > MAX_RECORD_BYTES || st.mtimeMs < ctx.createdMs) return false;
    return fs.readFileSync(real, 'utf8').includes(ctx.qid);
  } catch (_e) { return false; }
}

/** robert:<channel>:<ISO time> with created <= time <= now + 5 min. */
function robertSourceOk(rest, ctx) {
  const m = ROBERT_RE.exec(rest);
  if (m === null || !ISO_RE.test(m[2])) return false;
  const at = Date.parse(m[2]);
  return !Number.isNaN(at) && at >= ctx.createdMs && at <= ctx.nowMs + FUTURE_SKEW_MS;
}

/**
 * True only for `record:<vault file naming the qid, not older than the question>` and `robert:<remote-control|terminal>:<ISO time in
 * [created, now + 5 min]>`. ctx: { qid, createdMs, nowMs, root } (root = the vault root recorded at answer time).
 */
function sourceOk(source, ctx) {
  if (typeof source !== 'string' || source === '' || source.length > MAX_SOURCE_CHARS) return false;
  if (ctx === null || typeof ctx !== 'object' || typeof ctx.qid !== 'string' || !Number.isFinite(ctx.createdMs) || !Number.isFinite(ctx.nowMs)) return false;
  if (source.startsWith('record:')) return recordSourceOk(source.slice('record:'.length), ctx);
  return robertSourceOk(source, ctx);
}

// ---------- choice ----------

/** { ok: true, choice, text? } | { ok: false, reason } — a label exactly, or `other` with verbatim (cleaned) text. */
function choiceFor(question, flags) {
  const choice = flags['--choice'];
  const free = flags['--text'];
  if (typeof choice !== 'string' || choice === '') return { ok: false, reason: 'bad_choice' };
  const isLabel = question.options.includes(choice);
  if (isLabel && free === undefined) return { ok: true, choice };
  if (isLabel || choice !== OTHER) return { ok: false, reason: 'bad_choice' };
  if (typeof free !== 'string' || free.trim() === '') return { ok: false, reason: 'bad_choice' };
  if (!text.refuseSecret([free]).ok) return { ok: false, reason: 'secret_refused' };
  return { ok: true, choice: OTHER, text: text.cleanText(free) };
}

// ---------- commands ----------

function readOpenQuestion(qid) {
  const q = store.readQuestion(qid);
  if (!q.ok) return { ok: false, reason: q.reason === 'not_found' ? 'no_question' : q.reason };
  if (q.record.state === 'withdrawn') return { ok: false, reason: 'withdrawn', record: q.record };
  if (q.record.state === 'used') return { ok: false, reason: 'already_used', record: q.record };
  const created = Date.parse(q.record.created);
  if (Number.isNaN(created) || lifecycle.isExpired(created, Date.parse(nowIso()))) return { ok: false, reason: 'expired', record: q.record };
  return q;
}

// ---------- class consent-request (spec 041 FR-009, FR-010) ----------
// A consent question is answered with one of its two canonical labels (never `other`, never free text), the source `delegation:<path>` of the
// ONE pinned delegation record (xprov-oskar-delegation.cjs) and a --reason (required for the Yes label). The answer record pins the vault
// root, the path and the sha256 seen; the claim re-checks them and reads no environment variable. The audit line carries the reason's
// sha256 inside its `reason` field, never the reason text, and the source word `delegation`.

const sourceWord = (source) => (typeof source === 'string' && source.startsWith('delegation:') ? 'delegation' : 'invalid');

/** { ok: true, choice, isYes } | { ok: false, reason }: exactly one of the two canonical labels, no --text. */
function consentChoice(question, flags) {
  const choice = flags['--choice'];
  const labels = question.options;
  if (flags['--text'] !== undefined || typeof choice !== 'string' || labels.length !== 2 || !labels.includes(choice)) return { ok: false, reason: 'bad_choice' };
  return { ok: true, choice, isYes: choice === labels[1] };
}

/** The audit `reason` of a recorded consent answer: `ok`, plus the sha256 of the reason text when there is one. */
const answerAuditReason = (reasonText) => (reasonText === undefined ? 'ok' : `ok:reason_sha256=${crypto.createHash('sha256').update(reasonText).digest('hex')}`);

function answerConsent(c) {
  const { qid, q, sha, flags, lin, source } = c;
  const word = sourceWord(source);
  const pick = consentChoice(q.record, flags);
  if (!pick.ok) return refuse(pick.reason, qid, word, sha);
  const del = DELEGATION.verifyDelegation(source, consentVaultRoot());
  if (!del.ok) return refuse(del.reason, qid, word, sha);
  if (!CC.sameVaultRoot(q.record.binding, del.root)) return refuse('delegation_mismatch', qid, word, sha);   // asked under another vault root: no answer
  const bad = CC.reasonProblem(flags['--reason'], pick.isYes);
  if (bad !== null) return refuse(bad, qid, word, sha);
  const reasonText = flags['--reason'] === undefined ? undefined : CC.cleanReason(flags['--reason']);
  const pin = store.readPin();
  const rec = {
    version: 1, qid, question_sha256: q.record.question_sha256, choice: pick.choice, ...(reasonText === undefined ? {} : { reason: reasonText }),
    source, vault_root: del.root,   // vault_root is the root the source check re-reads; delegation.root repeats it on purpose (the verifier compares both: one edit of either fails)
    delegation: { root: del.root, path: del.path, sha256: del.sha256 },
    oskar_id: pin.ok && typeof pin.record.oskar_id === 'string' ? pin.record.oskar_id : null, lineage: lin, answered: nowIso(),
  };
  const w = store.writeAnswer(rec);
  if (!w.ok) return refuse(w.reason === 'exists' ? 'already_answered' : w.reason, qid, word, sha);
  note('answer', qid, answerAuditReason(reasonText), word, sha);
  out('answered');
  return undefined;
}

function answer(args) {
  const parsed = parseArgs(args, ANSWER_FLAGS);
  if (parsed.error) return usage(`owner answer: ${parsed.error}`);
  if (parsed.positional.length !== 1) return usage('owner answer <qid> --choice <label|other> --source <source> [--text <free text>]');
  const qid = parsed.positional[0];
  const source = parsed.flags['--source'];
  const logQid = store.QID_RE.test(qid) ? qid : null;
  const hit = proctree.inOrchestratorTree();
  if (!hit.ok) return notOskar(logQid, source);
  const lin = lineage(hit);
  if (lin.pane_start === null) return notOskar(logQid, source);   // no provable pane identity: fail closed
  if (logQid === null) return refuse('bad_qid', null, source);
  const q = readOpenQuestion(qid);
  const sha = q.record ? q.record.question_sha256 : undefined;
  const consent = q.record !== undefined && q.record.class === CC.CONSENT_CLASS;
  if (!consent && parsed.flags['--reason'] !== undefined) return usage('owner answer: --reason belongs to a question of class consent-request');
  if (!q.ok) return refuse(q.reason, qid, consent ? sourceWord(source) : source, sha);
  if (consent) return answerConsent({ qid, q, sha, flags: parsed.flags, lin, source });
  const root = vaultRoot();
  const ctx = { qid, createdMs: Date.parse(q.record.created), nowMs: Date.parse(nowIso()), root };
  if (!sourceOk(source, ctx)) return refuse('bad_source', qid, source, sha);
  const pick = choiceFor(q.record, parsed.flags);
  if (!pick.ok) return refuse(pick.reason, qid, source, sha);
  const pin = store.readPin();
  const rec = {
    version: 1, qid, question_sha256: q.record.question_sha256, choice: pick.choice,
    ...(pick.text === undefined ? {} : { text: pick.text }),
    source, vault_root: root, oskar_id: pin.ok && typeof pin.record.oskar_id === 'string' ? pin.record.oskar_id : null,
    lineage: lin, answered: nowIso(),
  };
  const w = store.writeAnswer(rec);
  if (!w.ok) return refuse(w.reason === 'exists' ? 'already_answered' : w.reason, qid, source, sha);
  note('answer', qid, 'ok', source, sha);
  out('answered');
}

function pin(args) {
  const parsed = parseArgs(args, []);
  if (parsed.error) return usage(`owner pin: ${parsed.error}`);
  if (parsed.positional.length !== 1) return usage('owner pin <oskar-id>');
  const id = parsed.positional[0];
  const hit = proctree.inOrchestratorTree();
  if (!hit.ok) return notOskar(null, 'pin');
  if (!OSKAR_ID_RE.test(id) || !text.refuseSecret([id]).ok) return refuse('bad_id', null, 'pin');
  const lin = lineage(hit);
  if (lin.pane_start === null) return refuse('write_failed', null, 'pin');
  const w = store.writePin({ version: 1, oskar_id: id, pinned: nowIso(), pane_pid: lin.pane_pid, pane_start: lin.pane_start, lineage: lin });
  if (!w.ok) return refuse(w.reason === 'store_unsafe' ? 'store_unsafe' : 'write_failed', null, 'pin');
  note('pin', null, 'ok', 'pin');
  out('pinned');
}

module.exports = { answer, pin, sourceOk, nowIso, vaultRoot, consentVaultRoot };
