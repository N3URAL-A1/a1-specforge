'use strict';

// `review round` with an owner decision (gate review-round-limit). The decision is never caller testimony alone:
//   --qid <qid> [--transcript <file>] [--decision <label>]  the label is read from the verified owner answer of a question of
//                        class round-limit bound to this repository root, scope and kind; the qid is consumed last.
//   --decision <label> --dialog-unverified                  a dialog answer leaves no record: allowed only when the
//                        orchestrator route is not available, and marked dialog-unverified on the gate line.
// A refusal consumes nothing. Residual: a crash between the consume and the exit-time gate line burns the answer (ask again).

const fs = require('fs');
const path = require('path');
const gateLog = require('./gate-log.cjs');
const { emitExit } = require('./emit-exit.cjs');
const { ROUND_CLASS, OPTIONS } = require('./owner-round-class.cjs');

const PROOF_VERIFIED = 'owner-verified';
const PROOF_DIALOG = 'dialog-unverified';
const COUNT_KEYS = Object.freeze(['blockers', 'majors', 'minors', 'size']);
const DIALOG_NOTE = `; the decision is ${PROOF_DIALOG}: name it in the PR body Verlauf block and in the retro`;
const WHY = Object.freeze({
  blocker_not_acceptable: 'the last pr round has an open BLOCKER; accept covers MAJORs only (fix or split the BLOCKER)',
  no_decision_pending: 'no owner decision is pending in this scope (fewer than 2 rounds without a pass)',
});

/** True when the call records an owner decision (any of the four flags). */
const isDecisionCall = (flags) => ['decision', 'qid', 'transcript', 'dialog-unverified'].some((k) => k in flags);

/** Flag combinations that need no file and no store; returns { reason, message } or null. */
function flagProblem(flags) {
  const p = (reason, message) => ({ reason, message });
  if (COUNT_KEYS.some((k) => k in flags)) return p('mixed_call', 'a decision call takes no counts');
  if (flags.qid !== undefined && flags['dialog-unverified']) return p('mixed_call', '--qid and --dialog-unverified exclude each other');
  if (flags.qid === undefined && flags.transcript !== undefined) return p('mixed_call', '--transcript belongs to --qid');
  if (flags.decision !== undefined && !OPTIONS.includes(flags.decision)) return p('decision_invalid', '--decision must be simplify, split or accept');
  if (flags.qid !== undefined) return null;
  if (!flags['dialog-unverified']) return p('proof_required', 'give --qid <qid> (verified owner answer) or, without the orchestrator, --dialog-unverified (dialog answer)');
  return flags.decision === undefined ? p('decision_invalid', '--dialog-unverified needs --decision simplify|split|accept') : null;
}

/** null when the dialog is the route, else the refusal with the exact `owner ask` call. */
function routeProblem(root, scope, kind) {
  if (require('./owner-route.cjs').probe(process.env).route !== 'oskar') return null;
  const tools = path.join(__dirname, '..', 'a1-tools.cjs');
  const ask = `node ${tools} owner ask --class ${ROUND_CLASS} --scope ${scope} --kind ${kind} --repo ${JSON.stringify(root)} --recommended <simplify|split|accept> --session "$CLAUDE_CODE_SESSION_ID"`;
  return { reason: 'qid_required', message: `the orchestrator answers here, a dialog answer is not enough; ask with: ${ask}`, extra: { ask } };
}

function auditNote(event, qid, reason, sha) {
  const audit = require('./owner-audit.cjs');
  const r = audit.append({ qid, event, reason, source: 'cli', ...(sha ? { question_sha256: sha } : {}) });
  if (!r.ok) process.stderr.write(`owner: audit line not written (${r.reason})\n`);
}

/** Every owner-verify check without the consume, then class, binding and label. { ok, decision, ctx } | { ok: false, reason, ctx }. */
function verifiedAnswer(flags, want) {
  const OV = require('./owner-verify.cjs');
  const clock = require('./owner-lifecycle.cjs').nowMs();
  if (!clock.ok) return { ok: false, reason: 'store_unsafe' };
  const c = OV.check(flags.qid, clock.ms, flags.transcript);
  if (!c.ok) return c;
  const no = (reason) => ({ ok: false, reason, ctx: c.ctx });
  if (c.question.class !== ROUND_CLASS) return no('wrong_class');
  const b = c.question.binding;
  if (b.repo !== want.root || b.scope !== want.scope || b.kind !== want.kind) return no('binding_mismatch');
  if (!OPTIONS.includes(c.answer.choice)) return no('choice_not_a_decision');
  if (flags.decision !== undefined && flags.decision !== c.answer.choice) return no('decision_mismatch');
  return { ok: true, decision: c.answer.choice, ctx: c.ctx, consume: () => OV.consumeQid(flags.qid, c.ctx) };
}

/**
 * The decision with its proof, or { ok: false, reason, message, extra }. `want`: { root, scope, kind }. Writes nothing
 * but the owner audit line of a refused qid.
 */
function proofOf(flags, want) {
  const flag = flagProblem(flags);
  if (flag !== null) return { ok: false, ...flag };
  if (flags.qid === undefined) {
    const route = routeProblem(want.root, want.scope, want.kind);
    return route === null ? { ok: true, decision: flags.decision, proof: PROOF_DIALOG } : { ok: false, ...route };
  }
  const v = verifiedAnswer(flags, want);
  if (v.ok) return { ...v, proof: PROOF_VERIFIED };
  if (require('./owner-store.cjs').QID_RE.test(flags.qid)) auditNote('refusal', flags.qid, v.reason, v.ctx && v.ctx.sha);
  return { ok: false, reason: v.reason, message: `the owner answer of this qid is not usable for this decision (${v.reason}); nothing was consumed` };
}

/**
 * Records one owner decision. `deps` comes from review-round.cjs (no require cycle): UsageError, readChain,
 * historyFrom, evaluateDecision, firstSeen, next. Order: proof, chain, pending and BLOCKER rule, consume, gate line.
 */
function runDecision(flags, scope, kind, deps) {
  const ctx = gateLog.gitContext(process.cwd());
  if (!ctx) throw new deps.UsageError('not_a_repo', 'not inside a git work tree');
  const proof = proofOf(flags, { root: fs.realpathSync(ctx.root), scope, kind });
  if (!proof.ok) throw new deps.UsageError(proof.reason, proof.message, proof.extra);
  const { records } = deps.readChain(scope, true);
  const res = deps.evaluateDecision(deps.historyFrom(records, kind), kind, proof.decision);
  if (!res.ok) throw new deps.UsageError(res.reason, WHY[res.reason]);
  const extra = { round_kind: kind, round_decision: proof.decision, round_proof: proof.proof };
  if (proof.proof === PROOF_VERIFIED) {
    const used = proof.consume();
    if (!used.ok) throw new deps.UsageError(used.reason, `the owner question could not be consumed (${used.reason}); nothing recorded`);
    auditNote('verify', flags.qid, 'ok', proof.ctx.sha);
    extra.round_qid = flags.qid;
  }
  gateLog.setRecordExtra(extra);
  const next = proof.proof === PROOF_DIALOG ? `${deps.next}${DIALOG_NOTE}` : deps.next;
  return emitExit(0, `${JSON.stringify({ ...res, proof: proof.proof, scope, scope_first_seen: deps.firstSeen(records), next })}\n`, '');
}

module.exports = { isDecisionCall, runDecision, PROOF_VERIFIED, PROOF_DIALOG };
