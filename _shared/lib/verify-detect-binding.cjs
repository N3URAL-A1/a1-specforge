'use strict';

// A changed .a1/verify.json must not hide the autodetected commands: its fingerprint covers only that file, so an upheld
// config_change approval would also cover a later swap of a package.json script. Whenever the merge-base or the head takes
// its commands from the detection, the detected sets of both trees are bound into the change as well.
// (A change without any verify.json difference is already built from the detection by selectBasePlan.)
// Fails closed: binding reads package.json of both trees, so an unreadable one at the merge-base is bad_config (exit 2)
// and has to be repaired in a PR of its own first.

const vb = require('./verify-base.cjs');
const { fingerprintOf } = require('./disposition-store.cjs');

const CONFIG_SOURCE = 'verify.json';
const DETECTED_FIELD = 'autodetect';
// The leading NUL makes textHash hash the text exactly (no whitespace folding: "a b" and "a<U+00A0>b" are different
// commands); the tag keeps it apart from every other structured form.
const BINDING_TAG = '\0verify-detect-binding\0';

/** The head's command source; null when its commands cannot be resolved (then nothing proves they are its own). */
function headSourceOf(resolveHead) {
  try { return resolveHead().source; } catch (e) {
    if (e instanceof vb.VerifyError) return null;
    throw e;
  }
}

/**
 * @param {{fields: string[], fingerprint: string}|null} change the verify.json change; null is returned as is
 * @param {{basePlan: {source: string}|null, resolveHead: function(): {source: string}, signatures: function(): string[],
 *   emptySignature: string}} deps signatures(): the detected command set of the base and of the head tree
 * @returns {{change: {fields: string[], fingerprint: string}|null, detected: boolean}} detected: the value depends on the detection files
 */
function bindDetected(change, { basePlan, resolveHead, signatures, emptySignature }) {
  if (change === null) return { change, detected: false };
  const baseDetects = basePlan !== null && basePlan.source !== CONFIG_SOURCE;
  if (!baseDetects && headSourceOf(resolveHead) === CONFIG_SOURCE) return { change, detected: false };
  const [base, head] = signatures();
  if (base === emptySignature && head === emptySignature) return { change, detected: true };
  const text = BINDING_TAG + vb.canon({ config: change.fingerprint, base, head });
  return {
    change: { fields: [...change.fields, DETECTED_FIELD], fingerprint: fingerprintOf(vb.CONFIG_RULE, vb.CONFIG_FILE, text) },
    detected: true,
  };
}

module.exports = { bindDetected };
