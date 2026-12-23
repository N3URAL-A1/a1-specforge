'use strict';
// Shared helpers of the wave-4 verify cases: seed a question, a pin and an answer record the way Oskar's writer
// leaves them, and run `a1-tools owner verify` of the tree copy as a child process with the fake clock.
const { spawnSync, spawn } = require('child_process');
const { path, fs, lib, scene } = require('./test-lib.cjs');
const O = require('./orch-lib.cjs');

const S = lib('owner-store.cjs');
const MIN = 60000;
const T0 = Date.parse('2026-12-09T10:00:00.000Z');
const at = (min) => new Date(T0 + min * MIN).toISOString();
const ROBERT = 'robert:remote-control:2026-12-09T10:04:00Z';
const TOOLS = path.join(process.env.A1_TREE, '_shared/a1-tools.cjs');
const REASONS = ['no_question', 'no_answer_record', 'qid_mismatch', 'question_tampered', 'expired', 'withdrawn', 'already_used', 'not_oskar', 'pin_mismatch', 'peer_mismatch', 'transcript_too_large', 'transcript_malformed', 'bad_source', 'store_unsafe', 'busy'];

const childEnv = (min) => ({ ...process.env, A1_OWNER_NOW: at(min === undefined ? 10 : min) });

/** Runs `owner verify <args>` once. { rc, out (stdout), err (stderr) }. */
function verify(args, min, extraEnv) {
  const r = spawnSync(process.execPath, [TOOLS, 'owner', 'verify', ...args], { encoding: 'utf8', env: { ...childEnv(min), ...(extraEnv || {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
  return { rc: r.status, out: r.stdout || '', err: r.stderr || '' };
}

/** Starts `owner verify` without waiting; resolves { rc, out } when it exits. */
function verifyAsync(args, min) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [TOOLS, 'owner', 'verify', ...args], { env: childEnv(min), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.on('close', (rc) => resolve({ rc, out }));
  });
}

// The pinned pane is a REAL live process (the verify check reads its /proc start time): this test process, alive while its children run.
const PANE_PID = process.pid;
const PANE_START = lib('owner-proctree.cjs').readStartTime(process.pid);
if (!Number.isInteger(PANE_START)) throw new Error('verify-lib: no /proc start time for the test process');
const lineageOf = () => ({ pane_pid: PANE_PID, pane_start: PANE_START, matched_pid: 102, cli_pid: 103, uid: process.geteuid() });

/** A fresh sandbox state dir holding an open question, the Oskar pin and a matching answer record. */
function seed(label, over) {
  const o = over || {};
  const sc = scene(label);
  const work = path.dirname(sc.dir);
  const vault = O.mkVault(work);
  const q = O.mkQuestion(o.question);
  if (o.pin !== false) S.writePin({ version: 1, oskar_id: o.pinId || 'oskar-9', pinned: at(1), pane_pid: PANE_PID, pane_start: PANE_START, lineage: lineageOf(), ...(o.pinOver || {}) });
  const answer = {
    version: 1, qid: q.qid, question_sha256: q.question_sha256, choice: 'no', source: ROBERT, vault_root: vault.root,
    oskar_id: 'oskar-9', lineage: lineageOf(), answered: at(5), ...(o.answer || {}),
  };
  if (o.answer === null) { /* no answer record */ } else {
    const w = S.writeAnswer(answer);
    if (!w.ok) throw new Error(`seed answer: ${w.reason}`);
  }
  return { ...sc, work, vault, q, answer };
}

const qPath = (dir, qid) => path.join(dir, `q-${qid}.json`);
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
/** Replaces a stored record file in place with an edited copy (keeps mode 0600): what an attacker on the file would do. */
function editRecord(file, patch) {
  const next = { ...readJson(file), ...patch };
  fs.writeFileSync(file, `${JSON.stringify(next)}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

module.exports = { PANE_PID, PANE_START, S, at, MIN, T0, ROBERT, REASONS, TOOLS, verify, verifyAsync, seed, qPath, readJson, editRecord, lineageOf, O, childEnv };
