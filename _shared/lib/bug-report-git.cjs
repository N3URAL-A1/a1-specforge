'use strict';

// bug-report-git: the git calls of the host helper outer-bug-report.cjs (spec 065 FR-027). Every call runs in a NEW environment: the fixed
// host PATH plus the pins of OSBX_GIT_PINS in outer-sandbox.sh (a case compares the two lists); nothing is inherited, so a GIT_DIR or a
// config of the caller cannot redirect it. Only commands that read refs, trees and blobs: no `git status`, no checkout, nothing that runs a
// filter, a hook or a textconv (a blob is read with cat-file).

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { findOnPath } = require('./path-trust.cjs');
const { keyOf, GONE } = require('./bug-report-file.cjs');

/** Same order and text as OSBX_GIT_PINS in outer-sandbox.sh. */
const GIT_PINS = Object.freeze(['GIT_CONFIG_GLOBAL=/dev/null', 'GIT_CONFIG_NOSYSTEM=1', 'GIT_ATTR_NOSYSTEM=1', 'GIT_NO_REPLACE_OBJECTS=1', 'GIT_NO_LAZY_FETCH=1', 'GIT_OPTIONAL_LOCKS=0', 'GIT_TERMINAL_PROMPT=0']);
const GIT_TIMEOUT_MS = 30000;
const GIT_MAX_BUFFER = 2 * 1024 * 1024;
const DEFAULT_BRANCHES = Object.freeze(['origin/main', 'main', 'master']);
const ROADMAP_PATH = 'docs/product/ROADMAP.md';
const REGULAR_FILE_MODES = Object.freeze(['100644', '100755']);

function gitEnv(hostPath) {
  const env = { PATH: hostPath, LC_ALL: 'C' };
  for (const pin of GIT_PINS) env[pin.slice(0, pin.indexOf('='))] = pin.slice(pin.indexOf('=') + 1);
  return env;
}

/** @returns {{status: number|null, out: string}} status null: git could not run, was killed or printed too much */
function runGit(hostPath, repo, args) {
  const bin = findOnPath('git', hostPath);
  if (bin === null) return { status: null, out: '' };
  const argv = ['--no-optional-locks', '-c', 'core.fsmonitor=', '-C', repo, ...args];
  const r = spawnSync(bin, argv, { shell: false, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: gitEnv(hostPath), maxBuffer: GIT_MAX_BUFFER, timeout: GIT_TIMEOUT_MS });
  return { status: r.status, out: r.stdout || '' };
}

/** { keys } of every directory that belongs to the checked repository (all work trees, the git dir, the common dir), or { cause }. */
function repoKeys(hostPath, repo) {
  const rev = runGit(hostPath, repo, ['rev-parse', '--path-format=absolute', '--absolute-git-dir', '--git-common-dir', '--show-toplevel']);
  const pins = rev.out.split('\n').filter((l) => l !== '');
  const list = runGit(hostPath, repo, ['worktree', 'list', '--porcelain', '-z']);
  if (rev.status !== 0 || pins.length !== 3 || list.status !== 0) return { cause: 'git could not list the work trees of the repository (it needs git 2.36 or newer)' };
  const [gitDir, commonDir, workTree] = pins;
  const trees = list.out.split('\0').filter((l) => l.startsWith('worktree ')).map((l) => l.slice('worktree '.length));
  const main = path.basename(commonDir) === '.git' ? [path.dirname(commonDir)] : [];
  const keys = new Set();
  for (const dir of [repo, workTree, gitDir, commonDir, ...main, ...trees]) {
    try { keys.add(keyOf(fs.statSync(dir, { bigint: true }))); } catch (e) {
      if (!GONE.includes(e.code)) return { cause: `work tree ${dir}: ${e.code}` }; // a gone work tree holds nothing
    }
  }
  return { keys };
}

/**
 * The commit the roadmap is read from: --config-ref, else the merge-base of HEAD and the default branch (origin/main, main, master).
 * @returns {{sha: string|null} | {cause: string}} sha null: the repository has no default branch to compare with
 */
function baseCommit(hostPath, repo, configRef) {
  if (configRef !== undefined) {
    const r = runGit(hostPath, repo, ['rev-parse', '--verify', '--quiet', `${configRef}^{commit}`]);
    return r.status === 0 && r.out.trim() !== '' ? { sha: r.out.trim() } : { cause: 'config_ref does not resolve to a commit' };
  }
  for (const name of DEFAULT_BRANCHES) {
    const tip = runGit(hostPath, repo, ['rev-parse', '--verify', '--quiet', `${name}^{commit}`]);
    if (tip.status === 1) continue; // quiet: this branch does not exist
    if (tip.status !== 0) return { cause: `git could not read ${name}` };
    const mb = runGit(hostPath, repo, ['merge-base', tip.out.trim(), 'HEAD']);
    return mb.status === 0 && mb.out.trim() !== '' ? { sha: mb.out.trim() } : { cause: `git found no merge-base of HEAD and ${name}` };
  }
  return { sha: null };
}

/**
 * The ROADMAP.md text AS COMMITTED at `sha`. Absent at that commit: { text: null }. Present but git cannot read it: { cause } (not "absent").
 * @returns {{text: string|null} | {cause: string}}
 */
function roadmapAt(hostPath, repo, sha) {
  const tree = runGit(hostPath, repo, ['ls-tree', '-z', '--full-tree', sha, '--', ROADMAP_PATH]);
  if (tree.status !== 0) return { cause: 'git could not list the roadmap' };
  if (tree.out === '') return { text: null };
  if (!REGULAR_FILE_MODES.includes(tree.out.split(' ')[0])) return { cause: 'the roadmap at the base is not a regular file' };
  const blob = runGit(hostPath, repo, ['cat-file', 'blob', `${sha}:${ROADMAP_PATH}`]);
  return blob.status === 0 ? { text: blob.out } : { cause: 'git could not read the roadmap' };
}

module.exports = { GIT_PINS, gitEnv, repoKeys, baseCommit, roadmapAt };
