'use strict';
// Wave 6 (spec 059 FR-017..FR-019): `product merge-regen`. The oracle is the REAL product CLI applied serially in main order under a
// frozen clock (regen-lib.cjs). Each case builds the parallel history of two PRs in a throwaway repo, hands merge-regen the three refs
// and compares sha256 of ROADMAP.md, features/<id>/feature.md, index.json, NEXT.md and CHANGELOG-archive.md with the serial result.

const fs = require('fs');
const path = require('path');
const L = require('./regen-lib.cjs');

const { t, assert, summary, git, cli, buildPair, regen, parsed, printed, sameMap, hashes, treeHash, DAY2, DAY2_LATER, DAY3, PRODUCT_REL } = L;

const add = (id, title, extra) => ['add-feature', '--id', id, '--milestone', 'm1', '--title', title, '--goal', `goal ${id}`, ...(extra || [])];
const stage = (id, set) => ['stage', '--by', id, '--set', set];
const log = (entry) => ['changelog', '--entry', entry, '--why', 'because'];

const PAIRS = [
  { name: 'two-add-feature-same-day', a: [add('003-gamma', 'Gamma')], b: [add('004-delta', 'Delta')], dayA: DAY2, dayB: DAY2_LATER },
  { name: 'two-add-feature-two-days', a: [add('003-gamma', 'Gamma')], b: [add('004-delta', 'Delta')], dayA: DAY2, dayB: DAY3 },
  { name: 'stage-plus-changelog', a: [stage('001-alpha', 'started'), log('alpha note')], b: [stage('002-beta', 'started'), log('beta note')], dayA: DAY2, dayB: DAY3 },
  { name: 'one-feature-edited-twice', a: [['edit', '--by', '001-alpha', '--title', 'Alpha renamed']], b: [stage('001-alpha', 'started'), stage('001-alpha', 'complete')], dayA: DAY2, dayB: DAY3 },
  { name: 'overflow-b-rotates', prep: (r) => L.fillChangelog(r, L.WINDOW_LIMIT - 1), a: [log('a one')], b: [log('b one'), log('b two')], dayA: DAY2, dayB: DAY3 },
  { name: 'overflow-both-rotate', prep: (r) => L.fillChangelog(r, L.WINDOW_LIMIT), a: [log('a one')], b: [log('b one')], dayA: DAY2, dayB: DAY3 },
  {
    name: 'milestone-and-feature',
    a: [['add-milestone', '--id', 'm2', '--title', 'Two'], ['add-feature', '--id', '003-gamma', '--milestone', 'm2', '--title', 'Gamma']],
    b: [add('004-delta', 'Delta')], dayA: DAY2, dayB: DAY3,
  },
  { name: 'done-and-dependent', a: [stage('001-alpha', 'done')], b: [add('003-gamma', 'Gamma', ['--depends-on', '001-alpha'])], dayA: DAY2, dayB: DAY3 },
  {
    name: 'two-feature-init',
    a: [add('003-gamma', 'Gamma'), ['feature-init', '--id', '003-gamma']],
    b: [add('004-delta', 'Delta'), ['feature-init', '--id', '004-delta', '--spec-path', 'spec/x.md']], dayA: DAY2, dayB: DAY3,
  },
  { name: 'cancel-and-changelog', a: [['cancel', '--by', '002-beta', '--reason', 'dropped']], b: [log('beta note'), stage('001-alpha', 'started')], dayA: DAY2, dayB: DAY3 },
];

PAIRS.forEach((spec, i) => {
  const label = `RG-SERIAL-${i + 1}`;
  t(`${label} ${spec.name}: merge-regen --write equals the serial application of the real CLI (sha256)`, () => {
    const p = buildPair(`regen-${i + 1}`, spec);
    const r = regen(p, ['--write']);
    assert.strictEqual(r.code, 0, `exit ${r.code}: ${(r.err || r.out).slice(0, 300)}`);
    sameMap(hashes(p.repo), p.expected);
    sameMap(printed(parsed(r)), p.expected);
  });
});

const PAIR3 = PAIRS[2];

t('RG-DET two runs print the same sha256; without --write nothing is written; a second --write changes nothing', () => {
  const p = buildPair('regen-det', PAIR3);
  const before = treeHash(p.repo);
  const r1 = regen(p, []);
  const r2 = regen(p, []);
  assert.strictEqual(r1.code, 0);
  assert.strictEqual(r1.out, r2.out, 'two plain runs differ');
  assert.strictEqual(treeHash(p.repo), before, 'a run without --write changed the tree');
  const w1 = parsed(regen(p, ['--write']));
  assert.ok(w1.written.length > 0, 'first --write wrote nothing');
  const after = treeHash(p.repo);
  const w2 = parsed(regen(p, ['--write']));
  assert.deepStrictEqual(w2.written, [], 'second --write wrote files');
  assert.strictEqual(treeHash(p.repo), after);
  sameMap(printed(w1), printed(w2));
});

for (const idx of [2, 3, 9]) {
  t(`RG-ORDER ${PAIRS[idx].name}: swapping the two independent PRs gives the same result`, () => {
    const p = buildPair(`regen-order-${idx}`, PAIRS[idx]);
    const ab = parsed(regen(p, []));
    const ba = parsed(regen(p, [], { old: p.O, base: p.H, head: p.A }));
    sameMap(printed(ab), printed(ba));
  });
}

t('RG-ROTATE overflow leaves 100 window entries; the archive holds the 2 oldest lines in order, header as the CLI writes it', () => {
  const p = buildPair('regen-rotate', PAIRS[4]);
  const oldest = git(p.repo, ['show', `${p.O}:docs/product/ROADMAP.md`]).out.split('\n').filter((l) => L.ENTRY_RE.test(l)).slice(0, 2);
  assert.strictEqual(regen(p, ['--write']).code, 0);
  const window = fs.readFileSync(path.join(p.repo, PRODUCT_REL, 'ROADMAP.md'), 'utf8').split('\n').filter((l) => L.ENTRY_RE.test(l));
  const archive = fs.readFileSync(path.join(p.repo, PRODUCT_REL, 'CHANGELOG-archive.md'), 'utf8');
  assert.strictEqual(window.length, L.WINDOW_LIMIT);
  assert.deepStrictEqual(archive.split('\n').filter((l) => L.ENTRY_RE.test(l)), oldest);
  assert.ok(archive.startsWith('# Changelog Archive\n\nRotated entries beyond the 100-entry'), 'archive header differs from the CLI');
});

t('RG-UNION the changelog window is a union ordered by date; an identical line of both sides appears once', () => {
  const same = log('same line');
  const p = buildPair('regen-union', { a: [log('late line'), same], b: [log('early line'), same], dayA: DAY3, dayB: DAY2 });
  assert.strictEqual(regen(p, ['--write']).code, 0);
  const lines = fs.readFileSync(path.join(p.repo, PRODUCT_REL, 'ROADMAP.md'), 'utf8').split('\n').filter((l) => L.ENTRY_RE.test(l));
  const mine = lines.filter((l) => /early line|late line|same line/.test(l));
  assert.strictEqual(mine.filter((l) => l.includes('same line')).length, 2, 'the same text on two different days is two lines');
  const idxEarly = lines.findIndex((l) => l.includes('early line'));
  const idxLate = lines.findIndex((l) => l.includes('late line'));
  assert.ok(idxEarly >= 0 && idxLate >= 0 && idxEarly < idxLate, 'date order lost (concatenation)');
  const p2 = buildPair('regen-union-dup', { a: [same], b: [same], dayA: DAY2, dayB: DAY2_LATER });
  assert.strictEqual(regen(p2, ['--write']).code, 0);
  sameMap(hashes(p2.repo), p2.expected); // the same line written by both PRs on one day stays twice, as the serial application writes it
  const p3 = buildPair('regen-union-twice', { a: [log('a only')], b: [log('twice'), log('twice')], dayA: DAY2, dayB: DAY3 });
  assert.strictEqual(regen(p3, ['--write']).code, 0);
  sameMap(hashes(p3.repo), p3.expected); // one PR that wrote the same line twice keeps both lines, as the serial application does
});

const CONFLICTS = [
  { label: 'RG-CONFLICT-1', id: '001-alpha', field: 'stage', a: [stage('001-alpha', 'started')], b: [stage('001-alpha', 'complete')] },
  { label: 'RG-CONFLICT-2', id: '001-alpha', field: 'title', a: [['edit', '--by', '001-alpha', '--title', 'Alpha A']], b: [['edit', '--by', '001-alpha', '--title', 'Alpha B']] },
  {
    label: 'RG-CONFLICT-3', id: 'm1', field: 'status',
    a: [['markers', '--level', 'milestone', '--id', 'm1', '--set', 'in-progress']],
    b: [['markers', '--level', 'milestone', '--id', 'm1', '--set', 'done']],
  },
  { label: 'RG-CONFLICT-4', id: '003-gamma', field: 'title', a: [add('003-gamma', 'Gamma A')], b: [add('003-gamma', 'Gamma B')] },
];

for (const c of CONFLICTS) {
  t(`${c.label} same field of ${c.id} changed differently: exit 1 conflict naming id and field, nothing written`, () => {
    const p = buildPair(c.label.toLowerCase(), { a: c.a, b: c.b, dayA: DAY2, dayB: DAY3, noSerial: true });
    const before = treeHash(p.repo);
    const r = regen(p, ['--write']);
    assert.strictEqual(r.code, 1, `exit ${r.code}: ${r.out.slice(0, 200)}`);
    const j = parsed(r);
    assert.strictEqual(j.ok, false);
    assert.strictEqual(j.result, 'conflict');
    assert.ok(j.conflicts.some((x) => x.id === c.id && x.field === c.field), `no ${c.id}/${c.field} in ${JSON.stringify(j.conflicts)}`);
    assert.strictEqual(treeHash(p.repo), before, 'the tree changed');
    assert.strictEqual(git(p.repo, ['status', '--porcelain']).out, '');
  });
}

t('RG-CONFLICT-SAMEVALUE the same CLI event on both sides (both cancel one feature) is exit 1 conflict (same-change): the serial CLI writes ONE line', () => {
  const cancel = [['cancel', '--by', '002-beta', '--reason', 'r']];
  const p = buildPair('regen-samevalue', { a: cancel, b: cancel, dayA: DAY2, dayB: DAY3 });
  const lines = (text) => text.split('\n').filter((l) => l.includes("'002-beta' cancelled"));
  assert.strictEqual(lines(git(p.repo, ['show', 'serial:docs/product/ROADMAP.md']).out).length, 1, 'the serial CLI is expected to write one line');
  const before = treeHash(p.repo);
  const r = regen(p, ['--write']);
  assert.strictEqual(r.code, 1, `exit ${r.code}: ${r.out.slice(0, 200)}`);
  const j = parsed(r);
  assert.strictEqual(j.result, 'conflict');
  assert.ok(j.conflicts.some((c) => c.id === '002-beta' && c.field === '(same-change)'), JSON.stringify(j.conflicts));
  assert.strictEqual(treeHash(p.repo), before);
});

t('RG-CONFLICT-SAMEVALUE-NOLOG both sides hand-edit one field to the same value and write no changelog line: no conflict, equal to either side', () => {
  const p = buildPair('regen-samevalue-nolog', { a: [], b: [], dayA: DAY2, dayB: DAY3 });
  const edit = (d) => L.editFile(path.join(d, 'ROADMAP.md'), /(id: 001-alpha\n(?:.*\n)*?\s+title: )Alpha\n/, '$1Alpha edited\n');
  const base = L.variantOn(p, edit);
  const head = L.variantOn(p, (d) => { edit(d); fs.writeFileSync(path.join(d, '..', '..', 'other.txt'), 'x\n'); });
  const r = regen(p, ['--write'], { old: p.O, base, head });
  assert.strictEqual(r.code, 0, `exit ${r.code}: ${r.out.slice(0, 200)}`);
  assert.ok(/title: "?Alpha edited"?\n/.test(fs.readFileSync(path.join(p.repo, PRODUCT_REL, 'ROADMAP.md'), 'utf8')), 'the shared edit is missing');
});

let badCount = 0;

/** A new head commit on top of O whose ROADMAP.md / features are changed by fn(repoDir); returns the sha. */
function badHead(p, fn) {
  badCount += 1;
  git(p.repo, ['checkout', '-q', '-b', `bad-${badCount}`, p.O]);
  fn(path.join(p.repo, PRODUCT_REL));
  return L.commitAll(p.repo, 'bad head');
}

const SCHEMA_CASES = [
  { label: 'status', fn: (d) => edit(path.join(d, 'ROADMAP.md'), /^status: active$/m, 'status: bogus') },
  { label: 'unparsable', fn: (d) => edit(path.join(d, 'ROADMAP.md'), /^type: roadmap$/m, 'type: roadmap\ngarbage line') },
  { label: 'feature-id', fn: (d) => edit(path.join(d, 'features', '001-alpha', 'feature.md'), /^id: 001-alpha$/m, 'id: 002-beta') },
];

function edit(file, re, to) {
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(re.test(text), `fixture pattern not found in ${file}`);
  fs.writeFileSync(file, text.replace(re, to));
}

for (const c of SCHEMA_CASES) {
  t(`RG-SCHEMA ${c.label}: a source that fails the product schema is exit 1 schema, nothing written`, () => {
    const p = buildPair(`regen-schema-${c.label}`, PAIRS[0]);
    const head = badHead(p, c.fn);
    const before = treeHash(p.repo);
    const r = regen(p, ['--write'], { old: p.O, base: p.A, head });
    assert.strictEqual(r.code, 1, `exit ${r.code}: ${r.out.slice(0, 200)}`);
    const j = parsed(r);
    assert.strictEqual(j.result, 'schema');
    assert.ok(typeof j.reason === 'string' && j.reason !== '');
    assert.strictEqual(treeHash(p.repo), before);
  });
}

const PATH_CASES = [
  { label: 'dirname', fn: (d) => { fs.mkdirSync(path.join(d, 'features', 'Bad_Dir')); fs.writeFileSync(path.join(d, 'features', 'Bad_Dir', 'feature.md'), 'x\n'); } },
  { label: 'space', fn: (d) => { fs.mkdirSync(path.join(d, 'features', 'a b')); fs.writeFileSync(path.join(d, 'features', 'a b', 'feature.md'), 'x\n'); } },
  { label: 'symlink', fn: (d) => { fs.unlinkSync(path.join(d, 'NEXT.md')); fs.symlinkSync('ROADMAP.md', path.join(d, 'NEXT.md')); } },
];

for (const c of PATH_CASES) {
  t(`RG-PATHS ${c.label}: a path outside the generated set is refused with exit 2, nothing written`, () => {
    const p = buildPair(`regen-paths-${c.label}`, PAIRS[0]);
    const head = badHead(p, c.fn);
    const before = treeHash(p.repo);
    const r = regen(p, ['--write'], { old: p.O, base: p.A, head });
    assert.strictEqual(r.code, 2, `exit ${r.code}: ${r.out.slice(0, 200)}`);
    assert.strictEqual(parsed(r).result, 'path_outside_set');
    assert.strictEqual(treeHash(p.repo), before);
  });
}

t('RG-REMOVAL a feature.md removed by one side is exit 1 unsupported_removal, nothing written (a delete is never done here)', () => {
  const p = buildPair('regen-removal', PAIRS[0]);
  const head = badHead(p, (d) => fs.unlinkSync(path.join(d, 'features', '001-alpha', 'feature.md')));
  const before = treeHash(p.repo);
  const r = regen(p, ['--write'], { old: p.O, base: p.A, head });
  assert.strictEqual(r.code, 1, `exit ${r.code}: ${r.out.slice(0, 200)}`);
  assert.strictEqual(parsed(r).result, 'unsupported_removal');
  assert.strictEqual(treeHash(p.repo), before);
});

t('RG-MODULES a project that uses modules would need files outside the generated set: exit 1 modules_in_use, nothing written', () => {
  const p = buildPair('regen-modules', { a: [['add-milestone', '--id', 'm2', '--title', 'Two', '--module', 'billing']], b: [add('003-gamma', 'Gamma')], dayA: DAY2, dayB: DAY3, noSerial: true });
  const before = treeHash(p.repo);
  const r = regen(p, ['--write']);
  assert.strictEqual(r.code, 1, `exit ${r.code}: ${r.out.slice(0, 200)}`);
  assert.strictEqual(parsed(r).result, 'modules_in_use');
  assert.strictEqual(treeHash(p.repo), before);
});

t('RG-EXTRA a generated file the merge does not have: --check lists it, --write refuses (exit 1) and writes nothing', () => {
  const p = buildPair('regen-extra', PAIRS[0]);
  regen(p, ['--write']);
  const extra = path.join(p.repo, PRODUCT_REL, 'features', '009-stray');
  fs.mkdirSync(extra);
  fs.writeFileSync(path.join(extra, 'feature.md'), 'x\n');
  const before = treeHash(p.repo);
  const c = regen(p, ['--check']);
  assert.strictEqual(c.code, 1);
  assert.deepStrictEqual(parsed(c).differing, ['features/009-stray/feature.md']);
  const w = regen(p, ['--write']);
  assert.strictEqual(w.code, 1);
  assert.strictEqual(parsed(w).result, 'unsupported_removal');
  assert.strictEqual(treeHash(p.repo), before);
});

t('RG-USAGE bad arguments are exit 2 and write nothing', () => {
  const p = buildPair('regen-usage', PAIRS[0]);
  const before = treeHash(p.repo);
  const zeros = '0'.repeat(40);
  const calls = [
    ['product', 'merge-regen'],
    ['product', 'merge-regen', '--old-base', 'pr-a', '--base', p.A, '--head', p.H],
    ['product', 'merge-regen', '--old-base', zeros, '--base', p.A, '--head', p.H],
    ['product', 'merge-regen', '--old-base', p.O, '--base', p.A, '--head', p.H, '--write', '--check'],
    ['product', 'merge-regen', '--old-base', p.O, '--base', p.A, '--head', p.H, '--bogus'],
    ['product', 'merge-regen', '--old-base', p.O, '--base', p.A, '--head', p.H, '--head', p.H],
    ['product', 'merge-regen', '--old-base', p.O, '--base', p.A, '--head', p.H, '--project'],
  ];
  for (const args of calls) assert.strictEqual(cli(p.repo, args).code, 2, `not exit 2: ${args.join(' ')}`);
  assert.strictEqual(treeHash(p.repo), before);
});

t('RG-CHECK-EQUAL --check exits 0 only when the worktree equals the merge', () => {
  const p = buildPair('regen-check', PAIRS[2]);
  const c0 = regen(p, ['--check']);
  assert.strictEqual(c0.code, 1, 'worktree at the unmerged head must differ');
  assert.ok(parsed(c0).differing.includes('ROADMAP.md'));
  assert.strictEqual(regen(p, ['--write']).code, 0);
  assert.strictEqual(regen(p, ['--check']).code, 0);
});

t('RG-CHECK-ONEBYTE one changed byte or a missing file is exit 1 and names exactly the path', () => {
  const p = buildPair('regen-check-byte', PAIRS[2]);
  regen(p, ['--write']);
  fs.appendFileSync(path.join(p.repo, PRODUCT_REL, 'NEXT.md'), ' ');
  const c1 = regen(p, ['--check']);
  assert.strictEqual(c1.code, 1);
  assert.deepStrictEqual(parsed(c1).differing, ['NEXT.md']);
  regen(p, ['--write']);
  fs.unlinkSync(path.join(p.repo, PRODUCT_REL, 'features', '001-alpha', 'feature.md'));
  const c2 = regen(p, ['--check']);
  assert.strictEqual(c2.code, 1);
  assert.deepStrictEqual(parsed(c2).differing, ['features/001-alpha/feature.md']);
});

t('RG-CHECK-NOWRITE --check writes nothing: tree identical, no lock file left, in every outcome', () => {
  const p = buildPair('regen-check-nowrite', PAIRS[2]);
  const before = treeHash(p.repo);
  assert.strictEqual(regen(p, ['--check']).code, 1);
  assert.strictEqual(treeHash(p.repo), before, 'a failing --check changed the tree');
  regen(p, ['--write']);
  const mid = treeHash(p.repo);
  assert.strictEqual(regen(p, ['--check']).code, 0);
  assert.strictEqual(treeHash(p.repo), mid, 'a green --check changed the tree');
  assert.ok(!fs.readdirSync(path.join(p.repo, PRODUCT_REL)).some((n) => n.includes('.lock')), 'lock file left');
  const c = buildPair('regen-check-conflict', { a: CONFLICTS[0].a, b: CONFLICTS[0].b, dayA: DAY2, dayB: DAY3, noSerial: true });
  const cb = treeHash(c.repo);
  assert.strictEqual(regen(c, ['--check']).code, 1);
  assert.strictEqual(parsed(regen(c, ['--check'])).result, 'conflict');
  assert.strictEqual(treeHash(c.repo), cb);
});

t('RG-TMP the scratch dir of the run is removed (private TMPDIR is empty afterwards), also on a conflict', () => {
  const p = buildPair('regen-tmp', PAIRS[0]);
  const tmp = path.join(path.dirname(p.repo), 'tmp-probe');
  fs.mkdirSync(tmp);
  assert.strictEqual(cli(p.repo, ['product', 'merge-regen', '--old-base', p.O, '--base', p.A, '--head', p.H, '--write'], { TMPDIR: tmp }).code, 0);
  assert.deepStrictEqual(fs.readdirSync(tmp), []);
  const c = buildPair('regen-tmp-c', { a: CONFLICTS[0].a, b: CONFLICTS[0].b, dayA: DAY2, dayB: DAY3, noSerial: true });
  const tmp2 = path.join(path.dirname(c.repo), 'tmp-probe');
  fs.mkdirSync(tmp2);
  assert.strictEqual(cli(c.repo, ['product', 'merge-regen', '--old-base', c.O, '--base', c.A, '--head', c.H, '--write'], { TMPDIR: tmp2 }).code, 1);
  assert.deepStrictEqual(fs.readdirSync(tmp2), []);
});

summary('regen-checks');
