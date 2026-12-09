'use strict';
// Shared helpers of the wave-3 owner tests (answer, pin): run the owner CLI of the tree copy as a child of the pane
// process of the private fake orchestrator (inside Oskar's tree), or from this test process (outside it).
// Needs A1_OWNER_TMUX_SOCKET (cases/*.sh start the fake orchestrator through lib/fake-orchestrator.sh).
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');
const { path, fs, mkWork, lib } = require('./test-lib.cjs');

const SOCK = process.env.A1_OWNER_TMUX_SOCKET;
// An EMPTY socket variable would make `tmux -S ''` reach a default server: refuse to load. An unset one is fine for the cases
// that never use tmux (verify-lib loads this file); tmux() itself refuses then.
if (SOCK === '') throw new Error('orch-lib: A1_OWNER_TMUX_SOCKET is empty; the fake orchestrator (lib/fake-orchestrator.sh) sets it');
const TOOLS = path.join(process.env.A1_TREE, '_shared/a1-tools.cjs');
const ENV_KEYS = ['A1_FX_ROOT', 'HOME', 'TMPDIR', 'A1_OWNER_STATE_DIR', 'A1_OWNER_TMUX_SOCKET', 'A1_VAULT_ROOT', 'A1_OWNER_NOW'];
const WAIT_TRIES = 150;
// The question is created at QUESTION_CREATED; vault files that are valid sources are dated shortly after it (utimes, never the real clock).
const QUESTION_CREATED = '2026-12-09T10:00:00.000Z';
const VAULT_FILE_TIME = new Date('2026-12-09T10:02:00.000Z');
const VAULT_RECORD_REL = 'record/2026-12-09-decision.md';
const WAIT_STEP_MS = 100;

const tmux = (...a) => (SOCK ? execFileSync('tmux', ['-S', SOCK, '-f', '/dev/null', ...a], { env: { PATH: process.env.PATH }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) : (() => { throw new Error('orch-lib: no A1_OWNER_TMUX_SOCKET; start the fake orchestrator first'); })());
const sh = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
function sleepMs(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

// A fixed fake clock inside the question's 24 h window (mkQuestion creates at 10:00): a test must not depend on the date it runs.
const DEFAULT_NOW = '2026-12-09T10:05:00.000Z';

function ownerEnv(extra) {
  const e = { A1_OWNER_NOW: DEFAULT_NOW };
  for (const k of ENV_KEYS) if (process.env[k] !== undefined) e[k] = process.env[k];
  return { ...e, ...(extra || {}) };
}

/** Runs each argv list as `a1-tools owner ...` as a child of the pane process; returns [{ rc, out }] in order. */
function inPane(work, argvs, extraEnv) {
  const env = ownerEnv(extraEnv);
  const envWords = Object.keys(env).map((k) => `${k}=${sh(env[k])}`).join(' ');
  const done = path.join(work, 'pane-done');
  try { fs.unlinkSync(done); } catch (_e) { /* first call in this work dir */ }   // a second call must not see the first call's marker
  const lines = ['#!/usr/bin/env bash'];
  argvs.forEach((argv, i) => {
    const o = path.join(work, `pane-${i}.out`);
    lines.push(`env ${envWords} node ${sh(TOOLS)} owner ${argv.map(sh).join(' ')} > ${sh(o)} 2>&1; echo $? > ${sh(`${o}.rc`)}`);
  });
  lines.push(`: > ${sh(done)}`, 'read -t 60 _x', '');
  const script = path.join(work, 'pane.sh');
  fs.writeFileSync(script, lines.join('\n'), { mode: 0o700 });
  tmux('respawn-pane', '-k', '-t', '=orchestrator:0.0', `bash ${script}`);
  for (let i = 0; i < WAIT_TRIES && !fs.existsSync(done); i++) sleepMs(WAIT_STEP_MS);
  if (!fs.existsSync(done)) throw new Error('the pane script did not finish');
  return argvs.map((_a, i) => {
    const o = path.join(work, `pane-${i}.out`);
    return { rc: Number(fs.readFileSync(`${o}.rc`, 'utf8').trim()), out: fs.readFileSync(o, 'utf8') };
  });
}

/** Runs one `a1-tools owner ...` from this process (outside the pane tree). */
function outside(argv, extraEnv) {
  const r = spawnSync(process.execPath, [TOOLS, 'owner', ...argv], { encoding: 'utf8', env: { PATH: process.env.PATH, ...ownerEnv(extraEnv) } });
  return { rc: r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}

/** Writes an open question record into the current state dir (A1_OWNER_STATE_DIR) and returns it. */
function mkQuestion(over) {
  const T = lib('owner-text.cjs');
  const S = lib('owner-store.cjs');
  const base = { question: 'Proceed with the rollout?', options: ['yes', 'no', 'later'], recommended: 'yes' };
  const q = { ...base, ...(over || {}) };
  const rec = {
    version: 1, qid: S.newQid(), session_id: 's-1', repo: 'r', class: 'normal', question: q.question, options: q.options,
    recommended: q.recommended, question_sha256: T.sha256Question(q), created: '2026-12-09T10:00:00.000Z',
    expires: '2026-12-10T10:00:00.000Z', state: q.state || 'open',
  };
  const w = S.writeQuestion(rec);
  if (!w.ok) throw new Error(`mkQuestion: ${w.reason}`);
  noteInVault(rec.qid);
  return rec;
}

/** Oskar's decision record names the question it answers: appends the qid to the default vault record (when a vault is set up). */
function noteInVault(qid) {
  const root = process.env.A1_VAULT_ROOT;
  if (!root) return;
  const file = path.join(root, VAULT_RECORD_REL);
  if (!fs.existsSync(file)) return;
  fs.appendFileSync(file, `answers ${qid}\n`);
  fs.utimesSync(file, VAULT_FILE_TIME, VAULT_FILE_TIME);
}

/** Writes a further vault file (text, mtime) and returns its path. */
function vaultFile(root, rel, text, mtime) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  fs.utimesSync(file, mtime || VAULT_FILE_TIME, mtime || VAULT_FILE_TIME);
  return file;
}

/** A vault dir below the sandbox with one record file; sets A1_VAULT_ROOT. Returns { root, record, outside }. */
function mkVault(work) {
  const root = path.join(work, 'vault');
  fs.mkdirSync(path.join(root, 'record'), { recursive: true });
  const record = path.join(root, 'record', '2026-12-09-decision.md');
  fs.writeFileSync(record, '# decision\n');
  fs.utimesSync(record, VAULT_FILE_TIME, VAULT_FILE_TIME);
  const elsewhere = path.join(work, 'not-vault.md');
  fs.writeFileSync(elsewhere, 'x\n');
  process.env.A1_VAULT_ROOT = root;
  return { root, record, outside: elsewhere };
}

const fileList = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
const auditLines = (dir) => {
  const f = path.join(dir, 'owner-audit.jsonl');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter((l) => l).map((l) => JSON.parse(l)) : [];
};
const cleanup = () => { try { tmux('kill-server'); } catch (_e) { /* already gone */ } };

module.exports = { QUESTION_CREATED, VAULT_FILE_TIME, vaultFile, ownerEnvForTest: ownerEnv, tmux, SOCK, TOOLS, inPane, outside, mkQuestion, mkVault, fileList, auditLines, cleanup, crypto, mkWork };
