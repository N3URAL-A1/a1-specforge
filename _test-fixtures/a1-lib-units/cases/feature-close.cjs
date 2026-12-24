'use strict';

// feature-close.cjs (spec 027 FR-026, plan D16): `feature close` against REAL git repositories (a bare origin, a primary clone,
// a worktree made by `worktree prepare`, gate logs written by a real gated command), a temp vault and the real CLI children
// (worktree, run record, code-scope, spec). Only gh is faked: a node script named by A1_GH_BIN answers `pr view` and
// `pr list --state merged` from a JSON state file (it exits 1 on any other --state, so the sweep cannot widen its query).
// Each case builds its own tree under the suite temp dir, with HOME, the worktree registry and the vault redirected there.
// The spec header is a copy of the real spec 028 frontmatter (status set to implementing). Literals only.
//
// Measured red 2026-11-23 (scratch copy of feature-close.cjs, one edit each, this file run):
//   the MERGED check removed                                   -> FC3
//   delete-all candidates (judge always {del:true})            -> FC6, FC7, FC8
//   the tip comparison removed (any merged PR entry deletes)   -> FC8
//   worktree exit moved after stages/release/spec              -> FC5
//   --force-discard added to the exit call                     -> FC5
//   the checked-out-worktree exclusion removed                 -> FC6 (git refuses that delete, exit 1)
//   the spec-done skip removed                                 -> FC2
//   recordRuns records only pr-<n> and the spec id             -> FC16
//   pendingSharedState removed                                 -> FC17
// Measured red 2026-12-02 (feature close advances docs/product; scratch copy of feature-close.cjs, one edit each, this file run):
//   advanceProduct removed from the plan                       -> FCP1-FCP10 (all)
//   the not-listed check removed (a missing id is advanced)    -> FCP4, FCP3 (and every case without docs/product)
//   the forward-only filter removed (every target is called)   -> FCP2, FCP6
//   advanceProduct placed after closeSpec                      -> FCP1, FCP8
//   the cancelled check removed                                -> FCP9
//   productPending removed from pendingSharedState             -> FCP1, FCP10
// Measured red 2026-12-02 (review round 1): the status done guard removed -> FCP11

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { check, eq, done } = require('../lib.cjs');

const LIB = process.argv[2];
const { mkWork, rmTree, rmTreeMust } = require(require('path').join(__dirname, '../../lib', 'safe-tmp.cjs'));
const WORK = mkWork('fc');
const TOOLS = path.join(LIB, '..', 'a1-tools.cjs');
const SPEC_ID = 'fx-spec';
const BASE_ENV = { PATH: process.env.PATH, HOME: path.join(WORK, 'home'), TMPDIR: process.env.TMPDIR || '/tmp', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' };
fs.mkdirSync(BASE_ENV.HOME, { recursive: true });
const PROD_ID = '041-fx';
const specText = (id) => [
  '---', `id: ${id}`, 'project: proj-a', 'feature_slug: fx', 'title: "Fixture spec"', 'status: implementing', 'created: 2026-11-14', 'phase_history:',
  '  - "phase=discover completed=2026-11-14T16:41:06.178Z"', '  - "phase=plan completed=2026-11-14T17:05:38.297Z"', 'verify_failures: []', 'size: L', 'type: spec', '---', '',
  '# Fixture spec', '', `> Spec ID: \`${id}\` - Project: \`proj-a\` - Status: \`implementing\``, '',
].join('\n');
const FAKE_GH = [
  '#!/usr/bin/env node', "const fs = require('fs');", "const st = JSON.parse(fs.readFileSync(process.env.FAKE_GH_STATE, 'utf8'));", 'const a = process.argv.slice(2);',
  "if (a[0] === 'pr' && a[1] === 'view') { const v = st.view[a[2]]; if (!v) { process.stderr.write('no pull request\\n'); process.exit(1); } process.stdout.write(JSON.stringify(v)); process.exit(0); }",
  "if (a[0] === 'pr' && a[1] === 'list') {",
  "  const mv = st.move; if (mv && a[a.indexOf('--head') + 1] === mv.when_head) require('child_process').spawnSync('git', ['-C', mv.repo, 'update-ref', 'refs/heads/' + mv.branch, mv.to]);",
  "  const ex = st.exec; if (ex && a[a.indexOf('--head') + 1] === ex.when_head) require('child_process').spawnSync('git', ['-C', ex.repo, ...ex.argv]);",
  "  if (st.list_fail || a[a.indexOf('--state') + 1] !== 'merged') { process.stderr.write('gh: list failed\\n'); process.exit(1); }",
  "  process.stdout.write(JSON.stringify(st.merged[a[a.indexOf('--head') + 1]] || [])); process.exit(0); }",
  'process.exit(1);', '',
].join('\n');

function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=fx', '-c', 'user.email=fx@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, env: BASE_ENV, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
const gitOk = (cwd, ...args) => spawnSync('git', ['-C', cwd, ...args], { env: BASE_ENV, encoding: 'utf8' }).status === 0;
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch (_e) { return null; } };
const tools = (cwd, env, args) => spawnSync(process.execPath, [TOOLS, ...args], { cwd, env, encoding: 'utf8', timeout: 120000 });
const commit = (cwd, file, text) => { fs.writeFileSync(path.join(cwd, file), text); git(cwd, 'add', file); git(cwd, 'commit', '-q', '-m', file); return git(cwd, 'rev-parse', 'HEAD'); };

/** One tree: bare origin, primary clone `proj-a`, a worktree for feature/feat (two real gate logs), the branch squash-merged on origin. */
function build(name, o = {}) {
  const root = path.join(WORK, name);
  const sid = o.product ? PROD_ID : SPEC_ID; // docs/product feature ids are ###-slug
  fs.mkdirSync(root, { recursive: true });
  const t = {
    sid, args: ['--by', sid, '--pr', '7'], product: path.join(root, 'proj-a', 'docs', 'product'),
    root, A: path.join(root, 'proj-a'), origin: path.join(root, 'origin.git'), B: path.join(root, 'proj-b'),
    reg: path.join(root, 'registry.json'), spec: path.join(root, 'vault', 'project', 'proj-a', 'spec', `${sid}.md`), state: path.join(root, 'gh-state.json'),
  };
  t.env = { ...BASE_ENV, A1_WORKTREE_REGISTRY: t.reg, A1_VAULT_ROOT: path.join(root, 'vault'), A1_GH_BIN: path.join(root, 'gh.cjs'), A1_FEATURE_CLOSE_TEST: '1', FAKE_GH_STATE: t.state };
  fs.mkdirSync(path.join(root, 'vault', 'pattern', 'a1-learnings'), { recursive: true });
  fs.mkdirSync(path.dirname(t.spec), { recursive: true });
  fs.writeFileSync(t.spec, specText(sid));
  fs.writeFileSync(t.env.A1_GH_BIN, FAKE_GH, { mode: 0o755 });
  git(root, 'init', '-q', '--bare', '-b', 'main', t.origin);
  git(root, 'clone', '-q', t.origin, t.A);
  commit(t.A, 'README.md', 'base\n');
  git(t.A, 'push', '-q', '-u', 'origin', 'main');
  fs.appendFileSync(path.join(t.A, '.git', 'info', 'exclude'), '.a1/\n');
  const initProduct = () => {
    const p = (...a) => { const r = tools(t.A, t.env, ['product', ...a, '--dir', t.product]); if (r.status !== 0) throw new Error(`product ${a.join(' ')}: ${r.stderr}`); };
    p('init', '--project', 'proj-a', '--title', 'Proj A');
    p('add-milestone', '--id', 'm1', '--title', 'M1');
    p('add-feature', '--id', PROD_ID, '--milestone', 'm1', '--title', 'Fx');
    p('feature-init', '--id', PROD_ID);
    if (o.stage !== null) p('stage', '--by', PROD_ID, '--set', o.stage || 'verify');
    if (!o.untrackedProduct) { git(t.A, 'add', 'docs/product'); git(t.A, 'commit', '-q', '-m', 'product'); git(t.A, 'push', '-q', 'origin', 'main'); }
  };
  if (o.product && !o.untrackedProduct) initProduct();
  const prep = tools(t.A, t.env, ['worktree', 'prepare', t.A, 'feat']);
  const id = JSON.parse(prep.stdout).id;
  t.id = id; t.wt = path.join(root, 'a1-worktrees', 'feat');
  tools(t.A, t.env, ['worktree', 'enter', id]);
  t.tip = commit(t.wt, 'f.txt', 'feature\n');
  git(t.wt, 'push', '-q', 'origin', 'feature/feat');
  fs.writeFileSync(path.join(root, 'plan.md'), '- [x] Add `b` in `a.js`\n');
  for (const scope of ['pr-7', sid, ...(o.extraScopes || [])]) {
    tools(t.wt, t.env, ['phantom', 'check', path.join(root, 'plan.md'), '--repo-path', t.wt, '--since', 'HEAD', '--phase', scope]);
  }
  if (o.cloneB) { git(root, 'clone', '-q', t.origin, t.B); git(t.B, 'branch', 'feature/feat', 'origin/feature/feat'); }
  const m = path.join(root, 'm');
  git(root, 'clone', '-q', t.origin, m);
  git(m, 'merge', '--squash', 'origin/feature/feat');
  git(m, 'commit', '-q', '-m', 'squash feature');
  git(m, 'push', '-q', 'origin', 'main');
  git(m, 'push', '-q', 'origin', '--delete', 'feature/feat');
  tools(t.A, t.env, ['code-scope', 'claim', '--by', sid, '--scope', 'f.txt']);
  tools(t.A, t.env, ['code-scope', 'stage', '--by', sid, '--set', 'verify']);
  if (o.product && o.untrackedProduct) initProduct(); // after the worktree exists: an untracked docs/product would make `worktree prepare` refuse
  t.gh = { view: { 7: { state: 'MERGED', headRefName: 'feature/feat', baseRefName: 'main', headRefOid: t.tip } }, merged: { 'feature/feat': [{ headRefOid: t.tip }] }, list_fail: false };
  t.saveGh = () => fs.writeFileSync(t.state, JSON.stringify(t.gh));
  t.saveGh();
  return t;
}
const files = (t) => [t.reg, path.join(t.A, '.a1', 'reservations.json'), t.spec].map(read);
const close = (t, args, cwd) => {
  const r = tools(cwd || t.A, t.env, ['feature', 'close', ...args]);
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (_e) { /* usage error: no JSON */ }
  return { rc: r.status, json, out: r.stdout, err: r.stderr };
};
const ARGS = ['--by', SPEC_ID, '--pr', '7'];
const registry = (t) => JSON.parse(read(t.reg)).worktrees.find((e) => e.id === t.id);
const exists = (p) => fs.existsSync(p);
const hasBranch = (t, b) => gitOk(t.A, 'rev-parse', '--verify', '--quiet', `refs/heads/${b}`);
const allDone = (j) => j.steps.every((s) => s.result === 'done' || s.result === 'skipped');
const stepResult = (j, name) => (j.steps.find((s) => s.step === name) || {}).result;

// FC1 merged, remote branch gone: everything closes; rule (a) and rule (b) branches are swept.
{
  const t = build('fc1');
  git(t.A, 'branch', 'merged-b', 'main');
  git(t.A, 'checkout', '-q', '-b', 'pr-a'); const aTip = commit(t.A, 'a.txt', 'a\n'); git(t.A, 'checkout', '-q', 'main');
  t.gh.merged['pr-a'] = [{ headRefOid: aTip }]; t.saveGh();
  const r = close(t, ARGS);
  check('FC1 exit 0 ok', r.rc === 0 && r.json && r.json.ok === true, `rc=${r.rc} out=${r.out} err=${r.err}`);
  check('FC1 registry cleaned, worktree dir gone', registry(t).status === 'cleaned' && !exists(t.wt), JSON.stringify(registry(t)));
  check('FC1 reservation released', !/"by": "fx-spec"/.test(read(path.join(t.A, '.a1', 'reservations.json')) || ''), read(path.join(t.A, '.a1', 'reservations.json')));
  check('FC1 spec status done', /\nstatus: done\n/.test(read(t.spec)), read(t.spec));
  check('FC1 local feature branch deleted', !hasBranch(t, 'feature/feat'));
  eq('FC1 deleted lists the rule (a) and rule (b) branches', r.json && r.json.deleted.slice().sort(), ['merged-b', 'pr-a']);
  check('FC1 every step is done or skipped, worktree-exit done, no pending reservations commit', r.json && allDone(r.json) && stepResult(r.json, 'worktree-exit') === 'done' && stepResult(r.json, 'release') === 'done' && stepResult(r.json, 'spec') === 'done' && r.json.reservations_commit_pending === undefined, r.out);
  // FC2 a second call changes no file and deletes nothing.
  const before = files(t);
  const r2 = close(t, ARGS);
  eq('FC2 second call exit 0, deleted []', [r2.rc, r2.json && r2.json.deleted], [0, []]);
  check('FC2 registry, reservations and spec bytes equal', JSON.stringify(before) === JSON.stringify(files(t)));
}

// FC3 PR OPEN -> pr_not_merged, nothing changed.
{
  const t = build('fc3'); t.gh.view[7].state = 'OPEN'; t.saveGh();
  const before = files(t);
  const r = close(t, ARGS);
  check('FC3 exit 1 pr_not_merged', r.rc === 1 && r.json && r.json.reason === 'pr_not_merged' && r.json.ok === false, `rc=${r.rc} out=${r.out}`);
  check('FC3 files byte-equal, worktree still there', JSON.stringify(before) === JSON.stringify(files(t)) && exists(t.wt));
}

// FC4 the remote branch is still on origin -> remote_branch_present, nothing changed.
{
  const t = build('fc4'); git(t.wt, 'push', '-q', 'origin', 'feature/feat');
  const before = files(t);
  const r = close(t, ARGS);
  check('FC4 exit 1 remote_branch_present', r.rc === 1 && r.json && r.json.reason === 'remote_branch_present', `rc=${r.rc} out=${r.out}`);
  check('FC4 files byte-equal', JSON.stringify(before) === JSON.stringify(files(t)) && exists(t.wt));
}

// FC5 a dirty worktree (untracked file) -> worktree_exit_refused; reservation and spec unchanged.
{
  const t = build('fc5'); fs.writeFileSync(path.join(t.wt, 'dirty.txt'), 'x\n');
  const before = files(t);
  const r = close(t, ARGS);
  check('FC5 exit 1 worktree_exit_refused', r.rc === 1 && r.json && r.json.reason === 'worktree_exit_refused' && r.json.step === 'worktree-exit', `rc=${r.rc} out=${r.out}`);
  check('FC5 reservation, spec and registry unchanged, dirty file still there', JSON.stringify(before) === JSON.stringify(files(t)) && exists(path.join(t.wt, 'dirty.txt')));
}

// FC6, FC7, FC8, FC9 branch sweep: only proven-merged branches are deleted.
{
  const t = build('fc6');
  git(t.A, 'checkout', '-q', '-b', 'wip'); commit(t.A, 'w.txt', 'w\n');
  git(t.A, 'checkout', '-q', '-b', 'closed-pr'); commit(t.A, 'c.txt', 'c\n');
  git(t.A, 'checkout', '-q', '-b', 'extra'); const oldTip = commit(t.A, 'e.txt', 'e\n'); commit(t.A, 'e2.txt', 'e2\n');
  git(t.A, 'branch', 'other-wt', 'main');
  git(t.A, 'worktree', 'add', '-q', path.join(t.root, 'other-wt-dir'), 'other-wt');
  git(t.A, 'checkout', '-q', '-b', 'cur', 'main');
  t.gh.merged.extra = [{ headRefOid: oldTip }]; t.saveGh();
  const r = close(t, ARGS);
  check('FC6 exit 0', r.rc === 0 && r.json && r.json.ok, `rc=${r.rc} out=${r.out} err=${r.err}`);
  const kept = (b) => ((r.json && r.json.kept) || []).find((k) => k.branch === b);
  check('FC6 wip (commit not on origin, no PR) kept unmerged_commits and still exists', kept('wip') && kept('wip').reason === 'unmerged_commits' && hasBranch(t, 'wip'), r.out);
  check('FC7 closed-pr (no merged PR, has a diff) kept and still exists', kept('closed-pr') && hasBranch(t, 'closed-pr'), r.out);
  check('FC8 extra (merged PR head differs from the local tip) kept tip_differs and still exists', kept('extra') && kept('extra').reason === 'tip_differs' && hasBranch(t, 'extra'), r.out);
  check('FC9 current branch, main and a branch checked out in another worktree are never candidates', hasBranch(t, 'cur') && hasBranch(t, 'main') && hasBranch(t, 'other-wt') && !kept('cur') && !kept('main') && !kept('other-wt'), r.out);
}

// FC10 --cleanup-only in a second clone: deletes its local copy of the merged branch only.
{
  const t = build('fc10', { cloneB: true });
  const specBefore = read(t.spec);
  const r = close(t, ['--cleanup-only', '--repo', t.B], t.root);
  check('FC10 exit 0, mode cleanup-only, local copy of the merged branch deleted', r.rc === 0 && r.json && r.json.mode === 'cleanup-only' && r.json.deleted.includes('feature/feat') && !gitOk(t.B, 'rev-parse', '--verify', '--quiet', 'refs/heads/feature/feat'), `rc=${r.rc} out=${r.out} err=${r.err}`);
  check('FC10 no .a1/reservations.json created, spec untouched', !exists(path.join(t.B, '.a1', 'reservations.json')) && read(t.spec) === specBefore);
}

// FC11 run from inside the linked worktree.
{
  const t = build('fc11');
  const before = files(t);
  const r = close(t, ARGS, t.wt);
  check('FC11 exit 1 run_from_worktree, files unchanged', r.rc === 1 && r.json && r.json.reason === 'run_from_worktree' && JSON.stringify(before) === JSON.stringify(files(t)) && exists(t.wt), `rc=${r.rc} out=${r.out}`);
}

// FC12 hostile and malformed arguments exit 2.
{
  const t = build('fc12');
  // a1-fx-lint: allow-data injection payload text under test (argv strings), only asserted on, never run
  const bad = [['--by', '../x', '--pr', '7'], ['--by', SPEC_ID, '--pr', '0'], ['--by', SPEC_ID, '--pr', '12345678'], ['--by', SPEC_ID, '--pr', '7; rm -rf x'], ['--by', SPEC_ID], ['--cleanup-only', '--by', SPEC_ID], ['--cleanup-only', '--check-only'], [...ARGS, '--worktree', '../../etc'], [...ARGS, 'extra']];
  const rcs = bad.map((a) => close(t, a).rc);
  eq('FC12 every bad argument list exits 2', rcs, bad.map(() => 2));
}

// FC13 gh fails during the sweep: nothing is deleted.
{
  const t = build('fc13');
  git(t.A, 'branch', 'merged-b', 'main');
  t.gh.list_fail = true; t.saveGh();
  const r = close(t, ARGS);
  check('FC13 exit 1 gh_failed at the sweep, merged-b not deleted', r.rc === 1 && r.json && r.json.reason === 'gh_failed' && r.json.step === 'sweep' && r.json.deleted.length === 0 && hasBranch(t, 'merged-b'), `rc=${r.rc} out=${r.out}`);
}

// FC14 a resumed partial close: reservation already released, spec still implementing.
{
  const t = build('fc14');
  tools(t.A, t.env, ['code-scope', 'release', '--by', SPEC_ID]);
  const r = close(t, ARGS);
  check('FC14 exit 0 and the spec is done', r.rc === 0 && /\nstatus: done\n/.test(read(t.spec)) && stepResult(r.json, 'release') === 'skipped', `rc=${r.rc} out=${r.out}`);
}

// FC15 spec file missing: spec_not_found before any change.
{
  const t = build('fc15'); rmTreeMust(t.spec);
  const before = files(t);
  const r = close(t, ARGS);
  check('FC15 exit 1 spec_not_found, files byte-equal, worktree still there', r.rc === 1 && r.json && r.json.reason === 'spec_not_found' && JSON.stringify(before) === JSON.stringify(files(t)) && exists(t.wt), `rc=${r.rc} out=${r.out}`);
}

// FC16 an extra gate-log scope in the worktree is recorded too (audit M9).
{
  const t = build('fc16', { extraScopes: ['retro-x'] });
  const r = close(t, ARGS);
  const runsDir = path.join(t.root, 'vault', 'pattern', 'a1-learnings', '_runs');
  const lines = exists(runsDir) ? fs.readdirSync(runsDir).filter((n) => n.endsWith('.jsonl')).map((n) => read(path.join(runsDir, n))).join('\n') : '';
  const scopes = lines.split('\n').filter(Boolean).map((l) => JSON.parse(l).scope).sort();
  check('FC16 exit 0 and the runs file holds retro-x, pr-7 and the spec id', r.rc === 0 && JSON.stringify(scopes) === JSON.stringify(['fx-spec', 'pr-7', 'retro-x']), `rc=${r.rc} scopes=${scopes} out=${r.out} err=${r.err}`);
}

// FC17 a tracked, changed .a1/reservations.json is reported, never committed.
{
  const t = build('fc17');
  git(t.A, 'add', '-f', '.a1/reservations.json'); git(t.A, 'commit', '-q', '-m', 'track reservations');
  const headBefore = git(t.A, 'rev-parse', 'HEAD');
  const r = close(t, ARGS);
  check('FC17 exit 0, stdout names reservations_commit_pending', r.rc === 0 && r.json && r.json.reservations_commit_pending === '.a1/reservations.json', `rc=${r.rc} out=${r.out} err=${r.err}`);
  eq('FC17 git status lists exactly that file (trimmed), HEAD unchanged', [git(t.A, 'status', '--porcelain'), git(t.A, 'rev-parse', 'HEAD')], ['M .a1/reservations.json', headBefore]);
  check('FC17 stderr carries the one-line hint', /feature close: commit \.a1\/reservations\.json on main/.test(r.err), r.err);
}

// FC18 (review fix round 1, SEC-1): rule (b) is git ancestry (tip contained in origin/<base>), never an empty three-dot diff.
// A commit+revert branch and an --allow-empty-commit branch have an empty diff against the base but unmerged commits: kept.
// A fresh branch with no commits has its tip on main (an ancestor of the base): deleting it loses nothing, so it is deleted.
{
  const t = build('fc18');
  git(t.A, 'checkout', '-q', '-b', 'reverted'); commit(t.A, 'r.txt', 'r\n'); git(t.A, 'rm', '-q', 'r.txt'); git(t.A, 'commit', '-q', '-m', 'revert r'); git(t.A, 'checkout', '-q', 'main');
  git(t.A, 'checkout', '-q', '-b', 'emptied'); git(t.A, 'commit', '-q', '--allow-empty', '-m', 'empty work'); git(t.A, 'checkout', '-q', 'main');
  git(t.A, 'branch', 'fresh', 'main');
  git(t.A, 'checkout', '-q', '-b', 'cur', 'main');
  const r = close(t, ARGS);
  const kept = (b) => ((r.json && r.json.kept) || []).find((k) => k.branch === b);
  check('FC18 exit 0', r.rc === 0 && r.json && r.json.ok, `rc=${r.rc} out=${r.out} err=${r.err}`);
  check('FC18 commit+revert branch is kept unmerged_commits and exists', kept('reverted') && kept('reverted').reason === 'unmerged_commits' && hasBranch(t, 'reverted'), r.out);
  check('FC18 --allow-empty commit branch is kept unmerged_commits and exists', kept('emptied') && kept('emptied').reason === 'unmerged_commits' && hasBranch(t, 'emptied'), r.out);
  check('FC18 a fresh branch whose tip is on main (an ancestor of the base) is deleted', r.json && r.json.deleted.includes('fresh') && !hasBranch(t, 'fresh'), r.out);
}

// FC19 (R-MAJOR): the local default branch survives a PR whose base is another branch.
{
  const t = build('fc19'); t.gh.view[7].baseRefName = 'develop'; t.saveGh();
  git(t.A, 'push', '-q', 'origin', 'main:develop'); git(t.A, 'fetch', '-q', 'origin');
  git(t.A, 'checkout', '-q', '-b', 'cur', 'main');
  const r = close(t, ARGS);
  check('FC19 exit 0, main exists and is not in deleted[] (base develop)', r.rc === 0 && r.json && r.json.ok && hasBranch(t, 'main') && !r.json.deleted.includes('main'), `rc=${r.rc} out=${r.out} err=${r.err}`);
}

// FC20 (SEC-5): under an A1_GH_BIN override without the test marker a merged-PR verdict (rule a) only keeps; the JSON says so.
{
  const t = build('fc20');
  git(t.A, 'checkout', '-q', '-b', 'pr-a'); const aTip = commit(t.A, 'a.txt', 'a\n'); git(t.A, 'checkout', '-q', 'main');
  git(t.A, 'branch', 'anc', 'main');
  t.gh.merged['pr-a'] = [{ headRefOid: aTip }]; t.saveGh();
  delete t.env.A1_FEATURE_CLOSE_TEST;
  const r = close(t, ARGS);
  const kept = (b) => ((r.json && r.json.kept) || []).find((k) => k.branch === b);
  check('FC20 exit 0, gh_bin override reported', r.rc === 0 && r.json && r.json.gh_bin === 'override', `rc=${r.rc} out=${r.out} err=${r.err}`);
  check('FC20 merged-PR branch kept (gh_override), git-provable ancestor still deleted', kept('pr-a') && kept('pr-a').reason === 'gh_override' && hasBranch(t, 'pr-a') && r.json.deleted.includes('anc') && !hasBranch(t, 'anc'), r.out);
}
// FC20b a relative A1_GH_BIN is refused (exit 2) before anything runs.
{
  const t = build('fc20b'); t.env.A1_GH_BIN = 'gh.cjs';
  const before = files(t);
  const r = close(t, ARGS);
  check('FC20b relative A1_GH_BIN exits 2, files unchanged', r.rc === 2 && JSON.stringify(before) === JSON.stringify(files(t)) && /absolute/.test(r.err), `rc=${r.rc} err=${r.err}`);
}

// FC21 (SEC-6): the delete is a compare-and-swap on the judged tip; a tip that moved between verdict and delete is kept tip_moved.
{
  const t = build('fc21');
  git(t.A, 'branch', 'aaa', 'main');
  git(t.A, 'checkout', '-q', '-b', 'zzz', 'main'); const moved = commit(t.A, 'z.txt', 'z\n'); git(t.A, 'checkout', '-q', 'main');
  git(t.A, 'checkout', '-q', '-b', 'cur', 'main');
  t.gh.move = { when_head: 'zzz', repo: t.A, branch: 'aaa', to: moved }; t.saveGh();
  const r = close(t, ARGS);
  const kept = (b) => ((r.json && r.json.kept) || []).find((k) => k.branch === b);
  check('FC21 exit 0, aaa (tip moved after the verdict) kept tip_moved, still at the new tip', r.rc === 0 && kept('aaa') && kept('aaa').reason === 'tip_moved' && git(t.A, 'rev-parse', 'refs/heads/aaa') === moved, `rc=${r.rc} out=${r.out} err=${r.err}`);
}

// FC24 (review fix round 2, Samuel MINOR-3): a worktree that appears on a candidate between verdict and delete (the fake gh adds it while it
// answers the LAST verdict) is re-read right before the delete: the branch is kept `checked_out`, never ref-deleted under a live worktree.
// RED on the old code (update-ref -d has no checked-out refusal): aaa deleted.
{
  const t = build('fc24');
  git(t.A, 'branch', 'aaa', 'main');
  git(t.A, 'checkout', '-q', '-b', 'zzz', 'main'); commit(t.A, 'z.txt', 'z\n'); git(t.A, 'checkout', '-q', 'main');
  git(t.A, 'checkout', '-q', '-b', 'cur', 'main');
  t.gh.exec = { when_head: 'zzz', repo: t.A, argv: ['worktree', 'add', '-q', path.join(t.root, 'late-wt'), 'aaa'] }; t.saveGh();
  const r = close(t, ARGS);
  const kept = (b) => ((r.json && r.json.kept) || []).find((k) => k.branch === b);
  check('FC24 exit 0, aaa (worktree appeared after the verdict) kept checked_out, still exists, not in deleted', r.rc === 0 && kept('aaa') && kept('aaa').reason === 'checked_out' && hasBranch(t, 'aaa') && !r.json.deleted.includes('aaa'), `rc=${r.rc} out=${r.out} err=${r.err}`);
}

// FC25 (Reinhard NIT): a ref somebody else removed after the verdict is reported `already_gone` (kept list), not `deleted`, and its
// leftover branch.<name> config section is removed too. RED on the old code: aaa listed in deleted, no already_gone entry.
{
  const t = build('fc25');
  git(t.A, 'branch', 'aaa', 'main'); git(t.A, 'config', 'branch.aaa.remote', 'origin'); git(t.A, 'config', 'branch.aaa.merge', 'refs/heads/aaa');
  git(t.A, 'checkout', '-q', '-b', 'zzz', 'main'); commit(t.A, 'z.txt', 'z\n'); git(t.A, 'checkout', '-q', 'main');
  git(t.A, 'checkout', '-q', '-b', 'cur', 'main');
  t.gh.exec = { when_head: 'zzz', repo: t.A, argv: ['update-ref', '-d', 'refs/heads/aaa'] }; t.saveGh();
  const r = close(t, ARGS);
  const kept = (b) => ((r.json && r.json.kept) || []).find((k) => k.branch === b);
  check('FC25 exit 0, aaa reported already_gone (not deleted), branch config section gone', r.rc === 0 && kept('aaa') && kept('aaa').reason === 'already_gone' && !r.json.deleted.includes('aaa') && !hasBranch(t, 'aaa') && !gitOk(t.A, 'config', '--get', 'branch.aaa.remote'), `rc=${r.rc} out=${r.out} err=${r.err}`);
}

// FC26 (Reinhard NIT): main and master stay protected when origin/HEAD resolves to another branch (develop). RED on the old code:
// the fresh master and main (both ancestors of origin/develop) are deleted.
{
  const t = build('fc26'); t.gh.view[7].baseRefName = 'develop'; t.saveGh();
  git(t.A, 'push', '-q', 'origin', 'main:develop'); git(t.A, 'fetch', '-q', 'origin');
  git(t.A, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/develop');
  git(t.A, 'branch', 'master', 'main');
  git(t.A, 'checkout', '-q', '-b', 'cur', 'main');
  const r = close(t, ARGS);
  const kept = (b) => ((r.json && r.json.kept) || []).find((k) => k.branch === b);
  check('FC26 exit 0, main and master exist and are neither deleted nor kept-listed (origin/HEAD = develop)', r.rc === 0 && r.json && r.json.ok && hasBranch(t, 'main') && hasBranch(t, 'master') && !r.json.deleted.includes('main') && !r.json.deleted.includes('master') && !kept('main') && !kept('master'), `rc=${r.rc} out=${r.out} err=${r.err}`);
}

// FC22 (SEC-7): the head branch name is checked as refs/heads/<name>: @{-1} and a leading dash are refused.
{
  for (const bad of ['@{-1}', '-x']) {
    const t = build('fc22'); git(t.A, 'checkout', '-q', '-b', 'prev'); git(t.A, 'checkout', '-q', 'main');
    t.gh.view[7].headRefName = bad; t.saveGh();
    const before = files(t);
    const r = close(t, ARGS);
    check(`FC22 headRefName ${bad}: exit 1 bad_branch_name, nothing changed`, r.rc === 1 && r.json && r.json.reason === 'bad_branch_name' && JSON.stringify(before) === JSON.stringify(files(t)), `rc=${r.rc} out=${r.out}`);
    rmTree(t.root);
  }
}

// FC23 (SEC-4): --check-only runs the refusals (spec, PR merged, branch name, worktree match) and changes nothing; it does not
// require the remote branch to be gone (the caller deletes it afterwards).
{
  const t = build('fc23'); git(t.wt, 'push', '-q', 'origin', 'feature/feat');
  const before = files(t);
  const r = close(t, [...ARGS, '--check-only']);
  check('FC23 exit 0 mode check-only with the remote branch still present, files byte-equal, worktree still there', r.rc === 0 && r.json && r.json.ok && r.json.mode === 'check-only' && JSON.stringify(before) === JSON.stringify(files(t)) && exists(t.wt) && hasBranch(t, 'feature/feat'), `rc=${r.rc} out=${r.out} err=${r.err}`);
  t.gh.view[7].state = 'OPEN'; t.saveGh();
  const r2 = close(t, [...ARGS, '--check-only']);
  check('FC23 an OPEN PR: exit 1 pr_not_merged', r2.rc === 1 && r2.json && r2.json.reason === 'pr_not_merged', `rc=${r2.rc} out=${r2.out}`);
  rmTreeMust(t.spec);
  const r3 = close(t, [...ARGS, '--check-only']);
  check('FC23 a missing spec: exit 1 spec_not_found', r3.rc === 1 && r3.json && r3.json.reason === 'spec_not_found', `rc=${r3.rc} out=${r3.out}`);
}

// FCP1-FCP10 (feature close advances docs/product): the fixture drives the real `product` CLI (init, add-milestone, add-feature, stage).
const rm = (t) => path.join(t.product, 'ROADMAP.md');
const productBytes = (t) => ['ROADMAP.md', 'NEXT.md', 'index.json', 'CHANGELOG-archive.md'].map((n) => read(path.join(t.product, n)));
const roadmapFeature = (t) => { const m = /\n  - id: 041-fx\n([\s\S]*?)\n  - |\n  - id: 041-fx\n([\s\S]*?)\nnext:/.exec(read(rm(t))); const b = m ? (m[1] || m[2]) : ''; return { stage: (/\n? *stage: (\S+)/.exec(b) || [])[1], status: (/\n? *status: (\S+)/.exec(b) || [])[1], finished: (/finished: (\S+)/.exec(b) || [])[1] }; };
const changelogLines = (t, what) => (read(rm(t)).match(new RegExp(`^- \\*\\*\\d{4}-\\d{2}-\\d{2}\\*\\* — 041-fx -> ${what} `, 'gm')) || []).length;
const commitProduct = (t, msg) => { git(t.A, 'add', 'docs/product'); git(t.A, 'commit', '-q', '-m', msg); };
const stepNames = (j) => j.steps.map((x) => x.step);
const noteOf = (j) => ((j && j.warnings) || []).join('\n');

{
  const t = build('fcp1', { product: true });
  const head = git(t.A, 'rev-parse', 'HEAD');
  const r = close(t, t.args);
  const f = roadmapFeature(t);
  check('FCP1 exit 0, product step done', r.rc === 0 && r.json && r.json.ok && stepResult(r.json, 'product') === 'done', `rc=${r.rc} out=${r.out} err=${r.err}`);
  const today = new Date().toISOString().slice(0, 10);
  check('FCP1 ROADMAP stage done, status done, finished is today, feature.md mirrors it', f.stage === 'done' && f.status === 'done' && f.finished === today && /\nstage: done\n/.test(read(path.join(t.product, 'features', PROD_ID, 'feature.md'))), JSON.stringify(f));
  eq('FCP1 three changelog lines (merge, origin-cleanup, done)', [changelogLines(t, 'merge'), changelogLines(t, 'origin-cleanup'), changelogLines(t, 'done')], [1, 1, 1]);
  const names = stepNames(r.json);
  check('FCP1 step order: release, product, spec', names.indexOf('release') < names.indexOf('product') && names.indexOf('product') < names.indexOf('spec'), names.join(','));
  eq('FCP1 product_commit_pending lists the changed docs/product files', r.json && r.json.product_commit_pending, ['docs/product/NEXT.md', 'docs/product/ROADMAP.md', 'docs/product/features/041-fx/feature.md', 'docs/product/index.json']);
  check('FCP1 warning names docs/product, stderr carries the commit hint', /docs\/product has 4 changed/.test(noteOf(r.json)) && /feature close: commit docs\/product on main/.test(r.err), `${noteOf(r.json)} | ${r.err}`);
  eq('FCP1 HEAD unchanged (nothing committed), spec done', [git(t.A, 'rev-parse', 'HEAD'), /\nstatus: done\n/.test(read(t.spec))], [head, true]);
  // FCP2 a second close is byte-identical.
  const before = [...productBytes(t), ...files(t)];
  const r2 = close(t, t.args);
  check('FCP2 second close: product skipped, every docs/product, registry, reservation and spec byte equal', r2.rc === 0 && stepResult(r2.json, 'product') === 'skipped' && JSON.stringify(before) === JSON.stringify([...productBytes(t), ...files(t)]), `rc=${r2.rc} out=${r2.out}`);
}

// FCP3 no docs/product: skipped silently, no pending key, nothing created.
{
  const t = build('fcp3');
  const r = close(t, ARGS);
  check('FCP3 exit 0, product skipped, no warning about product, no product_commit_pending, no docs/product', r.rc === 0 && stepResult(r.json, 'product') === 'skipped' && !/product/.test(noteOf(r.json)) && r.json.product_commit_pending === undefined && !exists(path.join(t.A, 'docs')), `rc=${r.rc} out=${r.out} err=${r.err}`);
}

// FCP4 docs/product does not list the id: skipped silently, files untouched.
{
  const t = build('fcp4', { product: true });
  fs.writeFileSync(rm(t), read(rm(t)).split('041-fx').join('042-other')); commitProduct(t, 'other id');
  const before = productBytes(t);
  const r = close(t, t.args);
  check('FCP4 exit 0, product skipped without warning, docs/product byte equal, nothing pending', r.rc === 0 && stepResult(r.json, 'product') === 'skipped' && !/product/.test(noteOf(r.json)) && JSON.stringify(before) === JSON.stringify(productBytes(t)) && r.json.product_commit_pending === undefined, `rc=${r.rc} out=${r.out} err=${r.err}`);
}

// FCP5 partially advanced (stage merge): only origin-cleanup and done are called.
{
  const t = build('fcp5', { product: true, stage: 'merge' });
  const r = close(t, t.args);
  eq('FCP5 stage done, no second merge line, one origin-cleanup and one done line', [r.rc, roadmapFeature(t).stage, changelogLines(t, 'merge'), changelogLines(t, 'origin-cleanup'), changelogLines(t, 'done')], [0, 'done', 1, 1, 1]);
}

// FCP6 already done: no call, bytes unchanged, nothing pending.
{
  const t = build('fcp6', { product: true, stage: 'done' });
  const before = productBytes(t);
  const r = close(t, t.args);
  check('FCP6 exit 0, product skipped, docs/product byte equal, nothing pending', r.rc === 0 && stepResult(r.json, 'product') === 'skipped' && JSON.stringify(before) === JSON.stringify(productBytes(t)) && r.json.product_commit_pending === undefined, `rc=${r.rc} out=${r.out} err=${r.err}`);
}

// FCP7 resume after the reservation was released: the product step does not depend on it.
{
  const t = build('fcp7', { product: true });
  tools(t.A, t.env, ['code-scope', 'release', '--by', t.sid]);
  const r = close(t, t.args);
  check('FCP7 release skipped, product done, stage done, spec done', r.rc === 0 && stepResult(r.json, 'release') === 'skipped' && stepResult(r.json, 'product') === 'done' && roadmapFeature(t).stage === 'done' && /\nstatus: done\n/.test(read(t.spec)), `rc=${r.rc} out=${r.out} err=${r.err}`);
}

// FCP8 a failing `product stage` stops before the spec is closed; the re-run resumes. (docs/product made read-only: the stage lock cannot be created.)
{
  const t = build('fcp8', { product: true });
  fs.chmodSync(t.product, 0o555);
  const r = close(t, t.args);
  fs.chmodSync(t.product, 0o755);
  check('FCP8 exit 1 step_failed at product, spec not done, reservation already released', r.rc === 1 && r.json && r.json.reason === 'step_failed' && r.json.step === 'product' && /\nstatus: implementing\n/.test(read(t.spec)) && !/"by": "041-fx"/.test(read(path.join(t.A, '.a1', 'reservations.json')) || ''), `rc=${r.rc} out=${r.out} err=${r.err}`);
  const r2 = close(t, t.args);
  check('FCP8 the re-run exits 0, product stage done, spec done', r2.rc === 0 && roadmapFeature(t).stage === 'done' && /\nstatus: done\n/.test(read(t.spec)), `rc=${r2.rc} out=${r2.out} err=${r2.err}`);
}

// FCP9 a cancelled feature is left alone, with a warning; the spec still closes.
{
  const t = build('fcp9', { product: true });
  const c = tools(t.A, t.env, ['product', 'cancel', '--by', t.sid, '--dir', t.product]);
  commitProduct(t, 'cancel');
  const before = productBytes(t);
  const r = close(t, t.args);
  check('FCP9 cancel fixture ok, exit 0, product skipped with a cancelled warning, docs/product byte equal, spec done', c.status === 0 && r.rc === 0 && stepResult(r.json, 'product') === 'skipped' && /cancelled/.test(noteOf(r.json)) && JSON.stringify(before) === JSON.stringify(productBytes(t)) && /\nstatus: done\n/.test(read(t.spec)), `cancel=${c.status} ${c.stderr} rc=${r.rc} out=${r.out} err=${r.err}`);
}

// FCP11 a legacy done feature (status done, no stage) is not restaged: ROADMAP bytes unchanged, step skipped.
{
  const t = build('fcp11', { product: true });
  fs.writeFileSync(rm(t), read(rm(t)).replace('    status: in-flight\n    stage: verify\n', '    status: done\n    stage: null\n')); commitProduct(t, 'legacy done');
  const before = productBytes(t);
  const r = close(t, t.args);
  check('FCP11 exit 0, product skipped, docs/product byte equal, nothing pending', r.rc === 0 && stepResult(r.json, 'product') === 'skipped' && JSON.stringify(before) === JSON.stringify(productBytes(t)) && r.json.product_commit_pending === undefined, `rc=${r.rc} out=${r.out} err=${r.err}`);
}

// FCP12 docs/product entirely untracked: the whole tree is reported (files, not just the directory).
{
  const t = build('fcp12', { product: true, untrackedProduct: true });
  const r = close(t, t.args);
  eq('FCP12 every docs/product file is listed as pending', r.json && r.json.product_commit_pending, ['docs/product/NEXT.md', 'docs/product/ROADMAP.md', 'docs/product/features/041-fx/feature.md', 'docs/product/index.json']);
}

// FCP10 a changelog that overflows 100 entries rotates into CHANGELOG-archive.md; the new file is reported as pending.
{
  const t = build('fcp10', { product: true });
  const filler = Array.from({ length: 97 }, (_v, i) => `- **2026-11-01** — filler ${i} — fixture`).join('\n');
  fs.writeFileSync(rm(t), read(rm(t)).replace('\n- **', `\n${filler}\n- **`)); commitProduct(t, 'long changelog');
  const r = close(t, t.args);
  check('FCP10 exit 0, CHANGELOG-archive.md exists and is in product_commit_pending', r.rc === 0 && exists(path.join(t.product, 'CHANGELOG-archive.md')) && (r.json.product_commit_pending || []).includes('docs/product/CHANGELOG-archive.md'), `rc=${r.rc} out=${r.out} err=${r.err}`);
}

// FC27 an unreadable reservations registry is not a released scope: the close stops at `stages` and leaves the file and the spec.
{
  const t = build('fc27');
  const registryFile = path.join(t.A, '.a1', 'reservations.json');
  fs.writeFileSync(registryFile, `<<<<<<< HEAD\n${read(registryFile)}`);
  const before = [read(registryFile), read(t.spec)];
  const r = close(t, ARGS);
  check('FC27 exit 1 step_failed at stages', r.rc === 1 && r.json && r.json.reason === 'step_failed' && r.json.step === 'stages', `rc=${r.rc} out=${r.out} err=${r.err}`);
  eq('FC27 registry and spec bytes equal', [read(registryFile), read(t.spec)], before);
  check('FC27 no lock left', !exists(`${registryFile}.lock`));
}

// FC-help `--help` prints the usage only (stdout, exit 0), no error line before it.
{
  for (const flag of ['--help', '-h']) {
    const r = tools(WORK, BASE_ENV, ['feature', 'close', flag]);
    check(`FC-help feature close ${flag}: exit 0, usage on stdout, stderr empty`, r.status === 0 && /^usage: a1-tools feature close /.test(r.stdout) && r.stderr === '', `rc=${r.status} out=${r.stdout} err=${r.stderr}`);
  }
}

done();
