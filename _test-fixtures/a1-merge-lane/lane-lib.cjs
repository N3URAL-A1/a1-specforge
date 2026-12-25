'use strict';
// Helper (not a check file) of the a1-merge-lane suite (spec 059, roadmap 066): a throwaway git repo, the real CLI facade,
// a stub `gh` injected through A1_GH_BIN that records every call, and the PASS / FAIL line printer.
// Scratch dirs come from mkWork (safe-tmp.cjs, removed at exit); nothing is written outside them.

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');
const { mkWork } = require('../lib/safe-tmp.cjs');

const ROOT = path.join(__dirname, '..', '..');
const TOOLS = path.join(ROOT, '_shared', 'a1-tools.cjs');
const CLI_TIMEOUT_MS = 60000;
const GIT_ID = ['-c', 'user.name=fx', '-c', 'user.email=fx@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null'];
const NO_OUTPUT_RC = 0;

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

/** One CLI call through the real facade. env entries override the child's environment. */
function cli(repo, args, env) {
  const r = spawnSync(process.execPath, [TOOLS, ...args], {
    cwd: repo, encoding: 'utf8', timeout: CLI_TIMEOUT_MS, env: { ...process.env, HOME: homeOf(repo), ...(env || {}) },
  });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}

const STUB_SCRIPT = [
  '#!/bin/bash',
  'd="$(cd "$(dirname "$0")" && pwd)"',
  'printf \'%s\\n\' "$*" >> "$d/calls.log"',
  'answer() { # <name>: stdout from <name>.out, stderr from <name>.err (when present), exit code from <name>.rc',
  '  [ -f "$d/$1.err" ] && cat "$d/$1.err" >&2',
  '  [ -f "$d/$1.out" ] && cat "$d/$1.out"',
  '  exit "$(cat "$d/$1.rc")"',
  '}',
  'case "$1:$2" in',
  '  pr:view) answer view ;;',
  '  repo:view) answer repo ;;',
  '  api:-X) answer del ;;',
  '  api:*) # read of the ref tip: the first read answers ref1, every later read ref2 (a ref that disappears after the delete)',
  '    n="$(grep -c "^api repos" "$d/calls.log")"',
  '    if [ "$n" -le 1 ]; then answer ref1; else answer ref2; fi ;;',
  'esac',
  'echo "unexpected gh call: $*" >&2',
  'exit 97',
  '',
].join('\n');

/**
 * A stub gh in <dir>/gh-<label>: answers = { view, repo, del } each { out, err, rc } (strings; rc a number, default 0).
 * An answer with `out` undefined prints nothing (the silent empty output of a real gh failure).
 * Returns { bin, calls(), deleteCalls() }; every argv line lands in calls.log.
 */
function stubGh(repo, label, answers) {
  const dir = path.join(path.dirname(repo), `gh-${label}`);
  fs.mkdirSync(dir);
  const bin = path.join(dir, 'gh');
  fs.writeFileSync(bin, STUB_SCRIPT, { mode: 0o755 });
  const table = { ...(answers || {}) };
  if (table.ref2 === undefined) table.ref2 = table.ref1;
  for (const name of ['view', 'repo', 'del', 'ref1', 'ref2']) {
    const a = table[name] || {};
    if (a.out !== undefined) fs.writeFileSync(path.join(dir, `${name}.out`), a.out);
    if (a.err !== undefined) fs.writeFileSync(path.join(dir, `${name}.err`), a.err);
    fs.writeFileSync(path.join(dir, `${name}.rc`), String(a.rc === undefined ? NO_OUTPUT_RC : a.rc));
  }
  const log = path.join(dir, 'calls.log');
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter((l) => l !== '') : []);
  return { bin, calls, deleteCalls: () => calls().filter((l) => /\bDELETE\b/i.test(l)) };
}

/** Run one case: the callback throws (assert) to fail. */
function t(label, fn) {
  try {
    fn();
    pass += 1;
    console.log(`PASS  ${label}`);
  } catch (e) {
    fail += 1;
    const msg = String((e && e.message) || e).split('\n').slice(0, 4).join(' | ');
    console.log(`FAIL  ${label}  ${msg}`);
  }
}

function summary(name) {
  console.log(`${name}: ${pass} passed, ${fail} failed`);
  process.exitCode = fail === 0 ? 0 : 1;
}

/** The first line of stdout parsed as JSON; throws with the raw text when it is not exactly one JSON line. */
function oneJsonLine(text) {
  const lines = text.split('\n').filter((l) => l !== '');
  assert.strictEqual(lines.length, 1, `expected one stdout line, got ${lines.length}: ${text.slice(0, 200)}`);
  return JSON.parse(lines[0]);
}

const REAL_GIT = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
const SHIM_SEP = '\u001f';
const SHIM_SCRIPT = [
  '#!/bin/bash',
  'd="$(cd "$(dirname "$0")" && pwd)"',
  'printf \'%s\\x1f\' "$(pwd -P)" "$@" >> "$d/git.log"; printf \'\\n\' >> "$d/git.log"',
  'case "$1:$2" in',
  '  remote:get-url) if [[ " $* " == *" --all "* ]]; then cat "$d/pushurl"; else head -n1 "$d/pushurl"; fi; exit "$(cat "$d/urlrc")" ;;',
  '  push:*) [ -f "$d/push.err" ] && cat "$d/push.err" >&2; [ -f "$d/push.big" ] && head -c 9437184 /dev/zero | tr "\\0" x >&2; exit "$(cat "$d/push.rc")" ;;',
  'esac',
  `exec ${REAL_GIT} "$@"`,
  '',
].join('\n');

/**
 * A recording git in <scratch>/git-<label> to put in front of PATH (envPath). It answers `remote get-url` with o.url (a string or an array of lines)
 * and `push` with exit o.pushRc (default 0) and stderr o.pushErr (o.pushBig: 9 MiB of stderr, above the output limit); everything else is the real git.
 * calls() holds only `remote` and `push` calls (the facade runs git too); pushes() the push argv arrays; pwds() the working directory of each push.
 */
function gitShim(repo, label, o) {
  const dir = path.join(path.dirname(repo), `git-${label}`);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'git'), SHIM_SCRIPT, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'pushurl'), `${[].concat(o.url).join('\n')}\n`);
  fs.writeFileSync(path.join(dir, 'urlrc'), String(o.urlRc || 0));
  fs.writeFileSync(path.join(dir, 'push.rc'), String(o.pushRc === undefined ? 0 : o.pushRc));
  if (o.pushErr !== undefined) fs.writeFileSync(path.join(dir, 'push.err'), o.pushErr);
  if (o.pushBig) fs.writeFileSync(path.join(dir, 'push.big'), '1');
  const log = path.join(dir, 'git.log');
  const all = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter((l) => l !== '').map((l) => l.split(SHIM_SEP).slice(0, -1)) : []);
  const calls = () => all().filter((c) => c[1] === 'remote' || c[1] === 'push').map((c) => c.slice(1));
  return { dir, envPath: `${dir}${path.delimiter}${process.env.PATH}`, calls, pushes: () => calls().filter((c) => c[0] === 'push'), pwds: () => all().filter((c) => c[1] === 'push').map((c) => c[0]) };
}

module.exports = { ROOT, TOOLS, newRepo, git, cli, stubGh, gitShim, REAL_GIT, t, summary, oneJsonLine, assert };
