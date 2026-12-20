'use strict';
// Wave 6, owner condition (spec 059 FR-017..FR-019): a differential oracle with GENERATED cases only. A fixed seed list drives a small PRNG
// that writes two command sequences over the real product CLI (add-feature, feature-init, stage incl. done, edit title, edit milestone
// target, cancel feature and milestone, add-milestone, changelog lines, rotation near the limit). The oracle is the real CLI applied serially
// (A, then B, head clock >= base clock, as in the spec). merge-regen runs with old = merge base, base = after A, head = B on its own.
//   merge pair     every generated file must be byte-equal (sha256) to the serial result
//   conflict pair  one field is edited by both sides: exit 1 `conflict`, nothing written, NOT compared with the CLI
// The count per class is asserted (no vacuous run). Runtime budget: BUDGET_MS for the whole file in the hull.
// No network, no foreign repo: every case is built from the template of regen-lib.cjs.

const path = require('path');
const fs = require('fs');
const L = require('./regen-lib.cjs');

const { t, assert, summary, buildPair, regen, parsed, hashes, sameMap, treeHash, DAY2, DAY2_LATER, DAY3, WINDOW_LIMIT } = L;

const SEED_COUNT = 200;
const SEEDS = Array.from({ length: SEED_COUNT }, (_v, i) => i + 1); // fixed list: seeds 1..200
const CONFLICT_EVERY = 6; // every sixth seed is a conflict pair (33 pairs)
const SHARED_EVERY = 10; // seeds 5, 15, 25 ...: the same CLI event on both sides (20 pairs)
const SHARED_OFFSET = 5;
const SWAP_EVERY = 7; // every seventh merge seed: the head ran on an EARLIER clock than the base
const OLD_LINES_EVERY = 4; // seeds 1, 5, 9 ...: the old base already holds LINE_POOL lines written on a generated clock day
const NEXT_EVERY = 3;
const EXTRA_SEED_OFFSET = 100000; // the second PRNG stream: new choices never change what the first stream gave an old seed
const MIN_MERGE = 140;
const MIN_CONFLICT = 25;
const BUDGET_MS = 150 * 1000;
const CLOCKS = [DAY2, DAY2_LATER, DAY3];
const STAGES = ['started', 'complete', 'done'];
const LINE_POOL = ['note one', 'note two', 'shared note'];

/** mulberry32: a small seeded PRNG, the same numbers on every run. */
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
const int = (rng, n) => Math.floor(rng() * n);
const chance = (rng, p) => rng() < p;
const pick = (rng, list) => list[int(rng, list.length)];

const addFeature = (id, milestone, title, extra) => ['add-feature', '--id', id, '--milestone', milestone, '--title', title, '--goal', `goal ${id}`, ...(extra || [])];

/** The ops of one side. `owned` is the feature only this side changes; ids and milestones of new items carry the side's own prefix. */
function sideOps(rng, side, tags) {
  const owned = side === 'a' ? '001-alpha' : '002-beta';
  const ops = [];
  if (chance(rng, 0.5)) {
    const n = 1 + int(rng, 2);
    for (let i = 0; i < n; i += 1) {
      const id = `${side === 'a' ? 1 : 2}${i + 1}0-f${side}${i}`;
      ops.push(addFeature(id, 'm1', `Feature ${id}`, chance(rng, 0.3) ? ['--depends-on', owned] : []));
      if (chance(rng, 0.5)) ops.push(['feature-init', '--id', id]);
      tags.add('add');
    }
  }
  if (chance(rng, 0.3)) {
    const m = `m-${side}`;
    ops.push(['add-milestone', '--id', m, '--title', `Milestone ${side}`]);
    const grouped = `${side === 'a' ? 1 : 2}90-g${side}`;
    ops.push(addFeature(grouped, m, `Grouped ${side}`));
    if (chance(rng, 0.4)) { // the CLI refuses a milestone with open features: cancel the feature first
      ops.push(['cancel', '--by', grouped, '--reason', `drop ${side}`], ['cancel', '--milestone', m, '--reason', `drop ${side}`]);
      tags.add('milestone-cancel');
    }
    tags.add('milestone');
  }
  if (side === 'a' && chance(rng, 0.3)) { ops.push(['edit', '--milestone', 'm1', '--target', '2027-01']); tags.add('target'); }
  if (chance(rng, 0.4)) ops.push(['edit', '--by', owned, '--title', `Title ${side} ${int(rng, 1000)}`]);
  const fate = rng();
  if (fate < 0.2) { ops.push(['cancel', '--by', owned, '--reason', `why ${side}`]); tags.add('cancel'); }
  else if (fate < 0.7) {
    const upTo = 1 + int(rng, STAGES.length);
    for (const s of STAGES.slice(0, upTo)) ops.push(['stage', '--by', owned, '--set', s]);
    if (upTo === STAGES.length) tags.add('done');
  }
  const lines = int(rng, 4);
  for (let i = 0; i < lines; i += 1) ops.push(['changelog', '--entry', pick(rng, LINE_POOL), '--why', 'because']);
  return ops;
}

/** The ops that make the pair a conflict: one field of one id edited by both sides to different values. */
function conflictPair(rng) {
  const kind = pick(rng, ['title', 'stage', 'target', 'add']);
  if (kind === 'title') return { a: [['edit', '--by', '001-alpha', '--title', 'Alpha by A']], b: [['edit', '--by', '001-alpha', '--title', 'Alpha by B']] };
  if (kind === 'stage') return { a: [['stage', '--by', '001-alpha', '--set', 'started']], b: [['stage', '--by', '001-alpha', '--set', 'complete']] };
  if (kind === 'target') return { a: [['edit', '--milestone', 'm1', '--target', '2027-01']], b: [['edit', '--milestone', 'm1', '--target', '2027-02']] };
  return { a: [addFeature('300-same', 'm1', 'Same by A')], b: [addFeature('300-same', 'm1', 'Same by B')] };
}

const isLog = (o) => o[0] === 'changelog';
const sharesLine = (a, b) => a.filter(isLog).some((o) => b.filter(isLog).some((p) => p[2] === o[2]));

/** The same CLI event on one shared id with the same value on both sides (the serial CLI applies the second one as a no-op). */
function sharedPair(rng2) {
  const kind = pick(rng2, ['cancel', 'title', 'stage', 'target']);
  const op = {
    cancel: ['cancel', '--by', '001-alpha', '--reason', 'shared reason'],
    title: ['edit', '--by', '001-alpha', '--title', 'Alpha shared'],
    stage: ['stage', '--by', '001-alpha', '--set', 'started'],
    target: ['edit', '--milestone', 'm1', '--target', '2027-03'],
  }[kind];
  return { kind, op };
}

/** Drops what would touch the shared target again (side a's own feature, the milestone target) and the dependencies on it. */
function withoutSharedTarget(ops, side, kind) {
  const touchesOwn = (o) => side === 'a' && o[1] === '--by' && o[2] === '001-alpha';
  const touchesTarget = (o) => kind === 'target' && o[0] === 'edit' && o[1] === '--milestone' && o[2] === 'm1';
  return ops.filter((o) => !touchesOwn(o) && !touchesTarget(o)).map((o) => (o.includes('--depends-on') ? o.slice(0, o.indexOf('--depends-on')) : o));
}

/**
 * The clocks of a pair: head >= base, or (earlier) the head on an earlier DAY than the base. A line carries only its date, so inside one day the
 * merge keeps the main order (the base's lines first); the clock order of two PRs of the same day is not in the data and is not compared.
 */
function clocksOf(rng, earlier) {
  if (earlier) return { dayA: DAY3, dayB: CLOCKS[int(rng, CLOCKS.length - 1)] };
  const first = int(rng, CLOCKS.length);
  return { dayA: CLOCKS[first], dayB: CLOCKS[first + int(rng, CLOCKS.length - first)] };
}

/** The pair of one seed: { spec, kind: 'merge' | 'conflict' | 'shared', tags }. Pure: the same seed always gives the same pair. */
function pairOf(seed) {
  const rng = prng(seed);
  const rng2 = prng(seed + EXTRA_SEED_OFFSET);
  const tags = new Set();
  const conflict = seed % CONFLICT_EVERY === 0;
  const shared = !conflict && seed % SHARED_EVERY === SHARED_OFFSET;
  const earlier = !conflict && !shared && seed % SWAP_EVERY === 0;
  const { dayA, dayB } = clocksOf(rng, earlier);
  const sameDay = dayA.slice(0, 10) === dayB.slice(0, 10);
  const a = sideOps(rng, 'a', tags);
  const b = sideOps(rng, 'b', tags);
  const head = conflict ? conflictPair(rng) : { a: [], b: [] };
  const fill = int(rng, 4);
  const rotate = chance(rng, 0.25);
  const cursor = seed % NEXT_EVERY === 0; // the cursor starts on 001-alpha: stage, done and cancel then move it on one side or both
  const oldLines = !conflict && seed % OLD_LINES_EVERY === 1;
  const sh = shared ? sharedPair(rng2) : null;
  if (!conflict) {
    if (sameDay) tags.add('same-day');
    if (sameDay && sharesLine(a, b)) tags.add('identical-line');
    if (rotate) tags.add('rotate');
    if (cursor) tags.add('next-cursor');
    if (earlier) tags.add('earlier-head');
    if (oldLines) tags.add('old-line-day');
  }
  const prep = (r) => {
    if (cursor) L.editFile(path.join(r, L.PRODUCT_REL, 'ROADMAP.md'), /^next: null$/m, 'next: 001-alpha');
    if (oldLines) for (let i = 0; i < 1 + int(rng2, 2); i += 1) L.prod(r, DAY2, ['changelog', '--entry', pick(rng2, LINE_POOL), '--why', 'because']);
    if (rotate) L.fillChangelog(r, WINDOW_LIMIT - fill);
  };
  const side = (ops, who) => (shared ? [sh.op, ...withoutSharedTarget(ops, who, sh.kind)] : ops);
  const spec = {
    ...(rotate || cursor || oldLines ? { prep } : {}),
    a: conflict ? head.a : side(a, 'a'),
    b: conflict ? head.b : side(b, 'b'),
    dayA, dayB, noSerial: conflict, swap: earlier,
  };
  if (shared) tags.add(`shared-${sh.kind}`);
  return { spec, kind: conflict ? 'conflict' : shared ? 'shared' : 'merge', tags: conflict ? new Set() : tags };
}

const counts = { merge: 0, conflict: 0, shared: 0 };
const tagCounts = new Map();
const started = Date.now();

const productFile = (p, rel) => fs.readFileSync(path.join(p.repo, L.PRODUCT_REL, rel), 'utf8');
const serialFile = (p, rel) => L.git(p.repo, ['show', `serial:docs/product/${rel}`]).out;
const lineOf = (text, re) => text.split('\n').filter((l) => re.test(l));

/**
 * The head ran on an EARLIER clock than the base: the serial truth is the real CLI in clock order (B, then A). The order of the entries of
 * the id lists follows the order of the application, which a merge in main order does not reproduce, so the comparison is: the changelog
 * window (lines and order), the `updated` / `generated` stamps, the `next` cursor, the archive and every feature.md byte for byte, and
 * the milestone / feature entries as sets of lines.
 */
function sameInClockOrder(p) {
  const got = hashes(p.repo);
  for (const rel of [...got.keys()].filter((k) => k === 'CHANGELOG-archive.md' || k.startsWith('features/'))) assert.strictEqual(got.get(rel), p.expected.get(rel), `differs: ${rel}`);
  assert.deepStrictEqual([...got.keys()].sort(), [...p.expected.keys()].sort(), 'file lists differ');
  const [m, s] = [productFile(p, 'ROADMAP.md'), serialFile(p, 'ROADMAP.md')];
  assert.deepStrictEqual(lineOf(m, L.ENTRY_RE), lineOf(s, L.ENTRY_RE), 'changelog window differs');
  for (const re of [/^updated: /, /^next: /]) assert.deepStrictEqual(lineOf(m, re), lineOf(s, re), `differs: ${re}`);
  assert.deepStrictEqual(lineOf(m, /^ {2}- id: /).sort(), lineOf(s, /^ {2}- id: /).sort(), 'entry ids differ');
  assert.strictEqual(JSON.parse(productFile(p, 'index.json')).generated, JSON.parse(serialFile(p, 'index.json')).generated, 'generated stamp differs');
  assert.deepStrictEqual(lineOf(productFile(p, 'NEXT.md'), /^updated: /), lineOf(serialFile(p, 'NEXT.md'), /^updated: /), 'NEXT.md stamp differs');
}

/** A shared pair ends in exactly one of two ways: a conflict with nothing written, or byte-equal to the serial CLI. */
function checkShared(p, r, tags) {
  if (r.code === 1) {
    const j = parsed(r);
    assert.strictEqual(j.result, 'conflict');
    tags.add('shared-conflict');
    if (j.conflicts.some((c) => c.field === '(same-change)')) tags.add('shared-same-change');
  } else {
    assert.strictEqual(r.code, 0, `exit ${r.code}: ${r.out.slice(0, 300)}`);
    sameMap(hashes(p.repo), p.expected);
    tags.add('shared-equal');
  }
}

for (const seed of SEEDS) {
  const pair = pairOf(seed);
  t(`RG-DIFF seed ${seed} (${pair.kind}) ${[...pair.tags].sort().join(',')}`, () => {
    const p = buildPair(`rv-diff-${seed}`, pair.spec);
    const before = treeHash(p.repo);
    const r = regen(p, ['--write']);
    if (pair.kind === 'conflict') {
      assert.strictEqual(r.code, 1, `exit ${r.code}: ${r.out.slice(0, 300)}`);
      assert.strictEqual(parsed(r).result, 'conflict');
      assert.strictEqual(treeHash(p.repo), before, 'a conflict wrote something');
    } else if (pair.kind === 'shared') {
      checkShared(p, r, pair.tags);
      if (r.code === 1) assert.strictEqual(treeHash(p.repo), before, 'a conflict wrote something');
    } else {
      assert.strictEqual(r.code, 0, `exit ${r.code}: ${r.out.slice(0, 300)}`);
      if (pair.spec.swap) sameInClockOrder(p);
      else sameMap(hashes(p.repo), p.expected);
    }
    counts[pair.kind] += 1;
    for (const tag of pair.tags) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
  });
}

t('RG-DIFF-COUNTS every class is non-empty: no vacuous run, and the runtime stays within the budget', () => {
  assert.ok(counts.merge >= MIN_MERGE, `merge pairs: ${counts.merge}`);
  assert.ok(counts.conflict >= MIN_CONFLICT, `conflict pairs: ${counts.conflict}`);
  assert.ok(counts.merge + counts.conflict + counts.shared === SEED_COUNT, 'a pair did not finish');
  const classes = ['same-day', 'identical-line', 'rotate', 'add', 'milestone', 'milestone-cancel', 'target', 'cancel', 'done', 'next-cursor'];
  for (const tag of [...classes, 'earlier-head', 'old-line-day', 'shared-conflict', 'shared-same-change']) {
    assert.ok((tagCounts.get(tag) || 0) > 0, `no generated pair of class ${tag}`);
  }
  const spent = Date.now() - started;
  console.log(`INFO  RG-DIFF merge=${counts.merge} conflict=${counts.conflict} ${[...tagCounts].sort().map(([k, v]) => `${k}=${v}`).join(' ')} elapsed_ms=${spent}`);
  assert.ok(spent < BUDGET_MS, `runtime ${spent} ms over the budget ${BUDGET_MS} ms`);
});

summary('regen-diff-checks');
