'use strict';
// `owner pin --check` (spec 042 FR-010..FR-012, SC-004, threats T21, T24). The CLI runs as a child of the pane process of the private fake
// orchestrator (inside Oskar's tree) or from this process (outside it), with the preload of pin-preload.cjs: it plants the pin
// fixtures, logs every write and every touch of the watched tree, and reports at exit whether the byte picture of the tree changed.
// The preload is proven alive by its own check first. Expectations are literals from the FR text. PINCHK_ONLY=<check name> runs one check
// (mutant arms of cases/pin-check.sh).
const { assert, done, fs, path } = require('./test-lib.cjs');
const TL = require('./test-lib.cjs');
const { spawnSync } = require('child_process');
const O = require('./orch-lib.cjs');
const P = require('./pin-lib.cjs');
const F = require('./followup-lib.cjs');

const t = process.env.PINCHK_ONLY ? (name, fn) => (name === process.env.PINCHK_ONLY ? TL.t(name, fn) : undefined) : TL.t;
const first = (r) => r.out.trim().split('\n')[0];

/** One in-tree `--check` run with a planted pin (or none); asserts it wrote nothing. */
function checkWith(label, pin, extra) {
  const w = P.world(label);
  const [r] = P.paneRun(w, [{ argv: ['pin', '--check'], preload: { setup: pin === null ? undefined : { pin }, ...(extra || {}) } }]);
  assert.deepStrictEqual(P.writes(r), [], `--check wrote: ${P.writes(r).join(' | ')}`);
  return { w, r };
}

// ---- the harness is alive ----
t('preload sanity: it logs a write, a touch of the watched tree and a changed tree, shifts the uid of a path, and logs a token read', () => {
  const w = P.world('pc-spy'); fs.mkdirSync(w.state);
  const target = path.join(w.guard, 'file.txt');
  fs.writeFileSync(target, 'x');
  const code = `const fs=require('fs');fs.readFileSync(process.argv[1]);fs.writeFileSync(process.argv[1]+'.new','y');process.stdout.write(String(fs.lstatSync(process.argv[1]).uid)+' '+String(process.env.CLAUDE_CODE_MESSAGING_TOKEN===undefined));`;
  const spec = { spyLog: w.spyLog, watch: w.guard, foreign: 'file\\.txt$', tokenLog: w.tokenLog };
  const r = spawnSync(process.execPath, ['-e', code, target], { encoding: 'utf8', env: { PATH: process.env.PATH, A1_TREE: process.env.A1_TREE, NODE_OPTIONS: `--require=${P.PRELOAD}`, PIN_PRELOAD: JSON.stringify(spec) } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, `${fs.lstatSync(target).uid + 1} true`);
  const spy = P.lines(w.spyLog);
  for (const tag of ['write:', 'touch:', 'changed:']) assert.ok(spy.some((l) => l.startsWith(tag)), `no ${tag} line in ${spy.join(' | ')}`);
  assert.ok(P.lines(w.tokenLog).some((l) => l.startsWith('token:')), 'the token read was not logged');
});

// ---- exact outputs ----
t('live pin: exit 0 and exactly "pinned id=<id> pane_pid=<pid> live"', () => {
  const w = P.world('pc-live');
  const [r] = P.paneRun(w, [{ argv: ['pin', '--check'], preload: { setup: { pin: { at: 'pane', oskar_id: 'oskar-live' } } } }]);
  assert.strictEqual(r.rc, 0, r.out);
  assert.strictEqual(r.out, `pinned id=oskar-live pane_pid=${P.panePidNow()} live\n`);
  assert.deepStrictEqual(P.writes(r), []);
});

t('live pin written by `owner pin` in the same pane: the next --check says live with that id', () => {
  const w = P.world('pc-live2');
  const res = P.paneRun(w, [{ argv: ['pin', 'oskar-cli-7'] }, { argv: ['pin', '--check'] }]);
  assert.deepStrictEqual(res.map((r) => r.rc), [0, 0], JSON.stringify(res));
  assert.strictEqual(res[1].out, `pinned id=oskar-cli-7 pane_pid=${P.panePidNow()} live\n`);
});

t('no pin file: exit 1 not_pinned, nothing created (the state dir stays absent)', () => {
  const { w, r } = checkWith('pc-nopin', null);
  assert.strictEqual(r.rc, 1, r.out);
  assert.strictEqual(r.out, 'not_pinned\n');
  assert.ok(!fs.existsSync(w.state), 'the state dir was created');
});

t('unreadable pin file (not JSON) and a pin without a usable id: exit 1 not_pinned', () => {
  for (const [label, body] of [['garbage', 'not json'], ['noid', JSON.stringify({ version: 1, pane_pid: 2, pane_start: 3 })], ['badid', JSON.stringify({ version: 1, oskar_id: 'a\nb', pane_pid: 2, pane_start: 3 })]]) {
    const w = P.world(`pc-un-${label}`);
    fs.mkdirSync(w.state, { mode: 0o700 }); fs.chmodSync(w.state, 0o700);
    fs.writeFileSync(path.join(w.state, 'pin.json'), body, { mode: 0o600 });
    const [r] = P.paneRun(w, [{ argv: ['pin', '--check'] }]);
    assert.strictEqual(r.rc, 1, `${label}: ${r.out}`);
    assert.strictEqual(r.out, 'not_pinned\n', label);
    assert.deepStrictEqual(P.writes(r), [], label);
  }
});

t('dead pane: the pinned pid no longer runs: exit 1 pin_stale', () => {
  const { r } = checkWith('pc-dead', { at: 'dead' });
  assert.strictEqual(r.rc, 1, r.out); assert.strictEqual(r.out, 'pin_stale\n');
});

t('reused pid: the pinned pane pid is the live pane but its start time differs: exit 1 pin_stale', () => {
  const { r } = checkWith('pc-reuse', { at: 'pane', startDelta: 1 });
  assert.strictEqual(r.rc, 1, r.out); assert.strictEqual(r.out, 'pin_stale\n');
});

t('the pinned process is alive with its real start time but is not a pane of =orchestrator: exit 1 pin_stale', () => {
  const { r } = checkWith('pc-notpane', { at: 'above' });
  assert.strictEqual(r.rc, 1, r.out); assert.strictEqual(r.out, 'pin_stale\n');
});

t('an old pin without pane pid and start time: exit 1 pin_stale', () => {
  const { r } = checkWith('pc-old', { at: 'pane', noPaneFields: true });
  assert.strictEqual(r.rc, 1, r.out); assert.strictEqual(r.out, 'pin_stale\n');
});

t('right after an Oskar restart: the pin of the previous pane is pin_stale; a new pin makes the next check live', () => {
  const w = P.world('pc-restart');
  const [pin] = P.paneRun(w, [{ argv: ['pin', 'oskar-before'] }]);
  assert.strictEqual(pin.rc, 0, pin.out);
  const [stale] = P.paneRun(w, [{ argv: ['pin', '--check'] }]);   // the respawn is the restarted Oskar: new pane pid, new start time
  assert.strictEqual(stale.rc, 1, stale.out); assert.strictEqual(stale.out, 'pin_stale\n');
  const res = P.paneRun(w, [{ argv: ['pin', 'oskar-after'] }, { argv: ['pin', '--check'] }]);
  assert.strictEqual(res[1].out, `pinned id=oskar-after pane_pid=${P.panePidNow()} live\n`);
});

t('unsafe store (pin file readable by others): exit 1 store_unsafe', () => {
  const { r } = checkWith('pc-unsafe', { at: 'pane', mode: 0o644 });
  assert.strictEqual(r.rc, 1, r.out); assert.strictEqual(r.out, 'store_unsafe\n');
});

t('the pin names ANOTHER live pane of =orchestrator (right start time): exit 1 pin_stale, FR-011 wants the pin bound to the caller own pane', () => {
  const w = P.world('pc-otherpane');
  P.withSecondPane(w, () => {
    const [r] = P.paneRun(w, [{ argv: ['pin', '--check'], preload: { setup: { pin: { at: 'other', oskar_id: 'oskar-other' } } } }]);
    assert.strictEqual(r.rc, 1, r.out); assert.strictEqual(r.out, 'pin_stale\n');
    assert.deepStrictEqual(P.writes(r), []);
    // owner-route accepts the very same pin (it asks "is the pin a pane of the session", not "is it the caller pane"): the documented deviation
    assert.strictEqual(P.probeRoute().route, 'oskar', 'the control failed: this pin must be a valid route pin');
    // the same fixture with the pin on the caller own pane is live: the check above does not fail for another reason
    const [ok] = P.paneRun(w, [{ argv: ['pin', '--check'], preload: { setup: { pin: { at: 'pane', oskar_id: 'oskar-own' } } } }]);
    assert.strictEqual(ok.rc, 0, ok.out); assert.strictEqual(ok.out, `pinned id=oskar-own pane_pid=${P.panePidNow()} live\n`);
  });
});

// ---- the tree check and the oracle ----
t('outside the tree: exit 5 and exactly not_oskar; nothing of the store is read or written', () => {
  const w = P.world('pc-out');
  const [pin] = P.paneRun(w, [{ argv: ['pin', 'oskar-secret-id'] }]);
  assert.strictEqual(pin.rc, 0, pin.out);
  const before = F.snapshotDir(w.guard);
  const r = P.outsideRun(w, ['pin', '--check']);
  assert.strictEqual(r.rc, 5, r.out);
  assert.strictEqual(r.stdout, 'not_oskar\n');
  assert.ok(!r.out.includes('oskar-secret-id'), 'the pin id leaked');
  assert.deepStrictEqual(r.spy.filter((l) => /^(write|touch|changed):/.test(l)), [], `store access: ${r.spy.join(' | ')}`);
  assert.strictEqual(F.snapshotDir(w.guard), before);
});

t('no orchestrator session at all (the tmux socket does not exist): exit 5 not_oskar', () => {
  const w = P.world('pc-noorch');
  const r = P.outsideRun(w, ['pin', '--check'], { env: { A1_OWNER_TMUX_SOCKET: path.join(w.work, 'missing.sock') } });
  assert.strictEqual(r.rc, 5, r.out); assert.strictEqual(r.stdout, 'not_oskar\n');
  assert.ok(!fs.existsSync(w.state));
});

// ---- writes nothing ----
t('writes nothing: no pin, no audit line, no state dir, no write call, in every outcome', () => {
  const cases = [['live', { at: 'pane' }], ['stale', { at: 'pane', startDelta: 1 }], ['unsafe', { at: 'pane', mode: 0o644 }], ['absent', null]];
  for (const [label, pin] of cases) {
    const { w, r } = checkWith(`pc-nowrite-${label}`, pin);
    assert.ok(!fs.existsSync(path.join(w.state, 'owner-audit.jsonl')), `${label}: an audit file exists`);
    assert.deepStrictEqual(P.writes(r), [], label);
  }
  const w = P.world('pc-nowrite-out');
  const r = P.outsideRun(w, ['pin', '--check']);
  assert.ok(!fs.existsSync(w.state), 'outside: the state dir was created');
  assert.deepStrictEqual(P.writes(r), []);
});

// ---- usage ----
t('usage: --check with an id, with --self, with an extra argument or twice: exit 2, no stdout, nothing written', () => {
  const w = P.world('pc-usage');
  const argvs = [['pin', '--check', 'oskar-x'], ['pin', 'oskar-x', '--check'], ['pin', '--check', '--self'], ['pin', '--self', '--check'], ['pin', '--check', '--check'], ['pin', '--check', 'a', 'b']];
  const res = P.paneRun(w, argvs.map((argv) => ({ argv })));
  res.forEach((r, i) => {
    assert.strictEqual(r.rc, 2, `${argvs[i].join(' ')}: ${r.rc} ${r.out}`);
    assert.ok(!/^(pinned|not_pinned|pin_stale|not_oskar|store_unsafe)/m.test(r.out), `a result line on stdout/stderr: ${r.out}`);
    assert.deepStrictEqual(P.writes(r), [], argvs[i].join(' '));
  });
  assert.ok(!fs.existsSync(w.state));
});

// ---- differential ----
// Intended deviation from owner-route (FR-011): --check also requires the pin to be the CALLER own pane (rec.pane_pid === the pane of the process tree hit);
// owner-route only asks whether the pin is some pane of the session. So the matrix below never splits a second pane; the case above covers the split and pins
// the difference (route=oskar, --check=pin_stale). In the matrix, "live" still means exactly "owner-route routes to oskar".
t('differential: --check says live exactly when owner-route.probe routes to oskar, in 9 fixtures', () => {
  const fixtures = [
    ['live', { at: 'pane' }], ['nopin', null], ['dead', { at: 'dead' }], ['startdelta', { at: 'pane', startDelta: 1 }], ['notpane', { at: 'above' }],
    ['oldpin', { at: 'pane', noPaneFields: true }], ['unsafe', { at: 'pane', mode: 0o644 }], ['live-again', { at: 'pane', oskar_id: 'oskar-two' }], ['startdelta-neg', { at: 'pane', startDelta: -1 }],
  ];
  let live = 0; let notLive = 0;
  for (const [label, pin] of fixtures) {
    const { r } = checkWith(`pc-diff-${label}`, pin);
    const isLive = r.rc === 0 && / live\n$/.test(r.out);
    const probe = P.probeRoute();
    assert.strictEqual(isLive, probe.route === 'oskar', `${label}: --check "${r.out.trim()}" (rc ${r.rc}) but probe ${JSON.stringify(probe)}`);
    if (isLive) live += 1; else notLive += 1;
  }
  assert.ok(live >= 2 && notLive >= 6, `the matrix is not varied: ${live} live, ${notLive} not live`);
});

process.on('exit', O.cleanup);
done();
