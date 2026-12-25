'use strict';
// a1-verify-parallel, part 3: the verdicts stay the serial ones, and the kill switches (spec 059 wave 19, FR-033, FR-035, FR-036).
// Black-box through the real runVerify (see scene.cjs). A parallel run and a `serialSuites` run of the same tree must give the same report:
// same ids, order and fields, except times and the `parallel` field.
// Cases: VP-EQUAL-GREEN, VP-EQUAL-RED, VP-EQUAL-TIMEOUT, VP-EQUAL-KILL, VP-EQUAL-FLAKY, VP-FLAKY-RED, VP-BASERED, VP-BASE-ALONE, VP-RETRY-ALONE,
// VP-REAL-RED-10, VP-KILL-CONST, VP-KILL-FLAG, VP-KILL-CLI (end to end through pr merge-check), VP-KILL-ONEWORKER, VP-ROLLBACK-1LINE, VP-LINES.
// Mutants (see mutants.cjs): M3 retry inside the pool -> VP-RETRY-ALONE; M4 base inside the pool -> VP-BASE-ALONE; M5 a green retry replaces the red
// -> VP-FLAKY-RED; M7 results in finish order -> VP-EQUAL-GREEN; M11 the constant ignored -> VP-KILL-CONST;
// M16 serialSuites not passed on by pr-merge-check.cjs -> VP-KILL-CLI; M17 `parallel` dropped from suites -> VP-KILL-CLI.

const fs = require('fs');
const path = require('path');
const T = require('./scene.cjs');

const REAL_RED_RUNS = 10;
const SLOW_MS = 1500;
const MIN_SLOW_MS = 1200; // lower bound only: a loaded host makes runs longer, never shorter
const LIMITS = Object.freeze({ 'verify-parallel.cjs': 260, 'verify-parallel-pool.cjs': 180, 'verify-run.cjs': 788 });
const HARD_LIMIT = 800;
const HANG_TIMEOUT_MS = 2500; // the hanging command is ended by its own limit; the case checks the result, not the time

const named = (ids, ms, extra = {}) => ids.map((id) => ({ id, ms, ...extra }));
const IDS4 = ['a', 'b', 'c', 'd'];
const pool4 = { workers: 3, pool: IDS4 };

/** One parallel and one serial run of the same scene; checks that the reports are equal and that the first really ran in parallel. */
function equalRuns(scene) {
  const par = T.run(scene);
  const ser = T.run(scene, { opts: { serialSuites: true } });
  T.expect(par.rec.parallel && par.rec.parallel.used === true, `parallel=${JSON.stringify(par.rec.parallel)} error=${par.rec.error} ${par.rec.message || ''}`);
  T.expect(ser.rec.parallel && ser.rec.parallel.used === false && ser.rec.parallel.reason === 'serial_requested', `serial run parallel=${JSON.stringify(ser.rec.parallel)}`);
  T.expect(par.rc === ser.rc, `exit codes differ: ${par.rc} and ${ser.rc}`);
  const a = JSON.stringify(T.strip(par.rec));
  const b = JSON.stringify(T.strip(ser.rec));
  T.expect(a === b, `the reports differ:\n  parallel ${a.slice(0, 600)}\n  serial   ${b.slice(0, 600)}`);
  return { par, ser };
}

T.test('VP-EQUAL-GREEN: green tree: same report as the serial run, and every duration belongs to its own command', () => {
  const commands = [{ id: 'slow', ms: SLOW_MS }, ...named(['q1', 'q2', 'q3'], 100)];
  const { par } = equalRuns(T.mkScene('vp-eq-green', { commands, parallel: { workers: 3, pool: ['slow', 'q1', 'q2', 'q3'] } }));
  T.expect(par.rec.verdict === 'pass', `verdict=${par.rec.verdict}`);
  T.expect(par.rec.commands.map((c) => c.id).join(',') === 'slow,q1,q2,q3', `plan order lost: ${par.rec.commands.map((c) => c.id).join(',')}`);
  const [slow, ...quick] = par.rec.commands;
  T.expect(slow.duration_ms >= MIN_SLOW_MS && quick.every((c) => c.duration_ms < slow.duration_ms), `durations of the wrong commands: ${par.rec.commands.map((c) => `${c.id}=${c.duration_ms}`).join(' ')}`);
});

T.test('VP-EQUAL-RED: a command red on the head only: same red report as the serial run', () => {
  const commands = [{ id: 'a', ms: 150, mode: 'redOnBroken' }, ...named(['b', 'c', 'd'], 150)];
  const { par } = equalRuns(T.mkScene('vp-eq-red', { commands, parallel: pool4, headBroken: true }));
  T.expect(par.rec.verdict === 'fail' && par.rec.reason === 'command_failed', `verdict=${par.rec.verdict} reason=${par.rec.reason}`);
});

T.test('VP-EQUAL-TIMEOUT: a command that hangs keeps its own time limit: same timed_out report as the serial run', () => {
  const commands = [{ id: 'a', ms: 100, mode: 'hangOnBroken', timeoutMs: HANG_TIMEOUT_MS }, ...named(['b', 'c', 'd'], 150)];
  const { par } = equalRuns(T.mkScene('vp-eq-timeout', { commands, parallel: pool4, headBroken: true }));
  T.expect(par.rec.commands[0].timed_out === true && par.rec.commands[0].reason === 'timeout', `a: ${JSON.stringify(par.rec.commands[0]).slice(0, 300)}`);
});

T.test('VP-EQUAL-KILL: a command that is killed by a signal keeps that result: same report as the serial run', () => {
  const commands = [{ id: 'a', ms: 100, mode: 'killOnBroken' }, ...named(['b', 'c', 'd'], 150)];
  const { par } = equalRuns(T.mkScene('vp-eq-kill', { commands, parallel: pool4, headBroken: true }));
  T.expect(par.rec.verdict === 'fail' && par.rec.commands[0].signal === 'SIGKILL', `a: ${JSON.stringify(par.rec.commands[0]).slice(0, 300)}`);
});

let flaky = null;
T.test('VP-EQUAL-FLAKY: red first, green on the retry: same report as the serial run', () => {
  const commands = [{ id: 'a', ms: 150, mode: 'flaky' }, ...named(['b', 'c', 'd'], 150)];
  flaky = equalRuns(T.mkScene('vp-eq-flaky', { commands, parallel: pool4 })).par;
});

T.test('VP-FLAKY-RED: red then green on the retry is new_flaky and the verdict is red', () => {
  T.expect(flaky !== null, 'the flaky run above did not finish');
  T.expect(flaky.rec.verdict === 'fail' && flaky.rec.reason === 'new_flaky', `verdict=${flaky.rec.verdict} reason=${flaky.rec.reason}`);
  T.expect(flaky.rec.flaky.length === 1 && flaky.rec.flaky[0].command === 'a', `flaky=${JSON.stringify(flaky.rec.flaky)}`);
});

T.test('VP-BASERED: red on the head and on the base is pre-existing red, as in the serial run', () => {
  const commands = [{ id: 'a', ms: 150, mode: 'red' }, ...named(['b', 'c', 'd'], 150)];
  const { par } = equalRuns(T.mkScene('vp-basered', { commands, parallel: pool4 }));
  T.expect(par.rec.pre_existing_red.length === 1 && par.rec.pre_existing_red[0].command === 'a', `pre_existing_red=${JSON.stringify(par.rec.pre_existing_red)}`);
});

/** The flaky scene of the next two cases: f is short and fails once, g and h are long, so a base or retry run that slips into the pool shows. */
function flakyScene(label) {
  const commands = [{ id: 'f', ms: 200, mode: 'flaky' }, ...named(['g', 'h'], 700)];
  return T.run(T.mkScene(label, { commands, parallel: { workers: 3, pool: ['f', 'g', 'h'] } }));
}

T.test('VP-BASE-ALONE: the base run starts when every first run has ended and runs alone', () => {
  const r = flakyScene('vp-base-alone');
  T.expect(r.rec.parallel && r.rec.parallel.used === true, `parallel=${JSON.stringify(r.rec.parallel)} error=${r.rec.error}`);
  const end = T.firstRunsEnd(r.ev);
  const f = T.times(r.ev, 'S', 'f');
  T.expect(f.length >= 2, `f must have a base run, saw ${f.length} starts`);
  const later = ['f', 'g', 'h'].flatMap((id) => T.times(r.ev, 'S', id).slice(1));
  T.expect(later.every((t) => t >= end), `${later.filter((t) => t < end).length} base or retry run(s) started before the last first run ended`);
  const baseEnd = T.times(r.ev, 'E', 'f')[1];
  T.expect(r.ev.filter((e) => e.k === 'S' && e.t > f[1] && e.t < baseEnd).length === 0, 'another command started while the base run was running');
});

T.test('VP-RETRY-ALONE: exactly one retry, after the base run, alone', () => {
  const r = flakyScene('vp-retry-alone');
  const f = T.times(r.ev, 'S', 'f');
  T.expect(f.length === 3, `f must start 3 times (first, base, retry), saw ${f.length}`);
  T.expect(T.times(r.ev, 'S', 'g').length === 1 && T.times(r.ev, 'S', 'h').length === 1, 'g and h must start once');
  T.expect(f[2] >= T.times(r.ev, 'E', 'f')[1] && f[2] >= T.firstRunsEnd(r.ev), 'the retry started before the base run or a first run ended');
  T.expect(T.maxConc(r.ev, ['f']) === 1, 'the runs of f overlapped');
});

T.test(`VP-REAL-RED-10: a planted real red is red in ${REAL_RED_RUNS} of ${REAL_RED_RUNS} parallel runs`, () => {
  const commands = [{ id: 'a', ms: 120, mode: 'redOnBroken' }, ...named(['b', 'c', 'd'], 120)];
  const scene = T.mkScene('vp-real-red', { commands, parallel: pool4, headBroken: true });
  const reds = Array.from({ length: REAL_RED_RUNS }, () => T.run(scene)).filter((r) => r.rec.verdict === 'fail' && r.rec.reason === 'command_failed' && r.rec.parallel.used === true);
  T.expect(reds.length === REAL_RED_RUNS, `${reds.length} of ${REAL_RED_RUNS} runs were red command_failed in parallel`);
});

function noOverlap(label, reason, scene, o) {
  T.test(label, () => {
    const r = T.run(scene(), o);
    T.expect(r.rc === 0 && r.rec.verdict === 'pass', `rc=${r.rc} verdict=${r.rec.verdict} error=${r.rec.error} ${r.rec.message || ''}`);
    T.expect(r.rec.parallel && r.rec.parallel.used === false && r.rec.parallel.reason === reason, `parallel=${JSON.stringify(r.rec.parallel)} want ${reason}`);
    T.expect(T.times(r.ev, 'S').length === 4 && T.maxConc(r.ev) === 1, `saw ${T.times(r.ev, 'S').length} starts and ${T.maxConc(r.ev)} at once`);
  });
}
const four = (label, parallel) => () => T.mkScene(label, { commands: named(IDS4, 250), parallel });

noOverlap('VP-KILL-FLAG: serialSuites (--serial-suites): no overlap, reason serial_requested', 'serial_requested', four('vp-kill-flag', pool4), { opts: { serialSuites: true } });
T.test('VP-KILL-CLI: through the real pr merge-check: suites.parallel is reported, and --serial-suites gives serial_requested with no overlap', () => {
  const ids = ['a', 'b', 'c'];
  const scene = T.mkScene('vp-kill-cli', { commands: named(ids, 1500), parallel: { workers: 3, pool: ids } });
  const par = T.runMergeCheck(scene);
  T.expect(par.report !== null, `no report: rc=${par.rc} ${par.err}`);
  const p = par.report.suites.parallel;
  T.expect(p && p.used === true && p.reason === 'pool' && p.workers === 3, `without the flag: suites.parallel=${JSON.stringify(p)} rc=${par.rc}`);
  T.expect(T.maxConc(par.ev) >= 2, `without the flag the commands must overlap, saw ${T.maxConc(par.ev)} at once`);
  const ser = T.runMergeCheck(scene, ['--serial-suites']);
  T.expect(ser.report !== null, `no report with the flag: rc=${ser.rc} ${ser.err}`);
  const s = ser.report.suites.parallel;
  T.expect(s && s.used === false && s.reason === 'serial_requested', `with --serial-suites: suites.parallel=${JSON.stringify(s)} rc=${ser.rc}`);
  T.expect(T.times(ser.ev, 'S').length === 3 && T.maxConc(ser.ev) === 1, `with --serial-suites: ${T.times(ser.ev, 'S').length} starts, ${T.maxConc(ser.ev)} at once (want 3 and 1)`);
  const help = require(path.join(T.LIB, 'help-merge-check.cjs')).MERGE_CHECK_HELP;
  T.expect(help.includes('--serial-suites') && help.includes('suites.parallel'), 'the help must name --serial-suites and suites.parallel');
});

noOverlap('VP-KILL-ONEWORKER: workers 1 on the base: no overlap, reason one_worker', 'one_worker', four('vp-kill-one', { workers: 1, pool: IDS4 }), {});

const CONSTANT_LINE = 'const VERIFY_PARALLEL_ENABLED = true;';
/** A copy of the tree under test whose kill-switch constant is false, and the number of lines that differ from the original. */
function disabledCopy() {
  const copy = path.join(T.mkWork('lib-copy'), '_shared');
  fs.cpSync(T.SHARED, copy, { recursive: true });
  const file = path.join(copy, 'lib', 'verify-parallel.cjs');
  const text = fs.readFileSync(file, 'utf8');
  T.expect(text.split(CONSTANT_LINE).length === 2, `the line "${CONSTANT_LINE}" must occur exactly once in verify-parallel.cjs`);
  fs.writeFileSync(file, text.replace(CONSTANT_LINE, () => CONSTANT_LINE.replace('true', 'false')));
  const was = text.split('\n');
  const now = fs.readFileSync(file, 'utf8').split('\n');
  return { lib: path.join(copy, 'lib'), changed: now.filter((l, i) => l !== was[i]).length, sameLength: was.length === now.length };
}

T.test('VP-KILL-CONST: VERIFY_PARALLEL_ENABLED false: no overlap, reason disabled', () => {
  const copy = disabledCopy();
  const r = T.run(four('vp-kill-const', pool4)(), { lib: copy.lib });
  T.expect(r.rc === 0 && r.rec.verdict === 'pass', `rc=${r.rc} verdict=${r.rec.verdict} error=${r.rec.error} ${r.rec.message || ''}`);
  T.expect(r.rec.parallel && r.rec.parallel.used === false && r.rec.parallel.reason === 'disabled', `parallel=${JSON.stringify(r.rec.parallel)}`);
  T.expect(T.times(r.ev, 'S').length === 4 && T.maxConc(r.ev) === 1, `saw ${T.maxConc(r.ev)} at once`);
});

T.test('VP-ROLLBACK-1LINE: the rollback is a one-line diff', () => {
  const copy = disabledCopy();
  T.expect(copy.sameLength && copy.changed === 1, `${copy.changed} line(s) differ, same length ${copy.sameLength}`);
});

T.test('VP-LINES: both new files and verify-run.cjs are within their limit (verify-run.cjs never above 800)', () => {
  for (const [file, limit] of Object.entries(LIMITS)) {
    const n = fs.readFileSync(path.join(T.LIB, file), 'utf8').split('\n').length - 1;
    T.expect(n <= limit && n <= HARD_LIMIT, `${file} has ${n} lines, limit ${limit}`);
  }
});

T.finish('settle-checks');
