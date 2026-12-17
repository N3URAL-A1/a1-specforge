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

module.exports = { ROOT, TOOLS, newRepo, git, cli, readLog, assert, t, summary };
