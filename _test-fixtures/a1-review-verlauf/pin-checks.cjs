'use strict';
// Wave 7 follow-up checks PIN-*: rows without a pin record in the chain (review of PR-4, MINOR f4). One shared check in
// `assertPinned` covers every call shape: `review round --findings`, `review sweep`, `review verlauf render|check|splice`
// and `appendRows`. Class: the rows file is non-empty and NO pin record (a real round or sweep line carrying `rows_sha`) is in
// the chain: log deleted, log without a pin line, crash on the first round of a fresh scope, a counts-only round in between.
//
//   node pin-checks.cjs          (run by run-tests.sh)

const fs = require('fs');
const path = require('path');
const { newRepo, cli, head, commit, readLog, writeFindings, ROOT, t, assert, summary } = require('./gate-lib.cjs');

const rowsLib = require(path.join(ROOT, '_shared', 'lib', 'review-rows.cjs'));
const SCOPE = 'pr-1';
const J = (r) => JSON.parse(r.out.split('\n')[0]);
const ROW = { v: 1, t: 'finding', round: 1, key: '1.1', reviewer: 'reinhard', sev: 'M', class: 'fail-open', caused: false };
const rowsFile = (repo) => path.join(repo, '.a1', 'phases', SCOPE, 'review-rows.jsonl');
const logFile = (repo) => path.join(repo, '.a1', 'phases', SCOPE, 'gate-log.jsonl');
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);

function plantRows(repo) { rowsLib.appendRows(repo, SCOPE, [], [ROW]); assert(read(rowsFile(repo)) !== '', 'setup: rows'); }
function countsRound(repo) { return cli(repo, ['review', 'round', '--kind', 'pr', '--blockers', '0', '--majors', '0', '--phase', SCOPE]); }
function realChain(label) {
  const repo = newRepo(label);
  commit(repo);
  writeFindings(repo, { major: [{ class: 'fail-open' }] });
  const r = cli(repo, ['review', 'round', '--kind', 'pr', '--findings', head(repo), '--phase', SCOPE]);
  assert(r.code === 1 || r.code === 0, `round ${r.code} ${r.out}${r.err}`.slice(0, 200));
  return repo;
}

/** The five call shapes that read the rows file; each result must be exit 2 rows_without_pin and must write nothing. */
function calls(repo) {
  commit(repo);
  writeFindings(repo, { minor: [{}] });
  const dir = path.join(repo, '.a1-review');
  fs.writeFileSync(path.join(dir, 'sweep-1.json'), JSON.stringify({ entries: [{ key: '1.1', class: 'fail-open', fixed: false }], fix_diff_rechecked: true }));
  const body = path.join(path.dirname(repo), 'b.md');
  fs.writeFileSync(body, 'x');
  return [
    ['round', ['review', 'round', '--kind', 'pr', '--findings', head(repo), '--phase', SCOPE]],
    ['sweep', ['review', 'sweep', '--kind', 'pr', '--round', '1', '--file', 'sweep-1.json', '--phase', SCOPE]],
    ['render', ['review', 'verlauf', 'render', '--kind', 'pr', '--phase', SCOPE]],
    ['check', ['review', 'verlauf', 'check', '--kind', 'pr', '--pr-body-file', body, '--phase', SCOPE]],
    ['splice', ['review', 'verlauf', 'splice', '--kind', 'pr', '--body-file', body, '--out', path.join(repo, '.a1-review', 'o.md'), '--phase', SCOPE]],
  ];
}
function allRefused(repo) {
  const before = read(rowsFile(repo));
  for (const [name, args] of calls(repo)) {
    const r = cli(repo, args);
    assert(r.code === 2 && J(r).reason === 'rows_without_pin' && !('stray_tail_lines' in J(r)), `${name}: ${r.code} ${r.out}${r.err}`.slice(0, 300));
    assert(/log deleted: delete the rows to restart/.test(r.err) && /crash on the first round: cut the stray rows/.test(r.err), `${name} stderr: ${r.err}`.slice(0, 400));
  }
  assert(read(rowsFile(repo)) === before, 'the rows file was changed');
  assert(!fs.existsSync(path.join(repo, '.a1-review', 'o.md')), 'splice wrote a file');
}

t('PIN-UNIT assertPinned with rows and no pin record in the chain throws rows_without_pin with the fixed text, usage true, no stray_tail_lines', () => {
  const repo = newRepo('pin-unit');
  plantRows(repo);
  let err = null;
  try { rowsLib.assertPinned(repo, SCOPE, []); } catch (e) { err = e; }
  assert(err !== null && err.reason === 'rows_without_pin' && err.usage === true && err.stray_tail_lines === undefined, String(err && err.message));
  assert(err.message === rowsLib.NO_PIN_TEXT && /log deleted: delete the rows to restart/.test(err.message) && /crash on the first round: cut the stray rows/.test(err.message), err.message);
});
t('PIN-UNIT-EMPTY an empty or absent rows file without a pin is still fine (a fresh scope)', () => {
  const repo = newRepo('pin-empty');
  assert(rowsLib.assertPinned(repo, SCOPE, []).text === '', 'absent');
});
t('PIN-UNIT-PINNED a pin record in the chain keeps the old verdicts: a stray tail stays stray_tail', () => {
  const repo = realChain('pin-pinned');
  fs.appendFileSync(rowsFile(repo), `${JSON.stringify({ ...ROW, round: 2, key: '2.1' })}\n`);
  let err = null;
  try { rowsLib.assertPinned(repo, SCOPE, readLog(repo, SCOPE)); } catch (e) { err = e; }
  assert(err !== null && err.reason === 'rows_untrusted' && err.stray_tail_lines === 1, String(err && err.message));
});
t('PIN-LOG-DELETED rows and a deleted gate log: all five call shapes exit 2 rows_without_pin, nothing is written', () => {
  const repo = realChain('pin-del');
  assert(read(rowsFile(repo)) !== null, 'setup');
  fs.unlinkSync(logFile(repo));
  allRefused(repo);
});
t('PIN-NO-PIN-LINE the log exists but holds no rows_sha record (only a counts round): all five call shapes exit 2 rows_without_pin', () => {
  const repo = newRepo('pin-nopin');
  assert(countsRound(repo).code === 0, 'counts round');
  assert(readLog(repo, SCOPE).every((r) => typeof r.rows_sha !== 'string'), 'setup: no pin line');
  plantRows(repo);
  allRefused(repo);
});
t('PIN-FIRST-ROUND-CRASH a fresh scope with rows and no log line at all (crash before the first round line): rows_without_pin on every call shape', () => {
  const repo = newRepo('pin-first');
  plantRows(repo);
  assert(readLog(repo, SCOPE).length === 0, 'setup: no log');
  allRefused(repo);
});
t('PIN-COUNTS-BETWEEN rows without a pin, a counts-only round runs in between: the next --findings round and the other shapes are still refused', () => {
  const repo = newRepo('pin-between');
  plantRows(repo);
  const c = countsRound(repo);
  assert(c.code === 0, `counts round ${c.code} ${c.out}${c.err}`.slice(0, 200));
  assert(readLog(repo, SCOPE).length > 0, 'setup: the counts round wrote a log line');
  allRefused(repo);
});

summary();
