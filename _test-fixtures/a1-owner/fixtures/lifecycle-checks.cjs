'use strict';
// owner-lifecycle tests (spec 040 FR-019, FR-022, wave 3): the real CLI of the tree copy (child processes, real state
// files) with the fake clock A1_OWNER_NOW, plus the exported pure helpers. Test mode comes from the tree copy only.
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { assert, t, done, scene, lib, modeOf, fs, path } = require('./test-lib.cjs');

const S = lib('owner-store.cjs');
const L = lib('owner-lifecycle.cjs');
const TOOLS = path.join(process.env.A1_TREE, '_shared/a1-tools.cjs');
const MIN = 60000;
const T0 = Date.parse('2026-12-09T10:00:00.000Z');
const at = (min) => new Date(T0 + min * MIN).toISOString();
const newQid = () => crypto.randomBytes(16).toString('hex');
const question = (over) => ({
  version: 1, qid: newQid(), session_id: 'sess-1', repo: '/home/rob/claude-projects/some-repo', class: 'decision',
  question: 'Proceed with plan A?', options: ['yes', 'no'], recommended: 'yes', question_sha256: 'a'.repeat(64),
  created: at(0), expires: at(24 * 60), state: 'open', ...over,
});
const answerOf = (qid) => ({ version: 1, qid, question_sha256: 'a'.repeat(64), choice: 'yes', source: 'record:/x', written: at(5) });

function owner(args, env) {
  const e = { ...process.env, ...(env || {}) };
  try {
    const out = execFileSync(process.execPath, [TOOLS, 'owner', ...args], { env: e, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { rc: 0, out, err: '' };
  } catch (x) { return { rc: x.status, out: String(x.stdout || ''), err: String(x.stderr || '') }; }
}
const clock = (min) => ({ A1_OWNER_NOW: at(min) });
const seed = (label, over) => { const s = scene(label); const q = question(over); assert.ok(S.writeQuestion(q).ok); return { ...s, q }; };
const dirFiles = (dir) => fs.readdirSync(dir).sort();
const snapshotNoAudit = (dir) => dirFiles(dir).filter((f) => f !== 'owner-audit.jsonl').map((f) => `${f}:${fs.readFileSync(path.join(dir, f), 'utf8')}`).join('|');
const snapshot = (dir) => dirFiles(dir).map((f) => `${f}:${fs.readFileSync(path.join(dir, f), 'utf8')}`).join('|');

// ---- status ----
t('status prints open for an open question and leaves the store unchanged', () => {
  const { dir, q } = seed('st-open');
  const before = snapshot(dir);
  const r = owner(['status', q.qid], clock(10));
  assert.strictEqual(r.rc, 0, r.err); assert.strictEqual(r.out, 'open\n');
  assert.strictEqual(snapshot(dir), before);
});
t('status at 59 minutes prints no reminder_due', () => {
  const { q } = seed('st-59');
  const r = owner(['status', q.qid], clock(59));
  assert.strictEqual(r.out, 'open\n');
});
t('status at exactly 60 minutes prints no reminder_due (more than 60 is due)', () => {
  const { q } = seed('st-60');
  assert.strictEqual(owner(['status', q.qid], clock(60)).out, 'open\n');
});
t('status at 61 minutes prints reminder_due=yes after the state line', () => {
  const { dir, q } = seed('st-61');
  const before = snapshot(dir);
  const r = owner(['status', q.qid], clock(61));
  assert.strictEqual(r.rc, 0); assert.strictEqual(r.out, 'open\nreminder_due=yes\n');
  assert.strictEqual(snapshot(dir), before, 'status must not write');
});
t('status prints expired after 24 hours and not before', () => {
  const { q } = seed('st-exp');
  assert.strictEqual(owner(['status', q.qid], clock(24 * 60 - 1)).out.split('\n')[0], 'open');
  assert.strictEqual(owner(['status', q.qid], clock(24 * 60)).out, 'expired\n');
  assert.strictEqual(owner(['status', q.qid], clock(24 * 60 + 1)).out, 'expired\n');
});
t('status computes expiry from created, not from an edited expires field', () => {
  const { q } = seed('st-exp-edit', { expires: at(24 * 60 * 30) });
  assert.strictEqual(owner(['status', q.qid], clock(24 * 60 + 5)).out, 'expired\n');
});
t('status prints answered when an answer record exists and the question is unexpired', () => {
  const { q } = seed('st-ans');
  assert.ok(S.writeAnswer(answerOf(q.qid)).ok);
  assert.strictEqual(owner(['status', q.qid], clock(10)).out, 'answered\n');
  assert.strictEqual(owner(['status', q.qid], clock(24 * 60 + 1)).out, 'expired\n');
});
t('status prints used and withdrawn from the stored state, whatever the clock', () => {
  const a = seed('st-used', { state: 'used' });
  assert.strictEqual(owner(['status', a.q.qid], clock(24 * 60 + 9)).out, 'used\n');
  const b = seed('st-wd', { state: 'withdrawn' });
  assert.strictEqual(owner(['status', b.q.qid], clock(5)).out, 'withdrawn\n');
});
t('status of an unknown or malformed qid exits 1 with one reason; no qid exits 2', () => {
  scene('st-unknown');
  const r = owner(['status', newQid()], clock(1)); assert.strictEqual(r.rc, 1); assert.strictEqual(r.out, 'no_question\n');
  const b = owner(['status', '../etc/passwd'], clock(1)); assert.strictEqual(b.rc, 1); assert.strictEqual(b.out, 'bad_qid\n');
  assert.strictEqual(owner(['status'], clock(1)).rc, 2);
  assert.strictEqual(owner(['status', newQid(), 'extra'], clock(1)).rc, 2);
});
t('status never advises the dialog while the question is open', () => {
  const { q } = seed('st-nodialog');
  for (const m of [5, 61, 300]) assert.ok(!/dialog/i.test(owner(['status', q.qid], clock(m)).out));
});

// ---- remind ----
t('remind before the reminder is due is refused not_due and records nothing', () => {
  const { dir, q } = seed('rm-early');
  const before = snapshotNoAudit(dir);
  const r = owner(['remind', q.qid], clock(59));
  assert.strictEqual(r.rc, 1); assert.strictEqual(r.out, 'not_due\n');
  assert.strictEqual(snapshotNoAudit(dir), before);
});
t('remind at 61 minutes records one reminder and prints the marker text; status then shows no reminder_due', () => {
  const { dir, q } = seed('rm-ok');
  const r = owner(['remind', q.qid], clock(61));
  assert.strictEqual(r.rc, 0, r.err);
  assert.ok(r.out.includes(`[owner-reminder:${q.qid}]`), r.out);
  assert.ok(!/dialog/i.test(r.out), 'the reminder must not advise the dialog');
  assert.strictEqual(r.out.trim().split('\n').length, 1, 'one line of SendMessage text');
  const rf = `r-${q.qid}.json`;
  assert.ok(dirFiles(dir).includes(rf));
  assert.strictEqual(modeOf(path.join(dir, rf)), 0o600);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, rf), 'utf8')).reminded, at(61));
  assert.strictEqual(owner(['status', q.qid], clock(62)).out, 'open\n');
});
t('a second remind exits 1 already_reminded and keeps the first reminder record', () => {
  const { dir, q } = seed('rm-twice');
  assert.strictEqual(owner(['remind', q.qid], clock(61)).rc, 0);
  const before = snapshotNoAudit(dir);
  const r = owner(['remind', q.qid], clock(90));
  assert.strictEqual(r.rc, 1); assert.strictEqual(r.out, 'already_reminded\n');
  assert.strictEqual(snapshotNoAudit(dir), before);
});
t('remind leaves the question record byte for byte unchanged', () => {
  const { dir, q } = seed('rm-qkeep');
  const file = path.join(dir, `q-${q.qid}.json`); const before = fs.readFileSync(file, 'utf8');
  assert.strictEqual(owner(['remind', q.qid], clock(100)).rc, 0);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
});
t('remind is refused for expired, answered, used, withdrawn and unknown questions', () => {
  const e = seed('rm-expired'); const re = owner(['remind', e.q.qid], clock(24 * 60 + 1)); assert.strictEqual(re.rc, 1); assert.strictEqual(re.out, 'expired\n');
  const a = seed('rm-answered'); assert.ok(S.writeAnswer(answerOf(a.q.qid)).ok);
  const ra = owner(['remind', a.q.qid], clock(100)); assert.strictEqual(ra.rc, 1); assert.strictEqual(ra.out, 'answered\n');
  const u = seed('rm-used', { state: 'used' }); assert.strictEqual(owner(['remind', u.q.qid], clock(100)).out, 'used\n');
  const w = seed('rm-wd', { state: 'withdrawn' }); assert.strictEqual(owner(['remind', w.q.qid], clock(100)).out, 'withdrawn\n');
  const n = owner(['remind', newQid()], clock(100)); assert.strictEqual(n.rc, 1); assert.strictEqual(n.out, 'no_question\n');
  assert.strictEqual(owner(['remind'], clock(100)).rc, 2);
});
t('two parallel reminds: exactly one succeeds', () => {
  const { q } = seed('rm-race');
  const script = 'for i in 1 2 3; do ( node "$0" owner remind "$1" >/dev/null 2>&1; echo "rc=$?" ) & done; wait';
  const out = execFileSync('bash', ['-c', script, TOOLS, q.qid], { env: { ...process.env, ...clock(70) }, encoding: 'utf8' });
  const codes = out.trim().split('\n');
  assert.strictEqual(codes.filter((c) => c === 'rc=0').length, 1, codes.join(','));
  assert.strictEqual(codes.filter((c) => c === 'rc=1').length, 2, codes.join(','));
});

// ---- list ----
t('list prints only open questions, oldest first, with class and age', () => {
  const s = scene('ls-order');
  const old = question({ created: at(-90), class: 'decision' });
  const mid = question({ created: at(-30), class: 'approval' });
  const gone = question({ created: at(-120), state: 'withdrawn' });
  const used = question({ created: at(-100), state: 'used' });
  const expired = question({ created: at(-25 * 60) });
  const answered = question({ created: at(-20) });
  const fresh = question({ created: at(-1), class: 'info' });
  for (const q of [fresh, mid, old, gone, used, expired, answered]) assert.ok(S.writeQuestion(q).ok);
  assert.ok(S.writeAnswer(answerOf(answered.qid)).ok);
  const before = snapshot(s.dir);
  const r = owner(['list'], clock(0));
  assert.strictEqual(r.rc, 0, r.err);
  const lines = r.out.trim().split('\n');
  assert.deepStrictEqual(lines, [
    `${old.qid} class=decision age=90m`, `${mid.qid} class=approval age=30m`, `${fresh.qid} class=info age=1m`,
  ]);
  assert.strictEqual(snapshot(s.dir), before, 'list must not write');
});
t('list of an empty or missing store prints nothing and exits 0 without creating the directory', () => {
  const s = scene('ls-empty');
  const r = owner(['list'], clock(0)); assert.strictEqual(r.rc, 0); assert.strictEqual(r.out, '');
  assert.ok(!fs.existsSync(s.dir), 'list must not create the state dir');
  assert.ok(S.writeQuestion(question({ state: 'used' })).ok);
  assert.strictEqual(owner(['list'], clock(0)).out, '');
});
t('list cleans the class field through owner-text and skips unreadable records', () => {
  const s = scene('ls-clean');
  const q = question({ class: 'dec\nision\u202e\u0000x', created: at(-2) });
  assert.ok(S.writeQuestion(q).ok);
  fs.writeFileSync(path.join(s.dir, `q-${newQid()}.json`), 'not json', { mode: 0o600 });
  fs.writeFileSync(path.join(s.dir, 'notes.txt'), 'x', { mode: 0o600 });
  const r = owner(['list'], clock(0));
  assert.strictEqual(r.rc, 0); const lines = r.out.trim().split('\n');
  assert.strictEqual(lines.length, 1);
  assert.strictEqual(lines[0], `${q.qid} class=dec?ision??x age=2m`);
  assert.ok(!/[\u0000-\u0009\u000b-\u001f\u202e]/.test(r.out));
});
t('list with an argument exits 2', () => { scene('ls-usage'); assert.strictEqual(owner(['list', 'x'], clock(0)).rc, 2); });
t('list of an unsafe store exits 1 store_unsafe', () => {
  const s = scene('ls-unsafe'); assert.ok(S.writeQuestion(question()).ok);
  fs.chmodSync(s.dir, 0o755);
  const r = owner(['list'], clock(0)); assert.strictEqual(r.rc, 1); assert.strictEqual(r.out, 'store_unsafe\n');
  fs.chmodSync(s.dir, 0o700);
});

// ---- clock (D-1) ----
t('A1_OWNER_NOW is honoured only in test mode: the live module ignores it', () => {
  const { q } = seed('clk-live');
  const live = path.join(process.env.A1_REPO_ROOT, '_shared/lib/xprov-owner-home.cjs');
  assert.strictEqual(require(live).TEST_MODE, undefined);
  const r = L.nowMs({ env: { A1_OWNER_NOW: at(500) }, testMode: false });
  assert.ok(Math.abs(r.ms - Date.now()) < 5000, 'outside test mode the real clock is used');
  assert.strictEqual(L.nowMs({ env: { A1_OWNER_NOW: at(500) }, testMode: true }).ms, T0 + 500 * MIN);
  assert.ok(q);
});
t('an unparseable A1_OWNER_NOW in test mode is refused bad_clock, never falls back to the real clock', () => {
  const { q } = seed('clk-bad');
  const r = owner(['status', q.qid], { A1_OWNER_NOW: 'yesterday-ish' });
  assert.strictEqual(r.rc, 1); assert.strictEqual(r.out, 'bad_clock\n');
});
t('the lifecycle module spawns nothing and reads no answer text', () => {
  const src = fs.readFileSync(path.join(process.env.A1_REPO_ROOT, '_shared/lib/owner-lifecycle.cjs'), 'utf8');
  assert.ok(!/child_process/.test(src));
});

// ---- remind audit (orchestrator decision, wave 4) ----
const auditOf = (dir) => { const f = path.join(dir, 'owner-audit.jsonl'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter((l) => l).map((l) => JSON.parse(l)) : []; };
t('remind success writes one audit line (event remind, ok, sha, no question text)', () => {
  const { dir, q } = seed('rm-aud1');
  assert.strictEqual(owner(['remind', q.qid], clock(61)).rc, 0);
  const log = auditOf(dir);
  assert.strictEqual(log.length, 1, JSON.stringify(log));
  assert.strictEqual(log[0].event, 'remind'); assert.strictEqual(log[0].reason, 'ok');
  assert.strictEqual(log[0].qid, q.qid); assert.strictEqual(log[0].question_sha256, q.question_sha256);
  assert.ok(!fs.readFileSync(path.join(dir, 'owner-audit.jsonl'), 'utf8').includes('plan A'));
});
t('remind refusals write one audit line each (not_due, already_reminded, unknown qid, bad qid)', () => {
  const { dir, q } = seed('rm-aud2');
  owner(['remind', q.qid], clock(30));
  assert.strictEqual(owner(['remind', q.qid], clock(61)).rc, 0);
  owner(['remind', q.qid], clock(90));
  const ghost = newQid();
  owner(['remind', ghost], clock(90));
  owner(['remind', 'not-a-qid'], clock(90));
  const log = auditOf(dir);
  assert.deepStrictEqual(log.map((l) => `${l.event}:${l.reason}`), ['remind:not_due', 'remind:ok', 'remind:already_reminded', 'remind:no_question', 'remind:bad_qid']);
  assert.strictEqual(log[3].qid, ghost); assert.strictEqual(log[4].qid, null);
});
t('a usage error (no qid) writes no audit line', () => {
  const { dir } = seed('rm-aud3');
  assert.strictEqual(owner(['remind'], clock(90)).rc, 2);
  assert.deepStrictEqual(auditOf(dir), []);
});

// ---- backlog 2: a write gate whose creator died ----
const DEAD_PID = '4294967297';
const gateOf = (dir, kind, qid, pid, ageS) => { const g = path.join(dir, `w-${kind}-${qid}.json`); fs.writeFileSync(g, pid, { mode: 0o600 }); const t0 = (Date.now() / 1000) - (ageS === undefined ? 120 : ageS); fs.utimesSync(g, t0, t0); return g; };
t('status names a gate of a dead writer (gate_stale) and the way out; a live or empty gate is not reported', () => {
  const { dir, q } = seed('gs-status');
  assert.strictEqual(owner(['status', q.qid], clock(10)).out, 'open\n');
  const g = gateOf(dir, 'a', q.qid, DEAD_PID);
  assert.strictEqual(owner(['status', q.qid], clock(10)).out, `open\ngate_stale=a\ngate_clear=owner clear-gate ${q.qid}\n`);
  fs.writeFileSync(g, String(process.pid)); assert.strictEqual(owner(['status', q.qid], clock(10)).out, 'open\n');   // a live pid: a writer in flight
  fs.writeFileSync(g, ''); const t1 = (Date.now() / 1000); fs.utimesSync(g, t1, t1); assert.strictEqual(owner(['status', q.qid], clock(10)).out, 'open\n');   // empty and young: its creator is between open and write
});
t('a dead-pid gate younger than a minute is not stale (a writer of another PID namespace reads as dead), an old empty one is', () => {
  const { dir, q } = seed('gs-age');
  const g = gateOf(dir, 'a', q.qid, DEAD_PID, 5);
  assert.strictEqual(owner(['status', q.qid], clock(10)).out, 'open\n');
  let r = owner(['clear-gate', q.qid], clock(10)); assert.strictEqual(r.rc, 1); assert.ok(fs.existsSync(g));
  fs.writeFileSync(g, ''); const old = (Date.now() / 1000) - 120; fs.utimesSync(g, old, old);
  assert.ok(owner(['status', q.qid], clock(10)).out.includes('gate_stale=a'));
  r = owner(['clear-gate', q.qid], clock(10)); assert.strictEqual(r.out, 'cleared=1\n'); assert.ok(!fs.existsSync(g));
});
t('clear-gate leaves no private name behind and does not count a gate it could not remove', () => {
  const { dir, q } = seed('gs-clean');
  gateOf(dir, 'a', q.qid, DEAD_PID);
  assert.strictEqual(owner(['clear-gate', q.qid], clock(10)).out, 'cleared=1\n');
  assert.deepStrictEqual(dirFiles(dir).filter((f) => f.includes('clear-') || f.startsWith('w-')), []);
});
t('clear-gate removes the gate of a dead writer, audits it, and the record can be written again', () => {
  const { dir, q } = seed('gs-clear');
  const g = gateOf(dir, 'a', q.qid, DEAD_PID);
  assert.deepStrictEqual(S.writeAnswer(answerOf(q.qid)), { ok: false, reason: 'busy' });
  const r = owner(['clear-gate', q.qid], clock(10));
  assert.strictEqual(r.rc, 0, r.err); assert.strictEqual(r.out, 'cleared=1\n');
  assert.ok(!fs.existsSync(g));
  assert.deepStrictEqual(S.writeAnswer(answerOf(q.qid)), { ok: true });
  assert.ok(fs.readFileSync(path.join(dir, 'owner-audit.jsonl'), 'utf8').includes('"event":"clear_gate"'));
});
t('clear-gate never removes the gate of a live writer or an empty one, and answers no_stale_gate', () => {
  const { dir, q } = seed('gs-live');
  const g = gateOf(dir, 'a', q.qid, String(process.pid));
  let r = owner(['clear-gate', q.qid], clock(10)); assert.strictEqual(r.rc, 1); assert.strictEqual(r.out, 'no_stale_gate\n'); assert.ok(fs.existsSync(g));
  fs.writeFileSync(g, ''); r = owner(['clear-gate', q.qid], clock(10)); assert.strictEqual(r.rc, 1); assert.ok(fs.existsSync(g));
});
t('clear-gate touches only the gates of the named question and refuses a bad qid and extra arguments', () => {
  const { dir, q } = seed('gs-other');
  const other = newQid(); const og = gateOf(dir, 'q', other, DEAD_PID); const mine = gateOf(dir, 'q', q.qid, DEAD_PID);
  assert.strictEqual(owner(['clear-gate', q.qid], clock(10)).out, 'cleared=1\n');
  assert.ok(fs.existsSync(og) && !fs.existsSync(mine));
  assert.strictEqual(owner(['clear-gate', 'nope'], clock(10)).out, 'bad_qid\n');
  assert.strictEqual(owner(['clear-gate'], clock(10)).rc, 2); assert.strictEqual(owner(['clear-gate', q.qid, 'x'], clock(10)).rc, 2);
});
t('clear-gate does not follow or remove a gate that is a symlink', () => {
  const { dir, q } = seed('gs-link');
  const victim = path.join(dir, 'victim.txt'); fs.writeFileSync(victim, 'keep', { mode: 0o600 });
  const g = path.join(dir, `w-a-${q.qid}.json`); fs.symlinkSync(victim, g);
  assert.strictEqual(owner(['clear-gate', q.qid], clock(10)).rc, 1);
  assert.ok(fs.lstatSync(g).isSymbolicLink()); assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'keep');
});

done();
