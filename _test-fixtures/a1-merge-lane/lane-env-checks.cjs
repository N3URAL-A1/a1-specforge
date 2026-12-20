'use strict';
// Wave 3 of spec 059, redesign A: what runs, with which argv and environment, and how long.
//   LN-ENV         the real child processes: argv and environment of every git call (a shim logs them, then runs the real git)
//   LN-GH-ISOLATION  gh runs in a neutral cwd with HOME, PATH and the token variables only, and is told the repository explicitly
//   LN-OLDGIT-*    a git without --attr-source, or without merge-tree --write-tree (the shim answers 129), still gives the same verdicts
//   LN-R2-*        a BOM or an invisible character in a path is path_invalid (never stripped, never allowlisted), checked on the raw bytes
//   LN-BIG-*       500 entries of 4 KiB paths and an output over the cap are too_many_files, never diff_unreadable
//   LN-DEADLINE-*  one deadline for the whole call chain: a sleeping gh or git cannot run past what is left

const { t, summary, assert, oneJsonLine } = require('./lane-lib.cjs');
const R = require('./lane-repo.cjs');
const { buildTable, BASE_FILES, add, edit, bytes } = require('./lane-table.cjs');
const lib = require('../../_shared/lib/pr-lane-diff.cjs');

const BIG_PATH_CHARS = 4080;
const WIDE_PATH_CHARS = 8000;
const OVER_CAP_ENTRIES = 2100;
const SOFT_LIMIT_MS = 3000;
const GIT_VERBS = new Set(['rev-parse', 'config', 'cat-file', 'merge-base', 'merge-tree', 'diff-tree']);
const PINNED_ENV = ['GIT_ATTR_NOSYSTEM=1', 'GIT_CONFIG_GLOBAL=/dev/null', 'GIT_CONFIG_NOSYSTEM=1', 'GIT_GRAFT_FILE=/dev/null', 'GIT_NO_LAZY_FETCH=1',
  'GIT_NO_REPLACE_OBJECTS=1', 'GIT_OPTIONAL_LOCKS=0', 'GIT_TERMINAL_PROMPT=0'];

const verdictOf = (r) => { const d = oneJsonLine(r.res.out); return `${d.lane}:${d.reason}`; };
const fresh = (label) => R.baseRepo(label, BASE_FILES);

t('LN-ENV', () => {
  const own = buildTable('ln-env');
  const shim = R.gitShim('ln-env-shim');
  const planted = { GIT_DIR: '/nonexistent-gitdir', GIT_EXTERNAL_DIFF: '/bin/false', GIT_WORK_TREE: '/nonexistent-wt', GIT_INDEX_FILE: '/nonexistent-idx',
    GIT_ALTERNATE_OBJECT_DIRECTORIES: '/nonexistent-alt', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'x', GIT_OBJECT_DIRECTORY: '/nonexistent-obj' };
  const row = own.rows.find((r) => r.label === 'LN-ALLOW-MULTI');
  const r = own.lane(row, { env: { ...planted, PATH: shim.path } });
  assert.strictEqual(oneJsonLine(r.res.out).lane, 'docs', 'the planted GIT_* variables must not reach git');
  const calls = shim.calls();
  assert.ok(calls.length >= 6, `git calls: ${calls.length}`);
  const verbs = new Set(calls.map(R.verbOf));
  assert.ok([...verbs].every((v) => GIT_VERBS.has(v)), `verbs: ${[...verbs].join(',')}`);
  for (const v of ['rev-parse', 'config', 'cat-file', 'merge-base', 'merge-tree', 'diff-tree']) assert.ok(verbs.has(v), `verb ${v} never ran`);
  for (const c of calls) {
    const toks = R.tokensOf(c);
    assert.strictEqual(toks[0], `--git-dir=${own.repo}/.git`, 'no work tree: the git dir is named, nothing else');
    for (const f of [`--attr-source=${lib.EMPTY_TREE}`, '--no-pager']) assert.ok(toks.includes(f), `missing ${f}`);
    for (const k of ['core.commitGraph=false', 'core.multiPackIndex=false', 'core.fsmonitor=false']) assert.ok(toks.includes(k) && toks[toks.indexOf(k) - 1] === '-c', `missing -c ${k}`);
    assert.ok(c.includes('PWD /\n'), 'git must run in the neutral cwd');
    const env = c.split('\n').filter((l) => l.startsWith('ENV GIT_')).map((l) => l.slice(4)).sort();
    const objdir = env.find((l) => l.startsWith('GIT_OBJECT_DIRECTORY='));
    assert.ok(objdir && /^GIT_OBJECT_DIRECTORY=.*\/pr-lane-[^/]+$/.test(objdir) && !objdir.includes('/nonexistent'), `object dir: ${objdir}`);
    assert.ok(env.includes(`GIT_ALTERNATE_OBJECT_DIRECTORIES=${own.repo}/.git/objects`), 'the clone objects are the alternate');
    assert.deepStrictEqual(env.filter((l) => !/^GIT_(OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES)=/.test(l)), PINNED_ENV, 'the git environment is exactly the pinned one');
    assert.ok(c.includes('ENV HOME=/nonexistent'), 'HOME leaked');
  }
  const flags = (verb) => R.tokensOf(calls.find((c) => R.verbOf(c) === verb));
  for (const f of ['-r', '-z', '--raw', '--no-renames', '--no-abbrev']) assert.ok(flags('diff-tree').includes(f), `diff-tree ${f}`);
  for (const f of ['--write-tree', '--no-messages']) assert.ok(flags('merge-tree').includes(f), `merge-tree ${f}`);
  assert.ok(flags('config').includes('--no-includes'), 'config listing must not follow includes');
  assert.ok(!calls.some((c) => R.tokensOf(c).includes('--all')), 'the merge-base fallback ran on a git that has merge-tree');
});

t('LN-GH-ISOLATION', () => {
  const { repo, base } = fresh('ln-gh-iso');
  const head = R.commitState(repo, base, [edit('docs/product/NEXT.md')]).commit;
  const evil = { GH_REPO: 'evil/repo', GH_HOST: 'evil.example.invalid', GH_ENTERPRISE_TOKEN: 'x', GITHUB_ENTERPRISE_TOKEN: 'x', GH_CONFIG_DIR: '/tmp/evil', GH_DEBUG: '1',
    GH_PATH: '/tmp/evil', GH_TOKEN: 'tok-1', GITHUB_TOKEN: 'tok-2', GH_PAGER: 'evil', GH_EDITOR: 'evil', GH_PROMPT_DISABLED: '1' };
  const r = R.runLane(repo, head, 'ln-gh-iso', { env: evil });
  assert.strictEqual(verdictOf(r), 'docs:allowlisted');
  const names = [...new Set(r.gh.env().map((l) => l.split('=')[0]))];
  assert.deepStrictEqual(names.filter((n) => /^(GH_|GITHUB_)/.test(n)).sort(), ['GH_TOKEN', 'GITHUB_TOKEN']);
  assert.ok(names.includes('HOME') && names.includes('PATH'), 'gh needs HOME and PATH');
  assert.ok(r.gh.env().includes('GH_TOKEN=tok-1'), 'the token is passed through');
  assert.deepStrictEqual([...new Set(r.gh.pwds())], ['/'], 'gh must run in a neutral cwd');
  assert.strictEqual(r.gh.calls().length, 3); // pr view, branches, compare (a local docs verdict)
  assert.ok(r.gh.calls().every((c) => c.includes(`repos/${R.REPO_NAME}/`) || c.includes(`--repo ${R.REPO_NAME}`)));
  assert.ok(r.gh.calls()[0].includes(`--repo ${R.REPO_NAME}`));
});

t('LN-OLDGIT-ATTR', () => { // no --attr-source in this git: probed once, then left out
  const { repo, base } = fresh('ln-oldgit-attr');
  const head = R.commitState(repo, base, [edit('docs/product/NEXT.md')]).commit;
  const shim = R.gitShim('ln-oldgit-attr-shim', { noAttr: true });
  assert.strictEqual(verdictOf(R.runLane(repo, head, 'ln-oldgit-attr', { env: { PATH: shim.path } })), 'docs:allowlisted');
  const calls = shim.calls();
  assert.ok(R.tokensOf(calls[0]).some((x) => x.startsWith('--attr-source')), 'the probe must try the option');
  assert.ok(calls.slice(1).every((c) => !c.includes('--attr-source')), 'the option was used after the probe failed');
});

t('LN-OLDGIT-MERGETREE', () => { // no merge-tree --write-tree: the single merge base against the head gives the same verdicts
  const own = buildTable('ln-oldgit-mt');
  const shim = R.gitShim('ln-oldgit-mt-shim', { failVerbs: ['merge-tree'] });
  for (const label of ['LN-ALLOW-MULTI', 'LN-ALLOW-DELETE', 'LN-STATUS-RENAME', 'LN-SYMLINK', 'LN-EMPTY', 'LN-SUBMODULE', 'LN-OUTSIDE-NEXT-TO-ALLOWED', 'LN-MODE-CHANGE']) {
    const row = own.rows.find((x) => x.label === label);
    const r = own.lane(row, { env: { PATH: shim.path } });
    assert.strictEqual(verdictOf(r), `${row.lane}:${row.reason}`, label);
  }
  const verbs = shim.calls().filter((c) => R.verbOf(c) === 'merge-base' && R.tokensOf(c).includes('--all'));
  assert.ok(verbs.length >= 8, 'the fallback must use merge-base --all');
});

t('LN-OLDGIT-CRISSCROSS-UNRELATED', () => {
  const { repo, base } = fresh('ln-oldgit-cc');
  const a1 = R.commitState(repo, base, [edit('docs/product/ROADMAP.md')]);
  const a2 = R.commitState(repo, base, [edit('docs/product/NEXT.md')]);
  const merge = (p1, p2) => R.rawGit(repo, ['commit-tree', a1.tree, '-m', 'm', '-p', p1, '-p', p2]).out.toString().trim();
  const m1 = merge(a1.commit, a2.commit);
  R.setRef(repo, 'refs/heads/main', m1);
  const shim = R.gitShim('ln-oldgit-cc-shim', { failVerbs: ['merge-tree'] });
  assert.strictEqual(verdictOf(R.runLane(repo, merge(a2.commit, a1.commit), 'ln-oldgit-cc', { baseOid: a1.commit, env: { PATH: shim.path } })), 'full:merge_base_ambiguous');
  const orphan = R.commitState(repo, '', [edit('docs/product/NEXT.md')]).commit;
  assert.strictEqual(verdictOf(R.runLane(repo, orphan, 'ln-oldgit-orphan', { baseOid: a1.commit, env: { PATH: shim.path } })), 'full:ref_unresolved');
});

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const u = (code) => String.fromCharCode(code);

for (const [label, p] of [
  ['BOM-DOCS', bytes(BOM, 'docs/x.md')], ['BOM-RESERVATIONS', bytes(BOM, '.a1/reservations.json')], ['BOM-INDEX', bytes(BOM, 'docs/product/index.json')],
  ['MID-BOM', bytes('docs/a', BOM, 'b.md')],
  ['C1-0080', bytes(`docs/a${u(0x80)}b.md`)], ['C1-0085', bytes(`docs/a${u(0x85)}b.md`)], ['C1-009F', bytes(`docs/a${u(0x9f)}b.md`)],
  ['ZW-200B', bytes(`docs/a${u(0x200b)}b.md`)], ['ZW-200F', bytes(`docs/a${u(0x200f)}b.md`)], ['LS-2028', bytes(`docs/a${u(0x2028)}b.md`)],
  ['PS-2029', bytes(`docs/a${u(0x2029)}b.md`)], ['BIDI-202A', bytes(`docs/a${u(0x202a)}b.md`)], ['BIDI-202E', bytes(`docs/a${u(0x202e)}b.md`)],
  ['BIDI-2066', bytes(`docs/a${u(0x2066)}b.md`)], ['BIDI-2069', bytes(`docs/a${u(0x2069)}b.md`)], ['DEL-007F', bytes(`docs/a${u(0x7f)}b.md`)],
  ['C0-US-001F', bytes('docs/a', [0x1f], 'b.md')], ['C0-TAB-0009', bytes('docs/a', [0x09], 'b.md')],
]) {
  t(`LN-R2-${label}`, () => {
    const { repo, base } = fresh('ln-r2');
    const head = R.commitState(repo, base, [{ path: p, content: 'c\n' }]).commit;
    assert.strictEqual(verdictOf(R.runLane(repo, head, `ln-r2-${label.toLowerCase()}`)), 'full:path_invalid');
  });
}
t('LN-R2-ADJACENT-OK', () => { // the code points next to the ranges stay ordinary path characters
  const { repo, base } = fresh('ln-r2-ok');
  const names = [`docs/a${u(0xa0)}b.md`, `docs/a${u(0x2010)}b.md`, `docs/a${u(0x202f)}b.md`, `docs/a${u(0x2065)}b.md`, `docs/a${u(0x206a)}b.md`];
  const head = R.commitState(repo, base, names.map(add)).commit;
  assert.strictEqual(verdictOf(R.runLane(repo, head, 'ln-r2-ok')), 'docs:allowlisted');
});

function bigCase(label, n, want, chars) {
  t(label, () => {
    const { repo, base } = fresh(label.toLowerCase());
    const blobSha = R.blob(repo, 'x\n');
    const changes = Array.from({ length: n }, (_v, i) => ({ path: `docs/${'a'.repeat(chars || BIG_PATH_CHARS)}${i}.md`, sha: blobSha }));
    const head = R.commitState(repo, base, changes).commit;
    assert.strictEqual(verdictOf(R.runLane(repo, head, label.toLowerCase())), want);
  });
}
bigCase('LN-BIG-500-PATHS', 501, 'full:too_many_files');
bigCase('LN-BIG-OVERFLOW', OVER_CAP_ENTRIES, 'full:too_many_files');
// exactly 500 entries of very long paths: 4 MB of git output is legitimate (the diff is read in full: the verdict is then GitHub's compare cap, not an overflow)
bigCase('LN-BIG-500-OK', 500, 'full:compare_unreadable', WIDE_PATH_CHARS);

const { ghRead } = require('../../_shared/lib/pr-lane.cjs');

function withGh(script, fn) {
  const dir = R.scratch('ln-deadline');
  const bin = R.path.join(dir, 'gh');
  R.fs.writeFileSync(bin, script, { mode: 0o755 });
  const before = process.env.A1_GH_BIN;
  process.env.A1_GH_BIN = bin;
  try { return fn(dir); } finally { if (before === undefined) delete process.env.A1_GH_BIN; else process.env.A1_GH_BIN = before; }
}

t('LN-DEADLINE-GH', () => { // a sleeping gh is cut at the deadline; the second call of the chain finds nothing left and does not start
  withGh('#!/bin/bash\nexec sleep 20\n', () => {
    const deadline = lib.createDeadline(1000);
    const t0 = Date.now();
    assert.strictEqual(ghRead(['pr', 'view'], deadline), null);
    const first = Date.now() - t0;
    assert.ok(first < SOFT_LIMIT_MS, `the first call took ${first} ms`);
    const t1 = Date.now();
    assert.strictEqual(ghRead(['pr', 'view'], deadline), null);
    assert.ok(Date.now() - t1 < 500, 'the second call ran past the spent deadline');
  });
});

t('LN-DEADLINE-GIT-SLEEP', () => { // a sleeping git is cut at what is left of the deadline, not at a fresh timeout
  const { repo } = fresh('ln-deadline-sleep');
  const dir = R.scratch('ln-deadline-shim');
  R.fs.writeFileSync(R.path.join(dir, 'git'), '#!/bin/bash\nexec sleep 20\n', { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${dir}:${before}`;
  try {
    const t0 = Date.now();
    const ctx = lib.createGitCtx(repo, lib.createDeadline(800));
    assert.strictEqual(lib.commitExists(ctx, 'a'.repeat(40)), false);
    assert.ok(Date.now() - t0 < SOFT_LIMIT_MS, 'the sleeping git ran past the deadline');
    lib.disposeGitCtx(ctx);
  } finally { process.env.PATH = before; }
});

t('LN-DEADLINE-GIT', () => { // the same chain object bounds git: a spent deadline means no git call at all
  const { repo, base } = fresh('ln-deadline-git');
  const spent = lib.createGitCtx(repo, lib.createDeadline(-1));
  const live = lib.createGitCtx(repo, lib.createDeadline(lib.LANE_DEADLINE_MS));
  assert.strictEqual(lib.commitExists(spent, base), false);
  assert.strictEqual(lib.commitExists(live, base), true);
  lib.disposeGitCtx(spent);
  lib.disposeGitCtx(live);
  assert.strictEqual(lib.LANE_DEADLINE_MS, 25000);
});

summary('lane-env-checks');
void BASE_FILES;
