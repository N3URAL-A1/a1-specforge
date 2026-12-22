'use strict';

// lock-units.cjs <locks.cjs> <scene dir>
// Unit cases of the reservations lock (bug 2026-10-21-locks-empty-lockfile-stolen). Drives the real exported
// functions of _shared/lib/locks.cjs on real files below the scene dir of the suite. One PASS/FAIL line per case;
// cases-lock.sh tallies them and checks the case count.
//
// Red-making change per case (each measured, see the fix commit):
//   U1/U3/U5  isLockStale returns true for an unparseable lock without the mtime grace check
//   U2/U4     the grace check never expires (an old unparseable lock stays live)
//   U6        the acquirer steals a young empty lock (the reported defect)
//   U7/U9     releaseReservationsLock removes the path without the owner check
//   U8        the owner token is dropped from the payload or the release never removes
//   U10/U11   dead-pid recovery or the 5-minute bound is removed
//   U12       the non-link fallback is dropped (acquire then throws EPERM)
//   U13       stealStaleLock deletes the lock it moved aside without comparing it with what it observed

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const [locksPath, scene] = process.argv.slice(2);
const K = require(locksPath);

const OLD_MS = 60 * 1000;
const SIX_MINUTES_MS = 6 * 60 * 1000;
const DEAD_PID = 999999;

function check(name, cond, detail) {
  console.log(cond ? `PASS  ${name}` : `FAIL  ${name}${detail === undefined ? '' : `: ${detail}`}`);
}
function sceneFile(name) {
  const dir = path.join(scene, name);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'res.json');
}
function aged(p, ms) {
  const t = new Date(Date.now() - ms);
  fs.utimesSync(p, t, t);
}
const iso = (agoMs) => new Date(Date.now() - agoMs).toISOString();
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

{ // U1..U5: an unparseable lock is judged by its age
  const lock = `${sceneFile('u1')}.lock`;
  fs.closeSync(fs.openSync(lock, 'wx'));
  check('U1 young empty lock is not stale', K.isLockStale(lock) === false);
  aged(lock, OLD_MS);
  check('U2 old empty lock is stale', K.isLockStale(lock) === true);
  const garbage = `${sceneFile('u3')}.lock`;
  fs.writeFileSync(garbage, 'not valid json');
  check('U3 young unparseable lock is not stale', K.isLockStale(garbage) === false);
  aged(garbage, OLD_MS);
  check('U4 old unparseable lock is stale', K.isLockStale(garbage) === true);
  const partial = `${sceneFile('u5')}.lock`;
  fs.writeFileSync(partial, '{"pid":');
  check('U5 young half-written payload is not stale', K.isLockStale(partial) === false);
}

{ // U6: a second process does not take a young empty lock (the holder has created it and not yet written it)
  const file = sceneFile('u6');
  fs.closeSync(fs.openSync(`${file}.lock`, 'wx'));
  const r = spawnSync(process.execPath, ['-e', 'require(process.argv[1]).acquireReservationsLock(process.argv[2])', locksPath, file], { encoding: 'utf8' });
  const kept = fs.existsSync(`${file}.lock`) && fs.statSync(`${file}.lock`).size === 0;
  check('U6 acquire waits on a young empty lock and gives up', r.status === 1 && /could not acquire lock/.test(r.stderr) && kept, `status ${r.status} kept ${kept} stderr ${JSON.stringify(r.stderr.slice(0, 200))}`);
}

{ // U7: releasing a lock this process never acquired is a no-op
  const lock = `${sceneFile('u7')}.lock`;
  const foreign = JSON.stringify({ pid: process.ppid, createdAt: iso(0), token: 'someone-else' });
  fs.writeFileSync(lock, foreign);
  K.releaseReservationsLock(lock);
  check('U7 non-owner release is a no-op', fs.existsSync(lock) && fs.readFileSync(lock, 'utf8') === foreign);
}

{ // U8: the owner sees its payload and its release removes the lock
  const file = sceneFile('u8');
  const lock = K.acquireReservationsLock(file);
  const p = readJson(lock);
  check('U8 acquire returns <file>.lock', lock === `${file}.lock`, lock);
  check('U8 payload keeps pid, createdAt and hostname and carries an owner token', p.pid === process.pid && !Number.isNaN(Date.parse(p.createdAt)) && typeof p.hostname === 'string' && /^[0-9a-f]{32}$/.test(String(p.token)), JSON.stringify(p));
  K.releaseReservationsLock(lock);
  check('U8 owner release removes the lock and leaves no temp file', fs.readdirSync(path.dirname(file)).length === 0, JSON.stringify(fs.readdirSync(path.dirname(file))));
}

{ // U9: a holder whose lock was taken over does not remove the new holder's lock
  const file = sceneFile('u9');
  const lock = K.acquireReservationsLock(file);
  const thief = JSON.stringify({ pid: process.ppid, createdAt: iso(0), hostname: readJson(lock).hostname, token: 'f'.repeat(32) });
  fs.writeFileSync(lock, thief);
  K.releaseReservationsLock(lock);
  check('U9 release after a takeover leaves the new lock alone', fs.existsSync(lock) && fs.readFileSync(lock, 'utf8') === thief);
}

{ // U10/U11: crash recovery stays
  const file = sceneFile('u10');
  fs.writeFileSync(`${file}.lock`, JSON.stringify({ pid: DEAD_PID, createdAt: iso(0) }));
  const lock = K.acquireReservationsLock(file);
  check('U10 lock of a dead pid is taken over', readJson(lock).pid === process.pid);
  K.releaseReservationsLock(lock);
  const bound = `${sceneFile('u11')}.lock`;
  fs.writeFileSync(bound, JSON.stringify({ pid: process.pid, createdAt: iso(SIX_MINUTES_MS) }));
  check('U11 live pid, lock older than 5 minutes is stale', K.isLockStale(bound) === true);
  fs.writeFileSync(bound, JSON.stringify({ pid: process.pid, createdAt: iso(0) }));
  check('U11 live pid, fresh lock is not stale', K.isLockStale(bound) === false);
}

{ // U13: a steal verifies what it observed. Another process takes the stale lock over in the gap between this
  // process's stale check and its rename (reproduced by doing exactly that inside the rename call): the moved file
  // is then a LIVE lock, must be put back, and this process must not win.
  const file = sceneFile('u13');
  const lock = `${file}.lock`;
  fs.writeFileSync(lock, JSON.stringify({ pid: DEAD_PID, createdAt: iso(0) }));
  const live = JSON.stringify({ pid: process.ppid, createdAt: iso(0), token: 'e'.repeat(32) });
  const realRename = fs.renameSync;
  let swapped = 0;
  fs.renameSync = function patched(from, to) {
    if (from === lock && swapped === 0) { swapped += 1; fs.writeFileSync(lock, live); }
    return realRename.call(fs, from, to);
  };
  let code = null;
  try { K.acquireLockOrThrow(file); code = 'acquired'; } catch (e) { code = e.code || e.message; } finally { fs.renameSync = realRename; }
  const left = fs.readdirSync(path.dirname(file));
  check('U13 a lock replaced during the steal is put back and not taken', swapped === 1 && code === 'A1_LOCK_TIMEOUT' && left.join(',') === 'res.json.lock' && fs.readFileSync(lock, 'utf8') === live, `swapped ${swapped} code ${code} left ${JSON.stringify(left)}`);
}

{ // U12: a file system without hard links (EPERM on link) still gets a lock with a full payload
  const file = sceneFile('u12');
  const realLink = fs.linkSync;
  fs.linkSync = () => { throw Object.assign(new Error('EPERM: operation not permitted, link'), { code: 'EPERM' }); };
  let lock = null;
  let threw = null;
  try { lock = K.acquireReservationsLock(file); } catch (e) { threw = e.message; } finally { fs.linkSync = realLink; }
  const ok = lock !== null && readJson(lock).pid === process.pid;
  if (lock !== null) K.releaseReservationsLock(lock);
  check('U12 no hard links: lock taken, payload complete, released', ok && fs.readdirSync(path.dirname(file)).length === 0, `threw ${threw}`);
}
