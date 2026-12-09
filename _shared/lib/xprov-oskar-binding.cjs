'use strict';

// ---------------------------------------------------------------------------
// xprov-oskar-binding — the target binding of an Oskar consent question (spec 041 FR-008, FR-019; feature 051, wave 2). Pure.
//
//   bindingOf(built, origin, vaultRoot) -> frozen { repo, phase, gate, doc, target_sha256, spec_size, question_hash, origin_sha256, vault_root }
//       `built` is the result of `buildFor` (xprov-consent-request.cjs), `origin` the result of `readOrigin` (xprov-repo-identity.cjs:
//       null, a string or a list). target_sha256 is the FULL PLAN.md sha256 or doc_body_sha256: the question TEXT shows only the first 12
//       characters of it, so two targets that share that prefix still differ here. doc is null for a plan, spec_size null when absent,
//       origin_sha256 the sha256 of JSON.stringify(origin), vault_root the realpath of the
//       canonical vault root at ask time (a non-empty absolute string; xprov-consent-oskar: owner-answer.consentVaultRoot). Throws an Error when `built` is not a built request (a refusal is no target).
//   bindingDiff(a, b) -> frozen list of the BINDING_KEYS in which the two bindings differ (empty = equal). A missing key or a value that
//       is not an object on either side counts as a difference, never as equality.
//
// The ask records the binding in the question record, the claim rebuilds it and refuses `target_changed` on any difference. No I/O,
// no environment, no module state; inputs are never changed.
// ---------------------------------------------------------------------------

const crypto = require('crypto');
const CC = require('./owner-consent-class.cjs');

const BINDING_KEYS = CC.BINDING_KEYS;
const GATE_DESIGN = 'design-review-xprov';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const isObject = (v) => v !== null && typeof v === 'object';
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** The sha256 the binding keeps for an origin (null, one URL, or the list of distinct URLs). */
const originSha = (origin) => sha256(JSON.stringify(origin === undefined ? null : origin));

function bindingOf(built, origin, vaultRoot) {
  if (!isObject(built) || built.ok !== true || typeof built.key !== 'string' || !isObject(built.question) || typeof built.question.hash !== 'string') {
    throw new Error('binding: not a built request (a buildFor result with ok: true is required)');
  }
  if (typeof vaultRoot !== 'string' || !vaultRoot.startsWith('/')) throw new Error('binding: no absolute vault root');
  const design = built.gate === GATE_DESIGN;
  const target = design ? built.docSha : built.planSha;
  if (typeof target !== 'string') throw new Error('binding: the built request names no target hash');
  return Object.freeze({
    repo: built.key, phase: built.phase, gate: built.gate, doc: design ? built.doc : null, target_sha256: target,
    spec_size: built.specSize === undefined ? null : built.specSize, question_hash: built.question.hash, origin_sha256: originSha(origin), vault_root: vaultRoot,
  });
}

function bindingDiff(a, b) {
  const comparable = isObject(a) && isObject(b);
  return Object.freeze(BINDING_KEYS.filter((k) => !comparable || !has(a, k) || !has(b, k) || a[k] !== b[k]));
}

module.exports = { BINDING_KEYS, originSha, bindingOf, bindingDiff };
