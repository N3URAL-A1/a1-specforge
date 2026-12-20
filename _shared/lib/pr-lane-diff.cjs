'use strict';

// Git reads of `pr lane` (spec 059 FR-003, FR-004, threats T1 to T3, roadmap 066, redesign A): the PR work tree is never opened. Everything
// is read from the object store of the trusted main clone, with plumbing only:
//   - `git --no-pager --git-dir=<clone>/.git` (no work tree, cwd `/`), argv is fixed, no shell, never a PR-controlled word on the command line
//     (the revisions are 40-hex object names that came from gh and passed a strict check);
//   - the environment is built from nothing (no inherited GIT_*): GIT_CONFIG_GLOBAL=/dev/null, GIT_CONFIG_NOSYSTEM=1, GIT_ATTR_NOSYSTEM=1,
//     GIT_NO_REPLACE_OBJECTS=1, GIT_NO_LAZY_FETCH=1, GIT_GRAFT_FILE=/dev/null; `-c core.commitGraph=false -c core.multiPackIndex=false
//     -c core.fsmonitor=false`; `--attr-source=<empty tree>` when the installed git knows it (probed once);
//   - nothing is fetched and no ref is written; the clone is never written at all: GIT_OBJECT_DIRECTORY is a per-run scratch directory (below
//     os.tmpdir(), removed in a finally) and the clone's objects are an alternate, so merge-tree's tree objects land in the scratch directory;
//   - one overall deadline for the whole call chain (createDeadline): every call gets the time that is left, never a fresh timeout.
// The diff is what GitHub's squash applies: `merge-tree --write-tree <live base tip> <head>`, then diff-tree of the live tip against the
// resulting tree. A git without `merge-tree --write-tree` (exit 129) falls back to diff-tree of the single merge-base against the head.

const fs = require('fs');
const os = require('os');
const path = require('path');
const rmGuard = require('./rm-guard.cjs');
const { spawnSync } = require('child_process');

const SCRATCH_PREFIX = 'pr-lane-';

const LANE_DEADLINE_MS = 25 * 1000; // 30 s budget of the plan minus a margin for process start and output
const GIT_MAX_BYTES = 8 * 1024 * 1024; // 500 entries of 4 KiB paths stay far below this: an overflow means more than 500 entries
const NEUTRAL_CWD = '/';
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const SHA_RE = /^[0-9a-f]{40}$/;
const META_RE = /^:([0-7]{6}) ([0-7]{6}) ([0-9a-f]{40}) ([0-9a-f]{40}) ([A-Z][0-9]{0,3})$/;
const TWO_PATH_STATUS = new Set(['R', 'C']);
const USAGE_EXIT = 129; // git's exit for an unknown option or command
const NEUTRAL_ARGS = Object.freeze([
  '--no-pager', '-c', 'core.commitGraph=false', '-c', 'core.multiPackIndex=false', '-c', 'core.fsmonitor=false',
]);
const TREE_DIFF_ARGS = Object.freeze(['diff-tree', '-r', '-z', '--raw', '--no-renames', '--no-abbrev']);

/** One deadline for a whole `pr lane` run: `remaining()` is the time left in ms (may be negative). */
function createDeadline(ms) {
  const end = Date.now() + ms;
  return Object.freeze({ remaining: () => end - Date.now() });
}

/** A fresh environment for every git call: a fixed PATH and the neutralised sources, nothing of the caller's. */
function gitEnv(ctx) {
  return {
    GIT_OBJECT_DIRECTORY: ctx.scratch, // every object this run writes (merge-tree) lands here, never in the clone
    GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(ctx.gitDir, 'objects'), // the clone's objects are read through this
    PATH: process.env.PATH || '/usr/bin:/bin',
    LC_ALL: 'C',
    HOME: '/nonexistent',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_ATTR_NOSYSTEM: '1',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_NO_LAZY_FETCH: '1',
    GIT_GRAFT_FILE: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
  };
}

const NONE = Object.freeze({ ok: false, status: -1, overflow: false, stdout: Buffer.alloc(0) });

/** One git call against the clone; ctx = { gitDir, deadline, attr: string[] }. `ok` is false for a spent deadline, a spawn error, a timeout, a signal or a non-zero exit. */
function gitRun(ctx, args) {
  const left = ctx.deadline.remaining();
  if (left <= 0) return NONE;
  const r = spawnSync('git', [`--git-dir=${ctx.gitDir}`, ...ctx.attr, ...NEUTRAL_ARGS, ...args], {
    cwd: NEUTRAL_CWD, shell: false, encoding: 'buffer', timeout: left, maxBuffer: GIT_MAX_BYTES, env: gitEnv(ctx), stdio: ['ignore', 'pipe', 'pipe'],
  });
  const ok = !r.error && !r.signal && r.status === 0;
  const status = r.error || r.signal || r.status === null ? -1 : r.status;
  return Object.freeze({ ok, status, overflow: Boolean(r.error && r.error.code === 'ENOBUFS'), stdout: r.stdout || Buffer.alloc(0) });
}

/** The context of a run. `--attr-source=<empty tree>` (git 2.40+) is probed once: an older git answers 129 and runs without it. */
function createGitCtx(repoDir, deadline) {
  const gitDir = `${repoDir}/.git`;
  const attr = [`--attr-source=${EMPTY_TREE}`];
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), SCRATCH_PREFIX)); // the run's own object directory, removed by disposeGitCtx
  let probe;
  try {
    probe = gitRun({ gitDir, deadline, attr, scratch }, ['rev-parse', '--git-dir']);
  } catch (e) {
    disposeGitCtx({ scratch }); // the caller has no ctx to dispose yet
    throw e;
  }
  return Object.freeze({ gitDir, deadline, scratch, attr: Object.freeze(probe.ok ? attr : []) });
}

/** Removes exactly the scratch directory this run created (never anything else: the name is checked first). */
function disposeGitCtx(ctx) {
  const ours = path.dirname(ctx.scratch) === os.tmpdir() && path.basename(ctx.scratch).startsWith(SCRATCH_PREFIX);
  if (ours) rmGuard.rmTree(ctx.scratch, { roots: [os.tmpdir()], force: true });
}

const out = (r) => r.stdout.toString('latin1').trim();

/** True when `oid` names a commit in the store. */
function commitExists(ctx, oid) {
  return gitRun(ctx, ['cat-file', '-e', `${oid}^{commit}`]).ok;
}

/** 'yes' | 'no' | 'error': is `a` an ancestor of `b` (git exits 0, 1, anything else). */
function isAncestor(ctx, a, b) {
  const r = gitRun(ctx, ['merge-base', '--is-ancestor', a, b]);
  if (r.status === 0) return 'yes';
  return r.status === 1 ? 'no' : 'error';
}

/**
 * Parses the output of `git diff-tree -z --raw` into entries { status, oldMode, newMode, paths: Buffer[] }; null when the text is malformed
 * (a final NUL missing, a bad meta line, a path missing). A cut-short output normally never arrives here: an output over the cap is an
 * ENOBUFS error of the call (reported as `overflow`) and a failed git call is not ok.
 * @param {Buffer} buf
 */
function parseRawDiff(buf) {
  if (buf.length === 0) return [];
  if (buf[buf.length - 1] !== 0) return null;
  const tokens = [];
  let start = 0;
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 0) { tokens.push(buf.subarray(start, i)); start = i + 1; }
  }
  const entries = [];
  let at = 0;
  while (at < tokens.length) {
    const m = META_RE.exec(tokens[at].toString('latin1'));
    if (m === null) return null;
    const need = TWO_PATH_STATUS.has(m[5][0]) ? 2 : 1;
    const paths = tokens.slice(at + 1, at + 1 + need);
    if (paths.length !== need || paths.some((p) => p.length === 0)) return null;
    entries.push(Object.freeze({ status: m[5][0], oldMode: m[1], newMode: m[2], paths: Object.freeze(paths) }));
    at += 1 + need;
  }
  return entries;
}

/** { entries } of tree-ish `a` to `b`, { overflow: true } when the output passed the cap (more than 500 entries), or null (git failed or malformed text). */
function readTreeDiff(ctx, a, b) {
  const r = gitRun(ctx, [...TREE_DIFF_ARGS, a, b, '--']);
  if (r.overflow) return Object.freeze({ overflow: true });
  if (!r.ok) return null;
  const entries = parseRawDiff(r.stdout);
  return entries === null ? null : Object.freeze({ entries });
}

/** The result tree of GitHub's merge of `head` into `tip`: { tree } | { conflict } | { unavailable } (git without --write-tree) | { error }. */
function mergeTree(ctx, tip, head) {
  const r = gitRun(ctx, ['merge-tree', '--write-tree', '--no-messages', tip, head]);
  if (r.ok) {
    const tree = out(r).split('\n')[0];
    return SHA_RE.test(tree) ? { tree } : { error: true };
  }
  if (r.status === 1) return { conflict: true };
  return r.status === USAGE_EXIT ? { unavailable: true } : { error: true };
}

/** The single merge base of two commits: { base } | { reason } (`ref_unresolved` for none, `merge_base_ambiguous` for several, `diff_unreadable`). */
function singleMergeBase(ctx, tip, head) {
  const r = gitRun(ctx, ['merge-base', '--all', tip, head]);
  if (!r.ok) return { reason: r.status === 1 ? 'ref_unresolved' : 'diff_unreadable' };
  const bases = out(r).split('\n').map((l) => l.trim()).filter((l) => l !== '');
  if (bases.length > 1) return { reason: 'merge_base_ambiguous' };
  return bases.length === 1 && SHA_RE.test(bases[0]) ? { base: bases[0] } : { reason: 'ref_unresolved' };
}

/** The fallback of a git without `merge-tree --write-tree`: the single merge base against the head. */
function fallbackDiff(ctx, tip, head) {
  const b = singleMergeBase(ctx, tip, head);
  if (b.reason) return { reason: b.reason };
  return readTreeDiff(ctx, b.base, head) || { reason: 'diff_unreadable' };
}

/**
 * What the squash of `head` onto the live base `tip` changes: { entries } | { overflow } | { reason } (`merge_conflict`, `diff_unreadable`,
 * `merge_base_ambiguous`, `ref_unresolved`).
 */
function squashDiff(ctx, tip, head) {
  const m = mergeTree(ctx, tip, head);
  if (m.conflict) return { reason: 'merge_conflict' };
  if (m.error) return { reason: 'diff_unreadable' };
  if (m.unavailable) return fallbackDiff(ctx, tip, head);
  return readTreeDiff(ctx, tip, m.tree) || { reason: 'diff_unreadable' };
}

module.exports = {
  createDeadline, createGitCtx, disposeGitCtx, gitRun, commitExists, isAncestor, squashDiff, parseRawDiff, LANE_DEADLINE_MS, SHA_RE, EMPTY_TREE,
};
