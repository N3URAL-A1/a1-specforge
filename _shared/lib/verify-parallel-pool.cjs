'use strict';

// Pool process of the parallel first runs (spec 059 wave 19, FR-033). Started synchronously by verify-parallel.cjs `runPool`:
// the spec arrives as JSON on stdin, the results leave as one JSON line on stdout. It starts the existing group runner of
// verify-run.cjs (`node verify-run.cjs --group-runner`) once per job, so the process group, the time limit and the kill
// behaviour of every command stay the ones of a serial run. It decides nothing about verdicts: it returns the raw results.
// Start order, worker limit, same-command and never_together rules: verify-parallel.cjs `pickNext`.

const fs = require('fs');
const { spawn } = require('child_process');
const { pickNext, killRunnerTree } = require('./verify-parallel.cjs');
const { emitExit } = require('./emit-exit.cjs');

const PARENT_PID = process.ppid; // the verify-parallel.cjs process that started this one; another parent means it died and this pool is an orphan
const ORPHAN_CHECK_MS = 500; // how often the pool looks for its parent, besides every job start and end
const live = new Set(); // group runners that have not ended; ended with SIGTERM when this process is told to stop or exits early

function parseResult(text) {
  try {
    const r = JSON.parse(text);
    return r !== null && typeof r === 'object' ? r : { spawnError: true };
  } catch (_e) { return { spawnError: true }; } // the group runner printed no result (killed or crashed): as in a serial run, a command that cannot start
}

/**
 * Starts one group runner. `onDone(job, rawResult, ms)` runs once, when it has ended.
 * The spec is the one verify-run.cjs `spawnGroup` writes; a runner that does not answer within timeout + grace is killed (as the serial path does).
 */
function startJob(job, spec, onDone) {
  const t0 = Date.now();
  const child = spawn(process.execPath, [spec.runnerFile, spec.flag], { shell: false, stdio: ['pipe', 'pipe', 'ignore'], env: process.env });
  live.add(child);
  fs.appendFileSync(spec.pidFile, `${child.pid}\n`);
  let out = '';
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(guard);
    live.delete(child);
    onDone(job, parseResult(out), Date.now() - t0);
  };
  const guard = setTimeout(() => { if (!killRunnerTree(child.pid)) child.kill('SIGKILL'); }, job.timeoutMs + spec.killGraceMs); // the runner and the suite groups it leads; the plain kill when the identity check fails
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (c) => { out += c; });
  child.stdin.on('error', () => { /* the runner ended before it read its spec: finish() reports it as a command that cannot start */ });
  child.on('error', finish);
  child.on('close', finish);
  child.stdin.end(JSON.stringify({ argv: job.argv, cwd: job.cwd, stdoutFile: job.stdoutFile, stderrFile: job.stderrFile, timeoutMs: job.timeoutMs }));
}

/** Runs all jobs under the rules of pickNext; resolves with [{key, result}] in the order the jobs ended. */
function runJobs(spec) {
  const pending = spec.jobs.slice();
  const running = [];
  const done = [];
  return new Promise((resolve) => {
    const pump = () => {
      if (process.ppid !== PARENT_PID) { stopAll(); process.exit(3); } // orphan pool: start nothing more
      for (let n = pickNext(pending, running, spec.workers, spec.never); n >= 0; n = pickNext(pending, running, spec.workers, spec.never)) {
        const [job] = pending.splice(n, 1);
        const entry = { id: job.id };
        running.push(entry);
        startJob(job, spec, (j, result, ms) => {
          running.splice(running.indexOf(entry), 1);
          done.push({ key: j.key, result: { ...result, durationMs: ms } });
          pump();
        });
      }
      if (pending.length === 0 && running.length === 0) resolve(done);
    };
    pump();
  });
}

function stopAll() {
  for (const child of live) {
    try { child.kill('SIGTERM'); child.kill('SIGCONT'); } catch (_e) { /* already gone */ } // SIGCONT: a runner frozen by SIGSTOP takes the SIGTERM only after it
  }
}

function main() {
  const spec = JSON.parse(fs.readFileSync(0, 'utf8'));
  process.on('exit', stopAll);
  setInterval(() => { if (process.ppid !== PARENT_PID) { stopAll(); process.exit(3); } }, ORPHAN_CHECK_MS).unref(); // a long job must not hide a dead parent
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => { stopAll(); process.exit(1); });
  runJobs(spec).then((done) => emitExit(0, JSON.stringify({ done }), ''), (e) => emitExit(2, '', `verify-parallel-pool: ${e.message}\n`));
}

if (require.main === module) main();

module.exports = { runJobs, parseResult };
