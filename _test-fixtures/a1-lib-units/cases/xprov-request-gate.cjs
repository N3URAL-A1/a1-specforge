'use strict';

// xprov-request-gate.cjs — the request lookup of the two Codex gates and the refusal states (spec 038 Wave 4, FR-001, FR-002, FR-009, FR-010).
// HOME is the suite's temp home; the owner-home module of the tree copy is the fixture resolver. Expectations are literals.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { check, eq, done } = require('../lib.cjs');

const lib = process.argv[2];
const G = require(path.join(lib, 'xprov-request-gate.cjs'));
const S = require(path.join(lib, 'xprov-request-store.cjs'));
const C = require(path.join(lib, 'xprov-common.cjs'));
if (!process.argv[3] || !os.homedir().startsWith(process.argv[3])) { check('G0 HOME is the suite temp home', false, os.homedir()); done(); process.exit(1); }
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
fs.rmSync(path.join(other, '.git'), { recursive: true, force: true });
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
fs.rmSync(dir, { recursive: true, force: true });
eq('G12 with the request dir deleted nothing is found', G.findRequest(planCtx), null);

// refusals: a repository without permit
const ref = G.requestRefusal(root);
eq('G13 no permit: external_review_not_permitted', ref && ref.reason, 'external_review_not_permitted');
eq('G14 not a git repository: refused', G.requestRefusal(path.join(os.homedir(), 'nogit')) && G.requestRefusal(path.join(os.homedir(), 'nogit')).reason, 'external_review_not_permitted');
const nr = G.notRequested({ gate: 'plan-review-xprov', round: 1 }, root);
eq('G15 notRequested: not_applicable, codex_not_requested, step request-check', [nr.verdict, nr.reason, nr.step], ['not_applicable', 'codex_not_requested', 'request-check']);
check('G16 notRequested is frozen and keeps the gate base', Object.isFrozen(nr) && nr.gate === 'plan-review-xprov' && nr.round === 1);
done();
