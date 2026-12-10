'use strict';
// Preload (node --require) of the spec 042 wave 2 pin cases. It runs INSIDE the CLI process that the case starts as a child of the pane
// of the private fake orchestrator, configured by one JSON variable PIN_PRELOAD:
//
//   setup  { sessionsDir, files: [{ at, content, kind? }], pin?: { at, oskar_id?, startDelta?, mode? } }
//          runs first and is NOT observed. `at` names a process of the CLI's lineage by role, not by number (the pane pid changes at every
//          respawn): cli (this process), mid (its parent), pane (the pane process of =orchestrator), above (the parent of the pane
//          process, the tmux server), or a plain integer. `content` is an object (written as JSON), a string (written raw) or, with
//          kind 'dir' / 'symlink' (target = content), a directory / a link. The session file name is <pid>.json, mode 0664.
//          `pin` writes pin.json through the tree's own owner-store: `at` pane | dead (a reaped child) | above | mid, start time shifted by startDelta,
//          mode (octal number) set afterwards. `at: 'other'` is a second live pane of =orchestrator (only when the case split one).
//          Markers in a file's content (strings, resolved against the role's real pid): `@at` = the pid; `@start` / `@start+N` = the start time of that
//          pid from /proc (the session file's procStart, a string) shifted by N; `@sock[:variant][@role]` = a path below the socket dir
//          (A1_OWNER_SOCKS_DIR) named <pid>.sock of the role (default: the file's role), variants: (none) a real socket · other (a socket named
//          <pid+1>.sock) · else (a socket in a sibling directory) · regular (a regular file) · missing (nothing there) · link (a symlink to a socket) ·
//          letters (abc.sock) · dotted (a ".." segment) · relative (relative to the cwd) · slash (trailing slash) · double (a doubled slash).
//          The same markers in the value of any environment variable of the CLI are resolved too (role default: pane); the role pids of the run are
//          written to `rolesLog` (JSON) for the case to read afterwards.
//   spyLog + watch     after setup, every fs write is logged `write:<fn>:<path>`, every access below `watch` `touch:<fn>:<path>`, and
//                      `changed:watch` at exit when the byte picture of `watch` differs from the one taken after setup (followup-lib snapshotDir)
//   foreign            regex source: lstat of a matching path reports uid + 1 (a file of another user, the real CLI and the real check stay in the loop)
//   tokenLog           process.env becomes a proxy; a read of CLAUDE_CODE_MESSAGING_TOKEN is logged `token:<how>`
// Test side only; never installed anywhere.
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const spec = JSON.parse(process.env.PIN_PRELOAD || '{}');
const TOKEN = 'CLAUDE_CODE_MESSAGING_TOKEN';
const F = require('./followup-lib.cjs');
const rawAppend = fs.appendFileSync.bind(fs);   // taken before the spy wraps anything

function panePids() {
  const out = execFileSync('tmux', ['-S', process.env.A1_OWNER_TMUX_SOCKET, '-f', '/dev/null', 'list-panes', '-t', '=orchestrator', '-F', '#{pane_pid}'], { env: { PATH: process.env.PATH }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return out.split('\n').filter(Boolean).map(Number);
}
const panePid = () => panePids()[0];
const ppidOf = (pid) => Number(fs.readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /, '').split(' ')[1]);
function deadPid() {
  const r = spawnSync(process.execPath, ['-e', '0'], { env: { PATH: process.env.PATH } });
  return r.pid;
}
function roles() {
  const [pane, other] = panePids();   // other: the second pane of the session (pin-lib withSecondPane), undefined when there is none
  return { cli: process.pid, mid: process.ppid, pane, other, above: ppidOf(pane), dead: deadPid() };
}
const pidOf = (r, at) => (typeof at === 'number' ? at : r[at]);

function plant(dir, pid, f) {
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, `${pid}.json`);
  if (f.kind === 'dir') fs.mkdirSync(p);
  else if (f.kind === 'symlink') fs.symlinkSync(f.content, p);
  else { fs.writeFileSync(p, typeof f.content === 'string' ? f.content : JSON.stringify(f.content), { mode: 0o664 }); fs.chmodSync(p, 0o664); }
}

const SOCK_MARKER = /^@sock(?::([a-z]+))?(?:@([a-z0-9]+))?$/;
const START_MARKER = /^@start(?:\+(-?\d+))?$/;

/** A real socket file; the binding child runs WITHOUT this preload (a clean environment: NODE_OPTIONS would load it again, in every child). */
function realSocket(dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  try { if (fs.lstatSync(file).isSocket()) return file; } catch (_e) { /* not there yet */ }   // the environment and the file may name the same one
  const code = 'const n=require("net");const s=n.createServer();s.on("error",()=>process.exit(3));s.listen(process.argv[1],()=>process.exit(0));';
  const r = spawnSync(process.execPath, ['-e', code, file], { encoding: 'utf8', env: { PATH: process.env.PATH } });
  if (r.status !== 0 || !fs.lstatSync(file).isSocket()) throw new Error(`pin-preload: could not create a socket at ${file}`);
  return file;
}

/** The path a `@sock...` marker stands for; creates what the variant needs (a real socket, a regular file, a link). */
function sockPath(variant, pid) {
  const dir = process.env.A1_OWNER_SOCKS_DIR;
  const real = realSocket;
  const own = path.join(dir, `${pid}.sock`);
  switch (variant || 'ok') {
    case 'ok': return real(dir, `${pid}.sock`);
    case 'other': return real(dir, `${pid + 1}.sock`);
    case 'else': return real(path.join(path.dirname(dir), 'else'), `${pid}.sock`);
    case 'letters': return real(dir, 'abc.sock');
    case 'regular': fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(own, 'x'); return own;
    case 'missing': return own;
    case 'link': { const target = real(dir, `real-${pid}.sock`); try { fs.symlinkSync(target, own); } catch (e) { if (e.code !== 'EEXIST') throw e; } return own; }
    case 'dotted': real(dir, `${pid}.sock`); return `${dir}/../${path.basename(dir)}/${pid}.sock`;
    case 'relative': return path.relative(process.cwd(), real(dir, `${pid}.sock`));
    case 'slash': return `${real(dir, `${pid}.sock`)}/`;
    case 'double': real(dir, `${pid}.sock`); return `${dir}//${pid}.sock`;
    default: throw new Error(`pin-preload: unknown socket variant ${variant}`);
  }
}

/** One marker string -> its value for the role `defaultRole` (rolesNow: the role pids of this run); anything else is returned as it is. */
function resolveMarker(v, defaultRole, rolesNow) {
  if (typeof v !== 'string') return v;
  const sm = SOCK_MARKER.exec(v);
  if (sm) return sockPath(sm[1], pidOf(rolesNow, /^[0-9]+$/.test(sm[2] || '') ? Number(sm[2]) : (sm[2] || defaultRole)));
  const tm = START_MARKER.exec(v);
  if (tm) {
    const proc = require(path.join(process.env.A1_TREE, '_shared/lib/owner-proctree.cjs'));
    return String(proc.readStartTime(pidOf(rolesNow, defaultRole)) + Number(tm[1] || 0));
  }
  return v;
}

function setup(s) {
  const r = roles();
  if (s.rolesLog) fs.writeFileSync(s.rolesLog, JSON.stringify(r));
  for (const k of Object.keys(process.env)) if (typeof process.env[k] === 'string' && process.env[k].startsWith('@sock')) process.env[k] = resolveMarker(process.env[k], 'pane', r);
  for (const f of s.files || []) {
    const pid = pidOf(r, f.at);
    const marked = typeof f.content === 'object' && f.content !== null && !Array.isArray(f.content);
    const content = marked ? Object.fromEntries(Object.entries(f.content).map(([k, v]) => [k, v === '@at' ? pid : resolveMarker(v, f.at, r)])) : f.content;
    plant(s.sessionsDir, pid, { ...f, content });
  }
  if (s.pin) {
    const pid = pidOf(r, s.pin.at);
    const proc = require(path.join(process.env.A1_TREE, '_shared/lib/owner-proctree.cjs'));
    const realStart = proc.readStartTime(pid) || proc.readStartTime(r.pane);   // a live pid keeps its own start time; a dead one borrows the pane's
    const store = require(path.join(process.env.A1_TREE, '_shared/lib/owner-store.cjs'));
    const rec = { version: 1, oskar_id: s.pin.oskar_id || 'oskar-fixture', pinned: '2026-12-09T10:00:00.000Z', pane_pid: pid, pane_start: realStart + (s.pin.startDelta || 0), lineage: { pane_pid: pid, matched_pid: pid, cli_pid: process.pid, uid: process.geteuid() } };
    const w = store.writePin(s.pin.noPaneFields ? { version: 1, oskar_id: rec.oskar_id } : rec);
    if (!w.ok) throw new Error(`pin-preload: writePin ${w.reason}`);
    if (s.pin.mode !== undefined) fs.chmodSync(path.join(process.env.A1_OWNER_STATE_DIR, 'pin.json'), s.pin.mode);
  }
}

function spy(log, watch) {
  const append = fs.appendFileSync.bind(fs);
  let busy = false;
  let paused = false;   // the snapshots of this preload itself are not the CLI's accesses
  const note = (s) => { if (busy || paused) return; busy = true; try { append(log, `${s}\n`); } finally { busy = false; } };
  const pathOf = (a) => (typeof a === 'string' ? a : Buffer.isBuffer(a) ? a.toString() : '');
  const C = fs.constants;
  const writing = (fl) => (typeof fl === 'string' ? /[wa+]/.test(fl) : typeof fl === 'number' && (fl & (C.O_WRONLY | C.O_RDWR | C.O_CREAT | C.O_APPEND | C.O_TRUNC)) !== 0);
  const wrap = (name, classify) => {
    const orig = fs[name]; if (typeof orig !== 'function') return;
    const wrapped = function (...a) { for (const tag of classify(a)) note(`${tag}:${name}:${pathOf(a[0])}`); return orig.apply(this, a); };
    fs[name] = Object.assign(wrapped, orig);
  };
  const WRITERS = /^(write|append|mkdir|rename|unlink|rm|link|symlink|chmod|fchmod|chown|copyFile|truncate|ftruncate|utimes|futimes|mkdtemp|fsync)\w*Sync$/;
  for (const n of Object.keys(fs).filter((k) => WRITERS.test(k) && k !== 'writeSync')) wrap(n, () => ['write']);
  wrap('writeSync', (a) => (a[0] > 2 ? ['write'] : []));
  const touch = (a) => (watch && pathOf(a[0]).startsWith(watch) ? ['touch'] : []);
  wrap('openSync', (a) => [...touch(a), ...(writing(a[1]) ? ['write'] : [])]);
  for (const n of ['readFileSync', 'statSync', 'lstatSync', 'existsSync', 'accessSync', 'readdirSync', 'realpathSync', 'opendirSync']) wrap(n, touch);
  paused = true;
  const before = watch ? F.snapshotDir(watch) : null;
  paused = false;
  process.on('exit', () => {
    if (!watch) return;
    paused = true;
    const after = F.snapshotDir(watch);
    paused = false;
    if (after !== before) note('changed:watch');
  });
}

function foreign(source) {
  const re = new RegExp(source);
  const orig = fs.lstatSync;
  fs.lstatSync = function (p, o) {
    const st = orig.call(fs, p, o);
    if (!st || !re.test(String(p))) return st;
    return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { uid: st.uid + 1 });
  };
}

function tokenProxy(log) {
  const note = (how) => rawAppend(log, `token:${how}\n`);
  process.env = new Proxy(process.env, {
    get(t, k) { if (k === TOKEN) note('get'); return t[k]; },
    has(t, k) { if (k === TOKEN) note('has'); return k in t; },
    getOwnPropertyDescriptor(t, k) { if (k === TOKEN) note('descriptor'); return Object.getOwnPropertyDescriptor(t, k); },
  });
}

if (spec.setup) setup(spec.setup);
if (spec.foreign) foreign(spec.foreign);
if (spec.spyLog) spy(spec.spyLog, spec.watch || '');
if (spec.tokenLog) tokenProxy(spec.tokenLog);
