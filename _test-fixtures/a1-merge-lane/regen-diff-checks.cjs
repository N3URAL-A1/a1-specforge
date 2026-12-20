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
const L = require('./regen-lib.cjs');

const { t, assert, summary, buildPair, regen, parsed, hashes, sameMap, treeHash, DAY2, DAY2_LATER, DAY3, WINDOW_LIMIT } = L;

const SEEDS = Array.from({ length: 180 }, (_v, i) => i + 1); // fixed list: seeds 1..180
const CONFLICT_EVERY = 6; // every sixth seed is a conflict pair: 30 conflict pairs, 150 merge pairs
const NEXT_EVERY = 3;
const MIN_MERGE = 150;
const MIN_CONFLICT = 25;
const BUDGET_MS = 600 * 1000;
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

/** The pair of one seed: { spec, kind: 'merge' | 'conflict', tags }. Pure: the same seed always gives the same pair. */
function pairOf(seed) {
  const rng = prng(seed);
  const tags = new Set();
  const conflict = seed % CONFLICT_EVERY === 0;
  const first = int(rng, CLOCKS.length);
  const dayA = CLOCKS[first];
  const dayB = CLOCKS[first + int(rng, CLOCKS.length - first)]; // head clock >= base clock
  const sameDay = dayA.slice(0, 10) === dayB.slice(0, 10);
  const a = sideOps(rng, 'a', tags);
  const b = sideOps(rng, 'b', tags);
  const head = conflict ? conflictPair(rng) : { a: [], b: [] };
  const fill = int(rng, 4);
  const rotate = chance(rng, 0.25);
  if (!conflict) {
    if (sameDay) tags.add('same-day');
    if (sameDay && sharesLine(a, b)) tags.add('identical-line');
    if (rotate) tags.add('rotate');
  }
  const cursor = seed % NEXT_EVERY === 0; // the cursor starts on 001-alpha: stage, done and cancel then move it on one side or both
  if (cursor && !conflict) tags.add('next-cursor');
  const prep = (r) => {
    if (cursor) L.editFile(path.join(r, L.PRODUCT_REL, 'ROADMAP.md'), /^next: null$/m, 'next: 001-alpha');
    if (rotate) L.fillChangelog(r, WINDOW_LIMIT - fill);
  };
  const spec = {
    ...(rotate || cursor ? { prep } : {}),
    a: conflict ? head.a : a,
    b: conflict ? head.b : b,
    dayA, dayB, noSerial: conflict,
  };
  return { spec, kind: conflict ? 'conflict' : 'merge', tags: conflict ? new Set() : tags };
}

const counts = { merge: 0, conflict: 0 };
const tagCounts = new Map();
const started = Date.now();

for (const seed of SEEDS) {
  const pair = pairOf(seed);
  t(`RG-DIFF seed ${seed} (${pair.kind}) ${[...pair.tags].sort().join(',')}`, () => {
    const p = buildPair(`rv-diff-${seed}`, pair.spec);
    const r = regen(p, ['--write']);
    if (pair.kind === 'conflict') {
      const before = treeHash(p.repo);
      assert.strictEqual(r.code, 1, `exit ${r.code}: ${r.out.slice(0, 300)}`);
      assert.strictEqual(parsed(r).result, 'conflict');
      assert.strictEqual(treeHash(p.repo), before, 'a conflict wrote something');
    } else {
      assert.strictEqual(r.code, 0, `exit ${r.code}: ${r.out.slice(0, 300)}`);
      sameMap(hashes(p.repo), p.expected);
    }
    counts[pair.kind] += 1;
    for (const tag of pair.tags) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
  });
}

t('RG-DIFF-COUNTS every class is non-empty: no vacuous run, and the runtime stays within the budget', () => {
  assert.ok(counts.merge >= MIN_MERGE, `merge pairs: ${counts.merge}`);
  assert.ok(counts.conflict >= MIN_CONFLICT, `conflict pairs: ${counts.conflict}`);
  for (const tag of ['same-day', 'identical-line', 'rotate', 'add', 'milestone', 'milestone-cancel', 'target', 'cancel', 'done', 'next-cursor']) {
    assert.ok((tagCounts.get(tag) || 0) > 0, `no generated pair of class ${tag}`);
  }
  const spent = Date.now() - started;
  console.log(`INFO  RG-DIFF merge=${counts.merge} conflict=${counts.conflict} ${[...tagCounts].sort().map(([k, v]) => `${k}=${v}`).join(' ')} elapsed_ms=${spent}`);
  assert.ok(spent < BUDGET_MS, `runtime ${spent} ms over the budget ${BUDGET_MS} ms`);
});

summary('regen-diff-checks');
