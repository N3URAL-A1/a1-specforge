'use strict';
// owner answer tests (spec 040 FR-006, wave 3): lineage, source and choice validation, free text only as `other`.
const { assert, t, done, scene, lib, modeOf, fs, path } = require('./test-lib.cjs');
const O = require('./orch-lib.cjs');

const S = lib('owner-store.cjs');
const NOW = '2026-12-09T10:05:00.000Z';
const ROBERT = 'robert:remote-control:2026-12-09T10:04:00Z';
const answerArgs = (qid, choice, source, text) => ['answer', qid, '--choice', choice, '--source', source, ...(text === undefined ? [] : ['--text', text])];
const first = (r) => r.out.trim().split('\n')[0];

t('inside the pane tree: a label answer with a Robert source writes the answer record with lineage', () => {
  const { work, dir } = (() => { const s = scene('an1'); return { work: path.dirname(s.dir), dir: s.dir }; })();
  const q = O.mkQuestion();
  const [r] = O.inPane(work, [answerArgs(q.qid, 'no', ROBERT)], { A1_OWNER_NOW: NOW });
  assert.strictEqual(r.rc, 0, r.out);
  const a = S.readAnswer(q.qid);
  assert.ok(a.ok, JSON.stringify(a));
  assert.strictEqual(a.record.choice, 'no');
  assert.strictEqual(a.record.source, ROBERT);
  assert.strictEqual(a.record.qid, q.qid);
  assert.strictEqual(a.record.question_sha256, q.question_sha256);
  assert.strictEqual(a.record.answered, NOW);
  assert.ok(Number.isInteger(a.record.lineage.pane_pid) && Number.isInteger(a.record.lineage.matched_pid), JSON.stringify(a.record.lineage));
  assert.ok(Number.isInteger(a.record.lineage.cli_pid) && Number.isInteger(a.record.lineage.uid));
  assert.ok(Number.isInteger(a.record.lineage.pane_start) && a.record.lineage.pane_start > 0, JSON.stringify(a.record.lineage));
  assert.strictEqual(a.record.oskar_id, null);
  assert.strictEqual('text' in a.record, false);
  assert.strictEqual(modeOf(path.join(dir, `a-${q.qid}.json`)), 0o600);
  assert.strictEqual(S.readQuestion(q.qid).record.state, 'open');   // answering never consumes
  const log = O.auditLines(dir);
  assert.ok(log.some((l) => l.event === 'answer' && l.qid === q.qid && l.reason === 'ok'), JSON.stringify(log));
});

t('the answer records the pinned Oskar id when a pin exists', () => {
  const { dir } = scene('an1b'); const work = path.dirname(dir);
  const q = O.mkQuestion();
  assert.ok(S.writePin({ version: 1, oskar_id: 'oskar-42' }).ok);
  const [r] = O.inPane(work, [answerArgs(q.qid, 'yes', ROBERT)]);
  assert.strictEqual(r.rc, 0, r.out);
  assert.strictEqual(S.readAnswer(q.qid).record.oskar_id, 'oskar-42');
});

t('outside the pane tree: exit 5 not_oskar, no answer record, a refusal in the audit log', () => {
  const { dir } = scene('an2'); const q = O.mkQuestion();
  const before = O.fileList(dir);
  const r = O.outside(answerArgs(q.qid, 'yes', ROBERT));
  assert.strictEqual(r.rc, 5, r.out);
  assert.strictEqual(first(r), 'not_oskar');
  assert.deepStrictEqual(O.fileList(dir).filter((f) => f.startsWith('a-')), []);
  assert.strictEqual(S.readAnswer(q.qid).ok, false);
  assert.deepStrictEqual(O.fileList(dir).filter((f) => !before.includes(f)), ['owner-audit.jsonl']);
  assert.ok(O.auditLines(dir).some((l) => l.event === 'refusal' && l.reason === 'not_oskar'));
});

t('outside the tree even a perfect answer for an unknown qid says not_oskar first (no store probing)', () => {
  scene('an2b');
  const r = O.outside(answerArgs('0'.repeat(32), 'yes', ROBERT));
  assert.strictEqual(r.rc, 5, r.out);
});

t('free text is stored as other and never mapped to an option, even when it equals a label', () => {
  const { dir } = scene('an3'); const work = path.dirname(dir);
  const q = O.mkQuestion();
  const [r] = O.inPane(work, [answerArgs(q.qid, 'other', ROBERT, 'yes')]);
  assert.strictEqual(r.rc, 0, r.out);
  const a = S.readAnswer(q.qid).record;
  assert.strictEqual(a.choice, 'other');
  assert.strictEqual(a.text, 'yes');
});

t('free text keeps its words verbatim (clean control characters only)', () => {
  const { dir } = scene('an3b'); const work = path.dirname(dir);
  const q = O.mkQuestion();
  const [r] = O.inPane(work, [answerArgs(q.qid, 'other', ROBERT, 'Do the rollout, but only on Tuesday')]);
  assert.strictEqual(r.rc, 0, r.out);
  assert.strictEqual(S.readAnswer(q.qid).record.text, 'Do the rollout, but only on Tuesday');
});

t('a record source needs an existing file inside the vault root', () => {
  const { dir } = scene('an4'); const work = path.dirname(dir);
  const v = O.mkVault(work);
  const q = O.mkQuestion();
  const [ok] = O.inPane(work, [answerArgs(q.qid, 'yes', `record:${v.record}`)]);
  assert.strictEqual(ok.rc, 0, ok.out);
  assert.strictEqual(S.readAnswer(q.qid).record.source, `record:${v.record}`);
  const q2 = O.mkQuestion();
  const rel = O.inPane(work, [answerArgs(q2.qid, 'yes', 'record:record/2026-12-09-decision.md')]);
  assert.strictEqual(rel[0].rc, 0, rel[0].out);   // relative to the vault root
});

t('refused sources: session, peer, dialog text, empty, missing flag, missing file, outside the vault, bad Robert form', () => {
  const { dir } = scene('an5'); const work = path.dirname(dir);
  const v = O.mkVault(work);
  fs.symlinkSync(v.outside, path.join(v.root, 'record', 'link.md'));
  const q = O.mkQuestion();
  const bads = [
    'session:abc-123', 'peer:orchestrator', 'dialog:yes please', 'oskar:said-yes', '', 'robert', 'robert:', 'robert:session:2026-12-09T10:00:00Z',
    'robert:terminal', 'robert:terminal:yesterday', 'robert:terminal:2026-13-45T99:00:00Z', 'robert:remote-control:2026-12-09', 'ROBERT:terminal:2026-12-09T10:00:00Z',
    'record:', `record:${path.join(v.root, 'record', 'missing.md')}`, `record:${v.outside}`, `record:${v.root}/record/../../not-vault.md`,
    `record:${path.join(v.root, 'record', 'link.md')}`, `record:${v.root}/record`, 'record:../../etc/passwd', `session:x robert:terminal:2026-12-09T10:00:00Z`,
    'robert:terminal:2026-12-09T10:00:00Z extra',
  ];
  const results = O.inPane(work, bads.map((s) => answerArgs(q.qid, 'yes', s)).concat([['answer', q.qid, '--choice', 'yes']]));
  results.forEach((r, i) => {
    assert.strictEqual(r.rc, 1, `${JSON.stringify(bads[i])} -> ${r.rc} ${r.out}`);
    assert.strictEqual(first(r), 'bad_source', `${JSON.stringify(bads[i])} -> ${r.out}`);
  });
  assert.strictEqual(S.readAnswer(q.qid).ok, false);
});

t('M3: a record source must name the qid, must not be older than the question, and the answer pins the vault root', () => {
  const { dir } = scene('an4m3'); const work = path.dirname(dir);
  const v = O.mkVault(work);
  const q = O.mkQuestion();
  const noQid = O.vaultFile(v.root, 'record/no-qid.md', '# an old decision that names no question\n');
  const otherQid = O.vaultFile(v.root, 'record/other-qid.md', `answers ${'f'.repeat(32)}\n`);
  const stale = O.vaultFile(v.root, 'record/stale.md', `answers ${q.qid}\n`, new Date('2026-12-09T09:59:59.000Z'));
  const fresh = O.vaultFile(v.root, 'record/fresh.md', `answers ${q.qid}\n`, new Date('2026-12-09T10:00:00.000Z'));
  const bads = [noQid, otherQid, stale];
  const res = O.inPane(work, bads.map((f) => answerArgs(q.qid, 'yes', `record:${f}`)));
  res.forEach((r, i) => { assert.strictEqual(r.rc, 1, `${bads[i]} -> ${r.out}`); assert.strictEqual(first(r), 'bad_source', `${bads[i]} -> ${r.out}`); });
  assert.strictEqual(S.readAnswer(q.qid).ok, false);
  const [good] = O.inPane(work, [answerArgs(q.qid, 'yes', `record:${fresh}`)]);   // mtime == created is accepted
  assert.strictEqual(good.rc, 0, good.out);
  assert.strictEqual(S.readAnswer(q.qid).record.vault_root, fs.realpathSync(v.root));
});

t('M3: a robert source must lie between the question creation and now + 5 min', () => {
  const { dir } = scene('an4m3b'); const work = path.dirname(dir);
  const cases = [   // the question is created 10:00:00Z, the fake clock says 10:05:00Z
    ['robert:terminal:2026-12-09T09:59:59Z', 'bad_source'], ['robert:terminal:2026-12-08T10:04:00Z', 'bad_source'],
    ['robert:remote-control:2026-12-09T10:10:01Z', 'bad_source'], ['robert:terminal:2026-12-10T10:00:00Z', 'bad_source'],
    ['robert:terminal:2026-12-09T11:10:01+01:00', 'bad_source'],
    ['robert:terminal:2026-12-09T10:10:00Z', 'answered'], ['robert:terminal:2026-12-09T10:00:00Z', 'answered'], ['robert:terminal:2026-12-09T11:09:59+01:00', 'answered'],
  ];
  const qs = cases.map(() => O.mkQuestion());
  const res = O.inPane(work, cases.map((c, i) => answerArgs(qs[i].qid, 'yes', c[0])));
  assert.deepStrictEqual(res.map((r) => first(r)), cases.map((c) => c[1]), JSON.stringify(res));
});

t('refused choices: unknown label, case change, empty, missing, a label with --text, other without text, secret text', () => {
  const { dir } = scene('an6'); const work = path.dirname(dir);
  const q = O.mkQuestion();
  const cases = [
    [answerArgs(q.qid, 'maybe', ROBERT), 'bad_choice'], [answerArgs(q.qid, 'Yes', ROBERT), 'bad_choice'], [answerArgs(q.qid, ' yes', ROBERT), 'bad_choice'],
    [answerArgs(q.qid, '', ROBERT), 'bad_choice'], [['answer', q.qid, '--source', ROBERT], 'bad_choice'],
    [answerArgs(q.qid, 'yes', ROBERT, 'but later'), 'bad_choice'], [answerArgs(q.qid, 'other', ROBERT), 'bad_choice'], [answerArgs(q.qid, 'other', ROBERT, ''), 'bad_choice'],
    [answerArgs(q.qid, 'other', ROBERT, 'password=hunter2hunter2 ghp_abcdefghijklmnopqrstuvwxyz0123456789'), 'secret_refused'],
  ];
  const res = O.inPane(work, cases.map((c) => c[0]));
  res.forEach((r, i) => { assert.strictEqual(r.rc, 1, `${i}: ${r.out}`); assert.strictEqual(first(r), cases[i][1], `${i}: ${r.out}`); });
  assert.strictEqual(S.readAnswer(q.qid).ok, false);
});

t('refused questions: unknown qid, bad qid, closed (used, withdrawn), already answered', () => {
  const { dir } = scene('an7'); const work = path.dirname(dir);
  const used = O.mkQuestion({ state: 'used' });
  const wd = O.mkQuestion({ state: 'withdrawn' });
  const open = O.mkQuestion();
  const res = O.inPane(work, [
    answerArgs('0'.repeat(32), 'yes', ROBERT), answerArgs('nothex', 'yes', ROBERT), answerArgs(used.qid, 'yes', ROBERT), answerArgs(wd.qid, 'yes', ROBERT),
    answerArgs(open.qid, 'yes', ROBERT), answerArgs(open.qid, 'no', ROBERT),
  ]);
  assert.deepStrictEqual(res.map((r) => [r.rc, first(r)]), [
    [1, 'no_question'], [1, 'bad_qid'], [1, 'already_used'], [1, 'withdrawn'], [0, 'answered'], [1, 'already_answered'],
  ], JSON.stringify(res));
  assert.strictEqual(S.readAnswer(open.qid).record.choice, 'yes');   // the first answer stays
  assert.strictEqual(S.readAnswer(used.qid).ok, false);
  const refusals = O.auditLines(dir).filter((l) => l.event === 'refusal').map((l) => l.reason);
  for (const reason of ['no_question', 'already_used', 'withdrawn', 'already_answered']) assert.ok(refusals.includes(reason), `${reason} not in ${refusals}`);
});

t('usage errors exit 2: no qid, unknown flag, flag without value, extra positional', () => {
  const { dir } = scene('an8'); const work = path.dirname(dir);
  const q = O.mkQuestion();
  const res = O.inPane(work, [['answer'], ['answer', q.qid, '--bogus', 'x'], ['answer', q.qid, '--choice'], ['answer', q.qid, 'extra', '--choice', 'yes', '--source', ROBERT]]);
  res.forEach((r, i) => assert.strictEqual(r.rc, 2, `${i}: ${r.rc} ${r.out}`));
  assert.strictEqual(S.readAnswer(q.qid).ok, false);
});

t('the module reads no answer text from stdin or the environment, and the live tree has no new env input', () => {
  const src = fs.readFileSync(path.join(process.env.A1_REPO_ROOT, '_shared/lib/owner-answer.cjs'), 'utf8').replace(/\/\/.*$/gm, '');
  const envUses = [...src.matchAll(/process\.env\.([A-Z0-9_]+)/g)].map((m) => m[1]).sort();
  assert.deepStrictEqual([...new Set(envUses)], ['A1_OWNER_NOW', 'A1_VAULT_ROOT']);
  assert.ok(!/process\.stdin|readFileSync\(0|\/dev\/stdin/.test(src));
});

process.on('exit', O.cleanup);
done();
