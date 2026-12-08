'use strict';

// ---------------------------------------------------------------------------
// xprov-run-feedback — which --feedback and which --mode `xprov run` / `xprov snapshot` accept (spec 038 review round 3: SEC-6, SEC-7).
//
//   modeProblem(mode) -> null | message          `xprov run` serves the plan and design review only: `--mode review`. The inspect mode (a code diff) has no caller
//                                                 in a1 since spec 025 and Codex never gets code, so it is a usage error (exit 2) before any write.
//   sourceProblem(file, primaryRoot) -> null | message
//                                                 `xprov snapshot --feedback <file>`: the file is a host-authored dispositions file `.a1/phases/<phase>/xreview/*.dispositions.md`
//                                                 of this repository (realpath, no symlink), nothing else (a free file would leave the machine with the plan).
//   runProblem({ feedback, round, phaseDir }) -> null | message
//                                                 `xprov run --feedback <copy>`: only from round 2, and the snapshot copy must CONTAIN the bytes of a dispositions file of THIS
//                                                 phase (the gate's feedback holds them verbatim after round N-1's findings; the snapshot may append excluded-file lines).
//                                                 inputProblem still demands the snapshot's own copy.
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const X = require('./xprov.cjs');
const C = require('./xprov-common.cjs');

const DISPOSITIONS_SUFFIX = '.dispositions.md';
const FIRST_FEEDBACK_ROUND = 2; // round 1 has no findings to answer
const MAX_BYTES = X.MAX_RESULT_BYTES;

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

function runProblem(o) {
  if (!(o.round >= FIRST_FEEDBACK_ROUND)) return `--feedback is accepted from --round ${FIRST_FEEDBACK_ROUND} on only (round 1 has no findings)`;
  const copy = C.readNoFollow(o.feedback, MAX_BYTES);
  if (copy === null) return `--feedback ${C.clip(o.feedback, 80)} is not a regular file`;
  const dir = path.join(o.phaseDir, 'xreview');
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith(DISPOSITIONS_SUFFIX)); } catch (_e) { names = []; }
  const holds = names.some((n) => { const b = C.readNoFollow(path.join(dir, n), MAX_BYTES); return b !== null && b.length > 0 && copy.includes(b); });
  return holds ? null : `--feedback must be a copy of a dispositions file of this phase (${path.join('xreview', `*${DISPOSITIONS_SUFFIX}`)})`;
}

/** The same checks as usage errors (the caller's `usage` throws). */
const assertMode = (mode, usage) => { const w = modeProblem(mode); if (w) usage(w); };
const assertRun = (o, usage) => { const w = runProblem(o); if (w) usage(w); };

module.exports = { assertMode, assertRun, modeProblem, sourceProblem, runProblem, DISPOSITIONS_SUFFIX, FIRST_FEEDBACK_ROUND };
