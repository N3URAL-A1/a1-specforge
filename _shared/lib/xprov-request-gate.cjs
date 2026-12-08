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
// Reads the owner-home artifacts dir directly (xprov-request-store.list), never index rows alone. Request-scoped: no cache, no module state.
// ---------------------------------------------------------------------------

const X = require('./xprov.cjs');
const C = require('./xprov-common.cjs');
const RS = require('./xprov-request-store.cjs');
const RR = require('./xprov-runrecord.cjs');
const EG = require('./xprov-egress-audit.cjs');
const REC = require('./xprov-recommend.cjs');
const NP = require('./xprov-gate-nopermit.cjs');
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

/** A recorded REVISE of the previous round for this gate in the phase index (pointer) whose run record is a completed REVISE. */
function reviseRecorded(ctx, round) {
  const index = C.readIndex(ctx.indexPath);
  if (index === null) return false;
  return index.some((r) => r.gate === ctx.gate && Number(r.round) === round && r.verdict === X.VERDICTS.FAIL_WITH_FINDINGS
    && (() => { const rec = RR.runRecord(r.result_path, ctx.root); return rec !== null && rec.status === 'completed' && rec.response && rec.response.verdict === 'REVISE'; })());
}

function successor(ctx, list, key) {
  if (ctx.isDesign || !(ctx.round > 1) || !reviseRecorded(ctx, ctx.round - 1)) return null;
  const chain = EG.verifyEgress();
  if (!chain.ok) return null;
  const hit = list.find((e) => spawnedAt(chain.lines, e, ctx, key, ctx.round - 1));
  return hit || null;
}

function findRequest(ctx) {
  const key = C.commonDirOf(ctx.root);
  const sha = targetShaOf(ctx);
  if (key === null || typeof sha !== 'string') return null;
  const list = candidates(ctx, key);
  const exact = list.find((e) => exactHit(ctx, e, sha));
  const found = exact || successor(ctx, list, key);
  if (!found) return null;
  return Object.freeze({ audit: found.marker.audit, file: found.file, marker: found.marker, via: exact ? 'exact' : 'successor' });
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

const NOT_REQUESTED_NOTICE = 'not_applicable — no owner request for Codex on this exact target (codex_not_requested); nothing was sent, the Claude review (Reinhard; Samuel on a security surface) is the review';

/** The gate report when no request is claimed: nothing is written, no runner runs. `base` is the gate's own base fields. */
function notRequested(base, root) {
  const refusal = requestRefusal(root);
  return Object.freeze({
    ...base, verdict: X.VERDICT_NOT_APPLICABLE, step: 'request-check', reason: X.REASONS.codex_not_requested,
    reason_detail: refusal === null ? 'no claimed owner request for this repository, phase, gate and target hash; nothing was sent to the external reviewer' : `${refusal.detail}; nothing was sent to the external reviewer`,
  });
}

module.exports = { NOT_REQUESTED_NOTICE, findRequest, requestRefusal, notRequested };
