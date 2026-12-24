'use strict';

// ---------------------------------------------------------------------------
// owner-store — the owner question store (spec 040 FR-002, wave 1).
//
// One flat directory, `<owner home>/.a1-owner/` (0700), holds
//   q-<qid>.json   question record     (version, qid, session_id, repo, class, question, options, recommended,
//                                       question_sha256, created, expires, state)
//   a-<qid>.json   answer record       (version, qid, question_sha256, source, ...)
//   pin.json       Oskar pin           (version, ...)
//   u-<qid>        claim marker of a state transition (see "atomic transition" below; a later transition never steals it)
// every file 0600, written whole through a temp file and renamed, never edited in place.
//
// Where the directory lives (decision D-1): `ownerHome()` of xprov-owner-home.cjs (the passwd home, never $HOME).
// `A1_OWNER_STATE_DIR` is honoured ONLY when the loaded owner-home module exports `TEST_MODE === true`; the
// production module does not, and the test harness swaps it in a tree COPY (fixtures/owner-home-fake.cjs). No
// environment variable can switch test mode on. In test mode the directory must additionally lie strictly below the
// guarded suite root A1_FX_ROOT of _test-fixtures/lib/tmp.sh (FR-021: name a1-fx-root.*, marker .a1-fx-root with
// root=<its realpath>, never / or the passwd home or an ancestor of it), after realpath; else (also when A1_FX_ROOT is
// unset or unsafe) stateDir() throws `state_dir_outside_sandbox`.
//
// A state dir that lies inside a git work tree (a `.git` entry in the directory or any ancestor, fs only) is refused
// with `store_unsafe`: a record there could be committed into a repo and sent to a snapshot.
//
// Safety (T9): the directory and every file are opened with O_NOFOLLOW and checked by fstat — regular file or
// directory, owned by the effective uid, mode exactly 0600 / 0700, one hard link; anything else is `store_unsafe`.
//
// API (all results are plain objects, nothing throws except stateDir()):
//   stateDir()                       -> absolute path (pure, creates nothing)
//   newQid()                         -> 32 lowercase hex characters (128 bit)
//   writeQuestion(rec) / writeAnswer(rec)  -> { ok: true } | { ok: false, reason }   (exclusive: `exists` on a second write, `busy` while another writer holds the gate `w-<name>`)
//   readQuestion(qid) / readAnswer(qid)    -> { ok: true, record } | { ok: false, reason }
//   transition(qid, from, to)        -> { ok: true, record } | { ok: false, reason }   atomic compare-and-swap of `state` (claim marker u-<qid>)
//   readPin() / writePin(rec)        -> as above; writePin replaces
//   ensureStateDir()                 -> { ok: true, dir } | { ok: false, reason }      for owner-audit
//   fileUnsafe(stat)                 -> boolean                                         for owner-audit
// Reasons: store_unsafe, not_found, bad_qid, bad_record, bad_state, exists, state_mismatch, busy.
// No module-global state: every call resolves the directory anew. Records are never mutated; each transition writes
// a new object.
// ---------------------------------------------------------------------------

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const OH = require('./xprov-owner-home.cjs');
const CC = require('./owner-consent-class.cjs');
const RC = require('./owner-round-class.cjs');
const rmGuard = require('./rm-guard.cjs');

const ROOT_PREFIX = 'a1-fx-root.';
const ROOT_MARKER = '.a1-fx-root';
const DIR_NAME = '.a1-owner';
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const MAX_FILE_BYTES = 65536;
const QID_BYTES = 16;
const QID_RE = /^[0-9a-f]{32}$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const STATES = Object.freeze(['open', 'used', 'withdrawn']);
const F = fs.constants;

const fail = (reason) => ({ ok: false, reason });
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';
const euid = () => (typeof process.geteuid === 'function' ? process.geteuid() : -1);

function refusal(reason) {
  const err = new Error(`owner store: ${reason}`);
  err.reason = reason;
  return err;
}

function nearestRealPath(abs) {
  let rest = '';
  let cur = abs;
  for (;;) {
    try { return path.join(fs.realpathSync(cur), rest); } catch (_e) { /* climb */ }
    const parent = path.dirname(cur);
    if (parent === cur) return abs;
    rest = path.join(path.basename(cur), rest);
    cur = parent;
  }
}

const realOrNull = (p) => { try { return fs.realpathSync(p); } catch (_e) { return null; } };
const isAncestorOrSame = (a, b) => b === a || b.startsWith(a === path.sep ? a : `${a}${path.sep}`);

/** The realpath of the guarded suite root A1_FX_ROOT, or null when unset or unsafe (fail closed). */
function suiteRoot() {
  const raw = process.env.A1_FX_ROOT;
  if (!isStr(raw) || raw === '') return null;
  const root = realOrNull(raw);
  let pw = null;
  try { pw = realOrNull(os.userInfo().homedir); } catch (_e) { pw = null; }
  if (root === null || pw === null || root === path.sep || isAncestorOrSame(root, pw)) return null;
  const base = path.basename(root);
  if (!base.startsWith(ROOT_PREFIX) || base.length <= ROOT_PREFIX.length) return null;
  const parent = path.dirname(root);
  if (parent === path.sep || isAncestorOrSame(parent, pw)) return null;
  try {
    if (!fs.statSync(root).isDirectory()) return null;
    const marker = path.join(root, ROOT_MARKER);
    if (!fs.lstatSync(marker).isFile()) return null;
    if (!fs.readFileSync(marker, 'utf8').split('\n').includes(`root=${root}`)) return null;
  } catch (_e) { return null; }
  return root;
}

function underSandbox(abs) {
  const root = suiteRoot();
  if (root === null) return false;
  return nearestRealPath(path.resolve(abs)).startsWith(`${root}${path.sep}`);
}

/** True when the directory or an ancestor holds a `.git` entry (file or directory). */
function insideGitWorkTree(dir) {
  for (let cur = path.resolve(dir); ; cur = path.dirname(cur)) {
    try { fs.lstatSync(path.join(cur, '.git')); return true; } catch (e) { if (!e || e.code !== 'ENOENT') return true; }
    if (path.dirname(cur) === cur) return false;
  }
}

/** The state directory path. Throws (reason state_dir_outside_sandbox | store_unsafe) instead of returning a bad path. */
function stateDir() {
  const testMode = OH.TEST_MODE === true;
  const env = process.env.A1_OWNER_STATE_DIR;
  let dir;
  if (testMode && isStr(env) && env !== '') {
    dir = path.resolve(env);
  } else {
    const home = OH.ownerHome();
    if (!isStr(home) || home === '' || !path.isAbsolute(home)) throw refusal('store_unsafe');
    dir = path.join(home, DIR_NAME);
  }
  if (testMode && !underSandbox(dir)) throw refusal('state_dir_outside_sandbox');
  return dir;
}

function dirUnsafe(st) {
  return !st.isDirectory() || st.uid !== euid() || (st.mode & 0o777) !== DIR_MODE;
}

/** True when a file stat is not a plain, single-link, 0600 file of the effective uid. */
function fileUnsafe(st) {
  return !st.isFile() || st.uid !== euid() || (st.mode & 0o777) !== FILE_MODE || st.nlink !== 1;
}

function openDirChecked(dir) {
  let fd;
  try { fd = fs.openSync(dir, F.O_RDONLY | F.O_DIRECTORY | F.O_NOFOLLOW); } catch (e) {
    return e && e.code === 'ENOENT' ? fail('not_found') : fail('store_unsafe');
  }
  try { return dirUnsafe(fs.fstatSync(fd)) ? fail('store_unsafe') : { ok: true }; } finally { fs.closeSync(fd); }
}

/** The verified state directory; creates it 0700 when `create`. */
function resolveDir(create) {
  let dir;
  try { dir = stateDir(); } catch (e) { return fail(e.reason || 'store_unsafe'); }
  if (insideGitWorkTree(dir)) return fail('store_unsafe');
  let exists = true;
  try { fs.lstatSync(dir); } catch (e) { if (e && e.code === 'ENOENT') exists = false; else return fail('store_unsafe'); }
  if (!exists) {
    if (!create) return fail('not_found');
    try {
      OH.assertWritable();
      fs.mkdirSync(dir, { recursive: true, mode: DIR_MODE });
      fs.chmodSync(dir, DIR_MODE);
    } catch (e) { return fail(e && e.reason ? e.reason : 'store_unsafe'); }
  }
  const checked = openDirChecked(dir);
  return checked.ok ? { ok: true, dir } : checked;
}

const ensureStateDir = () => resolveDir(true);

// A record is replaced by rename (transition, writePin). A reader that opened the old file just before the rename sees its
// inode with nlink 0 on fstat: that is a replace, not a hard-link attack (an attack raises nlink above 1). The reader opens the
// path again and runs EVERY check on the new file; no check is skipped, and the retries are bounded.
const REPLACED_READS = 5;

/** One open and checked read. { replaced: true } when the file we opened was unlinked by a rename right after our open. */
function readFileOnce(file) {
  let fd;
  try { fd = fs.openSync(file, F.O_RDONLY | F.O_NOFOLLOW | F.O_NONBLOCK); } catch (e) {
    return e && e.code === 'ENOENT' ? fail('not_found') : fail('store_unsafe');
  }
  try {
    const st = fs.fstatSync(fd);
    if (st.isFile() && st.nlink === 0) return { replaced: true };
    if (fileUnsafe(st)) return fail('store_unsafe');
    if (st.size > MAX_FILE_BYTES) return fail('bad_record');
    const buf = Buffer.alloc(st.size);
    let off = 0;
    while (off < buf.length) {
      const n = fs.readSync(fd, buf, off, buf.length - off, off);
      if (n === 0) break;
      off += n;
    }
    let parsed;
    try { parsed = JSON.parse(buf.subarray(0, off).toString('utf8')); } catch (_e) { return fail('bad_record'); }
    return isPlain(parsed) ? { ok: true, record: parsed } : fail('bad_record');
  } catch (_e) { return fail('store_unsafe'); } finally { fs.closeSync(fd); }
}

function readFileChecked(file) {
  for (let i = 0; i < REPLACED_READS; i++) {
    const r = readFileOnce(file);
    if (!r.replaced) return r;
  }
  return fail('store_unsafe');   // replaced again and again: not a plain store, fail closed
}

function writeTemp(dir, name, text) {
  const tmp = path.join(dir, `.${name}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  const fd = fs.openSync(tmp, F.O_WRONLY | F.O_CREAT | F.O_EXCL | F.O_NOFOLLOW, FILE_MODE);
  try { fs.fchmodSync(fd, FILE_MODE); fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  return tmp;
}

/** `root` is the owner store dir the file sits in (spec 046): nothing outside it is ever removed. */
function dropQuietly(p, root) { try { rmGuard.rmFile(p, { roots: [root] }); } catch (_e) { /* already gone */ } }

/**
 * Whole-file write through a temp file; `exclusive` refuses to replace an existing record, else rename replaces.
 * Both ways publish by rename, so a reader that sees the name sees one complete file with nlink 1 from the first moment (057: the former
 * link(tmp, final) left the record and its temp name, nlink 2, until the temp name was dropped, and a concurrent reader answered
 * store_unsafe). Exclusivity comes from a gate marker `w-<name>` (O_CREAT|O_EXCL), not from link(): the holder checks that the record is
 * absent and renames onto it. The exclusivity is cooperative: the OS no longer enforces it (Node has no RENAME_NOREPLACE), so a writer that skips
 * the gate (an older link-based version still running during a plugin update) could be overwritten in the gap between the check and the rename. Same policy as the claim marker: the creator alone removes it, no bystander steals it, a crash between gate
 * and rename leaves that one record unwritable (`busy`, fail closed).
 */
function putFile(dir, name, obj, exclusive) {
  const text = `${JSON.stringify(obj)}\n`;
  if (Buffer.byteLength(text) > MAX_FILE_BYTES) return fail('bad_record');
  const final = path.join(dir, name);
  let tmp;
  let gate = null;
  try {
    OH.assertWritable();
    tmp = writeTemp(dir, name, text);
    const ours = fs.lstatSync(tmp);   // the identity of what we publish: checked at `final` after the rename
    if (exclusive) {
      const g = claimMarker(dir, `w-${name}`);
      if (!g.ok) return g.lost ? afterLostGate(path.join(dir, `w-${name}`), final) : fail('store_unsafe');
      gate = g.marker;
      const present = recordPresence(final);
      if (present !== 'absent') return fail(present);
    }
    fs.renameSync(tmp, final);
    tmp = undefined;
    // Backlog 3 (hardening, NOT a fix of the cooperative gap): what stands at `final` is checked after the rename: our own inode, one name, a plain
    // file. It catches a writer that ignored the gate and replaced or linked the record AFTER our rename. It cannot catch an old link-based writer
    // whose link() landed between our absence check and our rename: our rename then replaces its record and our inode is, correctly, what stands there.
    // That gap closes only without mixed versions during a plugin update. The record IS published when this fails: `published` tells the caller.
    if (!publishedAsOurs(final, ours)) return { ok: false, reason: 'store_unsafe', published: true };
    return { ok: true };
  } catch (e) {
    return fail(e && e.reason ? e.reason : 'store_unsafe');
  } finally {
    if (tmp !== undefined) dropQuietly(tmp, dir);   // any failed write must not leak its temp name
    if (gate !== null) dropQuietly(gate, dir);      // the creator alone removes its gate, after the rename (or on failure)
  }
}

/** True when `final` is a plain file with the device and inode we published and nlink 1. */
function publishedAsOurs(final, ours) {
  try {
    const st = fs.lstatSync(final);
    return st.isFile() && st.ino === ours.ino && st.dev === ours.dev && st.nlink === 1;
  } catch (_e) { return false; }
}

/** 'absent' | 'exists' (a plain file is there) | 'store_unsafe' (anything else is there, or it cannot be looked at). */
function recordPresence(final) {
  let st;
  try { st = fs.lstatSync(final); } catch (e) { return e && e.code === 'ENOENT' ? 'absent' : 'store_unsafe'; }
  return st.isFile() ? 'exists' : 'store_unsafe';
}

/**
 * After a lost gate: another writer of this very record is in flight (or died). A live owner is waited for (bounded, like a lost claim):
 * once the record is there the answer is `exists`; a dead, foreign or unreadable owner, or the end of the wait, is `busy` (retryable).
 */
function afterLostGate(gate, final) {
  const start = process.hrtime.bigint();
  for (let polls = 0; ; polls++) {
    const alive = ownerAlive(gate);
    const present = recordPresence(final);
    if (present !== 'absent') return fail(present);
    const waited = Number((process.hrtime.bigint() - start) / 1000000n);
    if (!alive || waited >= BUSY_WAIT_MS || polls >= MAX_BUSY_POLLS) return fail('busy');
    sleepMs(BUSY_POLL_MS);
  }
}

const GATE_RE = /^w-([qa])-([0-9a-f]{32})\.json$/;
// A gate counts as stale only after this age: far above BUSY_WAIT_MS (a winner between open and write, or a slow rename, is younger), so a writer
// that is alive in another PID namespace (where its pid reads as dead) or just started cannot lose its gate to an operator command.
const STALE_GATE_MIN_AGE_MS = 60000;

/** True for a plain-file gate old enough whose creator is dead (or that never got its pid written: an empty marker that old is a dead creator). */
function gateIsStale(full, st, nowMs) {
  return st.isFile() && nowMs - st.mtimeMs >= STALE_GATE_MIN_AGE_MS && (st.size === 0 || !ownerAlive(full));
}

/**
 * Backlog 2: write gates `w-<q|a>-<qid>.json` whose creator is gone (a crash between the gate and the rename leaves one: that record cannot be
 * written again, `busy`). Read-only. Returns { ok: true, gates: [{ kind, qid, name, ino, dev }] } or a refusal.
 */
function staleGates(qid) {
  const d = resolveDir(false);
  if (!d.ok) return d;
  let names;
  try { names = fs.readdirSync(d.dir); } catch (_e) { return fail('store_unsafe'); }
  const gates = [];
  const now = Date.now();
  for (const name of names) {
    const m = GATE_RE.exec(name);
    if (m === null || (qid !== undefined && m[2] !== qid)) continue;
    let st;
    try { st = fs.lstatSync(path.join(d.dir, name)); } catch (_e) { continue; }
    if (gateIsStale(path.join(d.dir, name), st, now)) gates.push({ kind: m[1], qid: m[2], name, ino: st.ino, dev: st.dev });
  }
  return { ok: true, gates };
}

/**
 * Removes one stale gate without acting on a path that may have changed under us: the gate is moved to a private name first, and only that
 * file (same inode, still stale) is removed. Anything else (a new gate that took the place) is linked back, never overwritten.
 */
function removeStaleGate(dir, g) {
  const full = path.join(dir, g.name);
  const priv = path.join(dir, `.${g.name}.clear-${crypto.randomBytes(6).toString('hex')}.tmp`);
  try { fs.renameSync(full, priv); } catch (e) { return e && e.code === 'ENOENT' ? 'gone' : 'failed'; }
  let st;
  try { st = fs.lstatSync(priv); } catch (_e) { return 'failed'; }
  if (st.ino !== g.ino || st.dev !== g.dev || !gateIsStale(priv, st, Date.now())) {
    try { fs.linkSync(priv, full); } catch (_e) { /* a newer gate holds the name: ours cannot go back */ }
    dropQuietly(priv, dir);
    return 'kept';
  }
  try { rmGuard.rmFile(priv, { roots: [dir] }); } catch (_e) { return 'failed'; }
  return 'removed';
}

/**
 * Backlog 2: removes the stale gates of one question on purpose (an operator command, never a write path: a writer still never removes a
 * gate it did not create). { ok: true, cleared: [name] } counts only gates that are really gone; a failed removal is a refusal.
 */
function clearStaleGates(qid) {
  if (!isStr(qid) || !QID_RE.test(qid)) return fail('bad_qid');
  try { OH.assertWritable(); } catch (e) { return fail(e && e.reason ? e.reason : 'store_unsafe'); }
  const found = staleGates(qid);
  if (!found.ok) return found;
  const d = resolveDir(false);
  if (!d.ok) return d;
  const cleared = [];
  for (const g of found.gates) {
    const r = removeStaleGate(d.dir, g);
    if (r === 'removed') cleared.push(g.name);
    else if (r === 'failed') return fail('store_unsafe');
  }
  return { ok: true, cleared };
}

// ---------- validation (pure) ----------

function questionProblem(rec) {
  if (!isPlain(rec)) return 'bad_record';
  if (!isStr(rec.qid) || !QID_RE.test(rec.qid)) return 'bad_qid';
  const strings = ['session_id', 'repo', 'class', 'question', 'created', 'expires'];
  const ok = rec.version === 1 && strings.every((k) => isStr(rec[k]))
    && Array.isArray(rec.options) && rec.options.every(isStr)
    && (rec.recommended === null || isStr(rec.recommended))
    && isStr(rec.question_sha256) && SHA_RE.test(rec.question_sha256)
    && STATES.includes(rec.state);
  if (RC.bindingProblem(rec) !== null) return 'bad_record';   // class round-limit needs its binding and fixed options
  return ok ? CC.bindingProblem(rec) : 'bad_record';   // spec 041: a question of class consent-request also needs its well-formed binding
}

function answerProblem(rec) {
  if (!isPlain(rec)) return 'bad_record';
  if (!isStr(rec.qid) || !QID_RE.test(rec.qid)) return 'bad_qid';
  const ok = rec.version === 1 && isStr(rec.question_sha256) && SHA_RE.test(rec.question_sha256) && isStr(rec.source) && rec.source !== '';
  return ok ? null : 'bad_record';
}

const pinProblem = (rec) => (isPlain(rec) && rec.version === 1 ? null : 'bad_record');

// ---------- records ----------

function writeRecord(rec, problem, name, exclusive) {
  const bad = problem(rec);
  if (bad !== null) return fail(bad);
  const d = resolveDir(true);
  if (!d.ok) return d;
  return putFile(d.dir, name, rec, exclusive);
}

function readRecord(name, problem) {
  const d = resolveDir(false);
  if (!d.ok) return d;
  const r = readFileChecked(path.join(d.dir, name));
  if (!r.ok) return r;
  if (problem !== null && problem(r.record) !== null) return fail('bad_record');
  return r;
}

const qidName = (prefix, qid) => (isStr(qid) && QID_RE.test(qid) ? `${prefix}-${qid}.json` : null);

function readByQid(prefix, qid, problem) {
  const name = qidName(prefix, qid);
  if (name === null) return fail('bad_qid');
  const r = readRecord(name, problem);
  return r.ok && r.record.qid !== qid ? fail('bad_record') : r;
}

function writeByQid(prefix, rec, problem) {
  const bad = problem(rec);
  if (bad !== null) return fail(bad);
  return writeRecord(rec, problem, `${prefix}-${rec.qid}.json`, true);
}

const writeQuestion = (rec) => writeByQid('q', rec, questionProblem);
const readQuestion = (qid) => readByQid('q', qid, questionProblem);
const writeAnswer = (rec) => writeByQid('a', rec, answerProblem);
const readAnswer = (qid) => readByQid('a', qid, answerProblem);
const readPin = () => readRecord('pin.json', pinProblem);
const writePin = (rec) => writeRecord(rec, pinProblem, 'pin.json', false);

// ---------- atomic transition ----------
// The claim is an exclusive marker file `u-<qid>` (O_CREAT|O_EXCL|O_NOFOLLOW): exactly one process creates it. There is NO stale
// stealing and no lock release by a bystander: the creator alone removes it, and only when its own transition did not happen.
// After a successful transition the marker stays (a consumed or withdrawn question keeps its claim). A crash between claim and
// write leaves the question open and claimed: every later caller gets `busy` until the question expires (fail closed).
// A caller that loses the claim re-reads the question: state changed -> `state_mismatch`; still `from` while the claim owner is dead or the wait (BUSY_WAIT_MS) is over -> `busy`
// (retryable; never reported as a used question while it is still open).

// A winner holds the marker from its exclusive open to the rename, through a temp write and an fsync: under load that can take
// well over 250 ms. A loser therefore waits for a LIVE owner (pid in the marker; an empty marker is a winner between its open
// and its write) up to BUSY_WAIT_MS, and answers `busy` at once for a dead, foreign or unreadable owner. The wait is bounded, so
// a live but hung owner costs one retryable `busy` after BUSY_WAIT_MS, never a block.
const BUSY_WAIT_MS = 2000;
const BUSY_POLL_MS = 25;
const MAX_BUSY_POLLS = Math.ceil(BUSY_WAIT_MS / BUSY_POLL_MS) + 1;
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** { ok: true, marker } for the one winner, { ok: false, lost: true } when the marker exists, { ok: false, lost: false } otherwise. */
function claim(dir, qid) { return claimMarker(dir, `u-${qid}`); }

/** Exclusive marker `markerName` in `dir` holding our pid: the one creator gets { ok: true, marker }. */
function claimMarker(dir, markerName) {
  const marker = path.join(dir, markerName);
  let created = false;
  try {
    const fd = fs.openSync(marker, F.O_WRONLY | F.O_CREAT | F.O_EXCL | F.O_NOFOLLOW, FILE_MODE);
    created = true;   // from here the marker is OURS: any failure below must not leave it behind (it would block the question as busy)
    try { fs.writeSync(fd, String(process.pid)); } finally { fs.closeSync(fd); }
    return { ok: true, marker };
  } catch (e) {
    if (created) dropQuietly(marker, dir);
    return { ok: false, lost: Boolean(e && e.code === 'EEXIST') };
  }
}

/**
 * True when the claim marker names a live process, or is still empty (its creator is between open and write). Never follows a link;
 * a marker that is not a plain file, is unreadable or holds no pid counts as no owner. A pid is a hint, not an identity: a reused
 * pid costs a loser at most BUSY_WAIT_MS, a pid of another PID namespace reads as dead (immediate, retryable `busy`).
 */
function ownerAlive(marker) {
  let fd;
  try { fd = fs.openSync(marker, F.O_RDONLY | F.O_NOFOLLOW | F.O_NONBLOCK); } catch (_e) { return false; }
  try {
    if (!fs.fstatSync(fd).isFile()) return false;
    const buf = Buffer.alloc(16);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    if (n === 0) return true;
    const text = buf.subarray(0, n).toString('utf8');
    const pid = /^[0-9]{1,10}$/.test(text) ? Number(text) : 0;
    if (pid < 1) return false;
    try { process.kill(pid, 0); return true; } catch (e) { return Boolean(e && e.code === 'EPERM'); }
  } catch (_e) { return false; } finally { fs.closeSync(fd); }
}

/**
 * After a lost claim: state_mismatch once the question left `from`, else busy (bounded wait for a live winner in flight).
 * Order matters: the owner is sampled BEFORE the question is read. An owner that finished and exited between the two steps has
 * already written its state, so the read that follows sees it (state_mismatch); the other order would answer busy for a done winner.
 * The wait is bounded by a monotonic deadline AND a poll count, so a clock step cannot stretch it.
 */
function afterLostClaim(dir, qid, from) {
  const marker = path.join(dir, `u-${qid}`);
  const start = process.hrtime.bigint();
  for (let polls = 0; ; polls++) {
    const alive = ownerAlive(marker);
    const cur = readByQid('q', qid, questionProblem);
    if (!cur.ok) return cur;
    if (cur.record.state !== from) return fail('state_mismatch');
    const waited = Number((process.hrtime.bigint() - start) / 1000000n);
    if (!alive || waited >= BUSY_WAIT_MS || polls >= MAX_BUSY_POLLS) return fail('busy');
    sleepMs(BUSY_POLL_MS);
  }
}

function writeTransition(dir, name, qid, from, to) {
  const cur = readByQid('q', qid, questionProblem);
  if (!cur.ok) return cur;
  if (cur.record.state !== from) return fail('state_mismatch');
  const next = { ...cur.record, state: to };
  const put = putFile(dir, name, next, false);
  return put.ok ? { ok: true, record: next } : put;
}

/** Compare-and-swap of `state` from -> to under the exclusive claim marker; exactly one of N parallel callers wins. */
function transition(qid, from, to) {
  if (!STATES.includes(from) || !STATES.includes(to)) return fail('bad_state');
  const name = qidName('q', qid);
  if (name === null) return fail('bad_qid');
  const d = resolveDir(false);
  if (!d.ok) return d;
  try { OH.assertWritable(); } catch (e) { return fail(e && e.reason ? e.reason : 'store_unsafe'); }
  const won = claim(d.dir, qid);
  if (!won.ok) return won.lost ? afterLostClaim(d.dir, qid, from) : fail('store_unsafe');
  let result;
  try { result = writeTransition(d.dir, name, qid, from, to); } catch (_e) { result = fail('store_unsafe'); }
  if (!result.ok && !result.published) dropQuietly(won.marker, d.dir);   // our own marker, and nothing changed (a published record keeps its claim)
  return result;
}

const newQid = () => crypto.randomBytes(QID_BYTES).toString('hex');

module.exports = {
  STATES, QID_RE, SHA_RE, FILE_MODE, DIR_MODE,
  stateDir, newQid, writeQuestion, readQuestion, writeAnswer, readAnswer, transition, readPin, writePin,
  ensureStateDir, fileUnsafe, staleGates, clearStaleGates,
};
