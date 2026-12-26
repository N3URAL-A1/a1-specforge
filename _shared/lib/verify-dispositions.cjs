'use strict';

// Disposition lookups of `verify run` (spec 017 FR-009/FR-025, spec 037 FR-008), moved unchanged out of verify-run.cjs (spec 045
// Wave 2, line cap): which skip_increase / config_change dispositions clear a skip increase, a changed command set, a removed
// suite or a changed wrapper file, and the records that carry the answer.

const { loadEntries, entriesAt, clearedFingerprints, fingerprintOf, isSelfReviewed, isRetired, retiredByFingerprint } = require('./disposition-store.cjs');
const vb = require('./verify-base.cjs');
const W = require('./verify-wrapper.cjs');

const { VerifyError } = vb;

const FIRST_CONFIG_HINT = 'commit an upheld config_change disposition for config_changed.fingerprint (05-merge.md 5.3)';

/** What the message of a run says about an approval when the merge-base cannot be judged (`approval` of judgedFilesChange). */
const UNJUDGED_APPROVAL = Object.freeze({
  exact: 'A reviewed config_change approval lets the run pass. It covers exactly this state of the pull request and of the base branch: after any further change on either side it no longer applies and a new one is needed.',
  none: 'No approval is possible: a guarded path covers .a1/dispositions.json, so committing the approval would change a guarded file. This state has no way through an approval.',
});

/** Fingerprints of the committed `skip_increase` dispositions; an unreadable store is a config error (exit 2). */
function skipIncreaseDispositions(project) {
  try { return clearedFingerprints(loadEntries(project), 'skip_increase'); } catch (e) {
    throw new VerifyError('bad_config', e.message);
  }
}

/**
 * Reasons: a changed command set fails unless a COMMITTED (store at HEAD), UPHELD `config_change` disposition names exactly
 * this head content. A pending, overturned or working-tree-only entry clears nothing (merge-check blocks a pending one anyway).
 */
function upheldConfigFingerprints(project, headSha_) {
  try { return new Set(entriesAt(project, headSha_).filter((e) => e.kind === 'config_change' && e.review === 'upheld' && !isSelfReviewed(e) && !isRetired(e)).map((e) => e.fingerprint)); } catch (e) { throw new VerifyError('bad_config', e.message); }
}

/**
 * Spec 045 FR-009: a record that is not cleared and whose fingerprint belongs to a RETIRED committed `config_change` entry names it
 * (`retired_disposition`); every other record is returned as it is, so output without a retired entry stays byte-identical.
 */
function explainRetired(project, headSha_, record) {
  if (record.dispositioned) return record;
  let retired;
  try { retired = retiredByFingerprint(entriesAt(project, headSha_), 'config_change').get(record.fingerprint); } catch (e) { throw new VerifyError('bad_config', e.message); }
  return retired ? { ...record, retired_disposition: retired } : record;
}

/** Spec 045 FR-009: the retired `skip_increase` entries by fingerprint (working-tree store, like skipIncreaseDispositions). */
function skipIncreaseRetired(project) {
  try { return retiredByFingerprint(loadEntries(project), 'skip_increase'); } catch (e) {
    throw new VerifyError('bad_config', e.message);
  }
}

/** FR-009: `first` = the merge-base has no .a1/verify.json and HEAD adds one; the record then names the route that clears it. */
function configChangeRecord(project, change, headSha_, first = false) {
  if (change === null) return null;
  return explainRetired(project, headSha_, {
    fields: change.fields, fingerprint: change.fingerprint, dispositioned: upheldConfigFingerprints(project, headSha_).has(change.fingerprint),
    ...(first ? { hint: FIRST_CONFIG_HINT } : {}),
  });
}

/**
 * suite_removed (review round D): `each` suites the base plan names that the HEAD tree no longer has. Cleared like
 * verify_config_changed: only by a committed, upheld, not self-reviewed `config_change` disposition (rule verify-config,
 * file .a1/verify.json) whose text is canon({suite_removed: <sorted removed ids>}) - the fingerprint covers exactly that id set.
 */
function suiteRemovedRecord(project, ids, headSha_) {
  if (ids.length === 0) return null;
  const text = vb.canon({ suite_removed: ids });
  const fingerprint = fingerprintOf(vb.CONFIG_RULE, vb.CONFIG_FILE, text);
  return explainRetired(project, headSha_, { ids, fingerprint, text, dispositioned: upheldConfigFingerprints(project, headSha_).has(fingerprint) });
}

/**
 * FR-008: the `wrapper_files` record or null (no effective guard path differs between the merge-base and HEAD). A merge-base that
 * cannot be judged always gives a record, with `base_unjudged` saying why and `approval` whether one can hold. The caller calls it
 * only when the base declares a wrapper and the run compares against the base.
 * @param {string} project
 * @param {string} baseSha merge-base commit
 * @param {string} headSha_ HEAD commit
 * @param {{guardPaths: string[], dirs: string[]}} policy wrapperPolicy of the base config (declared guard_paths plus the wrapper dirs)
 * @param {{guardPaths: string[], dirs: string[]}} headPolicy wrapperPolicy of the HEAD config
 * @param {string} [baseRef] the base branch of the run
 * @returns {{paths: string[], fingerprint: string, text: string, base_unjudged?: string, approval?: string, dispositioned: boolean}|null} dispositioned: an upheld, committed, not self-reviewed config_change disposition names this fingerprint
 * @throws {VerifyError} wrapper_unavailable (HEAD cannot be judged), git_failed
 */
function wrapperFilesRecord(project, baseSha, headSha_, policy, headPolicy, baseRef) {
  const change = W.judgedFilesChange(project, baseSha, headSha_, policy, headPolicy, baseRef);
  if (change === null) return null;
  if (change.approval) process.stderr.write(`verify: the guarded files cannot be judged at the merge-base: ${change.base_unjudged}. This counts as a wrapper change. ${UNJUDGED_APPROVAL[change.approval]}\n`);
  return explainRetired(project, headSha_, { ...change, dispositioned: upheldConfigFingerprints(project, headSha_).has(change.fingerprint) });
}

module.exports = { FIRST_CONFIG_HINT, skipIncreaseDispositions, skipIncreaseRetired, upheldConfigFingerprints, configChangeRecord, suiteRemovedRecord, wrapperFilesRecord };
