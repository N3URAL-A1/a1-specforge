'use strict';

// Ask-path checks of the Oskar route (spec 041 wave 3: FR-001 to FR-004, FR-006, FR-007, FR-016, FR-018, FR-020, SC-004, SC-005). Usage:
//   node ask-checks.cjs <tree-copy-root> <fixture-repo> <phase> <doc>
// run by parts/56-oskar-ask.sh with HOME, A1_OWNER_STATE_DIR and A1_OWNER_TMUX_SOCKET below the guarded suite root (the fake orchestrator of a1-owner/lib
// runs on that private socket and its pane is pinned), A1_FX_ROOT, A1_XP_HUBS (fake/oskar/hubs), A1_XP_CASES and A1_XP_FAKE exported.
// <fixture-repo>: a git checkout with an own-org origin, a permit in the suite HOME, PLAN.md in <phase> and the architecture document <doc>.
// The CLI of the tree copy runs as a child process with an explicit environment (A1_HOST_ID=aiserver unless a check says otherwise).
// Prints `PASS  name` / `FAIL  name: why`; exit 1 on any FAIL. XP_ONLY=<check name> runs that one check (mutant arms). Expected values are literals
// written from the spec; the dialog question is read from the REAL dialog command for the same state, never from the module under test.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const { spawnSync, execFileSync } = require('child_process');
const ST = require(path.join(__dirname, '..', '..', '..', 'lib', 'safe-tmp.cjs'));   // the guarded delete (inherits the suite root from A1_FX_ROOT)

const [tree, repo, phase, doc] = process.argv.slice(2);
const root = process.env.A1_FX_ROOT;
const hubs = process.env.A1_XP_HUBS;
const cases = process.env.A1_XP_CASES;
const fake = process.env.A1_XP_FAKE;
const stateDir = process.env.A1_OWNER_STATE_DIR;
if (!tree || !repo || !phase || !doc || !root || !hubs || !cases || !fake || !stateDir || !process.env.A1_OWNER_TMUX_SOCKET) { console.log('FAIL  harness: arguments or environment missing'); process.exit(2); }

const ONLY = process.env.XP_ONLY;
let failed = 0;
function t(name, fn) {
  if (ONLY && name !== ONLY) return;
  try { fn(); console.log(`PASS  ${name}`); } catch (e) { failed += 1; console.log(`FAIL  ${name}: ${String(e && e.message ? e.message : e).split('\n')[0]}`); }
}

const TOOLS = path.join(tree, '_shared', 'a1-tools.cjs');
const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const repoName = path.basename(path.dirname(fs.realpathSync(path.resolve(repo, git(repo, ['rev-parse', '--git-common-dir'])))));
const KEY = fs.realpathSync(path.resolve(repo, git(repo, ['rev-parse', '--git-common-dir'])));
const scratch = (label) => fs.mkdtempSync(path.join(fs.realpathSync(root), `a56-${label}-`));
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const REC_REL = 'record/2026-12-09-oskar-entscheidet-codex-pruefung.md';

function vaultWith(hubFile) {
  const v = scratch('vault'); fs.mkdirSync(path.join(v, 'project'), { recursive: true });
  if (hubFile !== null) fs.copyFileSync(path.join(hubs, hubFile), path.join(v, 'project', `${repoName}.md`));
  return v;
}
const VAULT_OK = vaultWith('other.md');

function env(extra) {
  const e = { PATH: process.env.PATH, HOME: process.env.HOME, A1_FX_ROOT: root, TMPDIR: process.env.TMPDIR, A1_OWNER_STATE_DIR: stateDir, A1_OWNER_TMUX_SOCKET: process.env.A1_OWNER_TMUX_SOCKET, A1_HOST_ID: 'aiserver', A1_VAULT_ROOT: VAULT_OK, ...extra };
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  return e;
}
function cli(args, extraEnv, tools) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [tools || TOOLS, ...args], { cwd: repo, encoding: 'utf8', env: env(extraEnv), stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
  const out = r.stdout || '';
  let json = null; try { json = JSON.parse(out); } catch (_e) { json = null; }
  return { rc: r.status, out, err: r.stderr || '', json, ms: Date.now() - t0 };
}
const ask = (args, extraEnv, tools) => cli(['xprov', 'consent', 'oskar-ask', '--phase', phase, ...args], extraEnv, tools);
const dialogQuestion = (args) => { const r = cli(['xprov', 'consent', 'question', '--kind', 'request', '--phase', phase, ...args]); assert.strictEqual(r.rc, 0, r.err); return r.json; };

// ---- byte snapshots: "writes nothing" is a comparison ----
function walkHash(h, dir, skip) {
  if (!fs.existsSync(dir)) { h.update(`(none ${path.basename(dir)})`); return; }
  for (const n of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, n); const st = fs.lstatSync(p);
    if (skip && skip(n)) continue;
    if (st.isDirectory()) { h.update(`D${n}\n`); walkHash(h, p, skip); } else h.update(`F${n}\n${fs.readFileSync(p)}`);
  }
}
/** sha256 over every owner-side store the Oskar route must not touch (permit, denial, waiver, consent evidence, asked store, dialog markers: all of ~/.a1-xprov) and .a1/xprov.json. */
function protectedState() {
  const h = crypto.createHash('sha256');
  walkHash(h, path.join(process.env.HOME, '.a1-xprov'));
  const f = path.join(repo, '.a1', 'xprov.json'); h.update(fs.existsSync(f) ? fs.readFileSync(f) : '(none)');
  return h.digest('hex');
}
const ownerNames = () => (fs.existsSync(stateDir) ? fs.readdirSync(stateDir).sort() : []);
const ownerQuestions = () => ownerNames().filter((n) => n.startsWith('q-'));
const ownerAuditLines = () => { const f = path.join(stateDir, 'owner-audit.jsonl'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []; };
const ownerHash = () => { const h = crypto.createHash('sha256'); walkHash(h, stateDir); return h.digest('hex'); };

/** Runs `fn`; asserts the owner state dir (questions, answers, pin, audit) and the protected stores are byte-identical afterwards. */
function writesNothing(fn) {
  const o0 = ownerHash(); const p0 = protectedState();
  const r = fn();
  assert.strictEqual(ownerHash(), o0, 'the owner state dir changed');
  assert.strictEqual(protectedState(), p0, 'a protected store changed');
  return r;
}
const ownerHashNoAudit = () => { const h = crypto.createHash('sha256'); walkHash(h, stateDir, (n) => n === 'owner-audit.jsonl'); return h.digest('hex'); };
/**
 * FR-020: an audited refusal. Runs `fn`; asserts the owner state dir (audit file aside) and the protected stores are byte-identical (`protectedToo` false: the
 * stores are the fixture's own to edit) and that the audit grew by exactly ONE line { qid: null, event: ask, reason, source: delegation } without a question sha.
 */
function auditedRefusal(fn, reason, protectedToo) {
  const o0 = ownerHashNoAudit(); const p0 = protectedState(); const a0 = ownerAuditLines();
  const r = fn();
  assert.strictEqual(ownerHashNoAudit(), o0, 'the owner state dir changed (beyond the audit line)');
  if (protectedToo !== false) assert.strictEqual(protectedState(), p0, 'a protected store changed');
  const a1 = ownerAuditLines(); assert.strictEqual(a1.length, a0.length + 1, `audit lines ${a0.length} -> ${a1.length} for ${reason}`);
  const l = a1[a1.length - 1];
  assert.deepStrictEqual([l.qid, l.event, l.reason, l.source], [null, 'ask', reason, 'delegation'], JSON.stringify(l));
  assert.ok(l.question_sha256 === null || l.question_sha256 === undefined, 'no question sha on a refusal line');
  assert.deepStrictEqual(Object.keys(l).sort(), ['event', 'qid', 'question_sha256', 'reason', 'source', 'time'].filter((k) => k in l).sort());
  return r;
}
const refused = (r, reason, rc) => { assert.strictEqual(r.rc, rc === undefined ? 1 : rc, `rc ${r.rc} out ${r.out} err ${r.err.slice(0, 160)}`); if (reason !== undefined) assert.strictEqual(r.json && r.json.reason, reason, r.out); };

// ---------- FR-001: the happy path ----------
let HAPPY = null;
t('oskar-ask: a permitted, recommended design target with a live pinned Oskar writes one 0600 consent-request question and prints route oskar, qid and the message', () => {
  const dq = dialogQuestion(['--doc', doc, '--spec-size', 'L']);
  const p0 = protectedState(); const q0 = ownerQuestions(); const a0 = ownerAuditLines().length; const pin0 = fs.readFileSync(path.join(stateDir, 'pin.json'), 'utf8');
  const r = ask(['--doc', doc, '--spec-size', 'L', '--session', 's-56']);
  assert.strictEqual(r.rc, 0, `${r.out} ${r.err}`);
  const j = r.json; HAPPY = j;
  assert.strictEqual(j.ok, true); assert.strictEqual(j.route, 'oskar'); assert.match(j.qid, /^[0-9a-f]{32}$/); assert.deepStrictEqual(Object.keys(j).sort(), ['message', 'ok', 'qid', 'route']);
  const fresh = ownerQuestions().filter((n) => !q0.includes(n)); assert.deepStrictEqual(fresh, [`q-${j.qid}.json`]);
  const file = path.join(stateDir, `q-${j.qid}.json`); assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.strictEqual(rec.class, 'consent-request'); assert.strictEqual(rec.state, 'open'); assert.strictEqual(rec.session_id, 's-56');
  assert.strictEqual(Date.parse(rec.expires) - Date.parse(rec.created), 24 * 60 * 60 * 1000);
  assert.deepStrictEqual(rec.options, dq.labels); assert.strictEqual(rec.question, dq.question);
  assert.deepStrictEqual(Object.keys(rec.binding), ['repo', 'phase', 'gate', 'doc', 'target_sha256', 'spec_size', 'question_hash', 'origin_sha256', 'vault_root']);
  assert.strictEqual(rec.binding.repo, KEY); assert.strictEqual(rec.binding.phase, phase); assert.strictEqual(rec.binding.gate, 'design-review-xprov'); assert.strictEqual(rec.binding.doc, doc);
  assert.strictEqual(rec.binding.spec_size, 'L'); assert.strictEqual(rec.binding.question_hash, dq.hash); assert.match(rec.binding.target_sha256, /^[0-9a-f]{64}$/);
  assert.ok(!dq.question.includes(rec.binding.target_sha256), 'the question shows only a prefix of the full target hash');
  assert.ok(dq.question.includes(rec.binding.target_sha256.slice(0, 12)));
  assert.strictEqual(fs.readFileSync(path.join(stateDir, 'pin.json'), 'utf8'), pin0, 'the pin is untouched');
  assert.strictEqual(protectedState(), p0, 'a protected store changed');
  assert.ok(!fs.existsSync(path.join(process.env.HOME, '.a1-xprov', 'consent-markers')) || fs.readdirSync(path.join(process.env.HOME, '.a1-xprov', 'consent-markers')).length === 0, 'a consent marker was created');
  const log = ownerAuditLines(); assert.strictEqual(log.length, a0 + 1);
  assert.deepStrictEqual([log[log.length - 1].event, log[log.length - 1].qid, log[log.length - 1].source, log[log.length - 1].reason], ['ask', j.qid, 'delegation', 'ok']);
  assert.match(log[log.length - 1].question_sha256, /^[0-9a-f]{64}$/);
  assert.ok(!fs.readFileSync(path.join(stateDir, 'owner-audit.jsonl'), 'utf8').includes(dq.question.slice(0, 40)), 'no question text in the audit');
});
t('oskar-ask: the message carries the marker, the byte-equal canonical question, both labels, the recommendation and the exact owner answer call shape with the delegation source', () => {
  assert.ok(HAPPY, 'the happy path did not run');
  const dq = dialogQuestion(['--doc', doc, '--spec-size', 'L']); const m = HAPPY.message;
  assert.ok(m.startsWith(`[owner-question:${HAPPY.qid}]\n`));
  assert.ok(m.includes(dq.question), 'the canonical question, byte for byte');
  for (const l of dq.labels) assert.ok(m.includes(l), l);
  assert.ok(m.includes(`recommended: ${dq.labels[1]}`));
  assert.ok(m.includes(`owner answer ${HAPPY.qid} --choice`) && m.includes(`--source delegation:${REC_REL}`) && m.includes('--reason'));
  assert.ok(m.includes(`[owner-answer:${HAPPY.qid}]`));
});
t('oskar-ask: the message names no path or environment value of the asker (review round 1, trust boundary): a placeholder for the tools, no absolute path, no A1_VAULT_ROOT', () => {
  assert.ok(HAPPY, 'the happy path did not run');
  const dq = dialogQuestion(['--doc', doc, '--spec-size', 'L']); const m = HAPPY.message.replace(dq.question, '');   // the canonical question itself may name the repository; the rest is what Oskar runs
  assert.ok(m.includes('node <a1-tools> owner answer '), 'the call names the placeholder <a1-tools>');
  for (const bad of [tree, repo, fs.realpathSync(root), process.env.HOME, 'A1_VAULT_ROOT', '/a1-tools.cjs']) assert.ok(!m.includes(bad), `the message holds ${bad}`);
  assert.ok(!/(^|[\s"'=])\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.\/-]+/.test(m.replace(`delegation:${REC_REL}`, '').replace(/\[owner-[a-z]+:[0-9a-f]+\]/g, '')), 'no absolute path anywhere in the message');
});
t('oskar-ask: a plan target (no --doc) binds gate plan-review-xprov, doc null and the full PLAN.md sha256', () => {
  const r = ask(['--spec-size', 'L']); assert.strictEqual(r.rc, 0, r.out + r.err);
  const b = JSON.parse(fs.readFileSync(path.join(stateDir, `q-${r.json.qid}.json`), 'utf8')).binding;
  assert.strictEqual(b.gate, 'plan-review-xprov'); assert.strictEqual(b.doc, null);
  assert.strictEqual(b.target_sha256, sha256(fs.readFileSync(path.join(repo, '.a1', 'phases', phase, 'PLAN.md'))));
  assert.strictEqual(b.question_hash, dialogQuestion(['--spec-size', 'L']).hash);
});
t('oskar-ask: two asks for one target write two questions with two qids (no shared state)', () => {
  const a = ask(['--spec-size', 'L']); const b = ask(['--spec-size', 'L']);
  assert.strictEqual(a.rc, 0); assert.strictEqual(b.rc, 0); assert.notStrictEqual(a.json.qid, b.json.qid);
});
t('dialog: `consent question --kind request` prints the same bytes with or without an open Oskar question', () => {
  const a = cli(['xprov', 'consent', 'question', '--kind', 'request', '--phase', phase, '--doc', doc, '--spec-size', 'L']);
  assert.ok(ownerQuestions().length >= 1, 'an Oskar question is open');
  const b = cli(['xprov', 'consent', 'question', '--kind', 'request', '--phase', phase, '--doc', doc, '--spec-size', 'L']);
  assert.strictEqual(a.out, b.out); assert.strictEqual(a.rc, 0);
});

// ---------- FR-002: kind scope ----------
t('owner ask: all six kinds, permit and an xprov-Anfrage header exit 4 dialog_only and write no question (8 of 8)', () => {
  const kinds = JSON.parse(execFileSync(process.execPath, ['-e', 'console.log(JSON.stringify(require(process.argv[1]).kindNames()))', path.join(tree, '_shared/lib/xprov-consent-question.cjs')], { encoding: 'utf8' }));
  assert.deepStrictEqual([...kinds].sort(), ['allowlist', 'classification', 'consent', 'decline', 'request', 'waiver']);
  const inputs = [...kinds.map((k) => ['--kind', k]), ['--kind', 'permit'], ['--header', 'xprov-Anfrage']];
  assert.strictEqual(inputs.length, 8);
  const q0 = ownerQuestions();
  for (const extra of inputs) {
    const r = cli(['owner', 'ask', '--question', 'Q?', '--option', 'a', '--option', 'b', '--recommended', 'a', ...extra]);
    assert.strictEqual(r.rc, 4, `${extra.join(' ')}: rc ${r.rc} ${r.out}`); assert.ok(r.out.includes('dialog_only'), r.out);
  }
  assert.deepStrictEqual(ownerQuestions(), q0);
});
t('oskar-ask: it has no --kind flag (exit 2), no answer input and nothing else it does not know (exit 2)', () => {
  for (const extra of [['--kind', 'request'], ['--via-oskar', '0'.repeat(32)], ['--transcript', 'x'], ['--choice', 'yes'], ['--answer', 'yes'], ['--decision', 'yes'], ['stray']]) {
    const r = writesNothing(() => ask(extra)); refused(r, undefined, 2); assert.strictEqual(r.out, '', `stdout must stay empty on a usage error: ${r.out}`);
  }
});
t('xprov consent: --via-oskar on record, waive, allowlist, decline, revoke, question and ensure exits 2 and writes nothing', () => {
  const q = '0'.repeat(32);
  const forms = [['record', '--kind', 'consent'], ['waive', '--phase', phase], ['allowlist', '--scan', 'x'], ['decline', '--phase', phase], ['revoke'], ['question', '--kind', 'request', '--phase', phase], ['ensure', '--kind', 'request', '--phase', phase]];
  for (const f of forms) { const r = writesNothing(() => cli(['xprov', 'consent', ...f, '--via-oskar', q])); refused(r, undefined, 2); assert.ok(!r.json, `${f[0]}: no JSON result for a usage error`); }
});
t('xprov consent request: --transcript without --via-oskar and a bad qid shape are usage errors (exit 2)', () => {
  for (const extra of [['--transcript', '/x'], ['--via-oskar', 'abc', '--transcript', '/x'], ['--via-oskar', 'A'.repeat(32), '--transcript', '/x'], ['--via-oskar', `${'0'.repeat(31)}g`, '--transcript', '/x']]) {
    refused(writesNothing(() => cli(['xprov', 'consent', 'request', '--phase', phase, ...extra])), undefined, 2);
  }
});

// ---------- FR-003, SC-005: route_dialog ----------
const noFile = (name, extraEnv) => {
  const r = writesNothing(() => ask(['--spec-size', 'L'], extraEnv));
  refused(r, 'route_dialog'); assert.ok(r.ms < 1500, `${name}: ${r.ms} ms`);   // the child process start is part of the time; the measured CLI time is far below 1 s
  assert.strictEqual(r.json.ok, false);
};
t('route_dialog: A1_HOST_ID not aiserver writes no file and no audit line', () => noFile('host', { A1_HOST_ID: 'macbook' }));
t('route_dialog: no A1_HOST_ID at all writes no file and no audit line', () => noFile('nohost', { A1_HOST_ID: undefined }));
t('route_dialog: a tmux socket with no orchestrator session writes no file and no audit line', () => noFile('nosock', { A1_OWNER_TMUX_SOCKET: path.join(fs.realpathSync(root), 'no-such-dir', 'tmux.sock') }));
t('route_dialog: without a test socket in test mode (fail closed, never the default tmux server) writes no file and no audit line', () => noFile('unset', { A1_OWNER_TMUX_SOCKET: undefined }));
t('route_dialog: a missing pin writes no file and no audit line', () => {
  const pin = path.join(stateDir, 'pin.json'); const saved = fs.readFileSync(pin); fs.renameSync(pin, `${pin}.off`);
  try { noFile('nopin'); } finally { fs.renameSync(`${pin}.off`, pin); assert.ok(fs.readFileSync(pin).equals(saved)); }
});
t('route_dialog: a stale pin (restarted Oskar: another pane start time) writes no file and no audit line', () => {
  const pin = path.join(stateDir, 'pin.json'); const saved = fs.readFileSync(pin, 'utf8'); const rec = JSON.parse(saved);
  fs.writeFileSync(pin, `${JSON.stringify({ ...rec, pane_start: rec.pane_start + 1 })}\n`, { mode: 0o600 });
  try { noFile('stalepin'); } finally { fs.writeFileSync(pin, saved, { mode: 0o600 }); }
});
t('route_dialog: a pin that names another pane writes no file and no audit line', () => {
  const pin = path.join(stateDir, 'pin.json'); const saved = fs.readFileSync(pin, 'utf8'); const rec = JSON.parse(saved);
  fs.writeFileSync(pin, `${JSON.stringify({ ...rec, pane_pid: rec.pane_pid + 7919 })}\n`, { mode: 0o600 });
  try { noFile('otherpane'); } finally { fs.writeFileSync(pin, saved, { mode: 0o600 }); }
});

// ---------- FR-004: refusals ----------
t('oskar-ask: a phase without PLAN.md is plan_missing and writes nothing; a phase that does not exist is a usage error (exit 2)', () => {
  const empty = path.join(repo, '.a1', 'phases', 'p56empty'); fs.mkdirSync(empty, { recursive: true });
  try { refused(auditedRefusal(() => cli(['xprov', 'consent', 'oskar-ask', '--phase', 'p56empty', '--spec-size', 'L']), 'plan_missing'), 'plan_missing'); } finally { ST.rmTreeMust(empty); }
  refused(writesNothing(() => cli(['xprov', 'consent', 'oskar-ask', '--phase', 'no-such-phase', '--spec-size', 'L'])), undefined, 2);
});
t('oskar-ask: a repository without a permit is request_not_possible and writes nothing', () => {
  const store = path.join(process.env.HOME, '.a1-xprov', 'permits.json'); const saved = fs.readFileSync(store);
  const parsed = JSON.parse(saved.toString('utf8')); fs.writeFileSync(store, `${JSON.stringify({ ...parsed, permits: {} }, null, 2)}\n`, { mode: 0o600 });
  try { refused(auditedRefusal(() => ask(['--spec-size', 'L']), 'request_not_possible', false), 'request_not_possible'); } finally { fs.writeFileSync(store, saved, { mode: 0o600 }); }
});
t('oskar-ask: a repository with a moved (customer) origin and no legal record is request_not_possible and writes nothing', () => {
  const was = git(repo, ['config', '--get', 'remote.origin.url']);
  git(repo, ['remote', 'set-url', 'origin', 'https://github.com/customer-org/other.git']);
  try { refused(auditedRefusal(() => ask(['--spec-size', 'L']), 'request_not_possible', false), 'request_not_possible'); } finally { git(repo, ['remote', 'set-url', 'origin', was]); }
  assert.strictEqual(ask(['--spec-size', 'L']).rc, 0, 'the restored fixture asks again');
});
t('oskar-ask: a denied repository (denial store and .a1/xprov.json as the owner command leaves them) is request_not_possible and writes nothing', () => {
  const dfile = path.join(process.env.HOME, '.a1-xprov', 'permit-denials.json'); const pfile = path.join(repo, '.a1', 'xprov.json'); const saved = fs.readFileSync(pfile);
  assert.ok(!fs.existsSync(dfile), 'the fixture starts without a denial');
  fs.writeFileSync(dfile, `${JSON.stringify({ version: 1, denials: { [KEY]: { decided_by: 'robert', decided_on: '2026-12-01', ts: '2026-12-01T00:00:00.000Z' } } })}\n`, { mode: 0o600 });
  fs.writeFileSync(pfile, '{"external_review":"denied","decided_by":"robert","decided_on":"2026-12-01"}\n');
  try { refused(auditedRefusal(() => ask(['--spec-size', 'L']), 'request_not_possible', false), 'request_not_possible'); } finally { fs.unlinkSync(dfile); fs.writeFileSync(pfile, saved); }
  assert.strictEqual(ask(['--spec-size', 'L']).rc, 0, 'the restored fixture asks again');
});
t('oskar-ask: a --doc under src/, under docs/ux/, outside the repo, an absolute path and a symlink are usage errors (exit 2) and write nothing', () => {
  fs.mkdirSync(path.join(repo, 'docs', 'ux'), { recursive: true }); fs.writeFileSync(path.join(repo, 'docs', 'ux', 'a56.md'), '# UX\n');
  fs.mkdirSync(path.join(repo, 'docs', 'adr'), { recursive: true });
  const link = path.join(repo, 'docs', 'adr', 'link56.md'); try { fs.unlinkSync(link); } catch (_e) { /* none yet */ }
  fs.symlinkSync(path.join(repo, 'src', 'add.js'), link);
  try {
    for (const d of ['src/add.js', 'docs/ux/a56.md', '../outside.md', path.join(repo, doc), 'docs/adr/link56.md', 'docs/adr/missing56.md']) {
      const r = writesNothing(() => ask(['--doc', d, '--spec-size', 'L'])); refused(r, undefined, 2);
    }
  } finally { fs.unlinkSync(link); ST.rmTreeMust(path.join(repo, 'docs', 'ux')); }
});
t('oskar-ask: a home mismatch is owner_home_mismatch and writes nothing', () => {
  const copy = path.join(scratch('hm'), 'tree'); fs.cpSync(path.join(tree, '_shared'), path.join(copy, '_shared'), { recursive: true });
  const f = path.join(copy, '_shared/lib/xprov-owner-home.cjs'); const s = fs.readFileSync(f, 'utf8');
  assert.strictEqual(s.split('function homeMismatch() {\n  return null;').length, 2);
  fs.writeFileSync(f, s.replace('function homeMismatch() {\n  return null;', "function homeMismatch() {\n  return 'fixture: HOME is not the account home';"));
  refused(writesNothing(() => ask(['--spec-size', 'L'], undefined, path.join(copy, '_shared', 'a1-tools.cjs'))), 'owner_home_mismatch');   // unaudited too: audit.append would bypass the home tripwire
});

// ---------- FR-006: Vodafone ----------
const vf = (hub, name, detail) => t(`vodafone: ${name} is vodafone_repo and writes nothing`, () => {
  const r = auditedRefusal(() => ask(['--spec-size', 'L'], { A1_VAULT_ROOT: vaultWith(hub) }), 'vodafone_repo'); refused(r, 'vodafone_repo');
  if (detail) assert.ok(r.json.detail.includes(detail), r.json.detail);
});
vf('vf.md', 'a hub with cluster: vodafone', 'hub_cluster');
vf('dup.md', 'a hub with the cluster key twice', 'hub_cluster');
vf('conflict.md', 'a hub with conflicting cluster values', 'hub_conflict');
vf('nofm.md', 'a hub without frontmatter', 'hub_no_frontmatter');
vf(null, 'a missing hub', 'hub_missing');
vf('nocluster.md', 'a hub without a cluster key', 'hub_no_cluster');
t('vodafone: the refusal of a hub without a cluster key tells the owner to add a cluster: line', () => {
  const r = ask(['--spec-size', 'L'], { A1_VAULT_ROOT: vaultWith('nocluster.md') }); assert.ok(r.json.detail.includes('add a `cluster:` line to the hub'), r.json.detail);
});
t('vodafone: a hub that names cluster: vodafone only in its body is accepted (asks)', () => assert.strictEqual(ask(['--spec-size', 'L'], { A1_VAULT_ROOT: vaultWith('body.md') }).rc, 0));
t('vodafone: no vault root (unresolvable) is vodafone_repo (fail closed) and writes nothing', () => {
  refused(auditedRefusal(() => ask(['--spec-size', 'L'], { A1_VAULT_ROOT: path.join(fs.realpathSync(root), 'no-such-vault') }), 'vodafone_repo'), 'vodafone_repo');
});

// ---------- FR-007: yardstick ----------
t('not_recommended: a target without an architecture signal (no L, no waves, no document named) is refused and writes nothing', () => {
  const r = auditedRefusal(() => ask([]), 'not_recommended'); refused(r, 'not_recommended');
});

// ---------- FR-020, SC-004: audit counts ----------
t('audit: every refusal above except route_dialog and owner_home_mismatch wrote one ask line with qid null; the questions written are exactly the asks that succeeded', () => {
  const asks = ownerAuditLines().filter((l) => l.event === 'ask'); const qs = ownerQuestions();
  const okLines = asks.filter((l) => l.qid !== null); const refusedLines = asks.filter((l) => l.qid === null);
  assert.strictEqual(okLines.length, qs.length, `${okLines.length} ask lines, ${qs.length} questions`);
  for (const l of okLines) assert.ok(qs.includes(`q-${l.qid}.json`));
  const reasons = new Set(refusedLines.map((l) => l.reason));
  for (const r of ['plan_missing', 'request_not_possible', 'vodafone_repo', 'not_recommended']) assert.ok(reasons.has(r), `no audited ${r}`);
  assert.ok(!reasons.has('owner_home_mismatch'), 'owner_home_mismatch is never audited (HOME is not the owner home)');
  assert.ok(!reasons.has('route_dialog'), 'route_dialog is never audited');
  assert.ok(refusedLines.every((l) => l.source === 'delegation'));
  assert.ok(ownerAuditLines().filter((l) => l.event !== 'ask' && l.event !== 'refusal').length === 0);
});

// ---------- FR-016: dialog in progress (last: it leaves a dialog marker behind) ----------
function sim(o) {
  const r = spawnSync(process.execPath, [path.join(fake, 'consent-sim.cjs'), JSON.stringify({ tree, root: repo, kind: 'request', phase, tool_use: 'toolu_d56', session: 'sess_d56', ...o })], { encoding: 'utf8', env: env({}), cwd: repo });
  assert.strictEqual(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').pop());
}
t('dialog_in_progress: a pending dialog marker for the repository and kind request blocks the ask and writes nothing', () => {
  const s = sim({ cmd: 'ask', spec_size: 'L' }); assert.strictEqual(s.ok, true, JSON.stringify(s));
  refused(auditedRefusal(() => ask(['--spec-size', 'L']), 'dialog_in_progress'), 'dialog_in_progress');
});
t('dialog_in_progress: an answered dialog marker still blocks the ask and writes nothing', () => {
  const s = sim({ cmd: 'answer', spec_size: 'L', mode: 'yes', template: path.join(cases, 'consent', 'post-tool-use.answers.template.json') }); assert.strictEqual(s.ok, true, JSON.stringify(s));
  refused(auditedRefusal(() => ask(['--spec-size', 'L']), 'dialog_in_progress'), 'dialog_in_progress');
});

process.exit(failed === 0 ? 0 : 1);
