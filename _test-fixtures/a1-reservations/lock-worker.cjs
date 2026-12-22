'use strict';

// lock-worker.cjs <locks.cjs> <locked file> <counter file> <iterations> <start at ms>
// One contender of the contention case in cases-lock.sh (bug 2026-10-21-locks-empty-lockfile-stolen): it waits for
// the common start time, then runs lock / read / increment / write / release <iterations> times on one counter.
// The counter write is a plain truncate-and-write, like the stores the lock guards: with two holders at once an
// increment is lost or an empty file is read as 0.

const fs = require('fs');

const [locksPath, file, counter, iterationsRaw, startAtRaw] = process.argv.slice(2);
const { acquireReservationsLock, releaseReservationsLock } = require(locksPath);
const iterations = Number(iterationsRaw);
const startAt = Number(startAtRaw);

while (Date.now() < startAt) { /* start barrier: every contender begins in the same millisecond */ }

for (let i = 0; i < iterations; i += 1) {
  const lock = acquireReservationsLock(file);
  const current = Number(fs.readFileSync(counter, 'utf8'));
  fs.writeFileSync(counter, String(current + 1));
  releaseReservationsLock(lock);
}
