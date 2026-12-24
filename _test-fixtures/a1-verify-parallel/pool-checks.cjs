'use strict';
// a1-verify-parallel, part 2: the pool (spec 059 wave 19, FR-033, FR-036 paths). Black-box through the real runVerify (see scene.cjs).
// Cases: VP-MAX, VP-ORDER-START, VP-ALONE-AFTER, VP-PAIR, VP-SAMECMD, VP-ONCE, VP-POOLDEAD, VP-GATES-FIRST (three parts),
// VP-PATHS-SERIAL (bare, eager, wrapper, and the per-command hull through the real `decide`).
// Mutants (see mutants.cjs): M3/M4 extra runs inside the pool (retry, base) -> settle-checks VP-RETRY-ALONE / VP-BASE-ALONE; M6 a missing result counts as passed -> VP-POOLDEAD;
// M9 the pair rule removed -> VP-PAIR; M10 the pool before the gates -> VP-GATES-FIRST; M12 the worker limit ignored -> VP-MAX;
// M13 the same-command rule removed -> VP-SAMECMD; M14 the rest started with the pool -> VP-ALONE-AFTER; M15 a bare run uses the pool -> VP-PATHS-SERIAL.

const fs = require('fs');
const path = require('path');
const T = require('./scene.cjs');

const named = (ids, ms, extra = {}) => ids.map((id) => ({ id, ms, ...extra }));
const POLL_MS = 200;
const POLL_TRIES = 25;
const OVERLAP_MS = 1500; // an overlap case needs runs long against the start skew of a loaded host

T.test('VP-MAX: workers 3, six pool commands: exactly three at once, never more', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  const r = T.run(T.mkScene('vp-max', { commands: named(ids, OVERLAP_MS), parallel: { workers: 3, pool: ids } }));
  T.expect(r.rc === 0 && r.rec.verdict === 'pass' && r.rec.parallel.used === true, `rc=${r.rc} verdict=${r.rec.verdict} parallel=${JSON.stringify(r.rec.parallel)} error=${r.rec.error}`);
  T.expect(T.maxConc(r.ev) === 3, `want 3 at once, saw ${T.maxConc(r.ev)}`);
});

T.test('VP-ORDER-START: the first runs start in the order of the pool list, not of the plan (pickNext, then the real start sequence)', () => {
  const { pickNext, entriesOf } = require(path.join(T.LIB, 'verify-parallel.cjs'));
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  const poolOrder = ['f', 'e', 'd', 'c', 'b', 'a'];
  const pending = entriesOf(ids.map((id) => ({ id })), poolOrder).map((e) => ({ id: e.cmd.id }));
  const picked = [];
  while (pending.length > 0) { picked.push(pending.splice(pickNext(pending, [], 3, []), 1)[0].id); }
  T.expect(picked.join(',') === 'f,e,d,c,b,a', `pickNext must hand out the pool order, got ${picked.join(',')}`);
  const r = T.run(T.mkScene('vp-order', { commands: named(ids, OVERLAP_MS), parallel: { workers: 2, pool: poolOrder } }));
  const byStart = r.ev.filter((e) => e.k === 'S').sort((x, y) => x.t - y.t).map((e) => e.id);
  T.expect(byStart.length === 6, `want 6 starts, saw ${byStart.join(',')}`);
  const pairs = [0, 2, 4].map((i) => byStart.slice(i, i + 2).sort().join(''));
  T.expect(pairs.join(',') === 'ef,cd,ab', `with 2 workers the starts must go f,e then d,c then b,a; saw ${byStart.join(',')}`);
});

T.test('VP-ALONE-AFTER: commands outside the pool start only after every pool command ended, and run one after the other', () => {
  const r = T.run(T.mkScene('vp-alone', { commands: [...named(['a', 'b'], OVERLAP_MS), ...named(['x', 'y'], 300)], parallel: { workers: 3, pool: ['a', 'b'] } }));
  T.expect(r.rec.parallel && r.rec.parallel.used === true, `parallel=${JSON.stringify(r.rec.parallel)} error=${r.rec.error}`);
  const poolEnd = Math.max(...T.times(r.ev, 'E', 'a'), ...T.times(r.ev, 'E', 'b'));
  const firstRest = Math.min(...T.times(r.ev, 'S', 'x'), ...T.times(r.ev, 'S', 'y'));
  T.expect(firstRest >= poolEnd, `a rest command started ${poolEnd - firstRest} ms before the pool was empty`);
  T.expect(T.maxConc(r.ev, ['a', 'b']) === 2, 'a and b must run side by side');
  T.expect(T.maxConc(r.ev, ['x', 'y']) === 1, 'x and y must run one after the other');
});

T.test('VP-PAIR: a never_together pair never overlaps, the others still run side by side', () => {
  const ids = ['a', 'b', 'c', 'd'];
  const r = T.run(T.mkScene('vp-pair', { commands: named(ids, OVERLAP_MS), parallel: { workers: 4, pool: ids, never_together: [['a', 'b']] } }));
  T.expect(r.rec.parallel && r.rec.parallel.used === true, `parallel=${JSON.stringify(r.rec.parallel)} error=${r.rec.error}`);
  T.expect(T.maxConc(r.ev, ['a', 'b']) === 1, `a and b overlapped (${T.maxConc(r.ev, ['a', 'b'])} at once)`);
  T.expect(T.maxConc(r.ev) >= 2, `the pool must still use more than one worker, saw ${T.maxConc(r.ev)}`);
});

T.test('VP-SAMECMD: two runs of one command never overlap, another command runs beside them', () => {
  const r = T.run(T.mkScene('vp-samecmd', { commands: [{ id: 'a', ms: OVERLAP_MS }, { id: 'a', ms: OVERLAP_MS }, { id: 'b', ms: OVERLAP_MS }], parallel: { workers: 3, pool: ['a', 'b'] } }));
  T.expect(r.rec.parallel && r.rec.parallel.used === true, `parallel=${JSON.stringify(r.rec.parallel)} error=${r.rec.error} ${r.rec.message || ''}`);
  T.expect(T.times(r.ev, 'S', 'a').length === 2, `a must run twice, saw ${T.times(r.ev, 'S', 'a').length}`);
  T.expect(T.maxConc(r.ev, ['a']) === 1, `the two runs of a overlapped (${T.maxConc(r.ev, ['a'])} at once)`);
  T.expect(T.maxConc(r.ev) >= 2, `b must run beside a, saw ${T.maxConc(r.ev)} at once`);
});

T.test('VP-ONCE: no first run is started twice (one start per command, pool and rest)', () => {
  const r = T.run(T.mkScene('vp-once', { commands: [...named(['a', 'b', 'c', 'd'], 300), ...named(['x'], 100)], parallel: { workers: 3, pool: ['a', 'b', 'c', 'd'] } }));
  T.expect(r.rec.parallel && r.rec.parallel.used === true && r.rec.verdict === 'pass', `parallel=${JSON.stringify(r.rec.parallel)} verdict=${r.rec.verdict} error=${r.rec.error}`);
  for (const id of ['a', 'b', 'c', 'd', 'x']) T.expect(T.times(r.ev, 'S', id).length === 1, `${id} was started ${T.times(r.ev, 'S', id).length} times`);
});

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
function sleep(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

T.test('VP-POOLDEAD: the pool process is killed in the middle: spawn_failed, exit 2, nothing runs on, no suite process is left', () => {
  const commands = [{ id: 'n0', ms: 100 }, { id: 'k', ms: OVERLAP_MS, mode: 'killpool' }, { id: 'h1', ms: 8000, mode: 'hang' }, { id: 'h2', ms: 8000, mode: 'hang' }, { id: 'z', ms: 100 }];
  const r = T.run(T.mkScene('vp-pooldead', { commands, parallel: { workers: 3, pool: ['k', 'h1', 'h2'] } }));
  const pids = fs.readFileSync(path.join(r.log, 'pids.log'), 'utf8').split('\n').filter(Boolean).map((l) => Number(l.split(' ')[1]));
  let left = pids.filter(alive);
  for (let i = 0; i < POLL_TRIES && left.length > 0; i += 1) { sleep(POLL_MS); left = pids.filter(alive); }
  for (const pid of left) { try { process.kill(pid, 'SIGKILL'); } catch (_e) { /* ended meanwhile */ } } // the case started them: it stops them, whatever the verdict
  T.expect(r.rc === 2 && r.rec.error === 'spawn_failed', `want exit 2 spawn_failed, got rc=${r.rc} ${JSON.stringify(r.rec).slice(0, 200)}`);
  T.expect(T.times(r.ev, 'S', 'z').length === 0, 'z ran although the run ended with spawn_failed');
  T.expect(T.times(r.ev, 'S', 'n0').length === 0, 'n0 (plan index 0, outside the pool) ran although the pool was dead');
  T.expect(pids.length >= 3 && left.length === 0, `${left.length} suite process(es) were still alive ${POLL_TRIES * POLL_MS} ms after the run`);
});

T.test('VP-GATES-FIRST (a): a destructive finding ends the run before the pool: no pool process, no suite', () => {
  const ids = ['a', 'b', 'c'];
  const r = T.run(T.mkScene('vp-gate-refuse', { commands: named(ids, 300), parallel: { workers: 3, pool: ids } }), { env: { A1_VP_GATE: 'refuse' } });
  T.expect(r.rc === 2 && r.rec.error === 'destructive_tests_bare', `want exit 2 destructive_tests_bare, got rc=${r.rc} ${JSON.stringify(r.rec).slice(0, 200)}`);
  T.expect(r.order.includes('gate') && !r.order.includes('pool'), `order: ${r.order.join(',')}`);
  T.expect(r.ev.length === 0, `${r.ev.length} suite events: a suite ran`);
});

T.test('VP-GATES-FIRST (b): the gate is judged before the pool starts', () => {
  const ids = ['a', 'b', 'c'];
  const r = T.run(T.mkScene('vp-gate-order', { commands: named(ids, 300), parallel: { workers: 3, pool: ids } }), { env: { A1_VP_GATE: 'order' } });
  T.expect(r.rc === 0 && r.rec.parallel && r.rec.parallel.used === true, `rc=${r.rc} parallel=${JSON.stringify(r.rec.parallel)} error=${r.rec.error}`);
  T.expect(r.order.join(',') === 'gate,pool', `want gate before pool, got ${r.order.join(',') || 'nothing'}`);
});

T.test('VP-GATES-FIRST (c): a config change does not stop the pool: every command has a result and the report is red verify_config_changed', () => {
  const ids = ['a', 'b', 'c'];
  const r = T.run(T.mkScene('vp-gate-config', { commands: named(ids, 300), parallel: { workers: 3, pool: ids }, headParallel: { workers: 2, pool: ids } }));
  T.expect(r.rec.verdict === 'fail' && r.rec.reasons[0] === 'verify_config_changed', `verdict=${r.rec.verdict} reasons=${JSON.stringify(r.rec.reasons)} error=${r.rec.error}`);
  T.expect(r.rec.commands.length === 3 && T.times(r.ev, 'E').length === 3, 'every command must have a result');
  T.expect(r.rec.parallel && r.rec.parallel.used === true && r.rec.parallel.workers === 3, `parallel=${JSON.stringify(r.rec.parallel)}`);
});

function serialPath(label, makeScene, o, reasonWant) {
  T.test(label, () => {
    const r = T.run(makeScene(), o);
    T.expect(r.rc === 0 && r.rec.verdict === 'pass', `rc=${r.rc} verdict=${r.rec.verdict} error=${r.rec.error} ${r.rec.message || ''}`);
    if (reasonWant === null) T.expect(!('parallel' in r.rec), `the report must have no parallel field, saw ${JSON.stringify(r.rec.parallel)}`);
    else T.expect(r.rec.parallel && r.rec.parallel.used === false && r.rec.parallel.reason === reasonWant, `parallel=${JSON.stringify(r.rec.parallel)} want ${reasonWant}`);
    T.expect(T.times(r.ev, 'S').length >= 3 && T.maxConc(r.ev) === 1, `commands must run one at a time (saw ${T.maxConc(r.ev)} at once, ${T.times(r.ev, 'S').length} starts)`);
  });
}
const POOL3 = { workers: 3, pool: ['a', 'b', 'c'] };
serialPath('VP-PATHS-SERIAL (bare run, no hull): serial, reason not_in_hull', () => T.mkScene('vp-bare', { commands: named(['a', 'b', 'c'], 300), parallel: POOL3 }), { hull: false }, 'not_in_hull');
serialPath('VP-PATHS-SERIAL (eager path, no lazyBase): serial, no parallel field', () => T.mkScene('vp-eager', { commands: named(['a', 'b', 'c'], 300), parallel: POOL3 }), { opts: { lazyBase: false } }, null);
serialPath('VP-PATHS-SERIAL (wrapper): serial, reason wrapper_or_hull_command', () => T.mkScene('vp-wrapper', { commands: named(['a', 'b', 'c'], 300), parallel: POOL3, wrapper: true }), {}, 'wrapper_or_hull_command');

T.test('VP-PATHS-SERIAL (per-command hull): the real decide() keeps a plan with a hull or wrapper command serial', () => {
  const { decide } = require(path.join(T.LIB, 'verify-parallel.cjs'));
  const input = { enabled: true, serialRequested: false, hull: true, plain: false, cfg: { parallel: { workers: 3, pool: ['a', 'b'] } }, knownIds: ['a', 'b'], headIds: ['a', 'b'] };
  const d = decide(input);
  T.expect(d.used === false && d.reason === 'wrapper_or_hull_command', JSON.stringify(d));
  const ok = decide({ ...input, plain: true });
  T.expect(ok.used === true && ok.workers === 3, `the same input with plain commands must be parallel: ${JSON.stringify(ok)}`);
});

T.finish('pool-checks');
