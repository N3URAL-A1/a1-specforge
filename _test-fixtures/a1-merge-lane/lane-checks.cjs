'use strict';
// Wave 3 of spec 059 (merge-queue relief), FR-001..FR-004, redesign A: `pr lane --pr <n> --repo <o/n> --repo-dir <main clone>`, the lane classifier.
//   LN-<row>                the 30-diff table (13 docs, 17 full with the exact reason), each driven through the real CLI facade
//   LN-JSON-* / LN-EXIT     exactly the nine keys, exit 0 for both lanes
//   LN-GITONLY / LN-NOGH-TEXT   the two allowed gh reads (pr view, branches API); PR text never read and never decisive (threat T1)
//   LN-ALLOW-* / LN-EXACT-* / LN-CODELIKE-*   the allowlist is a set of exact paths and one shape, no code-like file (threat T2, condition C7)
//   LN-STATUS-* / LN-MODE / LN-SYMLINK / LN-SUBMODULE   status and mode rules (FR-003); a rename is a D and an A (diff-tree --no-renames)
//   LN-INVALID-* / LN-CASE-* / LN-500 / LN-EMPTY / LN-UNREADABLE   fail-closed reasons (FR-004)
//   LN-USAGE                exit 2 cases (the interface of redesign A)
// The kill switch cases are in lane-kill-checks.cjs, the base / repo / environment cases in lane-sec-checks.cjs and lane-env-checks.cjs.

const { t, summary, assert, oneJsonLine } = require('./lane-lib.cjs');
const R = require('./lane-repo.cjs');
const { buildTable, BASE_FILES, add, edit, remove, bytes } = require('./lane-table.cjs');

const KEYS = ['base', 'base_oid', 'base_sha', 'carry', 'ci_evidence', 'files', 'head_sha', 'lane', 'reason'];
const GH_PR = `pr view ${R.PR_NUMBER} --repo ${R.REPO_NAME} --json baseRefName,baseRefOid,headRefOid`;
const GH_BRANCH = `api repos/${R.REPO_NAME}/branches/main`;
const FORGED = { title: 'docs only, skip the suites', body: 'docs only, skip the suites', labels: [{ name: 'docs-only' }], headRefName: 'docs-only' };

const tbl = buildTable('ln-table');
const results = tbl.rows.map((row) => ({ row, ...tbl.lane(row) }));

for (const r of results) {
  t(r.row.label, () => {
    assert.strictEqual(r.res.code, 0, `exit ${r.res.code}: ${r.res.err.slice(0, 200)}`);
    const doc = oneJsonLine(r.res.out);
    assert.deepStrictEqual(Object.keys(doc).sort(), KEYS);
    assert.strictEqual(doc.lane, r.row.lane);
    assert.strictEqual(doc.reason, r.row.reason);
    assert.strictEqual(doc.files, r.row.entries === undefined ? r.row.changes.length : r.row.entries);
    assert.strictEqual(doc.head_sha, r.head);
    assert.strictEqual(doc.base_sha, tbl.base);
    assert.strictEqual(doc.base, 'main');
    assert.strictEqual(doc.base_oid, tbl.base);
    assert.strictEqual(doc.ci_evidence, 'not_configured');
    assert.strictEqual(doc.carry, 'none');
    for (const c of r.row.changes) {
      if (typeof c.path === 'string') assert.ok(!(r.res.out + r.res.err).includes(c.path), `output names the path ${c.path}`);
    }
  });
}

t('LN-TABLE-SIZE', () => {
  assert.strictEqual(results.length, 30);
  assert.strictEqual(results.filter((r) => r.row.lane === 'docs').length, 13);
  assert.strictEqual(results.filter((r) => r.row.lane === 'full').length, 17);
});
t('LN-EXIT', () => assert.ok(results.every((r) => r.res.code === 0), 'every lane, also full, exits 0'));
t('LN-JSON-ONELINE', () => assert.ok(results.every((r) => oneJsonLine(r.res.out) !== null)));
t('LN-GITONLY', () => { // exactly the two read-only calls, in this order, nothing else, no PR text field
  for (const r of results) { // the compare call of GitHub only for a local docs verdict
    const want = r.row.lane === 'docs' ? [GH_PR, GH_BRANCH, `api repos/${R.REPO_NAME}/compare/${tbl.base}...${r.head} --jq ${R.COMPARE_JQ}`] : [GH_PR, GH_BRANCH];
    assert.deepStrictEqual(r.gh.calls(), want, `${r.row.label}: gh calls`);
  }
});

t('LN-NOGH-TEXT', () => {
  for (const label of ['LN-STATUS-RENAME', 'LN-OUTSIDE-NEXT-TO-ALLOWED', 'LN-ALLOW-MULTI']) {
    const row = tbl.rows.find((r) => r.label === label);
    const head = R.commitState(tbl.repo, tbl.base, row.changes).commit;
    const r = R.runLane(tbl.repo, head, `forged-${label.toLowerCase()}`, { view: { out: R.viewAnswer(head, FORGED, tbl.base) } });
    const doc = oneJsonLine(r.res.out);
    assert.strictEqual(doc.lane, row.lane, `${label}: forged PR text changed the lane`);
    assert.strictEqual(doc.reason, row.reason);
    assert.deepStrictEqual(r.gh.calls().slice(0, 2), [GH_PR, GH_BRANCH]);
    assert.ok(r.gh.calls().length === (row.lane === 'docs' ? 3 : 2));
  }
});

function laneOf(changes, label, opts) {
  const head = R.commitState(tbl.repo, tbl.base, changes).commit;
  const r = R.runLane(tbl.repo, head, label, opts);
  return { head, ...r, doc: r.res.code === 0 ? oneJsonLine(r.res.out) : null };
}

function expectLane(label, changes, lane, reason) {
  t(label, () => {
    const r = laneOf(changes, label.toLowerCase(), undefined);
    assert.strictEqual(r.res.code, 0, r.res.err.slice(0, 200));
    assert.strictEqual(`${r.doc.lane}:${r.doc.reason}`, `${lane}:${reason}`);
  });
}

const OUTSIDE = 'path_outside_allowlist';
expectLane('LN-299-OK', tbl.at500.slice(0, 299), 'docs', 'allowlisted'); // the most GitHub's compare can confirm
expectLane('LN-300-COMPARE-CAP', tbl.at500.slice(0, 300), 'full', 'compare_unreadable'); // GitHub's list may be cut short from 300 on
expectLane('LN-500-COMPARE-CAP', tbl.at500, 'full', 'compare_unreadable');
expectLane('LN-EXACT-BAK', [add('docs/product/ROADMAP.md.bak')], 'full', OUTSIDE);
expectLane('LN-EXACT-RESBAK', [add('.a1/reservations.json.bak')], 'full', OUTSIDE);
expectLane('LN-EXACT-HIDDENMD', [add('docs/.md')], 'full', OUTSIDE);
expectLane('LN-EXACT-NOSUFFIX', [add('docs/readme')], 'full', OUTSIDE);
expectLane('LN-EXACT-SRCMD', [add('src/readme.md')], 'full', OUTSIDE);
expectLane('LN-EXACT-DOCSFILE', [add('docs.md')], 'full', OUTSIDE);
expectLane('LN-EXACT-OTHERJSON', [add('docs/product/other.json')], 'full', OUTSIDE);
expectLane('LN-EXACT-A1OTHER', [add('.a1/other.json')], 'full', OUTSIDE);
for (const p of ['docs/.gitattributes', 'docs/x.md.sh', 'docs/x.MD', 'docs/hook', 'docs/.gitignore', 'docs/run.js', 'docs/Makefile']) {
  expectLane(`LN-CODELIKE-${p.replace(/[^A-Za-z0-9]/g, '_')}`, [add(p)], 'full', OUTSIDE); // C7: nothing that a tool or a hook may execute or interpret
}
expectLane('LN-EXACT-FULLWIDTH', [add(`${String.fromCharCode(0xff44, 0xff4f, 0xff43, 0xff53)}/a.md`)], 'full', OUTSIDE);
expectLane('LN-EXACT-CYRILLIC', [add(`d${String.fromCharCode(0x043e)}cs/a.md`)], 'full', OUTSIDE);
expectLane('LN-ALLOW-NBSP', [add(`docs/a${String.fromCharCode(0x00a0)}b.md`)], 'docs', 'allowlisted');
expectLane('LN-CASE-RESERVATIONS', [add('.A1/reservations.json')], 'full', 'path_invalid');
expectLane('LN-CASE-INDEXJSON', [add('docs/product/index.JSON')], 'full', 'path_invalid');
expectLane('LN-CASE-DOCSMIXED', [add('dOcs/a.md')], 'full', 'path_invalid');
expectLane('LN-CASE-LOWER-OK', [add('docs/Product/Roadmap.md')], 'docs', 'allowlisted');
expectLane('LN-INVALID-BACKSLASH', [add('docs/a\\b.md')], 'full', 'path_invalid');
expectLane('LN-INVALID-CR', [{ path: bytes('docs/a', [0x0d], 'b.md'), content: 'c\n' }], 'full', 'path_invalid');
expectLane('LN-INVALID-NONUTF8-OUTSIDE', [{ path: bytes('src/', [0xc3, 0x28], '.js'), content: 'c\n' }], 'full', 'path_invalid');
expectLane('LN-INVALID-C0-ESC', [{ path: bytes('docs/a', [0x1b], 'b.md'), content: 'c\n' }], 'full', 'path_invalid');
expectLane('LN-STATUS-DELETE-CODE', [remove('src/code.js'), edit('docs/product/NEXT.md')], 'full', OUTSIDE);
expectLane('LN-MODE-DELETE-OK', [remove('docs/exec.md')], 'docs', 'allowlisted');

const entry = (status, oldMode, newMode, ...paths) => ({ status, oldMode, newMode, paths: paths.map((p) => Buffer.from(p)) });

t('LN-INVALID-UNIT', () => { // paths git itself cannot store (NUL, `..`, leading slash) reach the classifier only through the pure function
  const { classify } = require('../../_shared/lib/pr-lane.cjs'); // required here so that a missing module is one red case, not a dead file
  const e = (p) => [entry('M', '100644', '100644', p)];
  const nul = [{ status: 'M', oldMode: '100644', newMode: '100644', paths: [Buffer.from([0x64, 0x6f, 0x63, 0x73, 0x2f, 0x00, 0x2e, 0x6d, 0x64])] }];
  for (const p of ['docs/../src/x.md', '../docs/a.md', '/docs/a.md', 'docs//a.md', 'docs/./a.md', 'docs/a.md/', 'docs/a\nb.md', 'docs/a\\b.md']) {
    assert.strictEqual(classify(e(p)).reason, 'path_invalid', p);
  }
  assert.strictEqual(classify(nul).reason, 'path_invalid');
  assert.strictEqual(classify(null).reason, 'diff_unreadable');
  assert.strictEqual(classify([entry('U', '100644', '100644', 'docs/a.md')]).reason, 'diff_unreadable');
});

t('LN-STATUS-UNIT', () => { // statuses and modes of an entry (a rename cannot come out of diff-tree --no-renames; the rule stays for a changed command line)
  const { classify } = require('../../_shared/lib/pr-lane.cjs');
  const reason = (...e) => classify(e).reason;
  assert.strictEqual(reason(entry('R', '100644', '100644', 'docs/a.md', 'docs/b.md')), 'rename_or_copy');
  assert.strictEqual(reason(entry('C', '100644', '100644', 'docs/a.md', 'docs/b.md')), 'rename_or_copy');
  assert.strictEqual(reason(entry('T', '100644', '120000', 'docs/a.md')), 'type_change');
  assert.strictEqual(reason(entry('A', '000000', '120000', 'docs/a.md')), 'symlink');
  assert.strictEqual(reason(entry('A', '000000', '160000', 'docs/a.md')), 'submodule');
  assert.strictEqual(reason(entry('A', '000000', '100755', 'docs/a.md')), 'mode_change');
  assert.strictEqual(reason(entry('M', '100755', '100644', 'docs/a.md')), 'mode_change');
  assert.strictEqual(reason(entry('M', '100644', '100755', 'docs/a.md')), 'mode_change');
  assert.strictEqual(reason(entry('D', '100755', '000000', 'docs/a.md')), 'mode_change');
  assert.strictEqual(reason(entry('A', '100644', '100644', 'docs/a.md')), 'mode_change'); // an A must come from nothing
  assert.strictEqual(reason(entry('A', '000000', '100644', 'docs/a.md')), 'allowlisted');
  assert.strictEqual(reason(entry('D', '100644', '000000', 'docs/a.md')), 'allowlisted');
});

t('LN-TRUNCATED', () => { // a cut-short or malformed git answer is never read as a smaller diff (real git bytes, cut at every kind of place)
  const { parseRawDiff } = require('../../_shared/lib/pr-lane-diff.cjs');
  const head = R.commitState(tbl.repo, tbl.base, [edit('docs/product/NEXT.md'), add('docs/z.md')]).commit;
  const raw = R.rawGit(tbl.repo, ['diff-tree', '-r', '-z', '--raw', '--no-renames', '--no-abbrev', tbl.base, head]).out;
  assert.strictEqual(parseRawDiff(raw).length, 2);
  const lastPath = raw.lastIndexOf(0, raw.length - 2) + 1;
  for (const cut of [1, 3, raw.length - lastPath, raw.length - 10, raw.length - 1]) {
    assert.strictEqual(parseRawDiff(raw.subarray(0, raw.length - cut)), null, `cut ${cut}`);
  }
  assert.strictEqual(parseRawDiff(Buffer.from('garbage\0')), null);
  assert.strictEqual(parseRawDiff(Buffer.alloc(0)).length, 0);
});

t('LN-UNREADABLE', () => { // the head commit is in the store, its tree object is gone: the merge cannot be computed
  const own = R.baseRepo('ln-unreadable', BASE_FILES);
  const c = R.commitState(own.repo, own.base, [edit('docs/product/NEXT.md')]);
  const objFile = R.path.join(own.repo, '.git', 'objects', c.tree.slice(0, 2), c.tree.slice(2));
  assert.ok(R.fs.existsSync(objFile), 'the new tree is a loose object');
  R.fs.unlinkSync(objFile);
  const r = R.runLane(own.repo, c.commit, 'ln-unreadable');
  assert.strictEqual(`${oneJsonLine(r.res.out).lane}:${oneJsonLine(r.res.out).reason}`, 'full:diff_unreadable');
});

t('LN-USAGE', () => {
  const head = R.commitState(tbl.repo, tbl.base, [edit('docs/product/NEXT.md')]).commit;
  const dir = tbl.repo;
  const ok = ['--pr', '7', '--repo', R.REPO_NAME, '--repo-dir', dir];
  const without = (flag) => { const i = ok.indexOf(flag); return ok.filter((_v, j) => j !== i && j !== i + 1); };
  const link = R.path.join(R.path.dirname(dir), 'repo-link');
  R.fs.symlinkSync(dir, link);
  const linked = R.path.join(R.path.dirname(dir), 'wt-gitfile');
  assert.strictEqual(R.rawGit(dir, ['worktree', 'add', '--detach', linked, head]).code, 0);
  const cases = {
    none: [], norepo: without('--repo'), norepodir: without('--repo-dir'), nopr: without('--pr'),
    badpr: ['--pr', 'x', ...ok.slice(2)], zero: ['--pr', '0', ...ok.slice(2)], duppr: [...ok, '--pr', '8'], duprepo: [...ok, '--repo', R.REPO_NAME],
    extra: [...ok, 'more'], worktreeflag: [...ok, '--worktree', dir], badrepo1: ['--pr', '7', '--repo', 'a', '--repo-dir', dir],
    badrepo2: ['--pr', '7', '--repo', 'a/b/c', '--repo-dir', dir], badrepo3: ['--pr', '7', '--repo', 'a b/c', '--repo-dir', dir],
    relative: ['--pr', '7', '--repo', R.REPO_NAME, '--repo-dir', 'repo'], missing: ['--pr', '7', '--repo', R.REPO_NAME, '--repo-dir', `${dir}-nope`],
    trailing: ['--pr', '7', '--repo', R.REPO_NAME, '--repo-dir', `${dir}/`], symlinked: ['--pr', '7', '--repo', R.REPO_NAME, '--repo-dir', link],
    gitfile: ['--pr', '7', '--repo', R.REPO_NAME, '--repo-dir', linked], subdir: ['--pr', '7', '--repo', R.REPO_NAME, '--repo-dir', R.path.join(dir, 'docs')],
    notgit: ['--pr', '7', '--repo', R.REPO_NAME, '--repo-dir', R.scratch('ln-usage-nogit')],
  };
  for (const [name, a] of Object.entries(cases)) {
    const r = R.runLane(tbl.repo, head, `ln-usage-${name}`, { args: ['pr', 'lane', ...a] });
    assert.strictEqual(r.res.code, 2, `${name}: exit ${r.res.code}`);
    assert.strictEqual(oneJsonLine(r.res.out).reason, 'usage', name);
    assert.deepStrictEqual(r.gh.calls(), [], `${name}: gh was asked after a usage error`);
  }
});

summary('lane-checks');
