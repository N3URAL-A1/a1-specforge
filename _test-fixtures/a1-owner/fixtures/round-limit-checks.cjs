'use strict';
// Owner question class `round-limit` and `review round --qid | --dialog-unverified` (bug
// 2026-12-22-review-round-limit-self-passable). Every case runs the real CLI of the tree copy in a scratch git repo.
// Negative --qid cases seed question, pin and answer through the store (the way `owner answer` leaves them) and prove
// that the refusal did NOT consume the question and wrote no proof line.
const { execFileSync, spawnSync } = require('child_process');
const { assert, t, done, scene, lib, fs, path, mkWork } = require('./test-lib.cjs');
const V = require('./verify-lib.cjs');
const O = require('./orch-lib.cjs');

const S = lib('owner-store.cjs');
const T = lib('owner-text.cjs');
const PROC = lib('owner-proctree.cjs');
const TOOLS = path.join(process.env.A1_TREE, '_shared/a1-tools.cjs');
const OPTIONS = ['simplify', 'split', 'accept'];
const SCOPE = 'phase-x';
const GIT_ID = ['-c', 'user.name=fx', '-c', 'user.email=fx@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null'];
const NOW_MIN = 10;

function newRepo(label) {
  const repo = path.join(mkWork(label), 'repo');
  fs.mkdirSync(repo);
  execFileSync('git', ['-C', repo, 'init', '-q']);
  execFileSync('git', ['-C', repo, ...GIT_ID, 'commit', '-q', '--allow-empty', '-m', 'base']);
  return fs.realpathSync(repo);
}

/** One `review round` call. env.A1_HOST_ID is a fixture value unless a case asks for the orchestrator route. */
function round(repo, args, extra) {
  const env = { ...O.ownerEnvForTest({ A1_OWNER_NOW: V.at(NOW_MIN), ...(extra || {}) }), PATH: process.env.PATH };
  if (!(extra && extra.A1_HOST_ID)) env.A1_HOST_ID = 'fixture-host';
  const r = spawnSync(process.execPath, [TOOLS, 'review', 'round', ...args], { cwd: repo, encoding: 'utf8', env });
  let json = {};
  try { json = JSON.parse(r.stdout); } catch (_e) { /* a case asserts on rc and reason */ }
  return { rc: r.status, out: r.stdout || '', err: r.stderr || '', json };
}

const logOf = (repo, scope) => {
  const f = path.join(repo, '.a1/phases', scope, 'gate-log.jsonl');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};
const proofLines = (repo, scope) => logOf(repo, scope).filter((r) => 'round_proof' in r || 'round_decision' in r);

/** Two plan rounds without a pass: a decision is pending in the scope. */
function pending(repo, scope) {
  const call = ['--kind', 'plan', '--blockers', '1', '--majors', '0', '--phase', scope || SCOPE];
  assert.strictEqual(round(repo, call).rc, 0);
  assert.strictEqual(round(repo, call).rc, 1);
}

/** Two --findings pr rounds: a decision is pending; the last round has a BLOCKER when asked. */
function pendingPr(repo, scope, blocker) {
  const dir = path.join(repo, '.a1-review');
  fs.mkdirSync(dir, { recursive: true });
  for (const n of [1, 2]) {
    execFileSync('git', ['-C', repo, ...GIT_ID, 'commit', '-q', '--allow-empty', '-m', `r${n}`]);
    const head = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const entry = { source: 'reinhard', class: 'fail-open', title: 't', file: 'a.cjs', line: 1, detail: 'd' };
    const doc = { schema_version: 2, head_sha: head, summary: 's', blocker: blocker && n === 2 ? [entry] : [], major: [entry], minor: [], source_counts: {}, merged_count: 0 };
    fs.writeFileSync(path.join(dir, 'findings.json'), JSON.stringify(doc));
    const r = round(repo, ['--kind', 'pr', '--findings', head, '--phase', scope]);
    assert.strictEqual(r.rc, n === 1 ? 0 : 1, r.out + r.err);
    if (n === 1) sweep(repo, scope, blocker);
  }
}

function sweep(repo, scope) {
  const entry = { key: '1.1', class: 'fail-open', fixed: false };
  fs.writeFileSync(path.join(repo, '.a1-review', 'sweep-1.json'), JSON.stringify({ entries: [entry], fix_diff_rechecked: true }));
  const env = { ...process.env, A1_HOST_ID: 'fixture-host' };
  const r = spawnSync(process.execPath, [TOOLS, 'review', 'sweep', '--kind', 'pr', '--round', '1', '--file', 'sweep-1.json', '--phase', scope], { cwd: repo, encoding: 'utf8', env });
  assert.strictEqual(r.status, 0, `sweep: ${r.stdout}${r.stderr}`);
}

/** A question of the class as `owner ask` stores it, a pin of this process and an answer record. o overrides each part. */
function seed(label, repo, o = {}) {
  const sc = scene(label);
  const vault = O.mkVault(path.dirname(sc.dir));
  const cls = o.cls || 'round-limit';
  const base = { question: `Review round limit: scope ${o.scope || SCOPE}`, options: o.options || OPTIONS, recommended: (o.options || OPTIONS)[0] };
  const binding = { repo: o.repo || repo, scope: o.scope || SCOPE, kind: o.kind || 'plan' };
  const rec = {
    version: 1, qid: S.newQid(), session_id: 's-1', repo: binding.repo, class: cls, ...base, question_sha256: T.sha256Question(base),
    created: V.at(0), expires: V.at(24 * 60), state: 'open', ...(cls === 'round-limit' ? { binding } : {}),
  };
  assert.deepStrictEqual(S.writeQuestion(rec), { ok: true });
  S.writePin({ version: 1, oskar_id: 'oskar-9', pinned: V.at(1), pane_pid: V.PANE_PID, pane_start: V.PANE_START, lineage: V.lineageOf() });
  if (o.answer !== null) {
    const a = { version: 1, qid: rec.qid, question_sha256: rec.question_sha256, choice: o.choice || 'split', ...(o.text ? { text: o.text } : {}),
      source: V.ROBERT, vault_root: vault.root, oskar_id: 'oskar-9', lineage: V.lineageOf(), answered: V.at(5) };
    assert.deepStrictEqual(S.writeAnswer(a), { ok: true });
  }
  return { qid: rec.qid, dir: sc.dir };
}

const stateOf = (qid) => S.readQuestion(qid).record.state;
const QID = (qid, extra) => ['--kind', 'plan', '--qid', qid, ...(extra || []), '--phase', SCOPE];

/** The call is refused with `reason`, the question keeps its state and the log gets no decision line. */
function refused(repo, args, reason, q, state, env) {
  const r = round(repo, args, env);
  assert.strictEqual(r.rc, 2, r.out + r.err);
  assert.strictEqual(r.json.reason, reason, r.out + r.err);
  if (q) assert.strictEqual(stateOf(q), state || 'open', 'the question was consumed by a refused call');
  assert.deepStrictEqual(proofLines(repo, args[args.indexOf('--phase') + 1]), []);
  return r;
}

const repo = newRepo('rl-neg');
pending(repo);

t('a forged qid is refused no_question', () => {
  scene('rl-forged');
  refused(repo, QID('f'.repeat(32)), 'no_question');
});
t('an unanswered question is refused no_answer_record and stays open', () => {
  const q = seed('rl-unanswered', repo, { answer: null });
  refused(repo, QID(q.qid), 'no_answer_record', q.qid);
});
t('an expired answer is refused expired', () => {
  const q = seed('rl-expired', repo);
  refused(repo, QID(q.qid), 'expired', q.qid, 'open', { A1_OWNER_NOW: V.at(25 * 60) });
});
t('an already used question is refused already_used', () => {
  const q = seed('rl-used', repo);
  assert.strictEqual(S.transition(q.qid, 'open', 'used').ok, true);
  refused(repo, QID(q.qid), 'already_used', q.qid, 'used');
});
t('a question of class decision (no binding) is refused wrong_class', () => {
  const q = seed('rl-class', repo, { cls: 'decision' });
  refused(repo, QID(q.qid), 'wrong_class', q.qid);
});
for (const [name, over] of [['scope', { scope: 'other-phase' }], ['kind', { kind: 'pr' }], ['repository', { repo: '/nonexistent/repo' }]]) {
  t(`a question bound to another ${name} is refused binding_mismatch`, () => {
    const q = seed(`rl-bind-${name}`, repo, over);
    refused(repo, QID(q.qid), 'binding_mismatch', q.qid);
  });
}
t('an `other` free-text answer is refused choice_not_a_decision', () => {
  const q = seed('rl-other', repo, { choice: 'other', text: 'accept' });
  refused(repo, QID(q.qid), 'choice_not_a_decision', q.qid);
});
t('--decision that differs from the verified label is refused decision_mismatch', () => {
  const q = seed('rl-differs', repo, { choice: 'split' });
  refused(repo, QID(q.qid, ['--decision', 'accept']), 'decision_mismatch', q.qid);
});
t('a transcript without the peer envelope is refused peer_mismatch', () => {
  const q = seed('rl-transcript', repo);
  const file = path.join(mkWork('rl-tr'), 't.jsonl');
  fs.writeFileSync(file, '{"type":"user","message":{"content":"[owner-answer] yes"}}\n');
  refused(repo, QID(q.qid, ['--transcript', file]), 'peer_mismatch', q.qid);
});
const queuedTranscript = (qid, from) => {
  const file = path.join(mkWork('rl-queued'), 't.jsonl');
  const entry = JSON.parse(fs.readFileSync(path.join(__dirname, 'transcripts', 'queued-valid.jsonl'), 'utf8'));
  const origin = { ...entry.attachment.origin, from, body: `[owner-answer:${qid}]` };
  fs.writeFileSync(file, `${JSON.stringify({ ...entry, attachment: { ...entry.attachment, origin } })}\n`);
  return file;
};
t('a queued envelope from another sender is refused peer_mismatch', () => {
  const q = seed('rl-queued-other', repo);
  refused(repo, QID(q.qid, ['--transcript', queuedTranscript(q.qid, 'oskar-8')]), 'peer_mismatch', q.qid);
});
t('a queued envelope of the pinned Oskar records the decision', () => {
  const r2 = newRepo('rl-queued-ok');
  pending(r2);
  const q = seed('rl-queued-ok-q', r2, { choice: 'split' });
  const r = round(r2, QID(q.qid, ['--transcript', queuedTranscript(q.qid, 'oskar-9')]));
  assert.strictEqual(r.rc, 0, r.out + r.err);
  assert.deepStrictEqual([r.json.decision, r.json.proof], ['split', 'owner-verified']);
  assert.strictEqual(stateOf(q.qid), 'used');
});
t('--qid together with --dialog-unverified or counts is mixed_call; --transcript needs --qid', () => {
  const q = seed('rl-mixed', repo);
  refused(repo, QID(q.qid, ['--dialog-unverified']), 'mixed_call', q.qid);
  refused(repo, QID(q.qid, ['--blockers', '0']), 'mixed_call', q.qid);
  refused(repo, ['--kind', 'plan', '--decision', 'split', '--transcript', '/tmp/x', '--phase', SCOPE], 'mixed_call', q.qid);
});
t('no decision pending: a valid qid is refused and stays open', () => {
  const fresh = newRepo('rl-nopending');
  const q = seed('rl-nopending-q', fresh);
  refused(fresh, QID(q.qid), 'no_decision_pending', q.qid);
});
t('a valid qid records the verified label once: proof and qid on the gate line, question used, second use already_used', () => {
  const r2 = newRepo('rl-ok');
  pending(r2);
  const q = seed('rl-ok-q', r2, { choice: 'split' });
  const r = round(r2, QID(q.qid));
  assert.strictEqual(r.rc, 0, r.out + r.err);
  assert.strictEqual(r.json.decision, 'split');
  assert.strictEqual(r.json.proof, 'owner-verified');
  assert.ok(r.json.scope_first_seen, 'scope_first_seen');
  const line = logOf(r2, SCOPE).pop();
  assert.deepStrictEqual([line.round_decision, line.round_proof, line.round_qid], ['split', 'owner-verified', q.qid]);
  assert.strictEqual(stateOf(q.qid), 'used');
  const audit = fs.readFileSync(path.join(q.dir, 'owner-audit.jsonl'), 'utf8');
  assert.ok(audit.includes('"verify"') && audit.includes(q.qid), audit);
  pending(r2);
  const again = round(r2, QID(q.qid));
  assert.strictEqual(again.json.reason, 'already_used', again.out);
});
t('pr accept with an open BLOCKER stays refused with a verified answer, and the qid is not consumed', () => {
  const r3 = newRepo('rl-pr');
  pendingPr(r3, 'pr-3', true);
  const q = seed('rl-pr-q', r3, { scope: 'pr-3', kind: 'pr', choice: 'accept' });
  const r = round(r3, ['--kind', 'pr', '--qid', q.qid, '--phase', 'pr-3']);
  assert.strictEqual(r.json.reason, 'blocker_not_acceptable', r.out + r.err);
  assert.strictEqual(stateOf(q.qid), 'open');
});

t('store: a round-limit question without a binding, with other options or an extra binding key is refused bad_record', () => {
  scene('rl-store');
  const base = { question: 'q', options: OPTIONS, recommended: 'split' };
  const rec = { version: 1, qid: S.newQid(), session_id: 's', repo: '/r', class: 'round-limit', ...base, question_sha256: T.sha256Question(base), created: V.at(0), expires: V.at(60), state: 'open' };
  const good = { repo: '/r', scope: 'pr-1', kind: 'pr' };
  for (const bad of [rec, { ...rec, binding: { ...good, extra: 1 } }, { ...rec, binding: { ...good, kind: 'x' } }, { ...rec, binding: { ...good, scope: '../x' } }, { ...rec, binding: good, options: ['yes', 'no'] }]) {
    assert.strictEqual(S.writeQuestion(bad).reason, 'bad_record', JSON.stringify(bad));
  }
  assert.deepStrictEqual(S.writeQuestion({ ...rec, binding: good }), { ok: true });
});

// ---- the orchestrator route: the pin names the fake pane, so `owner ask` and the dialog refusal see route=oskar ----
function pinPane() {
  const pid = Number(O.tmux('list-panes', '-t', '=orchestrator', '-F', '#{pane_pid}').split('\n')[0]);
  const lineage = { pane_pid: pid, matched_pid: pid, cli_pid: process.pid, uid: process.geteuid() };
  assert.strictEqual(S.writePin({ version: 1, oskar_id: 'oskar-9', pinned: V.at(1), pane_pid: pid, pane_start: PROC.readStartTime(pid), lineage }).ok, true);
}
const ORCH = { A1_HOST_ID: 'aiserver' };
const records = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.startsWith('q-')) : []);
const ask = (args, env) => O.outside(['ask', '--class', 'round-limit', ...args], { A1_OWNER_NOW: V.at(0), ...(env || ORCH) });
const ASK = (r, over) => { const a = { scope: SCOPE, kind: 'plan', recommended: 'split', repo: r, ...over }; return Object.entries(a).flatMap(([k, v]) => (v === null ? [] : [`--${k}`, v])); };

t('dialog route refused while the orchestrator answers: qid_required names the owner ask call, nothing recorded', () => {
  scene('rl-oskar-dialog');
  pinPane();
  const r = refused(repo, ['--kind', 'plan', '--decision', 'split', '--dialog-unverified', '--phase', SCOPE], 'qid_required', null, null, ORCH);
  assert.ok(r.json.ask.includes('owner ask --class round-limit') && r.json.ask.includes(`--scope ${SCOPE}`) && r.json.ask.includes('--kind plan'), r.out);
});
t('owner ask --class round-limit writes the bound question with the fixed options; dialog route writes nothing', () => {
  const sc = scene('rl-ask');
  pinPane();
  const sub = path.join(repo, 'sub');
  fs.mkdirSync(sub, { recursive: true });
  const off = ask(ASK(sub), { A1_HOST_ID: 'fixture-host' });
  assert.strictEqual(off.rc, 3, off.out);
  assert.deepStrictEqual(records(sc.dir), []);
  const r = ask([...ASK(sub), '--question', 'open: two BLOCKERs']);
  assert.strictEqual(r.rc, 0, r.out);
  const rec = S.readQuestion(r.out.match(/\[owner-question:([0-9a-f]{32})\]/)[1]).record;
  assert.strictEqual(rec.class, 'round-limit');
  assert.deepStrictEqual(rec.binding, { repo, scope: SCOPE, kind: 'plan' });
  assert.deepStrictEqual(rec.options, OPTIONS);
  assert.ok(rec.question.includes(SCOPE) && rec.question.includes('plan') && rec.question.includes('two BLOCKERs'), rec.question);
});
t('owner ask refuses --option, a missing scope, a bad scope or kind, a foreign recommendation and a non-repository', () => {
  const sc = scene('rl-ask-bad');
  pinPane();
  const plain = mkWork('rl-nogit');
  const bad = [[...ASK(repo), '--option', 'yes'], ASK(repo, { scope: null }), ASK(repo, { scope: '../x' }), ASK(repo, { kind: 'x' }), ASK(repo, { recommended: 'yes' }), ASK(plain)];
  for (const args of bad) {
    const r = ask(args);
    assert.strictEqual(r.rc, 2, `${args.join(' ')}: ${r.out}`);
  }
  const stray = O.outside(['ask', '--question', 'q', '--option', 'a', '--option', 'b', '--recommended', 'a', '--scope', 'x'], ORCH);
  assert.strictEqual(stray.rc, 2, stray.out);
  assert.deepStrictEqual(records(sc.dir), []);
});
t('owner ask refuses a context that does not fit behind the fixed sentence and names the limit; the longest fitting one is kept whole', () => {
  const sc = scene('rl-ask-long');
  pinPane();
  const over = ask([...ASK(repo), '--question', 'x'.repeat(300)]);
  assert.strictEqual(over.rc, 2, over.out);
  const limit = Number((over.out.match(/at most (\d+) characters/) || [])[1]);
  assert.ok(limit > 0 && limit < 300, over.out);
  assert.strictEqual(ask([...ASK(repo), '--question', 'y'.repeat(limit + 1)]).rc, 2);
  assert.deepStrictEqual(records(sc.dir), []);
  const fit = ask([...ASK(repo), '--question', 'z'.repeat(limit)]);
  assert.strictEqual(fit.rc, 0, fit.out);
  const rec = S.readQuestion(fit.out.match(/\[owner-question:([0-9a-f]{32})\]/)[1]).record;
  assert.ok(rec.question.endsWith(` ${'z'.repeat(limit)}`) && rec.question.length === 300, `${rec.question.length}`);
});
t('the dialog line of an aiserver host without a pin records round_route pin_missing', () => {
  scene('rl-nopin');
  const r5 = newRepo('rl-route');
  pending(r5);
  const r = round(r5, ['--kind', 'plan', '--decision', 'split', '--dialog-unverified', '--phase', SCOPE], ORCH);
  assert.strictEqual(r.rc, 0, r.out + r.err);
  assert.strictEqual(logOf(r5, SCOPE).pop().round_route, 'pin_missing');
});
// ---- no card while no decision is pending (bug 2026-12-25-round-limit-card-without-decision) ----
const planRound = (r, blockers) => round(r, ['--kind', 'plan', '--blockers', String(blockers), '--majors', '0', '--phase', SCOPE]);
const auditOf = (dir) => {
  const f = path.join(dir, 'owner-audit.jsonl');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
};

/** `owner ask` is refused with `reason`: exit 2, no route line, no record, exactly one audit line `refusal`. */
function cardRefused(label, args, reason, env) {
  const sc = scene(label);
  pinPane();
  const r = ask(args, env);
  assert.strictEqual(r.rc, 2, r.out);
  assert.ok(r.out.includes(reason), r.out);
  assert.ok(!/^(route=|\[owner-question:)/m.test(r.out), r.out);
  assert.ok(!/^\s+at /m.test(r.out), r.out);
  assert.deepStrictEqual(records(sc.dir), []);
  assert.deepStrictEqual(auditOf(sc.dir).map((a) => [a.event, a.reason]), [['refusal', reason]]);
  return r;
}
function cardStored(label, args) {
  scene(label);
  pinPane();
  const r = ask(args);
  assert.strictEqual(r.rc, 0, r.out);
  return S.readQuestion(r.out.match(/\[owner-question:([0-9a-f]{32})\]/)[1]).record;
}

t('card refused no_decision_pending without a gate log, on the orchestrator route and on the dialog route', () => {
  const r = newRepo('rl-card-0');
  cardRefused('rl-card-0q', ASK(r), 'no_decision_pending');
  cardRefused('rl-card-0d', ASK(r), 'no_decision_pending', { A1_HOST_ID: 'fixture-host' });
  assert.ok(!fs.existsSync(path.join(r, '.a1')), 'the check wrote into the repository');
});
t('card refused after one booked round, stored after two; the check writes no line and takes no gate-log lock', () => {
  const r = newRepo('rl-card-12');
  assert.strictEqual(planRound(r, 1).rc, 0);
  cardRefused('rl-card-1q', ASK(r), 'no_decision_pending');
  assert.strictEqual(planRound(r, 1).rc, 1);
  const file = path.join(r, '.a1/phases', SCOPE, 'gate-log.jsonl');
  const before = fs.readFileSync(file, 'utf8');
  const lock = path.join(r, '.git', 'a1-gate-log.lock.d');
  fs.mkdirSync(lock); // another call holds the lock: a check that wants it cannot read
  assert.strictEqual(cardStored('rl-card-2q', ASK(r)).binding.repo, r);
  assert.ok(fs.existsSync(lock), 'the lock of the other call is gone');
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
});
t('card refused after a pass ended the streak and after a recorded decision', () => {
  const passed = newRepo('rl-card-pass');
  assert.deepStrictEqual([planRound(passed, 1).rc, planRound(passed, 0).rc, planRound(passed, 1).rc], [0, 0, 0]);
  cardRefused('rl-card-pass-q', ASK(passed), 'no_decision_pending');
  const decided = newRepo('rl-card-dec');
  pending(decided);
  assert.strictEqual(round(decided, ['--kind', 'plan', '--decision', 'split', '--dialog-unverified', '--phase', SCOPE]).rc, 0);
  cardRefused('rl-card-dec-q', ASK(decided), 'no_decision_pending');
});
t('two rounds of another scope or another kind do not count', () => {
  const r = newRepo('rl-card-other');
  pending(r);
  cardRefused('rl-card-scope', ASK(r, { scope: 'other-phase' }), 'no_decision_pending');
  cardRefused('rl-card-kind', ASK(r, { kind: 'pr' }), 'no_decision_pending');
});
t('a gate log whose chain does not verify refuses the card untrusted_log', () => {
  const r = newRepo('rl-card-broken');
  pending(r);
  const file = path.join(r, '.a1/phases', SCOPE, 'gate-log.jsonl');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"round_blockers":1', '"round_blockers":2'));
  cardRefused('rl-card-broken-q', ASK(r), 'untrusted_log');
});
t('pr accept with an open BLOCKER is refused blocker_not_acceptable; simplify and accept without a BLOCKER are stored', () => {
  const blocked = newRepo('rl-card-blocker');
  pendingPr(blocked, 'pr-3', true);
  const over = { scope: 'pr-3', kind: 'pr' };
  cardRefused('rl-card-blocker-a', ASK(blocked, { ...over, recommended: 'accept' }), 'blocker_not_acceptable');
  assert.strictEqual(cardStored('rl-card-blocker-s', ASK(blocked, { ...over, recommended: 'simplify' })).recommended, 'simplify');
  const majors = newRepo('rl-card-majors');
  pendingPr(majors, 'pr-4', false);
  assert.strictEqual(cardStored('rl-card-majors-a', ASK(majors, { scope: 'pr-4', kind: 'pr', recommended: 'accept' })).recommended, 'accept');
});
t('a linked worktree is judged by its own gate log, not by the one of the main checkout', () => {
  const addWorktree = (main, label) => {
    const wt = path.join(mkWork(label), 'wt');
    execFileSync('git', ['-C', main, ...GIT_ID, 'worktree', 'add', '-q', '--detach', wt]);
    return fs.realpathSync(wt);
  };
  const main = newRepo('rl-card-main');
  const wt = addWorktree(main, 'rl-card-wt');
  pending(wt);
  cardRefused('rl-card-main-q', ASK(main), 'no_decision_pending');
  assert.strictEqual(cardStored('rl-card-wt-q', ASK(wt)).binding.repo, wt);
  const main2 = newRepo('rl-card-main2');
  const wt2 = addWorktree(main2, 'rl-card-wt2');
  pending(main2);
  cardRefused('rl-card-wt2-q', ASK(wt2), 'no_decision_pending');
});
// ---- the check itself fails: exit 2 with a named reason, never a card ----
const REAL_GIT = process.env.PATH.split(':').map((d) => path.join(d, 'git')).find((f) => fs.existsSync(f));
/** A directory holding only a `git` that does `act` for the calls matching `pattern` and is the real git else. */
function fakeGit(label, pattern, act) {
  const dir = mkWork(label);
  fs.writeFileSync(path.join(dir, 'git'), `#!/bin/sh\ncase "$*" in ${pattern}) ${act};; esac\nexec '${REAL_GIT}' "$@"\n`, { mode: 0o755 });
  return dir;
}
const GIT_CALLS = [['toplevel', '*--show-toplevel*'], ['untracked', '*"ls-files -o"*'], ['tracked', '*--error-unmatch*']];

t('git missing from PATH refuses the card untrusted_log', () => {
  const r = newRepo('rl-fail-nogit');
  pending(r);
  cardRefused('rl-fail-nogit-q', ASK(r), 'untrusted_log', { ...ORCH, PATH: mkWork('rl-empty-path') });
});
t('each of the three git calls with an error exit or killed by a signal refuses the card untrusted_log', () => {
  const r = newRepo('rl-fail-git');
  pending(r);
  assert.strictEqual(cardStored('rl-fail-git-ok', ASK(r)).binding.repo, r);
  for (const [name, pattern] of GIT_CALLS) {
    for (const [how, act] of [['exit', 'exit 128'], ['kill', 'kill -KILL $$']]) {
      const dir = fakeGit(`rl-git-${name}-${how}`, pattern, act);
      cardRefused(`rl-fail-${name}-${how}`, ASK(r), 'untrusted_log', { ...ORCH, PATH: dir });
    }
  }
});
t('a gate log that is a link refuses the card untrusted_log', () => {
  const r = newRepo('rl-fail-link');
  pending(r);
  const file = path.join(r, '.a1/phases', SCOPE, 'gate-log.jsonl');
  const moved = path.join(mkWork('rl-link-target'), 'gate-log.jsonl');
  fs.renameSync(file, moved);
  fs.symlinkSync(moved, file);
  cardRefused('rl-fail-link-q', ASK(r), 'untrusted_log');
});
t('an unexpected exception in the check refuses the card round_check_failed, without a stack trace', () => {
  const r = newRepo('rl-fail-throw');
  pending(r);
  const tree = mkWork('rl-throw-tree');
  fs.cpSync(path.join(process.env.A1_TREE, '_shared'), path.join(tree, '_shared'), { recursive: true });
  const file = path.join(tree, '_shared/lib/review-round.cjs');
  const head = 'function decisionRefusal(root, scope, kind, decision) {';
  const source = fs.readFileSync(file, 'utf8');
  assert.strictEqual(source.split(head).length, 2, 'the anchor of the planted throw');
  fs.writeFileSync(file, source.replace(head, () => `${head}\n  throw new TypeError('planted');`));
  const sc = scene('rl-fail-throw-q');
  pinPane();
  const res = spawnSync(process.execPath, [path.join(tree, '_shared/a1-tools.cjs'), 'owner', 'ask', '--class', 'round-limit', ...ASK(r)],
    { encoding: 'utf8', env: { PATH: process.env.PATH, ...O.ownerEnvForTest({ A1_OWNER_NOW: V.at(0), ...ORCH }) } });
  const out = `${res.stdout}${res.stderr}`;
  assert.strictEqual(res.status, 2, out);
  assert.ok(out.includes('round_check_failed'), out);
  assert.ok(!/^(route=|\[owner-question:)/m.test(out) && !/^\s+at /m.test(out), out);
  assert.deepStrictEqual(records(sc.dir), []);
  assert.deepStrictEqual(auditOf(sc.dir).map((a) => [a.event, a.reason]), [['refusal', 'round_check_failed']]);
});
t('a core.fsmonitor program of the repository config is run neither by the card check nor by review round', () => {
  const r = newRepo('rl-fsmonitor');
  pending(r);
  const dir = mkWork('rl-fsmonitor-hook');
  const marker = path.join(dir, 'ran');
  const hook = path.join(dir, 'hook.sh');
  fs.writeFileSync(hook, `#!/bin/sh\necho ran >> '${marker}'\n`, { mode: 0o755 });
  execFileSync('git', ['-C', r, 'config', 'core.fsmonitor', hook]);
  const runs = () => (fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').length : 0);
  execFileSync('git', ['-C', r, 'ls-files', '-o'], { stdio: 'ignore' });
  assert.ok(runs() > 0, 'control: a plain ls-files must start the program');
  const before = runs();
  cardStored('rl-fsmonitor-q', ASK(r));
  assert.strictEqual(runs(), before, 'owner ask started the program');
  assert.strictEqual(round(r, ['--kind', 'plan', '--decision', 'split', '--dialog-unverified', '--phase', SCOPE]).rc, 0);
  assert.strictEqual(runs(), before, 'review round started the program');
});
// ---- the evidence read uses only local objects ----
/** A scratch repository with a sparse index that holds one directory entry. */
function sparseRepo(label) {
  const repo = newRepo(label);
  fs.mkdirSync(path.join(repo, 'in'));
  fs.mkdirSync(path.join(repo, 'out', 'sub'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'in', 'a'), 'a\n');
  fs.writeFileSync(path.join(repo, 'out', 'sub', 'b'), 'b\n');
  execFileSync('git', ['-C', repo, ...GIT_ID, 'add', 'in', 'out']);
  execFileSync('git', ['-C', repo, ...GIT_ID, 'commit', '-q', '-m', 'files']);
  execFileSync('git', ['-C', repo, 'sparse-checkout', 'init', '--cone', '--sparse-index']);
  execFileSync('git', ['-C', repo, 'sparse-checkout', 'set', 'in']);
  assert.ok(/^040000 /m.test(execFileSync('git', ['-C', repo, 'ls-files', '--sparse', '-s'], { encoding: 'utf8' })), 'no sparse entry in the index');
  return repo;
}
/** Takes the tree of that entry away and names a marker program as the way to get it. runs() counts its starts. */
function dropObject(repo, label) {
  const dir = mkWork(label);
  const marker = path.join(dir, 'ran');
  const hook = path.join(dir, 'marker.sh');
  fs.writeFileSync(hook, `#!/bin/sh\necho ran >> '${marker}'\nexit 1\n`, { mode: 0o755 });
  const tree = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD:out'], { encoding: 'utf8' }).trim();
  for (const [k, v] of [['core.repositoryformatversion', '1'], ['extensions.partialClone', 'origin'], ['remote.origin.url', 'ssh://example.invalid/x'],
    ['remote.origin.promisor', 'true'], ['remote.origin.partialclonefilter', 'tree:0'], ['core.sshCommand', hook]]) execFileSync('git', ['-C', repo, 'config', k, v]);
  fs.renameSync(path.join(repo, '.git/objects', tree.slice(0, 2), tree.slice(2)), path.join(dir, 'kept-object'));
  const runs = () => (fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').length : 0);
  spawnSync('git', ['-C', repo, 'ls-files', '--error-unmatch', '--', ':(icase).a1/phases/phase-x/gate-log.jsonl'], { stdio: 'ignore' });
  assert.ok(runs() > 0, 'control: a plain read must start the marker program');
  const before = runs();
  return { hook, untouched: () => { assert.strictEqual(runs(), before, 'a helper program was started'); assert.deepStrictEqual(processesIn(repo, dir), []); } };
}
/** Processes that work in `repo` or name `dir` on their command line. */
const processesIn = (repo, dir) => fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n) && Number(n) !== process.pid).filter((pid) => {
  try { return fs.readlinkSync(`/proc/${pid}/cwd`).startsWith(repo) || fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(dir); } catch (_e) { return false; }
});
/** The caller's environment as it is, and with the opposite values set. */
const callerEnvs = (hook) => [{}, { GIT_NO_LAZY_FETCH: '0', GIT_ALLOW_PROTOCOL: 'ssh:file', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: hook }];
const roundLines = (repo) => logOf(repo, SCOPE).filter((r) => 'round_blockers' in r || 'round_decision' in r);

t('a missing object refuses the card untrusted_log and starts no helper program', () => {
  const r = sparseRepo('rl-local-card');
  pending(r);
  const gone = dropObject(r, 'rl-local-card-hook');
  for (const [i, env] of callerEnvs(gone.hook).entries()) {
    cardRefused(`rl-local-card-${i}`, ASK(r), 'untrusted_log', { ...ORCH, ...env });
    gone.untouched();
  }
});
for (const [name, booked, args] of [
  ['booking a round', 1, ['--kind', 'plan', '--blockers', '1', '--majors', '0', '--phase', SCOPE]],
  ['the decision', 2, ['--kind', 'plan', '--decision', 'split', '--dialog-unverified', '--phase', SCOPE]],
]) {
  t(`a missing object refuses ${name} of review round untrusted_log, records nothing and starts no helper program`, () => {
    const r = sparseRepo(`rl-local-${booked}`);
    for (let i = 0; i < booked; i++) round(r, ['--kind', 'plan', '--blockers', '1', '--majors', '0', '--phase', SCOPE]);
    const lines = roundLines(r);
    assert.strictEqual(lines.length, booked);
    const gone = dropObject(r, `rl-local-${booked}-hook`);
    for (const env of callerEnvs(gone.hook)) {
      const res = round(r, args, env);
      assert.strictEqual(res.rc, 2, res.out + res.err);
      assert.strictEqual(res.json.reason, 'untrusted_log', res.out + res.err);
      assert.deepStrictEqual(roundLines(r), lines);
      gone.untouched();
    }
  });
}

t('plan rounds of an older chain in a pr scope give no card; plan in a phase scope and pr in a pr scope do', () => {
  const r = newRepo('rl-kind-scope');
  pending(r, 'phase-old');
  fs.mkdirSync(path.join(r, '.a1/phases/pr-1'), { recursive: true });
  fs.copyFileSync(path.join(r, '.a1/phases/phase-old/gate-log.jsonl'), path.join(r, '.a1/phases/pr-1/gate-log.jsonl'));
  cardRefused('rl-kind-scope-q', ASK(r, { scope: 'pr-1' }), 'kind_scope_mismatch');
  const call = round(r, ['--kind', 'plan', '--decision', 'split', '--dialog-unverified', '--phase', 'pr-1']);
  assert.deepStrictEqual([call.rc, call.json.reason], [2, 'kind_scope_mismatch'], call.out);
  assert.strictEqual(cardStored('rl-kind-scope-phase', ASK(r, { scope: 'phase-old' })).binding.scope, 'phase-old');
  const p = newRepo('rl-kind-scope-pr');
  pendingPr(p, 'pr-3', false);
  assert.strictEqual(cardStored('rl-kind-scope-pr-q', ASK(p, { scope: 'pr-3', kind: 'pr' })).binding.kind, 'pr');
});
t('a question of class decision needs no gate log', () => {
  const r = newRepo('rl-card-decision');
  scene('rl-card-decision-q');
  pinPane();
  const res = O.outside(['ask', '--question', 'q', '--option', 'a', '--option', 'b', '--recommended', 'a', '--repo', r], { A1_OWNER_NOW: V.at(0), ...ORCH });
  assert.strictEqual(res.rc, 0, res.out);
});

t('end to end: owner ask, answer inside the orchestrator tree, review round --qid from outside', () => {
  const r4 = newRepo('rl-e2e');
  pending(r4);
  const sc = scene('rl-e2e-q');
  O.mkVault(path.dirname(sc.dir));
  pinPane();
  const asked = ask(ASK(r4));
  assert.strictEqual(asked.rc, 0, asked.out);
  const qid = asked.out.match(/\[owner-question:([0-9a-f]{32})\]/)[1];
  const [answered] = O.inPane(path.dirname(sc.dir), [['answer', qid, '--choice', 'simplify', '--source', 'robert:terminal:2026-12-09T10:04:00Z']]);
  assert.strictEqual(answered.rc, 0, answered.out);
  pinPane(); // inPane respawned the pane: pin the process that wrote the answer, as a running Oskar's pin does
  const r = round(r4, QID(qid), ORCH);
  assert.strictEqual(r.rc, 0, r.out + r.err);
  assert.strictEqual(r.json.decision, 'simplify');
});

process.on('exit', O.cleanup);
done();
