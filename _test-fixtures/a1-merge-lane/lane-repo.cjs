'use strict';
// Helper (not a check file) of the a1-merge-lane suite, Wave 3 (`pr lane`, redesign A): throwaway "main clone" repos whose commits are built at run
// time from a list of index changes, so every hostile path (newline, non-UTF-8 byte, backslash, case variant) is made with a Buffer inside the
// scratch repo and never appears as a file name in this tree. Also the gh stub (answers `pr view` and `api repos/*/branches/*`, records argv, cwd and
// environment of every call), a logging git shim, and the CLI runner that takes the facade path as a parameter (a scratch copy of the tree is run
// the same way as the real one). The live base tip of the stub is `refs/heads/main` of the repo.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { mkWork } = require('../lib/safe-tmp.cjs');
const { newRepo, git, TOOLS } = require('./lane-lib.cjs');

const ZERO_SHA = '0'.repeat(40);
const PR_NUMBER = '7';
const BASE_NAME = 'main';
const REPO_NAME = 'N3URAL-A1/a1-specforge';
const FILE_MODE = '100644';
const GIT_TIMEOUT_MS = 60000;
const CLI_TIMEOUT_MS = 90000;
const GIT_BUFFER_BYTES = 64 * 1024 * 1024;
// the projection `pr lane` asks gh for (a copy, not an import: the test must fail when the code's expression changes)
const COMPARE_JQ = '{files: [.files[] | {filename, status} + (if has("previous_filename") then {previous_filename} else {} end)]}';
let counter = 0;

function homeOf(repo) { return path.join(path.dirname(repo), 'home'); }

/** One raw git call with stdin bytes and extra env; returns { code, out (Buffer), err (string) }. */
function rawGit(repo, args, input, env) {
  const r = spawnSync('git', ['-C', repo, '-c', 'user.name=fx', '-c', 'user.email=fx@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    input, env: { ...process.env, HOME: homeOf(repo), ...(env || {}) }, timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_BUFFER_BYTES,
  });
  return { code: r.status, out: r.stdout || Buffer.alloc(0), err: String(r.stderr || '') };
}

function must(r, what) {
  if (r.code !== 0) throw new Error(`${what} failed: ${r.err.slice(0, 200)}`);
  return r.out.toString('latin1').trim();
}

/** Writes a blob; returns its sha. */
function blob(repo, content) {
  return must(rawGit(repo, ['hash-object', '-w', '--stdin'], Buffer.from(content)), 'hash-object');
}

/**
 * A commit on `parent` ('' for a root commit) with the index changes applied. Each change: { path: string|Buffer, content?, mode?, sha? }
 * (a change with `remove: true` deletes the path). Returns { commit, tree }.
 */
function commitState(repo, parent, changes) {
  counter += 1;
  const env = { GIT_INDEX_FILE: path.join(path.dirname(repo), `idx-${counter}`) };
  must(rawGit(repo, parent === '' ? ['read-tree', '--empty'] : ['read-tree', parent], undefined, env), 'read-tree');
  const lines = changes.map((c) => {
    const p = Buffer.isBuffer(c.path) ? c.path : Buffer.from(c.path);
    const head = c.remove ? `0 ${ZERO_SHA}\t` : `${c.mode || FILE_MODE} ${c.sha || blob(repo, c.content === undefined ? `body ${counter}\n` : c.content)}\t`;
    return Buffer.concat([Buffer.from(head), p, Buffer.from([0])]);
  });
  must(rawGit(repo, ['update-index', '-z', '--index-info'], Buffer.concat(lines), env), 'update-index');
  const tree = must(rawGit(repo, ['write-tree'], undefined, env), 'write-tree');
  const args = ['commit-tree', tree, '-m', `c${counter}`, ...(parent === '' ? [] : ['-p', parent])];
  return { commit: must(rawGit(repo, args), 'commit-tree'), tree };
}

function setRef(repo, ref, sha) { must(rawGit(repo, ['update-ref', ref, sha]), `update-ref ${ref}`); }

/** The baseline every case builds on: one repo (the "main clone"), the base commit under refs/heads/main. */
function baseRepo(label, files) {
  const repo = newRepo(label);
  const base = commitState(repo, '', files);
  setRef(repo, `refs/heads/${BASE_NAME}`, base.commit);
  return { repo, base: base.commit };
}

/** The live base tip: refs/heads/main of the repo ('' when absent). */
function liveTip(repo) {
  const r = rawGit(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${BASE_NAME}^{commit}`]);
  return r.code === 0 ? r.out.toString('latin1').trim() : '';
}

/** The answer of `gh pr view` the classifier reads; `extra` adds fields a real gh would not send for this call (a forged PR text). */
function viewAnswer(headOid, extra, baseOid, baseName) {
  return JSON.stringify({ baseRefName: baseName === undefined ? BASE_NAME : baseName, baseRefOid: baseOid, headRefOid: headOid, ...(extra || {}) });
}

/** The answer of `gh api repos/<r>/branches/<b>`. */
function branchAnswer(sha) { return JSON.stringify({ name: BASE_NAME, commit: { sha, commit: { message: 'x' } }, protected: true }); }

const STATUS_NAMES = { A: 'added', M: 'modified', D: 'removed' };

/** What GitHub's three-dot compare lists for live...head: the diff of the merge base against the head (real git, no renames). */
function compareAnswer(repo, live, head) {
  const mb = rawGit(repo, ['merge-base', live, head]);
  if (mb.code !== 0) return '{}';
  const raw = rawGit(repo, ['diff-tree', '-r', '-z', '--raw', '--no-renames', '--no-abbrev', mb.out.toString('latin1').trim(), head]).out;
  const entries = require('../../_shared/lib/pr-lane-diff.cjs').parseRawDiff(raw) || [];
  return JSON.stringify({ status: 'ahead', files: entries.map((e) => ({ filename: e.paths[0].toString('utf8'), status: STATUS_NAMES[e.status] || 'changed' })) });
}

/** A gh stub: answers = { pr, branch } each { out, err, rc }. Records argv (calls), cwd (pwds) and environment (env) of every call. */
function ghStub(repo, label, answers) {
  const dir = path.join(path.dirname(repo), `gh-${label}`);
  fs.mkdirSync(dir);
  const script = [
    '#!/bin/bash',
    `d='${dir}'`,
    'printf \'%s\\n\' "$*" >> "$d/calls.log"',
    'printf \'%s\\n\' "$PWD" >> "$d/pwd.log"',
    'env | sort >> "$d/env.log"',
    'answer() { [ -f "$d/$1.err" ] && cat "$d/$1.err" >&2; [ -f "$d/$1.out" ] && cat "$d/$1.out"; exit "$(cat "$d/$1.rc")"; }',
    'case "$1:$2" in',
    '  pr:view) answer pr ;;',
    '  api:repos/*/compare/*) answer compare ;;',
    '  api:repos/*) answer branch ;;',
    'esac',
    'echo "unexpected gh call: $*" >&2',
    'exit 97',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'gh'), script, { mode: 0o755 });
  for (const name of ['pr', 'branch', 'compare']) {
    const a = (answers || {})[name] || {};
    if (a.out !== undefined) fs.writeFileSync(path.join(dir, `${name}.out`), a.out);
    if (a.err !== undefined) fs.writeFileSync(path.join(dir, `${name}.err`), a.err);
    fs.writeFileSync(path.join(dir, `${name}.rc`), String(a.rc === undefined ? 0 : a.rc));
  }
  const lines = (f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter((l) => l !== '') : []);
  return { bin: path.join(dir, 'gh'), calls: () => lines('calls.log'), pwds: () => lines('pwd.log'), env: () => lines('env.log') };
}

/**
 * A git shim in a fresh dir (put it first in PATH): logs argv, cwd and GIT_* / HOME of every call to `log`, answers 129 (git's usage error) for
 * `failVerbs` (a verb as a word of the call) and for `--attr-source` when `noAttr`, else runs the real git.
 */
function gitShim(label, opts) {
  const o = opts || {};
  const dir = mkWork(label);
  const log = path.join(dir, 'git.log');
  const real = (process.env.PATH || '').split(':').map((d) => path.join(d, 'git')).find((p) => fs.existsSync(p));
  const guards = (o.failVerbs || []).map((v) => `case " $* " in *" ${v} "*) exit 129;; esac`);
  if (o.noAttr) guards.push('case " $* " in *"--attr-source"*) exit 129;; esac');
  const body = [
    '#!/bin/bash',
    `{ printf 'ARGV'; for a in "$@"; do printf ' [%s]' "$a"; done; printf '\\n'; printf 'PWD %s\\n' "$PWD"; env | sort | grep -E '^(GIT_|HOME=)' | sed 's/^/ENV /'; } >> '${log}'`,
    ...guards,
    `exec '${real}' "$@"`,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'git'), body, { mode: 0o755 });
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('ARGV').slice(1) : []);
  return { dir, path: `${dir}:${process.env.PATH}`, calls };
}

/** The tokens of the first line of a shim log entry, and its git verb (the first word that is not an option). */
function tokensOf(call) { return call.split('\n')[0].split(' [').slice(1).map((s) => s.replace(/\]$/, '')); }
function verbOf(call) {
  const toks = tokensOf(call);
  let i = 0;
  while (i < toks.length && toks[i].startsWith('-')) i += toks[i] === '-c' ? 2 : 1;
  return toks[i];
}

/**
 * Runs `pr lane` with the facade at `tools` (default: the real one) for the repo (also the clone dir), head `head`; the stub answers `pr view`
 * (default: base = the live tip, head) and the branch API (default: the live tip). opts: view / branch ({out, rc}), live, baseOid, args, env,
 * tools. Returns { res: {code,out,err}, gh }. The process cwd is never the repo.
 */
function runLane(repo, head, label, opts) {
  const o = opts || {};
  counter += 1;
  const live = o.live || liveTip(repo);
  const stub = ghStub(repo, `${label}-${counter}`, {
    pr: o.view || { out: viewAnswer(head, undefined, o.baseOid || live) },
    branch: o.branch || { out: branchAnswer(live) },
    compare: o.compare || { out: compareAnswer(repo, live, head) },
  });
  const args = o.args || ['pr', 'lane', '--pr', PR_NUMBER, '--repo', o.repoName || REPO_NAME, '--repo-dir', o.repoDir || repo];
  const elsewhere = path.join(path.dirname(repo), 'elsewhere');
  fs.mkdirSync(elsewhere, { recursive: true });
  const r = spawnSync(process.execPath, [o.tools || TOOLS, ...args], {
    cwd: elsewhere, encoding: 'utf8', timeout: CLI_TIMEOUT_MS, env: { ...process.env, HOME: homeOf(repo), A1_GH_BIN: stub.bin, ...(o.env || {}) },
  });
  return { res: { code: r.status, out: r.stdout || '', err: r.stderr || '' }, gh: stub };
}

/** A scratch dir of its own (no repo) below the suite's root. */
function scratch(label) { return mkWork(label); }

module.exports = {
  fs, path, git, newRepo, blob, commitState, setRef, baseRepo, liveTip, viewAnswer, branchAnswer, compareAnswer, ghStub, gitShim, tokensOf, verbOf, runLane, scratch,
  rawGit, homeOf, PR_NUMBER, BASE_NAME, REPO_NAME, COMPARE_JQ, FILE_MODE, ZERO_SHA,
};
