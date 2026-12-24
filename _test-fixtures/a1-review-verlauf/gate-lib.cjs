'use strict';
// Helper (not a check file) of the a1-review-verlauf suite, lane gate: a throwaway git repo, the real CLI facade,
// the gate-log reader and the PASS / FAIL line printer. Scratch dirs come from mkWork (safe-tmp.cjs, removed at exit).

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { mkWork } = require('../lib/safe-tmp.cjs');

const ROOT = path.join(__dirname, '..', '..');
const TOOLS = path.join(ROOT, '_shared', 'a1-tools.cjs');
const CLI_TIMEOUT_MS = 60000;
const GIT_ID = ['-c', 'user.name=fx', '-c', 'user.email=fx@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null'];

// Never the orchestrator route in this suite: a --dialog-unverified call must not depend on the host it runs on.
process.env.A1_HOST_ID = 'fixture-host';

let pass = 0;
let fail = 0;

function homeOf(repo) { return path.join(path.dirname(repo), 'home'); }

function git(repo, args) {
  const r = spawnSync('git', ['-C', repo, ...GIT_ID, ...args], { encoding: 'utf8', env: { ...process.env, HOME: homeOf(repo) } });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}

/** A fresh repo with one commit, below its own scratch dir (HOME of every child is <scratch>/home). */
function newRepo(label) {
  const dir = mkWork(label);
  fs.mkdirSync(path.join(dir, 'home'));
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  if (git(repo, ['init', '-q', '-b', 'main']).code !== 0) git(repo, ['init', '-q']);
  git(repo, ['commit', '-q', '--allow-empty', '-m', 'base']);
  return repo;
}

/** One CLI call through the real facade (gate-log hook, --phase strip, exit-time line). */
function cli(repo, args, env) {
  const r = spawnSync(process.execPath, [TOOLS, ...args], {
    cwd: repo, encoding: 'utf8', timeout: CLI_TIMEOUT_MS, env: { ...process.env, HOME: homeOf(repo), ...(env || {}) },
  });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}

/** Parsed lines of <repo>/.a1/phases/<scope>/gate-log.jsonl ([] when absent). */
function readLog(repo, scope) {
  const file = path.join(repo, '.a1', 'phases', scope, 'gate-log.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l));
}

function head(repo) { return git(repo, ['rev-parse', 'HEAD']).out.trim(); }

/** A new empty commit; returns the new HEAD (every --findings round needs a head of its own). */
function commit(repo) {
  git(repo, ['commit', '-q', '--allow-empty', '-m', `c${head(repo).slice(0, 8)}`]);
  return head(repo);
}

function entryOf(e, i) {
  return { title: `T${i}`, file: 'a.cjs', line: i + 1, detail: 'd', ...e };
}

/**
 * <repo>/.a1-review/findings.json (schema 2) for the repo HEAD: spec = {blocker, major, minor} lists of entry fields
 * (source defaults to reinhard; keys of the spec override the file head with `head`).
 */
function writeFindings(repo, spec) {
  const dir = path.join(repo, '.a1-review');
  fs.mkdirSync(dir, { recursive: true });
  const list = (k) => (spec[k] || []).map((e, i) => entryOf({ source: 'reinhard', ...e }, i));
  const doc = { schema_version: 2, head_sha: spec.head || head(repo), summary: 's', blocker: list('blocker'), major: list('major'), minor: list('minor'), source_counts: {}, merged_count: 0 };
  const file = path.join(dir, 'findings.json');
  fs.writeFileSync(file, spec.raw !== undefined ? spec.raw : JSON.stringify(doc));
  return file;
}

/** One reviewer block file below .a1-review for `pr findings` (blocks: {blocker, major, minor} of entries). */
function writeBlock(repo, name, block) {
  const dir = path.join(repo, '.a1-review');
  fs.mkdirSync(dir, { recursive: true });
  const list = (k) => (block[k] || []).map((e, i) => entryOf(e, i));
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify({ summary: 's', blocker: list('blocker'), major: list('major'), minor: list('minor') }));
  return file;
}

// A seeded line carries a fixed ts: from ROUND_PROOF_REQUIRED_FROM on, an unproven line no longer counts, so the clock of
// the host must not decide what a fixture means.
const PRE_CUTOFF_TS = '2026-12-01T00:00:00.000Z';

/** A decision line without round_proof, as an a1-tools copy from before the proof writes it (real gate-log writer). */
function unprovenDecision(repo, scope, kind, decision, ts = PRE_CUTOFF_TS) {
  const gateLog = require(path.join(ROOT, '_shared', 'lib', 'gate-log.cjs'));
  const ctx = gateLog.gitContext(repo);
  gateLog.appendGateLine({
    root: ctx.root, commonDir: ctx.commonDir, scope, gateId: 'review-round-limit', verdict: 'pass', exitCode: 0, headSha: head(repo), ts,
    extra: { round_kind: kind, round_decision: decision },
  });
}

/**
 * Appends one counts-only round line as the CLI wrote it before the findings form. The CLI refuses to start such a chain
 * today, so a legacy chain is seeded here (real gate-log writer, same chain and keys).
 */
function legacyRound(repo, scope, kind, blockers, majors, ts = PRE_CUTOFF_TS) {
  const gateLog = require(path.join(ROOT, '_shared', 'lib', 'gate-log.cjs'));
  const ctx = gateLog.gitContext(repo);
  gateLog.appendGateLine({
    root: ctx.root, commonDir: ctx.commonDir, scope, gateId: 'review-round-limit', verdict: 'pass', exitCode: 0, headSha: head(repo), ts,
    extra: { round_kind: kind, round_blockers: blockers, round_majors: majors },
  });
}

function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

function t(label, fn) {
  try {
    fn();
    pass += 1;
    console.log(`PASS  ${label}`);
  } catch (e) {
    fail += 1;
    console.log(`FAIL  ${label}: ${String(e && e.message).split('\n')[0].slice(0, 300)}`);
  }
}

function summary() {
  process.exitCode = fail === 0 ? 0 : 1;
  return { pass, fail };
}

module.exports = { ROOT, TOOLS, newRepo, git, head, commit, cli, readLog, writeFindings, writeBlock, legacyRound, unprovenDecision, assert, t, summary };
