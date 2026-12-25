'use strict';
// Scratch repositories with a gate log for the card cases of the no-network guard (battery and module list check). They are
// built by the CLI of the unchanged tree copy, without the spy.
const { spawnSync } = require('child_process');
const { assert, fs, mkWork, path } = require('./test-lib.cjs');

const TOOLS = path.join(process.env.A1_TREE, '_shared/a1-tools.cjs');
const PLAN_SCOPE = 'phase-net';
const PR_SCOPE = 'pr-7';
const GIT_ID = ['-c', 'user.name=fx', '-c', 'user.email=fx@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null'];

const run = (repo, cmd, args) => spawnSync(cmd, args, { cwd: repo, encoding: 'utf8', env: { ...process.env, A1_HOST_ID: 'fixture-host' } });
const git = (repo, ...args) => {
  const r = run(repo, 'git', [...GIT_ID, ...args]);
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const review = (repo, args, status) => {
  const r = run(repo, process.execPath, [TOOLS, 'review', ...args]);
  assert.strictEqual(r.status, status, `review ${args.join(' ')}: ${r.stdout}${r.stderr}`);
};

function newRepo(label) {
  const repo = fs.realpathSync(mkWork(label));
  git(repo, 'init', '-q');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'base');
  return repo;
}

/** `rounds` plan rounds without a pass. */
function planRepo(label, rounds) {
  const repo = newRepo(label);
  for (let i = 1; i <= rounds; i++) review(repo, ['round', '--kind', 'plan', '--blockers', '1', '--majors', '0', '--phase', PLAN_SCOPE], i < 2 ? 0 : 1);
  return repo;
}

/** `rounds` (1 or 2) pr rounds from findings, each with an open BLOCKER. */
function prRepo(label, rounds) {
  const repo = newRepo(label);
  const dir = path.join(repo, '.a1-review');
  fs.mkdirSync(dir, { recursive: true });
  const entry = { source: 'reinhard', class: 'fail-open', title: 't', file: 'a.cjs', line: 1, detail: 'd' };
  for (let n = 1; n <= rounds; n++) {
    git(repo, 'commit', '-q', '--allow-empty', '-m', `r${n}`);
    const head = git(repo, 'rev-parse', 'HEAD');
    const doc = { schema_version: 2, head_sha: head, summary: 's', blocker: [entry], major: [], minor: [], source_counts: {}, merged_count: 0 };
    fs.writeFileSync(path.join(dir, 'findings.json'), JSON.stringify(doc));
    review(repo, ['round', '--kind', 'pr', '--findings', head, '--phase', PR_SCOPE], n === 1 ? 0 : 1);
    if (n < rounds) {
      fs.writeFileSync(path.join(dir, `sweep-${n}.json`), JSON.stringify({ entries: [{ key: `${n}.1`, class: 'fail-open', fixed: false }], fix_diff_rechecked: true }));
      review(repo, ['sweep', '--kind', 'pr', '--round', String(n), '--file', `sweep-${n}.json`, '--phase', PR_SCOPE], 0);
    }
  }
  return repo;
}

/** A log with two plan rounds whose chain no longer verifies. */
function brokenRepo(label) {
  const repo = planRepo(label, 2);
  const file = path.join(repo, '.a1/phases', PLAN_SCOPE, 'gate-log.jsonl');
  const source = fs.readFileSync(file, 'utf8');
  assert.ok(source.includes('"round_blockers":1'), source);
  fs.writeFileSync(file, source.replace('"round_blockers":1', '"round_blockers":2'));
  return repo;
}

/** Two plan rounds, their log also in the place of the pr scope (an older chain). */
function planInPrRepo(label) {
  const repo = planRepo(label, 2);
  const dir = path.join(repo, '.a1/phases', PR_SCOPE);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(repo, '.a1/phases', PLAN_SCOPE, 'gate-log.jsonl'), path.join(dir, 'gate-log.jsonl'));
  return repo;
}

/**
 * The card cases: which repository, the scope and what is asked, how the card ends (null = stored, else the refusal) and
 * whether the gate log is read with git.
 */
const CARDS = Object.freeze([
  ['plan stored', 'plan2', 'plan', PLAN_SCOPE, 'split', null, true],
  ['plan refused', 'plan1', 'plan', PLAN_SCOPE, 'split', 'no_decision_pending', true],
  ['pr stored', 'pr2', 'pr', PR_SCOPE, 'simplify', null, true],
  ['pr refused', 'pr1', 'pr', PR_SCOPE, 'split', 'no_decision_pending', true],
  ['pr accept with an open BLOCKER', 'pr2', 'pr', PR_SCOPE, 'accept', 'blocker_not_acceptable', true],
  ['no log', 'none', 'plan', PLAN_SCOPE, 'split', 'no_decision_pending', false],
  ['a log that does not verify', 'broken', 'plan', PLAN_SCOPE, 'split', 'untrusted_log', true],
  ['plan in a pr scope', 'planInPr', 'plan', PR_SCOPE, 'split', 'kind_scope_mismatch', false],
].map(([name, repo, kind, scope, recommended, refusal, reads]) => Object.freeze({
  name: `round card (${name})`, repo, kind, scope, recommended, refusal, reads,
})));

let built = null;
/** The repositories of CARDS by key, built once per process. */
function cardRepos() {
  if (built === null) {
    built = Object.freeze({
      plan2: planRepo('net-plan-2', 2), plan1: planRepo('net-plan-1', 1), pr2: prRepo('net-pr-2', 2), pr1: prRepo('net-pr-1', 1),
      none: newRepo('net-no-log'), broken: brokenRepo('net-broken'), planInPr: planInPrRepo('net-plan-in-pr'),
    });
  }
  return built;
}

/** Fresh copies, for a run that may write into a repository. */
function copiedRepos() {
  return Object.fromEntries(Object.entries(cardRepos()).map(([key, repo]) => {
    const copy = fs.realpathSync(mkWork(`net-copy-${key}`));
    fs.cpSync(repo, copy, { recursive: true });
    return [key, copy];
  }));
}

module.exports = { CARDS, cardRepos, copiedRepos };
