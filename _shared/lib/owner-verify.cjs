'use strict';

// ---------------------------------------------------------------------------
// owner-verify — `owner verify <qid> [--transcript <path>]`, the asker's check of an owner answer (spec 040 FR-007 to
// FR-011, wave 4).
//
// The ONLY input to acceptance is the stored records (question, answer, pin). This module reads no environment
// variable itself, no stdin, and its argv parser knows one flag, --transcript; there is no answer-text, choice or
// decision input (FR-011). The clock comes from owner-lifecycle.nowMs (A1_OWNER_NOW in test mode only).
//
// Output: exit 0 ONLY on accept; stdout is the two lines `verified` and `decision=<label>` (or `decision=other:<text>`,
// cleaned to one line). Every refusal exits 1 with exactly ONE reason on stdout, from the fixed list
//   no_question, no_answer_record, qid_mismatch, question_tampered, expired, withdrawn, already_used, not_oskar,
//   pin_mismatch, peer_mismatch, transcript_too_large, transcript_malformed, bad_source, store_unsafe, busy  (`busy` = retryable: the question is still open, another process holds the claim)
// A question of class consent-request (spec 041) is never accepted here: `consent_class` (exit 1, nothing consumed, audit `refusal`). Only the claim
// of `xprov consent request --via-oskar` takes it, through `check(qid, nowMs, transcript, { consentClaim: true })` (every stage WITHOUT the consume) and
// then `consumeQid(qid, ctx)`; for the claim `wrong_class`, `transcript_required`, `delegation_missing` and `delegation_mismatch` join the list.
// Usage errors (wrong arguments, an unusable test clock) exit 2 with the reason on stderr and nothing on stdout.
//
// Check order (a case never returns two reasons): store safety, question exists, withdrawn, expired, used, answer
// exists, qid, sha, source validity (and a valid choice), pin id match, lineage record, pin pane match, transcript envelope. Then the consume.
//   - store_unsafe: the store refused the state dir or a file (also an unresolvable state dir).
//   - no_question: malformed qid, no state dir or no question file. A question that fails validation or has no parseable
//     `created` time is question_tampered (fail closed).
//   - expired: 24 h after `created` (the stored `expires` is not trusted), same rule as owner-lifecycle.isExpired.
//   - qid_mismatch: the answer file for this qid does not validate as an answer for this qid (store: bad_record).
//   - question_tampered: the sha recomputed from the stored question differs from the stored sha, or the answer's sha
//     differs from it.
//   - bad_source: the answer's source no longer matches `record:<vault file naming the qid, mtime >= created, inside the
//     vault root RECORDED in the answer>` | `robert:<channel>:<ISO time in [created, now + 5 min]>` (owner-answer.sourceOk), or its choice is neither one option label nor `other` with text.
//   - pin_mismatch: fail closed when pin.json is missing or unreadable for ANY reason, when the pin has no id, when the
//     answer's `oskar_id` is null (answer written before any pin) or differs from the pin's.
//   - not_oskar: the answer carries no usable writer lineage (pane_pid, matched_pid, cli_pid positive integers) or its
//     uid is not this process's uid.
//   - pin_mismatch (wave 5) also when the pin does not name the pane the answer was written from: the pin must carry
//     pane_pid and pane_start (integers) equal to answer.lineage.pane_pid and .pane_start (an Oskar restart or a reused pid
//     has another pane); an old pin without them fails closed. Checked after the lineage record (not_oskar first).
//     Also live (review m5): the pane process must still exist with the pinned /proc start time (owner-proctree.readStartTime,
//     /proc only, nothing spawned); a restarted Oskar that did not pin again, or a reused pid, is pin_mismatch.
//   - peer_mismatch (FR-012/FR-013): only with --transcript. owner-transcript.findAnswer must find a TOP-LEVEL entry (user
//     or queued form) with a structural peer origin whose `from` equals the pinned id and whose body carries `[owner-answer:<qid>]`; a missing
//     file, text that merely looks like an envelope, a nested block or another sender all give peer_mismatch. The display
//     name is never read. Without --transcript the check is skipped (open point O-2).
//     Checked last, right before the consume: a refusal never consumes the question.
//   - transcript_too_large (a line or the file over the reader's caps, or a scan past the reader's deadline) and transcript_malformed (a newline-terminated line
//     that is not a JSON object): same stage. Both are terminal for that transcript. A cap or a malformed line stays in an
//     append-only log, so the same file is refused again; only a deadline refusal depends on machine load. One unterminated final line is skipped by the reader, not refused.
//   - already_used: state `used`, and the store's `state_mismatch` of a lost consume race (FR-008). The store's `busy` (the
//     question is still open, the claim marker is held, a short wait did not change that) is its own reason `busy`: retryable.
// Consume: store.transition(qid, 'open', 'used') — atomic compare-and-swap; of N parallel verifies exactly one wins.
// Audit: one line per verify, success (event `verify`, reason `ok`) and refusal (event `refusal`, reason). The line holds
// the sha, never the question text.
// ---------------------------------------------------------------------------

const fs = require('fs');
const store = require('./owner-store.cjs');
const text = require('./owner-text.cjs');
const audit = require('./owner-audit.cjs');
const lifecycle = require('./owner-lifecycle.cjs');
const answerMod = require('./owner-answer.cjs');
const transcript = require('./owner-transcript.cjs');
const proctree = require('./owner-proctree.cjs');
const CC = require('./owner-consent-class.cjs');
const DELEGATION = require('./xprov-oskar-delegation.cjs');

const EXIT_REFUSED = 1;
const EXIT_USAGE = 2;
const OTHER = 'other';
const TRANSCRIPT_FLAG = '--transcript';
/** Reader refusals with a reason of their own; every other reader refusal is peer_mismatch. */
const READER_REASONS = Object.freeze({ too_large: 'transcript_too_large', malformed: 'transcript_malformed' });

const out = (line) => process.stdout.write(`${line}\n`);
const usage = (msg) => { process.stderr.write(`owner verify: usage error: ${msg}\n`); process.exitCode = EXIT_USAGE; };
const isPosInt = (v) => Number.isInteger(v) && v > 0;
const refusal = (reason, ctx) => ({ ok: false, reason, ctx: ctx || {} });

/** { qid, transcript } or { error }; `--transcript` takes one value and may be given once. */
function parseArgs(args) {
  const positional = [];
  let transcript;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (typeof a !== 'string') return { error: 'arguments must be strings' };
    if (!a.startsWith('--')) { positional.push(a); continue; }
    if (a !== TRANSCRIPT_FLAG) return { error: `unknown option ${a.slice(0, 40)}` };
    if (transcript !== undefined) return { error: `${a} given twice` };
    if (i + 1 >= args.length || args[i + 1] === '') return { error: `${a} needs a value` };
    transcript = args[i + 1];
    i += 1;
  }
  if (positional.length !== 1) return { error: 'owner verify <qid> [--transcript <path>]' };
  return { qid: positional[0], transcript };
}

function questionStage(qid, nowMs, claim) {
  const q = store.readQuestion(qid);
  if (!q.ok) {
    if (q.reason === 'not_found') return refusal('no_question');
    if (q.reason === 'store_unsafe') return refusal('store_unsafe');
    return refusal('question_tampered');
  }
  const rec = q.record;
  const ctx = { sha: rec.question_sha256 };
  const created = Date.parse(rec.created);
  if (Number.isNaN(created)) return refusal('question_tampered', ctx);
  const isConsent = rec.class === CC.CONSENT_CLASS;
  if (claim && !isConsent) return refusal('wrong_class', ctx);          // the claim of spec 041 takes the consent class only
  if (!claim && isConsent) return refusal('consent_class', ctx);         // generic verify never accepts or spends a consent question (FR-012)
  if (rec.state === 'withdrawn') return refusal('withdrawn', ctx);
  if (lifecycle.isExpired(created, nowMs)) return refusal('expired', ctx);
  if (rec.state === 'used') return refusal('already_used', ctx);
  return { ok: true, record: rec, ctx };
}

function answerStage(qid, q) {
  const a = store.readAnswer(qid);
  if (!a.ok) {
    const reason = { not_found: 'no_answer_record', store_unsafe: 'store_unsafe', bad_record: 'qid_mismatch' }[a.reason];
    return refusal(reason || 'qid_mismatch', q.ctx);
  }
  const rec = a.record;
  if (rec.qid !== qid) return refusal('qid_mismatch', q.ctx);
  if (text.sha256Question(q.record) !== q.record.question_sha256 || rec.question_sha256 !== q.record.question_sha256) {
    return refusal('question_tampered', { ...q.ctx, source: rec.source });
  }
  return { ok: true, record: rec, ctx: { ...q.ctx, source: rec.source } };
}

function choiceOk(question, answer) {
  if (typeof answer.choice !== 'string' || answer.choice === '') return false;
  if (answer.choice === OTHER) return typeof answer.text === 'string' && answer.text.trim() !== '';
  return question.options.includes(answer.choice) && answer.text === undefined;
}

function lineageOk(lin) {
  if (lin === null || typeof lin !== 'object' || Array.isArray(lin)) return false;
  const uid = typeof process.geteuid === 'function' ? process.geteuid() : -1;
  return isPosInt(lin.pane_pid) && isPosInt(lin.matched_pid) && isPosInt(lin.cli_pid) && lin.uid === uid;
}

/** The pin still names the pane the answer was written from: same pane pid and same /proc start time (restart, pid reuse). */
function paneOk(pin, lin) {
  return isPosInt(pin.pane_pid) && isPosInt(pin.pane_start) && lin.pane_pid === pin.pane_pid && lin.pane_start === pin.pane_start;
}

/** The source re-check uses the vault root RECORDED at answer time (never an environment variable of the verifier). */
function sourceCtx(q, a, nowMs) {
  return { qid: q.record.qid, createdMs: Date.parse(q.record.created), nowMs, root: a.record.vault_root };
}

/** The pinned pane is the SAME live process: its /proc start time (read from /proc only, no child process) is still the pinned one. */
function paneLive(pin) {
  return proctree.readStartTime(pin.pane_pid) === pin.pane_start;
}

/** Class consent-request: canonical label, a reason (Yes), `delegation:` source, and the pinned record still as recorded. null | reason name. */
function consentSourceProblem(q, a) {
  const rec = a.record;
  if (!choiceOk(q.record, rec) || q.record.options.length !== 2 || !q.record.options.includes(rec.choice) || rec.text !== undefined) return 'bad_source';   // a label, never `other` or free text
  if (CC.reasonProblem(rec.reason, rec.choice === q.record.options[1]) !== null) return 'bad_source';
  const del = DELEGATION.verifyDelegation(rec.source, rec.vault_root);
  if (!del.ok) return del.reason;
  const pinned = rec.delegation;
  const same = pinned !== null && typeof pinned === 'object' && pinned.root === del.root && pinned.path === del.path && pinned.sha256 === del.sha256;
  return same && rec.vault_root === del.root && CC.sameVaultRoot(q.record.binding, del.root) ? null : 'delegation_mismatch';
}

function trustStage(q, a, nowMs, consent) {
  const ctx = a.ctx;
  if (consent) {
    const why = consentSourceProblem(q, a);
    if (why !== null) return refusal(why, ctx);
  } else if (!answerMod.sourceOk(a.record.source, sourceCtx(q, a, nowMs)) || !choiceOk(q.record, a.record)) return refusal('bad_source', ctx);
  const pin = store.readPin();
  const id = pin.ok ? pin.record.oskar_id : null;
  if (typeof id !== 'string' || id === '' || a.record.oskar_id !== id) return refusal('pin_mismatch', ctx);
  if (!lineageOk(a.record.lineage)) return refusal('not_oskar', ctx);
  if (!paneOk(pin.record, a.record.lineage) || !paneLive(pin.record)) return refusal('pin_mismatch', ctx);   // an Oskar restart without a re-pin invalidates
  return { ok: true, pinId: id };
}

/** The claim's transcript is a regular file of this uid, not a symlink (T15); the reader itself opens it O_NOFOLLOW. */
function ownRegularFile(file) {
  try {
    const st = fs.lstatSync(file);
    return st.isFile() && st.uid === (typeof process.geteuid === 'function' ? process.geteuid() : -1);
  } catch (_e) { return false; }
}

/** FR-012: with --transcript, a top-level envelope from the pinned id must carry [owner-answer:<qid>]. Without it: skipped (O-2). */
function envelopeStage(file, qid, pinId, ctx, strict) {
  if (file === undefined) return { ok: true };
  if (strict && !ownRegularFile(file)) return refusal('peer_mismatch', ctx);
  const r = transcript.findAnswer(file, { from: pinId, qid });
  return r.ok ? { ok: true } : refusal(READER_REASONS[r.reason] || 'peer_mismatch', ctx);
}

function consume(qid, ctx) {
  const t = store.transition(qid, 'open', 'used');
  if (t.ok) return { ok: true };
  if (t.reason === 'state_mismatch') return refusal('already_used', ctx);   // the question left `open`: another verify (or a withdraw) won
  if (t.reason === 'busy') return refusal('busy', ctx);                       // still open, claim held by someone else: retryable, not used
  if (t.reason === 'store_unsafe') return refusal('store_unsafe', ctx);
  return refusal(t.reason === 'not_found' ? 'no_question' : 'question_tampered', ctx);
}

/**
 * Every stage WITHOUT the consume: { ok: true, answer, question, ctx, pinId } | { ok: false, reason, ctx }. No output, no write.
 * opts.consentClaim === true is the claim of spec 041: the question must be of class consent-request (else `wrong_class`) and the
 * transcript is mandatory (`transcript_required`) and must be an own regular file. Without it a consent-request question is `consent_class`.
 */
function check(qid, nowMs, transcriptFile, opts) {
  const claim = opts !== undefined && opts !== null && opts.consentClaim === true;
  if (!store.QID_RE.test(qid)) return refusal('no_question');
  if (claim && transcriptFile === undefined) return refusal('transcript_required');
  const q = questionStage(qid, nowMs, claim);
  if (!q.ok) return q;
  const a = answerStage(qid, q);
  if (!a.ok) return a;
  const trust = trustStage(q, a, nowMs, claim);
  if (!trust.ok) return trust;
  const env = envelopeStage(transcriptFile, qid, trust.pinId, a.ctx, claim);
  if (!env.ok) return env;
  return { ok: true, answer: a.record, question: q.record, ctx: a.ctx, pinId: trust.pinId };
}

/** The whole decision as data: { ok: true, answer, ctx } | { ok: false, reason, ctx }. No output here. */
function decide(qid, nowMs, transcriptFile) {
  const c = check(qid, nowMs, transcriptFile);
  if (!c.ok) return c;
  const used = consume(qid, c.ctx);
  return used.ok ? { ok: true, answer: c.answer, ctx: c.ctx } : used;
}

function note(event, qid, reason, ctx) {
  const entry = { event, qid: store.QID_RE.test(qid) ? qid : null, reason, source: ctx.source === undefined ? '' : ctx.source };
  if (ctx.sha) entry.question_sha256 = ctx.sha;
  const r = audit.append(entry);
  if (!r.ok) process.stderr.write(`owner: audit line not written (${r.reason})\n`);
}

const decisionLine = (answer) => (answer.choice === OTHER ? `decision=other:${text.cleanText(answer.text)}` : `decision=${text.cleanText(answer.choice)}`);

function run(args) {
  const parsed = parseArgs(Array.isArray(args) ? args : []);
  if (parsed.error) return usage(parsed.error);
  const clock = lifecycle.nowMs();
  if (!clock.ok) return usage(clock.reason);
  let result;
  try {
    result = decide(parsed.qid, clock.ms, parsed.transcript);
  } catch (_e) {
    result = refusal('store_unsafe');
  }
  if (!result.ok) {
    note('refusal', parsed.qid, result.reason, result.ctx);
    out(result.reason);
    process.exitCode = EXIT_REFUSED;
    return undefined;
  }
  note('verify', parsed.qid, 'ok', result.ctx);
  out('verified');
  out(decisionLine(result.answer));
  return undefined;
}

/** Consumes the question (compare-and-swap open -> used): the LAST step of a decision. { ok: true } | { ok: false, reason, ctx }. */
const consumeQid = consume;

module.exports = { run, decide, parseArgs, check, consumeQid };
