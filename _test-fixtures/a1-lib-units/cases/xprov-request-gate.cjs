'use strict';

// xprov-request-gate.cjs — the request lookup of the two Codex gates and the refusal states (spec 038 Wave 4, FR-001, FR-002, FR-009, FR-010).
// HOME is the suite's temp home; the owner-home module of the tree copy is the fixture resolver. Expectations are literals.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { check, eq, done } = require('../lib.cjs');
const { rmTree, rmTreeMust } = require(path.join(__dirname, '..', '..', 'lib', 'safe-tmp.cjs')); // child of the suite (a1_fx_child_env opt-in)

const lib = process.argv[2];
const G = require(path.join(lib, 'xprov-request-gate.cjs'));
const S = require(path.join(lib, 'xprov-request-store.cjs'));
const C = require(path.join(lib, 'xprov-common.cjs'));
if (!process.argv[3] || !os.homedir().startsWith(process.argv[3])) { check('G0 HOME is the suite temp home', false, os.homedir()); 
// FR-032: the claim is live for 24 hours; the first spawn of a request only
eq('E1 claimLive: exactly 24 h after the claim is live', G.claimLive({ claimed_at: '2026-12-08T10:00:05.000Z' }, CLAIM_MS + 24 * HOUR_MS), true);
eq('E2 claimLive: 24 h and one millisecond is not', G.claimLive({ claimed_at: '2026-12-08T10:00:05.000Z' }, CLAIM_MS + 24 * HOUR_MS + 1), false);
eq('E3 claimLive: a claimed_at that does not parse is not live (fail closed)', G.claimLive({ claimed_at: 'yesterday' }, CLAIM_MS), false);
eq('E4 claimLive: a clock that is NaN is not live (fail closed)', G.claimLive({ claimed_at: '2026-12-08T10:00:05.000Z' }, NaN), false);
eq('E5 the lifetime constant is 24 hours', G.REQUEST_TTL_MS, 24 * HOUR_MS);
S.write(root, real); // the second marker of the audit line (C9 left a disagreeing copy): agree again
rmTree(path.dirname(S.list(root).find((e) => e.marker && e.marker.plan_sha256 === hex('8')).file));
eq('E6 a first spawn 25 h after the claim: request_expired', why({ ...o1, now: CLAIM_MS + 25 * HOUR_MS }, []), 'request_expired');
eq('E7 a first spawn 23 h after the claim: no refusal', why({ ...o1, now: CLAIM_MS + 23 * HOUR_MS }, []), null);
eq('E8 a spawn after an earlier spawn of the request is not expired (retry, round 2)', why({ ...o1, now: CLAIM_MS + 99 * HOUR_MS }, [el()]), null);
eq('E9 an ISO string works as the test clock', why({ ...o1, now: '2026-12-09T11:00:00.000Z' }, []), 'request_expired');
done(); process.exit(1); }
check('G1 the module exports its functions', ['findRequest', 'requestRefusal', 'notRequested'].every((n) => typeof G[n] === 'function'), Object.keys(G).join(','));
if (typeof G.findRequest !== 'function') { done(); process.exit(1); }

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const hex = (c) => c.repeat(64);
const mkRepo = (name) => {
  const root = path.join(os.homedir(), 'work', name);
  fs.mkdirSync(path.join(root, '.a1', 'phases', 'p1'), { recursive: true });
  fs.writeFileSync(path.join(root, '.a1', 'phases', 'p1', 'PLAN.md'), '# plan\nbody\n');
  fs.mkdirSync(path.join(root, 'docs', 'adr'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'adr', 'a.md'), '# adr\n');
  execFileSync('git', ['-C', root, 'init', '-q']);
  return root;
};
const root = mkRepo('proj');
const key = C.commonDirOf(root);
const planPath = path.join(root, '.a1', 'phases', 'p1', 'PLAN.md');
const planSha = sha(fs.readFileSync(planPath));
const base = { version: 1, kind: 'owner_requested', question_hash: hex('a'), tool_use_id: 'toolu_1', session_id: 'sess_1', answered_at: '2026-12-08T10:00:00.000Z', claimed_at: '2026-12-08T10:00:05.000Z', head: 'c'.repeat(40), audit: hex('d') };
const planMarker = { ...base, gate: 'plan-review-xprov', phase: 'p1', plan_sha256: planSha, repo: key };
const planCtx = { root, phase: 'p1', gate: 'plan-review-xprov', isDesign: false, planPath, round: 1, indexPath: path.join(root, '.a1', 'phases', 'p1', 'xreview', 'index.json') };

eq('G2 no request: null', G.findRequest(planCtx), null);
S.write(root, planMarker);
const hit = G.findRequest(planCtx);
check('G3 the exact request is found', hit !== null && hit.audit === hex('d') && hit.via === 'exact', JSON.stringify(hit));
check('G3b the result is frozen', hit !== null && Object.isFrozen(hit));
eq('G4 another phase: null', G.findRequest({ ...planCtx, phase: 'p2' }), null);
fs.writeFileSync(planPath, '# plan\nbody\nedited\n');
eq('G5 another PLAN.md sha: null', G.findRequest(planCtx), null);
fs.writeFileSync(planPath, '# plan\nbody\n');
check('G5b the restored PLAN.md matches again', G.findRequest(planCtx) !== null);
eq('G6 another gate: null', G.findRequest({ ...planCtx, gate: 'design-review-xprov', isDesign: true, doc: 'docs/adr/a.md', docBodySha: hex('e') }), null);

// a marker whose repo key is another repository sits in the same artifacts folder (same folder name): never matches
const other = path.join(os.homedir(), 'elsewhere', 'proj');
fs.mkdirSync(other, { recursive: true });
fs.cpSync(root, other, { recursive: true });
rmTree(path.join(other, '.git'));
execFileSync('git', ['-C', other, 'init', '-q']);
eq('G7 same folder name, other repository: null', G.findRequest({ ...planCtx, root: other, planPath: path.join(other, '.a1', 'phases', 'p1', 'PLAN.md') }), null);
eq('G7b the other repository key differs', C.commonDirOf(other) !== key, true);

// design requests bind doc and body hash
const designMarker = { ...base, audit: hex('f'), gate: 'design-review-xprov', phase: 'p1', doc: 'docs/adr/a.md', doc_body_sha256: hex('e'), repo: key };
S.write(root, designMarker);
const dctx = { ...planCtx, gate: 'design-review-xprov', isDesign: true, doc: 'docs/adr/a.md', docBodySha: hex('e') };
const dhit = G.findRequest(dctx);
check('G8 the design request is found by doc and body hash', dhit !== null && dhit.audit === hex('f'), JSON.stringify(dhit));
eq('G9 another doc body: null', G.findRequest({ ...dctx, docBodySha: hex('9') }), null);
eq('G10 another doc path: null', G.findRequest({ ...dctx, doc: 'docs/adr/b.md' }), null);

// a forged dir with an invalid marker never releases anything
const dir = path.dirname(hit.file);
const forged = path.join(path.dirname(dir), 'requested-1-aaaaaaaaaaaa');
fs.mkdirSync(forged, { mode: 0o700 });
fs.writeFileSync(path.join(forged, 'a1-requested.json'), JSON.stringify({ ...planMarker, audit: 'short' }));
check('G11 an invalid marker does not hide or replace the valid one', G.findRequest(planCtx).audit === hex('d'));
rmTree(dir);
eq('G12 with the request dir deleted nothing is found', G.findRequest(planCtx), null);

// refusals: a repository without permit
const ref = G.requestRefusal(root);
eq('G13 no permit: external_review_not_permitted', ref && ref.reason, 'external_review_not_permitted');
eq('G14 not a git repository: refused', G.requestRefusal(path.join(os.homedir(), 'nogit')) && G.requestRefusal(path.join(os.homedir(), 'nogit')).reason, 'external_review_not_permitted');
const nr = G.notRequested({ gate: 'plan-review-xprov', round: 1 }, root);
eq('G15 notRequested: not_applicable, codex_not_requested, step request-check', [nr.verdict, nr.reason, nr.step], ['not_applicable', 'codex_not_requested', 'request-check']);
check('G16 notRequested is frozen and keeps the gate base', Object.isFrozen(nr) && nr.gate === 'plan-review-xprov' && nr.round === 1);

// ---------- wave 5: spawn-time bindings (FR-023, FR-024, FR-026) ----------
const AU = require(path.join(lib, 'xprov-audit.cjs'));
const RR = require(path.join(lib, 'xprov-runrecord.cjs'));
const A = require(path.join(lib, 'xprov-artifacts.cjs'));
const X = require(path.join(lib, 'xprov.cjs'));
check('B0 the wave 5 functions are exported', ['verifyRequestAudit', 'spawnRefusal'].every((n) => typeof G[n] === 'function') && typeof RR.writeRequestLink === 'function' && typeof RR.requestOf === 'function', Object.keys(G).join(','));
if (typeof G.verifyRequestAudit !== 'function' || typeof G.spawnRefusal !== 'function') { done(); process.exit(1); }
const scope9 = { phase: 'p1', gate: 'plan-review-xprov', target_sha256: planSha, question_hash: hex('a'), doc: null }; // the scope the marker `real` claims (spec 038 F3)
const claimLine = (repo, action, tu, se, scope) => AU.appendAudit({ repo, action, tool_use_id: tu, session_id: se, permission_mode: 'default', now: '2026-12-08T10:00:04.000Z', ...(scope ? { scope } : {}) });
const line9 = claimLine(key, 'consent-request', 'toolu_9', 'sess_9', scope9);
const real = { ...planMarker, tool_use_id: 'toolu_9', session_id: 'sess_9', audit: AU.lineSha(line9) };
const okAudit = G.verifyRequestAudit(real, key);
eq('B1 a marker whose audit line is in the chain, of this repo and action, is ok', okAudit.ok, true);
const bad = (m, k) => { const r = G.verifyRequestAudit(m, k || key); return r.ok === false ? r.reason : 'ok'; };
eq('B2 an audit sha that is not in the chain: request_unverified', bad({ ...real, audit: hex('1') }), 'request_unverified');
eq('B3 another tool_use_id than the line: request_unverified', bad({ ...real, tool_use_id: 'toolu_x' }), 'request_unverified');
eq('B4 another session_id than the line: request_unverified', bad({ ...real, session_id: 'sess_x' }), 'request_unverified');
eq('B5 the same marker asked for another repository key: request_unverified', bad({ ...real, repo: C.commonDirOf(other) }, C.commonDirOf(other)), 'request_unverified');
eq('B6 a marker that names a line of another action: request_unverified', bad({ ...real, audit: AU.lineSha(claimLine(key, 'consent-asked', 'toolu_9', 'sess_9')) }), 'request_unverified');
eq('B7 a marker rewritten to another phase (same line): request_unverified', bad({ ...real, phase: 'p2' }), 'request_unverified');
eq('B8 a marker rewritten to another gate (same line): request_unverified', bad({ ...real, gate: 'design-review-xprov', plan_sha256: undefined, doc: 'docs/adr/a.md', doc_body_sha256: planSha }), 'request_unverified');
eq('B9 a marker rewritten to another target hash (same line): request_unverified', bad({ ...real, plan_sha256: hex('7') }), 'request_unverified');
eq('B10 a marker with another question hash (same line): request_unverified', bad({ ...real, question_hash: hex('b') }), 'request_unverified');
eq('B11 a consent-request line without a scope (the old form): request_unverified', bad({ ...real, audit: AU.lineSha(claimLine(key, 'consent-request', 'toolu_9', 'sess_9')) }), 'request_unverified');
eq('B6b a marker whose repo is not the key asked for: request_unverified', bad({ ...real, repo: C.commonDirOf(other) }), 'request_unverified');

S.write(root, real);
const CLAIM_MS = Date.parse('2026-12-08T10:00:05.000Z');
const HOUR_MS = 3600 * 1000;
const o1 = { root, request: real.audit, gate: 'plan-review-xprov', phase: 'p1', round: 1, planPath, sent: planSha, now: CLAIM_MS + HOUR_MS }; // a test clock: one hour after the claim (spec 038 FR-032)
const el = (extra) => ({ request: real.audit, repo: root, gate: 'plan-review-xprov', phase: 'p1', round: 1, ...(extra || {}) });
const why = (o, lines) => { const r = G.spawnRefusal(o, lines); return r === null ? null : r.reason; };
eq('C1 a verified request at its own target, no spawn yet: no refusal', why(o1, []), null);
eq('C2 another sent hash at round 1: request_target_changed', why({ ...o1, sent: hex('7') }, []), 'request_target_changed');
eq('C3 no sent hash given: the target is not compared', why({ ...o1, sent: undefined }, []), null);
eq('C4 two spawns of the request: still allowed', why(o1, [el(), el()]), null);
eq('C5 three spawns of the request: request_budget_spent', why(o1, [el(), el(), el()]), 'request_budget_spent');
eq('C5b spawns of ANOTHER request do not count', why(o1, [el({ request: hex('2') }), el({ request: hex('2') }), el({ request: hex('2') })]), null);
eq('C6 another phase than the marker: request_unverified', why({ ...o1, phase: 'p2' }, []), 'request_unverified');
eq('C6b an egress line of this request for another phase (a retargeted marker): request_unverified', why(o1, [el({ phase: 'p9' })]), 'request_unverified');
eq('C7 a request no marker names: request_unverified', why({ ...o1, request: hex('7') }, []), 'request_unverified');
eq('C8 round 2 as the FIRST spawn of a request (a new request after earlier rounds of another target): no refusal', why({ ...o1, round: 2 }, []), null);
fs.mkdirSync(path.dirname(planCtx.indexPath), { recursive: true });
const writeIndex = (rows) => fs.writeFileSync(planCtx.indexPath, `${JSON.stringify(rows)}\n`);
const o2 = { ...o1, indexPath: planCtx.indexPath };
const runDirOf = (name, link) => {
  const d = path.join(X.artifactsDir(A.repoSlug(root)), name); fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  if (link) RR.writeRequestLink(path.join(d, 'result.json'), { request: link, gate: 'plan-review-xprov', phase: 'p1', round: 1 }, root);
  return path.join(d, 'result.json');
};
const row = (verdict, resultPath, round = 1) => ({ gate: 'plan-review-xprov', round, verdict, plan_sha256: planSha, result_path: resultPath });
writeIndex([]);
eq('C8b a request that spawned once and completed nothing (outage, timeout): a retry is released', why(o2, [el()]), null);
writeIndex([row('pass', runDirOf('claudex-pass-1', real.audit))]);
eq('C8c a request whose result is a PASS is closed: request_budget_spent', why(o2, [el()]), 'request_budget_spent');
writeIndex([row('pass', runDirOf('claudex-pass-2'))]);
eq('C8d a pass row without the request link (another request, or none) closes nothing', why(o2, [el()]), null);
writeIndex([row('pass', runDirOf('claudex-pass-3', hex('2')))]);
eq('C8e a pass row linked to ANOTHER request closes nothing', why(o2, [el()]), null);
const revise1 = runDirOf('claudex-revise-1', real.audit);
fs.writeFileSync(revise1, `${JSON.stringify({ status: 'completed', mode: 'review', plan_sha256: planSha, response: { verdict: 'REVISE' } })}\n`, { mode: 0o600, flag: 'w' });
writeIndex([row('fail-with-findings', revise1)]);
eq('C8f exactly one completed REVISE of this request on record: the one round 2 is released', why({ ...o2, round: 2 }, [el()]), null);
eq('C8f1 …but only as round 2: the same round again is request_target_changed (the REVISE successor is the next round only)', why(o2, [el()]), 'request_target_changed');
writeIndex([row('fail-with-findings', runDirOf('claudex-revise-2', real.audit)), row('fail-with-findings', runDirOf('claudex-revise-3', real.audit), 2)]);
eq('C8f2 two results of this request on record (round 2 already done): request_budget_spent', why(o2, [el(), el({ round: 2 })]), 'request_budget_spent');
writeIndex([row('pass', runDirOf('claudex-pass-4', real.audit)), row('fail-with-findings', runDirOf('claudex-revise-4', real.audit), 2)]);
eq('C8f3 a REVISE after a pass of the same request is not an opening: request_budget_spent', why(o2, [el(), el({ round: 2 })]), 'request_budget_spent');
writeIndex([]);
eq('C8g a successor spawn (a retry, the one round 2) sends the CURRENT PLAN.md: another hash is request_target_changed', why({ ...o2, sent: hex('7') }, [el()]), 'request_target_changed');
eq('C8g2 a successor at the current PLAN.md: no refusal', why({ ...o2, sent: planSha }, [el()]), null);
eq('C8h the chain could not be read (lines null): judged by the append, no refusal here', why(o1, null), null);
S.write(root, { ...real, plan_sha256: hex('8') });
eq('C9 two markers of one audit line that disagree on the target: request_unverified', why(o1, []), 'request_unverified');

// the run-dir link of a requested spawn
const runDir = path.join(X.artifactsDir(A.repoSlug(root)), 'claudex-unit-1');
fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
const resultPath = path.join(runDir, 'result.json');
eq('D1 a run dir without the link has no request', RR.requestOf(resultPath, root), null);
eq('D2 the link is written once', RR.writeRequestLink(resultPath, { request: real.audit, gate: 'plan-review-xprov', phase: 'p1', round: 1 }, root), true);
eq('D3 the link names the request', RR.requestOf(resultPath, root), real.audit);
eq('D4 a result path outside this repository artifacts is refused', RR.writeRequestLink(path.join(os.homedir(), 'x', 'result.json'), { request: real.audit, gate: 'plan-review-xprov', phase: 'p1', round: 1 }, root), false);
eq('D5 a link with a malformed request is not read', (() => { fs.writeFileSync(path.join(runDir, 'a1-request.json'), JSON.stringify({ version: 1, request: 'short' })); return RR.requestOf(resultPath, root); })(), null);
done();
