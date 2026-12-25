'use strict';
// Mutant arms of a1-verify-parallel (spec 059 wave 19, plan step 4: the mutants M1..M27; M18..M27 belong to the wave 19 hardening). NOT part of the normal run (it starts one
// check program once per mutant, about 15 minutes in all). Run it by hand:
//   A1_VP_MUTANTS=1 bash _test-fixtures/a1-verify-parallel/run-tests.sh            # all of them
//   A1_VP_MUTANTS=1 bash _test-fixtures/a1-verify-parallel/run-tests.sh M1 M10     # some
// Each arm copies the tree under test (A1_FX_SHARED, default this checkout's _shared) into a private directory, applies ONE edit to the copy
// (the needle must occur exactly once, else the arm FAILs and nothing is skipped silently), runs the named check program against the copy and
// expects the named case to print a FAIL line (the mutant is killed). The live tree is never edited.
// Mutants M3/M4 put extra runs into the pool (the retry or base run "inside the pool" as far as the pool can show it: a second run of each pool command
// that starts while first runs are still going), M10 calls the pool before the destructive gate, M16/M17 edit pr-merge-check.cjs (the flag is not passed on,
// `parallel` is not in the report) and are killed by the end-to-end case VP-KILL-CLI.

const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { mkWork } = require('../lib/safe-tmp.cjs');

const HERE = __dirname;
const SHARED = process.env.A1_FX_SHARED || path.resolve(HERE, '..', '..', '_shared');
const RUN_TIMEOUT_MS = 15 * 60 * 1000;
const PJ = 'verify-parallel.cjs';

const MUTANTS = [
  { id: 'M1', name: 'settings read from the head', part: 'settings-checks', file: PJ, needle: 'cfg: baseSettings(project, baseSha),', repl: "cfg: baseSettings(project, 'HEAD'),", kills: ['VP-HEAD-IGNORED:'] },
  { id: 'M2', name: 'invalid settings run parallel (unknown id accepted)', part: 'settings-checks', file: PJ, needle: 'if (!p.pool.every((id) => known.has(id))) return INVALID;', repl: '', kills: ['VP-SET-UNKNOWNID:'] },
  { id: 'M3', name: 'retry inside the pool (second runs in the pool, after the first)', part: 'settle-checks', file: PJ, needle: "const pool = runPool(buildJobs(entries, 'h', ctx), d, ctx);", repl: "const pool = runPool([...buildJobs(entries, 'h', ctx), ...buildJobs(entries, 'r', ctx)], d, ctx);", kills: ['VP-RETRY-ALONE:'] },
  { id: 'M4', name: 'base inside the pool (extra runs ahead of the first runs)', part: 'settle-checks', file: PJ, needle: "const pool = runPool(buildJobs(entries, 'h', ctx), d, ctx);", repl: "const pool = runPool([...buildJobs(entries, 'b', ctx), ...buildJobs(entries, 'h', ctx)], d, ctx);", kills: ['VP-BASE-ALONE:'] },
  { id: 'M5', name: 'a green retry replaces the red (new_flaky dropped)', part: 'settle-checks', file: 'verify-base.cjs', needle: "if (reason === null && flaky.some((i) => !flakyBase.includes(i))) reason = 'new_flaky';", repl: '', kills: ['VP-FLAKY-RED:'] },
  { id: 'M6', name: 'a missing result counts as passed', part: 'pool-checks', file: PJ, needle: 'const MISSING = Object.freeze({ spawnError: true });', repl: 'const MISSING = Object.freeze({ status: 0, signal: null, timedOut: false });', kills: ['VP-POOLDEAD:'] },
  { id: 'M7', name: 'results in finish order', part: 'settle-checks', file: PJ, needle: '(done || []).forEach((x) => { raws[x.key] = x.result; });', repl: '(done || []).forEach((x, n) => { raws[jobs[n].key] = x.result; });', kills: ['VP-EQUAL-GREEN:'] },
  { id: 'M8', name: 'an unnamed command joins the pool', part: 'settings-checks', file: PJ, needle: 'const pool = s.pool.filter((id) => input.headIds.includes(id));', repl: 'const pool = [...new Set(input.headIds)];', kills: ['VP-NEWSUITE-ALONE:'] },
  { id: 'M9', name: 'pair rule removed', part: 'pool-checks', file: PJ, needle: 'const conflicts = (never, a, b) => never.some(([x, y]) => (x === a && y === b) || (x === b && y === a));', repl: 'const conflicts = () => false;', kills: ['VP-PAIR:'] },
  { id: 'M10', name: 'the pool before the gates', part: 'pool-checks', file: 'verify-run.cjs', needle: '  const destructive = vdest.destructiveGate(dgPlan, sel, process.env, { isBareRun });', repl: '  vp.firstRuns(project, timed, headTimed, baseSha, { cwd: project, tmp: project, env: { ...process.env }, serialSuites: false });\n  const destructive = vdest.destructiveGate(dgPlan, sel, process.env, { isBareRun });', kills: ['VP-GATES-FIRST (a)', 'VP-GATES-FIRST (b)'] },
  { id: 'M11', name: 'the constant ignored', part: 'settle-checks', file: PJ, needle: 'enabled: VERIFY_PARALLEL_ENABLED,', repl: 'enabled: true,', kills: ['VP-KILL-CONST:'] },
  { id: 'M12', name: 'worker limit ignored', part: 'pool-checks', file: PJ, needle: 'if (running.length >= workers) return -1;', repl: '', kills: ['VP-MAX:'] },
  { id: 'M13', name: 'same-command rule removed', part: 'pool-checks', file: PJ, needle: '!running.some((r) => r.id === j.id) && ', repl: '', kills: ['VP-SAMECMD:'] },
  { id: 'M14', name: 'the rest started together with the pool', part: 'pool-checks', file: PJ, needle: 'const entries = entriesOf(cmds, d.pool);', repl: 'const entries = entriesOf(cmds, [...new Set(cmds.map((c) => c.id))]);', kills: ['VP-ALONE-AFTER:'] },
  { id: 'M15', name: 'the bare path uses the pool', part: 'pool-checks', file: PJ, needle: "if (!input.hull) return serial('not_in_hull');", repl: '', kills: ['VP-PATHS-SERIAL (bare run'] },
  { id: 'M16', name: 'serialSuites not passed on to runVerify', part: 'settle-checks', file: 'pr-merge-check.cjs', needle: ', serialSuites: opts.serialSuites === true });', repl: ' });', kills: ['VP-KILL-CLI:'] },
  { id: 'M17', name: '`parallel` dropped from suites', part: 'settle-checks', file: 'pr-merge-check.cjs', needle: '...(record.parallel ? { parallel: record.parallel } : {}),', repl: '', kills: ['VP-KILL-CLI:'] },
  { id: 'M18', name: 'a frozen group runner gets no SIGCONT', part: 'harden-checks', file: PJ, needle: "signalPid(pid, 'SIGCONT');", repl: '', kills: ['VP-HARD-STALL:'] },
  { id: 'M19', name: 'the pool exit status is not checked', part: 'harden-checks', file: PJ, needle: 'const clean = r.status === 0 && !r.signal && !r.error;', repl: 'const clean = true;', kills: ['VP-HARD-EXIT-STATUS:', 'VP-HARD-EXIT-SIGNAL:'] },
  { id: 'M20', name: 'the pool looks for its parent only at a job start or end', part: 'harden-checks', file: 'verify-parallel-pool.cjs', needle: 'const ORPHAN_CHECK_MS = 500;', repl: 'const ORPHAN_CHECK_MS = 600000;', kills: ['VP-HARD-ORPHAN:'] },
  { id: 'M21', name: 'a spawnError entry of a living pool does not stop the run', part: 'harden-checks', file: PJ, needle: 'if (lost !== undefined) throw', repl: 'if (pool.died !== null && lost !== undefined) throw', kills: ['VP-HARD-SPAWNERR-FIRST:'] },
  { id: 'M22', name: 'no SIGKILL of the suite group (only the runner)', part: 'harden-checks', file: PJ, needle: "for (const g of groups) signalPid(-g, 'SIGKILL');", repl: '', kills: ['VP-HARD-REFREEZE:'] },
  { id: 'M23', name: 'the pool limit is the plain sum of all limits', part: 'harden-checks', file: PJ, needle: 'const serializes = relevantNever.length > 0 || ids.size !== jobs.length;', repl: 'const serializes = true;', kills: ['VP-HARD-STALL:'] },
  { id: 'M24', name: 'the pid file is opened blocking (a FIFO hangs the reaper)', part: 'harden-checks', file: PJ, needle: 'fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK', repl: 'fs.constants.O_RDONLY', kills: ['VP-HARD-FIFO:'] },
  { id: 'M25', name: '`ps` without -ww (COLUMNS cuts the args, the identity check never matches)', part: 'harden-checks', file: PJ, needle: "['-ww', '-o', 'args=',", repl: "['-o', 'args=',", kills: ['VP-HARD-STALL-COLUMNS:'] },
  { id: 'M26', name: 'the pid file is opened following a symlink', part: 'harden-checks', file: PJ, needle: 'fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK', repl: 'fs.constants.O_RDONLY | fs.constants.O_NONBLOCK', kills: ['VP-HARD-SYMLINK:'] },
  { id: 'M27', name: 'the pid file is read without the regular-file and size check', part: 'harden-checks', file: PJ, needle: 'if (!st.isFile() || st.size > MAX_PID_FILE_BYTES) return [];', repl: '', kills: ['VP-HARD-BIGFILE:'] },
];

function apply(m, copy) {
  const file = path.join(copy, 'lib', m.file);
  const text = fs.readFileSync(file, 'utf8');
  const n = text.split(m.needle).length - 1;
  if (n !== 1) throw new Error(`the needle occurs ${n} times (want exactly 1): ${m.needle}`);
  fs.writeFileSync(file, text.replace(m.needle, () => m.repl));
}

function arm(m) {
  let copy;
  try {
    copy = path.join(mkWork(`mutant-${m.id}`), '_shared');
    fs.cpSync(SHARED, copy, { recursive: true });
    apply(m, copy);
  } catch (e) { return [{ ok: false, text: `${m.id} ${m.name}: the edit was not applied: ${e.message}` }]; }
  const r = cp.spawnSync(process.execPath, [path.join(HERE, `${m.part}.cjs`)], { encoding: 'utf8', env: { ...process.env, A1_FX_SHARED: copy }, timeout: RUN_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  return m.kills.map((label) => (`${r.stdout}`.includes(`FAIL  ${label}`)
    ? { ok: true, text: `${m.id} ${m.name}: ${label} goes red (killed)` }
    : { ok: false, text: `${m.id} ${m.name}: ${label} stayed green (survived)` }));
}

const want = process.argv.slice(2);
const chosen = want.length === 0 ? MUTANTS : MUTANTS.filter((m) => want.includes(m.id));
if (chosen.length === 0) { console.error(`no mutant matches ${want.join(' ')}`); process.exit(2); }
let bad = 0;
for (const m of chosen) {
  for (const res of arm(m)) { console.log(`${res.ok ? 'PASS' : 'FAIL'}  ${res.text}`); if (!res.ok) bad += 1; }
}
console.log(`a1-verify-parallel mutants: ${chosen.length} arms, ${bad} survived or not applied`);
process.exit(bad === 0 ? 0 : 1);
