'use strict';

// ---------------------------------------------------------------------------
// owner-consent-class — the owner question class `consent-request` (spec 041 FR-008, FR-009; feature 051, wave 2).
//
// A question of this class asks Oskar whether Codex may review ONE plan or architecture document. Its record carries, besides the usual
// question fields, a `binding` object that ties the question to exactly that target. Pure constants and validators: no I/O, no child
// process, no network, no module state; nothing here reads the environment or the vault.
//
//   CONSENT_CLASS                   'consent-request'
//   BINDING_KEYS                    the nine keys of `binding`, in order: repo (common git dir key), phase, gate, doc (null for a plan),
//                                   target_sha256 (FULL PLAN.md sha256 or doc_body_sha256), spec_size (S|M|L|null), question_hash (the
//                                   canonical xprov question hash, 64 hex), origin_sha256 (sha256 of the JSON of the origin), vault_root (the realpath of the vault root
//                                   the question was asked under: the delegation record and the Vodafone hub are read from it only)
//   GATES                           the two gate ids a consent question may name
//   bindingFault(binding)           null | the first bad key ('binding' when it is not an object); an extra key is named too
//   sameVaultRoot(binding, root)    true when binding.vault_root is exactly `root`
//   bindingProblem(rec)             null | 'bad_record'; checks `rec.binding` only when `rec.class === CONSENT_CLASS`, every other class is untouched
//   reasonProblem(text, isYes)      null | 'bad_reason' | 'secret_refused': 1 to 300 characters, required for the Yes label, optional for No
//   cleanReason(text)               the reason as it is stored (control and format characters become `?`)
//   sourceOkForClass(source)        { ok: true, path } | { ok: false, reason: 'bad_source' }: ONLY `delegation:<vault-relative path>`; the forms
//                                   `record:` and `robert:` are refused for this class. The file itself is checked by the delegation verifier (wave 4).
// ---------------------------------------------------------------------------

const text = require('./owner-text.cjs');

const CONSENT_CLASS = 'consent-request';
const BINDING_KEYS = Object.freeze(['repo', 'phase', 'gate', 'doc', 'target_sha256', 'spec_size', 'question_hash', 'origin_sha256', 'vault_root']);
const GATE_PLAN = 'plan-review-xprov';
const GATE_DESIGN = 'design-review-xprov';
const GATES = Object.freeze([GATE_PLAN, GATE_DESIGN]);
const SPEC_SIZES = Object.freeze(['S', 'M', 'L']);
const REPO_MAX_CHARS = 4096;
const FIELD_MAX_CHARS = 200;
const REASON_MAX_CHARS = 300;
const SOURCE_PREFIX = 'delegation:';
const HEX64_RE = /^[0-9a-f]{64}$/;
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\p{Cf}]/u;

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v, max) => typeof v === 'string' && v !== '' && v.length <= max && !CONTROL_RE.test(v);
const isHex64 = (v) => typeof v === 'string' && HEX64_RE.test(v);

const SHAPES = Object.freeze({
  repo: (v) => isText(v, REPO_MAX_CHARS) && v.startsWith('/'),
  phase: (v) => isText(v, FIELD_MAX_CHARS),
  gate: (v) => GATES.includes(v),
  doc: (v) => v === null || isText(v, FIELD_MAX_CHARS),
  target_sha256: isHex64,
  spec_size: (v) => v === null || SPEC_SIZES.includes(v),
  question_hash: isHex64,
  origin_sha256: isHex64,
  vault_root: (v) => isText(v, REPO_MAX_CHARS) && v.startsWith('/'),
});

/** null when `binding` is a well-formed binding of the nine keys, else the first bad key (or 'binding' for a non-object). */
function bindingFault(binding) {
  if (!isPlain(binding)) return 'binding';
  const extra = Object.keys(binding).find((k) => !BINDING_KEYS.includes(k));
  if (extra !== undefined) return extra;
  const bad = BINDING_KEYS.find((k) => !(k in binding) || !SHAPES[k](binding[k]));
  if (bad !== undefined) return bad;
  return (binding.gate === GATE_DESIGN) === (binding.doc !== null) ? null : 'doc';
}

/** True when `binding` carries `root` as its vault_root (the question was asked under exactly that vault root). */
const sameVaultRoot = (binding, root) => isPlain(binding) && typeof root === 'string' && binding.vault_root === root;

/** The store hook: null for every class but `consent-request`; for it null when the binding is well-formed, else 'bad_record'. */
function bindingProblem(rec) {
  if (!isPlain(rec) || rec.class !== CONSENT_CLASS) return null;
  return bindingFault(rec.binding) === null ? null : 'bad_record';
}

/** null | 'bad_reason' | 'secret_refused'. `isYes`: the answer is the Yes label (the reason is then required). A reason is never truncated: over 300 characters is refused. */
function reasonProblem(value, isYes) {
  if (value === undefined) return isYes ? 'bad_reason' : null;
  if (typeof value !== 'string' || value.trim() === '' || value.length > REASON_MAX_CHARS) return 'bad_reason';
  return text.refuseSecret([value]).ok ? null : 'secret_refused';
}

const cleanReason = (value) => text.cleanText(value);

/** { ok: true, path } for `delegation:<relative vault path>` (no `..`, no empty or `.` segment, no backslash, no control character, at most 200 characters). */
function sourceOkForClass(source) {
  const bad = Object.freeze({ ok: false, reason: 'bad_source' });
  if (typeof source !== 'string' || !source.startsWith(SOURCE_PREFIX)) return bad;
  const rel = source.slice(SOURCE_PREFIX.length);
  if (!isText(rel, FIELD_MAX_CHARS) || rel !== rel.trim() || rel.includes('\\') || rel.startsWith('/')) return bad;
  if (rel.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) return bad;
  return Object.freeze({ ok: true, path: rel });
}

module.exports = { CONSENT_CLASS, BINDING_KEYS, GATES, bindingFault, bindingProblem, sameVaultRoot, reasonProblem, cleanReason, sourceOkForClass };
