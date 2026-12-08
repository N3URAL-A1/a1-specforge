'use strict';

// ---------------------------------------------------------------------------
// xprov-runrecord — what a run dir in a1's own artifacts dir proves (spec 009
// Wave 7; Samuel MAJOR 1 on da103f3, Reinhard M1 on 5f724a9).
//
// index.json is agent-writable, so a row is only a POINTER: normalize (when it
// writes the row) and load-check (when it counts it) read the
// facts from the run dir the row names — which must lie in this repository's
// 0700 artifacts dir (realpath; never created here) — and nowhere else:
//   - result.json (O_NOFOLLOW): status, mode, verdict, plan_sha256, snapshot;
//   - a1-reviewed.json: written by `xprov run` after a clean
//     inspect — {commit, base, diff_sha256} (the inspect runner mode is
//     no longer called by a1; spec 025).
// A fully forged row plus a forged run dir stays the documented residual
// (ADR §4): the deny/hook guard against accidental or helpful use only.
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const X = require('./xprov.cjs');
const C = require('./xprov-common.cjs');

const REVIEWED_FILE = 'a1-reviewed.json';
// a1's own pass marker: written by normalize ONLY when it emits `pass`, so a run
// dir the runner called APPROVED but a1 discarded (secret_in_output, quarantine)
// never counts as a pass and never earns the long retention (Samuel SEC-1).
const PASS_MARKER_FILE = 'a1-pass.json';
// Spec 016 FR-026: a1's marker in the run dir of the SECOND BLOCKED answer of a gate target; load-check accepts the
// `codex_blocked_fallback` only through it (the index row is a pointer, as for a pass).
const BLOCKED_MARKER_FILE = 'a1-blocked.json';
// Spec 016 FR-025: a1's marker in the run dir of the ROUND-CAP answer (a REVISE without BLOCKER) that `xprov dispose` accepted; load-check and
// accepts the `accepted: dispositions` index row only through it. FINDINGS_FILE is the run-dir findings record normalize writes
// (xprov-normalize.cjs PRIOR_FINDINGS_FILE; a fixture asserts both names stay equal).
const DISPOSED_MARKER_FILE = 'a1-disposed.json';
// Spec 025 W6 (FR-019): a1's marker of a gate run whose Codex call failed (usage limit, transport error, timeout). There is no result.json — the run dir
// is created by the gate itself (`claudex-unavailable-*`, so gc sweeps it) just to hold this marker; load-check accepts `codex_unavailable` only through it.
const UNAVAILABLE_MARKER_FILE = 'a1-unavailable.json';
const FINDINGS_FILE = 'a1-findings.json';
const REQUEST_LINK_FILE = 'a1-request.json'; // spec 038: the consent-request line (64 hex) that released the spawn of this run dir; a run dir without it is a legacy run
const EXCLUDED_FILE = 'a1-excluded.json'; // FR-029: unchanged files left out of the snapshot (path + rule id), next to the run record

/** The run dir of `resultPath` lies in THIS repository's artifacts dir (realpath). */
function inOwnArtifacts(resultPath, root) {
  if (typeof resultPath !== 'string' || resultPath === '') return false;
  const A = require('./xprov-artifacts.cjs');
  const dir = X.artifactsDir(A.repoSlug(root));
  const runDir = path.dirname(path.resolve(resultPath));
  return A.isUnder(runDir, dir) && path.resolve(runDir) !== path.resolve(dir);
}

/** A JSON object read with O_NOFOLLOW (C.readNoFollow), or null. */
function readJsonNoFollow(p) {
  const buf = C.readNoFollow(p, X.MAX_RESULT_BYTES);
  if (!buf) return null;
  try { const v = JSON.parse(buf.toString('utf8')); return C.isPlainObject(v) ? v : null; } catch (_e) { return null; }
}

/** The run dir holds a1's pass marker (regular file, O_NOFOLLOW) — bound to
 * `planSha` when given: the marker names the PLAN.md the pass was normalized for. */
function hasPassMarker(runDir, planSha, gate) {
  const m = readJsonNoFollow(path.join(runDir, PASS_MARKER_FILE));
  return m !== null && (planSha === undefined || m.plan_sha256 === planSha) && (gate === undefined || markerGate(m) === gate);
}
// a marker written before the gate field existed belongs to the plan gate (the only gate then)
const markerGate = (m) => (m.gate === undefined ? X.GATE_IDS.PLAN_REVIEW : m.gate);

// Spec 016 FR-030: a delta plan review sends the changed sections only, so the runner records the sha of THAT text. a1's marker in the run dir
// (written by the gate before normalize) maps it back to the PLAN.md sha it stands for; `runRecord` and normalize read the record through it.
const DELTA_MARKER_FILE = 'a1-delta.json';
const DOC_COPY_FILE = 'a1-doc.md'; // spec 025 SEC-1: the approved design file next to its pass marker
const PLAN_COPY_FILE = 'a1-plan.md'; // the approved PLAN.md next to the pass marker (the base of a later delta or cosmetic carry)
const SHA256_RE = /^[0-9a-f]{64}$/;

/** `rec` with plan_sha256 = the full PLAN.md sha when the run dir holds a delta marker for exactly this record, else `rec` itself. */
function mapDelta(rec, resultPath, root) {
  if (!C.isPlainObject(rec) || !inOwnArtifacts(resultPath, root)) return rec;
  const m = readJsonNoFollow(path.join(path.dirname(path.resolve(resultPath)), DELTA_MARKER_FILE));
  return m !== null && SHA256_RE.test(String(m.plan_sha256)) && m.sent_plan_sha256 === rec.plan_sha256 ? { ...rec, plan_sha256: m.plan_sha256, sent_plan_sha256: m.sent_plan_sha256 } : rec;
}

/** Write one of a1's small run-dir files once (0600, wx); true when it is there afterwards. */
function writeRunDirFile(resultPath, name, body, root) {
  if (!inOwnArtifacts(resultPath, root)) return false;
  try { fs.writeFileSync(path.join(path.dirname(path.resolve(resultPath)), name), body, { mode: 0o600, flag: 'wx' }); return true; } catch (e) { return e.code === 'EEXIST'; }
}

/** The gate's note that THIS run saw a delta: { plan_sha256 (full), sent_plan_sha256 (what the runner hashed), base_plan_sha256 }. */
function writeDeltaMarker(resultPath, doc, root) {
  return writeRunDirFile(resultPath, DELTA_MARKER_FILE, `${JSON.stringify({ version: 1, ...doc, ts: new Date().toISOString() }, null, 2)}\n`, root);
}

/** Keep the approved PLAN.md next to the pass marker, only when its bytes hash to the sha the pass names. */
function writePlanCopy(resultPath, planPath, planSha, root) {
  const buf = C.readNoFollow(planPath, X.MAX_RESULT_BYTES * 4);
  return buf !== null && C.sha256(buf) === planSha && writeRunDirFile(resultPath, PLAN_COPY_FILE, buf, root);
}

/** Keep the approved design file next to the pass marker, only when its bytes hash to the sha the pass names (`buf` = the bytes already read, never a re-read). */
function writeDocCopy(resultPath, buf, docSha, root) {
  return Buffer.isBuffer(buf) && C.sha256(buf) === docSha && writeRunDirFile(resultPath, DOC_COPY_FILE, buf, root);
}

/** result.json of a run dir in our artifacts, or null (read through the delta marker). */
function runRecord(resultPath, root) {
  return inOwnArtifacts(resultPath, root) ? mapDelta(readJsonNoFollow(path.resolve(resultPath)), resultPath, root) : null;
}

const approvedAs = (rec, mode, planSha) => C.isPlainObject(rec) && rec.status === 'completed' && rec.mode === mode
  && C.isPlainObject(rec.response) && rec.response.verdict === 'APPROVED' && rec.plan_sha256 === planSha;

/** A plan-review pass row counts only when its run dir holds a completed,
 * APPROVED review of exactly this PLAN.md (load-check, FR-003). */
function planPassValid(resultPath, planSha, root, gate) {
  const rec = runRecord(resultPath, root);
  return approvedAs(rec, 'review', planSha) && hasPassMarker(path.dirname(path.resolve(resultPath)), planSha, gate);
}

/**
 * Creates the marker run dir for one `codex_unavailable` outcome in THIS repository's artifacts dir (0700, a1-unavailable.json inside, 0600) and
 * returns the `result_path` the index row points at (`<dir>/result.json`, never written). `doc` carries gate, plan_sha256 (plan gate) or doc +
 * doc_body_sha256 (design gate). Returns null when the dir or the marker cannot be written (the caller keeps the plain fail then).
 */
function writeUnavailableMarker(root, doc) {
  try {
    const A = require('./xprov-artifacts.cjs');
    const dir = A.ensureArtifactsDir(A.repoSlug(root));
    const runDir = fs.mkdtempSync(path.join(dir, 'claudex-unavailable-'));
    fs.writeFileSync(path.join(runDir, UNAVAILABLE_MARKER_FILE), `${JSON.stringify({ version: 1, codex_unavailable: true, ...doc, ts: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    return path.join(runDir, 'result.json');
  } catch (_e) {
    return null;
  }
}

/** The run dir of `resultPath` holds a1's codex_unavailable marker for exactly this PLAN.md sha and gate, in this repository's artifacts dir. */
function unavailableValid(resultPath, planSha, gate, root) {
  if (!inOwnArtifacts(resultPath, root)) return false;
  const m = readJsonNoFollow(path.join(path.dirname(path.resolve(resultPath)), UNAVAILABLE_MARKER_FILE));
  return m !== null && m.codex_unavailable === true && m.plan_sha256 === planSha && m.gate === gate;
}

/** The run dir holds a BLOCKED answer for exactly this PLAN.md and gate, with a1's twice-blocked marker (mode review, the plan gate). */
function blockedFallbackValid(resultPath, planSha, mode, gate, root) {
  const rec = runRecord(resultPath, root);
  if (!C.isPlainObject(rec) || rec.status !== 'completed' || rec.mode !== mode || rec.plan_sha256 !== planSha || !C.isPlainObject(rec.response) || rec.response.verdict !== 'BLOCKED') return false;
  const m = readJsonNoFollow(path.join(path.dirname(path.resolve(resultPath)), BLOCKED_MARKER_FILE));
  return m !== null && m.blocked_twice === true && m.plan_sha256 === planSha && m.gate === gate;
}

/** The run dir's findings record when its bytes hash to `sha`, as a parsed object, else null. */
function verifiedFindings(runDir, sha) {
  const bytes = C.readNoFollow(path.join(runDir, FINDINGS_FILE), X.MAX_RESULT_BYTES);
  if (!bytes || typeof sha !== 'string' || C.sha256(bytes) !== sha) return null;
  try { const v = JSON.parse(bytes.toString('utf8')); return C.isPlainObject(v) ? v : null; } catch (_e) { return null; }
}

const laneOrNull = (v) => (v === undefined ? null : v);

/**
 * The disposition marker of a round-cap run dir when everything it claims still holds: the run record is a completed REVISE of the gate's
 * own mode, the marker names this gate, wave, lane and the expected PLAN.md sha at round X.ROUND_CAP, and the run dir's findings record
 * (hash-checked against the marker) holds NO blocker. → the marker object or null. `want`: { planSha, gate, wave, lane }.
 */
function disposedMarker(resultPath, want, root) {
  const rec = runRecord(resultPath, root);
  const mode = 'review';
  if (!C.isPlainObject(rec) || rec.status !== 'completed' || rec.mode !== mode || !C.isPlainObject(rec.response) || rec.response.verdict !== 'REVISE') return null;
  const runDir = path.dirname(path.resolve(resultPath));
  const m = readJsonNoFollow(path.join(runDir, DISPOSED_MARKER_FILE));
  if (m === null || m.gate !== want.gate || C.waveNumber(m.wave) !== C.waveNumber(want.wave) || laneOrNull(m.lane) !== laneOrNull(want.lane)) return null;
  if (m.plan_sha256 !== want.planSha || m.round !== X.ROUND_CAP || m.reviewed_plan_sha256 !== rec.plan_sha256) return null;
  const doc = verifiedFindings(runDir, m.findings_sha256);
  const blockers = doc === null ? null : doc.blocker;
  return doc !== null && Array.isArray(blockers) && blockers.length === 0 && doc.round === X.ROUND_CAP && doc.gate === want.gate ? m : null;
}

/** Plan gate: the round-cap run dir is disposed for exactly this PLAN.md sha. */
function planDisposed(resultPath, planSha, root) {
  return disposedMarker(resultPath, { planSha, gate: X.GATE_IDS.PLAN_REVIEW, wave: null, lane: null }, root) !== null;
}

/** Write the excluded-files record into the run dir of `resultPath` (own artifacts only; 0600, once). true when it is there afterwards. */
function writeExcluded(resultPath, excluded, root) {
  if (!inOwnArtifacts(resultPath, root)) return false;
  const file = path.join(path.dirname(path.resolve(resultPath)), EXCLUDED_FILE);
  try {
    fs.writeFileSync(file, `${JSON.stringify({ version: 1, excluded: excluded.map((x) => ({ path: x.path, rule: x.rule })), ts: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    return true;
  } catch (e) { return e.code === 'EEXIST'; }
}

/** The gate's note of the request that released THIS run: { request, gate, phase, round }. true when it is there afterwards (own artifacts only, 0600, once). */
function writeRequestLink(resultPath, link, root) {
  if (!/^[0-9a-f]{64}$/.test(String(link && link.request))) return false;
  return writeRunDirFile(resultPath, REQUEST_LINK_FILE, `${JSON.stringify({ version: 1, ...link, ts: new Date().toISOString() }, null, 2)}\n`, root);
}

/** The request lineSha a run dir was released by, or null (legacy run dir, missing or malformed link, a dir of another repository). */
function requestOf(resultPath, root) {
  if (!inOwnArtifacts(resultPath, root)) return null;
  const m = readJsonNoFollow(path.join(path.dirname(path.resolve(resultPath)), REQUEST_LINK_FILE));
  return m !== null && /^[0-9a-f]{64}$/.test(String(m.request)) ? m.request : null;
}

/**
 * FR-029: a1's `secret_declined` marker (xprov-decline.cjs) at `resultPath`, bound to the gate, scope and PLAN.md sha. → the marker or null.
 * Spec 028 FR-023: `want.kind: 'owner_declined'` asks for the marker of the owner decline (xprov-consent-decline.cjs) instead; a marker of the other kind never backs the row.
 */
function declinedMarker(resultPath, want, root) {
  if (!inOwnArtifacts(resultPath, root)) return null;
  const m = readJsonNoFollow(path.resolve(resultPath));
  if (m === null || m.kind !== (want.kind || 'secret_declined') || m.gate !== want.gate || m.plan_sha256 !== want.planSha) return null;
  if (C.waveNumber(m.wave) !== C.waveNumber(want.wave) || laneOrNull(m.lane) !== laneOrNull(want.lane)) return null;
  return m;
}

module.exports = { REQUEST_LINK_FILE, writeRequestLink, requestOf, UNAVAILABLE_MARKER_FILE, writeUnavailableMarker, unavailableValid, DELTA_MARKER_FILE, PLAN_COPY_FILE, DOC_COPY_FILE, writeDocCopy, mapDelta, writeDeltaMarker, writePlanCopy, declinedMarker, EXCLUDED_FILE, writeExcluded, REVIEWED_FILE, PASS_MARKER_FILE, BLOCKED_MARKER_FILE, DISPOSED_MARKER_FILE, FINDINGS_FILE, verifiedFindings, disposedMarker, planDisposed, blockedFallbackValid, hasPassMarker, inOwnArtifacts, readJsonNoFollow, runRecord, planPassValid };
