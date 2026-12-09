'use strict';

// ---------------------------------------------------------------------------
// xprov-consent-oskar — `xprov consent oskar-ask`, the ask side of the Oskar route for the per-target Codex request consent
// (spec 041 FR-001 to FR-004, FR-006, FR-007, FR-016, FR-020; feature 051, wave 3).
//
//   ask({ root, phase, doc?, specSize?, session? }) -> { ok: true, route: 'oskar', qid, message } | { ok: false, reason, detail }
//       Builds the canonical xprov-Anfrage question with `buildFor` (xprov-consent-request.cjs), so its text, labels and hash are byte-equal to what
//       `xprov consent question --kind request` prints for the same state, and writes ONE owner question record of class consent-request
//       (owner-store.cjs: 0600, qid 128 bit, 24 h, state open) with the full target binding (xprov-oskar-binding.cjs). It sends nothing, opens no
//       socket, creates no consent marker and changes no permit, denial, waiver or consent store. `message` is the SendMessage text for Oskar.
//   Fixed check order (the first refusal wins, nothing is written by any refusal):
//       home mismatch -> buildFor (plan_missing, request_not_possible; a bad --doc or phase is a typed input error, exit 2) -> route probe
//       (`route_dialog`: not the aiserver, no running pinned Oskar, any probe error; no file and no audit line) -> Vodafone hub check (vodafone_repo)
//       -> yardstick (not_recommended unless the recommendation is yes and Codex is possible) -> dialog in progress (dialog_in_progress) -> write
//       the question (store_unsafe) -> owner audit line `ask` (source delegation, sha of the question, no text) -> result.
//   Every refusal but route_dialog and owner_home_mismatch appends one owner-audit line { qid: null, event: ask, reason, source: delegation } (FR-020; no file, no text). owner_home_mismatch is the second exception: HOME is not the owner home, so no owner store is written, the audit included (audit.append would bypass OH.assertWritable).
//   Reasons: owner_home_mismatch, plan_missing, request_not_possible, route_dialog, vodafone_repo, not_recommended, dialog_in_progress, store_unsafe.
//
// The vault root (owner-answer.consentVaultRoot: the real vault, never A1_VAULT_ROOT, outside test mode) is read ONCE here for the Vodafone check and is stored in the binding (vault_root); the answer and the claim must agree with it.
// No network, no child process of its own (the git and tmux reads are the existing modules'). Request-scoped: no module state.
// ---------------------------------------------------------------------------

const C = require('./xprov-common.cjs');
const OH = require('./xprov-owner-home.cjs');
const RQ = require('./xprov-consent-request.cjs');
const RI = require('./xprov-repo-identity.cjs');
const T = require('./xprov-consent-targets.cjs');
const M = require('./xprov-consent-marker.cjs');
const VF = require('./xprov-vodafone.cjs');
const BND = require('./xprov-oskar-binding.cjs');
const PIN = require('./xprov-oskar-pin.cjs');
const CC = require('./owner-consent-class.cjs');
const store = require('./owner-store.cjs');
const audit = require('./owner-audit.cjs');
const route = require('./owner-route.cjs');
const text = require('./owner-text.cjs');
const answerMod = require('./owner-answer.cjs');
const askMod = require('./owner-ask.cjs');

const TTL_MS = 24 * 60 * 60 * 1000;
const QID_TRIES = 3;
const UNKNOWN_SESSION = 'unknown';
const TOOLS_PLACEHOLDER = '<a1-tools>';   // never an absolute path or an environment value of the asker: Oskar runs the call from its own plugin checkout

const refuse = (reason, detail) => Object.freeze({ ok: false, reason, detail });

/** FR-020: every refusal but `route_dialog` and `owner_home_mismatch` (HOME is not the owner home: no owner store is written) leaves one owner-audit line (no qid yet, source delegation, no text); a failing audit changes nothing. */
function refuseAudited(reason, detail) {
  const logged = audit.append({ qid: null, event: 'ask', reason, source: 'delegation' });
  if (!logged.ok) process.stderr.write(`owner: audit line not written (${logged.reason})\n`);
  return refuse(reason, detail);
}

/** The session id of the question record: --session, else CLAUDE_SESSION_ID, else `unknown`; cleaned, and never a secret. */
function sessionOf(flag) {
  const raw = flag !== undefined ? flag : (process.env.CLAUDE_SESSION_ID || UNKNOWN_SESSION);
  if (!text.refuseSecret([String(raw)]).ok) throw C.inputError('--session looks like a secret; nothing written', 'scope_flags');
  const clean = text.cleanText(raw);
  return clean.trim() === '' ? UNKNOWN_SESSION : clean;
}

/** The SendMessage text for Oskar: the marker, the canonical question verbatim, both labels, the recommendation and the exact answer call. */
function messageFor(qid, q, recommended) {
  const record = PIN.DELEGATION_RECORDS[0];
  return [
    `[owner-question:${qid}]`,
    q.question,
    `Labels (answer with exactly one, byte for byte): 1. ${q.labels[0]} | 2. ${q.labels[1]}`,
    `recommended: ${recommended}`,
    'Yardstick of the delegation (Robert, record 2026-12-09): Yes only for a large architecture decision or high complexity; plan and architecture documents only.',
    `Answer inside your own process with: node ${TOOLS_PLACEHOLDER} owner answer ${qid} --choice "<one label>" --source delegation:${record} --reason "<why, 1 to 300 characters>"`,
    `Then send [owner-answer:${qid}] to the asking session.`,
  ].join('\n');
}

/** True while a dialog consent marker of this repository and kind `request` is pending or answered (an unreadable marker counts: fail closed). */
function dialogInProgress(key) {
  const p = M.peekMarker(key, RQ.KIND);
  return p.why !== undefined || p.state === M.STATE.PENDING || p.state === M.STATE.ANSWERED;
}

function writeNew(b, o, binding) {
  const created = askMod.nowMs();
  let last = { ok: false, reason: 'store_unsafe' };
  for (let i = 0; i < QID_TRIES; i++) {
    const rec = {
      version: 1, qid: store.newQid(), session_id: sessionOf(o.session), repo: text.cleanText(o.root), class: CC.CONSENT_CLASS,
      question: b.question.question, options: [...b.question.labels], recommended: b.question.labels[1],
      created: new Date(created).toISOString(), expires: new Date(created + TTL_MS).toISOString(), state: 'open', binding,
    };
    const withSha = { ...rec, question_sha256: text.sha256Question(rec) };
    last = store.writeQuestion(withSha);
    if (last.ok) return { ok: true, record: withSha };
    if (last.reason !== 'exists') break;
  }
  return last;
}

/** The route decision as 'oskar' or the reason it is the dialog; a probe error is the dialog (fail closed). */
function routeOf() {
  try { const d = route.probe(process.env); return d.route === 'oskar' ? 'oskar' : d.reason; } catch (_e) { return 'probe_failed'; }
}

function ask(o) {
  if (o.phase === undefined) throw C.inputError('give --phase <name>', 'scope_flags');
  const why = OH.homeMismatch();
  if (why !== null) { T.phaseOf(o.root, o.phase); return refuse('owner_home_mismatch', `${why}; nothing written`); }
  const b = RQ.buildFor(o);
  if (!b.ok) return refuseAudited(b.reason, b.detail);
  const via = routeOf();
  if (via !== 'oskar') return refuse('route_dialog', `no pinned Oskar answers here (${via}); ask the owner in the dialog; nothing written`);
  const vaultRoot = answerMod.consentVaultRoot();
  const vf = VF.vodafoneRefusal(o.root, vaultRoot);
  if (vf !== null) return refuseAudited(vf.reason, VF.refusalMessage(vf));
  if (b.recommendation.recommend !== 'yes' || b.recommendation.possible !== true) return refuseAudited('not_recommended', 'the recommendation is not yes: an Oskar Yes needs a large architecture decision or high complexity; nothing written');
  if (dialogInProgress(b.key)) return refuseAudited('dialog_in_progress', 'a dialog question for this repository is pending or answered; the dialog governs; nothing written');
  const binding = BND.bindingOf(b, RI.readOrigin(o.root), vaultRoot);
  const written = writeNew(b, o, binding);
  if (!written.ok) return refuseAudited('store_unsafe', `the owner store refused the question (${written.reason}); nothing written`);
  const rec = written.record;
  const logged = audit.append({ qid: rec.qid, event: 'ask', reason: 'ok', source: 'delegation', question_sha256: rec.question_sha256 });
  if (!logged.ok) process.stderr.write(`owner: audit line not written (${logged.reason})\n`);
  return Object.freeze({ ok: true, route: 'oskar', qid: rec.qid, message: messageFor(rec.qid, b.question, rec.recommended) });
}

module.exports = { ask, messageFor };
