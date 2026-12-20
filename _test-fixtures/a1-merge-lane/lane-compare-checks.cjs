'use strict';
// Wave 3 of spec 059, review round 2: the independent check against GitHub's compare, and the clone that is never written.
//   LN-CMP-*      after a local `docs` verdict, `gh api repos/<o>/<n>/compare/<live tip>...<head>` must list the same path set, every path in the
//                 allowlist, fewer than 300 files, known statuses; forged local objects, a path set that differs and an unreadable answer are `full`
//   LN-SCRATCH-*  merge-tree writes into a per-run scratch object directory: a read-only clone still works, its object count never changes,
//                 and the scratch directory is gone after the run
//   LN-STDERR     a failing gh call prints one stderr line with the call's name and nothing of its output
// Every case runs the real CLI facade against real git objects and the recording gh stub.

const os = require('os');
const { t, summary, assert, oneJsonLine } = require('./lane-lib.cjs');
const R = require('./lane-repo.cjs');
const { BASE_FILES, add, edit, remove } = require('./lane-table.cjs');
const { spawnSync } = require('child_process');

const fresh = (label) => R.baseRepo(label, BASE_FILES);
const verdictOf = (r) => { const d = oneJsonLine(r.res.out); return `${d.lane}:${d.reason}`; };
const answer = (files, extra) => ({ out: JSON.stringify({ status: 'ahead', files, ...(extra || {}) }) });
const file = (filename, status, extra) => ({ filename, status: status || 'modified', ...(extra || {}) });

/** A clone with one docs PR; `compare` is what the stub answers to the compare call. */
function prWith(label, compare) {
  const { repo, base } = fresh(label);
  const head = R.commitState(repo, base, [edit('docs/product/NEXT.md'), add('docs/z.md')]).commit;
  return { repo, head, run: (c) => R.runLane(repo, head, label, { compare: c }) };
}

const SAME = [file('docs/product/NEXT.md'), file('docs/z.md', 'added')];

t('LN-CMP-AGREES', () => {
  const p = prWith('ln-cmp-ok');
  const r = p.run(answer(SAME));
  assert.strictEqual(verdictOf(r), 'docs:allowlisted');
  assert.strictEqual(oneJsonLine(r.res.out).files, 2);
  assert.strictEqual(r.gh.calls().length, 3);
  assert.ok(/^api repos\/N3URAL-A1\/a1-specforge\/compare\/[0-9a-f]{40}\.\.\.[0-9a-f]{40} --jq /.test(r.gh.calls()[2]));
  assert.ok(r.gh.calls()[2].endsWith(` --jq ${R.COMPARE_JQ}`), 'the answer is projected at the source (the 1 MiB cap of the gh read)');
});

t('LN-CMP-LONG-NAMES-299', () => { // 299 files with long names: the projected answer (about 600 KB) stays under the gh cap and the lane stays docs
  const { repo, base } = fresh('ln-cmp-long');
  const dir = ['docs', ...Array.from({ length: 7 }, (_v, i) => String.fromCharCode(97 + i).repeat(250))].join('/');
  const names = Array.from({ length: 299 }, (_v, i) => `${dir}/f${i}.md`);
  const head = R.commitState(repo, base, names.map(add)).commit;
  const compare = answer(names.map((n) => file(n, 'added')));
  assert.ok(compare.out.length > 500 * 1024 && compare.out.length < 1024 * 1024, `answer size ${compare.out.length}`);
  assert.strictEqual(verdictOf(R.runLane(repo, head, 'ln-cmp-long', { compare })), 'docs:allowlisted');
});

t('LN-CMP-UNPROJECTED-SHAPE', () => { // what a plain projection (or no projection) would give: previous_filename null, other fields
  const { repo, base } = fresh('ln-cmp-unproj');
  const head = R.commitState(repo, base, [edit('docs/product/NEXT.md')]).commit;
  const run = (f) => verdictOf(R.runLane(repo, head, 'ln-cmp-unproj', { compare: answer([f]) }));
  assert.strictEqual(run({ filename: 'docs/product/NEXT.md', status: 'modified', previous_filename: null }), 'full:compare_unreadable');
  assert.strictEqual(run({ filename: 'docs/product/NEXT.md', status: 'modified', previous_filename: null, sha: 'a'.repeat(40), additions: 1 }), 'full:compare_unreadable');
  assert.strictEqual(run({ filename: 'docs/product/NEXT.md', status: 'modified' }), 'docs:allowlisted');
});

t('LN-CMP-FORGED-LOCAL-OBJECTS', () => { // the host store says docs only (a forged head tree), GitHub lists the code file the PR really changes
  const { repo, base } = fresh('ln-cmp-forged');
  const head = R.commitState(repo, base, [edit('docs/product/NEXT.md')]).commit;
  const r = R.runLane(repo, head, 'ln-cmp-forged', { compare: answer([file('docs/product/NEXT.md'), file('x.cjs', 'added')]) });
  assert.strictEqual(verdictOf(r), 'full:compare_mismatch');
  assert.strictEqual(oneJsonLine(r.res.out).head_sha, head);
});

t('LN-CMP-FEWER-THAN-LOCAL', () => assert.strictEqual(verdictOf(prWith('ln-cmp-fewer').run(answer([file('docs/z.md', 'added')]))), 'full:compare_mismatch'));
t('LN-CMP-MORE-DOCS-THAN-LOCAL', () => assert.strictEqual(verdictOf(prWith('ln-cmp-more').run(answer([...SAME, file('docs/extra.md', 'added')]))), 'full:compare_mismatch'));
t('LN-CMP-OTHER-PATH-SAME-COUNT', () => assert.strictEqual(verdictOf(prWith('ln-cmp-other').run(answer([file('docs/product/NEXT.md'), file('docs/y.md', 'added')]))), 'full:compare_mismatch'));
t('LN-CMP-EMPTY-LIST', () => assert.strictEqual(verdictOf(prWith('ln-cmp-empty').run(answer([]))), 'full:compare_mismatch'));
t('LN-CMP-OUTSIDE-ALLOWLIST', () => {
  for (const [i, name] of ['x.cjs', 'docs/x.md.sh', 'docs/x.MD', 'docs/.gitattributes', 'src/code.js', 'docs/a\\b.md', '../docs/a.md', 'Docs/a.md'].entries()) {
    assert.strictEqual(verdictOf(prWith(`ln-cmp-out${i}`).run(answer([...SAME, file(name, 'added')]))), 'full:compare_mismatch', name);
  }
});

t('LN-CMP-PREVIOUS-FILENAME', () => { // a rename: both names are paths of the change
  const { repo, base } = fresh('ln-cmp-rename');
  const head = R.commitState(repo, base, [remove('docs/a.md'), add('docs/b.md')]).commit;
  const run = (c) => verdictOf(R.runLane(repo, head, 'ln-cmp-rename', { compare: c }));
  assert.strictEqual(run(answer([file('docs/b.md', 'renamed', { previous_filename: 'docs/a.md' })])), 'docs:allowlisted');
  assert.strictEqual(run(answer([file('docs/b.md', 'renamed', { previous_filename: 'src/code.js' })])), 'full:compare_mismatch');
  assert.strictEqual(run(answer([file('docs/b.md', 'renamed', { previous_filename: 7 })])), 'full:compare_unreadable');
  assert.strictEqual(run(answer([file('docs/b.md', 'added'), file('docs/a.md', 'removed')])), 'docs:allowlisted');
});

t('LN-CMP-300-FILES', () => {
  const many = (n) => Array.from({ length: n }, (_v, i) => file(`docs/gen/g${i}.md`, 'added'));
  const { repo, base } = fresh('ln-cmp-300');
  const head = R.commitState(repo, base, many(299).map((f) => add(f.filename))).commit;
  assert.strictEqual(verdictOf(R.runLane(repo, head, 'ln-cmp-299', { compare: answer(many(299)) })), 'docs:allowlisted');
  assert.strictEqual(verdictOf(R.runLane(repo, head, 'ln-cmp-300', { compare: answer(many(300)) })), 'full:compare_unreadable');
  assert.strictEqual(verdictOf(R.runLane(repo, head, 'ln-cmp-301', { compare: answer(many(301)) })), 'full:compare_unreadable');
});

t('LN-CMP-UNREADABLE', () => {
  const p = prWith('ln-cmp-bad');
  const bad = [{ out: '', rc: 1 }, { out: 'not json', rc: 0 }, { out: '', rc: 0 }, { out: '[]', rc: 0 }, { out: 'null', rc: 0 }, { out: '{}', rc: 0 },
    { out: '{"files":null}', rc: 0 }, { out: '{"files":{}}', rc: 0 }, { out: '{"files":"x"}', rc: 0 },
    answer([file('docs/product/NEXT.md'), null]), answer([file('docs/product/NEXT.md'), 'docs/z.md']),
    answer([{ filename: 'docs/product/NEXT.md' }, file('docs/z.md', 'added')]), // no status
    answer([file('docs/product/NEXT.md', 'changed'), file('docs/z.md', 'added')]),
    answer([file('docs/product/NEXT.md', 'copied'), file('docs/z.md', 'added')]),
    answer([file('docs/product/NEXT.md', 'unchanged'), file('docs/z.md', 'added')]),
    answer([{ status: 'modified' }, file('docs/z.md', 'added')]), // no filename
    answer([file(7), file('docs/z.md', 'added')])];
  for (const [i, c] of bad.entries()) assert.strictEqual(verdictOf(p.run(c)), 'full:compare_unreadable', `answer ${i}`);
});

t('LN-CMP-ONLY-FOR-DOCS', () => { // a local verdict of full never asks GitHub, and a bad compare answer cannot make it docs
  const { repo, base } = fresh('ln-cmp-skip');
  const head = R.commitState(repo, base, [edit('src/code.js')]).commit;
  const r = R.runLane(repo, head, 'ln-cmp-skip', { compare: answer([file('docs/product/NEXT.md')]) });
  assert.strictEqual(verdictOf(r), 'full:path_outside_allowlist');
  assert.strictEqual(r.gh.calls().length, 2);
});

function objectCount(repo) {
  return R.rawGit(repo, ['count-objects', '-v']).out.toString().split('\n').filter((l) => /^(count|in-pack):/.test(l)).join(',');
}

t('LN-SCRATCH-CLONE-UNCHANGED', () => { // merge-tree writes tree objects: they must land in the scratch directory, not in the clone
  const { repo, base } = fresh('ln-scratch-count');
  R.setRef(repo, 'refs/heads/main', R.commitState(repo, base, [edit('docs/product/ROADMAP.md')]).commit);
  const head = R.commitState(repo, base, [edit('docs/product/NEXT.md')]).commit; // a real merge: the result tree is new
  const before = objectCount(repo);
  const r = R.runLane(repo, head, 'ln-scratch-count', { baseOid: base });
  assert.strictEqual(verdictOf(r), 'docs:allowlisted');
  assert.strictEqual(objectCount(repo), before, 'the run wrote objects into the clone');
  assert.strictEqual(R.rawGit(repo, ['fsck', '--no-dangling']).code, 0);
});

t('LN-SCRATCH-READONLY-CLONE', () => {
  const { repo, base } = fresh('ln-scratch-ro');
  R.setRef(repo, 'refs/heads/main', R.commitState(repo, base, [edit('docs/product/ROADMAP.md')]).commit);
  const head = R.commitState(repo, base, [edit('docs/product/NEXT.md')]).commit;
  const objects = R.path.join(repo, '.git', 'objects');
  const chmod = (mode) => assert.strictEqual(spawnSync('chmod', ['-R', mode, objects]).status, 0);
  chmod('a-w');
  try {
    if (process.getuid() === 0) { // root writes anywhere: the case would prove nothing
      console.log('SKIP  LN-SCRATCH-READONLY-CLONE precondition: uid 0 can write into a read-only directory');
      return;
    }
    let denied = '';
    try { R.fs.writeFileSync(R.path.join(objects, 'probe-write'), 'x'); } catch (e) { denied = e.code; }
    assert.strictEqual(denied, 'EACCES', 'precondition: a write into the clone objects dir must fail');
    const r = R.runLane(repo, head, 'ln-scratch-ro', { baseOid: base });
    assert.strictEqual(verdictOf(r), 'docs:allowlisted', r.res.err.slice(0, 200));
  } finally { chmod('u+w'); }
});

t('LN-SCRATCH-REMOVED', () => { // the run's own scratch directory is gone, also after a refusal; nothing else of the temp dir is touched
  const { repo, base } = fresh('ln-scratch-gone');
  const head = R.commitState(repo, base, [edit('docs/product/NEXT.md')]).commit;
  const mine = R.scratch('ln-scratch-tmp');
  const keep = R.path.join(mine, 'pr-lane-keepme');
  R.fs.mkdirSync(keep);
  const ids = () => R.fs.readdirSync(mine).filter((n) => n.startsWith('pr-lane-'));
  const run = (opts) => R.runLane(repo, head, 'ln-scratch-gone', { env: { TMPDIR: mine }, ...opts });
  assert.strictEqual(verdictOf(run({})), 'docs:allowlisted');
  assert.deepStrictEqual(ids(), ['pr-lane-keepme'], 'a scratch dir was left behind, or the neighbour was removed');
  assert.strictEqual(verdictOf(run({ view: { out: '', rc: 1 } })), 'full:ref_unresolved');
  assert.deepStrictEqual(ids(), ['pr-lane-keepme']);
  assert.strictEqual(verdictOf(run({ repoName: 'evil/x' })), 'full:repo_not_allowed');
  assert.deepStrictEqual(ids(), ['pr-lane-keepme']);
  assert.ok(os.tmpdir().length > 0);
});

t('LN-SCRATCH-GUARD', () => { // only a directory this run created (below the temp dir, prefixed) is ever removed
  const lib = require('../../_shared/lib/pr-lane-diff.cjs');
  const mine = R.scratch('ln-scratch-guard');
  const foreign = R.path.join(mine, 'pr-lane-foreign'); // prefixed, but not directly below the temp dir
  const plain = R.path.dirname(mine); // the guard root: directly below the temp dir, but not prefixed
  assert.strictEqual(R.path.dirname(plain), R.fs.realpathSync(os.tmpdir()), 'precondition: the guard root sits directly below the temp dir');
  assert.ok(!R.path.basename(plain).startsWith('pr-lane-'), 'precondition: the guard root is not prefixed');
  R.fs.mkdirSync(foreign);
  lib.disposeGitCtx({ scratch: foreign });
  lib.disposeGitCtx({ scratch: plain });
  assert.ok(R.fs.existsSync(foreign) && R.fs.existsSync(plain), 'a directory that is not a run scratch dir was removed');
});

t('LN-STDERR', () => { // one stderr line with the name of the failing call, nothing of what the call printed
  const { repo, base } = fresh('ln-stderr');
  const head = R.commitState(repo, base, [edit('docs/product/NEXT.md')]).commit;
  const lines = (r) => r.res.err.split('\n').filter((l) => l.startsWith('pr lane: gh call failed'));
  const view = R.runLane(repo, head, 'ln-stderr-view', { view: { out: '', err: 'SECRET-TOKEN-ABC', rc: 1 } });
  assert.deepStrictEqual(lines(view), ['pr lane: gh call failed: pr view']);
  assert.ok(!view.res.err.includes('SECRET-TOKEN-ABC') && !view.res.out.includes('SECRET-TOKEN-ABC'));
  const branch = R.runLane(repo, head, 'ln-stderr-branch', { branch: { out: '', rc: 1 } });
  assert.deepStrictEqual(lines(branch), ['pr lane: gh call failed: api branches']);
  const compare = R.runLane(repo, head, 'ln-stderr-cmp', { compare: { out: '', rc: 1 } });
  assert.deepStrictEqual(lines(compare), ['pr lane: gh call failed: api compare']);
  assert.deepStrictEqual(lines(R.runLane(repo, head, 'ln-stderr-ok')), []);
});

summary('lane-compare-checks');
