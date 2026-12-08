'use strict';

// ---------------------------------------------------------------------------
// xprov-recommend — `xprov recommend` (spec 038 FR-012): the deterministic Codex-review recommendation.
//
//   xprov recommend --phase <name> [--doc <path>] [--spec-size <S|M|L>]
//   stdout: { recommend: "yes"|"no", signals: [...], possible: true|false, blocked_reason, [size: "unknown"] }
//
// recommend = "yes" exactly when one signal is set:
//   architecture_doc  PLAN.md names a file under docs/adr/** or docs/architecture/** (with --doc: names exactly that file)
//   size_l            --spec-size L
//   waves_ge_6        PLAN.md has 6 or more waves (parseWaves of lane-split.cjs)
//   security_surface  the path tokens of PLAN.md (pathsIn) plus --doc, passed as one list to classifyPaths
// No LLM, no network, no clock: the same state and arguments give byte-identical output. The result is a hint for the
// question text only; no other command reads it as a yes (a yes is the owner's answer, never this output).
// A denied repository, or a customer repository without an a1-ludwig-legal record, gets recommend "no" and possible false;
// a repository without a permit gets the computed signals and possible false. Every unusable permit state is possible false.
// ---------------------------------------------------------------------------

const path = require('path');
const X = require('./xprov.cjs');
const C = require('./xprov-common.cjs');
const DS = require('./xprov-design.cjs');
const SC = require('./xprov-scope.cjs');
const LS = require('./lane-split.cjs');
const RI = require('./xprov-repo-identity.cjs');
const CS = require('./xprov-consent-store.cjs');
const AU = require('./xprov-audit.cjs');
const NP = require('./xprov-gate-nopermit.cjs');
const { permitCheck, STATES } = require('./xprov-permit.cjs');

const WAVES_THRESHOLD = 6;
const MAX_PLAN_BYTES = 4 * 1024 * 1024;
const DOC_MAX_CHARS = 300;
const SPEC_SIZES = Object.freeze(['S', 'M', 'L']);
const SIGNAL = Object.freeze({ ARCH: 'architecture_doc', SIZE_L: 'size_l', WAVES: 'waves_ge_6', SECURITY: 'security_surface' });
const BLOCKED = Object.freeze({ DENIED: 'denied', CUSTOMER: 'customer_without_legal_record', NOT_A_REPO: 'not_a_repository' });
const ARCH_RE = /^docs\/(?:adr|architecture)\/.+/;

const norm = (p) => String(p).replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');

/** A repo-relative document path, or a typed input error: no absolute path, no `..`, no control character. */
function cleanDoc(doc) {
  if (doc === undefined) return undefined;
  const d = norm(doc);
  if (d === '' || d.length > DOC_MAX_CHARS || d.startsWith('/') || d.split('/').includes('..') || new RegExp(C.LINE_BREAKERS_RE.source, 'u').test(d)) {
    throw C.inputError(`--doc must be a repo-relative path (no absolute path, no "..", at most ${DOC_MAX_CHARS} characters), got ${JSON.stringify(C.clip(String(doc), 80))}`);
  }
  return d;
}

/** The signals of one PLAN.md text; `doc` and `specSize` are optional. Pure. Sorted, frozen. */
function signalsOf(planText, doc, specSize) {
  const tokens = DS.pathsIn(planText).map(norm);
  const named = new Set(tokens);
  const set = new Set();
  const archNamed = doc === undefined ? tokens.some((t) => ARCH_RE.test(t)) : ARCH_RE.test(doc) && named.has(doc);
  if (archNamed) set.add(SIGNAL.ARCH);
  if (specSize === 'L') set.add(SIGNAL.SIZE_L);
  if (LS.parseWaves(planText).length >= WAVES_THRESHOLD) set.add(SIGNAL.WAVES);
  const paths = doc === undefined ? tokens : [...tokens, doc];
  if (SC.classifyPaths(paths).security_surface === true) set.add(SIGNAL.SECURITY);
  return Object.freeze([...set].sort());
}

/** Why a customer repository cannot be reviewed: null when it is an own-org repository or its stored Einstufung is vouched for. */
function customerBlock(root, key) {
  let origin;
  try { origin = RI.readOrigin(root); } catch (_e) { return BLOCKED.CUSTOMER; }
  if (RI.classifyOrigin(origin) !== RI.CLASS.CUSTOMER) return null;
  const store = CS.readStore();
  const cls = store.ok ? store.classifications[key] : undefined;
  if (!cls || typeof cls.ludwig_record !== 'string' || cls.ludwig_record === '' || JSON.stringify(cls.origin) !== JSON.stringify(origin)) return BLOCKED.CUSTOMER;
  return AU.verifyLineOf(cls.audit, key, AU.ACTION.CONSENT_CLASSIFY).state === AU.STATE.OK ? null : BLOCKED.CUSTOMER;
}

function result(parts, size) {
  return Object.freeze({
    recommend: parts.recommend, signals: parts.signals, possible: parts.possible, blocked_reason: parts.blocked_reason,
    ...(size === undefined ? { size: 'unknown' } : {}),
  });
}

/**
 * `o`: { root, phase, doc?, specSize? }. Returns the frozen result object. Throws a typed input error (exit 2) for a missing
 * PLAN.md, a bad --doc or a bad --spec-size. Writes nothing.
 */
function recommend(o) {
  const doc = cleanDoc(o.doc);
  if (o.specSize !== undefined && !SPEC_SIZES.includes(o.specSize)) throw C.inputError(`--spec-size must be one of ${SPEC_SIZES.join('|')}, got ${JSON.stringify(C.clip(String(o.specSize), 40))}`);
  const planPath = path.join(o.root, '.a1', 'phases', o.phase, 'PLAN.md');
  const bytes = C.readNoFollow(planPath, MAX_PLAN_BYTES);
  if (bytes === null) throw C.inputError(`PLAN.md is not a readable regular file of at most ${MAX_PLAN_BYTES} bytes: ${planPath}`);
  const signals = signalsOf(bytes.toString('utf8'), doc, o.specSize);
  const key = C.commonDirOf(o.root);
  const base = { recommend: signals.length > 0 ? 'yes' : 'no', signals, possible: false, blocked_reason: null };
  if (key === null) return result({ ...base, recommend: 'no', blocked_reason: BLOCKED.NOT_A_REPO }, o.specSize);
  const permit = permitCheck({ repoRoot: o.root });
  if (permit.state === STATES.DENIED) return result({ ...base, recommend: 'no', signals: Object.freeze([]), blocked_reason: BLOCKED.DENIED }, o.specSize);
  if (customerBlock(o.root, key) !== null) return result({ ...base, recommend: 'no', signals: Object.freeze([]), blocked_reason: BLOCKED.CUSTOMER }, o.specSize);
  if (permit.ok === true) return result({ ...base, possible: true }, o.specSize);
  return result({ ...base, blocked_reason: NP.isNoPermit(permit) ? X.REASONS.external_review_not_permitted : permit.state }, o.specSize);
}

function cmdXprovRecommend(args) {
  const { parseFlags, repoRoot, assertSafeSegment } = require('./io.cjs');
  try {
    const f = parseFlags(args || [], { phase: 'str', doc: 'str', 'spec-size': 'str' });
    if (f._.length) throw C.inputError(`unexpected argument ${JSON.stringify(C.clip(f._[0], 80))}`);
    if (typeof f.phase !== 'string' || f.phase === '') throw C.inputError('recommend requires --phase <name>');
    for (const k of ['doc', 'spec-size']) if (k in f && typeof f[k] !== 'string') throw C.inputError(`--${k} needs a value`);
    const phase = C.rejectReservedPhase(assertSafeSegment(f.phase, '--phase'));
    const out = recommend({ root: repoRoot(), phase, doc: f.doc, specSize: f['spec-size'] });
    return C.emitJson(out, X.EXIT_PASS, true);
  } catch (e) {
    if (e && e.code === 'A1_INPUT') return C.usageExit('recommend', e.message);
    throw e;
  }
}

module.exports = { SIGNAL, BLOCKED, WAVES_THRESHOLD, signalsOf, customerBlock, recommend, cmdXprovRecommend };
