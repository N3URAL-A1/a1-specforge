'use strict';
// Wave 6, review round 1 (spec 059 FR-017..FR-019): refs that are not a history, removed or rewritten changelog lines, the earlier head clock,
// write failures, the project path, stray files below features/, VISION.md from the head ref, the `next` cursor, an invalid old roadmap and
// the "no field values in stdout" rule. Same oracle and helpers as regen-checks.cjs.

const fs = require('fs');
const path = require('path');
const L = require('./regen-lib.cjs');

const { t, assert, summary, git, cli, buildPair, regen, parsed, printed, sameMap, hashes, treeHash, variantOn, editFile, DAY2, DAY3, PRODUCT_REL } = L;

const add = (id, title) => ['add-feature', '--id', id, '--milestone', 'm1', '--title', title, '--goal', `goal ${id}`];
const log = (entry) => ['changelog', '--entry', entry, '--why', 'because'];
const PAIR = { a: [add('003-gamma', 'Gamma')], b: [add('004-delta', 'Delta')], dayA: DAY2, dayB: DAY3 };
const rm = (d) => path.join(d, 'ROADMAP.md');
const entryLines = (d) => fs.readFileSync(rm(d), 'utf8').split('\n').filter((l) => L.ENTRY_RE.test(l));

t('RG-REFS-ANCESTOR an old base that is not an ancestor of both other refs is exit 2 ref_not_ancestor, nothing written', () => {
  const p = buildPair('rv-ancestor', PAIR);
  const before = treeHash(p.repo);
  for (const refs of [{ old: p.A, base: p.A, head: p.H }, { old: p.H, base: p.A, head: p.H }, { old: p.H, base: p.H, head: p.A }]) {
    const r = regen(p, ['--write'], refs);
    assert.strictEqual(r.code, 2, `exit ${r.code}: ${r.out.slice(0, 200)}`);
    assert.strictEqual(parsed(r).result, 'ref_not_ancestor');
  }
  assert.strictEqual(treeHash(p.repo), before);
});

const CHANGE_CASES = [
  { label: 'head-removed', side: 'head', fn: (d) => editFile(rm(d), /^- \*\*\d{4}-\d{2}-\d{2}\*\* — project initialized.*\n/m, '') },
  { label: 'head-rewritten', side: 'head', fn: (d) => editFile(rm(d), /(— project initialized — )scaffolded by `product init`/, '$1rewritten text') },
  { label: 'base-removed', side: 'base', fn: (d) => editFile(rm(d), /^- \*\*\d{4}-\d{2}-\d{2}\*\* — project initialized.*\n/m, '') },
  { label: 'base-rewritten', side: 'base', fn: (d) => editFile(rm(d), /(— project initialized — )scaffolded by `product init`/, '$1rewritten text') },
];

for (const c of CHANGE_CASES) {
  t(`RG-CONFLICT-CHANGELOG ${c.label}: a changelog line one side removed or rewrote is exit 1 conflict body.changelog, nothing written`, () => {
    const p = buildPair(`rv-cl-${c.label}`, PAIR);
    const sha = variantOn(p, c.fn);
    const refs = c.side === 'head' ? { old: p.O, base: p.A, head: sha } : { old: p.O, base: sha, head: p.H };
    const before = treeHash(p.repo);
    const r = regen(p, ['--write'], refs);
    assert.strictEqual(r.code, 1, `exit ${r.code}: ${r.out.slice(0, 200)}`);
    const j = parsed(r);
    assert.strictEqual(j.result, 'conflict');
    assert.ok(j.conflicts.some((x) => x.id === 'ROADMAP.md' && x.field === 'body.changelog'), JSON.stringify(j.conflicts));
    assert.strictEqual(treeHash(p.repo), before);
  });
}

t('RG-HEADCLOCK the head ran on an earlier day than the base: window date-ordered, generated and updated the later of the two', () => {
  const p = buildPair('rv-headclock', { a: [log('a note')], b: [log('b note')], dayA: DAY3, dayB: DAY2 });
  assert.strictEqual(regen(p, ['--write']).code, 0);
  const dates = entryLines(path.join(p.repo, PRODUCT_REL)).map((l) => l.slice(4, 14));
  assert.deepStrictEqual(dates, [...dates].sort(), 'window not date-ordered');
  const dir = path.join(p.repo, PRODUCT_REL);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')).generated, DAY3);
  assert.ok(/^updated: 2026-12-03$/m.test(fs.readFileSync(rm(dir), 'utf8')));
  assert.ok(/^updated: 2026-12-03$/m.test(fs.readFileSync(path.join(dir, 'NEXT.md'), 'utf8')));
  assert.notDeepStrictEqual(hashes(p.repo).get('ROADMAP.md'), p.expected.get('ROADMAP.md'), 'serial and merge are expected to differ here (order of the lines)');
});

t('RG-WRITEFAIL a write that cannot happen (NEXT.md is a symlink in the worktree) is exit 2 write_failed, one JSON line, no stderr, nothing written', () => {
  const p = buildPair('rv-writefail', PAIR);
  const dir = path.join(p.repo, PRODUCT_REL);
  fs.unlinkSync(path.join(dir, 'NEXT.md'));
  fs.symlinkSync('ROADMAP.md', path.join(dir, 'NEXT.md'));
  const before = treeHash(p.repo);
  const r = regen(p, ['--write']);
  assert.strictEqual(r.code, 2, `exit ${r.code}: ${r.out.slice(0, 200)}`);
  assert.strictEqual(parsed(r).result, 'write_failed');
  assert.strictEqual(r.err, '');
  assert.strictEqual(treeHash(p.repo), before);
  assert.ok(!fs.readdirSync(dir).some((n) => n.includes('.lock')), 'lock left');
});

t('RG-WRITEFAIL-DIR a docs/product directory that cannot be written ends exit 2 write_failed too (the transaction helper ends the process itself)', () => {
  const p = buildPair('rv-writefail-dir', PAIR);
  const dir = path.join(p.repo, PRODUCT_REL);
  fs.chmodSync(dir, 0o500);
  try {
    const r = regen(p, ['--write']);
    assert.strictEqual(r.code, 2, `exit ${r.code}: ${r.out.slice(0, 200)}`);
    assert.strictEqual(parsed(r).result, 'write_failed');
    assert.strictEqual(r.err, '');
  } finally {
    fs.chmodSync(dir, 0o700);
  }
});

t('RG-WRITEFAIL-INNER a feature directory that cannot be written fails inside the transaction helper (process.exit + stderr there): exit 2 write_failed, one JSON line', () => {
  const p = buildPair('rv-writefail-inner', { a: [['stage', '--by', '001-alpha', '--set', 'started']], b: [add('004-delta', 'Delta')], dayA: DAY2, dayB: DAY3 });
  const dir = path.join(p.repo, PRODUCT_REL, 'features', '001-alpha');
  fs.chmodSync(dir, 0o500);
  try {
    const r = regen(p, ['--write']);
    assert.strictEqual(r.code, 2, `exit ${r.code}: ${r.out.slice(0, 200)}`);
    assert.strictEqual(parsed(r).result, 'write_failed');
    assert.strictEqual(r.err, '');
  } finally {
    fs.chmodSync(dir, 0o700);
  }
});

t('RG-WRITEFAIL-LINKDIR a feature directory that is a link is exit 2 write_failed before any write, the link target stays unchanged', () => {
  const p = buildPair('rv-writefail-linkdir', { a: [['stage', '--by', '001-alpha', '--set', 'started']], b: [add('004-delta', 'Delta')], dayA: DAY2, dayB: DAY3 });
  const feats = path.join(p.repo, PRODUCT_REL, 'features');
  const real = path.join(p.repo, 'elsewhere');
  fs.renameSync(path.join(feats, '001-alpha'), real);
  fs.symlinkSync(real, path.join(feats, '001-alpha'));
  const before = treeHash(real);
  const r = regen(p, ['--write']);
  assert.strictEqual(r.code, 2, `exit ${r.code}: ${r.out.slice(0, 200)}`);
  assert.strictEqual(parsed(r).result, 'write_failed');
  assert.strictEqual(treeHash(real), before);
  assert.ok(!fs.existsSync(path.join(feats, '004-delta')), 'a file was written before the refusal');
});

t('RG-UNION-COUNT a line the head writes that the old base already had counts again (count-based, not a set)', () => {
  const same = ['changelog', '--entry', 'project initialized', '--why', 'scaffolded by `product init`'];
  const p = buildPair('rv-count', { a: [log('a note')], b: [same], dayA: DAY2, dayB: L.DAY0, noSerial: true }); // DAY0 = the day of init: the same line text
  assert.strictEqual(regen(p, ['--write']).code, 0);
  const hits = entryLines(path.join(p.repo, PRODUCT_REL)).filter((l) => l.includes('project initialized — scaffolded by'));
  assert.strictEqual(hits.length, 2, 'the repeated line was dropped');
});

t('RG-PROJECT --project must be the top level of the work tree: a subdirectory is exit 2 project_not_toplevel', () => {
  const p = buildPair('rv-project', PAIR);
  const before = treeHash(p.repo);
  const base = ['product', 'merge-regen', '--old-base', p.O, '--base', p.A, '--head', p.H];
  const sub = cli(p.repo, [...base, '--project', path.join(p.repo, 'docs')]);
  assert.strictEqual(sub.code, 2);
  assert.strictEqual(parsed(sub).result, 'project_not_toplevel');
  assert.strictEqual(cli(p.repo, [...base, '--project', p.repo, '--write']).code, 0);
  assert.notStrictEqual(treeHash(p.repo), before);
});

t('RG-STRAY a plain file below features/ (.DS_Store) is skipped, in the refs and on disk', () => {
  const p = buildPair('rv-stray', PAIR);
  const head = variantOn(p, (d) => fs.writeFileSync(path.join(d, 'features', '.DS_Store'), 'x'), p.H);
  fs.writeFileSync(path.join(p.repo, PRODUCT_REL, 'features', '.DS_Store'), 'x');
  const r = regen(p, ['--write'], { old: p.O, base: p.A, head });
  assert.strictEqual(r.code, 0, `exit ${r.code}: ${r.out.slice(0, 200)}`);
  assert.strictEqual(regen(p, ['--check'], { old: p.O, base: p.A, head }).code, 0);
});

const VISION = '---\nschema_version: 1\ntype: vision\nproject: demo\ntitle: Demo vision\nupdated: 2026-12-02\npillars:\n  - id: p1\n    title: One\n---\n\nVision.\n';

t('RG-VISION-REFS VISION.md for index.json comes from the head ref: a different file in the worktree changes nothing', () => {
  const p = buildPair('rv-vision', PAIR);
  const head = variantOn(p, (d) => fs.writeFileSync(path.join(d, 'VISION.md'), VISION), p.H);
  const refs = { old: p.O, base: p.A, head };
  const clean = printed(parsed(regen(p, [], refs)));
  fs.writeFileSync(path.join(p.repo, PRODUCT_REL, 'VISION.md'), VISION.replace('Demo vision', 'Local junk').replace('id: p1', 'id: junk'));
  sameMap(printed(parsed(regen(p, [], refs))), clean);
  assert.strictEqual(regen(p, ['--write'], refs).code, 0);
  assert.ok(JSON.parse(fs.readFileSync(path.join(p.repo, PRODUCT_REL, 'index.json'), 'utf8')).vision.pillars.some((x) => x.id === 'p1'), 'vision of the head ref missing');
});

t('RG-NEXT a merged `next` that points at a cancelled feature is recomputed by the CLI rule (first eligible, else null)', () => {
  const prep = (r) => L.editFile(path.join(r, PRODUCT_REL, 'ROADMAP.md'), /^next: null$/m, 'next: 001-alpha');
  const p = buildPair('rv-next', { prep, a: [['cancel', '--by', '001-alpha', '--reason', 'x']], b: [['cancel', '--by', '002-beta', '--reason', 'y']], dayA: DAY2, dayB: DAY3 });
  assert.strictEqual(regen(p, ['--write']).code, 0);
  assert.ok(/^next: null$/m.test(fs.readFileSync(rm(path.join(p.repo, PRODUCT_REL)), 'utf8')), 'next not recomputed');
  sameMap(hashes(p.repo), p.expected);
});

t('RG-NEXT-DONE the head moved the cursor, the base finished the next feature: recomputed over the merged features, equal to the serial CLI (null)', () => {
  const prep = (r) => L.editFile(path.join(r, PRODUCT_REL, 'ROADMAP.md'), /^next: null$/m, 'next: 001-alpha');
  const p = buildPair('rv-next-done', { prep, a: [['stage', '--by', '002-beta', '--set', 'done']], b: [['cancel', '--by', '001-alpha', '--reason', 'y']], dayA: DAY2, dayB: DAY3 });
  assert.strictEqual(regen(p, ['--write']).code, 0);
  assert.ok(/^next: null$/m.test(fs.readFileSync(rm(path.join(p.repo, PRODUCT_REL)), 'utf8')), 'next not recomputed');
  sameMap(hashes(p.repo), p.expected);
});

t('RG-REFS-MERGEBASE an old base that is an ancestor but not the merge base (O^) is exit 2 ref_not_ancestor, nothing written', () => {
  const p = buildPair('rv-mergebase', PAIR);
  const older = git(p.repo, ['rev-parse', `${p.O}^`]).out.trim();
  const before = treeHash(p.repo);
  const r = regen(p, ['--write'], { old: older, base: p.A, head: p.H });
  assert.strictEqual(r.code, 2, `exit ${r.code}: ${r.out.slice(0, 200)}`);
  assert.strictEqual(parsed(r).result, 'ref_not_ancestor');
  assert.strictEqual(treeHash(p.repo), before);
});

t('RG-REFS-MULTIBASE a criss-cross history (two merge bases) is exit 2 ref_not_ancestor for either old base, nothing written', () => {
  const p = buildPair('rv-multibase', PAIR);
  const x = variantOn(p, (d) => fs.writeFileSync(path.join(d, '..', '..', 'x.txt'), 'x\n'));
  const y = variantOn(p, (d) => fs.writeFileSync(path.join(d, '..', '..', 'y.txt'), 'y\n'));
  const merge = (from, other) => {
    assert.strictEqual(git(p.repo, ['checkout', '-q', '-f', '--detach', from]).code, 0);
    const m = git(p.repo, ['merge', '-q', '--no-edit', other]);
    assert.strictEqual(m.code, 0, m.err);
    return git(p.repo, ['rev-parse', 'HEAD']).out.trim();
  };
  const m1 = merge(x, y);
  const m2 = merge(y, x);
  git(p.repo, ['checkout', '-q', '-f', 'pr-b']);
  assert.strictEqual(git(p.repo, ['merge-base', '--all', m1, m2]).out.trim().split('\n').length, 2, 'fixture is not a criss-cross');
  const before = treeHash(p.repo);
  for (const old of [x, y]) {
    const r = regen(p, ['--write'], { old, base: m1, head: m2 });
    assert.strictEqual(r.code, 2, `exit ${r.code}: ${r.out.slice(0, 200)}`);
    assert.strictEqual(parsed(r).result, 'ref_not_ancestor');
  }
  assert.strictEqual(treeHash(p.repo), before);
});

t('RG-AUDITS-NAME an audits/ file the CLI would not read (a name outside the pattern) is exit 2 path_outside_set, not skipped', () => {
  const p = buildPair('rv-audits', PAIR);
  const head = variantOn(p, (d) => { fs.mkdirSync(path.join(d, 'audits')); fs.writeFileSync(path.join(d, 'audits', 'bad name.md'), 'x\n'); }, p.H);
  const before = treeHash(p.repo);
  const r = regen(p, ['--write'], { old: p.O, base: p.A, head });
  assert.strictEqual(r.code, 2, `exit ${r.code}: ${r.out.slice(0, 200)}`);
  assert.strictEqual(parsed(r).result, 'path_outside_set');
  assert.strictEqual(treeHash(p.repo), before);
});

t('RG-AUDITS-SKIP entries below audits/ that the CLI does not read (other extension, sub-directory) are skipped, the answer equals the one without them', () => {
  const p = buildPair('rv-audits-skip', PAIR);
  const clean = variantOn(p, (d) => fs.writeFileSync(path.join(d, '..', '..', 'h1.txt'), 'x\n'), p.H);
  const noisy = variantOn(p, (d) => {
    fs.mkdirSync(path.join(d, 'audits', 'sub'), { recursive: true });
    fs.writeFileSync(path.join(d, 'audits', 'notes.txt'), 'x\n');
    fs.writeFileSync(path.join(d, 'audits', 'sub', 'deep.md'), 'x\n');
    fs.writeFileSync(path.join(d, '..', '..', 'h1.txt'), 'x\n');
  }, p.H);
  const [r1, r2] = [clean, noisy].map((head) => regen(p, [], { old: p.O, base: p.A, head }));
  assert.strictEqual(r2.code, 0, `exit ${r2.code}: ${r2.out.slice(0, 200)}`);
  sameMap(printed(parsed(r2)), printed(parsed(r1)));
});

t('RG-AUDITS-LINK a top-level audits/*.md that is a link (mode 120000) is exit 2 path_outside_set', () => {
  const p = buildPair('rv-audits-link', PAIR);
  const head = variantOn(p, (d) => { fs.mkdirSync(path.join(d, 'audits')); fs.symlinkSync('../ROADMAP.md', path.join(d, 'audits', 'x.md')); }, p.H);
  const r = regen(p, [], { old: p.O, base: p.A, head });
  assert.strictEqual(r.code, 2, `exit ${r.code}: ${r.out.slice(0, 200)}`);
  assert.strictEqual(parsed(r).result, 'path_outside_set');
});

const setNext = (to) => (d) => editFile(rm(d), /^next: .*$/m, `next: ${to}`);

t('RG-NEXT-HAND a `next` the head set by hand (not by cancel) is an ordinary field change: the head value stays', () => {
  const prep = (r) => L.editFile(path.join(r, PRODUCT_REL, 'ROADMAP.md'), /^next: null$/m, 'next: 001-alpha');
  const p = buildPair('rv-next-hand', { prep, a: [['stage', '--by', '001-alpha', '--set', 'started']], b: [log('x')], dayA: DAY2, dayB: DAY3 });
  const head = variantOn(p, setNext('002-beta'), p.H);
  assert.strictEqual(regen(p, ['--write'], { old: p.O, base: p.A, head }).code, 0);
  assert.ok(/^next: 002-beta$/m.test(fs.readFileSync(rm(path.join(p.repo, PRODUCT_REL)), 'utf8')), 'the hand-set cursor was replaced');
});

t('RG-NEXT-BOTH both sides moved `next` to different values is exit 1 conflict field next, nothing written', () => {
  const prep = (r) => L.editFile(path.join(r, PRODUCT_REL, 'ROADMAP.md'), /^next: null$/m, 'next: 001-alpha');
  const p = buildPair('rv-next-both', { prep, a: [], b: [], dayA: DAY2, dayB: DAY3 });
  const base = variantOn(p, setNext('002-beta'));
  const head = variantOn(p, (d) => { setNext('null')(d); fs.writeFileSync(path.join(d, '..', '..', 'h2.txt'), 'x\n'); });
  const before = treeHash(p.repo);
  const r = regen(p, ['--write'], { old: p.O, base, head });
  assert.strictEqual(r.code, 1, `exit ${r.code}: ${r.out.slice(0, 200)}`);
  assert.ok(parsed(r).conflicts.some((c) => c.id === 'ROADMAP.md' && c.field === 'next'), r.out.slice(0, 200));
  assert.strictEqual(treeHash(p.repo), before);
});

const FAIL_RENAME = path.join(__dirname, 'fail-rename.cjs');
const regenWith = (p, env) => cli(p.repo, ['product', 'merge-regen', '--old-base', p.O, '--base', p.A, '--head', p.H, '--write'], { NODE_OPTIONS: `--require ${FAIL_RENAME}`, ...env });

t('RG-WRITEFAIL-ROLLBACK a rename that fails in the middle is rolled back: exit 2 write_failed, the tree is unchanged, no lock left', () => {
  const p = buildPair('rv-rollback', PAIR);
  const before = treeHash(p.repo);
  const r = regenWith(p, { A1_FAIL_RENAME_AT: '2' });
  assert.strictEqual(r.code, 2, `exit ${r.code}: ${r.out.slice(0, 200)}`);
  assert.strictEqual(parsed(r).result, 'write_failed');
  assert.strictEqual(r.err, '');
  assert.strictEqual(treeHash(p.repo), before);
});

t('RG-WRITEFAIL-PARTIAL a rollback that cannot finish is reported as write_failed_partial, never as "nothing written"; the lock is gone', () => {
  const p = buildPair('rv-partial', PAIR);
  const r = regenWith(p, { A1_FAIL_RENAME_AT: '2', A1_FAIL_REVERT: '1' });
  assert.strictEqual(r.code, 2, `exit ${r.code}: ${r.out.slice(0, 200)}`);
  assert.strictEqual(parsed(r).result, 'write_failed_partial');
  assert.strictEqual(r.err, '');
  assert.ok(!fs.readdirSync(path.join(p.repo, PRODUCT_REL)).some((n) => n.includes('.lock')), 'lock left');
});

t('RG-OLD-SCHEMA an old base roadmap that fails the schema is exit 1 schema, nothing written', () => {
  const p = buildPair('rv-oldschema', PAIR);
  const old = variantOn(p, (d) => editFile(rm(d), /^status: active$/m, 'status: bogus'));
  const fixed = (d) => editFile(rm(d), /^status: bogus$/m, 'status: active');
  const base = variantOn(p, fixed, old);
  const head = variantOn(p, (d) => { fixed(d); fs.writeFileSync(path.join(d, '..', '..', 'h.txt'), 'head\n'); }, old); // a distinct commit: base and head must not be the same one
  const before = treeHash(p.repo);
  const r = regen(p, ['--write'], { old, base, head });
  assert.strictEqual(r.code, 1, `exit ${r.code}: ${r.out.slice(0, 200)}`);
  assert.strictEqual(parsed(r).result, 'schema');
  assert.strictEqual(treeHash(p.repo), before);
});

t('RG-DETAIL stdout carries no field value of a source (detail is a field name only)', () => {
  const p = buildPair('rv-detail', PAIR);
  const head = variantOn(p, (d) => editFile(rm(d), /^status: active$/m, 'status: CANARY-VALUE'));
  const r = regen(p, [], { old: p.O, base: p.A, head });
  assert.strictEqual(r.code, 1);
  assert.ok(!r.out.includes('CANARY') && !r.err.includes('CANARY'), r.out.slice(0, 200));
  const j = parsed(r);
  assert.ok(j.detail === undefined || /^[A-Za-z0-9_.[\]]{1,100}$/.test(j.detail), `detail: ${j.detail}`);
});

summary('regen-review-checks');
