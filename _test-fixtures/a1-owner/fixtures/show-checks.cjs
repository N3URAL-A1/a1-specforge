'use strict';
// `owner show <qid> [--json]` (spec 042 FR-005..FR-009, SC-002, SC-003, threats T19, T20). The CLI runs as a child against the tree copy
// A1_TREE with an EXPLICIT environment, outside any tmux pane (no TMUX variable, no orchestrator started), with
//   - a fake `tmux` first in PATH that logs every call and fails (the log must stay empty),
//   - a preload spy (NODE_OPTIONS --require) that logs every write, every child process, every pin.json access and every access below
//     the state dir. The spy is proven alive by its own check first.
// Every expectation is a literal written from the FR text; the only builders (expected text per state and class) use the literal key names.
// SHOW_ONLY=<check name> runs that one check (mutant arms of cases/show.sh).
const { assert, done, lib, fs, path, mkWork } = require('./test-lib.cjs');
const TL = require('./test-lib.cjs');
const { spawnSync } = require('child_process');
const F = require('./followup-lib.cjs');

const t = process.env.SHOW_ONLY ? (name, fn) => (name === process.env.SHOW_ONLY ? TL.t(name, fn) : undefined) : TL.t;
const tree = process.env.A1_TREE;
const TOOLS = path.join(tree, '_shared', 'a1-tools.cjs');
const ROOT = process.env.A1_FX_ROOT;
const NOW = '2026-12-09T12:00:00.000Z';
const CREATED_OLD = '2026-12-07T10:00:00.000Z';
const QID1 = '0123456789abcdef0123456789abcdef';
const QID2 = 'fedcba9876543210fedcba9876543210';
const H12A = 'a'.repeat(12);
const H12B = 'b'.repeat(12);
const KNOWN_KEY = /^(qid|class|repo|created|expires|state|question|option\.\d+|recommended|session_id|phase|gate|doc|spec_size|target_sha256|question_hash)=/;
const RAW_BAD = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\p{Cf}]/u;
const JSON_RAW_BAD = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\p{Cf}]/u;

// ---- harness: spy, tmux shim, worlds ----
function spyFn() {
  const fs = require('fs'); const cp = require('child_process');
  const log = process.env.SHOW_SPY_LOG; const watch = process.env.SHOW_SPY_WATCH;
  const append = fs.appendFileSync.bind(fs);
  let busy = false;
  const note = (s) => { if (busy) return; busy = true; try { append(log, `${s}\n`); } finally { busy = false; } };
  const pathOf = (a) => (typeof a === 'string' ? a : Buffer.isBuffer(a) ? a.toString() : '');
  const C = fs.constants;
  const writing = (fl) => (typeof fl === 'string' ? /[wa+]/.test(fl) : typeof fl === 'number' && (fl & (C.O_WRONLY | C.O_RDWR | C.O_CREAT | C.O_APPEND | C.O_TRUNC)) !== 0);
  const wrap = (obj, name, classify) => {
    const orig = obj[name]; if (typeof orig !== 'function') return;
    const wrapped = function (...a) { for (const tag of classify(a)) note(`${tag}:${name}:${pathOf(a[0])}`); return orig.apply(this, a); };
    obj[name] = Object.assign(wrapped, orig);
  };
  const always = (tag) => () => [tag];
  const WRITERS = /^(write|append|mkdir|rename|unlink|rm|link|symlink|chmod|fchmod|chown|copyFile|truncate|ftruncate|utimes|futimes|mkdtemp|fsync)\w*Sync$/;
  for (const n of Object.keys(fs).filter((k) => WRITERS.test(k) && k !== 'writeSync')) wrap(fs, n, always('write'));
  wrap(fs, 'writeSync', (a) => (a[0] > 2 ? ['write'] : []));
  for (const n of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) wrap(cp, n, always('child'));
  const reading = (a, extra) => {
    const p = pathOf(a[0]); const tags = [];
    if (/pin\.json/.test(p)) tags.push('pin');
    if (watch && p.startsWith(watch)) tags.push('touch');
    return extra ? [...tags, ...extra] : tags;
  };
  wrap(fs, 'openSync', (a) => reading(a, writing(a[1]) ? ['write'] : []));
  for (const n of ['readFileSync', 'statSync', 'lstatSync', 'existsSync', 'accessSync', 'readdirSync', 'realpathSync', 'opendirSync']) wrap(fs, n, (a) => reading(a));
}
const SPY_SOURCE = `(${spyFn.toString()})();\n`;

const aux = mkWork('show-aux');
const SPY_FILE = path.join(aux, 'spy.cjs');
const SPY_LOG = path.join(aux, 'spy.log');
const TMUX_LOG = path.join(aux, 'tmux.log');
const SHIM_DIR = path.join(aux, 'bin');
fs.mkdirSync(SHIM_DIR);
fs.writeFileSync(SPY_FILE, SPY_SOURCE);
fs.writeFileSync(path.join(SHIM_DIR, 'tmux'), `#!/bin/sh\necho "$@" >> "${TMUX_LOG}"\nexit 1\n`, { mode: 0o755 });

function world(label) {
  const work = mkWork(label);
  const w = { work, dir: path.join(work, 'state'), home: path.join(work, 'home') };
  fs.mkdirSync(w.home);
  return w;
}
const use = (w) => { process.env.A1_OWNER_STATE_DIR = w.dir; return w; };

function childEnv(w, extra, spy) {
  const e = { PATH: `${SHIM_DIR}:${process.env.PATH}`, HOME: w.home, TMPDIR: ROOT, A1_FX_ROOT: ROOT, A1_OWNER_STATE_DIR: w.dir, A1_OWNER_NOW: NOW, ...extra };
  if (spy !== false) Object.assign(e, { NODE_OPTIONS: `--require=${SPY_FILE}`, SHOW_SPY_LOG: SPY_LOG, SHOW_SPY_WATCH: w.dir });
  for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
  return e;
}
const lines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) : []);

/** Runs `owner <sub> <args>` as a child; `spy` is the list of spy lines of that run. */
function owner(w, sub, args, extra, spy) {
  fs.writeFileSync(SPY_LOG, '');
  const r = spawnSync(process.execPath, [TOOLS, 'owner', sub, ...args], { encoding: 'utf8', env: childEnv(w, extra, spy), stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
  return { rc: r.status, out: r.stdout || '', err: r.stderr || '', spy: lines(SPY_LOG) };
}
const noSideEffects = (r) => {
  assert.deepStrictEqual(r.spy.filter((l) => /^(write|child|pin):/.test(l)), [], 'write, child process or pin access');
  assert.deepStrictEqual(lines(TMUX_LOG), [], 'tmux was started');
};

/** `owner show`: the store (whole world dir, HOME included) is byte-identical afterwards and nothing but reads happened. */
function show(w, args, extra) {
  const before = F.snapshotDir(w.work);
  const r = owner(w, 'show', args, extra);
  assert.strictEqual(F.snapshotDir(w.work), before, 'the store changed');
  noSideEffects(r);
  return r;
}
const seedIn = (w, spec) => { use(w); return F.seedQuestion(lib, spec); };
const qfile = (w, qid) => path.join(w.dir, `q-${qid}.json`);
function plant(file, content, mode) {
  fs.writeFileSync(file, content, { mode: mode === undefined ? 0o600 : mode });
  fs.chmodSync(file, mode === undefined ? 0o600 : mode);
}

// ---- expected text, from the FR text ----
function expectedDefault(rec, state) {
  const out = [`qid=${rec.qid}`, `class=${rec.class}`, 'repo=repo', `created=${rec.created}`, `expires=${rec.expires}`, `state=${state}`, `question=${rec.question}`,
    ...rec.options.map((o, i) => `option.${i + 1}=${o}`), `recommended=${rec.recommended}`, `session_id=${rec.session_id}`];
  if (rec.class === 'consent-request') out.push('phase=p42', 'gate=plan-review-xprov', 'doc=none', 'spec_size=M', `target_sha256=${H12A}`, `question_hash=${H12B}`);
  return `${out.join('\n')}\n`;
}
function expectedJson(rec, state) {
  const base = { qid: rec.qid, class: rec.class, repo: 'repo', created: rec.created, expires: rec.expires, state, question: rec.question, options: rec.options, recommended: rec.recommended, session_id: rec.session_id };
  const full = rec.class === 'consent-request' ? { ...base, binding: { phase: 'p42', gate: 'plan-review-xprov', doc: 'none', spec_size: 'M', target_sha256: H12A, question_hash: H12B } } : base;
  return `${JSON.stringify(full)}\n`;
}
const DOC_BINDING = { ...F.defaultBinding(), gate: 'design-review-xprov', doc: '/home/someone/vault/plans/plan-x.md' };

// ---- the spy is alive ----
t('spy sanity: the preload spy sees a write, a pin read, a child process and a touch of the watched dir', () => {
  const w = world('show-spy'); fs.mkdirSync(w.dir);
  const code = `const fs=require('fs');const p=process.argv[1];fs.writeFileSync(p+'/x','y');try{fs.readFileSync(p+'/pin.json')}catch(e){}require('child_process').spawnSync(process.execPath,['-e','0']);`;
  fs.writeFileSync(SPY_LOG, '');
  const r = spawnSync(process.execPath, ['-e', code, w.dir], { env: { PATH: process.env.PATH, NODE_OPTIONS: `--require=${SPY_FILE}`, SHOW_SPY_LOG: SPY_LOG, SHOW_SPY_WATCH: w.dir }, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const got = lines(SPY_LOG);
  for (const tag of ['write:', 'pin:', 'child:', 'touch:']) assert.ok(got.some((l) => l.startsWith(tag)), `no ${tag} line in ${got.join(' | ')}`);
});

// ---- literal snapshots (FR-007) ----
t('default form: literal snapshot, open decision', () => {
  const w = world('show-lit1'); seedIn(w, { qid: QID1 });
  const r = show(w, [QID1]);
  assert.strictEqual(r.rc, 0, r.out + r.err);
  assert.strictEqual(r.out, ['qid=0123456789abcdef0123456789abcdef', 'class=decision', 'repo=repo', 'created=2026-12-09T10:00:00.000Z', 'expires=2026-12-10T10:00:00.000Z', 'state=open',
    'question=Proceed with the rollout?', 'option.1=yes', 'option.2=no', 'recommended=yes', 'session_id=s-1', ''].join('\n'));
});
t('default form: literal snapshot, consent-request', () => {
  const w = world('show-lit2'); seedIn(w, { qid: QID2, class: 'consent-request', binding: DOC_BINDING });
  const r = show(w, [QID2]);
  assert.strictEqual(r.rc, 0, r.out + r.err);
  assert.strictEqual(r.out, ['qid=fedcba9876543210fedcba9876543210', 'class=consent-request', 'repo=repo', 'created=2026-12-09T10:00:00.000Z', 'expires=2026-12-10T10:00:00.000Z', 'state=open',
    'question=Proceed with the rollout?', 'option.1=yes', 'option.2=no', 'recommended=yes', 'session_id=s-1', 'phase=p42', 'gate=design-review-xprov', 'doc=plan-x.md', 'spec_size=M',
    'target_sha256=aaaaaaaaaaaa', 'question_hash=bbbbbbbbbbbb', ''].join('\n'));
});
t('json form: literal snapshot, open decision', () => {
  const w = world('show-lit3'); seedIn(w, { qid: QID1 });
  const r = show(w, [QID1, '--json']);
  assert.strictEqual(r.rc, 0, r.out + r.err);
  assert.strictEqual(r.out, '{"qid":"0123456789abcdef0123456789abcdef","class":"decision","repo":"repo","created":"2026-12-09T10:00:00.000Z","expires":"2026-12-10T10:00:00.000Z","state":"open","question":"Proceed with the rollout?","options":["yes","no"],"recommended":"yes","session_id":"s-1"}\n');
  assert.strictEqual(show(w, ['--json', QID1]).out, r.out, 'the flag may come first');
});
t('json form: literal snapshot, consent-request', () => {
  const w = world('show-lit4'); seedIn(w, { qid: QID2, class: 'consent-request', binding: DOC_BINDING });
  const r = show(w, [QID2, '--json']);
  assert.strictEqual(r.rc, 0, r.out + r.err);
  assert.strictEqual(r.out, '{"qid":"fedcba9876543210fedcba9876543210","class":"consent-request","repo":"repo","created":"2026-12-09T10:00:00.000Z","expires":"2026-12-10T10:00:00.000Z","state":"open","question":"Proceed with the rollout?","options":["yes","no"],"recommended":"yes","session_id":"s-1","binding":{"phase":"p42","gate":"design-review-xprov","doc":"plan-x.md","spec_size":"M","target_sha256":"aaaaaaaaaaaa","question_hash":"bbbbbbbbbbbb"}}\n');
});

// ---- 5 states x 2 classes (FR-005, SC-002) ----
for (const cls of ['decision', 'consent-request']) {
  for (const state of ['open', 'answered', 'expired', 'withdrawn', 'used']) {
    t(`states x classes: ${state} ${cls}: default text, json, state equals owner status, store byte-identical`, () => {
      const w = world(`show-${state.slice(0, 3)}`);
      const rec = seedIn(w, { class: cls, state, created: state === 'expired' ? CREATED_OLD : undefined });
      const d = show(w, [rec.qid]);
      assert.strictEqual(d.rc, 0, d.out + d.err);
      assert.strictEqual(d.out, expectedDefault(rec, state));
      const j = show(w, [rec.qid, '--json']);
      assert.strictEqual(j.rc, 0, j.out + j.err);
      assert.strictEqual(j.out, expectedJson(rec, state));
      const s = owner(w, 'status', [rec.qid], {}, false);
      assert.strictEqual(s.out.split('\n')[0], state, `owner status says ${s.out}`);
    });
  }
}
t('expires as stored: a past expires does not close an open question', () => {
  const w = world('show-exp1'); const rec = seedIn(w, { expires: '1999-01-01T00:00:00.000Z' });
  const r = show(w, [rec.qid]);
  assert.ok(r.out.includes('expires=1999-01-01T00:00:00.000Z\n') && r.out.includes('state=open\n'), r.out);
  assert.strictEqual(owner(w, 'status', [rec.qid], {}, false).out.split('\n')[0], 'open');
});
t('expires as stored: a far-future expires does not keep an old question open', () => {
  const w = world('show-exp2'); const rec = seedIn(w, { created: CREATED_OLD, expires: '2099-01-01T00:00:00.000Z' });
  const r = show(w, [rec.qid]);
  assert.ok(r.out.includes('expires=2099-01-01T00:00:00.000Z\n') && r.out.includes('state=expired\n'), r.out);
});
t('answered: no answer data in either form', () => {
  const w = world('show-ans'); const rec = seedIn(w, { state: 'answered', options: ['alpha-opt', 'beta-opt'], recommended: 'beta-opt' });
  const d = show(w, [rec.qid]); const j = show(w, [rec.qid, '--json']);
  assert.deepStrictEqual(d.out.split('\n').filter(Boolean).map((l) => l.split('=')[0]), ['qid', 'class', 'repo', 'created', 'expires', 'state', 'question', 'option.1', 'option.2', 'recommended', 'session_id']);
  assert.deepStrictEqual(Object.keys(JSON.parse(j.out)), ['qid', 'class', 'repo', 'created', 'expires', 'state', 'question', 'options', 'recommended', 'session_id']);
  for (const out of [d.out, j.out]) assert.ok(!/robert:terminal|choice|source|oskar_id|lineage|answered=|"answered"|\/vault/.test(out.replace('state=answered', '').replace('"state":"answered"', '')), out);
  assert.ok(d.out.includes('state=answered\n') && j.out.includes('"state":"answered"'));
});

// ---- binding and short forms (FR-006) ----
t('consent: no vault_root, origin_sha256, binding repo, document text or absolute path; hashes 12; doc basename', () => {
  const w = world('show-con'); const rec = seedIn(w, { class: 'consent-request', binding: DOC_BINDING });
  const d = show(w, [rec.qid]); const j = show(w, [rec.qid, '--json']);
  for (const out of [d.out, j.out]) {
    assert.ok(!/vault_root|origin_sha256|\/home\/someone|cccccccccccc/.test(out), out);
    assert.ok(out.includes('plan-x.md') && !out.includes('vault/plans'), out);
    assert.ok(!out.includes('a'.repeat(13)) && !out.includes('b'.repeat(13)), out);
  }
  assert.ok(d.out.includes(`target_sha256=${H12A}\n`) && d.out.includes(`question_hash=${H12B}\n`), d.out);
  const b = JSON.parse(j.out).binding;
  assert.deepStrictEqual(Object.keys(b), ['phase', 'gate', 'doc', 'spec_size', 'target_sha256', 'question_hash']);
  assert.ok(/^[0-9a-f]{12}$/.test(b.target_sha256) && /^[0-9a-f]{12}$/.test(b.question_hash));
});
t('consent: doc none and spec_size none for a binding without them', () => {
  const w = world('show-con2'); const rec = seedIn(w, { class: 'consent-request', binding: { ...F.defaultBinding(), doc: null, spec_size: null } });
  const d = show(w, [rec.qid]);
  assert.ok(d.out.includes('doc=none\n') && d.out.includes('spec_size=none\n'), d.out);
});
t('consent: a binding without question_hash or target_sha256 prints none (never the word undefined), in both forms', () => {
  const { format } = lib('owner-show-format.cjs');
  const w = world('show-con3'); const rec = seedIn(w, { class: 'consent-request' });
  const { question_hash: _q, target_sha256: _t, ...rest } = rec.binding;
  const view = { record: { ...rec, binding: rest }, state: 'open' };
  const text = format(view); const json = format(view, { json: true });
  assert.ok(text.ok && json.ok);
  assert.ok(text.text.includes('target_sha256=none\nquestion_hash=none\n'), text.text);
  assert.ok(!/undefined/.test(text.text) && !/undefined/.test(json.text), `${text.text}${json.text}`);
  assert.deepStrictEqual([JSON.parse(json.text).binding.target_sha256, JSON.parse(json.text).binding.question_hash], ['none', 'none']);
});
t('repo is the final path component in both classes', () => {
  const w = world('show-repo');
  for (const cls of ['decision', 'consent-request']) {
    const rec = seedIn(w, { class: cls, repo: '/home/someone/work/my-repo' });
    for (const args of [[rec.qid], [rec.qid, '--json']]) {
      const out = show(w, args).out;
      assert.ok(/repo=my-repo\n|"repo":"my-repo"/.test(out) && !out.includes('/home/someone/work'), `${cls}: ${out}`);
    }
  }
});

// ---- hostile corpus (FR-007, T20) ----
function unescapeValue(s) {
  return s.replace(/\\(n|r|t|\\|x[0-9a-f]{2}|u\{[0-9a-f]+\}|u[0-9a-f]{4})/g, (m, g) => {
    if (g === 'n') return '\n'; if (g === 'r') return '\r'; if (g === 't') return '\t'; if (g === '\\') return '\\';
    return String.fromCodePoint(parseInt(g.slice(1).replace(/[{}]/g, ''), 16));
  });
}
for (const entry of F.hostileCorpus()) {
  const spec = { question: entry.text, options: [entry.text, 'second'], recommended: entry.text, session_id: entry.text };
  t(`hostile corpus ${entry.name}: default form has one line per field, only known keys, no raw control, lossless`, () => {
    const w = world('show-host1'); const rec = seedIn(w, spec);
    const r = show(w, [rec.qid]);
    assert.strictEqual(r.rc, 0, r.out + r.err);
    const ls = r.out.split('\n'); assert.strictEqual(ls.pop(), '', 'ends with one newline');
    assert.strictEqual(ls.length, 11, `${ls.length} lines: ${JSON.stringify(ls)}`);
    assert.ok(ls.every((l) => KNOWN_KEY.test(l)), JSON.stringify(ls));
    assert.ok(!RAW_BAD.test(r.out), 'a raw control or format character');
    assert.strictEqual(ls[5], 'state=open');
    assert.strictEqual(unescapeValue(ls[6].slice('question='.length)), entry.text);
    assert.strictEqual(unescapeValue(ls[7].slice('option.1='.length)), entry.text);
    assert.strictEqual(unescapeValue(ls[9].slice('recommended='.length)), entry.text);
    assert.strictEqual(unescapeValue(ls[10].slice('session_id='.length)), entry.text);
  });
  t(`hostile corpus ${entry.name}: --json is one object and one newline, no raw control, lossless`, () => {
    const w = world('show-host2'); const rec = seedIn(w, spec);
    const r = show(w, [rec.qid, '--json']);
    assert.strictEqual(r.rc, 0, r.out + r.err);
    assert.ok(r.out.endsWith('}\n') && r.out.indexOf('\n') === r.out.length - 1, 'one line');
    assert.ok(!JSON_RAW_BAD.test(r.out.slice(0, -1)), 'a raw control or format character');
    const o = JSON.parse(r.out);
    assert.deepStrictEqual([o.question, o.options[0], o.recommended, o.session_id, o.state], [entry.text, entry.text, entry.text, entry.text, 'open']);
  });
}
t('hostile repo field (the store does not validate it) stays on one line', () => {
  const w = world('show-host3');
  const evil = 'x\nqid=ffffffffffffffffffffffffffffffff\nstate=answered';
  const rec = seedIn(w, { class: 'consent-request', repo: `/home/someone/${evil}` });
  const ls = show(w, [rec.qid]).out.split('\n'); ls.pop();
  assert.strictEqual(ls.length, 17, JSON.stringify(ls));
  assert.ok(ls.every((l) => KNOWN_KEY.test(l)), JSON.stringify(ls));
  assert.ok(ls[2] === 'repo=x\\nqid=ffffffffffffffffffffffffffffffff\\nstate=answered' && !ls.join('\n').includes('/home/someone'), ls[2]);
});

// ---- refusals (FR-008) ----
t('bad qid shapes exit 1 with bad_qid and touch nothing under the state dir', () => {
  const w = world('show-qid'); seedIn(w, { qid: QID1 });
  const shapes = ['', QID1.slice(1), `${QID1}0`, QID1.toUpperCase(), '../../etc/passwd', `${QID1}\n`, `${QID1.slice(0, 31)}/`, ' ' + QID1, `q-${QID1}.json`];
  for (const s of shapes) {
    const r = show(w, [s]);
    assert.strictEqual(r.rc, 1, `${JSON.stringify(s)} rc ${r.rc} ${r.out}`);
    assert.strictEqual(r.out, 'bad_qid\n', JSON.stringify(s));
    assert.deepStrictEqual(r.spy.filter((l) => l.startsWith('touch:')), [], `file access for ${JSON.stringify(s)}`);
  }
});
t('bad_qid wins over a bad clock and over a state dir outside the sandbox', () => {
  const w = world('show-qid2');
  for (const s of [QID1.toUpperCase(), QID1.slice(1), '']) {
    for (const extra of [{ A1_OWNER_NOW: 'garbage' }, { A1_OWNER_STATE_DIR: '/nonexistent-owner-show-outside/state' }]) {
      const r = show(w, [s], extra);
      assert.strictEqual(`${r.rc} ${r.out}`, '1 bad_qid\n', JSON.stringify(s));
    }
  }
});
t('usage errors exit 2: nothing on stdout, the reason on stderr, nothing touched', () => {
  const w = world('show-use'); seedIn(w, { qid: QID1 });
  const cases = [[], ['--json'], [QID1, 'extra'], [QID1, QID2], [QID1, '--bogus'], [QID1, '--json', '--json'], ['-x'], ['--', QID1], [QID1, '-j']];
  for (const args of cases) {
    const r = show(w, args);
    assert.strictEqual(r.rc, 2, `${JSON.stringify(args)} rc ${r.rc} ${r.out}`);
    assert.strictEqual(r.out, '', JSON.stringify(args));
    assert.ok(/usage/.test(r.err), r.err);
    assert.deepStrictEqual(r.spy.filter((l) => l.startsWith('touch:')), [], JSON.stringify(args));
  }
});
t('no_question: a well-formed qid with no record, state dir present', () => {
  const w = world('show-nq'); seedIn(w, { qid: QID1 });
  const r = show(w, [QID2]);
  assert.strictEqual(`${r.rc} ${r.out}`, '1 no_question\n');
});
t('state dir absent: no_question and the dir is still absent', () => {
  const w = world('show-abs');
  assert.strictEqual(F.snapshotDir(w.dir), 'absent');
  for (const args of [[QID1], [QID1, '--json']]) {
    const r = show(w, args);
    assert.strictEqual(`${r.rc} ${r.out}`, '1 no_question\n');
    assert.strictEqual(F.snapshotDir(w.dir), 'absent', 'the state dir was created');
    assert.ok(!fs.existsSync(w.dir));
  }
});
t('bad_record: hand-edited field, torn or empty file, oversize file, bad created, bad answer record', () => {
  const w = world('show-bad'); const base = seedIn(w, { qid: QID1 }); const q = qfile(w, QID1);
  const good = JSON.stringify(base);
  const variants = {
    'unknown state': JSON.stringify({ ...base, state: 'bogus' }), 'options not an array': JSON.stringify({ ...base, options: 'yes' }),
    'qid differs from the file name': JSON.stringify({ ...base, qid: QID2 }), 'created is no date': JSON.stringify({ ...base, created: 'not-a-date' }),
    'torn write': good.slice(0, Math.floor(good.length / 2)), 'empty file': '', 'not an object': '[1,2]', 'oversize': ' '.repeat(70000),
  };
  for (const [name, content] of Object.entries(variants)) {
    plant(q, `${content}\n`);
    const r = show(w, [QID1]);
    assert.strictEqual(`${r.rc} ${r.out}`, '1 bad_record\n', name);
    assert.strictEqual(show(w, [QID1, '--json']).out, 'bad_record\n', `${name} (json)`);
  }
  const c = seedIn(w, { class: 'consent-request' });
  const { gate, ...noGate } = c.binding;
  plant(qfile(w, c.qid), `${JSON.stringify({ ...c, binding: noGate })}\n`);
  assert.strictEqual(show(w, [c.qid]).out, 'bad_record\n', 'consent binding without gate');
  const a = seedIn(w, { state: 'answered' });
  plant(path.join(w.dir, `a-${a.qid}.json`), '{"version":1}\n');
  assert.strictEqual(show(w, [a.qid]).out, 'bad_record\n', 'garbage answer record');
});
t('store_unsafe: a state dir or record file with the wrong mode, an answer file with the wrong mode', () => {
  const w = world('show-unsafe'); const rec = seedIn(w, { qid: QID1 });
  plant(qfile(w, QID1), `${JSON.stringify(rec)}\n`, 0o644);
  assert.strictEqual(`${show(w, [QID1]).rc} ${show(w, [QID1]).out}`, '1 store_unsafe\n', 'record 0644');
  plant(qfile(w, QID1), `${JSON.stringify(rec)}\n`, 0o600);
  assert.strictEqual(show(w, [QID1]).rc, 0);
  fs.chmodSync(w.dir, 0o755);
  assert.strictEqual(show(w, [QID1]).out, 'store_unsafe\n', 'dir 0755');
  fs.chmodSync(w.dir, 0o700);
  const a = seedIn(w, { state: 'answered' });
  fs.chmodSync(path.join(w.dir, `a-${a.qid}.json`), 0o644);
  assert.strictEqual(show(w, [a.qid]).out, 'store_unsafe\n', 'answer file 0644');
});
t('outside-sandbox state dir maps to store_unsafe (one reason from the fixed list)', () => {
  const w = world('show-out');
  const r = show(w, [QID1], { A1_OWNER_STATE_DIR: '/nonexistent-owner-show-outside/state' });
  assert.strictEqual(`${r.rc} ${r.out}`, '1 store_unsafe\n');
  assert.ok(!fs.existsSync('/nonexistent-owner-show-outside'));
});

// ---- no side effects (FR-008, FR-009) ----
t('no tmux, no pin read, no child process, no write, no audit line, no reminder marker', () => {
  const w = world('show-nse'); const rec = seedIn(w, { qid: QID1, created: '2026-12-09T09:00:00.000Z' });
  plant(path.join(w.dir, 'pin.json'), '{"version":1,"garbage":true}\n');
  const before = fs.readdirSync(w.dir).sort();
  for (const args of [[QID1], [QID1, '--json']]) {
    const r = show(w, args);   // show() asserts: no write, child or pin line in the spy, tmux log empty, snapshot identical
    assert.strictEqual(r.rc, 0, r.out + r.err);
  }
  assert.deepStrictEqual(fs.readdirSync(w.dir).sort(), before);
  assert.ok(!before.some((n) => /audit|^r-/.test(n)), before.join(','));
  assert.ok(rec.qid === QID1);
});
t('runs outside the orchestrator tree: no TMUX variable, no orchestrator, exit 0', () => {
  const w = world('show-out2'); seedIn(w, { qid: QID1 });
  const env = childEnv(w, {}, true);
  assert.ok(!('TMUX' in env) && !('A1_OWNER_TMUX_SOCKET' in env));
  const r = show(w, [QID1]);
  assert.strictEqual(r.rc, 0, r.err);
});

done();
