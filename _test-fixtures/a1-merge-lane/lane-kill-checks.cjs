'use strict';
// Wave 3 of spec 059, FR-009: the kill switch `PR_LANE_ENABLED` of `_shared/lib/pr-lane.cjs`.
//   LN-KILL-1            every fixture of the 30-diff table, run against a scratch copy of the tree whose constant is false, is lane full, reason disabled
//   LN-KILL-2            with the switch off `pr lane` reads nothing (no gh call) and still refuses a usage error with exit 2
//   LN-KILL-ON           the same table against the unmodified copy keeps its lanes (the copy itself is sound)
//   LN-ROLLBACK-STANDALONE   the constant is ONE standalone assignment line (the flip is then one line by construction; the diff of the
//                            commit that flips it is what a reviewer sees, this case only keeps the constant from being split or repeated)
// The copy is made inside this process' scratch dir; the real tree is never written.

const fs = require('fs');
const path = require('path');
const { t, summary, assert, oneJsonLine, ROOT } = require('./lane-lib.cjs');
const R = require('./lane-repo.cjs');
const { buildTable } = require('./lane-table.cjs');
// (the gh stub of a disabled run must stay unasked, the usage case needs the new flags to be meaningful: --pr x is wrong in any interface)

const LIB_REL = path.join('_shared', 'lib', 'pr-lane.cjs');
const CONSTANT_LINE = 'const PR_LANE_ENABLED = true;';
const FLIPPED_LINE = 'const PR_LANE_ENABLED = false;';

const original = fs.readFileSync(path.join(ROOT, LIB_REL), 'utf8').split('\n');
const standalone = original.filter((l) => l === CONSTANT_LINE);

/** A copy of `_shared` below a scratch dir; `flip` turns the constant off in the copy. Returns the facade path of the copy. */
function copyTree(label, flip) {
  const dir = R.scratch(label);
  fs.cpSync(path.join(ROOT, '_shared'), path.join(dir, '_shared'), { recursive: true });
  if (flip) {
    const file = path.join(dir, LIB_REL);
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const at = lines.indexOf(CONSTANT_LINE);
    assert.ok(at >= 0, 'constant line not found in the copy');
    fs.writeFileSync(file, lines.map((l, i) => (i === at ? FLIPPED_LINE : l)).join('\n'));
  }
  return path.join(dir, '_shared', 'a1-tools.cjs');
}

const tbl = buildTable('ln-kill');
const off = copyTree('ln-kill-off', true);
const on = copyTree('ln-kill-on', false);

t('LN-KILL-1', () => {
  assert.strictEqual(tbl.rows.length, 30);
  for (const row of tbl.rows) {
    const r = tbl.lane(row, { tools: off });
    assert.strictEqual(r.res.code, 0, `${row.label}: exit ${r.res.code} ${r.res.err.slice(0, 120)}`);
    const doc = oneJsonLine(r.res.out);
    assert.strictEqual(`${doc.lane}:${doc.reason}`, 'full:disabled', row.label);
    assert.deepStrictEqual(Object.keys(doc).sort(), ['base', 'base_oid', 'base_sha', 'carry', 'ci_evidence', 'files', 'head_sha', 'lane', 'reason']);
  }
});

t('LN-KILL-2', () => {
  const row = tbl.rows[0];
  const r = tbl.lane(row, { tools: off });
  assert.deepStrictEqual(r.gh.calls(), [], 'the disabled classifier asked gh');
  const bad = R.runLane(tbl.repo, r.head, 'ln-kill-usage', { tools: off, args: ['pr', 'lane', '--pr', 'x'] });
  assert.strictEqual(bad.res.code, 2);
});

t('LN-KILL-ON', () => {
  for (const row of tbl.rows.filter((_r, i) => i % 5 === 0)) {
    const r = tbl.lane(row, { tools: on });
    const doc = oneJsonLine(r.res.out);
    assert.strictEqual(`${doc.lane}:${doc.reason}`, `${row.lane}:${row.reason}`, row.label);
  }
});

t('LN-ROLLBACK-STANDALONE', () => {
  assert.strictEqual(standalone.length, 1, 'the constant must be one standalone line');
  assert.strictEqual(original.filter((l) => /\bPR_LANE_ENABLED\s*=[^=]/.test(l)).length, 1, 'a second assignment');
});

t('LN-BASES-ONE-PLACE', () => { // the allowed bases are one constant next to the kill switch, not a literal scattered in the logic
  assert.strictEqual(original.filter((l) => /^const PR_LANE_BASES = /.test(l)).length, 1);
  assert.strictEqual(original.filter((l) => /['"]main['"]/.test(l) && !l.startsWith('const PR_LANE_BASES') && !l.startsWith('//')).length, 0, 'a base name literal outside the constant');
});

summary('lane-kill-checks');
