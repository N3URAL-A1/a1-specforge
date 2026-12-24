'use strict';
// a1-verify-parallel, part 1: the settings (spec 059 wave 19, FR-034). Black-box through the real runVerify (see scene.cjs).
// Cases: VP-SET-VALID, VP-SET-MISSING, VP-SET-WORKERS-TYPE, VP-SET-NOT-OBJECT, VP-SET-POOL-TYPE, VP-SET-UNKNOWNFIELD, VP-SET-DOUBLEID, VP-SET-W0,
// VP-SET-W7, VP-SET-W25, VP-SET-UNKNOWNID, VP-SET-NEVER-TYPE, VP-SET-NEVER-UNKNOWNID, VP-SET-HOSTSKIP, VP-HEAD-IGNORED, VP-NEWSUITE-ALONE.
// A bad setting gives a serial run (reason settings_missing or settings_invalid, never two commands alive at once) and the run still passes.
// Mutants (see mutants.cjs): M1 settings read from the head -> VP-HEAD-IGNORED; M2 invalid settings run parallel -> VP-SET-UNKNOWNID;
// M8 an unnamed command joins the pool -> VP-NEWSUITE-ALONE.

const T = require('./scene.cjs');

const OVERLAP_MS = 1500; // an overlap case needs runs long against the start skew of a loaded host
const trio = (ms = 300) => [{ id: 'a', ms }, { id: 'b', ms }, { id: 'c', ms }];
const GOOD = { workers: 3, pool: ['a', 'b', 'c'] };

function serialBecause(label, parallel, reason) {
  T.test(label, () => {
    const r = T.run(T.mkScene(label.toLowerCase(), { commands: trio(), parallel }));
    T.expect(r.rc === 0 && r.rec.verdict === 'pass', `rc=${r.rc} verdict=${r.rec.verdict} error=${r.rec.error} ${r.rec.message || ''}`);
    T.expect(r.rec.parallel && r.rec.parallel.used === false && r.rec.parallel.reason === reason, `parallel=${JSON.stringify(r.rec.parallel)} want reason ${reason}`);
    T.expect(T.times(r.ev, 'S').length === 3, `the three commands must all have run, saw ${T.times(r.ev, 'S').length}`);
    T.expect(T.maxConc(r.ev) === 1, `no two commands may overlap, saw ${T.maxConc(r.ev)} at once`);
  });
}

T.test('VP-SET-VALID: workers 3, three pool commands: used, reason pool, three at once', () => {
  const r = T.run(T.mkScene('vp-set-valid', { commands: trio(OVERLAP_MS), parallel: GOOD }));
  T.expect(r.rc === 0 && r.rec.verdict === 'pass', `rc=${r.rc} verdict=${r.rec.verdict} error=${r.rec.error} ${r.rec.message || ''}`);
  T.expect(r.rec.parallel && r.rec.parallel.used === true && r.rec.parallel.reason === 'pool' && r.rec.parallel.workers === 3, `parallel=${JSON.stringify(r.rec.parallel)}`);
  T.expect(T.maxConc(r.ev) === 3, `want 3 at once, saw ${T.maxConc(r.ev)}`);
});

serialBecause('VP-SET-MISSING: no parallel key', undefined, 'settings_missing');
serialBecause('VP-SET-WORKERS-TYPE: workers is a string', { workers: '3', pool: ['a', 'b', 'c'] }, 'settings_invalid');
serialBecause('VP-SET-NOT-OBJECT: parallel is a number', 3, 'settings_invalid');
serialBecause('VP-SET-POOL-TYPE: pool is a string', { workers: 3, pool: 'a' }, 'settings_invalid');
serialBecause('VP-SET-UNKNOWNFIELD: an extra field', { ...GOOD, speed: 9 }, 'settings_invalid');
serialBecause('VP-SET-DOUBLEID: an id twice in the pool', { workers: 3, pool: ['a', 'b', 'a'] }, 'settings_invalid');
serialBecause('VP-SET-W0: workers 0', { ...GOOD, workers: 0 }, 'settings_invalid');
serialBecause('VP-SET-W7: workers 7', { ...GOOD, workers: 7 }, 'settings_invalid');
serialBecause('VP-SET-W25: workers 2.5', { ...GOOD, workers: 2.5 }, 'settings_invalid');
serialBecause('VP-SET-UNKNOWNID: an id that is not in the base plan', { workers: 3, pool: ['a', 'b', 'zz'] }, 'settings_invalid');
serialBecause('VP-SET-NEVER-TYPE: never_together holds a one-element pair', { ...GOOD, never_together: [['a']] }, 'settings_invalid');
serialBecause('VP-SET-NEVER-UNKNOWNID: never_together names an unknown id', { ...GOOD, never_together: [['a', 'zz']] }, 'settings_invalid');

T.test('VP-SET-HOSTSKIP: a host-skipped id in the pool is accepted', () => {
  const commands = [...trio(OVERLAP_MS), { id: 'd', ms: 300, requiresHost: ['plan9'] }];
  const r = T.run(T.mkScene('vp-set-hostskip', { commands, parallel: { workers: 3, pool: ['a', 'b', 'd'] } }));
  T.expect(r.rc === 0 && r.rec.verdict === 'pass', `rc=${r.rc} verdict=${r.rec.verdict} error=${r.rec.error}`);
  T.expect(r.rec.skipped_on_host.length === 1, `d must be skipped on this host: ${JSON.stringify(r.rec.skipped_on_host)}`);
  T.expect(r.rec.parallel && r.rec.parallel.used === true && r.rec.parallel.reason === 'pool', `parallel=${JSON.stringify(r.rec.parallel)}`);
  T.expect(T.maxConc(r.ev, ['a', 'b']) === 2, `a and b must run side by side, saw ${T.maxConc(r.ev, ['a', 'b'])}`);
});

T.test('VP-HEAD-IGNORED: the head raises workers to 4: the base value 2 is used, the run is red verify_config_changed, all four have a result', () => {
  const four = ['a', 'b', 'c', 'd'].map((id) => ({ id, ms: OVERLAP_MS }));
  const pool = ['a', 'b', 'c', 'd'];
  const r = T.run(T.mkScene('vp-head-ignored', { commands: four, parallel: { workers: 2, pool }, headParallel: { workers: 4, pool } }));
  T.expect(r.rec.parallel && r.rec.parallel.workers === 2 && r.rec.parallel.used === true, `parallel=${JSON.stringify(r.rec.parallel)} error=${r.rec.error}`);
  T.expect(T.maxConc(r.ev) === 2, `want exactly 2 at once (the base value), saw ${T.maxConc(r.ev)}`);
  T.expect(r.rec.verdict === 'fail' && r.rec.reasons.includes('verify_config_changed'), `verdict=${r.rec.verdict} reasons=${JSON.stringify(r.rec.reasons)}`);
  T.expect(r.rec.commands.length === 4 && T.times(r.ev, 'E').length === 4, `all four commands must have a result: ${r.rec.commands.length} records, ${T.times(r.ev, 'E').length} ends`);
});

T.test('VP-HEAD-IGNORED-REMOVED: the head removes the parallel key: the base value still applies', () => {
  const pool = ['a', 'b', 'c'];
  const r = T.run(T.mkScene('vp-head-removed', { commands: trio(OVERLAP_MS), parallel: { workers: 3, pool }, headParallel: undefined }));
  T.expect(r.rec.parallel && r.rec.parallel.used === true && r.rec.parallel.workers === 3, `parallel=${JSON.stringify(r.rec.parallel)} error=${r.rec.error}`);
  T.expect(r.rec.reasons.includes('verify_config_changed'), `reasons=${JSON.stringify(r.rec.reasons)}`);
});

T.test('VP-NEWSUITE-ALONE: a suite only the head has (not named in the pool) runs alone, after the pool', () => {
  const s1 = 'suites/s1.cjs';
  const s2 = 'suites/s2.cjs';
  const r = T.run(T.mkScene('vp-newsuite', { each: [{ id: 's1', ms: OVERLAP_MS }, { id: 's2', ms: OVERLAP_MS }], parallel: { workers: 3, pool: [s1, s2] }, headEach: [{ id: 's3', ms: 300 }] }));
  T.expect(r.rc === 0 && r.rec.verdict === 'pass', `rc=${r.rc} verdict=${r.rec.verdict} error=${r.rec.error} ${r.rec.message || ''}`);
  T.expect(r.rec.parallel && r.rec.parallel.used === true, `parallel=${JSON.stringify(r.rec.parallel)}`);
  const lastPoolEnd = Math.max(...T.times(r.ev, 'E', 's1'), ...T.times(r.ev, 'E', 's2'));
  const s3Start = T.times(r.ev, 'S', 's3')[0];
  T.expect(s3Start !== undefined, 's3 never ran');
  T.expect(s3Start >= lastPoolEnd, `s3 started ${lastPoolEnd - s3Start} ms before the pool ended`);
  T.expect(T.maxConc(r.ev, ['s1', 's2']) === 2, 's1 and s2 must run side by side');
});

T.finish('settings-checks');
