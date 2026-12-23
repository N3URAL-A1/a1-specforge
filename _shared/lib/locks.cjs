'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { nowIso, fail } = require('./io.cjs');
const { emitExit } = require('./emit-exit.cjs');
const { hostIdentity } = require('./vault-common.cjs');
const rmGuard = require('./rm-guard.cjs');

// ---------------------------------------------------------------------------
// check reservations — P7 cross-run coordination registry.
//
// A shared claim registry (.a1/reservations.json) so parallel runs don't
// collide on migration numbers, route paths, etc. (`parallel_collision`, 3× in
// corpus). Deterministic, atomic (tmp+rename). A claim is <type>:<value> held
// `by` a spec-id. Re-claiming a value already held by a DIFFERENT spec => exit 1
// with holder info. Same spec re-claiming => exit 0 (idempotent).
// ---------------------------------------------------------------------------

function reservationsFile(flags) {
  return flags.file ? path.resolve(flags.file) : path.join(process.cwd(), '.a1', 'reservations.json');
}

/** The typed error for a registry that exists but cannot be used. It never
 * carries file content. A1_INPUT: the dispatcher reports it and exits 2. The
 * caller cannot go on, so this file's own registry lock is released here (a
 * no-op when not held); a caller holding another lock releases that itself. */
function unreadableReservations(file, reason, fix = 'resolve the conflict or restore the file from git') {
  releaseReservationsLock(`${file}.lock`);
  const err = new Error(
    `cannot use the reservations registry ${file}: ${reason}. ` +
      `To fix, ${fix}, then repeat`
  );
  err.code = 'A1_INPUT';
  err.reservationsUnreadable = true;
  return err;
}

function isSymbolicLink(file) {
  try {
    return fs.lstatSync(file).isSymbolicLink();
  } catch (_e) {
    return false;
  }
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Why the entry at `index` cannot be used, or null. A code_scope entry needs
 * string paths (an empty array is valid and overlaps nothing); the fields of
 * other types are not checked. Never quotes the entry. */
function entryProblem(entry, index) {
  if (!isPlainObject(entry)) return `the entry at index ${index} is not an object`;
  if (entry.type !== 'code_scope') return null;
  if (!Array.isArray(entry.paths)) return `the entry at index ${index} (code_scope) has no "paths" array`;
  if (entry.paths.some((p) => typeof p !== 'string')) return `the entry at index ${index} (code_scope) has a path that is not a string`;
  return null;
}

/** The registry in `file`. Only a missing file is an empty registry; anything
 * else that cannot be read as one throws (unreadableReservations), so no
 * command overwrites it or answers "no conflict" from it. */
function loadReservations(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    // A dangling symlink reads as ENOENT too, but the name is taken.
    if (e.code === 'ENOENT' && !isSymbolicLink(file)) return { reservations: [] };
    const reason = e.code === 'ENOENT' ? 'it is a symbolic link to a missing target' : `read failed (${e.code})`;
    throw unreadableReservations(file, reason);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (_e) {
    // The parser's message quotes the content, so it is not passed on.
    throw unreadableReservations(file, text.trim() === '' ? 'the file is empty' : 'it is not valid JSON');
  }
  if (!parsed || !Array.isArray(parsed.reservations)) {
    throw unreadableReservations(file, 'it has no "reservations" array');
  }
  const bad = parsed.reservations.findIndex((entry, i) => entryProblem(entry, i) !== null);
  // A restore from git does not help when the bad entry is committed, so the hint names the entry.
  if (bad !== -1) {
    throw unreadableReservations(file, entryProblem(parsed.reservations[bad], bad), `correct or remove the entry at index ${bad} in the file`);
  }
  return parsed;
}

function writeJsonAtomic(file, data) {
  const dir = path.dirname(file);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

// How long an acquirer waits for a live holder before it gives up, and how
// often it looks again. The lock is mutually exclusive, so parallel commands
// queue here (24 parallel product writers each hold it for a few ms); the
// jitter keeps contenders from polling in step.
const RESERVATIONS_LOCK_WAIT_MS = 5000;
const RESERVATIONS_LOCK_POLL_MS = 10;
const RESERVATIONS_LOCK_POLL_JITTER_MS = 10;
// A lock whose owning process is dead is reclaimed immediately (see
// isLockStale). A lock whose owning process is still alive but has held the
// lock longer than this is also treated as stale — this is the crash-without-
// cleanup safety net (SIGKILL/OOM before release leaves a lock file with no
// process to detect as dead via process.kill(pid, 0) IF the pid got reused,
// however unlikely; the timeout bounds that edge case too). Five minutes is
// generously above any real product-command runtime.
const RESERVATIONS_LOCK_STALE_MS = 5 * 60 * 1000;
// Clock skew tolerated between the two hosts of a synced checkout. A lock
// dated further ahead than this is invalid (a foreign lock is judged by age
// alone, so a future date would otherwise keep it live forever) → stale.
const RESERVATIONS_LOCK_FUTURE_SKEW_MS = 60 * 1000;
// An empty or unparseable lock younger than this (file mtime) is LIVE: its
// holder may sit between creating the file and writing the payload (a writer
// of the format before the atomic create, or the no-hard-link fallback).
// Older ones are stale, so a corrupt file never blocks for good. Kept well
// below RESERVATIONS_LOCK_WAIT_MS: a waiter outlives the grace period and
// recovers such a lock inside its own wait.
const RESERVATIONS_LOCK_UNPARSEABLE_GRACE_MS = 2000;
// A removal claim (see the state model below) older than this (file mtime) is
// abandoned: its holder crashed inside a section of a few file operations.
// Below the wait as well, for the same reason.
const REMOVAL_CLAIM_EXPIRY_MS = 2000;
// A real payload is ~150 bytes; anything this large is not a lock we wrote.
const RESERVATIONS_LOCK_MAX_BYTES = 4096;
const LOCK_TOKEN_BYTES = 16;
const LOCK_TMP_SUFFIX_CHARS = 8;
const LOCK_TIMEOUT_CODE = 'A1_LOCK_TIMEOUT';
// The lock path cannot be used safely (not a regular file, or in a directory
// the deletion guard refuses): refused at once, never waited on.
const LOCK_UNSAFE_CODE = 'A1_LOCK_UNSAFE';
const REMOVAL_CLAIM_INFIX = '.steal.';
const LOCK_ID_CHARS = 16;
const OWNER_TOKEN_RE = /^[0-9a-f]{32}$/;
// link(2) errors of a file system without hard links (exFAT, some network mounts).
const LINK_UNSUPPORTED_CODES = Object.freeze(['EPERM', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EMLINK']);

// The locks THIS process holds: resolved lock path -> owner token. Callers
// keep passing the lock path string; the token stays here, so a release can
// tell its own lock from one that was taken over in the meantime.
const heldLocks = new Map();

/** Best-effort synchronous sleep (busy-wait via Atomics) — no external deps,
 * bounded by the caller's deadline so it can never hang. */
function sleepSyncMs(ms) {
  const sab = new SharedArrayBuffer(4);
  const view = new Int32Array(sab);
  Atomics.wait(view, 0, 0, ms);
}

/** Returns true if the process identified by `pid` is no longer running.
 * process.kill(pid, 0) sends no signal but still performs the existence
 * check; it throws ESRCH if the pid is dead, EPERM if it's alive but owned
 * by another user (still "alive" for our purposes). */
function isPidDead(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return e.code === 'ESRCH';
  }
}

/** The host name locks carry and compare (spec 010 FR-032/FR-033, amended
 * 2026-09-28): ONE function for payload and staleness — the FR-039 host
 * identity when it is valid, else os.hostname(), so a configuration error
 * never blocks the lock. */
function lockHostIdentity(env = process.env, osHost = os.hostname()) {
  const id = hostIdentity(env, osHost);
  return id.source === 'invalid' ? osHost : id.host;
}

/** The lock file content (spec 010 FR-032): a fresh {pid, createdAt,
 * hostname, token} object. `hostname` lets a reader on the OTHER machine of a
 * synced checkout tell that the pid is not one of its own processes; `token`
 * is the random owner token of this one acquisition. */
function lockPayload(token) {
  return JSON.stringify({ pid: process.pid, createdAt: nowIso(), hostname: lockHostIdentity(), token });
}

/** True when the payload names a host other than this one (FR-033). A payload
 * without `hostname` (pre-feature format) is treated as same-host, so its
 * pid test keeps today's behaviour. A synced lock that claims THIS host's
 * name is same-host by design: a hostname is a label, not a credential — two
 * machines sharing a name is a configuration error the pid test then sees. */
function isForeignHost(payload) {
  const host = payload && payload.hostname;
  return typeof host === 'string' && host !== '' && host !== lockHostIdentity();
}

// What readLockBounded returns for a file larger than RESERVATIONS_LOCK_MAX_BYTES:
// never a text a real lock can hold (a payload is JSON), so it compares and
// parses like no lock we wrote.
const OVERSIZED_LOCK_TEXT = '\x00oversized';

/** The lock file as utf8 when it is at most RESERVATIONS_LOCK_MAX_BYTES, else
 * OVERSIZED_LOCK_TEXT; never reads more than MAX+1 bytes. Throws like
 * readFileSync when the file is gone. */
function readLockBounded(lockPath) {
  const fd = fs.openSync(lockPath, 'r');
  try {
    const buf = Buffer.alloc(RESERVATIONS_LOCK_MAX_BYTES + 1);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return n > RESERVATIONS_LOCK_MAX_BYTES ? OVERSIZED_LOCK_TEXT : buf.subarray(0, n).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/** What sits at a lock path: null (nothing), 'file' (a regular file), or the
 * name of anything else. lstat: a symbolic link is never followed. */
function lockEntryKind(p) {
  let st;
  try {
    st = fs.lstatSync(p);
  } catch (_e) {
    return null;
  }
  if (st.isFile()) return 'file';
  if (st.isSymbolicLink()) return 'symbolic link';
  if (st.isDirectory()) return 'directory';
  return 'special file';
}

/** readLockBounded, or null when the entry is gone, unreadable or not a
 * regular file (a fifo or a link is never opened). */
function readLockOrNull(lockPath) {
  if (lockEntryKind(lockPath) !== 'file') return null;
  try {
    return readLockBounded(lockPath);
  } catch (_e) {
    return null;
  }
}

/** The parsed payload, or undefined when the text is not JSON (empty, half
 * written, corrupt, the oversized marker). */
function parseLockPayload(raw) {
  try {
    return JSON.parse(raw);
  } catch (_e) {
    return undefined;
  }
}

/** An empty or unparseable lock carries no pid and no date, so only the file
 * mtime can tell a holder that has just created it from an abandoned file.
 * Young → live (never stolen). Older than the grace period, or dated in the
 * future beyond the skew → stale. Gone → not stale (nothing to reclaim). */
function isUnparseableLockStale(lockPath) {
  let mtimeMs;
  try {
    mtimeMs = fs.statSync(lockPath).mtimeMs;
  } catch (_e) {
    return false;
  }
  const ageMs = Date.now() - mtimeMs;
  if (ageMs < -RESERVATIONS_LOCK_FUTURE_SKEW_MS) return true;
  return ageMs > RESERVATIONS_LOCK_UNPARSEABLE_GRACE_MS;
}

/** Decide whether an existing `<file>.lock` is stale (safe to reclaim)
 * rather than actively held. Reads the {pid, createdAt, hostname, token} JSON
 * payload written by acquireLockOrThrow. An entry that is not a regular file is never
 * stale (it is refused by the acquirer). A parseable lock is stale if the
 * owning pid is no longer running (own host only — a foreign host's pid says
 * nothing about processes here, FR-033), if it carries no valid date, or if
 * it is older than RESERVATIONS_LOCK_STALE_MS. An oversized file is stale at
 * once. An empty or unparseable lock
 * is judged by its file mtime (isUnparseableLockStale): a young one is LIVE,
 * because its holder may not have written the payload yet; an old one is
 * stale, so a broken lock file can never wedge the product-command family
 * permanently. Never throws; a lock that disappeared is not stale. */
function isLockStale(lockPath) {
  const raw = readLockOrNull(lockPath);
  // Lock disappeared between EEXIST and this read (released, or reclaimed by
  // another process) — nothing to reclaim; the caller just tries again.
  if (raw === null) return false;
  // Larger than any payload: not a lock a1-tools wrote and not a holder in
  // the middle of writing one — stale at once, whatever its age.
  if (raw === OVERSIZED_LOCK_TEXT) return true;
  const payload = parseLockPayload(raw);
  if (payload === undefined) return isUnparseableLockStale(lockPath);
  const { pid, createdAt } = payload || {};
  if (!isForeignHost(payload) && isPidDead(pid)) return true;
  const createdMs = typeof createdAt === 'string' ? Date.parse(createdAt) : NaN;
  if (!Number.isFinite(createdMs)) return true;
  const ageMs = Date.now() - createdMs;
  if (ageMs < -RESERVATIONS_LOCK_FUTURE_SKEW_MS) return true;
  return ageMs > RESERVATIONS_LOCK_STALE_MS;
}

// ---------------------------------------------------------------------------
// State model of the lock name L = `<file>.lock` (review round 1 of PR 301).
//
//   free          L does not exist.
//   held-live     L is a regular file with the payload of a holder that
//                 isLockStale judges live.
//   held-stale    L exists and isLockStale judges it stale: its pid is dead on
//                 this host, it is older than 5 minutes, it is unparseable and
//                 older than the grace period, or it is oversized.
//   being-removed a fresh removal claim `L.steal.<id>.<n>` exists for the lock
//                 generation <id> that L holds.
//
// Transitions and who may make them:
//   free -> held-live           any contender, with ONE atomic step: the lock
//                               appears under L with its full payload
//                               (createExclusive). Never while L exists.
//   held-live -> free           only the owner (releaseReservationsLock), and
//                               only as holder of the removal claim of its own
//                               generation.
//   held-live -> held-stale     nobody acts: the holder died or outlived the
//                               5-minute bound.
//   held-stale -> being-removed any contender, by creating the removal claim
//                               of that generation with one atomic step. One
//                               process gets it.
//   being-removed -> free       only the claim holder, after it has read L
//                               again UNDER the claim: still the generation it
//                               observed and still stale (a steal), or still
//                               its own token (a release). Otherwise it leaves
//                               L alone and drops its claim.
//
// Nobody ever moves L. Nobody removes L without the removal claim of exactly
// the generation L holds, and the generation id comes from L's content (the
// owner token; for a lock without one: a hash of content, mtime and inode), so
// a claim for a lock that is gone can never remove the lock that came after.
// A claim is a file of its own name per generation and attempt
// (`.<n>`): it is created exclusively, never moved, and removed only by its
// creator or, when the lock of its generation is gone for good, by the claim
// holder that removed that lock. A claim whose holder crashed expires by
// mtime; the next claimant takes `.<n+1>`, again with one exclusive create.
//
// What this guarantees: at most one process holds L at a time, as long as
//   (1) every holder finishes within RESERVATIONS_LOCK_STALE_MS (5 minutes) —
//       a holder that is alive beyond it loses the lock by design;
//   (2) no process stalls longer than REMOVAL_CLAIM_EXPIRY_MS between the
//       re-read under its claim and the removal that follows (a few file
//       operations); a successor may then hold a newer claim, which the
//       stalled process checks for right before it removes;
//   (3) all processes run this code on one host and one file system with an
//       atomic exclusive create (link, or open with O_EXCL). A writer of the
//       older lock code, or the other host of a synced checkout, is outside
//       the guarantee.
// ---------------------------------------------------------------------------

function unsafeLockError(message) {
  const err = new Error(message);
  err.code = LOCK_UNSAFE_CODE;
  return err;
}

/** Remove a file this module owns next to the lock (temp file, claim, or the
 * lock itself under its claim). The guard root is the lock's directory.
 * -> true when the file is gone afterwards. */
function removeLockFile(target, lockPath) {
  try {
    rmGuard.rmFile(path.resolve(target), { roots: [path.dirname(path.resolve(lockPath))], force: true });
    return true;
  } catch (_e) {
    return false; // refused (line on stderr) or not removable
  }
}

/** Fallback for a file system without hard links: exclusive create, then the
 * content. The file is empty for a moment; isUnparseableLockStale keeps a
 * lock live for that time. -> true when created, false when the name exists. */
function createWithoutLink(target, content) {
  let fd;
  try {
    fd = fs.openSync(target, 'wx');
  } catch (e) {
    if (e.code === 'EEXIST') return false;
    throw e;
  }
  try {
    fs.writeFileSync(fd, content);
  } finally {
    fs.closeSync(fd);
  }
  return true;
}

/** Create `target` WITH its content in one atomic step, and only when the
 * name is free: the content goes to a unique temp file, linkSync publishes it
 * under the name (link fails with EEXIST when the name exists — also for a
 * dangling symbolic link — and a reader never sees an empty or half-written
 * file). -> true when created. */
function createExclusive(target, content, lockPath) {
  const tmp = `${target}.new.${process.pid}.${crypto.randomBytes(LOCK_TMP_SUFFIX_CHARS / 2).toString('hex')}`;
  fs.writeFileSync(tmp, content, { flag: 'wx' });
  try {
    fs.linkSync(tmp, target);
    return true;
  } catch (e) {
    if (e.code === 'EEXIST') return false;
    if (!LINK_UNSUPPORTED_CODES.includes(e.code)) throw e;
    return createWithoutLink(target, content);
  } finally {
    removeLockFile(tmp, lockPath);
  }
}

/** free -> held-live. -> the owner token, or null when L exists. */
function tryCreateLock(lockPath) {
  const token = crypto.randomBytes(LOCK_TOKEN_BYTES).toString('hex');
  return createExclusive(lockPath, lockPayload(token), lockPath) ? token : null;
}

/** The id of the lock generation whose content is `raw`: the start of its
 * owner token, or — for a lock without one (older format, planted, corrupt,
 * empty) — a hash of content, mtime and inode, so that two such locks with
 * the same bytes are still two generations. null when the lock is gone. */
function lockGenerationId(lockPath, raw) {
  const payload = parseLockPayload(raw);
  if (payload && typeof payload.token === 'string' && OWNER_TOKEN_RE.test(payload.token)) {
    return payload.token.slice(0, LOCK_ID_CHARS);
  }
  let st;
  try {
    st = fs.statSync(lockPath);
  } catch (_e) {
    return null;
  }
  const hash = crypto.createHash('sha256').update(`${raw}\n${st.mtimeMs}\n${st.ino}`).digest('hex');
  return `x${hash.slice(0, LOCK_ID_CHARS - 1)}`;
}

const claimPath = (lockPath, id, n) => `${lockPath}${REMOVAL_CLAIM_INFIX}${id}.${n}`;

/** The attempt numbers of the removal claims that exist for generation `id`. */
function claimNumbers(lockPath, id) {
  const prefix = `${path.basename(lockPath)}${REMOVAL_CLAIM_INFIX}${id}.`;
  let names;
  try {
    names = fs.readdirSync(path.dirname(lockPath));
  } catch (_e) {
    return [];
  }
  return names
    .filter((name) => name.startsWith(prefix) && /^[0-9]+$/.test(name.slice(prefix.length)))
    .map((name) => Number(name.slice(prefix.length)));
}

/** A claim is abandoned when it is gone, older than the expiry, or dated in
 * the future beyond the clock skew. */
function isClaimAbandoned(claim) {
  let mtimeMs;
  try {
    mtimeMs = fs.statSync(claim).mtimeMs;
  } catch (_e) {
    return true;
  }
  const ageMs = Date.now() - mtimeMs;
  return ageMs > REMOVAL_CLAIM_EXPIRY_MS || ageMs < -RESERVATIONS_LOCK_FUTURE_SKEW_MS;
}

/** held-stale / held-live -> being-removed for generation `id`: one exclusive
 * create (O_EXCL) of the next claim name. A claim has no content — nobody
 * reads one, its name and mtime say everything — so it needs no temp file and
 * no link, and a release writes nothing but this one empty file. Refused
 * while the newest claim of that generation is fresh (its holder is at work).
 * -> the attempt number, or null. */
function tryClaimRemoval(lockPath, id) {
  const top = Math.max(0, ...claimNumbers(lockPath, id));
  if (top > 0 && !isClaimAbandoned(claimPath(lockPath, id, top))) return null;
  try {
    fs.closeSync(fs.openSync(claimPath(lockPath, id, top + 1), 'wx'));
    return top + 1;
  } catch (e) {
    if (e.code === 'EEXIST') return null;
    throw e;
  }
}

/** being-removed -> free, or back. Removes L only as holder of the removal
 * claim of generation `id`, only when `stillRemovable()` — evaluated UNDER
 * the claim — says L is still that generation in a removable state, and only
 * while no newer claim exists (this process then stalled past the expiry).
 * After a removal the claims of that generation are moot and go with it;
 * otherwise only this attempt's own claim is dropped. -> true when L was
 * removed by this call. */
function removeUnderClaim(lockPath, id, stillRemovable) {
  const mine = tryClaimRemoval(lockPath, id);
  if (mine === null) return false;
  let removed = false;
  try {
    const newest = () => Math.max(0, ...claimNumbers(lockPath, id));
    removed = stillRemovable() && newest() === mine && removeLockFile(lockPath, lockPath);
    return removed;
  } finally {
    const drop = removed ? claimNumbers(lockPath, id).filter((n) => n <= mine) : [mine];
    for (const n of drop) removeLockFile(claimPath(lockPath, id, n), lockPath);
  }
}

/** held-stale -> free for the lock this process observed as `observedRaw`.
 * Under the claim the lock must still be that generation (same content, same
 * id) and still stale. A lock that another process took over in the meantime
 * is a different generation: it is not touched. -> true when removed. */
function removeStaleLock(lockPath, observedRaw) {
  const id = lockGenerationId(lockPath, observedRaw);
  if (id === null) return false;
  return removeUnderClaim(lockPath, id, () => {
    const raw = readLockOrNull(lockPath);
    return raw === observedRaw && lockGenerationId(lockPath, raw) === id && isLockStale(lockPath);
  });
}

/** Refuse a lock path that cannot be used safely, before anything is created:
 * a directory the deletion guard does not accept as a root (the account home,
 * `/` …) — a lock or temp file there could never be removed again. The
 * guard's own FAIL line names the reason. */
function assertLockDirUsable(lockPath) {
  const dir = path.dirname(path.resolve(lockPath));
  try {
    rmGuard.assertRemovable(path.resolve(lockPath), { roots: [dir] });
  } catch (e) {
    if (!(e instanceof rmGuard.RmGuardError)) throw e;
    throw unsafeLockError(
      `cannot lock ${lockPath}: the deletion guard refuses its directory ${dir} (${e.reason}), so a lock there could never be removed — use a file in a subdirectory`
    );
  }
}

/** Refuse a lock entry that is not a regular file (symbolic link, directory,
 * fifo …): it is not a lock this code wrote, it is never read, waited on or
 * removed. */
function assertRegularLock(lockPath) {
  const kind = lockEntryKind(lockPath);
  if (kind === null || kind === 'file') return;
  throw unsafeLockError(`lock path ${lockPath} is a ${kind}, not a regular file — refusing to use or remove it; check it and remove it by hand`);
}

/** Acquire the lock `<file>.lock` for a read-check-write sequence on `file`
 * (state model and its exact guarantee: the comment block above). The lock is
 * created with its payload in one atomic step; a stale lock is removed only
 * under the removal claim of its generation; a live holder is waited for up
 * to RESERVATIONS_LOCK_WAIT_MS. Returns the lock path. Throws an Error with
 * code A1_LOCK_TIMEOUT when the wait ends without the lock, and with code
 * A1_LOCK_UNSAFE (at once) when the lock path is not usable. */
function acquireLockOrThrow(file) {
  const dir = path.dirname(file);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const lockPath = `${file}.lock`;
  assertLockDirUsable(lockPath);
  const deadline = Date.now() + RESERVATIONS_LOCK_WAIT_MS;
  do {
    const token = tryCreateLock(lockPath);
    if (token !== null) {
      heldLocks.set(path.resolve(lockPath), token);
      return lockPath;
    }
    assertRegularLock(lockPath);
    const observed = readLockOrNull(lockPath);
    if (observed !== null && isLockStale(lockPath) && removeStaleLock(lockPath, observed)) continue;
    sleepSyncMs(RESERVATIONS_LOCK_POLL_MS + Math.floor(Math.random() * RESERVATIONS_LOCK_POLL_JITTER_MS));
  } while (Date.now() < deadline);
  const err = new Error(
    `could not acquire lock on ${lockPath} within ${RESERVATIONS_LOCK_WAIT_MS} ms ` +
      `(another process holds it) — retry, or remove the stale lock file if no process is running`
  );
  err.code = LOCK_TIMEOUT_CODE;
  throw err;
}

/** acquireLockOrThrow for the CLI commands: returns the lock path on success;
 * calls fail() (exit 1) on a timeout or an unusable lock path, so callers
 * never proceed without the lock. The returned string goes to
 * releaseReservationsLock / exitWithLock / emitExitWithLock / failWithLock. */
function acquireReservationsLock(file) {
  try {
    return acquireLockOrThrow(file);
  } catch (e) {
    if (!e || (e.code !== LOCK_TIMEOUT_CODE && e.code !== LOCK_UNSAFE_CODE)) throw e;
    return fail(e.message);
  }
}

/** The owner token in the lock file, or null (gone, unparseable, no token). */
function lockOwnerToken(lockPath) {
  const raw = readLockOrNull(lockPath);
  const payload = raw === null ? undefined : parseLockPayload(raw);
  return payload && typeof payload.token === 'string' ? payload.token : null;
}

/** held-live -> free by the owner. A no-op when this process does not hold
 * the path. The token check and the removal both run under the removal claim
 * of this acquisition's generation, so no stealer can act between them; when
 * a stealer holds that claim (the lock outlived the 5-minute bound), or the
 * file carries another owner's token (it was taken over), nothing is removed:
 * the lock is somebody else's business now. Never throws. */
function releaseReservationsLock(lockPath) {
  const key = path.resolve(String(lockPath));
  const token = heldLocks.get(key);
  if (token === undefined) return;
  heldLocks.delete(key);
  try {
    removeUnderClaim(key, token.slice(0, LOCK_ID_CHARS), () => lockOwnerToken(key) === token);
  } catch (e) {
    // A release runs on exit paths and must not throw. The lock stays; it names this pid and is taken over once the process is gone.
    process.stderr.write(`warning: could not release lock ${key} (${e.code || e.message}); it is recovered after this process ends\n`);
  }
}

/** process.exit() does NOT run try/finally blocks in Node, so every exit
 * inside a locked read-check-write section must release the lock explicitly
 * first. Use this instead of a bare process.exit(code) anywhere inside an
 * acquireReservationsLock(...) section. */
function exitWithLock(lockPath, code) {
  releaseReservationsLock(lockPath);
  process.exit(code);
}

/** Release the lock, then emitExit(): the payload drains before the process ends. Callers `return` it. */
function emitExitWithLock(lockPath, code, stdoutText, stderrText) {
  releaseReservationsLock(lockPath);
  return emitExit(code, stdoutText, stderrText);
}

/** Same idea as exitWithLock, but for the fail()/usage() error paths inside a
 * locked section: release the lock first, then print the error and exit 1. */
function failWithLock(lockPath, msg) {
  releaseReservationsLock(lockPath);
  fail(msg);
}

/** Stage every {target, content} write as a .tmp file first; only rename
 * into place once ALL tmp writes succeeded. The rename phase itself is made
 * all-or-nothing too (FR-009): before renaming, each pre-existing target's
 * original content is backed up in memory (or noted as "did not exist"). If
 * ANY rename in the loop throws (e.g. EXDEV, disk-full, permission change,
 * concurrent external deletion), every rename that already succeeded is
 * reverted — targets that pre-existed are restored to their exact prior
 * content, targets that did not pre-exist are removed — before
 * failWithLock(lockPath, msg) is called. Leftover .tmp files (both the ones
 * never renamed and the one that failed mid-rename) are best-effort
 * unlinked. Mirrors cmdProductStage's proven all-or-nothing pattern so every
 * product-mutating command shares one transaction implementation. Entries
 * `{ target, delete: true }` and `{ target, rmdir: true }` (spec 023) delete a
 * file / empty dir inside the same transaction: originals are backed up first,
 * rmdirs run last (deepest first), the fault seam index covers them, and
 * rollback restores files and recreates dirs. */
function writeAllOrNothing(lockPath, writes, errPrefix, opts) {
  const staged = [];
  const done = [];
  const createdDirs = [];
  try {
    prepareOps(writes, staged, createdDirs);
    executeOps(orderOps(staged), done);
  } catch (e) {
    const revertFailures = rollbackOps(done, staged, createdDirs);
    let msg = `${errPrefix}: write failed, all changes rolled back: ${e.message}`;
    if (revertFailures.length > 0) {
      const detail = revertFailures.map((f) => `${f.file} (${f.error})`).join(', ');
      msg = `${errPrefix}: write failed AND rollback incomplete — PARTIAL ROLLBACK, manual check needed: ${detail}. Original error: ${e.message}`;
    }
    failWithLock(lockPath, msg);
  }
  return runAfterCommit(opts, errPrefix);
}

/** Nearest existing ancestor of `dir` (resolved), for targets whose parent
 * directories do not exist yet. */
function realExistingAncestor(dir) {
  let cur = dir;
  while (!fs.existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return fs.realpathSync(cur);
}

/** Defense in depth: when an op carries `within` (the allowed root), the
 * target's parent must resolve inside realpath(within) — a symlink anywhere in
 * the chain pointing out aborts before any write. A symlink as the target
 * itself is refused too (never read or replace through it). */
function guardTarget(w) {
  let st = null;
  try { st = fs.lstatSync(w.target); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (st && st.isSymbolicLink()) {
    throw new Error(`${w.target} is a symbolic link — refusing to read or replace it; nothing was written`);
  }
  if (w.within !== undefined) {
    const base = fs.realpathSync(w.within);
    const parent = realExistingAncestor(path.dirname(w.target));
    if (parent !== base && !parent.startsWith(base + path.sep)) {
      throw new Error(`${w.target} resolves outside ${w.within} (${parent}) — nothing was written`);
    }
  }
  return st;
}

/** The one root the guard allows a deletion of this op below: the op's `within` when set, else the target's parent (spec 046). */
function opRoot(w) {
  return w.within !== undefined ? path.resolve(w.within) : path.dirname(path.resolve(w.target));
}

/** Write the .tmp files and record, per write entry, the original content
 * (as a Buffer, binary-safe) and mode (from lstat) needed to revert it.
 * Every target is checked first (guardTarget). Delete entries back up the
 * original BEFORE the rename phase so a later failure can restore it byte for
 * byte and with its mode; rmdir entries remember the dir mode. The original is
 * read before the .tmp is written, so a failing read leaves no tmp behind.
 * Pushes into `staged` / `createdDirs` as it goes, so a throw midway still
 * leaves rollback everything it needs. */
function prepareOps(writes, staged, createdDirs) {
  for (const w of writes) {
    const st = guardTarget(w);
    if (w.delete) {
      staged.push({ kind: 'delete', target: w.target, root: opRoot(w), original: fs.readFileSync(w.target), mode: st.mode & 0o7777 });
      continue;
    }
    if (w.rmdir) {
      staged.push({ kind: 'rmdir', target: w.target, root: opRoot(w), mode: st ? st.mode & 0o7777 : null });
      continue;
    }
    const tmp = `${w.target}.tmp.${process.pid}`;
    const wdir = path.dirname(w.target);
    for (const d of missingDirs(wdir)) createdDirs.push(d);
    if (!fs.existsSync(wdir)) fs.mkdirSync(wdir, { recursive: true });
    const existed = st !== null;
    const original = existed ? fs.readFileSync(w.target) : null;
    fs.writeFileSync(tmp, w.content, 'utf8');
    staged.push({ kind: 'write', tmp, target: w.target, root: opRoot(w), existed, original, mode: existed ? st.mode & 0o7777 : null });
  }
}

/** rmdirs last, deepest first; the stable sort keeps writes/deletes in caller order. */
function orderOps(staged) {
  const rank = (s) => (s.kind === 'rmdir' ? 1 : 0);
  return staged
    .map((s, i) => ({ s, i }))
    .sort((x, y) => rank(x.s) - rank(y.s) || (rank(x.s) === 1 ? y.s.target.length - x.s.target.length : x.i - y.i))
    .map((x) => x.s);
}

/** Run the rename / delete / rmdir phase, recording each completed op in `done`.
 * Test-only fault injection seam (FR-009 rename-phase coverage): when
 * A1_TEST_FAIL_RENAME_AT_INDEX is set to a loop index, throw AFTER the real
 * operation at that index has completed on disk, simulating fs.renameSync
 * failing partway through a multi-file write set. The index covers renames,
 * deletes and rmdirs. No-op unless the env var is explicitly set. */
function executeOps(ops, done) {
  const failAtIdx = process.env.A1_TEST_FAIL_RENAME_AT_INDEX;
  const failAtIdxNum = failAtIdx !== undefined ? Number(failAtIdx) : -1;
  for (let idx = 0; idx < ops.length; idx++) {
    const s = ops[idx];
    if (s.kind === 'write') fs.renameSync(s.tmp, s.target);
    else if (s.kind === 'delete') rmGuard.rmFile(path.resolve(s.target), { roots: [s.root] });
    else rmGuard.rmDir(path.resolve(s.target), { roots: [s.root] });
    done.push(s);
    if (idx === failAtIdxNum) {
      throw new Error(`A1_TEST_FAIL_RENAME_AT_INDEX injected failure at index ${idx}`);
    }
  }
}

/** Recreate `file` with `content` and its original `mode` (writeFileSync's
 * mode only applies to a NEW file, so chmod covers the existing-file case). */
function restoreFile(file, content, mode) {
  const opts = {};
  if (mode !== null && mode !== undefined) opts.mode = mode;
  fs.writeFileSync(file, content, opts);
  if (mode !== null && mode !== undefined) fs.chmodSync(file, mode);
}

/** Recreate a removed directory with its original mode. */
function restoreDir(dir, mode) {
  fs.mkdirSync(dir, { recursive: true });
  if (mode !== null && mode !== undefined) fs.chmodSync(dir, mode);
}

/** Revert every operation that already succeeded, in reverse order — this is
 * what makes the rename phase itself transactional. Revert failures are
 * collected (not swallowed) and returned: if the rollback cannot fully
 * complete, the operator must learn exactly which files need a manual check.
 * Also unlinks leftover .tmp files and removes directories this call created
 * (deepest first; a non-empty dir is left alone, never forced). */
function rollbackOps(done, staged, createdDirs) {
  const revertFailures = [];
  for (let i = done.length - 1; i >= 0; i--) {
    const s = done[i];
    try {
      if (s.kind === 'rmdir') restoreDir(s.target, s.mode);
      else if (s.kind === 'delete') restoreFile(s.target, s.original, s.mode);
      else if (s.existed) restoreFile(s.target, s.original, s.mode);
      else rmGuard.rmFile(path.resolve(s.target), { roots: [s.root] });
    } catch (e2) {
      revertFailures.push({ file: s.target, error: e2.message });
    }
  }
  for (const s of staged) {
    if (s.kind !== 'write') continue;
    try { rmGuard.rmFile(path.resolve(s.tmp), { roots: [path.dirname(path.resolve(s.tmp))] }); } catch (_e2) { /* tmp never renamed or consumed by a failed rename */ }
  }
  for (const d of createdDirs.sort((x, y) => y.length - x.length)) {
    try { rmGuard.rmDir(path.resolve(d), { roots: [path.dirname(path.resolve(d))] }); } catch (_e3) { /* not empty or already gone */ }
  }
  return revertFailures;
}

/** Directories from `dir` upward that do not exist yet (what mkdirSync
 * -p would create). */
function missingDirs(dir) {
  const out = [];
  let cur = dir;
  while (!fs.existsSync(cur)) {
    out.push(cur);
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return out;
}

/** Optional `{afterCommit}` (spec 010 FR-007): runs once the rename phase has
 * committed and while the caller still holds the lock; its return value is
 * writeAllOrNothing's. It runs OUTSIDE the rollback try, so a failing hook can
 * never revert the committed write, and an exception is reported on stderr and
 * swallowed — the command's exit code stays the vault-free one. */
function runAfterCommit(opts, errPrefix) {
  if (!opts || typeof opts.afterCommit !== 'function') return undefined;
  try {
    return opts.afterCommit();
  } catch (e) {
    process.stderr.write(`[a1-tools] ${errPrefix}: after-commit hook failed (write kept): ${e.message}\n`);
    return undefined;
  }
}

module.exports = {
  writeJsonAtomic,
  acquireLockOrThrow,
  acquireReservationsLock,
  LOCK_TIMEOUT_CODE,
  LOCK_UNSAFE_CODE,
  releaseReservationsLock,
  exitWithLock,
  emitExitWithLock,
  failWithLock,
  reservationsFile,
  loadReservations,
  isLockStale,
  lockHostIdentity,
  isForeignHost,
  isPidDead,
  sleepSyncMs,
  writeAllOrNothing,
};
