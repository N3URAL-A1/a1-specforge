'use strict';
// Review round 2 fix (lane gate): a class whose final slug contains `reviewverlauf` or `a1verlauf` (letters and digits only,
// lower case) is refused as class_reserved, because the Review-Verlauf renderer refuses it and a pinned row could never
// render. Real facade, real library objects.
//
//   node fix2-checks.cjs          (run by run-tests.sh)

const fs = require('fs');
const path = require('path');
const { newRepo, cli, head, commit, readLog, writeFindings, t, assert, summary } = require('./gate-lib.cjs');

const rowsLib = () => require('../../_shared/lib/review-rows.cjs');
const SCOPE = 'pr-1';
const SLUG_CUT = 40;
const rowsFile = (repo) => path.join(repo, '.a1', 'phases', SCOPE, 'review-rows.jsonl');
const FR = (repo, h) => cli(repo, ['review', 'round', '--kind', 'pr', '--findings', h, '--phase', SCOPE]);
const J = (r) => JSON.parse(r.out);
const REMEDY = 'rename the class: it may not contain Review-Verlauf or a1-verlauf';
const PAD = 'a'.repeat(SLUG_CUT - 'a-review-verlauf'.length);

/** A refusal is an error record at most (the facade logs every call); it carries no round, rows or pin extras. */
function noExtras(added) {
  for (const rec of added) {
    const keys = Object.keys(rec).filter((k) => k.startsWith('round_') || k === 'rows_sha');
    assert(rec.verdict === 'error' && keys.length === 0, `log line with extras: ${JSON.stringify(rec)}`.slice(0, 250));
  }
}

const RESERVED = [
  'Review-Verlauf', 'review verlauf', 'A1-Verlauf', 'a1_verlauf', 'ReviewVerlauf', 'xx-review-verlauf-lib',
  `${PAD.slice(0, -1)}-review-verlauf-zzz`, // the cut at 40 characters keeps the whole name
];
const VALID = ['review', 'review-lauf', 'a1-ver', 'verlauf', 'review1verlauf', `${'a'.repeat(SLUG_CUT - 5)}-review-verlauf`];

for (const [i, cls] of RESERVED.entries()) {
  for (const sev of ['blocker', 'major', 'minor']) {
    t(`FX-RESERVED-REFUSE-${i}-${sev} ${JSON.stringify(cls)} is class_reserved, exit 2, no rows, no log line`, () => {
      const repo = newRepo(`fx-res-${i}-${sev}`);
      writeFindings(repo, { [sev]: [{ class: cls }] });
      const before = readLog(repo, SCOPE).length;
      const r = FR(repo, head(repo));
      assert(r.code === 2 && J(r).reason === 'class_reserved' && Array.isArray(J(r).keys), `exit ${r.code} ${r.out}`.slice(0, 200));
      assert(r.err.includes(REMEDY), `remedy missing: ${r.err}`.slice(0, 200));
      assert(!r.out.includes(cls) && !r.err.split(REMEDY).join('').includes(cls), 'the class text is echoed');
      assert(!fs.existsSync(rowsFile(repo)), 'a rows file was written');
      noExtras(readLog(repo, SCOPE).slice(before));
    });
  }
}

t('FX-RESERVED-REFUSE-UNCHANGED a refusal leaves an existing rows file byte for byte as it was', () => {
  const repo = newRepo('fx-res-keep');
  writeFindings(repo, { major: [{ class: 'a-b' }] });
  assert(FR(repo, head(repo)).code === 0, 'round 1');
  const text = fs.readFileSync(rowsFile(repo), 'utf8');
  const lines = readLog(repo, SCOPE).length;
  commit(repo);
  writeFindings(repo, { major: [{ class: 'ok-class' }], minor: [{ class: 'Review-Verlauf' }] });
  const r = FR(repo, head(repo));
  assert(r.code === 2 && J(r).reason === 'class_reserved', `${r.code} ${r.out}`.slice(0, 200));
  assert(fs.readFileSync(rowsFile(repo), 'utf8') === text, 'rows file changed');
  noExtras(readLog(repo, SCOPE).slice(lines));
});

t('FX-RESERVED-VALID neighbours stay valid through the facade', () => {
  for (const [i, cls] of VALID.entries()) {
    const repo = newRepo(`fx-res-ok-${i}`);
    writeFindings(repo, { major: [{ class: cls }] });
    const r = FR(repo, head(repo));
    assert(r.code === 0, `${JSON.stringify(cls)}: exit ${r.code} ${r.out}`.slice(0, 200));
  }
});

t('FX-RESERVED-CLASSSLUG classSlug refuses the final slug for every severity and keeps the neighbours', () => {
  for (const cls of RESERVED) {
    for (const sev of ['B', 'M', 'm']) {
      const s = rowsLib().classSlug(cls, sev);
      assert(!s.ok && s.reason === 'class_reserved', `${JSON.stringify(cls)} ${sev}: ${JSON.stringify(s)}`);
    }
  }
  for (const cls of VALID) assert(rowsLib().classSlug(cls, 'M').ok, `${JSON.stringify(cls)} refused`);
  assert(rowsLib().classSlug('x'.repeat(SLUG_CUT - 1) + '-review-verlauf', 'M').ok, 'name cut away by the 40 character cut');
});

t('FX-RESERVED-VALIDATEROW a finding row with a reserved class slug is invalid, so a read-back refuses it', () => {
  const row = { v: 1, t: 'finding', round: 1, key: '1.1', reviewer: 'reinhard', sev: 'M', class: 'x', caused: false };
  for (const cls of ['review-verlauf', 'a1-verlauf', 'xx-review-verlauf-lib', 'a1verlauf', 'reviewverlauf']) {
    for (const sev of ['B', 'M', 'm']) assert(!rowsLib().validateRow({ ...row, sev, class: cls }).ok, `${cls} ${sev} accepted`);
  }
  for (const cls of ['review', 'review-lauf', 'a1-ver', 'verlauf']) assert(rowsLib().validateRow({ ...row, class: cls }).ok, `${cls} refused`);
  const line = JSON.stringify({ ...row, class: 'review-verlauf' });
  let thrown = null;
  try { rowsLib().parseRows(`${line}\n`); } catch (e) { thrown = e; }
  assert(thrown && thrown.reason === 'rows_untrusted', 'parseRows accepted the row');
});

summary();
