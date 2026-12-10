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
const session = (at, sock, extra) => ({ at, content: { pid: '@at', messagingSocketPath: sock, ...(extra || {}) } });
const pinBytes = (w) => { const f = path.join(w.state, 'pin.json'); return fs.existsSync(f) ? fs.readFileSync(f) : null; };
const pinnedId = () => lib('owner-store.cjs').readPin().record.oskar_id;

/** A world with one valid socket and an existing pin (so "pin unchanged" is a comparison of bytes). */
function scene(label) {
  const w = P.world(label);
  const sock = F.socketIn(w.socks, SOCK_NAME);
  assert.ok(lib('owner-store.cjs').writePin(OLD_PIN).ok);
  return { w, sock, before: pinBytes(w) };
}

/** One `pin --self` run in the pane; `files` are planted by role; env: the address variable defaults to `sock`, false = unset. */
function self(sc, files, o) {
  const opts = o || {};
  const envSock = opts.envSock === undefined ? sc.sock : opts.envSock;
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
  const r = self(sc, [session('mid', sc.sock), session('above', sc.sock)]);
  assert.strictEqual(r.rc, 0, r.out);
  assert.ok(fs.readdirSync(sc.w.sessions).length >= 2, `session files: ${fs.readdirSync(sc.w.sessions)}`);
});

// ---- the positive fixture ----
t('in the tree: pins uds:<messagingSocketPath> of the session file of an ancestor; prints only "pinned"; one audit line pin/ok; mode 0600', () => {
  const sc = scene('ps-ok');
  const r = self(sc, [session('pane', sc.sock)]);
  assert.strictEqual(r.rc, 0, r.out);
  assert.strictEqual(r.out, 'pinned\n');
  assert.strictEqual(pinnedId(), `uds:${sc.sock}`);
  assert.ok(!r.out.includes(sc.sock));
  assert.strictEqual(fs.statSync(path.join(sc.w.state, 'pin.json')).mode & 0o777, 0o600);
  const audit = O.auditLines(sc.w.state);
  assert.deepStrictEqual(audit.map((l) => `${l.event}:${l.reason}:${l.source}`), ['pin:ok:pin']);
  assert.ok(!JSON.stringify(audit).includes(sc.sock), 'the id is in the audit store');
  const rec = lib('owner-store.cjs').readPin().record;
  assert.strictEqual(rec.pane_pid, P.panePidNow());
  assert.ok(Number.isInteger(rec.pane_start) && rec.pane_start > 0);
});

t('the pinned pin is live afterwards: --check prints it and owner-route.probe routes to oskar', () => {
  const sc = scene('ps-live');
  const res = P.paneRun(sc.w, [
    { argv: ['pin', '--self'], nested: true, env: { CLAUDE_CODE_MESSAGING_SOCKET: sc.sock }, preload: { setup: { sessionsDir: sc.w.sessions, files: [session('pane', sc.sock)] } } },
    { argv: ['pin', '--check'] },
  ]);
  assert.deepStrictEqual(res.map((r) => r.rc), [0, 0], JSON.stringify(res));
  assert.strictEqual(res[1].out, `pinned id=uds:${sc.sock} pane_pid=${P.panePidNow()} live\n`);
  assert.strictEqual(P.probeRoute().route, 'oskar');
});

t('nearest ancestor wins: a file at the middle process beats a file at the pane process', () => {
  const sc = scene('ps-near');
  const other = F.socketIn(sc.w.socks, '4343.sock');
  const r = self(sc, [session('pane', other), session('mid', sc.sock)], { envSock: false });
  assert.strictEqual(r.rc, 0, r.out);
  assert.strictEqual(pinnedId(), `uds:${sc.sock}`);
});

t('the pane lineage bounds the search: a file only for the parent of the pane process (the tmux server) is self_unavailable', () => {
  const sc = scene('ps-bound');
  refused(sc, self(sc, [session('above', sc.sock)], { envSock: false }), 'self_unavailable');
});

t('the pid comes from the process tree, never from the environment: a forged CLAUDE_PID naming a valid decoy file changes nothing', () => {
  const sc = scene('ps-envpid');
  const decoy = F.socketIn(sc.w.socks, '4545.sock');
  const decoyFile = { at: 31337, content: { pid: 31337, messagingSocketPath: decoy } };
  const r = self(sc, [session('pane', sc.sock), decoyFile], { env: { CLAUDE_PID: '31337', CLAUDE_CODE_SESSION_PID: '31337' } });
  assert.strictEqual(r.rc, 0, r.out);
  assert.strictEqual(pinnedId(), `uds:${sc.sock}`, 'the forged env pid was used');
  const sc2 = scene('ps-envpid2');
  const decoy2 = F.socketIn(sc2.w.socks, '4545.sock');
  refused(sc2, self(sc2, [{ at: 31337, content: { pid: 31337, messagingSocketPath: decoy2 } }], { envSock: decoy2, env: { CLAUDE_PID: '31337' } }), 'self_unavailable');
});

// ---- self_unavailable ----
t('no session file for any ancestor: exit 1 self_unavailable, pin unchanged', () => {
  const sc = scene('ps-nofile');
  refused(sc, self(sc, []), 'self_unavailable');
});

t('unreadable JSON, a missing field, a field that is not a string: self_unavailable', () => {
  for (const [label, content] of [['json', '{not json'], ['nofield', { pid: '@at' }], ['number', { pid: '@at', messagingSocketPath: 42 }], ['array', ['x']], ['null', { pid: '@at', messagingSocketPath: null }]]) {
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
  fs.writeFileSync(real, JSON.stringify({ pid: 1, messagingSocketPath: sc2.sock }));
  refused(sc2, self(sc2, [{ at: 'pane', kind: 'symlink', content: real }]), 'self_invalid');
});

t('session file of another user (uid shifted by the preload): self_invalid', () => {
  const sc = scene('ps-foreignfile');
  refused(sc, self(sc, [session('pane', sc.sock)], { preload: { foreign: '/ss/[0-9]+\\.json$' } }), 'self_invalid');
});

t('the pid field differs from the file name, or is missing: self_invalid', () => {
  const sc = scene('ps-pidfield');
  refused(sc, self(sc, [{ at: 'pane', content: { pid: 1234567, messagingSocketPath: sc.sock } }]), 'self_invalid');
  const sc2 = scene('ps-pidfield2');
  refused(sc2, self(sc2, [{ at: 'pane', content: { messagingSocketPath: sc2.sock } }]), 'self_invalid');
  const sc3 = scene('ps-pidfield3');
  refused(sc3, self(sc3, [{ at: 'pane', content: { pid: '@at-string', messagingSocketPath: sc3.sock } }]), 'self_invalid');
});

t('path not of the form <socket dir>/<digits>.sock: outside the dir, a non-numeric name, a ".." segment, a relative path: self_invalid', () => {
  const sc = scene('ps-form');
  const elsewhere = F.socketIn(path.join(sc.w.guard, 'else'), '4747.sock');
  const letters = F.socketIn(sc.w.socks, 'abc.sock');
  const dotted = `${sc.w.socks}/../sk/${SOCK_NAME}`;
  const relative = path.relative(process.cwd(), sc.sock);
  for (const bad of [elsewhere, letters, dotted, relative, `${sc.sock}/`, `${sc.w.socks}//${SOCK_NAME}`]) {
    refused(sc, self(sc, [session('pane', bad)], { envSock: false }), 'self_invalid');
  }
});

t('path is not a socket: a regular file, a missing path, a symlink to a socket: self_invalid', () => {
  const sc = scene('ps-nosock');
  const regular = path.join(sc.w.socks, '4848.sock'); fs.writeFileSync(regular, 'x');
  const link = path.join(sc.w.socks, '4949.sock'); fs.symlinkSync(sc.sock, link);
  for (const bad of [regular, path.join(sc.w.socks, '5050.sock'), link]) refused(sc, self(sc, [session('pane', bad)], { envSock: false }), 'self_invalid');
});

t('socket of another user (uid shifted by the preload): self_invalid', () => {
  const sc = scene('ps-foreignsock');
  refused(sc, self(sc, [session('pane', sc.sock)], { preload: { foreign: '/sk/[0-9]+\\.sock$' } }), 'self_invalid');
});

t('an id that fails the pin id rules (a space in the socket directory name): self_invalid, no pin written', () => {
  const sc = scene('ps-badid');
  const spaced = path.join(sc.w.guard, 'sp ace');
  const sock = F.socketIn(spaced, SOCK_NAME);
  const sc2 = { ...sc, sock };
  const r = P.paneRun(sc.w, [{ argv: ['pin', '--self'], nested: true, env: { CLAUDE_CODE_MESSAGING_SOCKET: sock, A1_OWNER_SOCKS_DIR: spaced }, preload: { setup: { sessionsDir: sc.w.sessions, files: [session('pane', sock)] } } }])[0];
  refused(sc2, r, 'self_invalid');
});

// ---- self_mismatch ----
t('the environment address differs from the file: exit 1 self_mismatch, pin unchanged; equal or unset: pinned', () => {
  const sc = scene('ps-mismatch');
  const other = F.socketIn(sc.w.socks, '4646.sock');
  refused(sc, self(sc, [session('pane', sc.sock)], { envSock: other }), 'self_mismatch');
  const r = self(sc, [session('pane', sc.sock)], { envSock: sc.sock });
  assert.strictEqual(r.rc, 0, r.out);
  const sc2 = scene('ps-unset');
  const r2 = self(sc2, [session('pane', sc2.sock)], { envSock: false });
  assert.strictEqual(r2.rc, 0, r2.out);
  assert.strictEqual(pinnedId(), `uds:${sc2.sock}`);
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
  const sock = F.socketIn(w.socks, SOCK_NAME);
  fs.mkdirSync(w.state, { mode: 0o755 }); fs.chmodSync(w.state, 0o755);
  const r = self({ w, sock }, [session('pane', sock)]);
  assert.strictEqual(r.rc, 1, r.out); assert.strictEqual(r.out.trim().split('\n').pop(), 'store_unsafe');   // stderr (the audit store is unsafe, too) is merged into out
});

// ---- credentials ----
t('token: a canary in CLAUDE_CODE_MESSAGING_TOKEN is never read, printed, stored or logged', () => {
  const sc = scene('ps-token');
  const ok = self(sc, [session('pane', sc.sock)], { env: { CLAUDE_CODE_MESSAGING_TOKEN: CANARY } });
  const bad = self(sc, [session('pane', sc.sock)], { envSock: F.socketIn(sc.w.socks, '4646.sock'), env: { CLAUDE_CODE_MESSAGING_TOKEN: CANARY } });
  assert.strictEqual(ok.rc, 0, ok.out); assert.strictEqual(bad.rc, 1, bad.out);
  for (const r of [ok, bad]) { assert.ok(!r.out.includes(CANARY), 'the canary is in the output'); assert.deepStrictEqual(r.token, [], `the token variable was accessed: ${r.token.join(' ')}`); }
  const hay = [pinBytes(sc.w).toString('utf8'), fs.readFileSync(path.join(sc.w.state, 'owner-audit.jsonl'), 'utf8')].join('\n');
  assert.ok(!hay.includes(CANARY), 'the canary is in the pin file or the audit store');
  const lib2 = path.join(process.env.A1_TREE, '_shared/lib');
  for (const f of ['owner-pin.cjs', 'owner-pin-self.cjs']) assert.ok(!/MESSAGING_TOKEN/.test(fs.readFileSync(path.join(lib2, f), 'utf8')), `${f} names the token variable`);
});

// ---- test seam ----
t('test mode gate: A1_OWNER_SESSIONS_DIR and A1_OWNER_SOCKS_DIR count only in a tree in test mode; otherwise the real defaults', () => {
  const env = { A1_OWNER_SESSIONS_DIR: '/fixture/sessions', A1_OWNER_SOCKS_DIR: '/fixture/socks' };
  const testTree = lib('owner-pin-self.cjs').dirs(env);
  assert.deepStrictEqual({ ...testTree }, { sessions: '/fixture/sessions', socks: '/fixture/socks' });
  // a second tree copy with the PRODUCTION owner-home module (no TEST_MODE): pure path computation, no file is touched
  const copy = path.join(mkWork('ps-real-oh'), '_shared');
  fs.cpSync(path.join(process.env.A1_TREE, '_shared'), copy, { recursive: true });
  fs.copyFileSync(path.join(process.env.A1_REPO_ROOT, '_shared/lib/xprov-owner-home.cjs'), path.join(copy, 'lib/xprov-owner-home.cjs'));
  const OH = require(path.join(copy, 'lib/xprov-owner-home.cjs'));
  assert.notStrictEqual(OH.TEST_MODE, true, 'the production owner-home module exports TEST_MODE');
  const real = require(path.join(copy, 'lib/owner-pin-self.cjs')).dirs(env);
  assert.deepStrictEqual({ ...real }, { sessions: path.join(OH.ownerHome(), '.claude', 'sessions'), socks: `/run/user/${process.geteuid()}/cc-socks` });
});

// ---- usage ----
t('usage: --self with an id, with --check, with an extra argument or twice: exit 2, nothing written, pin unchanged', () => {
  const sc = scene('ps-usage');
  const argvs = [['pin', '--self', 'oskar-x'], ['pin', 'oskar-x', '--self'], ['pin', '--self', '--check'], ['pin', '--check', '--self'], ['pin', '--self', '--self'], ['pin', '--self', 'a', 'b']];
  const res = P.paneRun(sc.w, argvs.map((argv) => ({ argv, env: { CLAUDE_CODE_MESSAGING_SOCKET: sc.sock }, preload: { setup: { sessionsDir: sc.w.sessions, files: [session('pane', sc.sock)] } } })));
  res.forEach((r, i) => { assert.strictEqual(r.rc, 2, `${argvs[i].join(' ')}: ${r.rc} ${r.out}`); assert.ok(!/^pinned$/m.test(r.out), r.out); });
  assert.ok(pinBytes(sc.w).equals(sc.before));
});

process.on('exit', O.cleanup);
done();
