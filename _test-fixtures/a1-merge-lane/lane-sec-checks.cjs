'use strict';
// Wave 3 of spec 059, redesign A (conditions C1-C4): the base, the repository and the merge, as far as gh and the object store decide them.
//   LN-SEC1-*   the diff target is the LIVE base tip (gh branches API); a stale local ref never matters; an older baseRefOid is fine while it is
//               contained in the live tip, a baseRefOid that is not contained is base_stale, objects missing from the store are not_fetched
//   LN-SEC3-*   only a base in PR_LANE_BASES takes the docs lane; revision syntax in a base name never reaches gh or git
//   LN-REPO-*   only a repository in PR_LANE_REPOS is read
//   LN-STATE-*  a clone with grafts, shallow, alternates, replace refs, commondir, local attributes or a config key outside the allowlist is suspect
//   LN-MERGE-*  what GitHub's squash applies: conflicts, criss-cross history, unrelated history
// Every case runs the real CLI facade against real git objects and a recording gh stub.

const { t, summary, assert, oneJsonLine } = require('./lane-lib.cjs');
const R = require('./lane-repo.cjs');
const { BASE_FILES, add, edit, remove } = require('./lane-table.cjs');

const GH_PR = `pr view ${R.PR_NUMBER} --repo ${R.REPO_NAME} --json baseRefName,baseRefOid,headRefOid`;
const UNKNOWN = 'c'.repeat(40);
const verdictOf = (r) => { const d = oneJsonLine(r.res.out); return `${d.lane}:${d.reason}`; };
const fresh = (label) => R.baseRepo(label, BASE_FILES);

t('LN-SEC1-STALE-REVERT', () => { // fix F is on the live main; the local refs are old; the PR reverts F and touches a doc
  const { repo, base } = fresh('ln-sec1');
  const fix = R.commitState(repo, base, [add('src/fix.js')]).commit;
  R.setRef(repo, 'refs/heads/main', fix);
  R.setRef(repo, 'refs/remotes/origin/main', base); // stale: it must not matter
  const head = R.commitState(repo, fix, [remove('src/fix.js'), edit('docs/product/NEXT.md')]).commit;
  assert.strictEqual(R.rawGit(repo, ['diff', '--name-only', base, head]).out.toString().trim(), 'docs/product/NEXT.md', 'precondition: against the stale ref the PR looks like a docs diff');
  const r = R.runLane(repo, head, 'ln-sec1-revert', { baseOid: fix });
  assert.strictEqual(verdictOf(r), 'full:path_outside_allowlist');
  assert.strictEqual(oneJsonLine(r.res.out).base_sha, fix);
});

t('LN-SEC1-OLD-BASEOID-DOCS', () => { // baseRefOid is older than the live tip: a pure docs PR is still docs (the squash applies it onto the live tip)
  const { repo, base } = fresh('ln-sec1-old');
  const live = R.commitState(repo, base, [edit('src/code.js')]).commit;
  R.setRef(repo, 'refs/heads/main', live);
  const head = R.commitState(repo, base, [edit('docs/product/NEXT.md')]).commit;
  const doc = oneJsonLine(R.runLane(repo, head, 'ln-sec1-old', { baseOid: base }).res.out);
  assert.strictEqual(`${doc.lane}:${doc.reason}:${doc.base_sha}:${doc.base_oid}:${doc.files}`, `docs:allowlisted:${live}:${base}:1`);
});

t('LN-SEC1-NOT-ANCESTOR', () => {
  const { repo, base } = fresh('ln-sec1-anc');
  const side = R.commitState(repo, base, [add('src/side.js')]).commit; // a commit of another line: the live tip does not contain it
  R.setRef(repo, 'refs/heads/main', R.commitState(repo, base, [edit('src/code.js')]).commit);
  const head = R.commitState(repo, base, [edit('docs/product/NEXT.md')]).commit;
  assert.strictEqual(verdictOf(R.runLane(repo, head, 'ln-sec1-anc', { baseOid: side })), 'full:base_stale');
});

t('LN-SEC1-NOT-FETCHED', () => { // the caller fetches and retries
  const { repo, base } = fresh('ln-sec1-nf');
  const head = R.commitState(repo, base, [edit('docs/product/NEXT.md')]).commit;
  assert.strictEqual(verdictOf(R.runLane(repo, head, 'ln-sec1-nf-oid', { baseOid: UNKNOWN })), 'full:not_fetched');
  const live = R.runLane(repo, head, 'ln-sec1-nf-live', { live: UNKNOWN });
  assert.strictEqual(verdictOf(live), 'full:not_fetched');
  assert.strictEqual(oneJsonLine(live.res.out).base_sha, UNKNOWN);
});

t('LN-SEC1-FORGED-HEAD', () => { // a head the store does not know (not fetched, or invented)
  const { repo } = fresh('ln-sec1-head');
  assert.strictEqual(verdictOf(R.runLane(repo, UNKNOWN, 'ln-sec1-head')), 'full:not_fetched'); // the same reason as a missing base: fetch and retry
});

t('LN-SEC3-RETARGET', () => { // the PR targets another branch: nothing else is asked
  const { repo, base } = fresh('ln-sec3');
  const head = R.commitState(repo, base, [edit('docs/product/NEXT.md')]).commit;
  const r = R.runLane(repo, head, 'ln-sec3', { view: { out: R.viewAnswer(head, undefined, base, 'release') } });
  const doc = oneJsonLine(r.res.out);
  assert.strictEqual(`${doc.lane}:${doc.reason}:${doc.base}:${doc.base_oid}:${doc.head_sha}:${doc.base_sha}`, `full:base_not_allowed:release:${base}:${head}:`);
  assert.deepStrictEqual(r.gh.calls(), [GH_PR], 'the branches API was asked for a base that is not allowed');
});

t('LN-SEC3-BADBASE', () => { // revision syntax or URL syntax in a base name: refused before it can reach the branches API URL or git
  const { repo, base } = fresh('ln-sec3-bad');
  const head = R.commitState(repo, base, [edit('docs/product/NEXT.md')]).commit;
  const names = ['-x', 'a b', '../x', 'a..b', 'a/', 'a//b', 'a.', 'x.lock', '', 'a;b', 'main~0', 'main^0', 'main@{0}', 'main^{}', 'main^{commit}', 'main:x', 'main?x=1', 'main#x', 'main%2f', 'main/../x'];
  for (const [i, name] of names.entries()) {
    const r = R.runLane(repo, head, `ln-badbase${i}`, { view: { out: R.viewAnswer(head, undefined, base, name) } });
    assert.strictEqual(oneJsonLine(r.res.out).reason, 'ref_unresolved', `base name ${JSON.stringify(name)}`);
    assert.deepStrictEqual(r.gh.calls(), [GH_PR], `base name ${JSON.stringify(name)}: more than the PR read`);
  }
});

t('LN-REF-GH', () => {
  const { repo, base } = fresh('ln-ref-gh');
  const head = R.commitState(repo, base, [edit('docs/product/NEXT.md')]).commit;
  const sha = 'a'.repeat(40);
  const prBad = [{ out: '', rc: 1 }, { out: 'not json', rc: 0 }, { out: '[]', rc: 0 }, { out: '{}', rc: 0 },
    { out: JSON.stringify({ baseRefName: 'main', baseRefOid: base, headRefOid: 'xyz' }), rc: 0 },
    { out: JSON.stringify({ baseRefName: 'main', headRefOid: sha }), rc: 0 },
    { out: JSON.stringify({ baseRefName: 'main', baseRefOid: 'XYZ', headRefOid: sha }), rc: 0 }];
  for (const [i, view] of prBad.entries()) assert.strictEqual(verdictOf(R.runLane(repo, head, `ln-ref-pr${i}`, { view })), 'full:ref_unresolved', `pr view answer ${i}`);
  const branchBad = [{ out: '', rc: 1 }, { out: 'not json', rc: 0 }, { out: '{}', rc: 0 }, { out: '{"commit":{}}', rc: 0 }, { out: '{"commit":null}', rc: 0 },
    { out: '{"commit":{"sha":"xyz"}}', rc: 0 }, { out: '[]', rc: 0 }];
  for (const [i, branch] of branchBad.entries()) assert.strictEqual(verdictOf(R.runLane(repo, head, `ln-ref-br${i}`, { branch })), 'full:ref_unresolved', `branches answer ${i}`);
});

t('LN-REPO-NOT-ALLOWED', () => {
  const { repo, base } = fresh('ln-repo');
  const head = R.commitState(repo, base, [edit('docs/product/NEXT.md')]).commit;
  for (const name of ['evil/repo', 'n3ural-a1/a1-specforge', 'N3URAL-A1/a1-specforge2', 'N3URAL-A1/other', 'a/b']) {
    const r = R.runLane(repo, head, 'ln-repo-bad', { repoName: name });
    assert.strictEqual(verdictOf(r), 'full:repo_not_allowed', name);
    assert.deepStrictEqual(r.gh.calls(), [], `${name}: gh was asked about a repository that is not allowed`);
  }
  const other = R.runLane(repo, head, 'ln-repo-harness', { repoName: 'N3URAL-A1/ai-harness' });
  assert.strictEqual(verdictOf(other), 'docs:allowlisted');
  assert.ok(other.gh.calls()[0].includes('--repo N3URAL-A1/ai-harness'), 'gh is told the repository explicitly');
  assert.ok(other.gh.calls()[1].startsWith('api repos/N3URAL-A1/ai-harness/branches/main'));
});

function twoCommits(repo) {
  const list = R.rawGit(repo, ['rev-list', '--all']).out.toString().trim().split('\n');
  return [list[0], R.commitState(repo, list[0], [add('docs/other.md')]).commit];
}

const writeIn = (rel, text) => (repo, g) => R.fs.writeFileSync(R.path.join(g, rel), text);
const TAMPERS = [
  ['SHALLOW', writeIn('shallow', `${'a'.repeat(40)}\n`)],
  ['GRAFTS', writeIn('info/grafts', '')],
  ['ALTERNATES', writeIn('objects/info/alternates', '/nonexistent\n')],
  ['HTTP-ALTERNATES', writeIn('objects/info/http-alternates', 'http://example.invalid/\n')],
  ['COMMONDIR', writeIn('commondir', '../other\n')],
  ['CONFIG-UNREADABLE', writeIn('config', '[core\n\tbare = false\n')], // git cannot list it: any doubt counts
  ['INFO-ATTRIBUTES', writeIn('info/attributes', '* diff=x\n')],
  ['INFO-ATTRIBUTES-DOCS', writeIn('info/attributes', '.a1/phases/*/GOAL.md merge=union\ndocs/** merge=ours\n')],
  ['INFO-ATTRIBUTES-DIR', (repo, g) => R.fs.mkdirSync(R.path.join(g, 'info', 'attributes'))],
  ['REPLACE-LOOSE', (repo) => { const [a, b] = twoCommits(repo); R.rawGit(repo, ['replace', a, b]); }],
  ['REPLACE-PACKED', (repo) => { const [a, b] = twoCommits(repo); R.rawGit(repo, ['replace', a, b]); R.rawGit(repo, ['pack-refs', '--all']); }],
  ...[['core.fsmonitor', '/bin/false'], ['include.path', '/dev/null'], ['includeIf.gitdir:/x.path', '/dev/null'], ['extensions.worktreeConfig', 'true'],
    ['core.worktree', '/'], ['core.hooksPath', '/dev/null'], ['diff.external', '/bin/false'], ['diff.ignoreSubmodules', 'all'], ['remote.origin.promisor', 'true'],
    ['filter.x.clean', 'cat'], ['uploadpack.packObjectsHook', '/bin/false'], ['url.x.insteadOf', 'y'], ['protocol.file.allow', 'always'], ['merge.x.driver', 'cat'],
    ['branch.main.pushRemote', 'x'], ['branch.main.rebase', 'true'], ['gc.auto.x', '1'], ['core.attributesFile', '/dev/null'], ['core.sshCommand', '/bin/false'], ['remote.origin.pushurl', 'x'], ['alias.x', '!true']]
    .map(([k, v]) => [`CONFIG-${k.replace(/[^A-Za-z0-9]/g, '_')}`, (repo) => R.rawGit(repo, ['config', k, v])]),
];

for (const [name, tamper] of TAMPERS) {
  t(`LN-STATE-${name}`, () => {
    const { repo, base } = fresh('ln-state');
    const head = R.commitState(repo, base, [edit('docs/product/NEXT.md')]).commit;
    assert.strictEqual(verdictOf(R.runLane(repo, head, 'ln-state-pre')), 'docs:allowlisted', 'precondition: the clean clone is fine');
    tamper(repo, R.path.join(repo, '.git'));
    const r = R.runLane(repo, head, 'ln-state');
    assert.strictEqual(verdictOf(r), 'full:repo_state_suspect');
    assert.deepStrictEqual(r.gh.calls(), [], 'gh was asked about a clone that is not plain');
  });
}

t('LN-STATE-REAL-CLONE-ATTRIBUTES', () => { // the union-merge lines the real main clone carries stay fine
  const { repo, base } = fresh('ln-state-attr');
  const head = R.commitState(repo, base, [edit('docs/product/NEXT.md')]).commit;
  R.fs.writeFileSync(R.path.join(repo, '.git', 'info', 'attributes'), '.a1/phases/*/observations.jsonl merge=union\n.a1/phases/*/GOAL.md merge=union\n');
  assert.strictEqual(verdictOf(R.runLane(repo, head, 'ln-state-attr')), 'docs:allowlisted');
});

t('LN-STATE-ALLOWED-CONFIG', () => { // what a normal clone carries stays fine
  const { repo, base } = fresh('ln-state-ok');
  const head = R.commitState(repo, base, [edit('docs/product/NEXT.md')]).commit;
  const keys = [['remote.origin.url', 'https://github.com/N3URAL-A1/a1-specforge.git'], ['remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*'],
    ['branch.main.remote', 'origin'], ['branch.main.merge', 'refs/heads/main'], ['branch.feature/x.vscode-merge-base', 'origin/main'], ['gc.auto', '0'],
    ['user.name', 'x'], ['user.email', 'x@example.invalid'], ['core.symlinks', 'true'], ['core.ignorecase', 'false'], ['core.precomposeunicode', 'true']];
  for (const [k, v] of keys) assert.strictEqual(R.rawGit(repo, ['config', k, v]).code, 0, k);
  assert.strictEqual(verdictOf(R.runLane(repo, head, 'ln-state-ok')), 'docs:allowlisted');
});

t('LN-MERGE-CONFLICT', () => { // live main and the PR change the same file differently: GitHub cannot squash it
  const { repo, base } = fresh('ln-merge-conflict');
  R.setRef(repo, 'refs/heads/main', R.commitState(repo, base, [{ path: 'docs/product/NEXT.md', content: 'live\n' }]).commit);
  const head = R.commitState(repo, base, [{ path: 'docs/product/NEXT.md', content: 'pr\n' }]).commit;
  assert.strictEqual(verdictOf(R.runLane(repo, head, 'ln-merge-conflict', { baseOid: base })), 'full:merge_conflict');
});

t('LN-MERGE-CRISSCROSS', () => { // two merge bases: the merge machinery handles it, and here the result equals the live tip
  const { repo, base } = fresh('ln-merge-cc');
  const a1 = R.commitState(repo, base, [edit('docs/product/ROADMAP.md')]);
  const a2 = R.commitState(repo, base, [edit('docs/product/NEXT.md')]);
  const merge = (p1, p2) => R.rawGit(repo, ['commit-tree', a1.tree, '-m', 'm', '-p', p1, '-p', p2]).out.toString().trim();
  const m1 = merge(a1.commit, a2.commit);
  const m2 = merge(a2.commit, a1.commit);
  R.setRef(repo, 'refs/heads/main', m1);
  assert.strictEqual(R.rawGit(repo, ['merge-base', '--all', m1, m2]).out.toString().trim().split('\n').length, 2, 'precondition: two merge bases');
  assert.strictEqual(verdictOf(R.runLane(repo, m2, 'ln-merge-cc', { baseOid: a1.commit })), 'full:empty_diff');
});

t('LN-MERGE-UNRELATED', () => { // a head with no common history with the live tip
  const { repo, base } = fresh('ln-merge-unrel');
  const orphan = R.commitState(repo, '', [edit('docs/product/NEXT.md')]).commit;
  assert.strictEqual(verdictOf(R.runLane(repo, orphan, 'ln-merge-unrel', { baseOid: base })), 'full:diff_unreadable');
});

summary('lane-sec-checks');
