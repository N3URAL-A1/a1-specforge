'use strict';

// ---------------------------------------------------------------------------
// xprov-egress-audit — the always-on, hash-chained record of every Codex runner spawn (audit F-001, bug
// 2026-11-25-plan-review-egress-audit).
//
//   <owner home>/.a1-xprov/egress-audit.jsonl   (file mode 0600, directory as the other owner stores)
//     one JSON object per line: { ts, repo, gate, mode, phase, round, lane, commit, tree, content_sha256, input_sha256,
//                                 feedback_sha256, diff_sha256, model_pinned, [request], prev }
//     `request` (spec 038, optional): the 64-hex lineSha of the `consent-request` line of consent-audit.jsonl that released the spawn.
//     A line without it stays valid (the automatic era and every gate not yet wired); `xprov egress-verify --requests` judges it.
//     `prev` = sha256 (hex) of the previous line's exact text, null on the first line.
//
// One line per `spawnRunner` call, written BEFORE the spawn (audit before effect: a failed append refuses the spawn).
// The append re-verifies the whole chain under the lock (the same rules as `xprov egress-verify`) and fails closed: a broken
// chain (edited, off-format or incomplete line) refuses the spawn and nothing is appended. The owner moves the file aside;
// the next spawn then starts a new chain.
// It does not depend on `--no-log` or A1_KEEP_REVIEW_LOGS (the opt-in review log is unchanged). It holds hashes and names,
// never file contents. Tier 0 like consent-audit.jsonl: the chain makes an edit visible, it prevents nothing; the same OS
// user can rewrite the whole file. Nothing in a1 deletes or rotates this file.
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const X = require('./xprov.cjs');
const C = require('./xprov-common.cjs');
const OH = require('./xprov-owner-home.cjs');
const AUDIT = require('./xprov-audit.cjs');

const EGRESS_FILE = 'egress-audit.jsonl';
const LOCK_FILE = AUDIT.EGRESS_LOCK_FILE;
const FILE_MODE = 0o600;
const DIR_MODE = 0o700;
// Generous on purpose: a1 never rotates this file (~600 B per spawn), and the bound keeps the full verify far below the lock wait.
const MAX_BYTES = 256 * 1024 * 1024;
const WAY_OUT = 'nothing written. Check with xprov egress-verify, then move the file aside yourself (a1 never deletes it); the next spawn starts a new chain';
const INCOMPLETE = 'the last line is incomplete';
const SHA_RE = /^[0-9a-f]{64}$/;
const GIT_ID_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/; // sha1 or sha256 object id
const REQUEST_KEY = 'request';
const LINE_KEYS = Object.freeze(['ts', 'repo', 'gate', 'mode', 'phase', 'round', 'lane', 'commit', 'tree', 'content_sha256', 'input_sha256', 'feedback_sha256', 'diff_sha256', 'model_pinned', 'prev']);

const egressPath = () => path.join(X.xprovHome(), EGRESS_FILE);
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
const nullableSha = (v) => v === null || (typeof v === 'string' && SHA_RE.test(v));
const nullableText = (v) => v === null || typeof v === 'string';
const nullableGitId = (v) => v === null || (typeof v === 'string' && GIT_ID_RE.test(v));

function validLine(o) {
  if (!C.isPlainObject(o)) return false;
  const keys = Object.keys(o);
  const hasRequest = keys.includes(REQUEST_KEY);
  if (keys.length !== LINE_KEYS.length + (hasRequest ? 1 : 0) || !LINE_KEYS.every((k) => keys.includes(k))) return false;
  if (hasRequest && !(typeof o.request === 'string' && SHA_RE.test(o.request))) return false;
  return typeof o.ts === 'string' && typeof o.repo === 'string' && typeof o.gate === 'string' && typeof o.mode === 'string'
    && typeof o.phase === 'string' && Number.isInteger(o.round) && nullableText(o.lane) && nullableGitId(o.commit)
    && nullableGitId(o.tree) && nullableSha(o.content_sha256) && nullableSha(o.feedback_sha256)
    && typeof o.input_sha256 === 'string' && SHA_RE.test(o.input_sha256) && nullableSha(o.diff_sha256)
    && typeof o.model_pinned === 'string' && nullableSha(o.prev);
}

const ensureHome = () => AUDIT.ensureHome('the egress audit');

/** Opens the file without following a symlink; a non-regular target is refused. */
function openAppend(file) {
  let fd;
  try { fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK, FILE_MODE); } catch (e) {
    throw C.inputError(`the egress audit ${file} cannot be opened for append (${e.code || 'error'}; a symlink or an unwritable file is refused)`, 'egress_audit_open');
  }
  const st = fs.fstatSync(fd);
  if (!st.isFile() || st.nlink !== 1) { fs.closeSync(fd); throw C.inputError(`the egress audit ${file} is not a regular file with one link`, 'egress_audit_open'); }
  return fd;
}

/** The first `size` bytes of `fd` as text. Reads from offset 0 explicitly, never from the fd position, so a later reorder cannot
 * hash an empty read. */
function readAll(fd, size) {
  const buf = Buffer.alloc(size);
  let off = 0;
  while (off < size) { const n = fs.readSync(fd, buf, off, size - off, off); if (n === 0) break; off += n; }
  return buf.toString('utf8', 0, off);
}

/** Reads the whole file through the open descriptor and returns the verified chain ({ lines, last });
 * throws egress_audit_broken, naming the reason and the way out, when the chain does not verify. */
function verifiedChain(fd) {
  const size = fs.fstatSync(fd).size;
  if (size > MAX_BYTES) throw C.inputError(`chain too large (${size} bytes, bound ${MAX_BYTES}); ${WAY_OUT}`, 'egress_audit_broken');
  const v = verifyEgressText(readAll(fd, size));
  if (!v.ok) throw C.inputError(`chain broken: ${v.why}; ${WAY_OUT}`, 'egress_audit_broken');
  return v;
}

/** The refusal of a spawn guard (spec 038): thrown inside the lock, nothing appended; the caller reads `.refusal` = { reason, detail }. */
function refusedBy(refusal) { return Object.assign(new Error(refusal.detail), { refusal }); }

/**
 * Appends one chained line and returns it. Throws a typed input error (nothing appended) when the home tripwire holds, the
 * target is a symlink or not a regular file, or the existing chain is broken anywhere (incl. a partial last line), or the write fails.
 * `r`: { repo, gate, mode, phase, round, lane, commit, tree, content_sha256, input_sha256, feedback_sha256?, diff_sha256?, model_pinned, request?, guard?, now? }.
 * `guard(lines)` (spec 038 FR-024, FR-026) runs under the lock on the verified chain; a non-null return `{ reason, detail }` refuses the append: the error carries `.refusal`.
 */
function appendEgress(r) {
  OH.assertWritable();
  const home = ensureHome();
  return AUDIT.withLock(home, () => {
    const fd = openAppend(path.join(home, EGRESS_FILE));
    try {
      const chain = verifiedChain(fd);
      const refusal = typeof r.guard === 'function' ? r.guard(chain.lines) : null;
      if (refusal) throw refusedBy(refusal);
      const line = {
        ts: r.now || new Date().toISOString(), repo: r.repo, gate: r.gate, mode: r.mode, phase: r.phase, round: r.round,
        lane: r.lane === undefined ? null : r.lane, commit: r.commit === undefined ? null : r.commit,
        tree: r.tree === undefined ? null : r.tree, content_sha256: r.content_sha256 === undefined ? null : r.content_sha256,
        input_sha256: r.input_sha256, feedback_sha256: r.feedback_sha256 === undefined ? null : r.feedback_sha256, diff_sha256: r.diff_sha256 === undefined ? null : r.diff_sha256, model_pinned: r.model_pinned,
        ...(r.request === undefined ? {} : { [REQUEST_KEY]: r.request }), prev: chain.last === null ? null : sha256(chain.last),
      };
      if (!validLine(line)) throw C.inputError('egress audit: line is off-format; nothing written', 'egress_audit_input');
      fs.fchmodSync(fd, FILE_MODE);
      fs.writeSync(fd, `${JSON.stringify(line)}\n`);
      fs.fsyncSync(fd);
      return Object.freeze(line);
    } finally { fs.closeSync(fd); }
  }, LOCK_FILE);
}

/** Checks the chain in `text`: { ok, lines, last, why }. `last` = exact text of the last line (null when empty). The ONE rule set
 * behind both `xprov egress-verify` and the append path. */
function verifyEgressText(text) {
  if (text === '') return { ok: true, lines: [], last: null, why: null };
  if (!text.endsWith('\n')) return { ok: false, lines: [], last: null, why: INCOMPLETE };
  const raw = text.slice(0, -1).split('\n');
  const lines = [];
  let prev = null;
  for (let i = 0; i < raw.length; i++) {
    let o;
    try { o = JSON.parse(raw[i]); } catch (_e) { return { ok: false, lines, last: null, why: `line ${i + 1} is not JSON` }; }
    if (!validLine(o)) return { ok: false, lines, last: null, why: `line ${i + 1} is off-format` };
    if (o.prev !== prev) return { ok: false, lines, last: null, why: `line ${i + 1} does not chain to line ${i}` };
    lines.push(Object.freeze(o));
    prev = sha256(raw[i]);
  }
  return { ok: true, lines, last: raw[raw.length - 1], why: null };
}

/** The chain was not judged (an I/O failure, or a read that may overlap an append): exit 1, NOT CHECKED, never BROKEN. */
const REFUSED_OPEN_CODES = new Set(['ELOOP', 'ENXIO']);
const notChecked = (why) => ({ ok: false, checked: false, lines: [], why: `${why}; retry` });

/** Reads and checks the whole chain: { ok, lines, why, checked? }. A missing file is ok with no lines. Opened as the append path
 * opens it (audit F-011): no symlink is followed, a FIFO does not block, only a regular file with one link inside the size bound
 * is read. A refused file is BROKEN; an open or read error that is not a refusal is `checked: false` (F-012). */
function verifyEgress(file) {
  const target = file || egressPath();
  const broken = (why) => ({ ok: false, lines: [], why });
  let fd;
  try { fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK); } catch (e) {
    if (e.code === 'ENOENT') return { ok: true, lines: [], why: null };
    // ELOOP: a symlink; ENXIO: a socket (open fails before the isFile test that refuses a FIFO). Both are refused files, not I/O failures.
    if (REFUSED_OPEN_CODES.has(e.code)) return broken(`the egress audit cannot be opened (${e.code}; a symlink or a socket is refused)`);
    return notChecked(`the egress audit cannot be opened (${e.code || 'error'})`);
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1) return broken('the egress audit is not a regular file with one link');
    if (st.size > MAX_BYTES) return broken(`the egress audit is too large (${st.size} bytes, bound ${MAX_BYTES})`);
    const v = verifyEgressText(readAll(fd, st.size));
    return { ok: v.ok, lines: v.lines, why: v.why };
  } catch (e) { return notChecked(`the egress audit cannot be read (${e.code || 'error'})`); } finally { fs.closeSync(fd); }
}

// A lock that cannot be created because the home is not writable means no append can START; one that started before the home
// turned unwritable may still be writing, so a lockless read that ends in an incomplete line is not judged (see unlocked()).
const UNWRITABLE_CODES = new Set(['EACCES', 'EPERM', 'EROFS']);

/** verifyEgress under the egress lock, so an append in flight is waited for and never read half-written (audit F-011). Without
 * the owner home there is no file and no lock to take; a home that is not a real directory is reported. The lock is skipped
 * (`locked: false`, nothing created) when $HOME does not match the owner home (the spec-016 tripwire: no byte into the owner home)
 * or the home is not writable. A lock that stays taken gives `checked: false`: the chain was not read. */
function verifyEgressLocked(file) {
  const home = path.dirname(file);
  let st;
  try { st = fs.lstatSync(home); } catch (e) { return e.code === 'ENOENT' ? verifyEgress(file) : notChecked(`${home} cannot be read (${e.code || 'error'})`); }
  if (st.isSymbolicLink() || !st.isDirectory()) return { ok: false, lines: [], why: `${home} is not a real directory` };
  const unlocked = (note) => {
    const v = verifyEgress(file);
    const partial = !v.ok && v.checked !== false && v.why === INCOMPLETE;
    return { ...(partial ? notChecked(`${INCOMPLETE}, read without the lock (an append may be in flight); if it persists, run with the owner $HOME to judge the chain`) : v), locked: false, lock_note: note };
  };
  if (OH.homeMismatch() !== null) return unlocked('$HOME is not the owner home; read without the lock, nothing created');
  try { return { ...AUDIT.withLock(home, () => verifyEgress(file), LOCK_FILE), locked: true }; } catch (e) {
    if (UNWRITABLE_CODES.has(e.code)) return unlocked(`the owner home is not writable (${e.code}); read without the lock`);
    return { ok: false, checked: false, locked: false, lines: [], why: `${e.message.replace(/; nothing written$/, '')}; retry` };
  }
}

/** Whether the `request` of an egress line names a valid `consent-request` audit line of the repository the line was spawned for, whose phase and gate are the line's (F3). */
function resolves(line, auditFile) {
  const key = C.commonDirOf(line.repo);
  if (key === null || AUDIT.verifyLineOf(line.request, key, AUDIT.ACTION.CONSENT_REQUEST, auditFile).state !== AUDIT.STATE.OK) return false;
  const asked = AUDIT.lineOf(line.request, key, AUDIT.ACTION.CONSENT_REQUEST, auditFile);
  return asked !== null && asked.phase === line.phase && asked.gate === line.gate;
}

/** 1-based numbers of the lines at or after the first line carrying a `request` that carry none or one that does not resolve
 * (FR-027). Older lines come from the automatic era and are ignored. Pure given the lines and the audit file. */
function unresolvedRequests(lines, auditFile) {
  const first = lines.findIndex((l) => REQUEST_KEY in l);
  if (first < 0) return Object.freeze([]);
  const memo = new Map();
  const ok = (l) => {
    const k = `${l.repo}\n${l.request}`;
    if (!memo.has(k)) memo.set(k, resolves(l, auditFile));
    return memo.get(k);
  };
  const bad = [];
  for (let i = first; i < lines.length; i++) if (!(typeof lines[i].request === 'string' && ok(lines[i]))) bad.push(i + 1);
  return Object.freeze(bad);
}

/** `xprov egress-verify [--requests]`: never writes the audit, takes only the egress lock; exit 0 when the chain holds (or the file is
 * absent), 1 with the reason when it is broken or could not be checked. With `--requests` (spec 038 FR-027) a held chain must also
 * resolve every request from the first request-carrying line on; stdout then carries `requests: { bad: [line numbers] }`. */
function cmdXprovEgressVerify(args) {
  const list = args || [];
  if (list.length > 1 || (list.length === 1 && list[0] !== '--requests')) return C.usageExit('egress-verify', `takes no argument but --requests (got ${JSON.stringify(list.map((a) => String(a).slice(0, 80)))})`);
  const withRequests = list.length === 1;
  const file = egressPath();
  const v = verifyEgressLocked(file);
  const checked = v.checked !== false;
  const note = v.lock_note ? `; ${v.lock_note}` : '';
  const bad = withRequests && v.ok ? unresolvedRequests(v.lines, AUDIT.auditPath()) : [];
  const reqWhy = bad.length > 0 ? `${bad.map((n) => `line ${n}`).join(', ')}: no request, or one that does not resolve to a consent-request audit line of the same phase and gate` : null;
  const ok = v.ok && bad.length === 0;
  const why = v.ok ? reqWhy : v.why;
  process.stderr.write(`xprov egress-verify: ${ok ? `chain ok, ${v.lines.length} line(s)` : `${checked && v.ok === false ? 'BROKEN' : checked ? 'REQUESTS UNRESOLVED' : 'NOT CHECKED'}: ${why}`} (${file}${note})\n`);
  const report = { ok, checked, locked: v.locked === true, lines: v.lines.length, reason: why, file, ...(withRequests ? { requests: { bad } } : {}) };
  return C.emitJson(report, ok ? X.EXIT_PASS : X.EXIT_FAIL, false);
}

module.exports = { cmdXprovEgressVerify, EGRESS_FILE, LOCK_FILE, LINE_KEYS, REQUEST_KEY, egressPath, appendEgress, verifyEgress, unresolvedRequests };
