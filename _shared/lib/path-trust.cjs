'use strict';

// path-trust: the owner, write and link rule of spec 065 FR-008 for paths that the host reads before a payload runs.
//
// checkChain(target, { from, getent }) walks from `from` (usually the home or a vault root) down to `target` with lstat and judges every
// component: it belongs to the caller or to root, it is not writable by others, and it is not writable by a foreign group. A group-writable
// component passes only for a PRIVATE group: the caller's primary group, named like the user, with no further member in `getent group` and
// no other account that has it as primary group. A link is always refused here (a declared link is a decision of the caller). The
// contents of a folder are not checked: the checked parents protect them.
//
// This is a node rule for the host helpers. The shell rule osbx_unsafe_mode of outer-sandbox.sh stays as it is for the hull files.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const FIXED_HOST_PATH = '/usr/bin:/bin';
const GETENT_TIMEOUT_MS = 5000;
const WRITABLE_BY_GROUP = 0o020;
const WRITABLE_BY_OTHERS = 0o002;
const GONE = Object.freeze(['ENOENT', 'ENOTDIR']);

/** The first executable regular file `name` in the absolute directories of `hostPath`, or null. Never the caller's own PATH. */
function findOnPath(name, hostPath) {
  for (const dir of String(hostPath).split(':')) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, name);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return file;
    } catch (_e) { /* not here */ }
  }
  return null;
}

/** A getent function: (args) => stdout, or null on any failure (also "key not found"). Started by argument array, on `hostPath` only. */
function makeGetent(hostPath = FIXED_HOST_PATH) {
  return (args) => {
    const bin = findOnPath('getent', hostPath);
    if (bin === null) return null;
    const r = spawnSync(bin, args, { shell: false, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: hostPath, LC_ALL: 'C' }, timeout: GETENT_TIMEOUT_MS });
    return r.status === 0 ? r.stdout : null;
  };
}

const lines = (text) => (typeof text === 'string' ? text.split('\n').filter((l) => l !== '') : []);

function passwdEntry(line) {
  const f = line.split(':');
  return { name: f[0], uid: Number(f[2]), gid: Number(f[3]) };
}

/**
 * Who the caller is and whether the primary group is private. Fails closed: when getent cannot answer, privateGroup is false.
 * @returns {{uid: number, gid: number|null, user: string|null, privateGroup: boolean}}
 */
function callerIdentity(getent, uid) {
  const own = lines(getent(['passwd', String(uid)])).map(passwdEntry).find((e) => e.uid === uid);
  if (!own || !Number.isInteger(own.gid)) return { uid, gid: null, user: null, privateGroup: false };
  const group = lines(getent(['group', String(own.gid)])).map((l) => l.split(':')).find((f) => Number(f[2]) === own.gid);
  const everyone = getent(['passwd']);
  if (!group || everyone === null) return { uid, gid: own.gid, user: own.name, privateGroup: false };
  const members = (group[3] || '').split(',').filter((m) => m !== '');
  const sole = members.every((m) => m === own.name);
  const shared = lines(everyone).map(passwdEntry).some((e) => e.gid === own.gid && e.uid !== uid);
  return { uid, gid: own.gid, user: own.name, privateGroup: group[0] === own.name && sole && !shared };
}

/** The reason one stat result is refused (tool_path_owner, tool_path_writable) or null. `identity` comes from callerIdentity. */
function judgeStat(st, identity) {
  if (st.uid !== identity.uid && st.uid !== 0) return 'tool_path_owner';
  if ((st.mode & WRITABLE_BY_OTHERS) !== 0) return 'tool_path_writable';
  if ((st.mode & WRITABLE_BY_GROUP) !== 0 && !(identity.privateGroup === true && st.gid === identity.gid)) return 'tool_path_writable';
  return null;
}

/** The components from `from` down to `target`, both included; null when `target` does not lie below `from`. */
function chainOf(target, from) {
  const t = path.resolve(target);
  const f = path.resolve(from);
  if (t !== f && !t.startsWith(f === path.sep ? f : f + path.sep)) return null;
  const parts = t === f ? [] : t.slice(f.length).split(path.sep).filter((p) => p !== '');
  return parts.reduce((acc, p) => [...acc, path.join(acc[acc.length - 1], p)], [f]);
}

/**
 * @param {string} target
 * @param {{from: string, getent: (args: string[]) => (string|null), uid?: number}} opts `uid` only for tests (default: the caller)
 * @returns {{ok: true} | {ok: false, reason: string, component: string}}
 *   reasons: tool_path_missing, tool_path_type, tool_path_link, tool_path_owner, tool_path_writable, tool_path_outside
 */
function checkChain(target, opts) {
  const chain = chainOf(target, opts.from);
  if (chain === null) return { ok: false, reason: 'tool_path_outside', component: path.resolve(target) };
  const uid = opts.uid === undefined ? process.getuid() : opts.uid;
  let memo = null;
  const who = () => { memo = memo || callerIdentity(opts.getent, uid); return memo; };
  // the group facts are looked up only when a component is group-writable
  const identity = { uid, get gid() { return who().gid; }, get privateGroup() { return who().privateGroup; } };
  for (let i = 0; i < chain.length; i += 1) {
    const refuse = (reason) => ({ ok: false, reason, component: chain[i] });
    let st;
    try { st = fs.lstatSync(chain[i]); } catch (e) { return refuse(GONE.includes(e.code) ? 'tool_path_missing' : 'tool_path_type'); }
    if (st.isSymbolicLink()) return refuse('tool_path_link');
    if (i < chain.length - 1 && !st.isDirectory()) return refuse('tool_path_type');
    const why = judgeStat(st, identity);
    if (why !== null) return refuse(why);
  }
  return { ok: true };
}

module.exports = { checkChain, judgeStat, callerIdentity, makeGetent, findOnPath, FIXED_HOST_PATH };
