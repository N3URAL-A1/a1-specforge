'use strict';

// Scenario building blocks of the Oskar chain for the adversarial corpus (spec 041 wave 7), required by corpus-checks.cjs and race-checks.cjs:
//   const L = require('./chain-lib.cjs').init({ tree, repo, doc });
// A scenario is the REAL chain: `xprov consent oskar-ask`, `owner answer` run INSIDE the pinned pane (the process tree of Oskar), a transcript with the
// peer envelope, `xprov consent request --via-oskar`. Everything is read from the environment the part exports (A1_FX_ROOT, HOME, A1_OWNER_STATE_DIR,
// A1_OWNER_TMUX_SOCKET, A1_XP_HUBS, A1_XP_CASES, A1_XP_FAKE, A1_XP_RECORD); every path it creates is below the suite root. It deletes nothing.
// (claim-checks.cjs of wave 5 carries its own copy of these helpers; it stays untouched so that part 57 keeps its exact shape.)

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const { spawnSync, execFileSync } = require('child_process');

const T_ASK = '2026-12-09T10:00:00.000Z';
const T_CLAIM = '2026-12-09T10:05:00.000Z';
const OSKAR = 'oskar-56';
const REC_REL = 'record/2026-12-09-oskar-entscheidet-codex-pruefung.md';

function init(a) {
  const { tree, repo, doc } = a;
  const root = process.env.A1_FX_ROOT; const stateDir = process.env.A1_OWNER_STATE_DIR; const sock = process.env.A1_OWNER_TMUX_SOCKET;
  const { A1_XP_HUBS: hubs, A1_XP_FAKE: fake, A1_XP_RECORD: recordDir } = process.env;
  if (!tree || !repo || !doc || !root || !hubs || !fake || !recordDir || !stateDir || !sock) { console.log('FAIL  harness: arguments or environment missing'); process.exit(2); }
  const TOOLS = path.join(tree, '_shared', 'a1-tools.cjs');
  const lib = (n) => require(path.join(tree, '_shared', 'lib', n));
  const gitIn = (dir, args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const keyOf = (dir) => fs.realpathSync(path.resolve(dir, gitIn(dir, ['rev-parse', '--git-common-dir'])));
  const KEY = keyOf(repo);
  const repoName = path.basename(path.dirname(KEY));
  const scratch = (label) => fs.mkdtempSync(path.join(fs.realpathSync(root), `a58-${label}-`));
  const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

  /** A fixture vault below the suite root: the delegation record and (hubFile, or none for null) the hub of `name`. */
  function vaultWith(hubFile, name) {
    const v = scratch('vault'); fs.mkdirSync(path.join(v, 'project'), { recursive: true }); fs.mkdirSync(path.join(v, 'record'), { recursive: true });
    fs.copyFileSync(path.join(recordDir, path.basename(REC_REL)), path.join(v, REC_REL));
    if (hubFile !== null) fs.copyFileSync(path.join(hubs, hubFile), path.join(v, 'project', `${name || repoName}.md`));
    return v;
  }
  const VAULT = vaultWith('other.md');
  for (const n of a.extraHubNames || []) fs.copyFileSync(path.join(hubs, 'other.md'), path.join(VAULT, 'project', `${n}.md`));   // the hub of a second repository: its claim reaches the binding check, not the Vodafone check

  function env(extra) {
    const e = { PATH: process.env.PATH, HOME: process.env.HOME, A1_FX_ROOT: root, TMPDIR: process.env.TMPDIR, A1_OWNER_STATE_DIR: stateDir, A1_OWNER_TMUX_SOCKET: sock, A1_HOST_ID: 'aiserver', A1_VAULT_ROOT: VAULT, A1_OWNER_NOW: T_CLAIM, ...extra };
    if (process.env.XP_SPY_LOG && process.env.A1_XP_SPY) { e.NODE_OPTIONS = `--require ${process.env.A1_XP_SPY}`; e.A1_NET_SPY_LOG = process.env.XP_SPY_LOG; }   // the network spy of the a1-owner suite (wave 7, FR-021)
    for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
    return e;
  }
  function cli(args, extraEnv, cwd) {
    const t0 = Date.now();
    const ns = process.env.XP_UNSHARE === '1';   // the CLI inside a network namespace without any interface (`unshare -U --map-user=<own uid> -n`: no interface, and the uid stays the same so the lineage check of the answer holds; plain -rn would make the uid 0)
    const r = spawnSync(ns ? 'unshare' : process.execPath, ns ? ['-U', `--map-user=${process.geteuid()}`, '-n', process.execPath, TOOLS, ...args] : [TOOLS, ...args], { cwd: cwd || repo, encoding: 'utf8', env: env(extraEnv), stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
    let json = null; try { json = JSON.parse(r.stdout || ''); } catch (_e) { json = null; }
    return { rc: r.status, out: r.stdout || '', err: r.stderr || '', json, ms: Date.now() - t0 };
  }

  // ---- the pane: `owner ...` as a child of the pinned orchestrator pane ----
  const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const tmux = (...x) => execFileSync('tmux', ['-S', sock, '-f', '/dev/null', ...x], { env: { PATH: process.env.PATH }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  let CLAUDE_BIN = null;
  function inPane(argv, extraEnv) {
    const work = scratch('pane'); const done = path.join(work, 'done'); const out = path.join(work, 'out');
    if (CLAUDE_BIN === null) { const bin = path.join(scratch('bin'), 'claude'); fs.copyFileSync(execFileSync('which', ['bash'], { encoding: 'utf8' }).trim(), bin); fs.chmodSync(bin, 0o755); CLAUDE_BIN = bin; }
    const e = env(extraEnv); const words = Object.keys(e).map((k) => `${k}=${shq(e[k])}`).join(' ');
    const run = (x, o) => `env ${words} node ${shq(TOOLS)} owner ${x.map(shq).join(' ')} > ${shq(o)} 2>&1; echo $? > ${shq(`${o}.rc`)}`;
    fs.writeFileSync(path.join(work, 'pane.sh'), `#!/usr/bin/env bash\n${run(['pin', OSKAR], path.join(work, 'pin'))}\n${run(argv, out)}\n: > ${shq(done)}\nread -t 60 _x\n`, { mode: 0o700 });
    tmux('respawn-pane', '-k', '-t', '=orchestrator:0.0', `${CLAUDE_BIN} ${path.join(work, 'pane.sh')}`);
    for (let i = 0; i < 150 && !fs.existsSync(done); i++) sleepMs(100);
    assert.ok(fs.existsSync(done), 'the pane script did not finish');
    for (let i = 0; i < 50 && tmux('list-panes', '-t', '=orchestrator', '-F', '#{pane_current_command}').trim() !== 'claude'; i++) sleepMs(100);
    return { rc: Number(fs.readFileSync(`${out}.rc`, 'utf8').trim()), out: fs.readFileSync(out, 'utf8') };
  }

  // ---- state readers ----
  function walkHash(h, dir) {
    if (!fs.existsSync(dir)) { h.update(`(none ${path.basename(dir)})`); return; }
    for (const n of fs.readdirSync(dir).sort()) {
      const p = path.join(dir, n); const st = fs.lstatSync(p);
      if (st.isDirectory()) { h.update(`D${n}\n`); walkHash(h, p); } else h.update(`F${n}\n${fs.readFileSync(p)}`);
    }
  }
  const dirHash = (d) => { const h = crypto.createHash('sha256'); walkHash(h, d); return h.digest('hex'); };
  const fileHash = (f) => (fs.existsSync(f) ? sha256(fs.readFileSync(f)) : '(none)');
  const xprovHome = () => path.join(process.env.HOME, '.a1-xprov');
  const phaseDir = (p, dir) => path.join(dir || repo, '.a1', 'phases', p);
  const markers = () => lib('xprov-request-store.cjs').list(repo).filter((e) => e.marker !== null);
  const indexRows = (p) => { const f = path.join(phaseDir(p), 'xreview', 'index.json'); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : []; };
  const ownerLines = () => { const f = path.join(stateDir, 'owner-audit.jsonl'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []; };
  const chainFile = () => path.join(xprovHome(), 'consent-audit.jsonl');
  const chainCount = () => { try { return fs.readFileSync(chainFile(), 'utf8').split('\n').filter(Boolean).length; } catch (_e) { return 0; } };
  const ownerNames = () => (fs.existsSync(stateDir) ? fs.readdirSync(stateDir).sort() : []);
  const qFile = (qid) => path.join(stateDir, `q-${qid}.json`);
  const qRec = (qid) => JSON.parse(fs.readFileSync(qFile(qid), 'utf8'));
  const qState = (qid) => qRec(qid).state;
  const editQ = (qid, fn) => { const f = qFile(qid); const cur = JSON.parse(fs.readFileSync(f, 'utf8')); fs.writeFileSync(f, `${JSON.stringify(fn(cur))}\n`, { mode: 0o600 }); };
  const aFile = (qid) => path.join(stateDir, `a-${qid}.json`);
  const editA = (qid, fn) => { const f = aFile(qid); const cur = JSON.parse(fs.readFileSync(f, 'utf8')); fs.writeFileSync(f, `${JSON.stringify(fn(cur))}\n`, { mode: 0o600 }); };

  // ---- the stores the Oskar route must never touch (FR-005, FR-017) ----
  const PROTECTED_FILES = ['permits.json', 'permit-denials.json', 'waivers.json', 'consent.json', 'consent-asked.json'];
  /** { name: sha256 } of the permit, denial, waiver, consent evidence and consent-asked stores, the dialog marker dir, and `.a1/xprov.json` of the fixture repo. */
  function protectedHashes(dir, home) {
    const out = {}; const h = home || xprovHome();
    for (const f of PROTECTED_FILES) out[f] = fileHash(path.join(h, f));
    out['consent-markers/'] = dirHash(path.join(h, 'consent-markers'));
    out['.a1/xprov.json'] = fileHash(path.join(dir || repo, '.a1', 'xprov.json'));
    return out;
  }
  /** What the claim may change: chain audit, request markers, index rows, owner state. A snapshot of everything else in the xprov home. */
  const snap = () => ({ x: dirHash(xprovHome()), chain: chainCount(), markers: markers().length });

  // ---- scenario building blocks ----
  let seq = 0;
  function newPhase(dir, plan) {
    seq += 1; const name = `p58-${process.pid.toString(36)}-${seq}`; const d = phaseDir(name, dir);   // the name is unique per process: mutant arms run single cases on the shared fixture repo
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'PLAN.md'), plan || `# Plan: scenario ${seq}\n\n## Goal\nA large architecture decision number ${seq}.\n\n## Tasks\n1. Do ${seq}.\n`);
    return name;
  }
  const askArgs = (phase, o) => ['xprov', 'consent', 'oskar-ask', '--phase', phase, ...(o && o.doc ? ['--doc', o.doc] : []), ...(o && o.size === null ? [] : ['--spec-size', (o && o.size) || 'L']), '--session', 's-58'];
  function ask(phase, o) { const r = cli(askArgs(phase, o), { A1_OWNER_NOW: T_ASK, ...(o && o.env) }, o && o.cwd); assert.strictEqual(r.rc, 0, `ask: ${r.out} ${r.err}`); return r.json.qid; }
  function answer(qid, o) {
    const x = o || {}; const rec = qRec(qid); const choice = x.choice || rec.options[1];
    return inPane(['answer', qid, '--choice', choice, '--source', x.source || `delegation:${REC_REL}`, '--reason', x.reason || 'a large architecture decision, so the check is worth it'], x.env);
  }
  function transcript(qid, from, tpl) {
    const f = path.join(scratch('tr'), 'transcript.jsonl'); const s = fs.readFileSync(path.join(fake, 'oskar', 'transcripts', tpl || 'top-level-envelope.jsonl.tpl'), 'utf8');
    fs.writeFileSync(f, s.split('@@QID@@').join(qid).split('@@OSKAR@@').join(from || OSKAR), { mode: 0o600 }); return f;
  }
  function claimArgs(phase, qid, tr, o) { return ['xprov', 'consent', 'request', '--phase', phase, ...(o && o.doc ? ['--doc', o.doc] : []), '--spec-size', (o && o.size) || 'L', '--via-oskar', qid, ...(tr === null ? [] : ['--transcript', tr])]; }
  /** ask + answer (Yes unless told) + transcript; returns { phase, qid, tr }. */
  function flow(o) {
    const phase = (o && o.phase) || newPhase(o && o.cwd); const qid = ask(phase, o); const a = answer(qid, o);
    assert.strictEqual(a.rc, 0, `answer: ${a.out}`);
    return { phase, qid, tr: transcript(qid, (o && o.from) || OSKAR) };
  }
  const claim = (f, o, extraEnv) => cli(claimArgs(o && o.phase ? o.phase : f.phase, f.qid, o && o.tr !== undefined ? o.tr : f.tr, o), extraEnv, o && o.cwd);
  /** Claims, asserts exit 1 with this reason and that nothing xprov-side was written. Returns { r, lines }. */
  function refusedNothing(f, reason, o, extraEnv) {
    const s0 = snap(); const lines0 = ownerLines().length;
    const r = claim(f, o, extraEnv);
    assert.strictEqual(r.rc, 1, `rc ${r.rc} ${r.out} ${r.err.slice(0, 200)}`); assert.strictEqual(r.json && r.json.reason, reason, r.out);
    assert.strictEqual(r.json.ok, false);
    assert.deepStrictEqual(snap(), s0, 'the claim wrote an xprov artefact');
    return { r, lines: ownerLines().slice(lines0) };
  }

  return { T_ASK, T_CLAIM, OSKAR, REC_REL, root, stateDir, sock, TOOLS, tree, repo, doc, KEY, repoName, VAULT, fake, hubs, recordDir, lib, gitIn, keyOf, scratch, sha256, vaultWith, env, cli, inPane,
    fileHash, dirHash, xprovHome, phaseDir, markers, indexRows, ownerLines, chainFile, chainCount, ownerNames, qFile, qRec, qState, editQ, aFile, editA, protectedHashes, snap,
    newPhase, askArgs, ask, answer, transcript, claimArgs, flow, claim, refusedNothing, sleepMs, shq };
}

module.exports = { init, T_ASK, T_CLAIM, OSKAR, REC_REL };
