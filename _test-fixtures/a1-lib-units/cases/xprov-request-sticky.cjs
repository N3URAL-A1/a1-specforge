'use strict';

// xprov-request-sticky.cjs — what load-check and the gate know about "was Codex asked for this phase" (spec 038 Wave 6, FR-003, FR-005, FR-029).
// The state is read from owner-home sources only: requested-* dirs, the egress chain, run dirs. HOME is the suite's temp home; the owner-home
// module of the tree copy is the fixture resolver. Expectations are literals.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { check, eq, done } = require('../lib.cjs');

const lib = process.argv[2];
if (!process.argv[3] || !os.homedir().startsWith(process.argv[3])) { check('K0 HOME is the suite temp home', false, os.homedir()); done(); process.exit(1); }
let K = null;
try { K = require(path.join(lib, 'xprov-request-sticky.cjs')); } catch (e) { check('K1 the module loads', false, e.message); done(); process.exit(1); }
check('K1 the module exports notRequestedState', typeof K.notRequestedState === 'function', Object.keys(K).join(','));
if (typeof K.notRequestedState !== 'function') { done(); process.exit(1); }

const S = require(path.join(lib, 'xprov-request-store.cjs'));
const C = require(path.join(lib, 'xprov-common.cjs'));
const E = require(path.join(lib, 'xprov-egress-audit.cjs'));
const X = require(path.join(lib, 'xprov.cjs'));
const A = require(path.join(lib, 'xprov-artifacts.cjs'));

const hex = (c) => c.repeat(64);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const PLAN = 'plan-review-xprov';
const DESIGN = 'design-review-xprov';
const mkRepo = (name, phases) => {
  const root = path.join(os.homedir(), 'work', name);
  for (const p of phases) { fs.mkdirSync(path.join(root, '.a1', 'phases', p), { recursive: true }); fs.writeFileSync(path.join(root, '.a1', 'phases', p, 'PLAN.md'), `# plan ${p}\nbody\n`); }
  execFileSync('git', ['-C', root, 'init', '-q']);
  return root;
};
const planShaOf = (root, p) => sha(fs.readFileSync(path.join(root, '.a1', 'phases', p, 'PLAN.md')));
const arts = (root) => X.artifactsDir(A.repoSlug(root));
const marker = (root, o) => ({ version: 1, kind: 'owner_requested', question_hash: hex('a'), tool_use_id: 'toolu_1', session_id: 'sess_1', answered_at: '2026-12-08T10:00:00.000Z', claimed_at: '2026-12-08T10:00:05.000Z', head: 'c'.repeat(40),
  repo: C.commonDirOf(root), phase: 'p1', gate: PLAN, plan_sha256: hex('b'), audit: hex('d'), ...o });
const state = (root, p, o) => K.notRequestedState({ root, repoKey: C.commonDirOf(root), phase: p, gate: PLAN, planSha: planShaOf(root, p), ...(o || {}) });
const flags = (s) => [s.ok, s.prior_request, s.prior_egress, s.prior_run, s.open_findings_here, s.open_findings_elsewhere_in_phase].map((b) => (b ? 1 : 0)).join('');
const egress = (root, p, gate, extra) => E.appendEgress({ repo: root, gate, mode: 'review', phase: p, round: 1, input_sha256: hex('a'), model_pinned: 'm', ...(extra || {}) });
const runDir = (root, name, files) => {
  const d = path.join(arts(root), name); fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  for (const [f, body] of Object.entries(files)) fs.writeFileSync(path.join(d, f), typeof body === 'string' ? body : `${JSON.stringify(body)}\n`);
  return d;
};
const record = (planSha, verdict) => ({ status: 'completed', mode: 'review', plan_sha256: planSha, response: { verdict } });
const link = (request, gate, phase, ts) => ({ version: 1, request, gate, phase, round: 1, ts });

// ---------- K2: a clean repository ----------
const r1 = mkRepo('clean', ['p1', 'p2']);
const s0 = state(r1, 'p1');
eq('K2 nothing on disk: ok, no prior request, egress, run or findings (flags ok/req/egress/run/here/elsewhere)', flags(s0), '100000');
check('K2b the state is frozen', Object.isFrozen(s0));

// ---------- K3: requested-* dirs (the request source) ----------
const w1 = S.write(r1, marker(r1, { phase: 'p1' }));
eq('K3 a request marker for this phase and gate: prior_request, not ok', flags(state(r1, 'p1')), '010000');
eq('K3b the same request does not touch another phase', flags(state(r1, 'p2')), '100000');
eq('K3c the request is a plan request: the design gate of the same phase is unaffected', flags(state(r1, 'p1', { gate: DESIGN, planSha: hex('9') })), '100000');
fs.rmSync(w1.dir, { recursive: true, force: true });
eq('K3d with the request dir deleted nothing remains (the dir IS the source)', flags(state(r1, 'p1')), '100000');
const forged = path.join(arts(r1), 'requested-1-aaaaaaaaaaaa'); fs.mkdirSync(forged, { recursive: true, mode: 0o700 });
eq('K3e a requested-* dir without a readable marker counts as a request (cannot be attributed: fail closed)', flags(state(r1, 'p2')), '010000');
fs.rmSync(forged, { recursive: true, force: true });
const other = mkRepo('other', ['p1']);
S.write(other, marker(other, { phase: 'p1' }));
eq('K3f a request of another repository does not count', flags(state(r1, 'p1')), '100000');

// ---------- K4: the egress chain ----------
const r2 = mkRepo('egr', ['p1', 'p2']);
egress(r2, 'p1', PLAN);
eq('K4 a legacy egress line (no request field) for this repo, phase and gate: prior_egress', flags(state(r2, 'p1')), '001000');
eq('K4b another phase: not affected', flags(state(r2, 'p2')), '100000');
eq('K4c the design gate: not affected by a plan line', flags(state(r2, 'p1', { gate: DESIGN, planSha: hex('9') })), '100000');
eq('K4d another repository: not affected', flags(state(r1, 'p1')), '100000');
egress(r2, 'p2', PLAN, { request: hex('d') });
eq('K4e an egress line that names a request counts too', flags(state(r2, 'p2')), '001000');

// ---------- K5: run dirs (the run record source) ----------
const r3 = mkRepo('runs', ['p1', 'p2']);
const sha3 = planShaOf(r3, 'p1');
runDir(r3, 'claudex-old-1', { 'result.json': record(hex('7'), 'APPROVED') });
eq('K5 a legacy run record of ANOTHER plan sha cannot be attributed to the phase: ignored', flags(state(r3, 'p1')), '100000');
runDir(r3, 'claudex-old-2', { 'result.json': record(sha3, 'APPROVED') });
eq('K5b a legacy run record of exactly this PLAN.md sha: prior_run', flags(state(r3, 'p1')), '000100');
const r4 = mkRepo('runs2', ['p1', 'p2']);
runDir(r4, 'claudex-link-1', { 'result.json': record(hex('7'), 'APPROVED'), 'a1-request.json': link(hex('d'), PLAN, 'p1', '2026-12-08T11:00:00.000Z') });
eq('K5c a run dir whose request link names this phase and gate: prior_run, whatever its sha', flags(state(r4, 'p1')), '000100');
eq('K5d the same run dir does not count for another phase', flags(state(r4, 'p2')), '100000');
const r5 = mkRepo('runs3', ['p1']);
runDir(r5, 'claudex-unavailable-1', { 'a1-unavailable.json': { version: 1, codex_unavailable: true, gate: PLAN, plan_sha256: planShaOf(r5, 'p1') } });
eq('K5e a codex_unavailable marker for this sha is a run record too', flags(state(r5, 'p1')), '000100');
const r6 = mkRepo('runs4', ['p1']);
runDir(r6, 'declined-1', { 'a1-declined.json': { kind: 'owner_declined', gate: PLAN, plan_sha256: planShaOf(r6, 'p1') } });
eq('K5f an owner decline is not a Codex run: it never blocks the not-requested branch', flags(state(r6, 'p1')), '100000');

// ---------- K6: index rows (pointers; they can only make the state stricter) ----------
const r7 = mkRepo('idx', ['p1']);
const idx = path.join(r7, '.a1', 'phases', 'p1', 'xreview', 'index.json'); fs.mkdirSync(path.dirname(idx), { recursive: true });
const rows = (list) => fs.writeFileSync(idx, `${JSON.stringify(list)}\n`);
const sha7 = planShaOf(r7, 'p1');
rows([{ gate: PLAN, verdict: 'pass', plan_sha256: hex('7'), round: 1, result_path: '/nowhere/result.json' }]);
eq('K6 a pass row of this gate (any sha) is evidence of a run: prior_run', flags(state(r7, 'p1')), '000100');
rows([{ gate: DESIGN, verdict: 'pass', plan_sha256: hex('7'), round: 1 }]);
eq('K6b a row of the other gate is not', flags(state(r7, 'p1')), '100000');
rows([{ gate: PLAN, waived: true, plan_sha256: sha7, reason: 'x', by: 'y' }]);
eq('K6c a waiver mirror row is no run', flags(state(r7, 'p1')), '100000');
rows([{ gate: PLAN, verdict: 'fail-with-findings', plan_sha256: sha7, round: 1, result_path: '/nowhere/result.json' }]);
eq('K6d a fail-with-findings row at the current sha: open findings here (and a run)', flags(state(r7, 'p1')), '000110');
rows([{ gate: PLAN, verdict: 'fail-with-findings', plan_sha256: hex('7'), round: 1, result_path: '/nowhere/result.json' }]);
eq('K6e a fail-with-findings row of an older sha: a run, but not open here', flags(state(r7, 'p1')), '000100');
fs.writeFileSync(idx, '{ not json');
eq('K6f an unreadable index adds nothing (the owner-home sources decide)', flags(state(r7, 'p1')), '100000');

// ---------- K7: open findings elsewhere in the phase ----------
const r8 = mkRepo('else', ['p1', 'p2']);
const aud = (c) => hex(c);
const designReq = (o) => marker(r8, { gate: DESIGN, plan_sha256: undefined, doc: 'docs/adr/a.md', doc_body_sha256: hex('e'), phase: 'p1', ...o });
const wd = S.write(r8, designReq({ audit: aud('1') }));
const revise = (name, req, ts, verdict) => runDir(r8, name, { 'result.json': record(hex('e'), verdict || 'REVISE'), 'a1-request.json': link(req, DESIGN, 'p1', ts) });
revise('claudex-d1', aud('1'), '2026-12-08T11:00:00.000Z');
const e1 = state(r8, 'p1');
eq('K7 an open REVISE of a design request: the plan gate has open_findings_elsewhere_in_phase (and it is no request of the plan gate)', flags(e1), '100001');
eq('K7b it is a different phase for p2: false', flags(state(r8, 'p2')), '100000');
eq('K7c asked for the design gate and exactly that target the same request is HERE (request, run, open findings), not elsewhere', flags(state(r8, 'p1', { gate: DESIGN, planSha: hex('e') })), '010110');
revise('claudex-d2', aud('1'), '2026-12-08T12:00:00.000Z', 'APPROVED');
eq('K7d a later pass of the same request closes the finding: false', flags(state(r8, 'p1')), '100000');
fs.rmSync(path.join(arts(r8), 'claudex-d2'), { recursive: true, force: true });
eq('K7e with the pass gone the finding is open again (newest result decides)', flags(state(r8, 'p1')), '100001');
S.write(r8, designReq({ audit: aud('2'), tool_use_id: 'toolu_2' }));
revise('claudex-d3', aud('2'), '2026-12-08T13:00:00.000Z', 'APPROVED');
eq('K7f a later pass of ANOTHER request for the same gate and target closes it too', flags(state(r8, 'p1')), '100000');
S.write(r8, marker(r8, { audit: aud('3'), tool_use_id: 'toolu_3', plan_sha256: hex('f') }));
runDir(r8, 'claudex-p1', { 'result.json': record(hex('f'), 'REVISE'), 'a1-request.json': link(aud('3'), PLAN, 'p1', '2026-12-08T14:00:00.000Z') });
eq('K7g a plan request at ANOTHER target hash with an open REVISE: a prior request and run of the plan gate, and elsewhere (the accepting target differs)', flags(state(r8, 'p1')), '010101');
eq('K7h asked for exactly that target the REVISE is HERE; the design finding is closed by the later pass', flags(state(r8, 'p1', { planSha: hex('f') })), '010110');
fs.rmSync(wd.dir, { recursive: true, force: true });
check('K7i results are read from run dirs linked to a request, never from index rows (no index exists here)', !fs.existsSync(path.join(r8, '.a1', 'phases', 'p1', 'xreview')));
eq('K7j with the design request dir deleted, its finding no longer counts as elsewhere', flags(state(r8, 'p1', { planSha: hex('f') })), '010110');
// ---------- K9: the owner waiver store ----------
const r9 = mkRepo('waiv', ['p1', 'p2']);
const storeDir = path.join(os.homedir(), '.a1-xprov'); fs.mkdirSync(storeDir, { recursive: true, mode: 0o700 });
const writeStore = (waivers) => fs.writeFileSync(path.join(storeDir, 'waivers.json'), `${JSON.stringify({ version: 1, waivers })}\n`, { mode: 0o600 });
const waiver = (p, g) => ({ repo: C.commonDirOf(r9), phase: p, gate: g, plan_sha256: hex('3'), wave: null, lane: null, head: null, base: null, reason: 'fixture', by: 'fixture', ts: '2026-10-03T00:00:00.000Z' });
writeStore([waiver('p1', PLAN)]);
eq('K9 a store waiver for this repo, phase and gate (any sha) is prior evidence', flags(state(r9, 'p1')), '000100');
eq('K9b a waiver of another phase is not', flags(state(r9, 'p2')), '100000');
fs.writeFileSync(path.join(storeDir, 'waivers.json'), '{ not json', { mode: 0o600 });
eq('K9c an unusable waiver store cannot be judged: held (fail closed)', flags(state(r9, 'p2')), '000100');
fs.rmSync(path.join(storeDir, 'waivers.json'));
eq('K9d no waiver store at all: nothing held', flags(state(r9, 'p1')), '100000');
const bad = K.notRequestedState({ root: r8, repoKey: null, phase: 'p1', gate: PLAN, planSha: hex('1') });
eq('K8 no repository key: not ok (fail closed)', bad.ok, false);
done();
