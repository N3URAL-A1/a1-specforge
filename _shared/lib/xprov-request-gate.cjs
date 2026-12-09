'use strict';

// ---------------------------------------------------------------------------
// xprov-request-gate — what the two Codex gates ask before a spawn (spec 038 FR-001, FR-002, FR-009, FR-010; wave 4).
//
//   findRequest(ctx) -> { audit, file, marker, via: 'exact' | 'successor' } | null
//       ctx: { root, phase, gate, isDesign?, doc?, docBodySha?, planPath, round }. The claimed request for exactly this repository key
//       (common git dir, `marker.repo`, never the artifacts folder name), phase, gate and target hash (PLAN.md sha256 / doc + doc_body_sha256).
//       A REVISE round of the plan gate (round > 1, the PLAN.md has changed) is released by the request whose OWN spawn (an egress line
//       naming its audit line, round - 1) produced a `fail-with-findings` run of that round. Anything else is null: no spawn.
//   requestRefusal(root) -> null | { reason, detail }   Codex cannot run here at all: denied, no/void permit, customer without a legal record.
//
//   verifyRequestAudit(marker, key, auditFile?) -> { ok: true } | { ok: false, reason: 'request_unverified', detail }   (FR-023)
//       The marker's `audit` names a line of the owner audit chain (verifyLineOf: in the chain, this repository key, action consent-request, not revoked) whose
//       tool_use_id, session_id, phase, gate, target hash, question hash and doc equal the marker's field by field (F3): a marker rewritten for another target,
//       phase or gate by hand no longer matches its line and is `request_unverified`. The five Oskar keys (channel, owner_qid, delegation_path, delegation_sha256,
//       oskar_id; spec 041 FR-013) must be equal on both sides too: both absent (a dialog request) or all present and equal; any difference is `request_unverified`.
//   lifeRefusal(o, m, lines) -> null | the refusal   the request can still release a spawn: not expired (24 h, no spawn yet), inside the 3-spawn budget, not closed by a pass.
//   spawnRefusal(o, lines) -> null | { ok: false, reason, detail }   (FR-024, FR-026) the ONE rule set of the spawn, run inside the egress lock by `xprov run` (check and
//       append are one critical section) and before the snapshot by the gate. o: { root, request, gate, phase, round, planPath?, indexPath?, sent?, auditFile?, now? }, `lines` the
//       verified egress chain (null: unreadable, judged by the append). request_unverified (no marker of this repository, audit does not verify, phase/gate differ, markers of one audit line disagree, an egress
//       line of the request for another phase or gate), request_budget_spent (3 lines name the request; a further spawn of a request is only the one REVISE round 2 of THIS request
//       or a retry after a spawn that completed nothing), request_expired (FR-032: the FIRST spawn of a request, none of its egress lines yet, more than 24 h after the marker's `claimed_at`; `now` is a parameter), request_target_changed (`sent` differs from the claimed target; a successor spawn: from the current PLAN.md).
//   gateRefusal(ctx, asked, sent?) -> the same, for the gate (reads the egress chain itself); without `sent` only the identity of the request (marker, audit line, phase, gate).   spawnGuard(ctx, sent) -> the guard `appendEgress` calls under its lock.
//
// Reads the owner-home artifacts dir directly (xprov-request-store.list), never index rows alone. Request-scoped: no cache, no module state.
// ---------------------------------------------------------------------------

const X = require('./xprov.cjs');
const C = require('./xprov-common.cjs');
const RS = require('./xprov-request-store.cjs');
const RR = require('./xprov-runrecord.cjs');
const EG = require('./xprov-egress-audit.cjs');
const REC = require('./xprov-recommend.cjs');
const NP = require('./xprov-gate-nopermit.cjs');
const AU = require('./xprov-audit.cjs');
const DS = require('./xprov-design.cjs');
const DL = require('./xprov-delta.cjs');
const path = require('path');
const { permitCheck, STATES } = require('./xprov-permit.cjs');

const targetShaOf = (ctx) => {
  if (ctx.isDesign) return ctx.docBodySha;
  const buf = C.readNoFollow(ctx.planPath, X.MAX_RESULT_BYTES * 4);
  return buf === null ? null : C.sha256(buf);
};

/** The request markers of this repository key, this phase and gate (valid markers only). */
function candidates(ctx, key) {
  return RS.list(ctx.root).filter((e) => e.marker !== null && e.marker.repo === key && e.marker.phase === ctx.phase && e.marker.gate === ctx.gate);
}

const exactHit = (ctx, e, sha) => { const t = RS.targetOf(e.marker); return t.sha === sha && t.doc === (ctx.isDesign ? ctx.doc : undefined); };

/** True when an egress line of the verified chain names `audit` for this phase and gate at `round` and the repository `key`. */
function spawnedAt(lines, e, ctx, key, round) {
  return lines.some((l) => l.request === e.marker.audit && l.phase === ctx.phase && l.gate === ctx.gate && l.round === round && C.commonDirOf(l.repo) === key);
}

/** A recorded REVISE of the previous round for this gate in the phase index (pointer) whose run record is a completed REVISE of THIS request (`audit`, its run link; SEC-2). */
function reviseRecorded(ctx, round, audit) {
  const index = C.readIndex(ctx.indexPath);
  if (index === null) return false;
  return index.some((r) => r.gate === ctx.gate && Number(r.round) === round && r.verdict === X.VERDICTS.FAIL_WITH_FINDINGS && RR.requestOf(r.result_path, ctx.root) === audit
    && (() => { const rec = RR.runRecord(r.result_path, ctx.root); return rec !== null && rec.status === 'completed' && rec.response && rec.response.verdict === 'REVISE'; })());
}

function successor(ctx, list, key) {
  if (ctx.isDesign || !(ctx.round > 1)) return null;
  const chain = EG.verifyEgress();
  if (!chain.ok) return null;
  const hit = list.find((e) => reviseRecorded(ctx, ctx.round - 1, e.marker.audit) && spawnedAt(chain.lines, e, ctx, key, ctx.round - 1));
  return hit || null;
}

/** Among the exact hits the one that can still release a spawn (F2: an expired or spent request of the same target gives way to a newer one); else the first, so the refusal names it. */
function pickExact(ctx, hits) {
  if (hits.length < 2) return hits[0];
  const chain = EG.verifyEgress();
  const live = chain.ok ? hits.find((e) => lifeRefusal({ root: ctx.root, gate: ctx.gate, phase: ctx.phase, request: e.marker.audit, indexPath: ctx.indexPath, now: ctx.now }, e.marker, chain.lines) === null) : undefined;
  return live || hits[0];
}

function findRequest(ctx) {
  const key = C.commonDirOf(ctx.root);
  const sha = targetShaOf(ctx);
  if (key === null || typeof sha !== 'string') return null;
  const list = candidates(ctx, key);
  const exact = pickExact(ctx, list.filter((e) => exactHit(ctx, e, sha)));
  const found = exact || successor(ctx, list, key);
  if (!found) return null;
  return Object.freeze({ audit: found.marker.audit, file: found.file, marker: found.marker, via: exact ? 'exact' : 'successor', sha });
}

/** Codex cannot run in this repository, whatever the owner is asked: { reason, detail } or null. */
function requestRefusal(root) {
  if (C.commonDirOf(root) === null) return Object.freeze({ reason: X.REASONS.external_review_not_permitted, detail: 'not a git repository' });
  const permit = permitCheck({ repoRoot: root });
  if (permit.state === STATES.DENIED) return Object.freeze({ reason: X.REASONS.external_review_denied, detail: 'external review is denied for this repository' });
  if (REC.customerBlock(root, C.commonDirOf(root)) !== null) return Object.freeze({ reason: X.REASONS.external_review_not_permitted, detail: 'customer repository without a recorded a1-ludwig-legal decision' });
  if (permit.ok === true) return null;
  return Object.freeze({ reason: X.REASONS.external_review_not_permitted, detail: NP.isNoPermit(permit) ? `no permit (${permit.state})` : `permit state ${permit.state}` });
}

// ---------- spawn-time bindings (wave 5) ----------

const SPAWN_BUDGET = 3; // FR-026: round 1, at most one REVISE round 2, retries after codex_unavailable
const REQUEST_TTL_MS = 24 * 60 * 60 * 1000; // FR-032: the first spawn must start within 24 h of the claim
const refuse = (reason, detail) => Object.freeze({ ok: false, reason: X.REASONS[reason], detail });
const unverified = (detail) => refuse('request_unverified', detail);
const VERIFIED = Object.freeze({ ok: true });

/** The scope the marker claims, in the shape of the audit line's extra keys. */
const scopeOfMarker = (m) => { const t = RS.targetOf(m); return { phase: m.phase, gate: m.gate, target_sha256: t.sha, question_hash: m.question_hash, doc: t.doc === undefined ? null : t.doc }; };

/** FR-023: the marker's audit line is in the owner chain, of this repository and action, and carries the marker's tool_use_id, session_id, phase, gate, target and question hash. */
function verifyRequestAudit(marker, key, auditFile) {
  const v = AU.verifyLineOf(marker.audit, key, AU.ACTION.CONSENT_REQUEST, auditFile);
  const line = AU.lineOf(marker.audit, key, AU.ACTION.CONSENT_REQUEST, auditFile);
  if (v.state !== AU.STATE.OK || line === null) return unverified(v.why || 'the audit line of the request is not in the chain');
  if (marker.repo !== key) return unverified('the request marker names another repository');
  if (line.tool_use_id !== marker.tool_use_id || line.session_id !== marker.session_id) return unverified('the audit line of the request belongs to another consent answer');
  const want = scopeOfMarker(marker);
  const differs = AU.SCOPE_KEYS.filter((k) => line[k] !== want[k]);
  if (differs.length > 0) return unverified(`the audit line of the request does not carry the marker's ${differs.join(', ')} (a marker rewritten for another target, phase or gate, or a line without a scope)`);
  const oskarDiffers = AU.OSKAR_KEYS.filter((k) => line[k] !== marker[k]);
  if (oskarDiffers.length > 0) return unverified(`the audit line of the request does not carry the marker's Oskar fields (${oskarDiffers.join(', ')}): a marker claiming channel oskar needs the same five fields in its chain line, and a dialog marker or line carries none`);
  return VERIFIED;
}

const sameTarget = (a, b) => a.gate === b.gate && a.phase === b.phase && JSON.stringify(RS.targetOf(a)) === JSON.stringify(RS.targetOf(b));

/** The marker of the request in THIS repository, or a refusal. Several markers of one audit line (a copied dir) must agree on gate, phase and target. */
function markerOfRequest(o, key) {
  const siblings = RS.list(o.root).map((e) => e.marker).filter((m) => m !== null && m.audit === o.request && m.repo === key);
  if (siblings.length === 0) return { refusal: unverified('no request marker of this repository names the audit line the spawn was released by') };
  const agree = siblings.every((m) => sameTarget(m, siblings[0]));
  return agree ? { marker: siblings[0] } : { refusal: unverified('request markers of one audit line disagree on gate, phase or target hash') };
}

const planShaNow = (planPath) => { const buf = planPath === undefined ? null : C.readNoFollow(planPath, X.MAX_RESULT_BYTES * 4); return buf === null ? null : C.sha256(buf); };

/** The completed results of THIS request in the phase index (a pass or a REVISE row whose run dir carries the request link), oldest first. A failed or timed-out spawn leaves none. */
function completedOf(c) {
  const index = C.readIndex(c.indexPath);
  const rows = index === null ? [] : index.filter((r) => r.gate === c.gate && (r.verdict === X.VERDICTS.PASS || r.verdict === X.VERDICTS.FAIL_WITH_FINDINGS) && RR.requestOf(r.result_path, c.root) === c.request);
  return rows.sort((a, b) => Number(a.round) - Number(b.round));
}

/**
 * Whether a request that has spawned before may spawn again (FR-026): (a) none of its spawns completed (an outage, a timeout, a refused run: a retry, inside the
 * 3-spawn budget), or (b) plan gate: exactly one result of this request is on record and it is a REVISE (the one round 2). A pass closes the request. Without an
 * index path (the lines alone are judged) it may.
 */
function reopened(o, design) {
  if (o.indexPath === undefined) return true;
  const done = completedOf({ indexPath: o.indexPath, gate: o.gate, root: o.root, request: o.request });
  if (done.length === 0) return true;
  return !design && done.length === 1 && done[0].verdict === X.VERDICTS.FAIL_WITH_FINDINGS;
}

/** `o.now`: epoch ms or an ISO string (a test clock); absent: the real clock. NaN for an unusable value. */
const nowMs = (o) => (o.now === undefined ? Date.now() : (typeof o.now === 'number' ? o.now : Date.parse(o.now)));

/** FR-032: the claim is not older than 24 h at `now`. A claimed_at or clock that does not parse is not live (fail closed). */
function claimLive(m, now) {
  const claimed = Date.parse(m.claimed_at);
  return Number.isFinite(claimed) && Number.isFinite(now) && now - claimed <= REQUEST_TTL_MS;
}

/** Who the request is: its marker (this repository), a verified audit line, the phase and gate it was claimed for. null when it holds, else the refusal. */
function identityRefusal(o, key) {
  const found = markerOfRequest(o, key);
  if (found.refusal) return found.refusal;
  const m = found.marker;
  const audit = verifyRequestAudit(m, key, o.auditFile);
  if (!audit.ok) return audit;
  if (m.phase !== o.phase || m.gate !== o.gate) return unverified('the request was claimed for another phase or gate');
  return null;
}

/** See the header: expired (first spawn only), spent budget, closed by a pass. `lines`: the verified egress chain; `o`: { root, gate, phase, request, indexPath?, now? }. */
function lifeRefusal(o, m, lines) {
  const mine = lines.filter((l) => l.request === o.request);
  if (mine.length >= SPAWN_BUDGET) return refuse('request_budget_spent', `the request has paid for ${mine.length} spawn(s) (limit ${SPAWN_BUDGET}); a new question is needed`);
  if (mine.length === 0 && !claimLive(m, nowMs(o))) return refuse('request_expired', `the request was claimed at ${C.clip(m.claimed_at, 40)}, more than 24 hours before its first spawn; a new question and claim are needed`);
  if (mine.length > 0 && !reopened(o, m.gate === X.GATE_IDS.DESIGN_REVIEW)) return refuse('request_budget_spent', 'the request already has a completed result that is not a REVISE of this request (the one round 2); a new question is needed');
  return null;
}

/**
 * The plan hash the NEXT spawn of the request may send (plan gate; SEC-2r). Judged by what the request completed, not by the round number (an outage row moves the
 * gate's default round on): nothing completed yet = a retry of the claimed question, so the claimed target (also covers a delta copy). After its one REVISE: a spawn
 * of the REVISE round was made already = a retry of it, so what that spawn sent (the input hash of its last egress line); none yet = the true successor, which reviews
 * the current PLAN.md (round after the REVISE round, REVISE recorded for THIS request). Anything else: null, nothing matches. Without an index path (lines judged alone) as before.
 */
function expectedPlanSha(o, m, mine) {
  const target = RS.targetOf(m).sha;
  if (mine.length === 0) return target;
  if (o.indexPath === undefined) return planShaNow(o.planPath);
  const done = completedOf({ indexPath: o.indexPath, gate: o.gate, root: o.root, request: o.request });
  if (done.length === 0) return target;
  const reviseRound = Number(done[0].round);
  const after = mine.filter((l) => Number(l.round) > reviseRound);
  if (after.length > 0) return after[after.length - 1].input_sha256;
  return Number(o.round) > reviseRound && reviseRecorded(o, reviseRound, o.request) ? planShaNow(o.planPath) : null;
}

/**
 * Whether `xprov run` may send --feedback for this request (SEC-8): a completed REVISE of THIS request is on record and the round is after it, i.e. the successor
 * or the retry of the successor in `expectedPlanSha`. `--round` alone never suffices. `o`: { root, gate, request, round, indexPath }.
 */
function feedbackAllowed(o) {
  const done = completedOf({ indexPath: o.indexPath, gate: o.gate, root: o.root, request: o.request });
  const reviseRound = done.length === 1 ? Number(done[0].round) : null;
  return reviseRound !== null && done[0].verdict === X.VERDICTS.FAIL_WITH_FINDINGS && Number(o.round) > reviseRound && reviseRecorded(o, reviseRound, o.request);
}

/** See the header. Pure given the lines and the owner stores it reads. */
function spawnRefusal(o, lines) {
  const key = C.commonDirOf(o.root);
  if (key === null) return unverified('not a git repository');
  const who = identityRefusal(o, key);
  if (who) return who;
  const m = markerOfRequest(o, key).marker;
  const mine = lines === null ? [] : lines.filter((l) => l.request === o.request); // null: the chain could not be read, the append refuses that
  if (mine.some((l) => l.phase !== o.phase || l.gate !== o.gate)) return unverified('the request already released a spawn for another phase or gate');
  const gone = lifeRefusal(o, m, lines === null ? [] : lines);
  if (gone) return gone;
  const design = m.gate === X.GATE_IDS.DESIGN_REVIEW;
  const expected = design ? RS.targetOf(m).sha : expectedPlanSha(o, m, mine);
  if (o.sent !== undefined && o.sent !== expected) return refuse('request_target_changed', 'the content to be sent differs from the target the owner asked for; PLAN.md or the document changed after the claim: a new question is needed');
  return null;
}

/**
 * The gate's checks. Before the snapshot (`sent` undefined) only the identity of the request: a forged or foreign request stops there, while a spent budget or a
 * secret hit is reported by the step that finds it (snapshot first). With the hash of the copy about to be sent: the whole rule set, still before any spawn.
 * Never throws for an unreadable egress chain (the append refuses that).
 */
function gateRefusal(ctx, asked, sent) {
  const o = { root: ctx.root, request: asked.audit, gate: ctx.gate, phase: ctx.phase, round: ctx.round, planPath: ctx.planPath, indexPath: ctx.indexPath, sent, now: ctx.now };
  if (sent === undefined) { const key = C.commonDirOf(ctx.root); return key === null ? unverified('not a git repository') : identityRefusal(o, key); }
  const chain = EG.verifyEgress();
  return spawnRefusal(o, chain.ok ? chain.lines : null);
}

/** sha256 the design gate sends: the body hash of the input copy. */
function designSent(file) {
  const buf = C.readNoFollow(file, X.MAX_RESULT_BYTES * 4);
  return buf === null ? null : DS.bodyHash(buf.toString('utf8'));
}

/**
 * The plan sha `xprov run` is about to send, computed from the scan-bound input copy (F1), never taken from the caller. A full plan: the hash of the copy.
 * A delta copy (a passed review exists, only the changed sections go out): `claimed` (--sent-sha) is only a CLAIM of the full PLAN.md it was cut from and
 * counts when the delta rebuilt here from the current PLAN.md and the phase index is byte-equal to the copy; else '' (never equals a target: refused).
 */
function planSent(ctx, planInputSha) {
  if (ctx.sentSha === undefined || ctx.sentSha === planInputSha) return planInputSha;
  const dl = DL.prepare({ root: ctx.root, indexPath: path.join(ctx.phaseDir, 'xreview', 'index.json'), planPath: path.join(ctx.phaseDir, 'PLAN.md') });
  try { return dl && dl.kind === 'delta' && dl.sha256 === planInputSha && dl.planSha === ctx.sentSha ? dl.planSha : ''; } finally { DL.cleanup(dl); }
}

/** The guard `xprov run` hands `appendEgress`: run under the egress lock with the verified chain. `ctx`: the run context; `planInputSha`: the hash of the plan input copy. */
function spawnGuard(ctx, planInputSha) {
  const design = ctx.gate === X.GATE_IDS.DESIGN_REVIEW;
  const sent = design ? designSent(ctx.plan) : planSent(ctx, planInputSha);
  return (lines) => spawnRefusal({ root: ctx.root, request: ctx.request, gate: ctx.gate, phase: ctx.phase, round: ctx.round, planPath: path.join(ctx.phaseDir, 'PLAN.md'), indexPath: path.join(ctx.phaseDir, 'xreview', 'index.json'), sent: sent === null ? '' : sent, now: ctx.now }, lines);
}

/** `xprov run` without --request: the stdout of the refusal (exit 1, nothing written, no runner). */
const noRequestRefusal = () => Object.freeze({ ok: false, reason: X.REASONS.request_not_confirmed, reason_detail: 'xprov run sends to Codex only for a claimed owner request: give --request <audit line of the consent-request>; nothing was sent', result_path: null, artifacts_run_dir: null, baseline_delta: [] });

const NOT_REQUESTED_NOTICE = 'not_applicable — no owner request for Codex on this exact target (codex_not_requested); nothing was sent, the Claude review (Reinhard; Samuel on a security surface) is the review';

/** The gate report when no request is claimed: nothing is written, no runner runs. `base` is the gate's own base fields. */
function notRequested(base, root) {
  const refusal = requestRefusal(root);
  return Object.freeze({
    ...base, verdict: X.VERDICT_NOT_APPLICABLE, step: 'request-check', reason: X.REASONS.codex_not_requested,
    reason_detail: refusal === null ? 'no claimed owner request for this repository, phase, gate and target hash; nothing was sent to the external reviewer' : `${refusal.detail}; nothing was sent to the external reviewer`,
  });
}

module.exports = { feedbackAllowed, noRequestRefusal, lifeRefusal, NOT_REQUESTED_NOTICE, SPAWN_BUDGET, REQUEST_TTL_MS, claimLive, targetShaOf, findRequest, requestRefusal, notRequested, verifyRequestAudit, spawnRefusal, gateRefusal, designSent, spawnGuard };
