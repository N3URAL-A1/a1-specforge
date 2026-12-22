'use strict';

// lock-units.cjs <locks.cjs> <scene dir>
// Unit cases of the reservations lock (bug 2026-10-21-locks-empty-lockfile-stolen). Drives the real exported
// functions of _shared/lib/locks.cjs on real files below the scene dir of the suite. One PASS/FAIL line per case;
// cases-lock.sh tallies them and checks the case count.
//
// Red-making change per case (each measured, see the fix commit):
//   U1/U3/U5  isLockStale returns true for an unparseable lock without the mtime grace check
//   U2/U4     the grace check never expires (an old unparseable lock stays live)
//   U6        the acquirer takes a young empty lock at once (the reported defect), or the grace period is longer
//             than the wait (the waiter then cannot recover inside its own wait)
//   U7/U9     releaseReservationsLock removes the path without the owner check
//   U8        the owner token is dropped from the payload or the release never removes
//   U10/U11   dead-pid recovery or the 5-minute bound is removed
//   U12       the non-link fallback is dropped (acquire then throws EPERM)
//   U13       the stealer moves or removes the lock by name without the removal claim and the re-check under it
//             (review round 1: red on e49bbc3, which renamed the lock aside first)
//   U14       release checks the token and removes the lock without the removal claim (red on e49bbc3)
//   U15       the lstat check of the lock entry is dropped (a symlink, directory or fifo is then waited on or read)
//   U16       the guard-root check before the acquire is dropped (temp files and an unreleasable lock in the home)
//   U17/U18   a removal claim never expires, or a fresh claim of another process is ignored

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const [locksPath, scene] = process.argv.slice(2);
const K = require(locksPath);

const os = require('os');

const OLD_MS = 60 * 1000;
const GRACE_FLOOR_MS = 1500;   // the grace period is 2 s; an acquire that returns sooner took a young lock
const WAIT_MS = 5000;          // the wait of an acquirer
const FAST_MS = 1500;          // "at once": well below the grace period and the claim expiry
const CHILD_TIMEOUT_MS = 15000;
const CLAIM_ID_CHARS = 16;     // <lock>.steal.<first 16 token chars>.<generation>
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

{ // U6: a second process does not take a young empty lock (the holder has created it and not yet written it). It
  // takes it only after the grace period, and that is inside its own wait: the acquire succeeds, but not at once.
  const file = sceneFile('u6');
  fs.closeSync(fs.openSync(`${file}.lock`, 'wx'));
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['-e', 'require(process.argv[1]).acquireReservationsLock(process.argv[2])', locksPath, file], { encoding: 'utf8', timeout: CHILD_TIMEOUT_MS });
  const ms = Date.now() - t0;
  let pid = null;
  try { pid = readJson(`${file}.lock`).pid; } catch (_e) { pid = null; }
  check('U6 a young empty lock is not taken at once, and is recovered inside the wait', r.status === 0 && ms >= GRACE_FLOOR_MS && ms < WAIT_MS + GRACE_FLOOR_MS && Number.isInteger(pid), `status ${r.status} ms ${ms} pid ${pid} stderr ${JSON.stringify(String(r.stderr).slice(0, 200))}`);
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

// Runs fn with fs.renameSync / fs.linkSync / fs.unlinkSync / fs.openSync wrapped: `before(op, a, b)` is called before
// each real call ('open' is reported for an exclusive create only).
function withFsHooks(before, fn) {
  const real = { renameSync: fs.renameSync, linkSync: fs.linkSync, unlinkSync: fs.unlinkSync, openSync: fs.openSync };
  fs.openSync = function patched(a, flags, mode) { if (flags === 'wx') before('open', String(a), '', real); return real.openSync.call(fs, a, flags, mode); };
  fs.renameSync = function patched(a, b) { before('rename', String(a), String(b), real); return real.renameSync.call(fs, a, b); };
  fs.linkSync = function patched(a, b) { before('link', String(a), String(b), real); return real.linkSync.call(fs, a, b); };
  fs.unlinkSync = function patched(a) { before('unlink', String(a), '', real); return real.unlinkSync.call(fs, a); };
  try { return fn(); } finally { Object.assign(fs, real); }
}
const readOrNull = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch (_e) { return null; } };

{ // U13: forced interleaving (review round 1). A observes the stale lock R. Before A's steal acts, B takes R over
  // and holds its own live lock L2 (done here at the first step of A's steal: the rename of the lock in the code
  // before the fix, the exclusive create of A's removal claim since). A then continues: it must never move or remove L2, L2
  // must still be B's lock, and A must not hold.
  const file = sceneFile('u13');
  const lock = `${file}.lock`;
  fs.writeFileSync(lock, JSON.stringify({ pid: DEAD_PID, createdAt: iso(0), token: 'a'.repeat(32) }));
  const live = JSON.stringify({ pid: process.ppid, createdAt: iso(0), token: 'b'.repeat(32) });
  let swapped = 0;
  let touchedLive = 0;
  const before = (op, a, b, real) => {
    const stealStep = (op === 'rename' && a === lock) || (op === 'open' && a.startsWith(`${lock}.steal.`));
    if (stealStep && swapped === 0) { swapped = 1; real.unlinkSync.call(fs, lock); fs.writeFileSync(lock, live); }
    if ((op === 'rename' || op === 'unlink') && a === lock && readOrNull(lock) === live) touchedLive += 1;
  };
  let code = null;
  withFsHooks(before, () => { try { K.acquireLockOrThrow(file); code = 'acquired'; } catch (e) { code = e.code || e.message; } });
  const left = fs.readdirSync(path.dirname(file));
  check('U13 B takes the stale lock over during A\'s steal: A never moves or removes B\'s lock and does not hold',
    swapped === 1 && touchedLive === 0 && code === 'A1_LOCK_TIMEOUT' && left.join(',') === 'res.json.lock' && readOrNull(lock) === live,
    `swapped ${swapped} touchedLive ${touchedLive} code ${code} left ${JSON.stringify(left)}`);
}

{ // U14: release during a concurrent steal never removes another owner's lock. O holds a lock that is older than
  // the 5-minute bound, so a stealer may take it. (a) The stealer removes it and P acquires before O's release acts
  // (done at the first step of the release: the unlink in the code before the fix, the exclusive create of O's removal
  // claim since): P's lock stays. (b) A stealer holds the removal claim of O's lock: O's release leaves everything alone.
  const file = sceneFile('u14a');
  const lock = K.acquireReservationsLock(file);
  const own = readJson(lock);
  fs.writeFileSync(lock, JSON.stringify({ ...own, createdAt: iso(SIX_MINUTES_MS) }));
  const other = JSON.stringify({ pid: process.ppid, createdAt: iso(0), token: 'c'.repeat(32) });
  let swapped = 0;
  const before = (op, a, b, real) => {
    const releaseStep = (op === 'unlink' && a === lock) || (op === 'open' && a.startsWith(`${lock}.steal.`));
    if (releaseStep && swapped === 0) { swapped = 1; real.unlinkSync.call(fs, lock); fs.writeFileSync(lock, other); }
  };
  withFsHooks(before, () => K.releaseReservationsLock(lock));
  check('U14 release after a concurrent steal: the new owner\'s lock stays', swapped === 1 && readOrNull(lock) === other && fs.readdirSync(path.dirname(file)).join(',') === 'res.json.lock', `swapped ${swapped} left ${JSON.stringify(fs.readdirSync(path.dirname(file)))}`);

  const fileB = sceneFile('u14b');
  const lockB = K.acquireReservationsLock(fileB);
  const claim = `${lockB}.steal.${readJson(lockB).token.slice(0, CLAIM_ID_CHARS)}.1`;
  fs.writeFileSync(claim, JSON.stringify({ pid: process.ppid, createdAt: iso(0), token: 'd'.repeat(32) }));
  const heldBefore = readOrNull(lockB);
  K.releaseReservationsLock(lockB);
  check('U14 release while another process holds the removal claim: nothing is removed', readOrNull(lockB) === heldBefore && fs.existsSync(claim), JSON.stringify(fs.readdirSync(path.dirname(fileB))));
}

{ // U15: the lock entry must be a regular file. Anything else is refused at once with a distinct error (never read,
  // never waited on for the whole wait, never removed). Each kind runs in a child: the code before the fix blocks on a fifo.
  const probe = 'const K=require(process.argv[1]);try{K.acquireLockOrThrow(process.argv[2]);console.log("acquired")}catch(e){console.log(e.code+"|"+e.message)}';
  const kinds = {
    'dangling symlink': (lock, dir) => fs.symlinkSync(path.join(dir, 'nowhere'), lock),
    'symlink to a file': (lock, dir) => { fs.writeFileSync(path.join(dir, 'victim.txt'), 'precious'); aged(path.join(dir, 'victim.txt'), OLD_MS); fs.symlinkSync(path.join(dir, 'victim.txt'), lock); },
    directory: (lock) => { fs.mkdirSync(lock); },
    fifo: (lock) => { spawnSync('mkfifo', [lock]); },
  };
  for (const [kind, plant] of Object.entries(kinds)) {
    const file = sceneFile(`u15-${kind.replace(/ /g, '-')}`);
    const dir = path.dirname(file);
    plant(`${file}.lock`, dir);
    const names = fs.readdirSync(dir).join(',');
    const t0 = Date.now();
    const r = spawnSync(process.execPath, ['-e', probe, locksPath, file], { encoding: 'utf8', timeout: CHILD_TIMEOUT_MS });
    const ms = Date.now() - t0;
    const out = String(r.stdout).trim();
    const victimOk = kind !== 'symlink to a file' || readOrNull(path.join(dir, 'victim.txt')) === 'precious';
    check(`U15 lock entry is a ${kind}: refused at once with A1_LOCK_UNSAFE, nothing touched`, out.startsWith('A1_LOCK_UNSAFE|') && out.includes('not a regular file') && ms < FAST_MS + 1000 && fs.readdirSync(dir).join(',') === names && victimOk, `out ${JSON.stringify(out.slice(0, 200))} ms ${ms} signal ${r.signal}`);
  }
}

{ // U16: a lock in a directory the deletion guard refuses as a root (the account home, stubbed to a scene dir here)
  // could never be removed. The acquire refuses before it creates anything.
  const home = path.join(scene, 'u16-home');
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'canary.txt'), 'canary');
  const realUserInfo = os.userInfo;
  const realWrite = process.stderr.write;
  let stderr = '';
  let code = null;
  let message = '';
  os.userInfo = (o) => ({ ...realUserInfo.call(os, o), homedir: home });
  process.stderr.write = (chunk) => { stderr += String(chunk); return true; };
  try { K.acquireLockOrThrow(path.join(home, 'x.json')); code = 'acquired'; } catch (e) { code = e.code; message = e.message; } finally {
    os.userInfo = realUserInfo;
    process.stderr.write = realWrite;
  }
  const guardLines = stderr.split('\n').filter((l) => l.startsWith('FAIL rm-guard:')).length;
  check('U16 lock directory is a guard-protected root: refused, nothing created', code === 'A1_LOCK_UNSAFE' && /deletion guard/.test(message) && guardLines === 1 && fs.readdirSync(home).join(',') === 'canary.txt', `code ${code} guard lines ${guardLines} left ${JSON.stringify(fs.readdirSync(home))}`);
}

{ // U17/U18: a remover that crashed inside the removal leaves its claim behind. A fresh claim is respected (the
  // waiter does not remove the lock itself), an expired one is superseded; both inside the waiter's own wait.
  const plant = (name, claimAgeMs) => {
    const file = sceneFile(name);
    const token = 'e'.repeat(32);
    fs.writeFileSync(`${file}.lock`, JSON.stringify({ pid: DEAD_PID, createdAt: iso(0), token }));
    const claim = `${file}.lock.steal.${token.slice(0, CLAIM_ID_CHARS)}.1`;
    fs.writeFileSync(claim, JSON.stringify({ pid: DEAD_PID, createdAt: iso(claimAgeMs), token: 'f'.repeat(32) }));
    if (claimAgeMs > 0) aged(claim, claimAgeMs);
    return file;
  };
  const timed = (file) => {
    const t0 = Date.now();
    let code = 'acquired';
    try { K.acquireLockOrThrow(file); } catch (e) { code = e.code || e.message; }
    return { code, ms: Date.now() - t0, left: fs.readdirSync(path.dirname(file)).join(','), pid: (readJson(`${file}.lock`) || {}).pid };
  };
  const fresh = timed(plant('u17', 0));
  check('U17 fresh removal claim of another process: respected until it expires, then the stale lock is taken', fresh.code === 'acquired' && fresh.ms >= GRACE_FLOOR_MS && fresh.ms < WAIT_MS && fresh.pid === process.pid && fresh.left === 'res.json.lock', JSON.stringify(fresh));
  const expired = timed(plant('u18', OLD_MS));
  check('U18 expired removal claim: superseded at once, no claim file left', expired.code === 'acquired' && expired.ms < FAST_MS && expired.pid === process.pid && expired.left === 'res.json.lock', JSON.stringify(expired));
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
