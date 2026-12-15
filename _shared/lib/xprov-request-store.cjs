'use strict';

// ---------------------------------------------------------------------------
// xprov-request-store — the `requested-*` run dirs of the owner-home artifacts directory (spec 038 FR-008; wave 3).
//
// One dir per claimed owner request, `requested-<ms>-<12 hex>`, holding a1's marker `a1-requested.json`. Waves 4 to 6 read requests only through
// this module: `list` scans the artifacts dir DIRECTLY (never `xreview/index.json`), so deleting an index row cannot hide a request.
//
//   newDirName(now?)           -> 'requested-<ms>-<hex>'
//   validMarker(m)             -> boolean   the exact shape written by `xprov consent request` (see below)
//   write(root, marker)        -> { dir, file }   new dir 0700, marker 0600, `wx`; throws a typed input error for an invalid marker
//   read(file, root)           -> marker | null   regular file (O_NOFOLLOW) inside THIS repository's artifacts dir, valid shape
//   list(root)                 -> [{ dir, file, marker | null }]   every `requested-*` dir (a symlink is skipped); `marker: null` = missing or invalid
//   targetOf(marker)           -> { gate, sha, doc }   the target hash the request is bound to (PLAN.md sha256 or doc_body_sha256)
//
// Oskar channel (spec 041 FR-013): a marker may carry channel 'oskar', owner_qid, delegation_path, delegation_sha256 and oskar_id, all five or none (the shapes of
// xprov-audit.validOskarFields); the gate compares them with the chain line. A dialog marker has none and is unchanged.
// Marker shape: { version: 1, kind: 'owner_requested', question_hash, tool_use_id, session_id, answered_at, claimed_at, gate, phase,
//   plan_sha256 (plan gate) | doc + doc_body_sha256 (design gate), head, repo (common git dir key), audit (lineSha of the consent-request line) }.
// Request-scoped: paths are parameters, no module state. Tier 0: the same OS user could write a dir by hand; the audit line the marker names is
// the check (wave 5), not the file.
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const X = require('./xprov.cjs');
const C = require('./xprov-common.cjs');
const A = require('./xprov-artifacts.cjs');
const RR = require('./xprov-runrecord.cjs');
const AU = require('./xprov-audit.cjs');
const G = require('./rm-guard.cjs');

const DIR_PREFIX = 'requested-';
const MARKER_FILE = 'a1-requested.json';
const MARKER_KIND = 'owner_requested';
const HEX64 = /^[0-9a-f]{64}$/;
const STRING_FIELDS = Object.freeze(['tool_use_id', 'session_id', 'answered_at', 'claimed_at', 'phase', 'head', 'repo']);
const GATES = Object.freeze([X.GATE_IDS.PLAN_REVIEW, X.GATE_IDS.DESIGN_REVIEW]);

const nonEmpty = (v) => typeof v === 'string' && v !== '';
const dirOf = (root) => X.artifactsDir(A.repoSlug(root));

const newDirName = (now) => `${DIR_PREFIX}${now === undefined ? Date.now() : now}-${crypto.randomBytes(6).toString('hex')}`;

/** True for exactly the marker shape of the header: a plain object, every field typed, the target fields matching the gate. */
function validMarker(m) {
  if (!C.isPlainObject(m) || m.version !== 1 || m.kind !== MARKER_KIND) return false;
  if (!GATES.includes(m.gate) || !HEX64.test(m.question_hash) || !HEX64.test(m.audit)) return false;
  if (!STRING_FIELDS.every((k) => nonEmpty(m[k]))) return false;
  if (!AU.validOskarFields(m)) return false;
  if (m.gate === X.GATE_IDS.PLAN_REVIEW) return HEX64.test(m.plan_sha256) && m.doc === undefined && m.doc_body_sha256 === undefined;
  return nonEmpty(m.doc) && HEX64.test(m.doc_body_sha256) && m.plan_sha256 === undefined;
}

/** The target the request is bound to: { gate, sha, doc } (doc undefined for the plan gate). */
function targetOf(m) {
  const design = m.gate === X.GATE_IDS.DESIGN_REVIEW;
  return Object.freeze({ gate: m.gate, sha: design ? m.doc_body_sha256 : m.plan_sha256, doc: design ? m.doc : undefined });
}

/** Creates the run dir (0700, `wx` file 0600) and writes `marker`. A half-made dir is removed again before the error leaves. */
function write(root, marker) {
  if (!validMarker(marker)) throw C.inputError('request store: the marker is off-format; nothing written', 'request_marker_input');
  const base = dirOf(root);
  fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  const dir = path.join(base, newDirName());
  const file = path.join(dir, MARKER_FILE);
  try {
    fs.mkdirSync(dir, { mode: 0o700 });
    fs.writeFileSync(file, `${JSON.stringify(marker, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  } catch (e) {
    G.rmTree(dir, { roots: [base], prefix: DIR_PREFIX, force: true });
    throw e;
  }
  return Object.freeze({ dir, file });
}

/** The valid marker at `file` when it lies in this repository's artifacts dir (realpath, no symlink), else null. */
function read(file, root) {
  if (!RR.inOwnArtifacts(file, root)) return null;
  const m = RR.readJsonNoFollow(path.resolve(file));
  return validMarker(m) ? Object.freeze(m) : null;
}

/** Every `requested-*` dir of the repository's artifacts dir; an unreadable or invalid marker is listed with `marker: null` (the dir still counts). */
function list(root) {
  const base = dirOf(root);
  let names = [];
  try { names = fs.readdirSync(base).filter((n) => n.startsWith(DIR_PREFIX)).sort(); } catch (_e) { return Object.freeze([]); }
  const out = [];
  for (const name of names) {
    const dir = path.join(base, name);
    let st = null;
    try { st = fs.lstatSync(dir); } catch (_e) { continue; }
    if (st.isSymbolicLink() || !st.isDirectory()) continue;
    const file = path.join(dir, MARKER_FILE);
    out.push(Object.freeze({ dir, file, marker: read(file, root) }));
  }
  return Object.freeze(out);
}

module.exports = { DIR_PREFIX, MARKER_FILE, MARKER_KIND, newDirName, validMarker, targetOf, write, read, list };
