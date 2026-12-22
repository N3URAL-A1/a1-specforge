'use strict';

// lock-crash-worker.cjs <locks.cjs> <dir> <iterations> <crash at iteration or -1> <spin ms>
// One contender of the crash-holder cases in cases-lock.sh (review round 1 of PR 301). Each iteration takes the
// lock, creates an exclusive marker file inside the critical section (a second holder at the same time hits EEXIST:
// a collision), increments the shared counter, removes the marker and releases. At iteration <crash at> the process
// exits right after it got the lock: a crashed holder, its lock names a dead pid and must be taken over by exactly
// one of the waiting contenders. The last stdout line is {"done":n,"collisions":n} (also for a crashed holder).

const fs = require('fs');
const path = require('path');

const [locksPath, dir, iterationsRaw, crashAtRaw, spinRaw] = process.argv.slice(2);
const { acquireReservationsLock, releaseReservationsLock } = require(locksPath);
const file = path.join(dir, 'res.json');
const marker = path.join(dir, 'in-critical-section');
const counter = path.join(dir, 'counter');
const iterations = Number(iterationsRaw);
const crashAt = Number(crashAtRaw);
const spinMs = Number(spinRaw);

let done = 0;
let collisions = 0;
const report = () => fs.writeSync(1, `${JSON.stringify({ done, collisions })}\n`);

for (let i = 0; i < iterations; i += 1) {
  const lock = acquireReservationsLock(file); // exits 1 on a timeout: the driver counts it as a failed worker
  if (i === crashAt) { report(); process.exit(0); }
  let fd = null;
  try { fd = fs.openSync(marker, 'wx'); } catch (e) { if (e.code !== 'EEXIST') throw e; collisions += 1; }
  const until = Date.now() + spinMs;
  while (Date.now() < until) { /* work inside the critical section */ }
  const current = Number(fs.readFileSync(counter, 'utf8'));
  fs.writeFileSync(counter, String(current + 1));
  done += 1;
  if (fd !== null) { fs.closeSync(fd); fs.unlinkSync(marker); }
  releaseReservationsLock(lock);
}
report();
