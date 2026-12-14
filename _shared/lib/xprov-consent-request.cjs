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
//   buildText(ctx)                        the question text from `ctx.request` (see the registry entry of xprov-consent-question.cjs). FR-030: a plan shows its title
//       (first `# ` line, clean(), 120 characters), wave count and bytes; a document its path and bytes; every hash only as a 12-character prefix (the marker
//       binds the full hash). Builder and hook rebuild are this one function, so both texts are byte-equal.
//
//   request({ root, phase, doc?, specSize?, now? }) -> { ok: true, state: 'requested' | reason: 'already_claimed', ... } | { ok: false, reason, detail }
//       The claim (spec 038 FR-008, wave 3). Under the owner-store lock: (0) a request already claimed for this repo, phase, gate and target hash
//       and still able to spawn answers `already_claimed` (ok, nothing written, a fresh yes is not spent: one request, one 3-spawn budget per target); (1) the recorded
//       canonical yes for exactly this question hash is consumed once (`claimDecision`); (2) the `consent-request` audit line is appended;
//       (3) a1-requested.json goes into a new `requested-*` run dir (xprov-request-store.cjs, `audit` = sha256 of that line); (4) the index row
//       { accepted: 'owner_requested' } points at it. A failure after step 2 leaves the audit line without a marker (detectable, never the
//       reverse; the yes is spent: ask again). No yes (none, No, another question): `request_not_confirmed`, nothing written.
//       The audit line carries phase, gate, target hash, question hash and doc (optional keys of the consent-request action only, xprov-audit.cjs
//       SCOPE_KEYS); the gate compares them with the marker field by field. Only a request that can still release a spawn counts as claimed (firstClaim):
//       an expired (24 h), spent or closed one gives way to a new question, a new yes and a new marker with its own budget.
//
// The question is the ask only: it records and claims nothing and sends nothing. The yes is recorded by the plugin hook from the real tool
// result; `request()` is the claim. Request-scoped: clock and paths are parameters, no module state.
// Tier 0: the same OS user could write the marker by hand; the recorded owner answer is the audit trail, not a lock.
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const { writeTextAtomic, nowIso } = require('./io.cjs');
const X = require('./xprov.cjs');
const C = require('./xprov-common.cjs');
const AU = require('./xprov-audit.cjs');
const OH = require('./xprov-owner-home.cjs');
const RS = require('./xprov-request-store.cjs');
const G = require('./rm-guard.cjs');
const RI = require('./xprov-repo-identity.cjs');
const DS = require('./xprov-design.cjs');
const Q = require('./xprov-consent-question.cjs');
const T = require('./xprov-consent-targets.cjs');
const REC = require('./xprov-recommend.cjs');
const RG = require('./xprov-request-gate.cjs');
const EG = require('./xprov-egress-audit.cjs');
const { parseWaves } = require('./lane-split.cjs');

const KIND = 'request';
const GATE_PLAN = X.GATE_IDS.PLAN_REVIEW;
const GATE_DESIGN = X.GATE_IDS.DESIGN_REVIEW;
const SPEC_SIZES = Object.freeze(['S', 'M', 'L']);
const UNKNOWN_SIZE = 'unbekannt';
const ACCEPTED = RS.MARKER_KIND;
const PATH_RE = /^Pfad: (.*)$/m;
const PHASE_RE = /^Phase: (.*)$/m;
const GATE_RE = /^Gate: (.*)$/m;
const DOC_RE = /^Dokument: (.*)$/m;
const SIZE_RE = /^Spec-Größe: (.*)$/m;
const TITLE_RE = /^# (.*)$/m;
const TITLE_MAX_CHARS = 120; // FR-030
const HASH_PREFIX_CHARS = 12; // FR-030: the visible text shows a prefix, the marker binds the full hash
const NO_TITLE = '(ohne Titel)';

const R = require('./xprov-consent-record.cjs');
const { refuse } = R;
const exposure = () => require('./xprov-permit.cjs').EXPOSURE_SENTENCE;

/** The recommendation line: `Empfehlung: ja (Signale: a, b)` / `Empfehlung: nein (keine Signale)`. */
function recommendationLine(rec) {
  const word = rec.recommend === 'yes' ? 'ja' : 'nein';
  return `Empfehlung: ${word} (${rec.signals.length > 0 ? `Signale: ${rec.signals.join(', ')}` : 'keine Signale'})`;
}

const shortHash = (h) => String(h).slice(0, HASH_PREFIX_CHARS);

/** The readable lines of the target (FR-030): plan = title, wave count, bytes; document = bytes. `r` is `ctx.request`. */
function targetLines(r) {
  if (r.gate === GATE_DESIGN) return [`Ziel: ${Q.clean(r.doc)} (doc_body_sha256: ${shortHash(r.docSha)})`, `Umfang: ${r.targetBytes} Bytes`];
  return [`Ziel: PLAN.md (sha256: ${shortHash(r.planSha)})`, `Titel: ${C.clip(Q.clean(r.planTitle), TITLE_MAX_CHARS)}`, `Umfang: ${r.planWaves} Waves, ${r.targetBytes} Bytes`];
}

/** The question text from the repository context and `ctx.request` = { phase, gate, doc, planSha, docSha, specSize, recommendation, planTitle, planWaves, targetBytes }. */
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
    ...targetLines(r),
    recommendationLine(r.recommendation),
    'Empfänger: OpenAI Codex, ein externer Dritter.',
    exposure(),
    'Das Ja gilt nur für genau dieses Ziel und diesen Inhalt (PLAN.md-sha256 bzw. doc_body_sha256; angezeigt sind die ersten 12 Zeichen, gebunden wird der volle Hash), für einen Prüfzyklus mit höchstens 3 Läufen, binnen 24 Stunden. Eine geänderte Datei braucht eine neue Frage.',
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
    return Object.freeze({ ok: true, gate: GATE_DESIGN, doc: d.rel, docSha: DS.bodyHash(d.bytes.toString('utf8')), targetBytes: d.bytes.length });
  }
  const planBytes = C.readNoFollow(ctx.planPath, X.MAX_RESULT_BYTES * 4);
  if (!planBytes) return refuse('plan_missing', `PLAN.md not found (or not a regular file) in the phase ${C.clip(ctx.phase, 80)}`);
  const planSha = C.sha256(planBytes);
  const text = planBytes.toString('utf8');
  const title = TITLE_RE.exec(text);
  return Object.freeze({ ok: true, gate: GATE_PLAN, doc: undefined, planSha, planTitle: title && title[1].trim() !== '' ? title[1].trim() : NO_TITLE, planWaves: parseWaves(text).length, targetBytes: planBytes.length });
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
  const asked = Object.freeze({ phase: ctx.phase, gate: target.gate, doc: target.doc, planSha: target.planSha, docSha: target.docSha, specSize: o.specSize, recommendation: rec,
    planTitle: target.planTitle, planWaves: target.planWaves, targetBytes: target.targetBytes });
  const qctx = { ...Q.repoContext(o.root, RI.readOrigin(o.root)), request: asked };
  return Object.freeze({ ok: true, key, question: Q.buildQuestion(KIND, qctx), ...asked, phaseCtx: ctx });
}

const headOf = (root) => {
  const out = C.gitOut(['-C', root, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  return out === null ? null : out.trim();
};

/**
 * The earlier claimed request for exactly this repository, phase, gate and target hash that can STILL release a spawn, or null (F2): one that expired
 * (24 h, no spawn yet), spent its budget or was closed by a pass is no claim any more, so a new question and a new yes may follow. A dir with an invalid
 * marker never matches. An unreadable egress chain keeps the claim (fail closed: nothing new is written on a chain nobody can judge).
 */
function firstClaim(root, b, now) {
  const sha = b.gate === GATE_DESIGN ? b.docSha : b.planSha;
  const same = RS.list(root).filter((e) => e.marker !== null && e.marker.repo === b.key && e.marker.phase === b.phase
    && RS.targetOf(e.marker).gate === b.gate && RS.targetOf(e.marker).sha === sha && RS.targetOf(e.marker).doc === b.doc);
  const chain = EG.verifyEgress();
  const o = (e) => ({ root, gate: b.gate, phase: b.phase, request: e.marker.audit, indexPath: b.phaseCtx.indexPath, now });
  return same.find((e) => !chain.ok || RG.lifeRefusal(o(e), e.marker, chain.lines) === null) || null;
}

const claimedResult = (e, reason) => Object.freeze({ ok: true, reason, state: 'requested', gate: e.marker.gate, phase: e.marker.phase, marker_path: e.file, audit: e.marker.audit });

/** The index row that points at the marker; a design request carries doc and doc_body_sha256 instead of plan_sha256. */
function rowOf(m, file, ts) {
  const target = m.gate === GATE_DESIGN ? { doc: m.doc, doc_body_sha256: m.doc_body_sha256 } : { plan_sha256: m.plan_sha256 };
  return Object.freeze({ gate: m.gate, wave: null, lane: null, accepted: ACCEPTED, reason: ACCEPTED, ...target, result_path: file, ts });
}

/** The marker of a claimed yes: `m` the consumed owner marker, `line` the audit line written for it. */
function markerOf(b, m, line, head, ts) {
  const target = b.gate === GATE_DESIGN ? { doc: b.doc, doc_body_sha256: b.docSha } : { plan_sha256: b.planSha };
  return Object.freeze({
    version: 1, kind: ACCEPTED, question_hash: b.question.hash, tool_use_id: m.tool_use_id, session_id: m.session_id, answered_at: m.answer.at,
    claimed_at: ts, gate: b.gate, phase: b.phase, ...target, head, repo: b.key, audit: AU.lineSha(line),
  });
}

/** Steps 3 and 4 of the claim: marker dir, then the index row. Any failure removes the run dir again and is `request_unwritable`. */
function writeRecords(b, marker, ts) {
  let written = null;
  try {
    written = RS.write(b.root, marker);
    const fresh = C.readIndex(b.phaseCtx.indexPath);
    if (fresh === null) throw new Error('index.json changed underneath the command');
    fs.mkdirSync(path.dirname(b.phaseCtx.indexPath), { recursive: true });
    writeTextAtomic(b.phaseCtx.indexPath, `${JSON.stringify([...fresh, rowOf(marker, written.file, ts)], null, 2)}\n`);
    return Object.freeze({ ok: true, reason: null, state: 'requested', gate: b.gate, phase: b.phase, marker_path: written.file, audit: marker.audit, index_path: b.phaseCtx.indexPath });
  } catch (e) {
    if (written !== null) G.rmTree(written.dir, { roots: [path.dirname(written.dir)], prefix: RS.DIR_PREFIX, force: true });
    return refuse('request_unwritable', `not fully written: ${C.clip(e.message, 160)}; the audit line is in the chain, the yes is spent: answer the question again`);
  }
}

/** The scope of the consent-request audit line (F3): phase, gate, target hash, question hash and document, the same values the marker is written with. */
const scopeOfClaim = (b) => Object.freeze({ phase: b.phase, gate: b.gate, target_sha256: b.gate === GATE_DESIGN ? b.docSha : b.planSha, question_hash: b.question.hash, doc: b.doc === undefined ? null : b.doc });

/** Inside the owner-store lock only. `b` is the built question (outside the lock) with `root`. */
function requestLocked(o, b) {
  const earlier = firstClaim(o.root, b, o.now);
  if (earlier !== null) return claimedResult(earlier, 'already_claimed');
  const claim = R.claimDecision({ repo: b.key, kind: KIND, hash: b.question.hash, now: o.now }, { reason: 'request_not_confirmed', detail: 'the owner did not confirm the request' });
  if (!claim.ok) return refuse('request_not_confirmed', `the owner's yes is not recorded for this question (${claim.reason}); nothing written`);
  const m = claim.marker;
  let line;
  try { line = AU.appendAudit({ repo: b.key, action: AU.ACTION.CONSENT_REQUEST, now: o.now, tool_use_id: m.tool_use_id, session_id: m.session_id, permission_mode: m.answer.permission_mode, scope: scopeOfClaim(b) }); } catch (e) {
    return refuse(e.reason || 'audit_failed', `${R.errReason(e)}; nothing written (the marker is used: answer the question again)`);
  }
  const ts = o.now || nowIso();
  return writeRecords(b, markerOf(b, m, line, b.head, ts), ts);
}

/** `o`: { root, phase, doc?, specSize?, now? }. See the header. Never throws for a refusal; a bad scope is a typed input error (exit 2). */
function request(o) {
  if (o.phase === undefined) throw C.inputError('give --phase <name>', 'scope_flags');
  const why = OH.homeMismatch();
  if (why !== null) { T.phaseOf(o.root, o.phase); return refuse('owner_home_mismatch', `${why}; nothing written`); }
  const b = buildFor(o); // question text and git work outside the lock
  if (!b.ok) return b;
  const head = headOf(o.root);
  if (head === null) return refuse('head_unusable', 'HEAD does not resolve in the repository; nothing written');
  return R.locked(() => requestLocked(o, { ...b, root: o.root, head }));
}

module.exports = { KIND, ACCEPTED, UNKNOWN_SIZE, buildText, scopeFromText, cwdMatches, buildFor, request, headOf, firstClaim, claimedResult, markerOf, writeRecords, scopeOfClaim };
