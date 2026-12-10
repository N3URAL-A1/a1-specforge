'use strict';
// `owner pin --self` (spec 042 FR-013..FR-015, SC-005, threats T22, T23). The CLI runs as a child of the pane process of the private fake orchestrator
// (a nested `bash -c` gives the lineage a middle process) or from this process, with the preload of pin-preload.cjs: it plants the session
// files by ROLE (cli, mid, pane, above) because the pane pid changes at every respawn, shifts the uid of a path (a file of another user),
// logs every touch of the watched tree and every read of CLAUDE_CODE_MESSAGING_TOKEN. Sockets are real socket files below the suite root
// (followup-lib socketIn); the real sessions dir, the real socket directory and the real environment address are never used: the pane
// environment is scrubbed (pin-lib). PINSELF_ONLY=<check name> runs one check (mutant arms of cases/pin-self.sh).
const { assert, done, lib, fs, path, mkWork } = require('./test-lib.cjs');
const TL = require('./test-lib.cjs');
const { spawnSync } = require('child_process');
const O = require('./orch-lib.cjs');
const P = require('./pin-lib.cjs');
const F = require('./followup-lib.cjs');

const t = process.env.PINSELF_ONLY ? (name, fn) => (name === process.env.PINSELF_ONLY ? TL.t(name, fn) : undefined) : TL.t;
const CANARY = `canary-${'7'.repeat(24)}-token`;
const SOCK_NAME = '4242.sock';
const OLD_PIN = { version: 1, oskar_id: 'oskar-old', pinned: '2026-12-09T09:00:00.000Z', pane_pid: 11, pane_start: 22 };
// A session file as the harness writes it: its own pid, the start time of that pid (a string), the address. `sock` defaults to a real socket named <pid>.sock of the role.
const session = (at, sock, extra) => ({ at, content: { pid: '@at', procStart: '@start', messagingSocketPath: sock === undefined ? '@sock' : sock, ...(extra || {}) } });
const roleId = (w, role) => `uds:${w.socks}/${P.roles(w)[role]}.sock`;
const pinBytes = (w) => { const f = path.join(w.state, 'pin.json'); return fs.existsSync(f) ? fs.readFileSync(f) : null; };
const pinnedId = () => lib('owner-store.cjs').readPin().record.oskar_id;

/** A world with an existing pin (so "pin unchanged" is a comparison of bytes) and one static socket for the runs outside the tree. */
function scene(label) {
  const w = P.world(label);
  const sock = F.socketIn(w.socks, SOCK_NAME);
  assert.ok(lib('owner-store.cjs').writePin(OLD_PIN).ok);
  return { w, sock, before: pinBytes(w) };
}

/** One `pin --self` run in the pane; `files` are planted by role; env: the address variable defaults to the pane's own socket, false = unset, '' = set and empty. */
function self(sc, files, o) {
  const opts = o || {};
  const envSock = opts.envSock === undefined ? '@sock@pane' : opts.envSock;
  const env = { ...(envSock === false ? {} : { CLAUDE_CODE_MESSAGING_SOCKET: envSock }), ...(opts.env || {}) };
  const preload = { setup: { sessionsDir: sc.w.sessions, files }, ...(opts.preload || {}) };
  return P.paneRun(sc.w, [{ argv: ['pin', '--self'], nested: opts.nested !== false, env, preload }])[0];
}
function refused(sc, r, reason) {
  assert.strictEqual(r.rc, 1, `${reason}: rc ${r.rc} ${r.out}`);
  assert.strictEqual(r.out, `${reason}\n`);
  assert.ok(pinBytes(sc.w).equals(sc.before), `${reason}: the pin file changed`);
}

// ---- pure part ----
t('chainUp: the pids from start up to and including the pane process; null when the lineage does not reach a pane', () => {
  const { chainUp } = lib('owner-proctree.cjs');
  const parents = { 500: 400, 400: 300, 300: 200, 200: 100, 100: 1, 600: 600 };
  const up = (p) => (p in parents ? parents[p] : null);
  assert.deepStrictEqual(chainUp(500, [300], up), [500, 400, 300]);
  assert.deepStrictEqual(chainUp(300, [300], up), [300]);
  assert.deepStrictEqual(chainUp(500, [200, 300], up), [500, 400, 300], 'stops at the FIRST pane process');
  assert.strictEqual(chainUp(500, [999], up), null);
  assert.strictEqual(chainUp(500, [], up), null);
  assert.strictEqual(chainUp(600, [999], up), null, 'a loop');
  assert.strictEqual(chainUp(500, [1], up), null, 'pid 1 never matches');
  assert.strictEqual(chainUp(0, [300], up), null);
  assert.strictEqual(chainUp(500, [300], () => null), null, 'an unreadable parent');
  const before = JSON.stringify([500, [300]]);
  chainUp(500, [300], up);
  assert.strictEqual(JSON.stringify([500, [300]]), before);
});

t('preload sanity (pin --self): a planted file by role exists under the sessions dir, a foreign path shows another uid', () => {
  const sc = scene('ps-sanity');
  const r = self(sc, [session('mid'), session('above')], { envSock: '@sock@mid' });
  assert.strictEqual(r.rc, 0, r.out);
  assert.ok(fs.readdirSync(sc.w.sessions).length >= 2, `session files: ${fs.readdirSync(sc.w.sessions)}`);
});

// ---- the positive fixture ----
t('in the tree: pins uds:<messagingSocketPath> of the session file of an ancestor; prints only "pinned"; one audit line pin/ok; mode 0600', () => {
  const sc = scene('ps-ok');
  const r = self(sc, [session('pane')]);
  assert.strictEqual(r.rc, 0, r.out);
  assert.strictEqual(r.out, 'pinned\n');
  const sock = `${sc.w.socks}/${P.panePidNow()}.sock`;
  assert.strictEqual(pinnedId(), `uds:${sock}`);
  assert.ok(!r.out.includes(sock));
  assert.strictEqual(fs.statSync(path.join(sc.w.state, 'pin.json')).mode & 0o777, 0o600);
  const audit = O.auditLines(sc.w.state);
  assert.deepStrictEqual(audit.map((l) => `${l.event}:${l.reason}:${l.source}`), ['pin:ok:pin']);
  assert.ok(!JSON.stringify(audit).includes(sock), 'the id is in the audit store');
  const rec = lib('owner-store.cjs').readPin().record;
  assert.strictEqual(rec.pane_pid, P.panePidNow());
  assert.ok(Number.isInteger(rec.pane_start) && rec.pane_start > 0);
});

t('the pinned pin is live afterwards: --check prints it and owner-route.probe routes to oskar', () => {
  const sc = scene('ps-live');
  const res = P.paneRun(sc.w, [
    { argv: ['pin', '--self'], nested: true, env: { CLAUDE_CODE_MESSAGING_SOCKET: '@sock@pane' }, preload: { setup: { sessionsDir: sc.w.sessions, files: [session('pane')] } } },
    { argv: ['pin', '--check'] },
  ]);
  assert.deepStrictEqual(res.map((r) => r.rc), [0, 0], JSON.stringify(res));
  assert.strictEqual(res[1].out, `pinned id=uds:${sc.w.socks}/${P.panePidNow()}.sock pane_pid=${P.panePidNow()} live\n`);
  assert.strictEqual(P.probeRoute().route, 'oskar');
});

t('nearest ancestor wins: a file at the middle process beats a file at the pane process', () => {
  const sc = scene('ps-near');
  const r = self(sc, [session('pane'), session('mid')], { envSock: false });
  assert.strictEqual(r.rc, 0, r.out);
  assert.strictEqual(pinnedId(), roleId(sc.w, 'mid'));
  assert.notStrictEqual(pinnedId(), roleId(sc.w, 'pane'));
});

t('the pane lineage bounds the search: a file only for the parent of the pane process (the tmux server) is self_unavailable', () => {
  const sc = scene('ps-bound');
  refused(sc, self(sc, [session('above')], { envSock: false }), 'self_unavailable');
});

t('the pid comes from the process tree, never from the environment: a forged CLAUDE_PID naming a valid decoy file changes nothing', () => {
  const sc = scene('ps-envpid');
  const decoyFile = { at: 31337, content: { pid: 31337, procStart: '1', messagingSocketPath: '@sock' } };
  const r = self(sc, [session('pane'), decoyFile], { env: { CLAUDE_PID: '31337', CLAUDE_CODE_SESSION_PID: '31337' } });
  assert.strictEqual(r.rc, 0, r.out);
  assert.strictEqual(pinnedId(), roleId(sc.w, 'pane'), 'the forged env pid was used');
  const sc2 = scene('ps-envpid2');
  refused(sc2, self(sc2, [decoyFile], { envSock: '@sock@31337', env: { CLAUDE_PID: '31337' } }), 'self_unavailable');
});

// ---- self_unavailable ----
t('no session file for any ancestor: exit 1 self_unavailable, pin unchanged', () => {
  const sc = scene('ps-nofile');
  refused(sc, self(sc, []), 'self_unavailable');
});

t('unreadable JSON, a missing field, a field that is not a string: self_unavailable', () => {
  for (const [label, content] of [['json', '{not json'], ['nofield', { pid: '@at', procStart: '@start' }], ['number', { pid: '@at', procStart: '@start', messagingSocketPath: 42 }], ['array', ['x']], ['null', { pid: '@at', procStart: '@start', messagingSocketPath: null }]]) {
    const sc = scene(`ps-un-${label}`);
    refused(sc, self(sc, [{ at: 'pane', content }]), 'self_unavailable');
  }
});

// ---- self_invalid ----
t('session file that is a directory or a symlink (not a regular file): self_invalid', () => {
  const sc = scene('ps-notreg');
  refused(sc, self(sc, [{ at: 'pane', kind: 'dir' }]), 'self_invalid');
  const sc2 = scene('ps-link');
  const real = path.join(sc2.w.work, 'real.json');
  fs.writeFileSync(real, JSON.stringify({ pid: 1, procStart: '1', messagingSocketPath: sc2.sock }));
  refused(sc2, self(sc2, [{ at: 'pane', kind: 'symlink', content: real }]), 'self_invalid');
});

t('session file of another user (uid shifted by the preload): self_invalid', () => {
  const sc = scene('ps-foreignfile');
  refused(sc, self(sc, [session('pane')], { preload: { foreign: '/ss/[0-9]+\\.json$' } }), 'self_invalid');
});

t('the pid field differs from the file name, or is missing: self_invalid', () => {
  const sc = scene('ps-pidfield');
  refused(sc, self(sc, [{ at: 'pane', content: { pid: 1234567, procStart: '@start', messagingSocketPath: '@sock' } }]), 'self_invalid');
  const sc2 = scene('ps-pidfield2');
  refused(sc2, self(sc2, [{ at: 'pane', content: { procStart: '@start', messagingSocketPath: '@sock' } }]), 'self_invalid');
  const sc3 = scene('ps-pidfield3');
  refused(sc3, self(sc3, [{ at: 'pane', content: { pid: '@at-string', procStart: '@start', messagingSocketPath: '@sock' } }]), 'self_invalid');
});

t('path not of the form <socket dir>/<digits>.sock: outside the dir, a non-numeric name, a ".." segment, a relative path, a trailing or doubled slash: self_invalid', () => {
  const sc = scene('ps-form');
  for (const variant of ['else', 'letters', 'dotted', 'relative', 'slash', 'double']) {
    refused(sc, self(sc, [session('pane', `@sock:${variant}`)], { envSock: false }), 'self_invalid');
  }
});

t('path is not a socket (the name is right: <pid>.sock): a regular file, a missing path, a symlink to a socket: self_invalid', () => {
  const sc = scene('ps-nosock');
  for (const variant of ['regular', 'missing', 'link']) refused(sc, self(sc, [session('pane', `@sock:${variant}`)], { envSock: false }), 'self_invalid');
});

t('socket of another user (uid shifted by the preload): self_invalid', () => {
  const sc = scene('ps-foreignsock');
  refused(sc, self(sc, [session('pane')], { preload: { foreign: '/sk/[0-9]+\\.sock$' } }), 'self_invalid');
});

t('an id that fails the pin id rules (a space in the socket directory name): self_invalid, no pin written', () => {
  const sc = scene('ps-badid');
  const spaced = path.join(sc.w.guard, 'sp ace');
  const r = P.paneRun(sc.w, [{ argv: ['pin', '--self'], nested: true, env: { CLAUDE_CODE_MESSAGING_SOCKET: '@sock@pane', A1_OWNER_SOCKS_DIR: spaced }, preload: { setup: { sessionsDir: sc.w.sessions, files: [session('pane')] } } }])[0];
  refused(sc, r, 'self_invalid');
});

// ---- spec 042 round 1: the pid binding of the address (threat T22, Samuel SEC-1) ----
t('the socket name is not <pid>.sock of the session file own pid (a real socket of the same user, valid in every other way): self_invalid, also with the address in the environment', () => {
  const sc = scene('ps-wrongname');
  refused(sc, self(sc, [session('pane', '@sock:other')], { envSock: false }), 'self_invalid');
  refused(sc, self(sc, [session('pane', '@sock:other')], { envSock: '@sock:other@pane' }), 'self_invalid');
});

t('the nearer session file names the socket of another pid: refused, the farther file with a right address is not used', () => {
  const sc = scene('ps-nearwrong');
  refused(sc, self(sc, [session('mid', '@sock:other'), session('pane')], { envSock: false }), 'self_invalid');
});

t('procStart of the session file is not the start time of that pid (/proc field 22): self_invalid; missing, a number and a non-digit string too', () => {
  const sc = scene('ps-procstart');
  for (const bad of ['@start+1', '@start+-1', 'abc', 17]) refused(sc, self(sc, [session('pane', undefined, { procStart: bad })]), 'self_invalid');
  const missing = session('pane'); delete missing.content.procStart;
  refused(sc, self(sc, [missing]), 'self_invalid');
  const ok = self(sc, [session('pane')]);
  assert.strictEqual(ok.rc, 0, `the control (right procStart) failed: ${ok.out}`);
});

// ---- self_mismatch ----
t('the environment address differs from the file: exit 1 self_mismatch, pin unchanged; equal or unset: pinned', () => {
  const sc = scene('ps-mismatch');
  refused(sc, self(sc, [session('pane')], { envSock: '@sock:other@pane' }), 'self_mismatch');
  const r = self(sc, [session('pane')], { envSock: '@sock@pane' });
  assert.strictEqual(r.rc, 0, r.out);
  const sc2 = scene('ps-unset');
  const r2 = self(sc2, [session('pane')], { envSock: false });
  assert.strictEqual(r2.rc, 0, r2.out);
  assert.strictEqual(pinnedId(), roleId(sc2.w, 'pane'));
});

t('an EMPTY address variable counts as set: self_mismatch (never "unset")', () => {
  const sc = scene('ps-empty');
  refused(sc, self(sc, [session('pane')], { envSock: '' }), 'self_mismatch');
});

// ---- resolveSelf as a library: fake /proc, real files, real sockets (no process of ours is involved) ----
const FAKE_START = '777';
/** dirs { sessions, socks, proc } below a fresh work dir: the fake /proc has <pid>/stat with field 22 = FAKE_START for each pid in `pids`. */
function lab(label, pids) {
  const work = mkWork(label);
  const d = { sessions: path.join(work, 'ss'), socks: path.join(work, 'sk'), proc: path.join(work, 'proc') };
  for (const pid of pids) {
    fs.mkdirSync(path.join(d.proc, String(pid)), { recursive: true });
    fs.writeFileSync(path.join(d.proc, String(pid), 'stat'), `${pid} (claude) S ${Array(18).fill('0').join(' ')} ${FAKE_START} 0 0\n`);
  }
  return d;
}
const fileFor = (d, pid, sockName, extra) => F.sessionFile(d.sessions, pid, { pid, procStart: FAKE_START, messagingSocketPath: path.join(d.socks, sockName), ...(extra || {}) });

t('resolveSelf: a nearer file (pid 3000) pointing to 4000.sock is refused with the address variable unset and set to it; its own 3000.sock is accepted', () => {
  const { resolveSelf } = lib('owner-pin-self.cjs');
  const d = lab('ps-lib-names', [3000, 4000]);
  F.socketIn(d.socks, '3000.sock'); F.socketIn(d.socks, '4000.sock');
  const far = fileFor(d, 4000, '4000.sock');
  fileFor(d, 3000, '4000.sock');
  const run = (env) => resolveSelf({ pids: [3000, 4000], dirs: d, env });
  assert.deepStrictEqual({ ...run({}) }, { ok: false, reason: 'self_invalid' }, 'unset');
  assert.deepStrictEqual({ ...run({ CLAUDE_CODE_MESSAGING_SOCKET: path.join(d.socks, '4000.sock') }) }, { ok: false, reason: 'self_invalid' }, 'set to the far socket');
  fileFor(d, 3000, '3000.sock');   // overwrites the nearer file
  assert.deepStrictEqual({ ...run({}) }, { ok: true, id: `uds:${path.join(d.socks, '3000.sock')}` }, 'its own socket');
  assert.ok(fs.existsSync(far));
});

t('resolveSelf: procStart must equal field 22 of /proc/<pid>/stat: another value, a number, a missing field and an unreadable stat are self_invalid', () => {
  const { resolveSelf } = lib('owner-pin-self.cjs');
  const d = lab('ps-lib-start', [3000]);
  F.socketIn(d.socks, '3000.sock');
  const run = () => ({ ...resolveSelf({ pids: [3000], dirs: d, env: {} }) });
  fileFor(d, 3000, '3000.sock');
  assert.strictEqual(run().ok, true, 'the control');
  for (const procStart of ['778', 777, undefined, '']) {
    fileFor(d, 3000, '3000.sock', { procStart });
    assert.deepStrictEqual(run(), { ok: false, reason: 'self_invalid' }, `procStart ${String(procStart)}`);
  }
  fileFor(d, 3000, '3000.sock');
  fs.unlinkSync(path.join(d.proc, '3000', 'stat'));
  assert.deepStrictEqual(run(), { ok: false, reason: 'self_invalid' }, 'unreadable stat');
});

t('resolveSelf outside test mode (the production owner-home module): the address variable must be set: unset is self_unavailable, empty is self_mismatch, equal is accepted', () => {
  const copy = path.join(mkWork('ps-lib-prod'), '_shared');
  fs.cpSync(path.join(process.env.A1_TREE, '_shared'), copy, { recursive: true });
  fs.copyFileSync(path.join(process.env.A1_REPO_ROOT, '_shared/lib/xprov-owner-home.cjs'), path.join(copy, 'lib/xprov-owner-home.cjs'));
  assert.notStrictEqual(require(path.join(copy, 'lib/xprov-owner-home.cjs')).TEST_MODE, true, 'the production owner-home module exports TEST_MODE');
  const { resolveSelf } = require(path.join(copy, 'lib/owner-pin-self.cjs'));
  const d = lab('ps-lib-prod-files', [3000]);
  const sock = F.socketIn(d.socks, '3000.sock');
  fileFor(d, 3000, '3000.sock');
  const run = (env) => ({ ...resolveSelf({ pids: [3000], dirs: d, env }) });
  assert.deepStrictEqual(run({}), { ok: false, reason: 'self_unavailable' }, 'unset');
  assert.deepStrictEqual(run({ CLAUDE_CODE_MESSAGING_SOCKET: '' }), { ok: false, reason: 'self_mismatch' }, 'empty');
  assert.deepStrictEqual(run({ CLAUDE_CODE_MESSAGING_SOCKET: path.join(d.socks, '9.sock') }), { ok: false, reason: 'self_mismatch' }, 'other');
  assert.deepStrictEqual(run({ CLAUDE_CODE_MESSAGING_SOCKET: sock }), { ok: true, id: `uds:${sock}` }, 'equal');
  // the same fixture in the test-mode tree: unset stays allowed there (the cases above run through the CLI of that tree)
  assert.strictEqual(lib('owner-pin-self.cjs').resolveSelf({ pids: [3000], dirs: d, env: {} }).ok, true);
});

// ---- tree check ----
t('outside the tree: exit 5 not_oskar, no pin change, no read of the sessions dir or the sockets', () => {
  const sc = scene('ps-out');
  const r = P.outsideRun(sc.w, ['pin', '--self'], { env: { CLAUDE_CODE_MESSAGING_SOCKET: sc.sock }, preload: { setup: undefined } });
  assert.strictEqual(r.rc, 5, r.out);
  assert.strictEqual(r.stdout, 'not_oskar\n');
  assert.ok(pinBytes(sc.w).equals(sc.before), 'the pin changed');
  assert.deepStrictEqual(r.spy.filter((l) => /^touch:\w+:.*\/(ss|sk)(\/|$)/.test(l)), [], `the sessions or socket dir was touched: ${r.spy.join(' | ')}`);
});

t('outside the tree with a valid session file for the CLI own parent chain: still not_oskar and the pin is untouched', () => {
  const sc = scene('ps-out2');
  F.sessionFile(sc.w.sessions, process.pid, { pid: process.pid, messagingSocketPath: sc.sock });
  const r = P.outsideRun(sc.w, ['pin', '--self'], { env: { CLAUDE_CODE_MESSAGING_SOCKET: sc.sock } });
  assert.strictEqual(r.rc, 5, r.out);
  assert.ok(pinBytes(sc.w).equals(sc.before));
});

// ---- store ----
t('unsafe state dir (mode 0755): exit 1 store_unsafe', () => {
  const w = P.world('ps-store');
  fs.mkdirSync(w.state, { mode: 0o755 }); fs.chmodSync(w.state, 0o755);
  const r = self({ w }, [session('pane')]);
  assert.strictEqual(r.rc, 1, r.out); assert.strictEqual(r.out.trim().split('\n').pop(), 'store_unsafe');   // stderr (the audit store is unsafe, too) is merged into out
});

// ---- credentials ----
t('token: a canary in CLAUDE_CODE_MESSAGING_TOKEN is never read, printed, stored or logged', () => {
  const sc = scene('ps-token');
  const ok = self(sc, [session('pane')], { env: { CLAUDE_CODE_MESSAGING_TOKEN: CANARY } });
  const bad = self(sc, [session('pane')], { envSock: '@sock:other@pane', env: { CLAUDE_CODE_MESSAGING_TOKEN: CANARY } });
  assert.strictEqual(ok.rc, 0, ok.out); assert.strictEqual(bad.rc, 1, bad.out);
  for (const r of [ok, bad]) { assert.ok(!r.out.includes(CANARY), 'the canary is in the output'); assert.deepStrictEqual(r.token, [], `the token variable was accessed: ${r.token.join(' ')}`); }
  const hay = [pinBytes(sc.w).toString('utf8'), fs.readFileSync(path.join(sc.w.state, 'owner-audit.jsonl'), 'utf8')].join('\n');
  assert.ok(!hay.includes(CANARY), 'the canary is in the pin file or the audit store');
  const lib2 = path.join(process.env.A1_TREE, '_shared/lib');
  for (const f of ['owner-pin.cjs', 'owner-pin-self.cjs']) assert.ok(!/MESSAGING_TOKEN/.test(fs.readFileSync(path.join(lib2, f), 'utf8')), `${f} names the token variable`);
});

// ---- test seam ----
t('test mode gate: A1_OWNER_SESSIONS_DIR and A1_OWNER_SOCKS_DIR count only in a tree in test mode; otherwise the real defaults', () => {
  const env = { A1_OWNER_SESSIONS_DIR: '/fixture/sessions', A1_OWNER_SOCKS_DIR: '/fixture/socks', A1_OWNER_PROC_DIR: '/fixture/proc' };
  const testTree = lib('owner-pin-self.cjs').dirs(env);
  assert.deepStrictEqual({ ...testTree }, { sessions: '/fixture/sessions', socks: '/fixture/socks', proc: '/fixture/proc' });
  assert.strictEqual(lib('owner-pin-self.cjs').dirs({}).proc, '/proc', 'the default is the real /proc');
  // a second tree copy with the PRODUCTION owner-home module (no TEST_MODE): pure path computation, no file is touched
  const copy = path.join(mkWork('ps-real-oh'), '_shared');
  fs.cpSync(path.join(process.env.A1_TREE, '_shared'), copy, { recursive: true });
  fs.copyFileSync(path.join(process.env.A1_REPO_ROOT, '_shared/lib/xprov-owner-home.cjs'), path.join(copy, 'lib/xprov-owner-home.cjs'));
  const OH = require(path.join(copy, 'lib/xprov-owner-home.cjs'));
  assert.notStrictEqual(OH.TEST_MODE, true, 'the production owner-home module exports TEST_MODE');
  const real = require(path.join(copy, 'lib/owner-pin-self.cjs')).dirs(env);
  assert.deepStrictEqual({ ...real }, { sessions: path.join(OH.ownerHome(), '.claude', 'sessions'), socks: `/run/user/${process.geteuid()}/cc-socks`, proc: '/proc' });
});

// ---- usage ----
t('usage: --self with an id, with --check, with an extra argument or twice: exit 2, nothing written, pin unchanged', () => {
  const sc = scene('ps-usage');
  const argvs = [['pin', '--self', 'oskar-x'], ['pin', 'oskar-x', '--self'], ['pin', '--self', '--check'], ['pin', '--check', '--self'], ['pin', '--self', '--self'], ['pin', '--self', 'a', 'b']];
  const res = P.paneRun(sc.w, argvs.map((argv) => ({ argv, env: { CLAUDE_CODE_MESSAGING_SOCKET: '@sock@pane' }, preload: { setup: { sessionsDir: sc.w.sessions, files: [session('pane')] } } })));
  res.forEach((r, i) => { assert.strictEqual(r.rc, 2, `${argvs[i].join(' ')}: ${r.rc} ${r.out}`); assert.ok(!/^pinned$/m.test(r.out), r.out); });
  assert.ok(pinBytes(sc.w).equals(sc.before));
});

process.on('exit', O.cleanup);
done();
