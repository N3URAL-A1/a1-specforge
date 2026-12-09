'use strict';

// ---------------------------------------------------------------------------
// xprov-consent-oskar-claim — the claim of an Oskar answer: `xprov consent request --via-oskar <qid> --transcript <path>` (spec 041 FR-005, FR-008..FR-017, FR-020;
// feature 051, wave 5).
//
//   claim({ root, phase, doc?, specSize?, qid, transcript? }) -> frozen { ok: true, reason: null|'already_claimed', state, gate, phase, marker_path, audit, ... }
//                                                              | frozen { ok: false, reason, detail }
//
// Writes exactly what a dialog claim writes (one chain line of action consent-request with the five Oskar keys, one request marker with the same five keys and
// tool_use_id `oskar:<qid>`, one index row), inside the consent-store lock. The checks run in ONE fixed order, the first failing one is the answer, and the owner
// question is consumed (compare-and-swap open -> used) only after every check passed and only just before the first write:
//    1 transcript_required   2 the owner verification of the answer (no_question, wrong_class, withdrawn, expired, already_used, no_answer_record, qid_mismatch,
//    question_tampered, not_oskar, pin_mismatch, peer_mismatch, bad_source, delegation_*, store_unsafe, busy)   3 the target is rebuilt (plan_missing, request_not_possible)
//    4 the vault root of this process must be the one in the binding (vodafone_repo: hub_root_mismatch; the delegation side, answer root vs binding root, is a delegation_mismatch of step 2), then the binding is compared (target_changed; a flipped recommendation of the SAME target differs in question_hash only and is judged by the yardstick:
//    not_recommended)   5 with an equal binding the stored question and options equal the rebuilt ones (question_tampered; with a changed target the text differs legitimately)   6 Vodafone, from the vault root the question was asked under (= the answer's, = this process's; vodafone_repo)
//    7 dialog wins (dialog_answer_present: a dialog marker of the same question hash answered within 24 h, in any state)   8 a No: the question is consumed, the owner
//    audit says declined_by_oskar, exit 1 request_not_confirmed, no marker   9 yardstick (not_recommended)   10 an earlier live claim of the same target (already_claimed, the
//    question stays open)   11 consume   12 the chain line   13 the marker is checked by the gate's own verifier BEFORE it is written (request_unverified)   14 marker and index row.
// One owner-audit line per call: `verify` on success (also for an ok already_claimed, reason already_claimed), `refusal` with the reason otherwise; its source word is the constant `delegation`. The qid is the secret of
// nobody: it is the name of the question; trust comes from the pin, the process tree, the transcript and the pinned delegation record, all checked in step 2.
// ---------------------------------------------------------------------------

const C = require('./xprov-common.cjs');
const OH = require('./xprov-owner-home.cjs');
const RQ = require('./xprov-consent-request.cjs');
const R = require('./xprov-consent-record.cjs');
const RI = require('./xprov-repo-identity.cjs');
const T = require('./xprov-consent-targets.cjs');
const M = require('./xprov-consent-marker.cjs');
const AU = require('./xprov-audit.cjs');
const RG = require('./xprov-request-gate.cjs');
const VF = require('./xprov-vodafone.cjs');
const BND = require('./xprov-oskar-binding.cjs');
const OV = require('./owner-verify.cjs');
const answerMod = require('./owner-answer.cjs');
const lifecycle = require('./owner-lifecycle.cjs');
const audit = require('./owner-audit.cjs');

const DIALOG_WINS_MS = 24 * 60 * 60 * 1000;
const NO_CHOICE_REASON = 'declined_by_oskar';
const refuse = (reason, detail) => Object.freeze({ ok: false, reason, detail });

function note(event, qid, reason, sha) {
  const entry = { event, qid, reason, source: 'delegation', ...(sha ? { question_sha256: sha } : {}) };
  const r = audit.append(entry);
  if (!r.ok) process.stderr.write(`owner: audit line not written (${r.reason})\n`);
}

/** True when a dialog marker of this repository, kind request and this question hash was answered within 24 h (used and expired markers count). */
function dialogAnswered(key, hash, nowMs) {
  const p = M.peekMarker(key, RQ.KIND, nowMs);
  if (p.why !== undefined) return true;   // an unreadable marker: fail closed
  const m = p.marker;
  if (!m || m.hash !== hash || m.answer === null) return false;
  const at = Date.parse(m.answer.at);
  return Number.isNaN(at) || nowMs - at <= DIALOG_WINS_MS;
}

const sameQuestion = (rec, b) => rec.question === b.question.question && JSON.stringify(rec.options) === JSON.stringify(b.question.labels);

/** The binding step: a difference in question_hash alone is a flipped recommendation of the same target (the yardstick judges it); anything else is target_changed. */
function bindingStep(stored, now) {
  const diff = BND.bindingDiff(stored, now);
  if (diff.length === 0) return null;
  if (diff.length === 1 && diff[0] === 'question_hash') return { onlyQuestion: true };
  return { refusal: refuse('target_changed', `the target changed since the question was asked (${diff.join(', ')}); ask again`) };
}

function oskarKeys(c) {
  return { channel: 'oskar', owner_qid: c.question.qid, delegation_path: c.answer.delegation.path, delegation_sha256: c.answer.delegation.sha256, oskar_id: c.answer.oskar_id };
}

function writeClaim(b, c, nowIso) {
  const keys = oskarKeys(c);
  let line;
  try {
    line = AU.appendAudit({ repo: b.key, action: AU.ACTION.CONSENT_REQUEST, now: nowIso, tool_use_id: `oskar:${c.question.qid}`, session_id: c.question.session_id, permission_mode: null,
      scope: RQ.scopeOfClaim(b), oskar: { owner_qid: keys.owner_qid, delegation_path: keys.delegation_path, delegation_sha256: keys.delegation_sha256, oskar_id: keys.oskar_id } });
  } catch (e) { return refuse(e.reason || 'audit_failed', `${R.errReason(e)}; nothing written (the owner question is used: ask again)`); }
  const owner = { tool_use_id: `oskar:${c.question.qid}`, session_id: c.question.session_id, answer: { at: c.answer.answered } };
  const marker = Object.freeze({ ...RQ.markerOf(b, owner, line, b.head, nowIso), ...keys });
  const v = RG.verifyRequestAudit(marker, b.key, undefined);
  if (v.ok !== true) return refuse('request_unverified', `the claim would not verify at the gate (${C.clip(v.detail || '', 160)}); nothing written (the owner question is used: ask again)`);
  return RQ.writeRecords(b, marker, nowIso);
}

function claimLocked(o, clock) {
  const nowIso = new Date(clock.ms).toISOString();
  const c = OV.check(o.qid, clock.ms, o.transcript, { consentClaim: true });
  if (!c.ok) { note('refusal', o.qid, c.reason, c.ctx && c.ctx.sha); return refuse(c.reason, `the Oskar answer is not usable (${c.reason}); nothing written`); }
  const sha = c.question.question_sha256;
  const fin = (r) => { note('refusal', o.qid, r.reason, sha); return r; };
  const b0 = RQ.buildFor(o);
  if (!b0.ok) return fin(b0);
  const head = RQ.headOf(o.root);
  if (head === null) return fin(refuse('head_unusable', 'HEAD does not resolve in the repository; nothing written'));
  const b = { ...b0, root: o.root, head };
  const root = answerMod.consentVaultRoot();
  if (root === null || root !== c.question.binding.vault_root) return fin(refuse('vodafone_repo', 'the vault root of the hub check is not the root the question was asked under (hub_root_mismatch); nothing written'));
  const bd = bindingStep(c.question.binding, BND.bindingOf(b, RI.readOrigin(o.root), root));
  if (bd !== null && bd.refusal) return fin(bd.refusal);
  if (bd === null && !sameQuestion(c.question, b)) return fin(refuse('question_tampered', 'the stored question differs from the question rebuilt now; nothing written'));
  const vf = VF.vodafoneRefusal(o.root, c.answer.vault_root);
  if (vf !== null) return fin(refuse(vf.reason, `a Vodafone repository (or its hub is unusable: ${vf.detail}) never goes to Codex; nothing written`));
  if (dialogAnswered(b.key, b.question.hash, clock.ms)) return fin(refuse('dialog_answer_present', 'the owner already answered this question in the dialog; the dialog governs; nothing written'));
  const consumeOrRefuse = () => { const u = OV.consumeQid(o.qid, c.ctx); return u.ok ? null : fin(refuse(u.reason, `the owner question could not be consumed (${u.reason}); nothing written`)); };
  if (c.answer.choice !== b.question.labels[1]) {
    const bad = consumeOrRefuse(); if (bad !== null) return bad;
    note('verify', o.qid, NO_CHOICE_REASON, sha);
    return refuse('request_not_confirmed', 'Oskar answered No for the request; nothing is sent to Codex; nothing written');
  }
  if (b.recommendation.recommend !== 'yes' || b.recommendation.possible !== true || (bd !== null && bd.onlyQuestion)) return fin(refuse('not_recommended', 'the recommendation is not yes now: an Oskar Yes needs a large architecture decision or high complexity; nothing written'));
  const earlier = RQ.firstClaim(o.root, b, nowIso);
  if (earlier !== null) { note('verify', o.qid, 'already_claimed', sha); return RQ.claimedResult(earlier, 'already_claimed'); }
  const bad = consumeOrRefuse(); if (bad !== null) return bad;
  const w = writeClaim(b, c, nowIso);
  note(w.ok ? 'verify' : 'refusal', o.qid, w.ok ? 'ok' : w.reason, sha);
  return w;
}

/** `o`: { root, phase, doc?, specSize?, qid, transcript? }. Never throws for a refusal; a bad scope is a typed input error (exit 2). */
function claim(o) {
  if (o.phase === undefined) throw C.inputError('give --phase <name>', 'scope_flags');
  const why = OH.homeMismatch();
  if (why !== null) { T.phaseOf(o.root, o.phase); return refuse('owner_home_mismatch', `${why}; nothing written`); }
  if (o.transcript === undefined) { note('refusal', o.qid, 'transcript_required'); return refuse('transcript_required', 'give --transcript <path> with --via-oskar; nothing written'); }
  const clock = lifecycle.nowMs();
  if (!clock.ok) return refuse('store_unsafe', `the clock is unusable (${clock.reason}); nothing written`);
  T.phaseOf(o.root, o.phase);
  return R.locked(() => claimLocked(o, clock));
}

module.exports = { claim };
