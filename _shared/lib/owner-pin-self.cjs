'use strict';

// ---------------------------------------------------------------------------
// owner-pin-self — `owner pin --self` resolver (spec 042 FR-013..FR-015, threats T22, T23): Oskar's own address from the harness session file.
//
//   resolveSelf(opts) -> { ok: true, id } | { ok: false, reason }     id = `uds:` + messagingSocketPath
//     opts.pids   ancestor pids to try, nearest first (the caller takes them from the process tree: owner-proctree chainUp, inside the pane
//                 lineage of =orchestrator; never from the environment)
//     opts.env    the environment to cross-check (default process.env); only CLAUDE_CODE_MESSAGING_SOCKET is read from it
//     opts.dirs   { sessions, socks, proc? } (default dirs(env); a missing proc is /proc); opts.uid (default the effective uid)
//   dirs(env)     { sessions, socks, proc }: `<owner home>/.claude/sessions`, `/run/user/<uid>/cc-socks` and `/proc`; in a tree in test mode (the
//                 owner-home module exports TEST_MODE === true) A1_OWNER_SESSIONS_DIR, A1_OWNER_SOCKS_DIR and A1_OWNER_PROC_DIR (read only) replace
//                 them, elsewhere all three are ignored.
//
// Reasons, checked in this order, one per refusal:
//   self_unavailable  no ancestor has <sessions>/<pid>.json · the file is not JSON or not a plain object · messagingSocketPath is missing or not a string
//   self_invalid      the file is not a regular file of the effective uid (lstat: a link is refused) or larger than 64 KiB · the `pid` field is not
//                     the file name · the path is not `<socks>/<digits>.sock` in normal form · it is not a socket of the effective uid (lstat)
//                     · the socket name is not `<pid>.sock` of the session file's own pid · `procStart` is not (as a digit string) field 22 of
//                     <proc>/<pid>/stat of that pid (a recycled pid or a forged file; a missing or unreadable one is refused as well)
//                     (the caller adds: the id fails the rules of `owner pin <id>`)
//   self_mismatch     CLAUDE_CODE_MESSAGING_SOCKET is set (an empty value counts as set) and differs from the file
//   self_unavailable  (last) outside test mode CLAUDE_CODE_MESSAGING_SOCKET is not set at all: the file alone is not trusted. In a tree in test mode an
//                     unset variable is allowed (the cases without an environment address).
// The credential next to it (the messaging token) is never read: this file names no environment variable but the address. It never prints the id.
// Reads: lstat and one no-follow open per ancestor file, one read of <proc>/<pid>/stat, lstat of one socket path. No write, no child process, no network.
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const OH = require('./xprov-owner-home.cjs');
const proctree = require('./owner-proctree.cjs');

const ID_PREFIX = 'uds:';
const ADDRESS_VAR = 'CLAUDE_CODE_MESSAGING_SOCKET';
const MAX_FILE_BYTES = 64 * 1024;
const DEFAULT_PROC_DIR = '/proc';
const SOCKET_NAME_RE = /^[0-9]{1,20}\.sock$/;

const fail = (reason) => Object.freeze({ ok: false, reason });
const euid = () => (typeof process.geteuid === 'function' ? process.geteuid() : -1);
const isStr = (v) => typeof v === 'string' && v !== '';

function dirs(env) {
  const e = env !== null && typeof env === 'object' ? env : process.env;
  const testMode = OH.TEST_MODE === true;
  const sessions = testMode && isStr(e.A1_OWNER_SESSIONS_DIR) ? path.resolve(e.A1_OWNER_SESSIONS_DIR) : path.join(OH.ownerHome(), '.claude', 'sessions');
  const socks = testMode && isStr(e.A1_OWNER_SOCKS_DIR) ? path.resolve(e.A1_OWNER_SOCKS_DIR) : `/run/user/${euid()}/cc-socks`;
  const proc = testMode && isStr(e.A1_OWNER_PROC_DIR) ? path.resolve(e.A1_OWNER_PROC_DIR) : DEFAULT_PROC_DIR;
  return Object.freeze({ sessions, socks, proc });
}

/** The session file of the nearest ancestor that has one: { pid, file, st } or null. A stat error other than "not there" is a file we cannot trust (st null). */
function nearestFile(sessionsDir, pids) {
  for (const pid of pids) {
    const file = path.join(sessionsDir, `${pid}.json`);
    try { return { pid, file, st: fs.lstatSync(file) }; } catch (e) { if (!e || e.code !== 'ENOENT') return { pid, file, st: null }; }
  }
  return null;
}

/** { obj } or { bad }. Opens without following links and compares with the lstat result before it trusts the bytes. */
function readSession(hit, uid) {
  if (hit.st === null || !hit.st.isFile() || hit.st.uid !== uid || hit.st.size > MAX_FILE_BYTES) return { bad: fail('self_invalid') };
  let fd = null;
  try {
    fd = fs.openSync(hit.file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const now = fs.fstatSync(fd);
    if (now.ino !== hit.st.ino || now.dev !== hit.st.dev) return { bad: fail('self_invalid') };
    const parsed = JSON.parse(fs.readFileSync(fd, 'utf8'));
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? { obj: parsed } : { bad: fail('self_unavailable') };
  } catch (_e) { return { bad: fail('self_unavailable') }; } finally { if (fd !== null) { try { fs.closeSync(fd); } catch (_e) { /* closed */ } } }
}

/** procStart of the session file equals the start time of its pid in <procDir>: ties the file to THIS process, not to a recycled pid. */
function startMatches(procStart, pid, procDir) {
  if (typeof procStart !== 'string' || !/^[0-9]{1,18}$/.test(procStart)) return false;
  let line;
  try { line = fs.readFileSync(path.join(procDir, String(pid), 'stat'), 'utf8'); } catch (_e) { return false; }
  const start = proctree.parseStartTime(line);
  return start !== null && String(start) === procStart;
}

function socketPathOk(p, socksDir, pid, uid) {
  if (!path.isAbsolute(p) || p !== path.normalize(p) || path.dirname(p) !== socksDir || !SOCKET_NAME_RE.test(path.basename(p))) return false;
  if (path.basename(p) !== `${pid}.sock`) return false;
  try {
    const st = fs.lstatSync(p);
    return st.isSocket() && st.uid === uid;
  } catch (_e) { return false; }
}

function resolveSelf(opts) {
  const o = opts !== null && typeof opts === 'object' ? opts : {};
  const env = o.env !== null && typeof o.env === 'object' ? o.env : process.env;
  const pids = Array.isArray(o.pids) ? o.pids : [];
  let d;
  try { d = o.dirs || dirs(env); } catch (_e) { return fail('self_unavailable'); }
  const uid = Number.isInteger(o.uid) ? o.uid : euid();
  const hit = nearestFile(d.sessions, pids);
  if (hit === null) return fail('self_unavailable');
  const read = readSession(hit, uid);
  if (read.bad) return read.bad;
  const sock = read.obj.messagingSocketPath;
  if (!isStr(sock)) return fail('self_unavailable');
  if (read.obj.pid !== hit.pid) return fail('self_invalid');
  if (!startMatches(read.obj.procStart, hit.pid, d.proc || DEFAULT_PROC_DIR)) return fail('self_invalid');
  if (!socketPathOk(sock, d.socks, hit.pid, uid)) return fail('self_invalid');
  const fromEnv = env[ADDRESS_VAR];
  if (fromEnv === undefined && OH.TEST_MODE !== true) return fail('self_unavailable');
  if (fromEnv !== undefined && fromEnv !== sock) return fail('self_mismatch');
  return Object.freeze({ ok: true, id: `${ID_PREFIX}${sock}` });
}

module.exports = { resolveSelf, dirs };
