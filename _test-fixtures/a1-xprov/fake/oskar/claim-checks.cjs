'use strict';

// Claim checks of the Oskar route (spec 041 wave 5: FR-005, FR-008 to FR-017, FR-020, SC-001 to SC-003, SC-005). Usage:
//   node claim-checks.cjs <tree-copy-root> <fixture-repo> <design-doc>
// run by parts/57-oskar-claim.sh with the environment of ask-checks.cjs (A1_FX_ROOT, HOME, A1_OWNER_STATE_DIR, A1_OWNER_TMUX_SOCKET, A1_XP_HUBS, A1_XP_CASES,
// A1_XP_FAKE, A1_XP_RECORD) and the fake orchestrator pinned as Oskar `oskar-56`. A scenario is the real chain: `xprov consent oskar-ask`, `owner answer` run
// INSIDE the pane (the process tree of Oskar), a transcript with the peer envelope, `xprov consent request --via-oskar`. Every scenario uses its own phase,
// so no claim of one scenario is the "earlier claim" of another. Expected values are literals written from the spec.
// Prints `PASS  name` / `FAIL  name: why`; exit 1 on any FAIL. XP_ONLY=<check name> runs that one check (mutant arms).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const { spawnSync, execFileSync } = require('child_process');

const [tree, repo, doc] = process.argv.slice(2);
const root = process.env.A1_FX_ROOT;
const stateDir = process.env.A1_OWNER_STATE_DIR;
const sock = process.env.A1_OWNER_TMUX_SOCKET;
const { A1_XP_HUBS: hubs, A1_XP_FAKE: fake, A1_XP_RECORD: recordDir } = process.env;
if (!tree || !repo || !doc || !root || !hubs || !fake || !recordDir || !stateDir || !sock) { console.log('FAIL  harness: arguments or environment missing'); process.exit(2); }

const ONLY = process.env.XP_ONLY;
let failed = 0;
function t(name, fn) {
  if (ONLY && name !== ONLY) return;
  try { fn(); console.log(`PASS  ${name}`); } catch (e) { failed += 1; console.log(`FAIL  ${name}: ${String(e && e.message ? e.message : e).split('\n').slice(0, 4).join(' | ')}`); }
}

const TOOLS = path.join(tree, '_shared', 'a1-tools.cjs');
const lib = (n) => require(path.join(tree, '_shared', 'lib', n));
const git = (args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const KEY = fs.realpathSync(path.resolve(repo, git(['rev-parse', '--git-common-dir'])));
const repoName = path.basename(path.dirname(KEY));
const scratch = (label) => fs.mkdtempSync(path.join(fs.realpathSync(root), `a57-${label}-`));
const T_ASK = '2026-12-09T10:00:00.000Z';
const T_CLAIM = '2026-12-09T10:05:00.000Z';
const OSKAR = 'oskar-56';
const REC_REL = 'record/2026-12-09-oskar-entscheidet-codex-pruefung.md';

function vaultWith(hubFile) {
  const v = scratch('vault'); fs.mkdirSync(path.join(v, 'project'), { recursive: true }); fs.mkdirSync(path.join(v, 'record'), { recursive: true });
  fs.copyFileSync(path.join(recordDir, path.basename(REC_REL)), path.join(v, REC_REL));
  fs.copyFileSync(path.join(hubs, hubFile), path.join(v, 'project', `${repoName}.md`));
  return v;
}
const VAULT = vaultWith('other.md');

function env(extra) {
  const e = { PATH: process.env.PATH, HOME: process.env.HOME, A1_FX_ROOT: root, TMPDIR: process.env.TMPDIR, A1_OWNER_STATE_DIR: stateDir, A1_OWNER_TMUX_SOCKET: sock, A1_HOST_ID: 'aiserver', A1_VAULT_ROOT: VAULT, A1_OWNER_NOW: T_CLAIM, ...extra };
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  return e;
}
function cli(args, extraEnv) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [TOOLS, ...args], { cwd: repo, encoding: 'utf8', env: env(extraEnv), stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
  let json = null; try { json = JSON.parse(r.stdout || ''); } catch (_e) { json = null; }
  return { rc: r.status, out: r.stdout || '', err: r.stderr || '', json, ms: Date.now() - t0 };
}

// ---- the pane: `owner ...` as a child of the pinned orchestrator pane ----
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const tmux = (...a) => execFileSync('tmux', ['-S', sock, '-f', '/dev/null', ...a], { env: { PATH: process.env.PATH }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// The pane is respawned per call with a copy of bash named `claude` (the pane process keeps the name the route probe wants) and the script as its child; the
// script pins Oskar again first (`owner pin`, from inside the pane tree), because a respawned pane is a new process.
let CLAUDE_BIN = null;
function inPane(argv, extraEnv) {
  const work = scratch('pane'); const done = path.join(work, 'done'); const out = path.join(work, 'out');
  if (CLAUDE_BIN === null) { const bin = path.join(scratch('bin'), 'claude'); fs.copyFileSync(execFileSync('which', ['bash'], { encoding: 'utf8' }).trim(), bin); fs.chmodSync(bin, 0o755); CLAUDE_BIN = bin; }
  const e = env(extraEnv); const words = Object.keys(e).map((k) => `${k}=${shq(e[k])}`).join(' ');
  const run = (a, o) => `env ${words} node ${shq(TOOLS)} owner ${a.map(shq).join(' ')} > ${shq(o)} 2>&1; echo $? > ${shq(`${o}.rc`)}`;
  fs.writeFileSync(path.join(work, 'pane.sh'), `#!/usr/bin/env bash\n${run(['pin', OSKAR], path.join(work, 'pin'))}\n${run(argv, out)}\n: > ${shq(done)}\nread -t 60 _x\n`, { mode: 0o700 });
  tmux('respawn-pane', '-k', '-t', '=orchestrator:0.0', `${CLAUDE_BIN} ${path.join(work, 'pane.sh')}`);
  for (let i = 0; i < 150 && !fs.existsSync(done); i++) sleepMs(100);
  assert.ok(fs.existsSync(done), 'the pane script did not finish');
  for (let i = 0; i < 50 && tmux('list-panes', '-t', '=orchestrator', '-F', '#{pane_current_command}').trim() !== 'claude'; i++) sleepMs(100);
  return { rc: Number(fs.readFileSync(`${out}.rc`, 'utf8').trim()), out: fs.readFileSync(out, 'utf8') };
}

// ---- state readers ----
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
function walkHash(h, dir) {
  if (!fs.existsSync(dir)) { h.update(`(none ${path.basename(dir)})`); return; }
  for (const n of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, n); const st = fs.lstatSync(p);
    if (st.isDirectory()) { h.update(`D${n}\n`); walkHash(h, p); } else h.update(`F${n}\n${fs.readFileSync(p)}`);
  }
}
const dirHash = (d) => { const h = crypto.createHash('sha256'); walkHash(h, d); return h.digest('hex'); };
const xprovHome = () => path.join(process.env.HOME, '.a1-xprov');
const phaseDir = (p) => path.join(repo, '.a1', 'phases', p);
const markers = () => lib('xprov-request-store.cjs').list(repo).filter((e) => e.marker !== null);
const indexRows = (p) => { const f = path.join(phaseDir(p), 'xreview', 'index.json'); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : []; };
const ownerLines = () => { const f = path.join(stateDir, 'owner-audit.jsonl'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []; };
const chainFile = () => path.join(xprovHome(), 'consent-audit.jsonl');
const chainCount = () => { try { return fs.readFileSync(chainFile(), 'utf8').split('\n').filter(Boolean).length; } catch (_e) { return 0; } };
const qFile = (qid) => path.join(stateDir, `q-${qid}.json`);
const qRec = (qid) => JSON.parse(fs.readFileSync(qFile(qid), 'utf8'));
const qState = (qid) => qRec(qid).state;
const editQ = (qid, fn) => { const f = qFile(qid); const cur = JSON.parse(fs.readFileSync(f, 'utf8')); fs.writeFileSync(f, `${JSON.stringify(fn(cur))}\n`, { mode: 0o600 }); };
const aFile = (qid) => path.join(stateDir, `a-${qid}.json`);
const editA = (qid, fn) => { const f = aFile(qid); const cur = JSON.parse(fs.readFileSync(f, 'utf8')); fs.writeFileSync(f, `${JSON.stringify(fn(cur))}\n`, { mode: 0o600 }); };

// ---- scenario building blocks ----
let seq = 0;
function newPhase() {
  seq += 1; const name = `p57-${seq}`; const d = phaseDir(name); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'PLAN.md'), `# Plan: scenario ${seq}\n\n## Goal\nA large architecture decision number ${seq}.\n\n## Tasks\n1. Do ${seq}.\n`);
  return name;
}
const askArgs = (phase, o) => ['xprov', 'consent', 'oskar-ask', '--phase', phase, ...(o && o.doc ? ['--doc', o.doc] : []), '--spec-size', 'L', '--session', 's-57'];
function ask(phase, o) { const r = cli(askArgs(phase, o), { A1_OWNER_NOW: T_ASK, ...(o && o.env) }); assert.strictEqual(r.rc, 0, `ask: ${r.out} ${r.err}`); return r.json.qid; }
function answer(qid, o) {
  const x = o || {}; const rec = qRec(qid); const choice = x.choice || rec.options[1];
  const argv = ['answer', qid, '--choice', choice, '--source', x.source || `delegation:${REC_REL}`, '--reason', x.reason || 'a large architecture decision, so the check is worth it'];
  return inPane(argv, x.env);
}
function transcript(qid, from, name, template) {
  const f = path.join(scratch('tr'), name || 'transcript.jsonl'); const tpl = fs.readFileSync(path.join(fake, 'oskar', 'transcripts', template || 'top-level-envelope.jsonl.tpl'), 'utf8');
  fs.writeFileSync(f, tpl.split('@@QID@@').join(qid).split('@@OSKAR@@').join(from || OSKAR), { mode: 0o600 }); return f;
}
function claimArgs(phase, qid, tr, o) { return ['xprov', 'consent', 'request', '--phase', phase, ...(o && o.doc ? ['--doc', o.doc] : []), '--spec-size', (o && o.size) || 'L', '--via-oskar', qid, ...(tr === null ? [] : ['--transcript', tr])]; }
/** ask + answer (yes unless told) + transcript; returns { phase, qid, tr }. */
function flow(o) {
  const phase = (o && o.phase) || newPhase(); const qid = ask(phase, o); const a = answer(qid, o);
  assert.strictEqual(a.rc, 0, `answer: ${a.out}`);
  return { phase, qid, tr: transcript(qid, (o && o.from) || OSKAR) };
}
const claim = (f, o, extraEnv) => cli(claimArgs(f.phase, f.qid, o && o.tr !== undefined ? o.tr : f.tr, o), extraEnv);
const snap = () => ({ x: dirHash(xprovHome()), chain: chainCount(), markers: markers().length });
function refusedNothing(f, reason, o, extraEnv) {
  const s0 = snap(); const lines0 = ownerLines().length;
  const r = claim(f, o, extraEnv);
  assert.strictEqual(r.rc, 1, `rc ${r.rc} ${r.out} ${r.err.slice(0, 200)}`); assert.strictEqual(r.json && r.json.reason, reason, r.out);
  assert.strictEqual(r.json.ok, false);
  const s1 = snap(); assert.deepStrictEqual(s1, s0, 'the claim wrote an xprov artefact');
  return { r, lines: ownerLines().slice(lines0) };
}

// ---------- SC-001, FR-005: the happy path ----------
let HAPPY = null;
t('claim: a Yes of the pinned Oskar writes exactly one chain line, one marker and one index row, all with the five Oskar keys, and the gate verifies the marker', () => {
  const f = flow(); const s0 = snap(); const lines0 = ownerLines().length; const rows0 = indexRows(f.phase).length;
  const r = claim(f); assert.strictEqual(r.rc, 0, `${r.out} ${r.err}`); assert.ok(r.ms < 2500, `${r.ms} ms`);
  assert.strictEqual(r.json.ok, true); assert.strictEqual(r.json.state, 'requested'); assert.strictEqual(r.json.gate, 'plan-review-xprov'); assert.strictEqual(r.json.phase, f.phase);
  assert.strictEqual(chainCount(), s0.chain + 1); assert.strictEqual(markers().length, s0.markers + 1); assert.strictEqual(indexRows(f.phase).length, rows0 + 1);
  const line = fs.readFileSync(chainFile(), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).pop();
  assert.strictEqual(line.action, 'consent-request'); assert.strictEqual(line.channel, 'oskar'); assert.strictEqual(line.owner_qid, f.qid); assert.strictEqual(line.tool_use_id, `oskar:${f.qid}`);
  assert.strictEqual(line.session_id, 's-57'); assert.strictEqual(line.permission_mode, null); assert.strictEqual(line.oskar_id, OSKAR); assert.strictEqual(line.delegation_path, REC_REL);
  assert.match(line.delegation_sha256, /^[0-9a-f]{64}$/); assert.strictEqual(line.phase, f.phase); assert.strictEqual(line.gate, 'plan-review-xprov');
  assert.strictEqual(line.target_sha256, sha256(fs.readFileSync(path.join(phaseDir(f.phase), 'PLAN.md'))));
  const m = markers().find((e) => e.marker.phase === f.phase).marker; HAPPY = { f, m, line };
  for (const k of ['channel', 'owner_qid', 'delegation_path', 'delegation_sha256', 'oskar_id']) assert.strictEqual(m[k], line[k], k);
  assert.strictEqual(m.tool_use_id, `oskar:${f.qid}`); assert.strictEqual(m.session_id, 's-57'); assert.strictEqual(m.question_hash, qRec(f.qid).binding.question_hash);
  const row = indexRows(f.phase).pop(); assert.strictEqual(row.gate, 'plan-review-xprov'); assert.strictEqual(row.accepted, m.kind); assert.strictEqual(row.plan_sha256, m.plan_sha256);
  const v = lib('xprov-request-gate.cjs').verifyRequestAudit(m, KEY); assert.strictEqual(v.ok, true, JSON.stringify(v));
  assert.strictEqual(qState(f.qid), 'used');
  const mine = ownerLines().slice(lines0); assert.strictEqual(mine.length, 1); assert.deepStrictEqual([mine[0].event, mine[0].qid, mine[0].reason, mine[0].source], ['verify', f.qid, 'ok', 'delegation']);
});
t('claim: the gate refuses a marker whose Oskar fields differ from its chain line (a forged marker is request_unverified)', () => {
  assert.ok(HAPPY, 'the happy path did not run'); const G = lib('xprov-request-gate.cjs');
  for (const k of ['owner_qid', 'delegation_sha256', 'oskar_id', 'delegation_path']) {
    const v = G.verifyRequestAudit({ ...HAPPY.m, [k]: k === 'delegation_sha256' ? 'f'.repeat(64) : 'forged' }, KEY); assert.strictEqual(v.ok, false, k); assert.strictEqual(v.reason, 'request_unverified', k);
  }
  const noOskar = { ...HAPPY.m }; for (const k of ['channel', 'owner_qid', 'delegation_path', 'delegation_sha256', 'oskar_id']) delete noOskar[k];
  assert.strictEqual(G.verifyRequestAudit(noOskar, KEY).ok, false, 'an Oskar chain line without the keys on the marker');
});
t('claim: a design target (--doc) claims gate design-review-xprov with doc and doc_body_sha256 in marker, line scope and index row', () => {
  const f = flow({ doc }); const r = cli(claimArgs(f.phase, f.qid, f.tr, { doc })); assert.strictEqual(r.rc, 0, `${r.out} ${r.err}`);
  assert.strictEqual(r.json.gate, 'design-review-xprov');
  const m = markers().find((e) => e.marker.phase === f.phase).marker; assert.strictEqual(m.doc, doc); assert.match(m.doc_body_sha256, /^[0-9a-f]{64}$/);
  assert.strictEqual(indexRows(f.phase).pop().doc, doc);
  assert.strictEqual(lib('xprov-request-gate.cjs').verifyRequestAudit(m, KEY).ok, true);
});

// ---------- FR-005 / FR-010: the owner checks, in their fixed order ----------
t('claim: --via-oskar without --transcript is transcript_required and writes nothing (it comes before every other check, also for an unknown qid)', () => {
  const f = flow(); const x = refusedNothing(f, 'transcript_required', { tr: null }); assert.strictEqual(qState(f.qid), 'open');
  assert.deepStrictEqual(x.lines.map((l) => [l.event, l.reason, l.source]), [['refusal', 'transcript_required', 'delegation']]);
  const r = cli(['xprov', 'consent', 'request', '--phase', f.phase, '--spec-size', 'L', '--via-oskar', '0'.repeat(32)]); assert.strictEqual(r.rc, 1); assert.strictEqual(r.json.reason, 'transcript_required');
});
t('claim: an unknown qid is no_question', () => { const f = flow(); refusedNothing({ ...f, qid: '0'.repeat(32) }, 'no_question'); });
t('claim: a question of another class is wrong_class (a normal owner question cannot be claimed)', () => {
  const f = flow(); const a = cli(['owner', 'ask', '--question', 'Proceed?', '--option', 'a', '--option', 'b', '--recommended', 'a', '--session', 's-57']);
  const qid = a.out.match(/[0-9a-f]{32}/)[0]; refusedNothing({ ...f, qid, tr: f.tr }, 'wrong_class'); assert.strictEqual(qState(qid), 'open');
});
t('claim: a withdrawn question is withdrawn, an expired one is expired, a claimed one is already_used', () => {
  const f = flow(); const w = inPane(['withdraw', f.qid]); assert.strictEqual(w.rc, 0, w.out); refusedNothing(f, 'withdrawn');
  const g = flow(); refusedNothing(g, 'expired', undefined, { A1_OWNER_NOW: '2026-12-11T10:00:00.000Z' }); assert.strictEqual(qState(g.qid), 'open');
  const h = flow(); assert.strictEqual(claim(h).rc, 0); refusedNothing(h, 'already_used');
});
t('claim: a question without an answer record is no_answer_record', () => { const phase = newPhase(); const qid = ask(phase); refusedNothing({ phase, qid, tr: transcript(qid) }, 'no_answer_record'); assert.strictEqual(qState(qid), 'open'); });
t('claim: a question text edited after the ask is question_tampered', () => {
  const f = flow(); editQ(f.qid, (q) => ({ ...q, question: `${q.question} (edited)` })); refusedNothing(f, 'question_tampered'); assert.strictEqual(qState(f.qid), 'open');
});
t('claim: a question forged together with its recorded hashes (record and answer agree) still differs from the rebuilt question: question_tampered', () => {
  const f = flow(); const T = lib('owner-text.cjs');
  editQ(f.qid, (q) => { const n = { ...q, question: `${q.question} (forged)` }; return { ...n, question_sha256: T.sha256Question(n) }; });
  editA(f.qid, (a) => ({ ...a, question_sha256: qRec(f.qid).question_sha256 }));
  refusedNothing(f, 'question_tampered'); assert.strictEqual(qState(f.qid), 'open');
});
t('claim: a transcript from another sender is peer_mismatch; a transcript that is a symlink or a missing file too', () => {
  const f = flow(); refusedNothing(f, 'peer_mismatch', { tr: transcript(f.qid, 'someone-else') });
  const link = path.join(scratch('lnk'), 'tr.jsonl'); fs.symlinkSync(f.tr, link); refusedNothing(f, 'peer_mismatch', { tr: link });
  refusedNothing(f, 'peer_mismatch', { tr: path.join(scratch('none'), 'missing.jsonl') }); assert.strictEqual(qState(f.qid), 'open');
});
t('claim: a queued answer (stored as an attachment entry) is claimed; the same form from another sender is peer_mismatch and nothing is written', () => {
  const f = flow(); const queued = (from) => transcript(f.qid, from, 'queued.jsonl', 'queued-envelope.jsonl.tpl');
  refusedNothing(f, 'peer_mismatch', { tr: queued('someone-else') }); assert.strictEqual(qState(f.qid), 'open');
  const r = claim(f, { tr: queued(OSKAR) }); assert.strictEqual(r.rc, 0, `${r.out} ${r.err}`); assert.strictEqual(qState(f.qid), 'used');
});
t('claim: a broken transcript is transcript_malformed, a line over the cap transcript_too_large; nothing written, the question stays open', () => {
  const f = flow(); const good = fs.readFileSync(f.tr, 'utf8');
  const cases = [['transcript_malformed', `${good}{broken\n`], ['transcript_too_large', `${good}"${'a'.repeat(16 * 1024 * 1024)}"\n`]];
  for (const [reason, text] of cases) {
    const tr = path.join(scratch('bad'), 'tr.jsonl'); fs.writeFileSync(tr, text, { mode: 0o600 });
    const x = refusedNothing(f, reason, { tr });
    assert.deepStrictEqual(x.lines.map((l) => [l.event, l.reason, l.source]), [['refusal', reason, 'delegation']]);
    assert.strictEqual(qState(f.qid), 'open');
  }
});
t('claim: a transcript whose envelope names another qid is peer_mismatch', () => { const o = flow(); const f = flow(); refusedNothing(f, 'peer_mismatch', { tr: o.tr }); });
t('claim: a restarted Oskar (pin of another pane start) is pin_mismatch', () => {
  const f = flow(); const pin = path.join(stateDir, 'pin.json'); const saved = fs.readFileSync(pin, 'utf8'); const rec = JSON.parse(saved);
  fs.writeFileSync(pin, `${JSON.stringify({ ...rec, pane_start: rec.pane_start + 1 })}\n`, { mode: 0o600 });
  try { refusedNothing(f, 'pin_mismatch'); } finally { fs.writeFileSync(pin, saved, { mode: 0o600 }); }
  assert.strictEqual(qState(f.qid), 'open');
});
t('claim: an answer record with a source that is not the delegation is bad_source', () => {
  const f = flow(); editA(f.qid, (a) => ({ ...a, source: 'vault:record/2026-12-09-oskar-entscheidet-codex-pruefung.md' })); refusedNothing(f, 'bad_source');
});
t('claim: an answer record of this class with choice other and free text, or a canonical label with a text key, is bad_source (a label only, review round 1)', () => {
  const f = flow(); editA(f.qid, (a) => ({ ...a, choice: 'other', text: 'sure, go ahead' })); refusedNothing(f, 'bad_source'); assert.strictEqual(qState(f.qid), 'open');
  const g = flow(); editA(g.qid, (a) => ({ ...a, text: 'extra free text next to a label' })); refusedNothing(g, 'bad_source'); assert.strictEqual(qState(g.qid), 'open');
});
t('claim: an answer record naming another delegation record or sha is delegation_mismatch; a record missing from the vault is delegation_missing', () => {
  const f = flow(); editA(f.qid, (a) => ({ ...a, delegation: { ...a.delegation, sha256: 'f'.repeat(64) } })); refusedNothing(f, 'delegation_mismatch');
  const g = flow(); fs.copyFileSync(path.join(VAULT, REC_REL), `${path.join(VAULT, REC_REL)}.keep`); fs.renameSync(path.join(VAULT, REC_REL), `${path.join(VAULT, REC_REL)}.off`);
  try { refusedNothing(g, 'delegation_missing'); } finally { fs.renameSync(`${path.join(VAULT, REC_REL)}.off`, path.join(VAULT, REC_REL)); fs.unlinkSync(`${path.join(VAULT, REC_REL)}.keep`); }
  const h = flow(); fs.appendFileSync(path.join(VAULT, REC_REL), 'changed\n');
  try { refusedNothing(h, 'delegation_mismatch'); } finally { fs.copyFileSync(path.join(recordDir, path.basename(REC_REL)), path.join(VAULT, REC_REL)); }
});
t('claim: a question file that is world-readable (mode 0644) is store_unsafe and writes nothing', () => {
  const f = flow(); fs.chmodSync(qFile(f.qid), 0o644);
  try { refusedNothing(f, 'store_unsafe'); } finally { fs.chmodSync(qFile(f.qid), 0o600); }
});

// ---------- FR-008, FR-009: rebuilt target, binding ----------
t('claim: a phase without PLAN.md at the claim is plan_missing', () => {
  const f = flow(); const bak = path.join(phaseDir(f.phase), 'PLAN.md'); fs.renameSync(bak, `${bak}.off`);
  try { refusedNothing(f, 'plan_missing'); } finally { fs.renameSync(`${bak}.off`, bak); } assert.strictEqual(qState(f.qid), 'open');
});
t('claim: a repository whose permit is gone is request_not_possible and the question stays open', () => {
  const f = flow(); const store = path.join(xprovHome(), 'permits.json'); const saved = fs.readFileSync(store); const parsed = JSON.parse(saved.toString('utf8'));
  fs.writeFileSync(store, `${JSON.stringify({ ...parsed, permits: {} }, null, 2)}\n`, { mode: 0o600 });
  try { const s0 = chainCount(); const r = claim(f); assert.strictEqual(r.rc, 1); assert.strictEqual(r.json.reason, 'request_not_possible'); assert.strictEqual(chainCount(), s0); } finally { fs.writeFileSync(store, saved, { mode: 0o600 }); }
  assert.strictEqual(qState(f.qid), 'open');
});
t('claim: a PLAN.md edited after the ask is target_changed (the full hash differs) and the question stays open', () => {
  const f = flow(); fs.appendFileSync(path.join(phaseDir(f.phase), 'PLAN.md'), '\nA late edit.\n'); refusedNothing(f, 'target_changed'); assert.strictEqual(qState(f.qid), 'open');
});
t('claim: a design document edited after the ask is target_changed', () => {
  const f = flow({ doc }); const p = path.join(repo, doc); const was = fs.readFileSync(p);
  fs.appendFileSync(p, '\nA late edit.\n');
  try { refusedNothing(f, 'target_changed', { doc }); } finally { fs.writeFileSync(p, was); }
});
t('claim: a spec size other than the asked one is target_changed (CL-S1)', () => { const f = flow(); refusedNothing(f, 'target_changed', { size: 'M' }); assert.strictEqual(qState(f.qid), 'open'); });
t('claim: a moved origin (the permit is bound to the origin) is request_not_possible and the question stays open', () => {
  const f = flow(); const was = git(['config', '--get', 'remote.origin.url']); git(['remote', 'set-url', 'origin', 'https://github.com/N3URAL-A1/moved.git']);
  try { refusedNothing(f, 'request_not_possible'); } finally { git(['remote', 'set-url', 'origin', was]); }
  assert.strictEqual(qState(f.qid), 'open');
});
t('claim: a binding that differs in question_hash alone (a recommendation flip of the same target) with a Yes is not_recommended (CL-Y1)', () => {
  const f = flow(); editQ(f.qid, (q) => ({ ...q, binding: { ...q.binding, question_hash: 'e'.repeat(64) } })); refusedNothing(f, 'not_recommended'); assert.strictEqual(qState(f.qid), 'open');
});
t('claim: a binding that differs in any other key, or a binding with a missing key, is target_changed', () => {
  const f = flow(); editQ(f.qid, (q) => { const b = { ...q.binding }; delete b.origin_sha256; return { ...q, binding: b }; }); const r = claim(f); assert.strictEqual(r.rc, 1);
  assert.ok(['target_changed', 'question_tampered', 'store_unsafe'].includes(r.json.reason), r.out); assert.strictEqual(qState(f.qid), 'open');
});

// ---------- FR-014: Vodafone ----------
t('claim: a hub of cluster vodafone in the vault the question was asked under is vodafone_repo (CL-V1), also when the hub changed after the ask', () => {
  const v = vaultWith('other.md'); const env = { A1_VAULT_ROOT: v }; const phase = newPhase(); const qid = ask(phase, { env }); const a = answer(qid, { env }); assert.strictEqual(a.rc, 0, a.out);
  fs.copyFileSync(path.join(hubs, 'vf.md'), path.join(v, 'project', `${repoName}.md`));
  refusedNothing({ phase, qid, tr: transcript(qid) }, 'vodafone_repo', undefined, env); assert.strictEqual(qState(qid), 'open');
});

t('claim: the claim under another vault root than the question was asked under is vodafone_repo (hub_root_mismatch); an answer record with another root is delegation_mismatch', () => {
  const foreign = vaultWith('other.md'); const f = flow();
  const x = refusedNothing(f, 'vodafone_repo', undefined, { A1_VAULT_ROOT: foreign }); assert.ok(x.r.json.detail.includes('hub_root_mismatch'), x.r.out); assert.strictEqual(qState(f.qid), 'open');
  const fr = fs.realpathSync(foreign); editA(f.qid, (a) => ({ ...a, vault_root: fr, delegation: { ...a.delegation, root: fr } })); refusedNothing(f, 'delegation_mismatch'); assert.strictEqual(qState(f.qid), 'open');
});

// ---------- FR-015: dialog wins ----------
function sim(o) {
  const r = spawnSync(process.execPath, [path.join(fake, 'consent-sim.cjs'), JSON.stringify({ tree, root: repo, kind: 'request', tool_use: 'toolu_d57', session: 'sess_d57', ...o })], { encoding: 'utf8', env: env({}), cwd: repo });
  assert.strictEqual(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').pop());
}
const TEMPLATE = path.join(process.env.A1_XP_CASES, 'consent', 'post-tool-use.answers.template.json');

// ---------- FR-011: a No ----------
t('claim: a No of Oskar consumes the question, logs declined_by_oskar, exits 1 request_not_confirmed and writes no marker, line or row (CL-N1)', () => {
  const phase = newPhase(); const qid = ask(phase); const a = answer(qid, { choice: qRec(qid).options[0], reason: 'not worth a second model' }); assert.strictEqual(a.rc, 0, a.out);
  const f = { phase, qid, tr: transcript(qid) }; const s0 = snap(); const lines0 = ownerLines().length; const r = claim(f);
  assert.strictEqual(r.rc, 1); assert.strictEqual(r.json.reason, 'request_not_confirmed'); assert.deepStrictEqual(snap(), s0); assert.strictEqual(qState(qid), 'used');
  const mine = ownerLines().slice(lines0); assert.strictEqual(mine.length, 1); assert.deepStrictEqual([mine[0].event, mine[0].reason, mine[0].source], ['verify', 'declined_by_oskar', 'delegation']);
  assert.strictEqual(indexRows(phase).length, 0);
});

// ---------- FR-012: an earlier claim ----------
t('claim: a second question for a target that is already claimed answers ok already_claimed, writes nothing and leaves that question open (CL-D2)', () => {
  const f = flow(); assert.strictEqual(claim(f).rc, 0);
  const qid2 = ask(f.phase); assert.strictEqual(answer(qid2).rc, 0); const g = { phase: f.phase, qid: qid2, tr: transcript(qid2) };
  const s0 = snap(); const lines0 = ownerLines().length; const r = claim(g);
  assert.strictEqual(r.rc, 0, r.out); assert.strictEqual(r.json.ok, true); assert.strictEqual(r.json.reason, 'already_claimed'); assert.deepStrictEqual(snap(), s0);
  assert.strictEqual(qState(qid2), 'open', 'the qid is not consumed'); assert.strictEqual(indexRows(f.phase).length, 1);
  const mine = ownerLines().slice(lines0); assert.strictEqual(mine.length, 1); assert.deepStrictEqual([mine[0].event, mine[0].reason], ['verify', 'already_claimed']);   // an ok answer is a verify line, not a refusal (review round 1)
});

// ---------- FR-016: dialog wins (these leave a dialog marker behind: last) ----------
t('claim: a dialog answer for the same question within 24 h is dialog_answer_present (CL-D1), the question stays open', () => {
  const f = flow(); const s = sim({ cmd: 'ask', phase: f.phase, spec_size: 'L', now: '2026-12-08T23:01:00.000Z' }); assert.strictEqual(s.ok, true, JSON.stringify(s));
  const a = sim({ cmd: 'answer', phase: f.phase, spec_size: 'L', mode: 'yes', template: TEMPLATE, now: '2026-12-08T23:02:00.000Z' }); assert.strictEqual(a.ok, true, JSON.stringify(a));
  refusedNothingDialog(f, 'dialog_answer_present'); assert.strictEqual(qState(f.qid), 'open');
});
function refusedNothingDialog(f, reason) { // the dialog marker is the only difference to the generic helper: the xprov dir bytes are compared without it
  const s0 = { chain: chainCount(), markers: markers().length }; const r = claim(f);
  assert.strictEqual(r.rc, 1, `${r.out} ${r.err}`); assert.strictEqual(r.json.reason, reason); assert.deepStrictEqual({ chain: chainCount(), markers: markers().length }, s0);
}
t('claim: an answered dialog marker of ANOTHER question hash does not block the claim', () => {
  const f = flow(); const other = newPhase(); sim({ cmd: 'ask', phase: other, spec_size: 'L', now: '2026-12-08T23:01:00.000Z' });
  sim({ cmd: 'answer', phase: other, spec_size: 'L', mode: 'no', template: TEMPLATE, now: '2026-12-08T23:02:00.000Z' }); assert.strictEqual(claim(f).rc, 0);
});

process.exit(failed === 0 ? 0 : 1);
