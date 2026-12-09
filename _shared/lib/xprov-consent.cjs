'use strict';

// ---------------------------------------------------------------------------
// xprov consent — `a1-tools xprov consent <question|ensure|record|revoke>` (spec 016 FR-002, FR-003, FR-005, FR-007, FR-008; wave 2).
//
//   question --kind consent|classification [--repo <toplevel>] [--ludwig-record <vault path>]
//       stdout: the canonical AskUserQuestion input ({ header, question, labels [No, Yes], options, hash }); exit 0.
//       kind classification needs --ludwig-record (ensure and record too): the path is part of the question text the owner reads.
//   ensure   --kind consent|classification [--repo <toplevel>] [--ludwig-record <vault path>]
//       stdout: the state of the repository's marker (none|pending|answered|expired|used) and whether to ask; exit 0 only when an answer
//       is ready to record. A second asker polls this instead of putting a second question.
//   record   --kind consent|classification [--repo <toplevel>] [--ludwig-record <vault path>]
//       writes the stores from a matching, unexpired, unused, bound owner answer; without one: nothing written, exit 1.
//   revoke   [--repo <toplevel>]
//       removes the repository's permit, denial, evidence and unused markers whatever channel wrote them; an unusable consent or
//       denial store is reported and left alone (exit 1, `reason: revoke_partial`), the permit goes anyway.
//   question|ensure --kind waiver --phase <name>   the xprov-Waiver question for the gate targets that are failed now
//   question|ensure --kind allowlist --scan <snap-basename>                    the xprov-Allowlist question for one scan's hits (masked)
//   waive --phase <name>    one waiver record per LISTED target (by owner-chat), against a matching owner yes
//   question|ensure --kind decline --phase <name>   the xprov-Decline question for the unrun plan-review-xprov target of the phase (spec 028 FR-022)
//   decline --phase <name>   marker + index row owner_declined against a matching owner yes; writes no xprov.json, permit or waiver (FR-023, FR-024)
//   question|ensure --kind request --phase <name> [--doc <path>] [--spec-size <S|M|L>]   the xprov-Anfrage question: Codex for the plan (no --doc) or one architecture document (spec 038 FR-006)
//   request --phase <name> [--doc <path>] [--spec-size <S|M|L>]   claim the recorded yes of the request question: audit line, requested-* marker, index row (spec 038 FR-008); once per target
//   oskar-ask --phase <name> [--doc <path>] [--spec-size <S|M|L>] [--session <id>]   the Oskar route of the request consent (spec 041): writes ONE owner question for that target and prints
//       { ok, route: "oskar", qid, message }; exit 1 `route_dialog` (and nothing written) when no pinned Oskar answers here. Kind `request` only: there is no --kind flag.
//   request ... --via-oskar <qid> --transcript <path>   the claim of Oskar's verified answer instead of a dialog yes (spec 041); --transcript only with --via-oskar
//   allowlist --scan <snap-basename>                    one hit approval per listed hit (hit-approvals.json, never the blob-approval store), against a matching owner yes
// Exit contract: 0 ok · 1 refused (stdout JSON names `reason`) · 2 usage error.
// The answer is NEVER an argument: it comes from the marker the plugin hook wrote from the real tool result.
// Tier 0 wording lives in help-xprov-consent.cjs. This module only parses arguments and prints.
// ---------------------------------------------------------------------------

const io = require('./io.cjs');
const xprov = require('./xprov.cjs');
const C = require('./xprov-common.cjs');
const RI = require('./xprov-repo-identity.cjs');
const Q = require('./xprov-consent-question.cjs');
const M = require('./xprov-consent-marker.cjs');
const R = require('./xprov-consent-record.cjs');
const L = require('./xprov-consent-ludwig.cjs');
const W = require('./xprov-consent-waive.cjs');
const A = require('./xprov-consent-allowlist.cjs');
const D = require('./xprov-consent-decline.cjs');
const RQ = require('./xprov-consent-request.cjs');
const AK = require('./xprov-consent-asked.cjs');

const ECHO_MAX = 80;
const SCOPED = Object.freeze({ waiver: W, allowlist: A, decline: D, request: RQ }); // kinds whose question is built from the phase / scan state (wave 3; decline: spec 028 FR-022; request: spec 038 FR-006)
const KINDLESS = Object.freeze(['revoke', 'waive', 'allowlist', 'decline', 'request', 'oskar-ask']); // subcommands whose kind is fixed by the subcommand itself
const RECORD_KINDS = Object.freeze(['consent', 'classification']);
const usage = (msg) => C.usageExit('consent', msg);
const shown = (v) => JSON.stringify(String(v).slice(0, ECHO_MAX));

const SCOPE_FLAGS = { phase: 'string', scan: 'string', doc: 'string', 'spec-size': 'string' };
const FLAGS = Object.freeze({
  question: { kind: 'string', repo: 'string', 'ludwig-record': 'string', run: 'string', ...SCOPE_FLAGS },
  ensure: { kind: 'string', repo: 'string', 'ludwig-record': 'string', ...SCOPE_FLAGS },
  record: { kind: 'string', repo: 'string', 'ludwig-record': 'string' },
  revoke: { repo: 'string' },
  waive: { repo: 'string', phase: 'string' },
  allowlist: { repo: 'string', scan: 'string' },
  decline: { repo: 'string', phase: 'string' },
  request: { repo: 'string', phase: 'string', doc: 'string', 'spec-size': 'string', 'via-oskar': 'string', transcript: 'string' },
  'oskar-ask': { repo: 'string', phase: 'string', doc: 'string', 'spec-size': 'string', session: 'string' },
});
const QID_RE = /^[0-9a-f]{32}$/;

/** The text of a wrong phase / scan / doc flag combination, or null. */
function scopeFlagProblem(sub, flags) {
  const kind = sub === 'waive' ? 'waiver' : (sub === 'oskar-ask' ? 'request' : (sub === 'allowlist' || sub === 'decline' || sub === 'request' ? sub : flags.kind));
  const has = (n) => flags[n] !== undefined;
  const asksOnce = sub === 'question' && AK.ASK_KINDS.includes(kind); // spec 016 wave 5: --phase <name> | --run <id> scope the one ask
  if (has('run') && !asksOnce) return '--run belongs to `question --kind consent|classification`';
  if ((has('doc') || has('spec-size')) && kind !== 'request') return '--doc and --spec-size belong to --kind request';
  if (asksOnce) return has('scan') ? '--scan belongs to --kind waiver|allowlist' : null;
  if (kind === 'waiver') return !has('phase') ? '--phase <name> is required' : (has('scan') ? '--scan belongs to --kind allowlist' : null);
  if (kind === 'allowlist') return !has('scan') ? '--scan <snap-basename> is required' : (has('phase') ? '--phase belongs to --kind waiver' : null);
  if (kind === 'decline' || kind === 'request') return !has('phase') ? '--phase <name> is required' : (has('scan') ? '--scan belongs to --kind allowlist' : null);
  return has('phase') || has('scan') ? '--phase and --scan belong to --kind waiver|allowlist' : null;
}

/** { flags, root } or null after a usage error (already printed). */
function parse(sub, args) {
  const flags = io.parseFlags(args, FLAGS[sub]);
  if (flags._.length) return usage(`${sub}: unexpected argument ${shown(flags._[0])}`);
  for (const name of Object.keys(FLAGS[sub])) {
    if (name in flags && (typeof flags[name] !== 'string' || flags[name] === '')) return usage(`${sub}: --${name} needs a value`);
  }
  if (!KINDLESS.includes(sub)) {
    if (flags.kind === undefined) return usage(`${sub}: --kind <${Q.kindNames().join('|')}> is required`);
    const allowed = sub === 'question' ? Q.kindNames() : (sub === 'ensure' ? [...RECORD_KINDS, ...Object.keys(SCOPED)] : RECORD_KINDS);
    if (Q.kindDef(flags.kind) === null || !allowed.includes(flags.kind)) return usage(`${sub}: unknown --kind ${shown(flags.kind)} (one of ${allowed.join(', ')})`);
  }
  let root;
  try {
    root = C.resolveRepoFlag(flags.repo);
    if (flags['ludwig-record'] !== undefined) L.validateArg(flags['ludwig-record']);
  } catch (e) {
    if (e && e.code === 'A1_INPUT') return usage(`${sub}: ${e.message}`);
    throw e;
  }
  const scopeProblem = scopeFlagProblem(sub, flags);
  if (scopeProblem) return usage(`${sub}: ${scopeProblem}`);
  if ('transcript' in flags && !('via-oskar' in flags)) return usage('request: --transcript belongs to --via-oskar <qid> (the claim of an Oskar answer)');
  if ('via-oskar' in flags && !QID_RE.test(flags['via-oskar'])) return usage('request: --via-oskar needs a question id of 32 lower-case hex characters');
  if (sub !== 'revoke' && sub !== 'record' && sub !== 'waive' && sub !== 'allowlist' && flags.kind !== 'classification' && flags['ludwig-record'] !== undefined) return usage(`${sub}: --ludwig-record belongs to --kind classification (the question names the record the owner sees)`);
  if (sub !== 'revoke' && sub !== 'waive' && sub !== 'allowlist' && flags.kind === 'classification' && flags['ludwig-record'] === undefined) return usage(`${sub}: --kind classification needs --ludwig-record <vault path> (the a1-ludwig-legal record the question shows)`);
  return { flags, root };
}

function facts(root, ludwigRecord) {
  const key = C.commonDirOf(root);
  if (key === null) throw C.inputError(`${root} is not a git repository`, 'not_a_repository');
  const origin = RI.readOrigin(root);
  return { key, origin, ctx: Q.repoContext(root, origin, { ludwigRecord }) };
}

/** The built question of a waiver / allowlist kind ({ ok: true, key, question, ... }), or null after a refusal printed as JSON (exit 1). Throws typed input errors (exit 2). */
function scopedBuild(kind, a, sub) {
  const base = { root: a.root };
  const r = SCOPED[kind].buildFor({ ...base, phase: a.flags.phase, scan: a.flags.scan, doc: a.flags.doc, specSize: a.flags['spec-size'] });
  if (r.ok) return r;
  process.stderr.write(`consent ${sub}: ${r.detail}\n`);
  return C.emitJson({ ok: false, reason: r.reason, detail: r.detail }, xprov.EXIT_FAIL, false);
}

function cmdQuestion(args) {
  const a = parse('question', args);
  if (a === null) return null;
  if (SCOPED[a.flags.kind]) return questionScoped(a);
  let f;
  try { f = facts(a.root, a.flags['ludwig-record']); } catch (e) {
    if (e && e.code === 'A1_INPUT') return usage(`question: ${e.message}`);
    throw e;
  }
  const missing = a.flags.kind === 'classification' ? L.verifyInVault(a.flags['ludwig-record']) : null; // never show the owner a path that does not exist
  if (missing) { process.stderr.write(`consent: ${missing.detail}\n`); return C.emitJson({ ok: false, reason: missing.reason, detail: missing.detail }, xprov.EXIT_FAIL, false); }
  const q = Q.buildQuestion(a.flags.kind, f.ctx);
  const ask = claimOnce(a, f.key, q.hash);
  if (ask !== null) return ask.printed ? null : usage(`question: ${ask.message}`);
  process.stderr.write(`consent question: put exactly this question with AskUserQuestion (header ${q.header}, labels ${q.labels.map((l) => JSON.stringify(l)).join(' / ')}); the hash is ${q.hash.slice(0, 12)}…\n`);
  return C.emitJson({ ok: true, repo: f.key, kind: q.kind, header: q.header, question: q.question, labels: q.labels, options: q.options, multiSelect: q.multiSelect, hash: q.hash, classification: q.classification }, xprov.EXIT_PASS, false);
}

/**
 * "Ask once per phase" (spec 016 FR-002): records the ask of a consent / classification question or refuses it. null when the question may be printed;
 * { printed: true } after a refusal printed as JSON (exit 1: the agent goes on Reinhard-only); { message } for a bad scope flag (exit 2).
 */
function claimOnce(a, key, hash) {
  let scope;
  try { scope = AK.scopeOf(a.root, a.flags); } catch (e) {
    if (e && e.code === 'A1_INPUT') return { message: e.message };
    throw e;
  }
  const r = AK.claimAsk({ key, kind: a.flags.kind, scope, hash });
  if (r.ok) return null;
  process.stderr.write(`consent question: ${r.detail}\n`);
  C.emitJson({ ok: false, reason: r.reason, detail: r.detail }, xprov.EXIT_FAIL, false);
  return { printed: true };
}

function questionScoped(a) {
  const r = scopedBuild(a.flags.kind, a, 'question');
  if (r === null) return null; // a refusal, already printed
  const q = r.question;
  process.stderr.write(`consent question: put exactly this question with AskUserQuestion (header ${q.header}, labels ${q.labels.map((l) => JSON.stringify(l)).join(' / ')}); the hash is ${q.hash.slice(0, 12)}…\n`);
  const listed = r.targets ? r.targets.length : (r.hits ? r.hits.length : 1); // decline: the one target
  return C.emitJson({ ok: true, repo: r.key, kind: q.kind, header: q.header, question: q.question, labels: q.labels, options: q.options, multiSelect: q.multiSelect, hash: q.hash, listed }, xprov.EXIT_PASS, false);
}

function ensureReport(key, kind, hash) {
  const p = M.peekMarker(key, kind);
  const answered = p.state === M.STATE.ANSWERED;
  const stale = answered && p.marker.hash !== hash;
  const ready = answered && !stale;
  const ask = stale || p.state === M.STATE.NONE || p.state === M.STATE.EXPIRED || p.state === M.STATE.USED;
  const report = { ok: ready, repo: key, kind, state: p.state, ask, ...(stale ? { reason: 'question_changed' } : {}), ...(ready ? { decision: p.marker.answer.decision } : {}) };
  const verb = kind === 'waiver' ? 'waive' : kind; // allowlist | decline
  process.stderr.write(ready ? `consent ensure: the owner answered (${p.marker.answer.decision}); run \`xprov consent ${verb}\` with the same flags\n`
    : (ask ? `consent ensure: no open question (${p.state}); ask it (consent question, then AskUserQuestion)\n` : 'consent ensure: the question is open; poll again, do not ask a second time\n'));
  return C.emitJson(report, ready ? xprov.EXIT_PASS : xprov.EXIT_FAIL, false);
}

function cmdEnsure(args) {
  const a = parse('ensure', args);
  if (a === null) return null;
  if (SCOPED[a.flags.kind]) {
    const r = scopedBuild(a.flags.kind, a, 'ensure');
    return r === null ? null : ensureReport(r.key, a.flags.kind, r.question.hash);
  }
  let f;
  try { f = facts(a.root, a.flags['ludwig-record']); } catch (e) {
    if (e && e.code === 'A1_INPUT') return usage(`ensure: ${e.message}`);
    throw e;
  }
  const kind = a.flags.kind;
  const p = M.peekMarker(f.key, kind);
  const answered = p.state === M.STATE.ANSWERED;
  const stale = answered && p.marker.hash !== Q.buildQuestion(kind, f.ctx).hash; // the repository changed since the owner answered
  const ready = answered && !stale;
  const ask = stale || p.state === M.STATE.NONE || p.state === M.STATE.EXPIRED || p.state === M.STATE.USED;
  const report = { ok: ready, repo: f.key, kind, state: p.state, ask, ...(stale ? { reason: 'question_changed' } : {}), ...(ready ? { decision: p.marker.answer.decision } : {}) };
  process.stderr.write(ready ? `consent ensure: the owner answered (${p.marker.answer.decision}); run \`xprov consent record --kind ${kind}${kind === 'classification' ? ' --ludwig-record <path>' : ''}\`\n`
    : (ask ? `consent ensure: no open question (${p.state}); ask it (consent question, then AskUserQuestion)\n` : 'consent ensure: the question is open; poll again, do not ask a second time\n'));
  return C.emitJson(report, ready ? xprov.EXIT_PASS : xprov.EXIT_FAIL, false);
}

function reportResult(r, okText) {
  if (!r.ok) process.stderr.write(`consent: ${r.detail}\n`);
  else process.stderr.write(`consent: ${okText(r)}\n`);
  return C.emitJson(r, r.ok ? xprov.EXIT_PASS : xprov.EXIT_FAIL, false);
}

function cmdRecord(args) {
  const a = parse('record', args);
  if (a === null) return null;
  const ludwig = a.flags['ludwig-record'];
  let r;
  try { r = R.recordConsent({ root: a.root, kind: a.flags.kind, ludwigRecord: ludwig }); } catch (e) {
    if (e && e.code === 'A1_INPUT') return usage(`record: ${e.message}`);
    throw e;
  }
  return reportResult(r, (x) => (x.kind === 'classification' ? 'the classification is stored'
    : (x.decision === 'yes' ? `permit recorded for ${x.repo}; the owner typed nothing in a terminal` : `denial recorded for ${x.repo}; Codex stays off until \`xprov consent revoke\``)));
}

/** `oskar-ask` (spec 041): the question for Oskar; a refusal is JSON on stdout (exit 1), a bad scope is a usage error (exit 2). */
function cmdOskarAsk(args) {
  const a = parse('oskar-ask', args);
  if (a === null) return null;
  let r;
  try { r = require('./xprov-consent-oskar.cjs').ask({ root: a.root, phase: a.flags.phase, doc: a.flags.doc, specSize: a.flags['spec-size'], session: a.flags.session }); } catch (e) {
    if (e && e.code === 'A1_INPUT') return usage(`oskar-ask: ${e.message}`);
    throw e;
  }
  if (!r.ok) process.stderr.write(`consent oskar-ask: ${r.detail}\n`);
  else process.stderr.write(`consent oskar-ask: send the message to Oskar with SendMessage (session orchestrator), then claim his answer with \`xprov consent request ... --via-oskar ${r.qid} --transcript <path>\`\n`);
  return C.emitJson(r.ok ? { ok: true, route: r.route, qid: r.qid, message: r.message } : { ok: false, reason: r.reason, detail: r.detail }, r.ok ? xprov.EXIT_PASS : xprov.EXIT_FAIL, false);
}

function cmdScopedWrite(sub, args) {
  const a = parse(sub, args);
  if (a === null) return null;
  let r;
  try {
    if (sub === 'decline') r = D.decline({ root: a.root, phase: a.flags.phase });
    else if (sub === 'request' && a.flags['via-oskar'] !== undefined) r = require('./xprov-consent-oskar-claim.cjs').claim({ root: a.root, phase: a.flags.phase, doc: a.flags.doc, specSize: a.flags['spec-size'], qid: a.flags['via-oskar'], transcript: a.flags.transcript });
    else if (sub === 'request') r = RQ.request({ root: a.root, phase: a.flags.phase, doc: a.flags.doc, specSize: a.flags['spec-size'] });
    else r = sub === 'waive' ? W.waive({ root: a.root, phase: a.flags.phase }) : A.approve({ root: a.root, scan: a.flags.scan });
  } catch (e) {
    if (e && e.code === 'A1_INPUT') return usage(`${sub}: ${e.message}`);
    throw e;
  }
  return reportResult(r, (x) => (sub === 'request' ? (x.reason === 'already_claimed' ? `${x.gate} was already requested for this target; nothing written` : `${x.gate} requested for phase ${x.phase}: one review cycle of at most 3 spawns; the owner typed nothing in a terminal`)
    : sub === 'decline' ? (x.reason === 'already_declined' ? `${x.gate} was already declined for this PLAN.md sha and head; nothing written` : `${x.gate} declined for phase ${x.phase}: nothing is sent to Codex; the owner typed nothing in a terminal; not a waiver, not a pass`)
    : sub === 'waive' ? `${x.waived.length} waiver record(s) written for phase ${x.phase}; the owner typed nothing in a terminal; a waiver is not a pass`
    : `${x.approved.length} hit approval(s) written to hit-approvals.json; the owner typed nothing in a terminal`));
}

function cmdRevoke(args) {
  const a = parse('revoke', args);
  if (a === null) return null;
  const r = R.revokeConsent({ root: a.root });
  return reportResult(r, (x) => (x.changed ? `revoked (${x.removed.join(', ') || 'markers only'}); the next send asks again` : 'nothing to revoke'));
}

function cmdXprovConsent(args) {
  const list = Array.isArray(args) ? args : [];
  const sub = list[0];
  const rest = list.slice(1);
  if (sub === 'question') return cmdQuestion(rest);
  if (sub === 'ensure') return cmdEnsure(rest);
  if (sub === 'record') return cmdRecord(rest);
  if (sub === 'revoke') return cmdRevoke(rest);
  if (sub === 'oskar-ask') return cmdOskarAsk(rest);
  if (sub === 'waive' || sub === 'allowlist' || sub === 'decline' || sub === 'request') return cmdScopedWrite(sub, rest);
  return usage(sub === undefined ? '<question|ensure|record|revoke|waive|allowlist|decline|request|oskar-ask> is required' : `unknown subcommand ${shown(sub)} (question, ensure, record, revoke, waive, allowlist, decline, request, oskar-ask)`);
}

module.exports = { cmdXprovConsent };
