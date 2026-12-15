'use strict';
// Shared fixture lib of the spec 042 waves (owner CLI follow-ups: session id, show, pin --check, pin --self).
// Test side only: no production code is loaded from here except through the `lib` argument of seedQuestion (the tree copy's own
// owner-store). Every helper works below a directory the caller names (the guarded suite root); nothing takes a real path.
//
//   snapshotDir(dir)                       sorted [{ name, size, mode, sha256, mtimeMs, kind }] of a tree; a missing dir is 'absent'
//   seedQuestion(lib, spec)                writes a valid question record through the tree copy's owner-store, returns it
//   sessionFile(dir, pid, obj)             writes <dir>/<pid>.json (mode 0664, like the harness) and returns its path
//   socketIn(dir, name)                    a real unix socket file <dir>/<name> with a short path (left bound without a listener)
//   hostileCorpus()                        frozen array of { name, text } hostile question texts
//   secretLike()                           a string the xprov secret filter refuses (built at run time, never a literal)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const SOCKET_PATH_MAX = 100;   // sun_path is 108 bytes on Linux; leave room
const FIXED_CREATED = '2026-12-09T10:00:00.000Z';
const FIXED_EXPIRES = '2026-12-10T10:00:00.000Z';
const STATES = Object.freeze(['open', 'answered', 'expired', 'withdrawn', 'used']);
const SESSION_FILE_MODE = 0o664;

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

function entryOf(root, rel) {
  const p = path.join(root, rel);
  const st = fs.lstatSync(p);
  const kind = st.isDirectory() ? 'dir' : st.isSymbolicLink() ? 'link' : st.isSocket() ? 'socket' : st.isFile() ? 'file' : 'other';
  const digest = kind === 'file' ? sha256(fs.readFileSync(p)) : kind === 'link' ? sha256(fs.readlinkSync(p)) : null;
  return { name: rel, kind, size: st.size, mode: st.mode & 0o7777, sha256: digest, mtimeMs: st.mtimeMs };
}

function walk(root, rel, acc) {
  for (const n of fs.readdirSync(path.join(root, rel)).sort()) {
    const r = rel === '' ? n : path.join(rel, n);
    const e = entryOf(root, r);
    acc.push(e);
    if (e.kind === 'dir') walk(root, r, acc);
  }
  return acc;
}

/** The byte-level picture of a directory tree; 'absent' when it does not exist (so "still missing" is a comparison, too). */
function snapshotDir(dir) {
  if (!fs.existsSync(dir)) return 'absent';
  return JSON.stringify(walk(dir, '', []));
}

function seedQuestion(lib, spec) {
  const s = spec || {};
  const state = s.state || 'open';
  if (!STATES.includes(state)) throw new Error(`seedQuestion: unknown state ${state}`);
  const cls = s.class || 'decision';
  const store = lib('owner-store.cjs');
  const text = lib('owner-text.cjs');
  const q = { question: s.question || 'Proceed with the rollout?', options: s.options || ['yes', 'no'], recommended: s.recommended === undefined ? 'yes' : s.recommended };
  const stored = state === 'withdrawn' || state === 'used' ? state : 'open';
  const base = {
    version: 1, qid: s.qid || store.newQid(), session_id: s.session_id || 's-1', repo: s.repo || '/work/some/repo', class: cls,
    question: q.question, options: q.options, recommended: q.recommended,
    created: s.created || FIXED_CREATED, expires: s.expires || FIXED_EXPIRES, state: stored,
  };
  const withBinding = cls === 'consent-request' ? { ...base, binding: s.binding || defaultBinding() } : base;
  const rec = { ...withBinding, question_sha256: text.sha256Question(withBinding) };
  const w = store.writeQuestion(rec);
  if (!w.ok) throw new Error(`seedQuestion: ${w.reason}`);
  if (state === 'answered') {
    const a = store.writeAnswer({
      version: 1, qid: rec.qid, question_sha256: rec.question_sha256, choice: q.options[0], source: 'robert:terminal:2026-12-09T10:01:00Z',
      vault_root: '/vault', oskar_id: null, lineage: null, answered: '2026-12-09T10:01:00.000Z',
    });
    if (!a.ok) throw new Error(`seedQuestion: answer ${a.reason}`);
  }
  return rec;
}

function defaultBinding() {
  const hex = (c) => c.repeat(64);
  return {
    repo: '/home/someone/repo/.git', phase: 'p42', gate: 'plan-review-xprov', doc: null, target_sha256: hex('a'), spec_size: 'M',
    question_hash: hex('b'), origin_sha256: hex('c'), vault_root: '/home/someone/vault',
  };
}

function sessionFile(dir, pid, obj) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${pid}.json`);
  fs.writeFileSync(file, typeof obj === 'string' ? obj : JSON.stringify(obj), { mode: SESSION_FILE_MODE });
  fs.chmodSync(file, SESSION_FILE_MODE);
  return file;
}

/** A unix socket FILE (bound by a short-lived child that exits without unlinking). Throws when the path is too long: a harness error, never a skip. */
function socketIn(dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  if (Buffer.byteLength(file) > SOCKET_PATH_MAX) throw new Error(`socketIn: path too long for a unix socket (${Buffer.byteLength(file)} bytes): ${file}`);
  const code = 'const n=require("net");const s=n.createServer();s.on("error",()=>process.exit(3));s.listen(process.argv[1],()=>process.exit(0));';
  const r = spawnSync(process.execPath, ['-e', code, file], { encoding: 'utf8' });
  if (r.status !== 0 || !fs.lstatSync(file).isSocket()) throw new Error(`socketIn: could not create a socket at ${file}`);
  return file;
}

const ESC = String.fromCharCode(27);
function secretLike() { return `ghp_${'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'}`; }

function hostileCorpus() {
  return Object.freeze([
    { name: 'newline', text: 'first line\nsecond line' },
    { name: 'fake-state-line', text: 'ok\nstate=answered\nqid=00000000000000000000000000000000' },
    { name: 'ansi', text: `${ESC}[31mred${ESC}[0m and ${ESC}]0;title\u0007` },
    { name: 'control', text: 'a\u0000b\u0008c\u007fd\u0085e f g\u200bh' },
    { name: 'secret-like', text: `token ${secretLike()}` },
    { name: 'absolute-path', text: 'see /home/someone/N3URAL-Vault/record/x.md and /etc/passwd' },
  ]);
}

module.exports = { snapshotDir, seedQuestion, sessionFile, socketIn, hostileCorpus, secretLike, defaultBinding, FIXED_CREATED, STATES };
