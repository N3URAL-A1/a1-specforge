'use strict';

// ---------------------------------------------------------------------------
// xprov-run-feedback — which --feedback and which --mode `xprov run` / `xprov snapshot` accept (spec 038 review rounds 3 and 4: SEC-6, SEC-6b, SEC-7, SEC-8).
//
//   modeProblem(mode) -> null | message          `xprov run` serves the plan and design review only: `--mode review`. The inspect mode (a code diff) has no caller
//                                                 in a1 since spec 025 and Codex never gets code, so it is a usage error (exit 2) before any write.
//   sourceProblem(file, primaryRoot) -> null | message
//                                                 `xprov snapshot --feedback <file>`: the file is a host-authored dispositions file `.a1/phases/<phase>/xreview/*.dispositions.md`
//                                                 of this repository (realpath, no symlink), nothing else (a free file would leave the machine with the plan).
//   roundProblem(o) -> null | message            `xprov run --feedback`: a regular file, and only from round 2 (usage error).
//   feedbackProblem(ctx) -> null | message       `xprov run --feedback <copy>` before the spawn (inputProblem calls it): (SEC-8) a completed REVISE of THIS request is on
//                                                 record and the round is after it, and (SEC-6b) the copy EQUALS what the snapshot or the gate builds: the round N-1
//                                                 dispositions file, or the gate's feedback text (round N-1 findings + dispositions), each optionally followed by exactly the
//                                                 excluded-file lines of xprov-snapshot-exclude.noteInputs. inputProblem separately holds the copy to the scan record's hash.
//   sameHashes(a, b) -> boolean                  two input-hash records name the same files with the same hashes.
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const X = require('./xprov.cjs');
const C = require('./xprov-common.cjs');
const RG = require('./xprov-request-gate.cjs');
const FB = require('./xprov-feedback.cjs');
const EX = require('./xprov-snapshot-exclude.cjs');

const DISPOSITIONS_SUFFIX = '.dispositions.md';
const FIRST_FEEDBACK_ROUND = 2; // round 1 has no findings to answer
const MAX_BYTES = X.MAX_RESULT_BYTES;
const NOTE_SEPARATOR = '\n\n'; // xprov-snapshot-exclude.noteInputs: `${old}\n\n${lines}\n`
const NOTE_LINE_RE = /^excluded \(unchanged, secret hit\): [^\n\r]+$/;

const modeProblem = (mode) => (mode === 'review' ? null : `--mode must be review (got ${JSON.stringify(String(mode).slice(0, 40))}); Codex reviews plan and design documents only, never code`);

const real = (p) => { try { return fs.realpathSync(p); } catch (_e) { return null; } };

function sourceProblem(file, primaryRoot) {
  const rel = `.a1/phases/<phase>/xreview/*${DISPOSITIONS_SUFFIX}`;
  const own = real(file);
  const phases = real(path.join(primaryRoot, '.a1', 'phases'));
  if (own === null || phases === null) return `--feedback must be a dispositions file ${rel} of this repository`;
  const xreview = path.dirname(own);
  const ok = path.basename(xreview) === 'xreview' && path.dirname(path.dirname(xreview)) === phases && own.endsWith(DISPOSITIONS_SUFFIX) && C.readNoFollow(file, MAX_BYTES) !== null;
  return ok ? null : `--feedback must be a dispositions file ${rel} of this repository (a symlink or any other file is refused)`;
}

function roundProblem(o) {
  if (!(o.round >= FIRST_FEEDBACK_ROUND)) return `--feedback is accepted from --round ${FIRST_FEEDBACK_ROUND} on only (round 1 has no findings)`;
  return C.readNoFollow(o.feedback, MAX_BYTES) === null ? `--feedback ${C.clip(o.feedback, 80)} is not a regular file` : null;
}

/** The two texts a feedback copy may be built from: the round N-1 dispositions file (snapshot CLI) and the gate's feedback text. */
function builtTexts(ctx) {
  const dispositions = C.readNoFollow(FB.dispositionsPath(ctx, ctx.round - 1), MAX_BYTES);
  const index = C.readIndex(path.join(ctx.phaseDir, 'xreview', 'index.json'));
  const prior = (index || []).filter((e) => e.gate === ctx.gate && C.sameWave(e, ctx.wave) && C.sameLane(e, ctx.lane) && /^\d+$/.test(String(e.round)));
  let gate = null;
  try { const p = FB.priorRound({ ...ctx, prior, mode: 'review' }); gate = p === null ? null : Buffer.from(FB.feedbackText(p)); } catch (_e) { gate = null; }
  return [dispositions, gate].filter((b) => b !== null && b.length > 0);
}

/** The copy is `built` or `built` + the excluded-file note lines (each one `excluded (unchanged, secret hit): <path>`, at most MAX_EXCLUDED). */
function equalsBuilt(copy, built) {
  if (copy.equals(built)) return true;
  if (copy.length <= built.length || !copy.subarray(0, built.length).equals(built)) return false;
  const rest = copy.subarray(built.length).toString('utf8');
  if (!rest.startsWith(NOTE_SEPARATOR) || !rest.endsWith('\n')) return false;
  const lines = rest.slice(NOTE_SEPARATOR.length, -1).split('\n');
  return lines.length <= EX.MAX_EXCLUDED && lines.every((l) => NOTE_LINE_RE.test(l));
}

function feedbackProblem(ctx) {
  const allowed = RG.feedbackAllowed({ root: ctx.root, gate: ctx.gate, request: ctx.request, round: ctx.round, indexPath: path.join(ctx.phaseDir, 'xreview', 'index.json') });
  if (!allowed) return '--feedback needs a completed REVISE of this request on record and a round after it (--round alone is not enough)';
  const copy = C.readNoFollow(ctx.feedback, MAX_BYTES);
  if (copy === null) return `--feedback ${C.clip(ctx.feedback, 80)} is not a regular file`;
  return builtTexts(ctx).some((b) => equalsBuilt(copy, b)) ? null : `--feedback must equal the dispositions file of round ${ctx.round - 1} or the gate's round feedback of this phase (plus at most the excluded-file lines)`;
}

const sameHashes = (a, b) => C.isPlainObject(a) && C.isPlainObject(b) && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);

/** The same checks as usage errors (the caller's `usage` throws). */
const assertMode = (mode, usage) => { const w = modeProblem(mode); if (w) usage(w); };
const assertRun = (o, usage) => { const w = roundProblem(o); if (w) usage(w); };

module.exports = { assertMode, assertRun, modeProblem, sourceProblem, roundProblem, feedbackProblem, sameHashes, DISPOSITIONS_SUFFIX, FIRST_FEEDBACK_ROUND };
