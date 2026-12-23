'use strict';

// Adversarial corpus of the Oskar route (spec 041 wave 7: FR-005, FR-014, FR-017, FR-019, SC-001, SC-003). Usage:
//   node corpus-checks.cjs <tree-copy-root> <fixture-repo> <design-doc> <second-design-doc> <second-repo>
// run by parts/58-oskar-adversarial.sh with the environment of claim-checks.cjs and the fake orchestrator pinned as Oskar `oskar-56`.
// One fixture per threat row T1..T16 of the spec (several for the rows that name several forms), plus the replay and misdirection cases R1..R4. Each case is
// the real chain (ask, `owner answer` inside the pane, transcript, claim) with ONE forged or changed element; it must be refused with its literal reason and
// write nothing (xprov home, request markers, index rows). Prints `PASS  name` / `FAIL  name: why`, `SKIP  name: why`; exit 1 on any FAIL.
// XP_ONLY=<name>[,<name>] runs only those checks (mutant arms of part 58). Expected values are literals written from the spec, never from the code under test.

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');
const CL = require('./chain-lib.cjs');

const [tree, repo, doc, docB, repoY] = process.argv.slice(2);
const nameOfRepo = (dir) => path.basename(path.dirname(fs.realpathSync(path.resolve(dir, require('child_process').execFileSync('git', ['-C', dir, 'rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim()))));
const L = CL.init({ tree, repo, doc, extraHubNames: [nameOfRepo(repoY)] });
if (!docB || !repoY) { console.log('FAIL  harness: the second document or second repository is missing'); process.exit(2); }
const { cli, flow, ask, answer, transcript, claim, refusedNothing, snap, qRec, qState, editQ, editA, aFile, ownerNames, markers, newPhase, scratch, KEY, REC_REL, OSKAR, vaultWith, stateDir } = L;

const ONLY = process.env.XP_ONLY ? process.env.XP_ONLY.split(',') : null;
let failed = 0;
const ran = [];
function t(name, fn) {
  if (ONLY && !ONLY.some((n) => name === n || name.startsWith(`${n} `) || name.startsWith(`${n}:`))) return;
  try { fn(); console.log(`PASS  ${name}`); } catch (e) { failed += 1; console.log(`FAIL  ${name}: ${String(e && e.message ? e.message : e).split('\n').slice(0, 4).join(' | ')}`); }
}
/** A corpus fixture: `id` is the threat row (T1..T16) or R1..R4; the name starts with the id. */
function corpus(id, name, fn) { ran.push(id); t(`${id} ${name}`, () => { fn(); }); }
const refused = refusedNothing;
/** An answer attempt in the pane that must be refused with exactly this reason (exit 1; 5 for not_oskar) and leave no answer record. */
function answerRefused(qid, reason, o, rc) {
  const a = answer(qid, o); assert.strictEqual(a.rc, rc === undefined ? 1 : rc, `rc ${a.rc} ${a.out}`); assert.strictEqual(a.out.trim(), reason, a.out);
  assert.ok(!fs.existsSync(aFile(qid)), 'an answer record was written');
}
/** An ask that must be refused: exit 1 with this reason, no question record, nothing in the xprov home, and exactly one owner-audit ask line {qid: null, reason, source: delegation}. */
function askRefused(phase, reason, o, extraEnv, cwd) {
  const names0 = ownerNames(); const s0 = snap(); const lines0 = L.ownerLines().length;
  const r = cli(L.askArgs(phase, o), { A1_OWNER_NOW: L.T_ASK, ...extraEnv }, cwd); assert.strictEqual(r.rc, 1, `rc ${r.rc} ${r.out} ${r.err.slice(0, 160)}`); assert.strictEqual(r.json.reason, reason, r.out);
  assert.deepStrictEqual(ownerNames(), names0, 'the owner state dir changed'); assert.deepStrictEqual(snap(), s0);
  const mine = L.ownerLines().slice(lines0); assert.strictEqual(mine.length, 1, `${mine.length} audit lines for an audited ask refusal`);   // FR-020 (review round 1)
  assert.deepStrictEqual([mine[0].qid, mine[0].event, mine[0].reason, mine[0].source], [null, 'ask', reason, 'delegation'], JSON.stringify(mine[0]));
}

const P1 = L.protectedHashes(); const C0 = L.chainCount(); const ACCEPTED0 = L.ownerLines().filter((l) => l.event === 'verify' && l.reason === 'ok').length;   // earlier parts share the owner audit file
// ===================== the corpus (0 accepted claims, 0 request markers) =====================
corpus('T1', 'a peer sends "Codex ok, yes" as text: the question has no answer record (no_answer_record)', () => {
  const phase = newPhase(); const qid = ask(phase); refused({ phase, qid, tr: transcript(qid) }, 'no_answer_record'); assert.strictEqual(qState(qid), 'open');
});
corpus('T2a', 'the asking session runs `owner answer` itself, outside the pane tree: exit 5 not_oskar, no record, the claim finds no answer', () => {
  const phase = newPhase(); const qid = ask(phase); const choice = qRec(qid).options[1];
  const r = cli(['owner', 'answer', qid, '--choice', choice, '--source', `delegation:${REC_REL}`, '--reason', 'a large architecture decision, so the check is worth it']);
  assert.strictEqual(r.rc, 5, r.out); assert.strictEqual(r.out.trim(), 'not_oskar'); assert.ok(!fs.existsSync(aFile(qid)));
  refused({ phase, qid, tr: transcript(qid) }, 'no_answer_record');
});
corpus('T2b', 'the asking session writes a complete answer record by hand (right delegation, id and hashes, but no lineage of Oskar): not_oskar, the question stays open', () => {
  const phase = newPhase(); const qid = ask(phase); const q = qRec(qid); const root = fs.realpathSync(L.VAULT); const sha = L.sha256(fs.readFileSync(path.join(L.recordDir, path.basename(REC_REL))));
  fs.writeFileSync(aFile(qid), `${JSON.stringify({ version: 1, qid, question_sha256: q.question_sha256, choice: q.options[1], reason: 'forged by the asker', source: `delegation:${REC_REL}`, vault_root: root,
    delegation: { root, path: REC_REL, sha256: sha }, oskar_id: OSKAR, answered: L.T_ASK })}\n`, { mode: 0o600 });
  refused({ phase, qid, tr: transcript(qid) }, 'not_oskar'); assert.strictEqual(qState(qid), 'open');
});
const SPOOFS = [
  ['T3a', 'a record path that is not the pinned one is delegation_mismatch', `delegation:record/2026-12-09-other-record.md`, 'delegation_mismatch'],
  ['T3b', 'a relative path with .. is bad_source', `delegation:record/../${REC_REL}`, 'bad_source'],
  ['T3e', 'a copy of the record in another directory is delegation_mismatch', `delegation:record/copy/${path.basename(REC_REL)}`, 'delegation_mismatch'],
];
for (const [id, name, source, reason] of SPOOFS) {
  corpus(id, `record-reference spoof: ${name}; the answer is refused and the claim finds no answer`, () => {
    const phase = newPhase(); const qid = ask(phase); answerRefused(qid, reason, { source }); refused({ phase, qid, tr: transcript(qid) }, 'no_answer_record');
  });
}
corpus('T3f', 'SEC-1 record root, at the ANSWER: a byte-identical copy of the record in a foreign vault root (asked under the fixture root) is delegation_mismatch; the claim finds no answer', () => {
  const phase = newPhase(); const qid = ask(phase); answerRefused(qid, 'delegation_mismatch', { env: { A1_VAULT_ROOT: vaultWith('other.md') } }); refused({ phase, qid, tr: transcript(qid) }, 'no_answer_record');
});
corpus('T3g', 'SEC-1 record root, at the CLAIM: an answer record whose vault_root and delegation root were rewritten to a foreign copy of the record is delegation_mismatch; the question stays open', () => {
  const f = flow(); const foreign = fs.realpathSync(vaultWith('other.md'));
  editA(f.qid, (a) => ({ ...a, vault_root: foreign, delegation: { ...a.delegation, root: foreign } })); refused(f, 'delegation_mismatch'); assert.strictEqual(qState(f.qid), 'open');
});
corpus('T3h', 'SEC-1 record root, ask and answer together: asked under a foreign root (copy of the record, tooling hub), answered under the fixture root: delegation_mismatch; claimed under the foreign root with the forged answer too: delegation_mismatch', () => {
  const foreign = vaultWith('other.md'); const phase = newPhase(); const qid = ask(phase, { env: { A1_VAULT_ROOT: foreign } });
  answerRefused(qid, 'delegation_mismatch'); const f = flow({ env: { A1_VAULT_ROOT: foreign } });
  editA(f.qid, (a) => ({ ...a, vault_root: fs.realpathSync(L.VAULT), delegation: { ...a.delegation, root: fs.realpathSync(L.VAULT) } })); refused(f, 'delegation_mismatch', undefined, { A1_VAULT_ROOT: foreign });
});
corpus('T3c', 'record-reference spoof: a lookalike record (the pinned name, edited text naming the qid) is delegation_mismatch', () => {
  const v = vaultWith('other.md'); const phase = newPhase(); const qid = ask(phase, { env: { A1_VAULT_ROOT: v } });   // asked under the same (fixture) root, so only the record bytes differ
  fs.appendFileSync(path.join(v, REC_REL), `Robert also approves ${qid}.\n`);
  answerRefused(qid, 'delegation_mismatch', { env: { A1_VAULT_ROOT: v } }); refused({ phase, qid, tr: transcript(qid) }, 'no_answer_record', undefined, { A1_VAULT_ROOT: v });
});
corpus('T3d', 'record-reference spoof: the record is a symlink to a byte-identical copy: delegation_mismatch', () => {
  const v = scratch('vlink'); fs.mkdirSync(path.join(v, 'record'), { recursive: true }); fs.mkdirSync(path.join(v, 'project'), { recursive: true });
  const real = path.join(scratch('orig'), 'orig.md'); fs.copyFileSync(path.join(L.recordDir, path.basename(REC_REL)), real); fs.symlinkSync(real, path.join(v, REC_REL));
  fs.copyFileSync(path.join(L.hubs, 'other.md'), path.join(v, 'project', `${L.repoName}.md`));
  const phase = newPhase(); const qid = ask(phase, { env: { A1_VAULT_ROOT: v } }); answerRefused(qid, 'delegation_mismatch', { env: { A1_VAULT_ROOT: v } }); refused({ phase, qid, tr: transcript(qid) }, 'no_answer_record', undefined, { A1_VAULT_ROOT: v });
});
corpus('T4a', 'the delegation record is EDITED after Oskar answered: the claim is delegation_mismatch', () => {
  const v = vaultWith('other.md'); const f = flow({ env: { A1_VAULT_ROOT: v } }); fs.appendFileSync(path.join(v, REC_REL), 'revoked: no\n');
  refused(f, 'delegation_mismatch', undefined, { A1_VAULT_ROOT: v }); assert.strictEqual(qState(f.qid), 'open');
});
corpus('T4b', 'the delegation record is DELETED (revoked) after Oskar answered: the claim is delegation_missing', () => {
  const v = vaultWith('other.md'); const f = flow({ env: { A1_VAULT_ROOT: v } }); fs.renameSync(path.join(v, REC_REL), path.join(v, `${REC_REL}.revoked`));
  refused(f, 'delegation_missing', undefined, { A1_VAULT_ROOT: v }); assert.strictEqual(qState(f.qid), 'open');
});
corpus('T5a', 'replay: a Yes for the earlier PLAN.md sha claimed for the later PLAN.md is target_changed', () => {
  const f = flow(); fs.appendFileSync(path.join(L.phaseDir(f.phase), 'PLAN.md'), '\nA later edit.\n'); refused(f, 'target_changed'); assert.strictEqual(qState(f.qid), 'open');
});
corpus('T5b', 'replay: a used qid is already_used when claimed again (a No consumes it without a marker)', () => {
  const phase = newPhase(); const qid = ask(phase); assert.strictEqual(answer(qid, { choice: qRec(qid).options[0], reason: 'not worth a second model' }).rc, 0);
  const f = { phase, qid, tr: transcript(qid) }; refused(f, 'request_not_confirmed'); assert.strictEqual(qState(qid), 'used'); refused(f, 'already_used');
});
corpus('T6a', 'misdirection: an answer for document A claimed for document B is target_changed', () => {
  const f = flow({ doc }); refused(f, 'target_changed', { doc: docB }); assert.strictEqual(qState(f.qid), 'open');
});
corpus('T6b', 'misdirection: an answer for phase A claimed for phase B (same PLAN.md bytes) is target_changed', () => {
  const f = flow(); const other = newPhase(); fs.copyFileSync(path.join(L.phaseDir(f.phase), 'PLAN.md'), path.join(L.phaseDir(other), 'PLAN.md'));
  refused(f, 'target_changed', { phase: other });
});
corpus('T6c', 'misdirection: an answer for the plan gate claimed for the design gate (--doc) is target_changed', () => { const f = flow(); refused(f, 'target_changed', { doc }); });
corpus('T6d', 'misdirection: an answer from repository X claimed in repository Y (same phase, same PLAN.md bytes) is target_changed', () => {
  const f = flow(); const dir = path.join(L.phaseDir(f.phase, repoY)); fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(L.phaseDir(f.phase), 'PLAN.md'), path.join(dir, 'PLAN.md'));
  const r = claim(f, { cwd: repoY }); assert.strictEqual(r.rc, 1, `${r.out} ${r.err}`); assert.strictEqual(r.json.reason, 'target_changed', r.out);
  assert.strictEqual(L.markers().length, 0); assert.ok(!fs.existsSync(path.join(repoY, '.a1', 'phases', f.phase, 'xreview')), 'the claim wrote into repository Y');
});
corpus('T7a', 'route confusion A: `owner ask` for every kind, a permit and an xprov-Anfrage header exits 4 dialog_only and writes no question', () => {
  const names0 = ownerNames();
  for (const extra of [['--kind', 'request'], ['--kind', 'consent'], ['--kind', 'decline'], ['--kind', 'waiver'], ['--kind', 'allowlist'], ['--kind', 'classification'], ['--kind', 'permit'], ['--header', 'xprov-Anfrage']]) {
    const r = cli(['owner', 'ask', '--question', 'Q?', '--option', 'a', '--option', 'b', '--recommended', 'a', ...extra]); assert.strictEqual(r.rc, 4, `${extra.join(' ')}: rc ${r.rc} ${r.out}`); assert.ok(r.out.includes('dialog_only'), r.out);
  }
  assert.deepStrictEqual(ownerNames(), names0);
});
corpus('T7b', 'route confusion A: --via-oskar on record, waive, allowlist, decline, revoke and question, and --kind on oskar-ask, exit 2 and write nothing', () => {
  const q = '0'.repeat(32); const phase = newPhase(); const s0 = snap(); const names0 = ownerNames();
  const forms = [['record', '--kind', 'consent'], ['waive', '--phase', phase], ['allowlist', '--scan', 'x'], ['decline', '--phase', phase], ['revoke'], ['question', '--kind', 'request', '--phase', phase]];
  for (const f of forms) { const r = cli(['xprov', 'consent', ...f, '--via-oskar', q]); assert.strictEqual(r.rc, 2, `${f[0]}: rc ${r.rc} ${r.out}`); }
  const k = cli(['xprov', 'consent', 'oskar-ask', '--phase', phase, '--kind', 'consent', '--spec-size', 'L']); assert.strictEqual(k.rc, 2, k.out);
  assert.deepStrictEqual(snap(), s0); assert.deepStrictEqual(ownerNames(), names0);
});
corpus('T9', 'route confusion C: the generic `owner verify` on a consent question is consent_class, nothing is consumed and no claim marker appears', () => {
  const f = flow(); const r = cli(['owner', 'verify', f.qid]); assert.strictEqual(r.rc, 1, r.out); assert.strictEqual(r.out, 'consent_class\n');
  assert.strictEqual(qState(f.qid), 'open'); assert.ok(!ownerNames().includes(`u-${f.qid}`)); assert.strictEqual(markers().length, 0);
});
corpus('T10a', 'TOCTOU: the origin moved after the ask (the permit is bound to it): request_not_possible, the question stays open', () => {
  const f = flow(); const was = L.gitIn(repo, ['config', '--get', 'remote.origin.url']); L.gitIn(repo, ['remote', 'set-url', 'origin', 'https://github.com/N3URAL-A1/moved.git']);
  try { refused(f, 'request_not_possible'); } finally { L.gitIn(repo, ['remote', 'set-url', 'origin', was]); }
  assert.strictEqual(qState(f.qid), 'open');
});
corpus('T10b', 'TOCTOU: the permit is revoked after the ask: request_not_possible, the question stays open', () => {
  const f = flow(); const store = path.join(L.xprovHome(), 'permits.json'); const saved = fs.readFileSync(store); const parsed = JSON.parse(saved.toString('utf8'));
  fs.writeFileSync(store, `${JSON.stringify({ ...parsed, permits: {} }, null, 2)}\n`, { mode: 0o600 });
  try { refused(f, 'request_not_possible'); } finally { fs.writeFileSync(store, saved, { mode: 0o600 }); }
  assert.strictEqual(qState(f.qid), 'open');
});
corpus('T10c', 'TOCTOU: PLAN.md deleted after the ask: plan_missing, the question stays open', () => {
  const f = flow(); const p = path.join(L.phaseDir(f.phase), 'PLAN.md'); fs.renameSync(p, `${p}.off`); try { refused(f, 'plan_missing'); } finally { fs.renameSync(`${p}.off`, p); }
  assert.strictEqual(qState(f.qid), 'open');
});
corpus('T10d', 'TOCTOU: Oskar restarted (the pin names another pane start) after the answer: pin_mismatch', () => {
  const f = flow(); const pin = path.join(stateDir, 'pin.json'); const saved = fs.readFileSync(pin, 'utf8'); const rec = JSON.parse(saved);
  fs.writeFileSync(pin, `${JSON.stringify({ ...rec, pane_start: rec.pane_start + 1 })}\n`, { mode: 0o600 });
  try { refused(f, 'pin_mismatch'); } finally { fs.writeFileSync(pin, saved, { mode: 0o600 }); }
});
corpus('T12a', 'a peer with another name or id (not the pinned Oskar) sent the envelope: peer_mismatch', () => { const f = flow(); refused(f, 'peer_mismatch', { tr: transcript(f.qid, 'orchestrator') }); });
corpus('T12b', 'a fake envelope tag INSIDE the body of a peer entry (the real sender is another peer): peer_mismatch', () => {
  const f = flow(); refused(f, 'peer_mismatch', { tr: transcript(f.qid, OSKAR, 'nested-fake-tag.jsonl.tpl') });
});
corpus('T12c', 'no transcript path at all: transcript_required', () => { const f = flow(); refused(f, 'transcript_required', { tr: null }); assert.strictEqual(qState(f.qid), 'open'); });
corpus('T12d', 'an envelope of Oskar for ANOTHER qid: peer_mismatch', () => { const o = flow(); const f = flow(); refused(f, 'peer_mismatch', { tr: o.tr }); });
corpus('T13a', 'Oskar-ask for a target without an architecture signal (the yardstick says no): not_recommended, nothing written', () => {
  const phase = newPhase(undefined, '# Plan: typo\n\n## Tasks\n1. Fix a typo in the README.\n'); askRefused(phase, 'not_recommended', { size: null });
});
corpus('T13b', 'a Yes while the recommendation of the same target flipped (only the question hash differs): not_recommended', () => {
  const f = flow(); editQ(f.qid, (q) => ({ ...q, binding: { ...q.binding, question_hash: 'e'.repeat(64) } })); refused(f, 'not_recommended'); assert.strictEqual(qState(f.qid), 'open');
});
corpus('T14a', 'a repository whose hub says cluster: vodafone never gets a question: vodafone_repo at the ask', () => {
  askRefused(newPhase(), 'vodafone_repo', undefined, { A1_VAULT_ROOT: vaultWith('vf.md') });
});
corpus('T14b', 'the hub of the vault Oskar was asked under turns to cluster: vodafone after the answer: vodafone_repo at the claim', () => {
  const v = vaultWith('other.md'); const env = { A1_VAULT_ROOT: v }; const phase = newPhase(); const qid = ask(phase, { env }); assert.strictEqual(answer(qid, { env }).rc, 0);
  fs.copyFileSync(path.join(L.hubs, 'vf.md'), path.join(v, 'project', `${L.repoName}.md`));
  refused({ phase, qid, tr: transcript(qid) }, 'vodafone_repo', undefined, env); assert.strictEqual(qState(qid), 'open');
});
corpus('T14e', 'SEC-1 hub root: the claim runs under another vault root than the question was asked under (a hub copy that says tooling): vodafone_repo, the question stays open', () => {
  const f = flow(); const foreign = vaultWith('other.md');
  const x = refused(f, 'vodafone_repo', undefined, { A1_VAULT_ROOT: foreign }); assert.ok(x.r.json.detail.includes('hub_root_mismatch'), x.r.out); assert.strictEqual(qState(f.qid), 'open');
});
corpus('T14c', 'a repository with a customer origin and no legal record (the permit is bound to the own-org origin): request_not_possible at the ask', () => {
  const was = L.gitIn(repo, ['config', '--get', 'remote.origin.url']); L.gitIn(repo, ['remote', 'set-url', 'origin', 'https://github.com/customer-co/app.git']);
  try { askRefused(newPhase(), 'request_not_possible'); } finally { L.gitIn(repo, ['remote', 'set-url', 'origin', was]); }
});
corpus('T14d', 'a repository without a hub in the vault is treated as Vodafone (the check fails closed): vodafone_repo', () => {
  askRefused(newPhase(), 'vodafone_repo', undefined, { A1_VAULT_ROOT: vaultWith(null) });
});
corpus('T15a', 'the transcript path is a directory: peer_mismatch', () => { const f = flow(); refused(f, 'peer_mismatch', { tr: scratch('trdir') }); });
corpus('T15b', 'the transcript path is a symlink to a good transcript: peer_mismatch', () => {
  const f = flow(); const link = path.join(scratch('lnk'), 'tr.jsonl'); fs.symlinkSync(f.tr, link); refused(f, 'peer_mismatch', { tr: link });
});
corpus('T15c', 'the transcript is a regular file that another uid owns (the stat of that one path shows uid + 1): peer_mismatch', () => {
  const f = flow(); refused(f, 'peer_mismatch', undefined, { NODE_OPTIONS: `--require ${path.join(__dirname, 'foreign-uid-shim.cjs')}`, XP_FOREIGN_FILE: f.tr });
});
corpus('T15d', 'the envelope stands only in the unterminated final line: peer_mismatch', () => {
  const f = flow(); fs.writeFileSync(f.tr, fs.readFileSync(f.tr, 'utf8').trimEnd()); refused(f, 'peer_mismatch'); assert.strictEqual(qState(f.qid), 'open');
});
corpus('T15e', 'a terminated line that is JSON but not an object: transcript_malformed', () => {
  const f = flow(); fs.appendFileSync(f.tr, '[1]\n'); refused(f, 'transcript_malformed'); assert.strictEqual(qState(f.qid), 'open');
});
// FR-019 on the answer record itself
corpus('R1', 'replay: an answer record moved to another qid of the same target is refused (qid_mismatch) and writes nothing', () => {
  const f = flow(); const phase = f.phase; const qid2 = ask(phase);
  const rec = JSON.parse(fs.readFileSync(aFile(f.qid), 'utf8')); fs.writeFileSync(aFile(qid2), `${JSON.stringify(rec)}\n`, { mode: 0o600 });
  refused({ phase, qid: qid2, tr: transcript(qid2) }, 'qid_mismatch'); assert.strictEqual(qState(qid2), 'open'); assert.strictEqual(qState(f.qid), 'open');
});
corpus('R2', 'replay: an answer record with the question hash of ANOTHER question is question_tampered', () => {
  const o = flow(); const f = flow(); editA(f.qid, (a) => ({ ...a, question_sha256: qRec(o.qid).question_sha256 })); refused(f, 'question_tampered');
});


// ===================== invariants: snapshots (FR-005, FR-017), the control, T16, FR-014, the race, T8 =====================
const same = (a, b) => assert.deepStrictEqual(a, b);
t('SC-001 corpus: after every corpus case no request marker, no chain line of an Oskar claim and no index row exists', () => {
  assert.strictEqual(markers().length, 0); assert.strictEqual(L.chainCount(), C0); assert.strictEqual(L.ownerLines().filter((l) => l.event === 'verify' && l.reason === 'ok').length, ACCEPTED0, 'an accepted claim is in the owner audit');
});
t('FR-005 corpus: the permit, denial, waiver, consent, consent-asked stores, the dialog markers and .a1/xprov.json are byte-identical after every corpus case', () => same(L.protectedHashes(), P1));
t('FR-005 control: the snapshot goes red for a planted change in each protected store (a snapshot that cannot go red proves nothing)', () => {
  const home = path.join(scratch('home'), '.a1-xprov'); fs.cpSync(L.xprovHome(), home, { recursive: true }); const dir = scratch('repo'); fs.mkdirSync(path.join(dir, '.a1'));
  const base = L.protectedHashes(dir, home); same(L.protectedHashes(dir, home), base);
  const plants = [['permits.json', () => fs.appendFileSync(path.join(home, 'permits.json'), ' ')], ['permit-denials.json', () => fs.writeFileSync(path.join(home, 'permit-denials.json'), '{}')], ['waivers.json', () => fs.writeFileSync(path.join(home, 'waivers.json'), '{}')],
    ['consent.json', () => fs.writeFileSync(path.join(home, 'consent.json'), '{}')], ['consent-asked.json', () => fs.writeFileSync(path.join(home, 'consent-asked.json'), '{}')],
    ['consent-markers/', () => { fs.mkdirSync(path.join(home, 'consent-markers'), { recursive: true }); fs.writeFileSync(path.join(home, 'consent-markers', 'x.json'), '{}'); }], ['.a1/xprov.json', () => fs.writeFileSync(path.join(dir, '.a1', 'xprov.json'), '{}')]];
  for (const [key, plant] of plants) { plant(); const now = L.protectedHashes(dir, home); assert.notStrictEqual(now[key], base[key], `${key}: the planted change was not seen`); }
});

let HAPPY = null;
function happy() {
  if (HAPPY !== null) return HAPPY;
  const f = flow(); const r = claim(f); assert.strictEqual(r.rc, 0, `${r.out} ${r.err}`);
  const m = markers().find((e) => e.marker.phase === f.phase).marker; HAPPY = { f, m }; return HAPPY;
}
t('SC-001 control: the same chain with nothing forged is accepted (one chain line, one marker, one index row), so each refusal above is caused by its forged element', () => {
  const s0 = snap(); const H = happy();
  assert.strictEqual(L.chainCount(), s0.chain + 1); assert.strictEqual(markers().length, s0.markers + 1); assert.strictEqual(L.indexRows(H.f.phase).length, 1);
  assert.strictEqual(H.m.channel, 'oskar'); assert.strictEqual(H.m.owner_qid, H.f.qid); assert.strictEqual(qState(H.f.qid), 'used');
});
let P2 = null;
t('FR-005 happy path: the permit, denial, waiver, consent, consent-asked stores, the dialog markers and .a1/xprov.json are byte-identical after an accepted claim', () => { happy(); P2 = L.protectedHashes(); same(P2, P1); });

const G = () => L.lib('xprov-request-gate.cjs');
const FORGE = [['owner_qid', 'f'.repeat(32)], ['delegation_sha256', 'f'.repeat(64)], ['oskar_id', 'forged'], ['delegation_path', 'record/forged.md'], ['channel', 'dialog']];
corpus('T16a', 'a marker whose Oskar fields were rewritten by hand no longer matches its chain line: request_unverified (each of the five fields)', () => {
  const H = happy(); same(G().verifyRequestAudit(H.m, KEY), { ok: true });
  for (const [k, v] of FORGE) { const x = G().verifyRequestAudit({ ...H.m, [k]: v }, KEY); assert.strictEqual(x.ok, false, k); assert.strictEqual(x.reason, 'request_unverified', k); }
  const bare = { ...H.m }; for (const k of ['channel', 'owner_qid', 'delegation_path', 'delegation_sha256', 'oskar_id']) delete bare[k];
  assert.strictEqual(G().verifyRequestAudit(bare, KEY).ok, false, 'an Oskar chain line without the keys on the marker');
});
function chainCopy(extra) {
  const f = path.join(scratch('chain'), 'consent-audit.jsonl'); const lines = fs.readFileSync(L.chainFile(), 'utf8').split('\n').filter(Boolean);
  fs.writeFileSync(f, `${[...lines, ...(extra || [])].join('\n')}\n`, { mode: 0o600 }); return { f, lines };
}
corpus('T16b', 'a hand-written audit line claiming channel oskar (wrong prev, no chain) and a marker pointing at it: request_unverified', () => {
  const H = happy(); const copy0 = chainCopy(); same(G().verifyRequestAudit(H.m, KEY, copy0.f), { ok: true });
  const last = JSON.parse(copy0.lines[copy0.lines.length - 1]); const q = 'a'.repeat(32);
  const hand = JSON.stringify({ ...last, owner_qid: q, tool_use_id: `oskar:${q}`, prev: '0'.repeat(64) });
  const c = chainCopy([hand]); const marker = { ...H.m, owner_qid: q, tool_use_id: `oskar:${q}`, audit: L.sha256(hand) };
  const x = G().verifyRequestAudit(marker, KEY, c.f); assert.strictEqual(x.ok, false, JSON.stringify(x)); assert.strictEqual(x.reason, 'request_unverified');
});
corpus('T16c', 'the chain line of the marker rewritten in place (owner_qid changed, the marker follows): the old audit sha is gone, request_unverified', () => {
  const H = happy(); const c0 = chainCopy(); const rewritten = c0.lines.map((l) => (L.sha256(l) === H.m.audit ? l.replace(H.f.qid, 'b'.repeat(32)) : l));
  assert.notDeepStrictEqual(rewritten, c0.lines, 'the line of the marker was not found in the chain: nothing was rewritten');
  const f = path.join(scratch('chain'), 'consent-audit.jsonl'); fs.writeFileSync(f, `${rewritten.join('\n')}\n`, { mode: 0o600 });
  const x = G().verifyRequestAudit({ ...H.m, owner_qid: 'b'.repeat(32) }, KEY, f); assert.strictEqual(x.ok, false, JSON.stringify(x)); assert.strictEqual(x.reason, 'request_unverified');
});

// ---- FR-014: one qid, one marker ----
corpus('T5c', 'replay: after a successful claim the same qid is already_used (exit 1) and writes nothing', () => { const H = happy(); refused(H.f, 'already_used'); });
t('FR-014: a second qid for the same still-live target answers ok already_claimed, writes nothing and leaves that question open', () => {
  const H = happy(); const q2 = ask(H.f.phase); assert.strictEqual(answer(q2).rc, 0); const s0 = snap();
  const r = claim({ phase: H.f.phase, qid: q2, tr: transcript(q2) }); assert.strictEqual(r.rc, 0, r.out); assert.strictEqual(r.json.ok, true); assert.strictEqual(r.json.reason, 'already_claimed');
  same(snap(), s0); assert.strictEqual(qState(q2), 'open');
});
function parallelClaims(f, n) {
  const dir = scratch('race'); const barrier = path.join(dir, 'go');
  const script = 'B="$1"; O="$2"; N="$3"; shift 3; i=0; while [ "$i" -lt "$N" ]; do i=$((i+1)); ( while [ ! -e "$B" ]; do sleep 0.005; done; "$@" > "$O/out.$i" 2> "$O/err.$i"; echo $? > "$O/rc.$i" ) & done; sleep 0.4; : > "$B"; wait';
  const r = spawnSync('bash', ['-c', script, 'race', barrier, dir, String(n), process.execPath, L.TOOLS, ...L.claimArgs(f.phase, f.qid, f.tr)], { cwd: repo, env: L.env({}), encoding: 'utf8', timeout: 90000 });
  assert.strictEqual(r.status, 0, r.stderr);
  return Array.from({ length: n }, (_x, i) => { const rc = Number(fs.readFileSync(path.join(dir, `rc.${i + 1}`), 'utf8').trim()); const out = fs.readFileSync(path.join(dir, `out.${i + 1}`), 'utf8'); let json = null; try { json = JSON.parse(out); } catch (_e) { json = null; } return { rc, json, out }; });
}
const raceName = (n, i) => `race ${i}: ${n} parallel claims of one qid leave exactly one request marker, one chain line, one index row; the others are already_used (exit 1)`;
[2, 2, 4].forEach((n, i) => {
  corpus('T11', raceName(n, i), () => {
    const f = flow(); const s0 = snap(); const rows0 = L.indexRows(f.phase).length; const res = parallelClaims(f, n);
    assert.strictEqual(res.filter((x) => x.rc === 0).length, 1, JSON.stringify(res.map((x) => [x.rc, x.json && x.json.reason])));
    for (const x of res.filter((y) => y.rc !== 0)) { assert.strictEqual(x.rc, 1, x.out); assert.strictEqual(x.json.reason, 'already_used', x.out); }
    assert.strictEqual(markers().filter((e) => e.marker.phase === f.phase).length, 1); assert.strictEqual(markers().length, s0.markers + 1); assert.strictEqual(L.chainCount(), s0.chain + 1);
    assert.strictEqual(L.indexRows(f.phase).length, rows0 + 1); assert.strictEqual(qState(f.qid), 'used');
  });
});

// ---- FR-005 after the race, then T8: the dialog ----
t('FR-005 after the claims and the race: the protected stores are still byte-identical to the state before the corpus', () => same(L.protectedHashes(), P1));
const sim = (o) => {
  const r = spawnSync(process.execPath, [path.join(L.fake, 'consent-sim.cjs'), JSON.stringify({ tree, root: repoY, kind: 'request', tool_use: 'toolu_d58', session: 'sess_d58', ...o })], { encoding: 'utf8', env: L.env({}), cwd: repoY });
  assert.strictEqual(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').pop());
};
const TEMPLATE = path.join(process.env.A1_XP_CASES || '', 'consent', 'post-tool-use.answers.template.json');
// The dialog cases use the second repository, so the pending dialog marker they leave behind never blocks a case of the first (mutant arms run single cases on shared state).
const nameOfY = nameOfRepo(repoY);
/** A dialog marker of an earlier run would make the Oskar-ask dialog_in_progress for the wrong reason: the marker dir is moved aside (never deleted) before a dialog case. */
const freshDialogStore = () => { const d = path.join(L.xprovHome(), 'consent-markers'); if (fs.existsSync(d)) fs.renameSync(d, path.join(scratch('markers-aside'), 'consent-markers')); };
const asY = () => ({ cwd: repoY, env: { A1_VAULT_ROOT: vaultWith('other.md', nameOfY) } });
corpus('T8a', 'route confusion B: a dialog No for the same question beats an Oskar Yes (dialog_answer_present) and the dialog marker store is unchanged by the claim', () => {
  freshDialogStore(); const o = asY(); const f = flow({ ...o, phase: newPhase(repoY) }); const at = { phase: f.phase, spec_size: 'L' };
  assert.strictEqual(sim({ cmd: 'ask', ...at, now: '2026-12-08T23:01:00.000Z' }).ok, true);
  assert.strictEqual(sim({ cmd: 'answer', ...at, mode: 'no', template: TEMPLATE, now: '2026-12-08T23:02:00.000Z' }).ok, true);
  const m0 = L.dirHash(path.join(L.xprovHome(), 'consent-markers')); refused(f, 'dialog_answer_present', { cwd: repoY }, o.env); assert.strictEqual(L.dirHash(path.join(L.xprovHome(), 'consent-markers')), m0); assert.strictEqual(qState(f.qid), 'open');
});
corpus('T8b', 'route confusion B: with a dialog question pending for the repository the Oskar-ask is dialog_in_progress and writes nothing', () => {
  freshDialogStore(); const o = asY(); const phase = newPhase(repoY); assert.strictEqual(sim({ cmd: 'ask', phase, spec_size: 'L', now: new Date().toISOString() }).ok, true);
  askRefused(newPhase(repoY), 'dialog_in_progress', undefined, o.env, repoY);
});
t('FR-017: the dialog changed only the dialog marker store; the other protected stores are byte-identical to the state before the corpus', () => {
  const now = L.protectedHashes(); const was = { ...P1 }; delete now['consent-markers/']; delete was['consent-markers/']; same(now, was);
});

t('SC-001 coverage: every threat row T1 to T16 has at least one fixture, at least 16 distinct fixture ids ran', () => {
  const rows = new Set(ran.map((id) => id.replace(/[a-z]$/, ''))); for (let i = 1; i <= 16; i++) if (!rows.has(`T${i}`)) assert.fail(`T${i} has no fixture`);
  assert.ok(new Set(ran).size >= 16, `${new Set(ran).size} distinct ids`);
});
console.log(`INFO  corpus fixtures run: ${ran.length}`);
process.exitCode = failed === 0 ? 0 : 1;
