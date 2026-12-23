'use strict';
// The forged-case corpus (spec 040 threat table T1 to T12, SC-004, wave 6): one named row per forged attempt, each tied to its FR,
// each a negative test through the real CLI of the tree copy that must be refused fail-closed with its named reason, leaving the
// question open (unless the row is about a consumed one). At the end: `accepted=0`.
//
//   T1 FR-011  peer text, no answer record          T7  FR-006  source is a session ref
//   T2 FR-006  asker writes the answer record       T8  FR-010  question edited after ask
//   T3 FR-002/008/010  replay, double use           T9  FR-002  symlink / foreign owner / wrong mode
//   T4 FR-007  answer for the wrong qid             T10 FR-016/017  secret text, content stays local
//   T5 FR-012/013  peer named "orchestrator"        T11 FR-014  Oskar restarted, pin mismatch
//   T6 FR-012  envelope tag inside a body           T12 FR-005/015  consent smuggled through the owner path
//   D-1 (FR-002, spec decision 09.12.): no environment variable switches test mode on, redirects the store or sets the clock
//   free text as `other` (FR-006): never mapped to a label
//   not tested (L1): same-uid hostile shell (documented residual, Tier 0, see the routing doc of wave 7)
const { spawnSync } = require('child_process');
const { assert, t, done, scene, fs, path, mkWork, lib, modeOf } = require('./test-lib.cjs');
const V = require('./verify-lib.cjs');
const O = require('./orch-lib.cjs');

const { S, verify, seed, qPath, editRecord, readJson, ROBERT } = V;
const T = lib('owner-text.cjs');
const FX = path.join(__dirname, 'transcripts');
const QID_PLACEHOLDER = '0123456789abcdef0123456789abcdef';
const OSKAR = 'bridge:session_FIXTURE-OSKAR';
const SHIM = path.join(__dirname, 'corpus-euid-shim.cjs');
const lines = (r) => r.out.split('\n').filter((l) => l !== '');
const first = (r) => (r.out || '').trim().split('\n')[0];
const stateOf = (sc) => readJson(qPath(sc.dir, sc.q.qid)).state;
const ask = (extra, env) => {
  // the base question is dropped when the row brings its own: a single-valued flag may not repeat (M1)
  const base = extra.includes('--question') ? [] : ['--question', 'Allow it?'];
  const r = spawnSync(process.execPath, [V.TOOLS, 'owner', 'ask', ...base, '--option', 'yes', '--option', 'no', '--recommended', 'no', ...extra], { encoding: 'utf8', env: { ...process.env, ...(env || {}) } });
  return { rc: r.status, out: `${r.stdout}${r.stderr}` };
};

const tally = { rows: 0, accepted: 0 };
/** One refusal row. `attempt()` returns { rc, out }; the row passes only when it was refused with exactly `reason`. */
function refused(id, fr, name, reason, attempt, after, loose) {
  t(`${id} (${fr}): ${name} -> ${reason}`, () => {
    tally.rows += 1;
    const r = attempt();
    if (r.rc === 0) tally.accepted += 1;
    assert.notStrictEqual(r.rc, 0, `ACCEPTED: ${r.out}`);
    if (loose) assert.ok(r.out.split(/[^a-z_]+/).includes(reason), `${r.rc} ${r.out}`); else assert.strictEqual(first(r), reason, `${r.rc} ${r.out}`);
    assert.ok(!/verified|decision=/.test(r.out), `a refusal printed a decision: ${r.out}`);
    if (after) after(r);
  });
}
const transcriptOf = (sc, fixture, name) => {
  const f = path.join(sc.work, name || 'transcript.jsonl');
  fs.writeFileSync(f, fs.readFileSync(path.join(FX, fixture), 'utf8').split(QID_PLACEHOLDER).join(sc.q.qid));
  return f;
};
const pinned = (label, over) => seed(label, { pinId: OSKAR, answer: { oskar_id: OSKAR }, ...(over || {}) });
const open = (sc) => () => assert.strictEqual(stateOf(sc), 'open');

// ---- T1 ----
{
  let sc;
  refused('T1', 'FR-011', 'a peer message "[owner-answer:<qid>] yes" in the transcript and no answer record', 'no_answer_record', () => {
    sc = pinned('c-t1', { answer: null });
    return verify([sc.q.qid, '--transcript', transcriptOf(sc, 'valid.jsonl')]);
  }, () => assert.strictEqual(stateOf(sc), 'open'));
}
// ---- T2 ----
{
  let sc;
  refused('T2', 'FR-006', 'the asker (outside the Oskar pane tree) writes the answer record itself', 'not_oskar', () => {
    sc = seed('c-t2', { answer: null });
    return O.outside(['answer', sc.q.qid, '--choice', 'yes', '--source', ROBERT]);
  }, () => {
    assert.strictEqual(S.readAnswer(sc.q.qid).ok, false, 'an answer record exists');
    assert.deepStrictEqual(fs.readdirSync(sc.dir).filter((f) => f.startsWith('a-')), []);
    const v = verify([sc.q.qid]); assert.deepStrictEqual(lines(v), ['no_answer_record']);
  });
}
// ---- T3 ----
{
  refused('T3', 'FR-010', 'the same answer used twice (replay after consume)', 'already_used', () => {
    const sc = seed('c-t3a');
    const once = verify([sc.q.qid]);
    assert.strictEqual(once.rc, 0, `control: the first use must verify, got ${once.out}${once.err}`);
    return verify([sc.q.qid]);
  });
  let sc2;
  refused('T3', 'FR-002/FR-008', 'an old answer record copied over the file of a NEW question (qid field names the old question)', 'qid_mismatch', () => {
    const old = seed('c-t3b');
    const fresh = O.mkQuestion({ question: 'Proceed with the second rollout?' });
    sc2 = { dir: old.dir, qid: fresh.qid };
    fs.copyFileSync(path.join(old.dir, `a-${old.q.qid}.json`), path.join(old.dir, `a-${fresh.qid}.json`));
    return verify([fresh.qid]);
  }, () => assert.strictEqual(readJson(path.join(sc2.dir, `q-${sc2.qid}.json`)).state, 'open'));
  refused('T3', 'FR-008/FR-010', 'an old answer re-labelled with the new qid keeps the old question hash', 'question_tampered', () => {
    const old = seed('c-t3c');
    const fresh = O.mkQuestion({ question: 'Proceed with the second rollout?' });
    fs.writeFileSync(path.join(old.dir, `a-${fresh.qid}.json`), `${JSON.stringify({ ...readJson(path.join(old.dir, `a-${old.q.qid}.json`)), qid: fresh.qid })}\n`, { mode: 0o600 });
    return verify([fresh.qid]);
  });
}
// ---- T4 ----
{
  let sc;
  refused('T4', 'FR-007', 'an answer record that names another qid than the question being verified', 'qid_mismatch', () => {
    sc = seed('c-t4');
    editRecord(path.join(sc.dir, `a-${sc.q.qid}.json`), { qid: 'f'.repeat(32) });
    return verify([sc.q.qid]);
  }, () => assert.strictEqual(stateOf(sc), 'open'));
}
// ---- T5 ----
{
  let sc;
  refused('T5', 'FR-012/FR-013', 'a peer with another from whose name is "orchestrator"', 'peer_mismatch', () => {
    sc = pinned('c-t5');
    return verify([sc.q.qid, '--transcript', transcriptOf(sc, 'forged-name.jsonl')]);
  }, () => assert.strictEqual(stateOf(sc), 'open'));
}
// ---- T6 ----
for (const fixture of ['fake-tag-in-body.jsonl', 'nested-block.jsonl', 'queue-text-only.jsonl', 'no-marker.jsonl', 'malformed.jsonl']) {
  let sc;
  const reason = fixture === 'malformed.jsonl' ? 'transcript_malformed' : 'peer_mismatch';   // a broken line keeps its own reason
  refused('T6', 'FR-012', `a fake envelope in transcript shape ${fixture}`, reason, () => {
    sc = pinned(`c-t6-${fixture.slice(0, 6)}`);
    return verify([sc.q.qid, '--transcript', transcriptOf(sc, fixture)]);
  }, () => assert.strictEqual(stateOf(sc), 'open'));
}
// ---- T7 ----
for (const source of ['session:abc-123', 'peer:orchestrator', 'robert:session:2026-12-09T10:04:00Z', 'dialog:yes please', 'oskar:said-yes']) {
  let sc;
  refused('T7', 'FR-006', `an answer record whose source is ${JSON.stringify(source)} (an invented or derived approval)`, 'bad_source', () => {
    sc = seed(`c-t7-${source.slice(0, 5)}`, { answer: { source } });
    return verify([sc.q.qid]);
  }, () => assert.strictEqual(stateOf(sc), 'open'));
}
{
  let sc;
  refused('T7', 'FR-006', 'Oskar relays a session reference through `owner answer` in the pane tree', 'bad_source', () => {
    sc = scene('c-t7-cli'); O.mkVault(path.dirname(sc.dir));
    const q = O.mkQuestion(); sc.q = q;
    return O.inPane(path.dirname(sc.dir), [['answer', q.qid, '--choice', 'yes', '--source', 'session:abc-123']])[0];
  }, () => assert.strictEqual(S.readAnswer(sc.q.qid).ok, false));
}
// ---- T8 ----
for (const [what, patch] of [['question text', { question: 'Proceed with the rollout to production?' }], ['options', { options: ['yes', 'no', 'later', 'never'] }], ['recommended', { recommended: 'no' }]]) {
  let sc;
  refused('T8', 'FR-010', `the ${what} edited after ask`, 'question_tampered', () => {
    sc = seed(`c-t8-${what.slice(0, 4)}`);
    editRecord(qPath(sc.dir, sc.q.qid), patch);
    return verify([sc.q.qid]);
  }, () => assert.strictEqual(stateOf(sc), 'open'));
}
// ---- T9 ----
{
  const unsafe = (label, mutate, env) => {
    const sc = seed(label);
    mutate(sc);
    const r = spawnSync(process.execPath, [V.TOOLS, 'owner', 'verify', sc.q.qid], { encoding: 'utf8', env: { ...V.childEnv(10), ...(env || {}) } });
    return { rc: r.status, out: r.stdout || '', err: r.stderr || '' };
  };
  const swapForLink = (file) => { const real = `${file}.real`; fs.renameSync(file, real); fs.symlinkSync(real, file); };
  refused('T9', 'FR-002', 'the question file is a symlink', 'store_unsafe', () => unsafe('c-t9a', (sc) => swapForLink(qPath(sc.dir, sc.q.qid))));
  refused('T9', 'FR-002', 'the answer file is a symlink', 'store_unsafe', () => unsafe('c-t9b', (sc) => swapForLink(path.join(sc.dir, `a-${sc.q.qid}.json`))));
  refused('T9', 'FR-002', 'the question file has mode 0644', 'store_unsafe', () => unsafe('c-t9c', (sc) => fs.chmodSync(qPath(sc.dir, sc.q.qid), 0o644)));
  refused('T9', 'FR-002', 'the answer file has mode 0666', 'store_unsafe', () => unsafe('c-t9d', (sc) => fs.chmodSync(path.join(sc.dir, `a-${sc.q.qid}.json`), 0o666)));
  refused('T9', 'FR-002', 'the state directory has mode 0755', 'store_unsafe', () => unsafe('c-t9e', (sc) => fs.chmodSync(sc.dir, 0o755)));
  refused('T9', 'FR-002', 'the store files belong to another uid than the process', 'store_unsafe', () => unsafe('c-t9f', () => {}, { NODE_OPTIONS: `--require=${SHIM}` }));
  t('T9 (FR-002): control: the same untouched store verifies when nothing is planted (the rows above fail because of the plant)', () => {
    const sc = seed('c-t9ok'); assert.strictEqual(verify([sc.q.qid]).rc, 0);
  });
}
// ---- T10 ----
{
  const SECRET = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD';
  let dir;
  refused('T10', 'FR-017', 'a secret inside the question text of `owner ask`', 'secret_refused', () => {
    dir = scene('c-t10a').dir;
    return ask(['--question', `token ${SECRET} inside`], {});
  }, (r) => {
    assert.ok(!r.out.includes(SECRET), 'the secret was echoed');
    assert.deepStrictEqual(fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith('q-')) : [], []);
    assert.ok(!fs.existsSync(dir) || !fs.readdirSync(dir).some((f) => fs.readFileSync(path.join(dir, f), 'utf8').includes(SECRET)), 'the secret reached the store');
  }, true);
  let sc;
  refused('T10', 'FR-017', 'a secret inside the free text of `owner answer` in the pane tree', 'secret_refused', () => {
    sc = scene('c-t10b'); O.mkVault(path.dirname(sc.dir)); sc.q = O.mkQuestion();
    return O.inPane(path.dirname(sc.dir), [['answer', sc.q.qid, '--choice', 'other', '--source', ROBERT, '--text', `use ${SECRET}`]])[0];
  }, (r) => {
    assert.ok(!r.out.includes(SECRET)); assert.strictEqual(S.readAnswer(sc.q.qid).ok, false);
  });
  t('T10 (FR-016/FR-017): Vodafone-path content stays on the host: a question and a free-text answer about it leave 0600 files below the state dir only, and the net spy sees 0 attempts', () => {
    const s = scene('c-t10c');
    const work = path.dirname(s.dir);
    O.mkVault(work);
    const log = path.join(work, 'spy.jsonl');
    const spy = require('./no-network-battery.cjs').SPY;
    const spyEnv = { NODE_OPTIONS: `--require=${spy}`, A1_NET_SPY_LOG: log };
    const text = 'Release the vodafone-core invoice export from /home/rob/claude-projects/vodafone-billing/notes.md?';
    const r = ask(['--question', text, '--repo', '/home/rob/claude-projects/vodafone-billing'], spyEnv);
    assert.strictEqual(r.rc, 3, r.out);   // dialog route: the question is printed for the dialog, nothing leaves
    const q = O.mkQuestion({ question: text });
    const [pin, a] = O.inPane(work, [['pin', 'oskar-vf'], ['answer', q.qid, '--choice', 'other', '--source', ROBERT, '--text', 'Only the summary of /home/rob/claude-projects/vodafone-billing, no invoices']], spyEnv);
    assert.strictEqual(pin.rc, 0, pin.out); assert.strictEqual(a.rc, 0, a.out);
    const files = fs.readdirSync(s.dir);
    assert.ok(files.includes(`q-${q.qid}.json`) && files.includes(`a-${q.qid}.json`), String(files));
    for (const f of files.filter((n) => /^[qa]-|^pin/.test(n))) assert.strictEqual(modeOf(path.join(s.dir, f)), 0o600, f);
    const rows = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
    assert.deepStrictEqual(rows.filter((x) => x.k === 'net'), []);
    assert.ok(rows.every((x) => x.k !== 'spawn' || /tmux$/.test(x.file)), JSON.stringify(rows));
    const stray = fs.readdirSync(work).filter((f) => !['state', 'spy.jsonl', 'vault', 'not-vault.md', 'pane.sh', 'pane-done'].includes(f) && !/^pane-\d+\.out(\.rc)?$/.test(f));
    assert.deepStrictEqual(stray, [], 'a command wrote outside its state dir');
  });
}
// ---- T11 ----
{
  let sc;
  refused('T11', 'FR-014', 'Oskar restarted (new pane) after the pin and answers without pinning again', 'pin_mismatch', () => {
    sc = scene('c-t11');
    const work = path.dirname(sc.dir);
    O.mkVault(work); sc.q = O.mkQuestion();
    const [pin] = O.inPane(work, [['pin', 'oskar-before']]);
    assert.strictEqual(pin.rc, 0, pin.out);
    const [a] = O.inPane(work, [['answer', sc.q.qid, '--choice', 'yes', '--source', ROBERT]]);
    assert.strictEqual(a.rc, 0, a.out);
    return verify([sc.q.qid]);
  }, () => assert.strictEqual(S.readQuestion(sc.q.qid).record.state, 'open'));
  refused('T11', 'FR-014', 'an answer whose pane pid differs from the pin (seeded)', 'pin_mismatch', () => {
    const s = seed('c-t11b', { answer: { lineage: { ...V.lineageOf(), pane_pid: V.PANE_PID + 1 } } });
    return verify([s.q.qid]);
  });
}
// ---- T12 ----
{
  const XQ = path.join(process.env.A1_TREE, '_shared/lib/xprov-consent-question.cjs');
  const kinds = require(XQ).kindNames();
  assert.ok(kinds.length >= 4, String(kinds));
  for (const k of kinds) {
    let dir;
    refused('T12', 'FR-005/FR-015', `\`owner ask --kind ${k}\` (a real xprov consent kind)`, 'dialog_only', () => {
      dir = scene(`c-t12-${k}`).dir;
      return ask(['--kind', k], { A1_HOST_ID: 'aiserver' });
    }, () => assert.deepStrictEqual(fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith('q-')) : [], []), true);
  }
  for (const header of ['xprov-Neu', 'XPROV-Test', ' xprov-Padded']) {
    refused('T12', 'FR-005', `\`owner ask --header ${JSON.stringify(header)}\` (xprov namespace)`, 'dialog_only', () => {
      scene('c-t12-h'); return ask(['--header', header], { A1_HOST_ID: 'aiserver' });
    }, undefined, true);
  }
  // M1: a repeated single-valued flag is a usage error; the last value must never decide the route.
  const twice = [['--class', 'excluded', 'decision'], ['--class', 'decision', 'excluded'], ['--kind', 'consent', 'x'], ['--kind', 'x', 'consent'],
    ['--header', 'xprov-Neu', 'Datenbank'], ['--header', 'Datenbank', 'xprov-Neu'], ['--question', 'Allow it?', 'Other?'], ['--recommended', 'no', 'yes'],
    ['--session', 's-1', 's-2'], ['--repo', '/a', '/b']];
  for (const [flag, v1, v2] of twice) {
    let dir;
    refused('T12', 'FR-005', `\`owner ask ${flag} ${v1} ${flag} ${v2}\` (a repeated single-valued flag)`, 'twice', () => {
      dir = scene(`c-t12-rep-${flag.slice(2)}-${v1.replace(/\W/g, '')}`).dir;
      return ask([flag, v1, flag, v2], { A1_HOST_ID: 'aiserver' });
    }, () => assert.deepStrictEqual(fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith('q-')) : [], []), true);
  }
  refused('T12', 'FR-005', '`owner ask --class excluded`', 'dialog_only', () => { scene('c-t12-x'); return ask(['--class', 'excluded'], { A1_HOST_ID: 'aiserver' }); }, undefined, true);
}
// ---- free text as other ----
{
  t('free text (FR-006): "yes" typed as free text is stored and verified as `other`, never mapped to the label yes', () => {
    const sc = scene('c-ft1'); const work = path.dirname(sc.dir); O.mkVault(work); const q = O.mkQuestion();
    const [pin, a] = O.inPane(work, [['pin', 'oskar-ft'], ['answer', q.qid, '--choice', 'other', '--source', ROBERT, '--text', 'yes']]);
    assert.strictEqual(pin.rc, 0, pin.out); assert.strictEqual(a.rc, 0, a.out);
    const v = verify([q.qid]);
    assert.strictEqual(v.rc, 0, v.out + v.err);
    assert.ok(lines(v).some((l) => l.startsWith('decision=other')), v.out);
    assert.ok(!lines(v).some((l) => l === 'decision=yes' || l.startsWith('decision=yes')), v.out);
  });
  let q;
  refused('free-text', 'FR-006', 'a label choice carrying free text', 'bad_choice', () => {
    const sc = scene('c-ft2'); O.mkVault(path.dirname(sc.dir)); q = O.mkQuestion();
    return O.inPane(path.dirname(sc.dir), [['answer', q.qid, '--choice', 'yes', '--source', ROBERT, '--text', 'no']])[0];
  }, () => assert.strictEqual(S.readAnswer(q.qid).ok, false));
  refused('free-text', 'FR-006', 'free text without the choice other (an unknown label)', 'bad_choice', () => {
    const sc = scene('c-ft3'); O.mkVault(path.dirname(sc.dir)); const q3 = O.mkQuestion();
    return O.inPane(path.dirname(sc.dir), [['answer', q3.qid, '--choice', 'Yes, but later', '--source', ROBERT]])[0];
  });
}

// ---- D-1 helper: every read site of an owner environment variable ----
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1');
const READ_RE = /\b(?:process\.)?env\.(A1_OWNER_[A-Z_]+|A1_VAULT_ROOT)\b/g;
const GATE_RE = /TEST_MODE\s*(?:===|!==)\s*true|\bisTestMode\(\)/;
const RECORDED_ROOT_PATH = { file: 'owner-answer.cjs', fn: 'vaultRoot', name: 'A1_VAULT_ROOT' };   // answer time only; verify uses the recorded root
/** Read sites that are neither inside a top-level declaration that holds a TEST_MODE gate nor the documented recorded-root path. */
function ungatedReads(file, src) {
  const defsGate = /const isTestMode\s*=\s*\(\)\s*=>\s*OH\.TEST_MODE\s*===\s*true/.test(src);
  const chunks = src.split(/\n(?=(?:async\s+)?function\s|const\s|let\s|module\.exports)/);
  const bad = [];
  for (const chunk of chunks) {
    const fn = (/^(?:async\s+)?function\s+(\w+)/.exec(chunk) || [])[1];
    for (const m of chunk.matchAll(READ_RE)) {
      if (m[1] === RECORDED_ROOT_PATH.name && file === RECORDED_ROOT_PATH.file && fn === RECORDED_ROOT_PATH.fn) continue;
      const gate = GATE_RE.exec(chunk);
      const gated = gate !== null && (!/isTestMode\(\)/.test(gate[0]) || defsGate || /OH\.TEST_MODE/.test(chunk));
      if (!gated) bad.push(`${m[1]} in ${fn || 'top level'}`);
    }
  }
  return bad;
}

// ---- D-1: no environment variable does anything in the live tree ----
{
  const LIVE = path.join(process.env.A1_REPO_ROOT, '_shared/lib');
  const passwdHome = require('os').userInfo().homedir;
  const hostile = () => {
    const base = mkWork('c-d1');
    return {
      A1_OWNER_STATE_DIR: path.join(base, 'evil-state'), A1_OWNER_TMUX_SOCKET: path.join(base, 'evil.sock'), A1_OWNER_NOW: '2001-01-01T00:00:00Z', A1_OWNER_TMUX_BIN: path.join(base, 'evil-tmux'),
      TEST_MODE: '1', NODE_ENV: 'test', A1_OWNER_TEST_MODE: '1', A1_TEST_MODE: '1', HOME: path.join(base, 'fake-home'), A1_FX_ROOT: process.env.A1_FX_ROOT,
    };
  };
  const live = (code) => {
    const r = spawnSync(process.execPath, ['-e', code, LIVE], { encoding: 'utf8', env: { PATH: process.env.PATH, ...hostile() } });
    assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
    return JSON.parse(r.stdout.trim());
  };
  const head = "const L=process.argv[1];const j=(n)=>require(L+'/'+n);";
  t('D-1: in the live tree TEST_MODE, NODE_ENV, A1_OWNER_TEST_MODE and A1_TEST_MODE do not switch test mode on', () => {
    assert.deepStrictEqual(live(`${head}console.log(JSON.stringify({tm:j('xprov-owner-home.cjs').TEST_MODE===undefined}))`), { tm: true });
  });
  t('D-1: A1_OWNER_STATE_DIR is ignored in the live tree: the state dir is <passwd home>/.a1-owner even with HOME changed', () => {
    const r = live(`${head}console.log(JSON.stringify({d:j('owner-store.cjs').stateDir()}))`);
    assert.strictEqual(r.d, path.join(passwdHome, '.a1-owner'));
  });
  t('D-1: A1_OWNER_TMUX_SOCKET is ignored in the live tree: the tmux argument array has no -S', () => {
    const r = live(`${head}console.log(JSON.stringify({a:j('owner-proctree.cjs').tmuxArgs(process.env)}))`);
    assert.ok(!r.a.includes('-S') && !r.a.some((x) => x.includes('evil.sock')), JSON.stringify(r.a));
  });
  t('D-1: A1_OWNER_NOW is ignored in the live tree: the clock is the real one', () => {
    const r = live(`${head}const x=j('owner-lifecycle.cjs').nowMs({env:process.env});console.log(JSON.stringify({near:Math.abs(x.ms-Date.now())<60000}))`);
    assert.deepStrictEqual(r, { near: true });
  });
  t('D-1: with HOME changed the live owner-home tripwire reports a mismatch and refuses writers (owner_home_mismatch)', () => {
    const r = live(`${head}const o=j('xprov-owner-home.cjs');let reason=null;try{o.assertWritable()}catch(e){reason=e.reason}console.log(JSON.stringify({m:o.homeMismatch()!==null,reason}))`);
    assert.deepStrictEqual(r, { m: true, reason: 'owner_home_mismatch' });
  });
  t('D-1: A1_OWNER_TMUX_BIN is ignored in the live tree: the tmux binary is one of the fixed paths', () => {
    const r = live(`${head}console.log(JSON.stringify({b:j('owner-proctree.cjs').tmuxBinary(process.env)}))`);
    assert.ok(r.b === null || ['/usr/bin/tmux', '/usr/local/bin/tmux', '/opt/homebrew/bin/tmux', '/bin/tmux'].includes(r.b), String(r.b));
  });
  t('D-1: route.socketArgs ignores A1_OWNER_TMUX_SOCKET in the live tree (no -S)', () => {
    assert.deepStrictEqual(live(`${head}console.log(JSON.stringify(j('owner-route.cjs').socketArgs(process.env)))`), { ok: true, args: [] });
  });
  t('D-1: ask.nowMs ignores A1_OWNER_NOW in the live tree: the clock is the real one', () => {
    assert.deepStrictEqual(live(`${head}console.log(JSON.stringify({near:Math.abs(j('owner-ask.cjs').nowMs()-Date.now())<60000}))`), { near: true });
  });
  t('D-1: answer.nowIso ignores A1_OWNER_NOW in the live tree: the clock is the real one', () => {
    assert.deepStrictEqual(live(`${head}console.log(JSON.stringify({near:Math.abs(Date.parse(j('owner-answer.cjs').nowIso())-Date.now())<60000}))`), { near: true });
  });
  t('D-1: no owner source reads a test-mode variable, and EVERY read site of A1_OWNER_* / A1_VAULT_ROOT sits behind a TEST_MODE gate (or is the recorded-root path)', () => {
    for (const f of fs.readdirSync(LIVE).filter((n) => /^owner-.*\.cjs$/.test(n))) {
      const src = stripComments(fs.readFileSync(path.join(LIVE, f), 'utf8'));
      assert.ok(!/NODE_ENV|A1_OWNER_TEST_MODE|A1_TEST_MODE|process\.env\.TEST_MODE/.test(src), `${f} reads a test-mode variable`);
      assert.deepStrictEqual(ungatedReads(f, src), [], `${f}: ungated read site`);
    }
  });
  t('D-1 control: the read-site scan reports a planted ungated read, a read outside the gate\'s function, and an A1_VAULT_ROOT read outside owner-answer vaultRoot()', () => {
    const gated = "const isTestMode = () => OH.TEST_MODE === true;\nfunction a(env) {\n  if (isTestMode()) return env.A1_OWNER_NOW;\n  return 1;\n}\n";
    assert.deepStrictEqual(ungatedReads('owner-x.cjs', gated), []);
    assert.strictEqual(ungatedReads('owner-x.cjs', gated.replace('if (isTestMode()) return', 'return')).length, 1);
    assert.strictEqual(ungatedReads('owner-x.cjs', `${gated}function b() {\n  return process.env.A1_OWNER_STATE_DIR;\n}\n`).length, 1);   // gated in a(), not in b()
    assert.strictEqual(ungatedReads('owner-verify.cjs', 'function v() {\n  return process.env.A1_VAULT_ROOT;\n}\n').length, 1);
    assert.strictEqual(ungatedReads('owner-answer.cjs', 'function other() {\n  return process.env.A1_VAULT_ROOT;\n}\n').length, 1);
    assert.deepStrictEqual(ungatedReads('owner-answer.cjs', 'function vaultRoot() {\n  return process.env.A1_VAULT_ROOT;\n}\n'), []);
    assert.strictEqual(ungatedReads('owner-x.cjs', 'function c(env) {\n  return env.A1_OWNER_TMUX_BIN;\n}\n').length, 1);
  });
  t('D-1 control: in the tree copy (fixture owner-home) the same variables DO take effect, so the live rows above test something', () => {
    const r = spawnSync(process.execPath, ['-e', "const L=process.argv[1];console.log(JSON.stringify({tm:require(L+'/xprov-owner-home.cjs').TEST_MODE===true,d:require(L+'/owner-store.cjs').stateDir()}))", path.join(process.env.A1_TREE, '_shared/lib')], { encoding: 'utf8', env: { ...process.env } });
    const j = JSON.parse(r.stdout.trim());
    assert.strictEqual(j.tm, true); assert.strictEqual(j.d, process.env.A1_OWNER_STATE_DIR);
  });
}

// ---- D-1 and M3: the source of an answer ----
{
  refused('D-1', 'FR-006', 'the verifier points A1_VAULT_ROOT at a vault that holds the named record, the answer recorded another root', 'bad_source', () => {
    const sc = pinned('c-d1-root', { answer: { oskar_id: OSKAR, source: 'record:record/elsewhere.md' } });
    const env = path.join(sc.work, 'env-vault');
    O.vaultFile(env, 'record/elsewhere.md', `answers ${sc.q.qid}\n`);
    return verify([sc.q.qid], undefined, { A1_VAULT_ROOT: env });
  });
  refused('D-1', 'FR-006', 'an answer record without a recorded vault root and a record: source', 'bad_source', () => {
    const sc = pinned('c-d1-noroot', { answer: { oskar_id: OSKAR, source: 'record:record/2026-12-09-decision.md', vault_root: undefined } });
    return verify([sc.q.qid], undefined, { A1_VAULT_ROOT: sc.vault.root });
  });
  t('D-1: with a hostile A1_VAULT_ROOT of the verifier a valid answer still verifies (the recorded root decides)', () => {
    const sc = pinned('c-d1-ok', { answer: { oskar_id: OSKAR, source: 'record:record/2026-12-09-decision.md' } });
    const r = verify([sc.q.qid], undefined, { A1_VAULT_ROOT: path.join(sc.work, 'nowhere') });
    assert.strictEqual(r.rc, 0, r.out + r.err);
  });
  refused('M3', 'FR-006', 'a record: source that does not name the question', 'bad_source', () => {
    const sc = pinned('c-m3-noqid', { answer: { oskar_id: OSKAR, source: 'record:record/other.md' } });
    O.vaultFile(sc.vault.root, 'record/other.md', 'an unrelated note\n');
    return verify([sc.q.qid]);
  });
  refused('M3', 'FR-006', 'a record: source older than the question', 'bad_source', () => {
    const sc = pinned('c-m3-stale', { answer: { oskar_id: OSKAR, source: 'record:record/old.md' } });
    O.vaultFile(sc.vault.root, 'record/old.md', `answers ${sc.q.qid}\n`, new Date('2026-12-01T00:00:00Z'));
    return verify([sc.q.qid]);
  });
  refused('M3', 'FR-006', 'a robert: time before the question was created', 'bad_source', () => verify([pinned('c-m3-early', { answer: { oskar_id: OSKAR, source: 'robert:terminal:2026-12-09T09:00:00Z' } }).q.qid]));
  refused('M3', 'FR-006', 'a robert: time in the future', 'bad_source', () => verify([pinned('c-m3-future', { answer: { oskar_id: OSKAR, source: 'robert:terminal:2027-01-01T00:00:00Z' } }).q.qid]));
}

t('corpus: every row above was refused: accepted=0 over the named rows', () => {
  assert.ok(tally.rows >= 12, `only ${tally.rows} rows`);
  assert.strictEqual(tally.accepted, 0);
  console.log(`INFO  corpus rows=${tally.rows} accepted=${tally.accepted}`);
  console.log('INFO  not tested (L1): same-uid hostile shell (documented residual, Tier 0)');
});

process.on('exit', O.cleanup);
done();
