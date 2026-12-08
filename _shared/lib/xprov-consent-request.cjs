'use strict';

// ---------------------------------------------------------------------------
// xprov-consent-request — the owner asks for Codex on ONE target (spec 038 FR-006, FR-007, FR-028; wave 2). Template: xprov-consent-decline.cjs.
//
//   buildFor({ root, phase, doc?, specSize? }) -> { ok: true, key, question, gate, phase, doc, planSha | docSha, specSize, recommendation, phaseCtx } | a refusal
//       The canonical xprov-Anfrage question for the plan-review-xprov target of the phase (no `doc`) or the design-review-xprov target `doc`
//       (a docs/adr/** or docs/architecture/** file). The target hash is recomputed here from the current PLAN.md (sha256 of its bytes) or the
//       document (doc_body_sha256, the gate's own `bodyHash`); the recommendation is recomputed by `recommend()` of xprov-recommend.cjs, the
//       same pure function `xprov recommend` prints. A repository where Codex cannot run (denied, no permit, void permit, customer without a
//       legal record: `possible: false`) gets no question: `request_not_possible`.
//   scopeFromText(text) -> { path, phase, gate, doc, specSize } | null
//       Reads the fixed machine lines of the question text: `Pfad:`, `Phase:`, `Gate:`, `Dokument:` (design gate only) and `Spec-Größe:`
//       (`unbekannt` = no spec size = undefined). A missing or malformed required line is null (the hook denies `consent_unresolvable`).
//   cwdMatches(cwd, key) -> boolean       the common git dir of the session cwd equals the key of the repository the question names (FR-028)
//   buildText(ctx)                        the question text from `ctx.request` (see the registry entry of xprov-consent-question.cjs)
//
// The question is the ask only: it records and claims nothing and sends nothing. The yes is recorded by the plugin hook from the real tool
// result; the claim (`xprov consent request`) follows in wave 3. Request-scoped: paths are parameters, no module state.
// Tier 0: the same OS user could write the marker by hand; the recorded owner answer is the audit trail, not a lock.
// ---------------------------------------------------------------------------

const X = require('./xprov.cjs');
const C = require('./xprov-common.cjs');
const RI = require('./xprov-repo-identity.cjs');
const DS = require('./xprov-design.cjs');
const Q = require('./xprov-consent-question.cjs');
const T = require('./xprov-consent-targets.cjs');
const REC = require('./xprov-recommend.cjs');

const KIND = 'request';
const GATE_PLAN = X.GATE_IDS.PLAN_REVIEW;
const GATE_DESIGN = X.GATE_IDS.DESIGN_REVIEW;
const SPEC_SIZES = Object.freeze(['S', 'M', 'L']);
const UNKNOWN_SIZE = 'unbekannt';
const PATH_RE = /^Pfad: (.*)$/m;
const PHASE_RE = /^Phase: (.*)$/m;
const GATE_RE = /^Gate: (.*)$/m;
const DOC_RE = /^Dokument: (.*)$/m;
const SIZE_RE = /^Spec-Größe: (.*)$/m;

const { refuse } = require('./xprov-consent-record.cjs');
const exposure = () => require('./xprov-permit.cjs').EXPOSURE_SENTENCE;

/** The recommendation line: `Empfehlung: ja (Signale: a, b)` / `Empfehlung: nein (keine Signale)`. */
function recommendationLine(rec) {
  const word = rec.recommend === 'yes' || rec.recommend === 'ja' ? 'ja' : 'nein';
  return `Empfehlung: ${word} (${rec.signals.length > 0 ? `Signale: ${rec.signals.join(', ')}` : 'keine Signale'})`;
}

/** The question text from the repository context and `ctx.request` = { phase, gate, doc, planSha, docSha, specSize, recommendation }. */
function buildText(ctx) {
  const r = ctx.request;
  const design = r.gate === GATE_DESIGN;
  const what = design ? `das Architektur-Dokument "${Q.clean(r.doc)}"` : `den Plan der Phase "${Q.clean(r.phase)}"`;
  return [
    `Soll Codex ${what} prüfen?`,
    `Repo: ${ctx.name}`,
    `Einstufung: ${Q.CLASS_TEXT[ctx.classification]}`,
    `Pfad: ${ctx.path}`,
    `Phase: ${Q.clean(r.phase)}`,
    `Gate: ${r.gate}`,
    ...(design ? [`Dokument: ${Q.clean(r.doc)}`] : []),
    `Spec-Größe: ${r.specSize === undefined ? UNKNOWN_SIZE : r.specSize}`,
    design ? `Ziel: ${Q.clean(r.doc)} (doc_body_sha256: ${r.docSha})` : `Ziel: PLAN.md (sha256: ${r.planSha})`,
    recommendationLine(r.recommendation),
    'Empfänger: OpenAI Codex, ein externer Dritter.',
    exposure(),
    'Das Ja gilt nur für genau dieses Ziel und diesen Inhalt (PLAN.md-sha256 bzw. doc_body_sha256), für einen Prüfzyklus mit höchstens 3 Läufen. Eine geänderte Datei braucht eine neue Frage.',
    'Die Empfehlung ist ein Hinweis und kein Ja. Die Freigabe des Repos bleibt davon unberührt.',
    'Ein Nein oder keine Antwort heisst: nur die Claude-Prüfung (Reinhard, bei Sicherheitsfläche Samuel), nichts geht an Codex.',
  ].join('\n');
}

/** The scope a request question names, read back from its text (see the header), or null. For the hook's recompute. */
function scopeFromText(text) {
  const t = String(text);
  const [p, ph, g, sz] = [PATH_RE, PHASE_RE, GATE_RE, SIZE_RE].map((re) => re.exec(t));
  if (!p || !ph || !g || !sz) return null;
  if (g[1] !== GATE_PLAN && g[1] !== GATE_DESIGN) return null;
  const d = DOC_RE.exec(t);
  if ((g[1] === GATE_DESIGN) !== (d !== null)) return null;
  if (sz[1] !== UNKNOWN_SIZE && !SPEC_SIZES.includes(sz[1])) return null;
  return Object.freeze({ path: p[1], phase: ph[1], gate: g[1], doc: d ? d[1] : undefined, specSize: sz[1] === UNKNOWN_SIZE ? undefined : sz[1] });
}

/** True when `cwd` lies in the repository whose common git dir is `key` (a linked worktree passes). Fail closed on anything unusable. */
function cwdMatches(cwd, key) {
  if (typeof cwd !== 'string' || !cwd.startsWith('/') || typeof key !== 'string' || key === '') return false;
  return C.commonDirOf(cwd) === key;
}

/** The target of the question: { gate, doc, planSha | docSha } from the phase (plan) or the document, or a refusal. */
function targetOf(root, ctx, doc) {
  if (doc !== undefined) {
    const d = DS.resolveDoc(root, doc);
    return Object.freeze({ ok: true, gate: GATE_DESIGN, doc: d.rel, docSha: DS.bodyHash(d.bytes.toString('utf8')) });
  }
  const planBytes = C.readNoFollow(ctx.planPath, X.MAX_RESULT_BYTES * 4);
  if (!planBytes) return refuse('plan_missing', `PLAN.md not found (or not a regular file) in the phase ${C.clip(ctx.phase, 80)}`);
  const planSha = C.sha256(planBytes);
  return Object.freeze({ ok: true, gate: GATE_PLAN, doc: undefined, planSha });
}

/** `o`: { root, phase, doc?, specSize? }. See the header. Throws a typed input error (exit 2) for a missing phase flag, a bad scope or a bad document. */
function buildFor(o) {
  if (o.phase === undefined) throw C.inputError('give --phase <name>', 'scope_flags');
  if (o.specSize !== undefined && !SPEC_SIZES.includes(o.specSize)) throw C.inputError(`--spec-size must be one of ${SPEC_SIZES.join('|')}`, 'scope_flags');
  const key = C.commonDirOf(o.root);
  if (key === null) throw C.inputError(`${o.root} is not a git repository`, 'not_a_repository');
  const ctx = T.phaseOf(o.root, o.phase);
  const target = targetOf(o.root, ctx, o.doc);
  if (!target.ok) return target;
  const rec = REC.recommend({ root: o.root, phase: ctx.phase, doc: target.doc, specSize: o.specSize });
  if (rec.possible !== true) return refuse('request_not_possible', `Codex cannot run for this repository (${rec.blocked_reason}); no question is offered`);
  const request = Object.freeze({ phase: ctx.phase, gate: target.gate, doc: target.doc, planSha: target.planSha, docSha: target.docSha, specSize: o.specSize, recommendation: rec });
  const qctx = { ...Q.repoContext(o.root, RI.readOrigin(o.root)), request };
  return Object.freeze({ ok: true, key, question: Q.buildQuestion(KIND, qctx), ...request, phaseCtx: ctx });
}

module.exports = { KIND, UNKNOWN_SIZE, buildText, scopeFromText, cwdMatches, buildFor };
