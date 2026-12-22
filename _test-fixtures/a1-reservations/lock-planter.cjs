'use strict';

// lock-planter.cjs <locked file> <stop file> <start at ms> <pause in microseconds>
// Plants the lock of a crashed holder (dead pid) whenever the lock name is free, until the stop file appears: every
// contender of the case then meets a stale lock on nearly every acquisition and all of them try to take it over at
// once (review round 1 of PR 301: the saturated form of "a holder crashed and three or more wait"). The plant is
// atomic (temp file + link), like a real holder's lock. After each attempt the planter is busy for the pause, so the
// contenders are not starved. Prints the number of planted locks.

const fs = require('fs');

const [file, stop, startAtRaw, pauseRaw] = process.argv.slice(2);
const pauseNs = BigInt(pauseRaw) * 1000n;
const lock = `${file}.lock`;
const DEAD_PID = 999999;

while (Date.now() < Number(startAtRaw)) { /* start barrier */ }
let planted = 0;
for (let i = 0; !fs.existsSync(stop); i += 1) {
  const tmp = `${lock}.plant.${process.pid}.${i}`;
  fs.writeFileSync(tmp, JSON.stringify({ pid: DEAD_PID, createdAt: new Date().toISOString(), token: `dead${i}` }));
  try { fs.linkSync(tmp, lock); planted += 1; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  fs.unlinkSync(tmp);
  const until = process.hrtime.bigint() + pauseNs;
  while (process.hrtime.bigint() < until) { /* leave the name to the contenders for a moment */ }
}
console.log(planted);
