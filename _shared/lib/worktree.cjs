'use strict';

const fs = require('fs');
const path = require('path');

const { usage } = require('./help.cjs');
const { parseFlags, nowIso, copyDirRecursive } = require('./io.cjs');
const { emitExit } = require('./emit-exit.cjs');
const guard = require('./rm-guard.cjs');

// worktree registry + git helpers live in lib/worktree-registry.cjs
const {
  WORKTREE_STATUSES,
  WORKTREE_EXIT_MODES,
  SLUG_RE,
  SLUG_MAX_BYTES,
  readRegistry,
  writeRegistryAtomic,
  nowCompactId,
  git,
  gitIsRepo,
  gitWorkingTreeClean,
  gitBranchExists,
  gitWorktreeList,
  gitBranchHasWorktree,
  findRegistryEntry,
  findActiveBySlug,
  disambiguateId,
  disambiguateNames,
  holdsId,
  sameRepo,
  resolveRealOrAbs,
  repoParentWorktreeDir,
} = require('./worktree-registry.cjs');

function cmdWorktreePrepare(args) {
  const flags = parseFlags(args, {
    branch: 'string',
    base: 'string',
    'force-reset': 'bool',
  });
  const [repoRootRaw, slug] = flags._;
  if (!repoRootRaw) usage('worktree prepare requires <repo-root>');
  if (!slug) usage('worktree prepare requires <slug>');
  const repoRoot = resolveRealOrAbs(repoRootRaw);
  const branch = flags.branch || `feature/${slug}`;
  const baseBranch = flags.base || 'main';

  const checks = [];
  const fail = (name, hint) => checks.push({ name, result: 'FAIL', hint });
  const pass = (name) => checks.push({ name, result: 'PASS' });

  // 1. slug valid
  if (!SLUG_RE.test(slug) || Buffer.byteLength(slug) > SLUG_MAX_BYTES) {
    process.stderr.write(
      `error: invalid slug "${slug.slice(0, 60)}" (must match ${SLUG_RE}, at most ${SLUG_MAX_BYTES} bytes)\n`
    );
    process.exit(2);
  }
  pass('slug_valid');

  // 2. repo exists & is git
  if (!gitIsRepo(repoRoot)) {
    process.stderr.write(`error: ${repoRoot} is not a git repository\n`);
    process.exit(2);
  }
  pass('repo_is_git');

  // 3. working tree clean
  if (gitWorkingTreeClean(repoRoot)) pass('working_tree_clean');
  else fail('working_tree_clean', 'Working tree has uncommitted changes');

  // 4. base branch exists
  if (gitBranchExists(repoRoot, baseBranch)) pass('base_branch_exists');
  else fail('base_branch_exists', `Base branch "${baseBranch}" does not exist`);

  // 5. target branch free OR not in worktree
  if (gitBranchExists(repoRoot, branch)) {
    if (gitBranchHasWorktree(repoRoot, branch)) {
      fail('target_branch_free', `Branch "${branch}" already has a worktree`);
    } else {
      // branch exists but no worktree — acceptable, we'll attach to it
      pass('target_branch_free');
    }
  } else {
    pass('target_branch_free');
  }

  // 6. worktree path free + id unique (names are disambiguated against other repos' entries)
  const reg = readRegistry();
  const { id, worktreePath, idTaken, pathTaken } = disambiguateNames(reg, repoRoot, slug);
  if (fs.existsSync(worktreePath)) {
    fail('worktree_path_free', `Path ${worktreePath} already exists`);
  } else if (pathTaken) {
    fail('worktree_path_free', `Path ${worktreePath} is held by another registry entry`);
  } else {
    pass('worktree_path_free');
  }
  if (idTaken) fail('id_unique', `Id ${id} is held by another registry entry`);
  else pass('id_unique');

  // 7. no active registry entry
  const existing = findActiveBySlug(reg, repoRoot, slug);
  if (existing && !flags['force-reset']) {
    fail(
      'no_active_registry_entry',
      `Registry already has active entry ${existing.id} (status=${existing.status}) for this repo+slug`
    );
  } else {
    pass('no_active_registry_entry');
  }

  const blocker = checks.some((c) => c.result === 'FAIL');
  if (blocker) {
    return emitExit(1, JSON.stringify({ status: 'BLOCKER', checks }, null, 2) + '\n', '');
  }

  // All green — write registry entry
  const entry = {
    id,
    slug,
    repo_root: repoRoot,
    worktree_path: worktreePath,
    branch,
    base_branch: baseBranch,
    status: 'prepared',
    created_at: nowIso(),
    last_status_change: nowIso(),
    agent_brief: null,
    commit_count: 0,
    exit_mode: null,
    phase_history: [`phase=prepare completed=${nowIso()}`],
  };

  // If force-reset, drop the old active entry
  if (flags['force-reset'] && existing) {
    reg.worktrees = reg.worktrees.filter((w) => w.id !== existing.id);
  }
  reg.worktrees.push(entry);
  writeRegistryAtomic(reg);

  return {
    id,
    repo_root: repoRoot,
    worktree_path: worktreePath,
    branch,
    base_branch: baseBranch,
    status: 'prepared',
    checks,
  };
}

function cmdWorktreeEnter(args) {
  const flags = parseFlags(args, {});
  const id = flags._[0];
  if (!id) usage('worktree enter requires <id>');
  const reg = readRegistry();
  const entry = findRegistryEntry(reg, id);
  if (!entry) {
    process.stderr.write(`error: no registry entry with id "${id}"\n`);
    process.exit(1);
  }
  if (entry.status !== 'prepared') {
    process.stderr.write(`error: entry ${id} has status "${entry.status}", expected "prepared"\n`);
    process.exit(1);
  }
  // race-safety: path still free?
  if (fs.existsSync(entry.worktree_path)) {
    process.stderr.write(`error: worktree path ${entry.worktree_path} appeared since prepare\n`);
    process.exit(1);
  }

  // ensure parent dir exists
  fs.mkdirSync(path.dirname(entry.worktree_path), { recursive: true });

  // git worktree add: -b only if branch does not yet exist
  const branchExists = gitBranchExists(entry.repo_root, entry.branch);
  const gitArgs = branchExists
    ? ['worktree', 'add', entry.worktree_path, entry.branch]
    : ['worktree', 'add', '-b', entry.branch, entry.worktree_path, entry.base_branch];

  const res = git(entry.repo_root, gitArgs, { allowFail: true });
  if (res && typeof res === 'object' && res.__error) {
    process.stderr.write(`error: git worktree add failed: ${res.__error}\n`);
    process.exit(1);
  }

  // .a1/learnings/ is gitignored (repo-local learning store, since M7) — a
  // plain `git worktree add` never carries it over. Mirror it explicitly so
  // isolated agents can read their own spec/wave-plan. Source must come from
  // the primary checkout (entry.repo_root), not CWD/vaultRoot() — vaultRoot()
  // resolves via CWD-based `git rev-parse --show-toplevel` and would resolve
  // against the (still-empty) worktree here. Mirror the whole tree rather
  // than a single project/<slug>/ subtree: the learning-store project slug
  // does not match the worktree/branch slug. Best-effort: not every worktree
  // corresponds to a learning-store feature.
  const learningsSrc = path.join(entry.repo_root, '.a1', 'learnings');
  const learningsDest = path.join(entry.worktree_path, '.a1', 'learnings');
  if (fs.existsSync(learningsSrc)) {
    copyDirRecursive(learningsSrc, learningsDest);
  }

  entry.status = 'active';
  entry.last_status_change = nowIso();
  entry.phase_history.push(`phase=enter completed=${nowIso()}`);
  writeRegistryAtomic(reg);

  return {
    id,
    worktree_path: entry.worktree_path,
    branch: entry.branch,
    status: 'active',
  };
}

function cmdWorktreeStatus(args) {
  const flags = parseFlags(args, {});
  const id = flags._[0];
  if (!id) usage('worktree status requires <id>');
  const reg = readRegistry();
  const entry = findRegistryEntry(reg, id);
  if (!entry) {
    process.stderr.write(`error: no registry entry with id "${id}"\n`);
    process.exit(1);
  }

  const result = {
    id: entry.id,
    slug: entry.slug,
    repo_root: entry.repo_root,
    worktree_path: entry.worktree_path,
    branch: entry.branch,
    base_branch: entry.base_branch,
    status: entry.status,
    worktree_exists_on_disk: fs.existsSync(entry.worktree_path),
    has_uncommitted: null,
    commit_count: null,
    branch_ahead: null,
    branch_behind: null,
  };

  if (result.worktree_exists_on_disk && entry.status === 'active') {
    const status = git(entry.worktree_path, STATUS_ARGS, { allowFail: true });
    result.has_uncommitted = typeof status === 'string' ? status.length > 0 : null;

    const range = `${entry.base_branch}..${entry.branch}`;
    const aheadOut = git(entry.repo_root, ['rev-list', '--count', range], { allowFail: true });
    if (typeof aheadOut === 'string') {
      const n = parseInt(aheadOut, 10);
      result.branch_ahead = Number.isNaN(n) ? null : n;
      result.commit_count = result.branch_ahead;
    }
    const behindOut = git(entry.repo_root, ['rev-list', '--count', `${entry.branch}..${entry.base_branch}`], {
      allowFail: true,
    });
    if (typeof behindOut === 'string') {
      const n = parseInt(behindOut, 10);
      result.branch_behind = Number.isNaN(n) ? null : n;
    }
  }

  return result;
}

const STATUS_ARGS = Object.freeze(['status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none']);

/**
 * Returns 'ok' when merging the branch into origin/<base> changes nothing (the branch was squash-merged,
 * also after the base moved on) and the worktree is clean. Enforcement point of the squash rule in
 * skills/a1-worktree/workflows/03-exit.md Step 4. Conservative: any git failure, a merge conflict or
 * a differing tree is "not on base".
 */
function contentOnBase(entry) {
  git(entry.repo_root, ['fetch', '--quiet', 'origin', entry.base_branch], { allowFail: true });
  const baseTree = git(entry.repo_root, ['rev-parse', '--verify', '--quiet', `origin/${entry.base_branch}^{tree}`], {
    allowFail: true,
  });
  if (typeof baseTree !== 'string') return 'no-base';
  const merged = git(entry.repo_root, ['merge-tree', '--write-tree', `origin/${entry.base_branch}`, entry.branch], {
    allowFail: true,
  });
  if (typeof merged !== 'string') return merged && merged.__code === 1 ? 'differs' : 'git-failed';
  if (merged.split('\n')[0] !== baseTree) return 'differs';
  if (!fs.existsSync(entry.worktree_path)) return 'ok';
  // HEAD must be on the branch: a detached HEAD may hold commits that no branch reaches.
  const head = git(entry.worktree_path, ['symbolic-ref', '-q', 'HEAD'], { allowFail: true });
  if (head !== `refs/heads/${entry.branch}`) return 'detached';
  for (const marker of ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG']) {
    const p = git(entry.worktree_path, ['rev-parse', '--path-format=absolute', '--git-path', marker], { allowFail: true });
    if (typeof p === 'string' && fs.existsSync(p)) return 'dirty';
  }
  const status = git(entry.worktree_path, STATUS_ARGS, { allowFail: true });
  if (typeof status !== 'string') return 'git-failed';
  return status.length === 0 ? 'ok' : 'dirty';
}

const REFUSAL_REASONS = Object.freeze({
  dirty: 'the worktree has uncommitted, untracked or in-progress changes (--force-discard would delete them)',
  differs: `its content is not on the base branch on origin`,
  'no-base': 'origin/<base> could not be read (no origin remote, or fetch failed)',
  detached: 'the worktree HEAD is not on the branch (commits there would become unreachable)',
  'git-failed': 'a git check failed (git older than 2.38 has no merge-tree --write-tree)',
});

const GATE_LOG_UNPRESERVED = 'gate_log_unpreserved';

/**
 * Exits 1 (nothing removed) when the worktree holds a non-empty gate log whose scope has no line in the
 * learning-store runs file. No folder, no gate log: nothing to lose, no check. No learning store: warn on
 * stderr and let the exit proceed (refusing would trap `--mode keep` on a machine without a store).
 */
function refuseUnpreservedGateLogs(entry) {
  if (!fs.existsSync(entry.worktree_path)) return;
  const { listGateLogs, unpreservedScopes } = require('./worktree-gatelog.cjs');
  if (listGateLogs(entry.worktree_path).length === 0) return;
  let store = null;
  try { store = require('./run-record.cjs').storeDir(); } catch (e) {
    if (!e || e.code !== 'no_learning_store') { // anything but "no store" is a failed lookup: refuse, never guess the log is safe to lose
      process.stderr.write(`error: ${GATE_LOG_UNPRESERVED}: the learning-store lookup failed (${e && e.message ? e.message : e}). Nothing was removed.\n`);
      process.exit(1);
    }
  }
  if (store === null) {
    process.stderr.write(
      `warning: ${GATE_LOG_UNPRESERVED}: no learning store resolves, the gate log in ${entry.worktree_path} is lost with the worktree. ` +
        `Hint: set A1_VAULT_ROOT, then run run record\n`
    );
    return;
  }
  const scopes = unpreservedScopes(entry.worktree_path, store);
  if (scopes.length === 0) return;
  if (require('./project-slug.cjs').repoProjectSlug(entry.worktree_path) === null) {
    process.stderr.write(
      `error: ${GATE_LOG_UNPRESERVED}: ${scopes.length} gate log(s) in ${entry.worktree_path} cannot be recorded: the checkout folder name is not a safe project name. ` +
        `Nothing was removed. Set \`project:\` in docs/product/ROADMAP.md to a slug or rename the checkout, then run run record; or use --mode handoff.\n`
    );
    process.exit(1);
  }
  const cmds = scopes.map((scope) => `  a1-tools run record --repo ${entry.worktree_path} --scope ${scope}`).join('\n');
  process.stderr.write(
    `error: ${GATE_LOG_UNPRESERVED}: ${scopes.length} gate log(s) in ${entry.worktree_path} have no run record and would be deleted with the worktree. ` +
      `Nothing was removed. Record them, then exit again (or use --mode handoff, or --mode discard --force-discard):\n${cmds}\n`
  );
  process.exit(1);
}

function cmdWorktreeExit(args) {
  const flags = parseFlags(args, {
    mode: 'string',
    'force-discard': 'bool',
  });
  const id = flags._[0];
  if (!id) usage('worktree exit requires <id>');
  if (!flags.mode) usage('worktree exit requires --mode <keep|discard|handoff>');
  if (!WORKTREE_EXIT_MODES.has(flags.mode)) {
    usage(`invalid --mode "${flags.mode}", expected one of: ${[...WORKTREE_EXIT_MODES].join(', ')}`);
  }
  const mode = flags.mode;

  const reg = readRegistry();
  const entry = findRegistryEntry(reg, id);
  if (!entry) {
    process.stderr.write(`error: no registry entry with id "${id}"\n`);
    process.exit(1);
  }
  if (entry.status === 'cleaned') {
    process.stderr.write(`error: entry ${id} is already cleaned\n`);
    process.exit(1);
  }

  let removed = false;
  let branchKept = true;

  if (mode === 'handoff') {
    entry.status = 'handoff';
    entry.exit_mode = 'handoff';
    entry.last_status_change = nowIso();
    entry.phase_history.push(`phase=exit-handoff completed=${nowIso()}`);
    writeRegistryAtomic(reg);
    return {
      id,
      exit_mode: 'handoff',
      status: 'handoff',
      removed: false,
      branch_kept: true,
    };
  }

  // Spec 028 FR-011: keep / discard delete the gate logs with the worktree; refuse while one is unrecorded.
  if (!(mode === 'discard' && flags['force-discard'])) refuseUnpreservedGateLogs(entry);

  // For keep / discard, we need to remove the worktree.
  // For discard, also check unmerged commits unless --force-discard.
  let squashed = false;
  if (mode === 'discard' && !flags['force-discard']) {
    if (gitBranchExists(entry.repo_root, entry.branch)) {
      const aheadOut = git(entry.repo_root, ['rev-list', '--count', `${entry.base_branch}..${entry.branch}`], {
        allowFail: true,
      });
      const ahead = typeof aheadOut === 'string' ? parseInt(aheadOut, 10) : 0;
      const reason = ahead > 0 ? contentOnBase(entry) : 'ok';
      squashed = ahead > 0 && reason === 'ok';
      if (ahead > 0 && !squashed) {
        process.stderr.write(
          `error: branch "${entry.branch}" is ${ahead} commit(s) ahead of "${entry.base_branch}". ` +
            `Refusing discard (${reason}: ${REFUSAL_REASONS[reason]}). ` +
            `Re-run with --force-discard only after checking that, or use --mode handoff.\n`
        );
        process.exit(1);
      }
    }
  }

  // Remove worktree (if it exists on disk)
  if (fs.existsSync(entry.worktree_path)) {
    // spec 046 FR-009: git runs only for a folder strictly below <repo parent>/a1-worktrees; otherwise the FAIL line is printed and the command stops
    let removeArgs;
    try {
      removeArgs = guard.gitRemovalArgv('worktree-remove', entry.worktree_path, {
        roots: [repoParentWorktreeDir(entry.repo_root)],
        flags: mode === 'discard' && flags['force-discard'] ? ['--force'] : [],
      });
    } catch (e) {
      if (!(e instanceof guard.RmGuardError)) throw e;
      process.stderr.write(`error: refusing to remove ${entry.worktree_path}: outside the worktrees folder\n`);
      process.exit(1);
    }
    const res = git(entry.repo_root, removeArgs, { allowFail: true });
    if (res && typeof res === 'object' && res.__error) {
      process.stderr.write(`error: git worktree remove failed: ${res.__error}\n`);
      process.exit(1);
    }
    removed = true;
  } else {
    // Prune stale registration in git if any
    git(entry.repo_root, ['worktree', 'prune'], { allowFail: true });
    removed = true;
  }

  if (mode === 'discard') {
    if (gitBranchExists(entry.repo_root, entry.branch)) {
      const delArgs = ['branch', flags['force-discard'] || squashed ? '-D' : '-d', entry.branch];
      const res = git(entry.repo_root, delArgs, { allowFail: true });
      if (res && typeof res === 'object' && res.__error) {
        process.stderr.write(`error: git branch delete failed: ${res.__error}\n`);
        process.exit(1);
      }
      branchKept = false;
    } else {
      branchKept = false;
    }
  }

  entry.status = 'cleaned';
  entry.exit_mode = mode;
  entry.last_status_change = nowIso();
  entry.phase_history.push(`phase=exit-${mode} completed=${nowIso()}`);
  writeRegistryAtomic(reg);

  return {
    id,
    exit_mode: mode,
    status: 'cleaned',
    removed,
    branch_kept: branchKept,
  };
}

function cmdWorktreeList(args) {
  const flags = parseFlags(args, {
    status: 'string',
    'repo-root': 'string',
  });
  const reg = readRegistry();
  let entries = reg.worktrees.slice();
  if (flags.status) {
    if (!WORKTREE_STATUSES.has(flags.status)) {
      usage(`invalid --status "${flags.status}", expected one of: ${[...WORKTREE_STATUSES].join(', ')}`);
    }
    entries = entries.filter((e) => e.status === flags.status);
  }
  if (flags['repo-root']) {
    const abs = flags['repo-root'];
    entries = entries.filter((e) => sameRepo(e.repo_root, abs));
  }
  entries.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  return {
    count: entries.length,
    worktrees: entries.map((e) => ({
      id: e.id,
      slug: e.slug,
      status: e.status,
      branch: e.branch,
      base_branch: e.base_branch,
      repo_root: e.repo_root,
      worktree_path: e.worktree_path,
      created_at: e.created_at,
      exit_mode: e.exit_mode,
    })),
  };
}

function cmdWorktreeGc(args) {
  const flags = parseFlags(args, { 'dry-run': 'bool' });
  const reg = readRegistry();
  const stale = [];
  const removedFromRegistry = [];

  for (const e of reg.worktrees) {
    if (e.status === 'cleaned') continue;
    if (!fs.existsSync(e.worktree_path) && e.status !== 'handoff') {
      stale.push({ id: e.id, reason: 'worktree path missing', path: e.worktree_path });
      if (!flags['dry-run']) {
        e.status = 'cleaned';
        e.exit_mode = e.exit_mode || 'gc';
        e.last_status_change = nowIso();
        e.phase_history.push(`phase=gc completed=${nowIso()}`);
        removedFromRegistry.push(e.id);
      }
    }
  }

  if (!flags['dry-run'] && removedFromRegistry.length > 0) writeRegistryAtomic(reg);

  return {
    count: stale.length,
    stale,
    removed: removedFromRegistry,
    dry_run: !!flags['dry-run'],
  };
}

function cmdWorktreeAdopt(args) {
  const flags = parseFlags(args, { 'worktree-path': 'string', branch: 'string', base: 'string' });
  const [repoRootRaw, slug] = flags._;
  if (!repoRootRaw || !slug) usage('worktree adopt requires <repo-root> <slug>');

  if (!SLUG_RE.test(slug) || Buffer.byteLength(slug) > SLUG_MAX_BYTES) {
    process.stderr.write(
      `error: invalid slug "${slug.slice(0, 60)}" (must match ${SLUG_RE}, at most ${SLUG_MAX_BYTES} bytes)\n`
    );
    process.exit(2);
  }

  const repoRoot = resolveRealOrAbs(repoRootRaw);
  if (!gitIsRepo(repoRoot)) {
    process.stderr.write(`error: ${repoRoot} is not a git repository\n`);
    process.exit(2);
  }
  const repoRootReal = resolveRealOrAbs(repoRootRaw);

  const wts = gitWorktreeList(repoRoot).filter((w) => path.resolve(w.path) !== repoRootReal);

  let matches;
  if (flags['worktree-path']) {
    const target = resolveRealOrAbs(flags['worktree-path']);
    matches = wts.filter((w) => path.resolve(w.path) === target);
  } else if (flags.branch) {
    matches = wts.filter((w) => w.branch === flags.branch);
  } else {
    matches = wts.filter((w) => path.basename(w.path) === slug);
  }

  if (matches.length === 0) {
    return emitExit(1, JSON.stringify({ status: 'NOT_FOUND', candidates: wts }, null, 2) + '\n', 'error: no git worktree matches; candidates:\n', { stderrFirst: true });
  }
  if (matches.length > 1) {
    return emitExit(1, JSON.stringify({ status: 'AMBIGUOUS', candidates: wts }, null, 2) + '\n', 'error: multiple git worktrees match — pass --worktree-path to disambiguate\n', { stderrFirst: true });
  }
  const match = matches[0];

  const reg = readRegistry();
  const existingActive = findActiveBySlug(reg, repoRoot, slug);
  if (existingActive) {
    process.stderr.write(
      `error: registry already has active entry ${existingActive.id} for this repo+slug — nothing to adopt\n`
    );
    process.exit(1);
  }
  const resolvedMatchPath = path.resolve(match.path);
  const existingPath = reg.worktrees.find(
    (w) =>
      w.status !== 'cleaned' &&
      resolveRealOrAbs(w.worktree_path) === resolveRealOrAbs(resolvedMatchPath)
  );
  if (existingPath) {
    process.stderr.write(`error: worktree path already registered as ${existingPath.id}\n`);
    process.exit(1);
  }

  const branch = match.branch || flags.branch || null;
  const baseBranch = flags.base || 'main';
  const id = disambiguateId(reg, repoRoot, nowCompactId(slug));
  if (holdsId(reg, repoRoot, id)) {
    process.stderr.write(`error: id ${id} is held by another registry entry — retry in a minute\n`);
    process.exit(1);
  }
  const commitCountRaw = branch
    ? git(repoRoot, ['rev-list', '--count', `${baseBranch}..${branch}`], { allowFail: true })
    : null;
  const commitCount =
    typeof commitCountRaw === 'string' && commitCountRaw.length > 0 ? parseInt(commitCountRaw, 10) : 0;

  const entry = {
    id,
    slug,
    repo_root: repoRoot,
    worktree_path: resolvedMatchPath,
    branch,
    base_branch: baseBranch,
    status: 'active',
    created_at: nowIso(),
    last_status_change: nowIso(),
    agent_brief: null,
    commit_count: commitCount,
    exit_mode: null,
    phase_history: [`phase=adopt completed=${nowIso()}`],
  };

  reg.worktrees.push(entry);
  writeRegistryAtomic(reg);

  return {
    id,
    slug,
    repo_root: repoRoot,
    worktree_path: resolvedMatchPath,
    branch,
    base_branch: baseBranch,
    status: 'active',
    commit_count: commitCount,
    adopted: true,
  };
}

function cmdWorktreeReconcile(args) {
  const flags = parseFlags(args, { prune: 'bool' });
  const [repoRootRaw] = flags._;
  if (!repoRootRaw) usage('worktree reconcile requires <repo-root>');

  const repoRoot = resolveRealOrAbs(repoRootRaw);
  if (!gitIsRepo(repoRoot)) {
    process.stderr.write(`error: ${repoRoot} is not a git repository\n`);
    process.exit(2);
  }
  const repoRootReal = resolveRealOrAbs(repoRootRaw);

  const gitWts = gitWorktreeList(repoRoot).filter((w) => path.resolve(w.path) !== repoRootReal);
  const reg = readRegistry();

  // Direction A (registry -> disk): registry entries with no matching git
  // worktree AND no path on disk are stale (orphaned registrations).
  const stale = [];
  const pruned = [];
  for (const e of reg.worktrees) {
    if (!sameRepo(e.repo_root, repoRoot) || e.status === 'cleaned') continue;
    const entryPathReal = resolveRealOrAbs(e.worktree_path);
    const hasGitMatch = gitWts.some((w) => path.resolve(w.path) === entryPathReal);
    if (hasGitMatch || fs.existsSync(e.worktree_path)) continue;
    stale.push({
      id: e.id,
      slug: e.slug,
      path: e.worktree_path,
      reason: 'registry entry has no git worktree and path missing on disk',
    });
    if (flags.prune) {
      e.status = 'cleaned';
      e.exit_mode = e.exit_mode || 'reconcile';
      e.last_status_change = nowIso();
      e.phase_history.push(`phase=reconcile completed=${nowIso()}`);
      pruned.push(e.id);
    }
  }

  // Direction B (disk -> registry): git worktrees with no non-cleaned
  // registry entry are adopt candidates.
  const adoptCandidates = [];
  for (const w of gitWts) {
    const wPathReal = resolveRealOrAbs(w.path);
    const hasRegMatch = reg.worktrees.some(
      (e) => e.status !== 'cleaned' && resolveRealOrAbs(e.worktree_path) === wPathReal
    );
    if (hasRegMatch) continue;
    adoptCandidates.push({
      path: w.path,
      branch: w.branch || null,
      hint: `a1-tools worktree adopt ${repoRoot} <slug> --worktree-path ${w.path}`,
    });
  }

  if (flags.prune && pruned.length > 0) writeRegistryAtomic(reg);

  return {
    repo_root: repoRoot,
    in_sync: stale.length === 0 && adoptCandidates.length === 0,
    stale,
    pruned,
    adopt_candidates: adoptCandidates,
    prune: !!flags.prune,
  };
}

module.exports = {
  cmdWorktreePrepare,
  cmdWorktreeEnter,
  cmdWorktreeStatus,
  cmdWorktreeExit,
  cmdWorktreeList,
  cmdWorktreeGc,
  cmdWorktreeAdopt,
  cmdWorktreeReconcile,
};
