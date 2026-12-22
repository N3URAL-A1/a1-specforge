'use strict';
// Wave 2 checks RD-*: `review round --kind pr --findings <head>` (FR-001, FR-002, FR-003, FR-007, FR-020): counts from
// findings.json, class slugs, pinned rows, duplicate head, caused_by_fix. Every case runs the real facade in a throwaway repo.
//
//   node round-checks.cjs          (run by run-tests.sh)

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { newRepo, cli, head, commit, readLog, writeFindings, writeBlock, legacyRound, t, assert, summary } = require('./gate-lib.cjs');

const SCOPE = 'pr-1';
const CANARY = 'A1-CANARY-7f3a9c';
const { HANG_BUDGET_MS: FIFO_BUDGET_MS } = require('./timing.cjs');
const EMPTY_SHA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const U = (...cp) => String.fromCharCode(...cp);

const FR = (repo, h, extra) => cli(repo, ['review', 'round', '--kind', 'pr', '--findings', h, ...(extra || []), '--phase', SCOPE]);
const CO = (repo, b, m, n) => cli(repo, ['review', 'round', '--kind', 'pr', '--blockers', String(b), '--majors', String(m), ...(n === undefined ? [] : ['--minors', String(n)]), '--phase', SCOPE]);
const J = (r) => JSON.parse(r.out);
const rowsFile = (repo) => path.join(repo, '.a1', 'phases', SCOPE, 'review-rows.jsonl');
const rowsText = (repo) => (fs.existsSync(rowsFile(repo)) ? fs.readFileSync(rowsFile(repo), 'utf8') : null);
const rowsOf = (repo) => (rowsText(repo) || '').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l));
const countedRounds = (repo) => readLog(repo, SCOPE).filter((r) => Number.isInteger(r.round_blockers) && r.round_state !== 'refused').length;
const nothingRecorded = (repo) => countedRounds(repo) === 0 && rowsText(repo) === null;
function round1(repo, spec) { writeFindings(repo, spec); return FR(repo, head(repo)); }
/** Records a valid class sweep for the BLOCKER/MAJOR rows of round n: the duty of spec 057 FR-008 that precedes the next round. */
function sweepRound(repo, n) {
  const owed = rowsOf(repo).filter((r) => r.t === 'finding' && r.round === n && (r.sev === 'B' || r.sev === 'M'));
  const doc = { entries: owed.map((r) => ({ key: r.key, class: r.class, fixed: true, instances: 1, forms: ['f'], counter_tests: 1, probe: 'p' })), fix_diff_rechecked: true };
  fs.mkdirSync(path.join(repo, '.a1-review'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.a1-review', `sweep-${n}.json`), JSON.stringify(doc));
  const r = cli(repo, ['review', 'sweep', '--kind', 'pr', '--round', String(n), '--file', `sweep-${n}.json`, '--phase', SCOPE]);
  assert(r.code === 0, `sweep of round ${n}: ${r.out}${r.err}`.slice(0, 300));
}
function reason(r, code, why) {
  assert(r.code === code, `exit ${r.code} (want ${code}): ${r.out}${r.err}`.slice(0, 400));
  if (why) assert(J(r).reason === why, `reason ${J(r).reason} (want ${why})`);
}
const THREE = { blocker: [{ class: 'Fail Open' }], major: [{ class: 'path-traversal' }, { class: 'x-y' }], minor: [{}, {}, {}] };

t('RD-FINDINGS-EQ-COUNTS --findings gives the same state, exit and JSON as the counts-only call, plus round_minors on the line', () => {
  const a = newRepo('rd-eq-a');
  const b = newRepo('rd-eq-b');
  const ra = round1(a, THREE);
  legacyRound(b, SCOPE, 'pr', 0, 0); // the counts-only form lives on only in a chain that already has such a round
  const rb = CO(b, 1, 2, 3);
  assert(ra.code === rb.code && ra.code === 0, `exit ${ra.code}/${rb.code}`);
  const { findings, ...rest } = J(ra);
  const plain = (o) => JSON.stringify({ ...o, scope_first_seen: undefined }); // only the seeded chain has a first line
  assert(plain(rest) === plain(J(rb)), `json differs ${JSON.stringify(rest)} vs ${rb.out}`);
  assert(Array.isArray(findings) && findings.length === 6, 'findings list');
  const line = readLog(a, SCOPE).pop();
  assert(line.round_minors === 3 && line.round_blockers === 1 && line.round_majors === 2 && /^[0-9a-f]{64}$/.test(line.rows_sha), JSON.stringify(line));
  const cLine = readLog(b, SCOPE).pop();
  assert(!('round_minors' in cLine) && !('rows_sha' in cLine), 'the counts-only line carries no new extras');
});

// --- FR-001: refusals ---------------------------------------------------------------------------------------
t('RD-PATH-SYMLINK-DIR a symlinked .a1-review is refused', () => {
  const repo = newRepo('rd-path-dir');
  const real = path.join(path.dirname(repo), 'elsewhere');
  fs.mkdirSync(real);
  fs.writeFileSync(path.join(real, 'findings.json'), JSON.stringify({ schema_version: 2, head_sha: head(repo), blocker: [], major: [], minor: [] }));
  fs.symlinkSync(real, path.join(repo, '.a1-review'));
  reason(FR(repo, head(repo)), 2, 'findings_untrusted');
  assert(nothingRecorded(repo), 'something was recorded');
});
t('RD-PATH-SYMLINK-FILE a symlinked findings.json is refused', () => {
  const repo = newRepo('rd-path-file');
  const src = writeFindings(repo, {});
  fs.renameSync(src, path.join(path.dirname(repo), 'real.json'));
  fs.symlinkSync(path.join(path.dirname(repo), 'real.json'), src);
  reason(FR(repo, head(repo)), 2, 'findings_untrusted');
  assert(nothingRecorded(repo), 'something was recorded');
});
t('RD-PATH-DIRECTORY a directory at findings.json is refused', () => {
  const repo = newRepo('rd-path-isdir');
  fs.mkdirSync(path.join(repo, '.a1-review', 'findings.json'), { recursive: true });
  reason(FR(repo, head(repo)), 2, 'findings_untrusted');
});
t('RD-PATH-FIFO a FIFO at findings.json is refused within 5 s', () => {
  const repo = newRepo('rd-path-fifo');
  fs.mkdirSync(path.join(repo, '.a1-review'));
  const file = path.join(repo, '.a1-review', 'findings.json');
  assert(spawnSync('mkfifo', [file]).status === 0, 'mkfifo');
  try {
    const t0 = Date.now();
    const r = FR(repo, head(repo));
    assert(Date.now() - t0 < FIFO_BUDGET_MS, 'the refusal hung');
    reason(r, 2, 'findings_untrusted');
  } finally { fs.unlinkSync(file); }
});
t('RD-PATH-SCHEMA schema_version 1, a missing file and broken JSON are refused', () => {
  const repo = newRepo('rd-path-schema');
  reason(FR(repo, head(repo)), 2, 'findings_untrusted');
  writeFindings(repo, { raw: JSON.stringify({ schema_version: 1, head_sha: head(repo), blocker: [], major: [], minor: [] }) });
  reason(FR(repo, head(repo)), 2, 'findings_untrusted');
  writeFindings(repo, { raw: '{"schema_version":2,' });
  reason(FR(repo, head(repo)), 2, 'findings_untrusted');
  assert(nothingRecorded(repo), 'something was recorded');
});
t('RD-PATH-SIZE a findings.json above 1 MiB is refused', () => {
  const repo = newRepo('rd-path-size');
  writeFindings(repo, { raw: `{"schema_version":2,"pad":"${'x'.repeat(1024 * 1024)}"}` });
  reason(FR(repo, head(repo)), 2, 'findings_untrusted');
});
t('RD-HEAD-FILE the head argument differs from the head in the file', () => {
  const repo = newRepo('rd-head-file');
  writeFindings(repo, { head: 'b'.repeat(40) });
  reason(FR(repo, head(repo)), 2, 'head_mismatch');
  assert(nothingRecorded(repo), 'something was recorded');
});
t('RD-HEAD-WORKTREE the head argument (and the file) differ from the worktree HEAD; a non-hex argument is refused', () => {
  const repo = newRepo('rd-head-wt');
  writeFindings(repo, { head: 'b'.repeat(40) });
  reason(FR(repo, 'b'.repeat(40)), 2, 'head_mismatch');
  reason(FR(repo, 'nothex'), 2, 'head_mismatch');
  assert(nothingRecorded(repo), 'something was recorded');
});
for (const flag of [['--blockers', '1'], ['--majors', '1'], ['--minors', '1'], ['--decision', 'accept']]) {
  t(`RD-MIXED-${flag[0].slice(2)} --findings together with ${flag[0]} is a mixed call`, () => {
    const repo = newRepo('rd-mixed');
    writeFindings(repo, {});
    reason(FR(repo, head(repo), flag), 2, 'mixed_call');
    assert(nothingRecorded(repo), 'something was recorded');
  });
}
t('RD-KIND --findings with --kind plan is refused', () => {
  const repo = newRepo('rd-kind');
  writeFindings(repo, {});
  reason(cli(repo, ['review', 'round', '--kind', 'plan', '--findings', head(repo), '--phase', SCOPE]), 2, 'kind_invalid');
});

// --- FR-002: classes ----------------------------------------------------------------------------------------
t('RD-CLASS-SLUG the class slug table: spaces and case, doubled dashes, cut to 40, MINOR default', () => {
  const repo = newRepo('rd-class');
  const long = `${'abcdefghi '.repeat(5)}tail`;
  const r = round1(repo, { blocker: [{ class: 'Path Traversal' }, { class: 'fail--open!!' }], major: [{ class: long }], minor: [{}, { class: 'Style Nit' }] });
  assert(r.code === 0, r.out + r.err);
  const classes = rowsOf(repo).map((x) => x.class);
  assert(classes[0] === 'path-traversal' && classes[1] === 'fail-open' && classes[2].length <= 40 && !classes[2].endsWith('-') && classes[2].startsWith('abcdefghi-abcdefghi'), classes.join(','));
  assert(classes[3] === 'unclassified' && classes[4] === 'style-nit', classes.join(','));
});
t('RD-MINOR-UNCLASSIFIED a MINOR without class is unclassified and a BLOCKER row never is', () => {
  const repo = newRepo('rd-minor');
  round1(repo, { blocker: [{ class: 'a-b' }], minor: [{ class: null }, {}] });
  const rows = rowsOf(repo);
  assert(rows.filter((x) => x.class === 'unclassified').length === 2 && rows[0].class === 'a-b', JSON.stringify(rows));
});
t('RD-CLASS-MISSING a BLOCKER or MAJOR without class exits 2, lists the keys only, records nothing', () => {
  const repo = newRepo('rd-missing');
  const r = round1(repo, { blocker: [{ class: 'ok-one' }], major: [{ title: CANARY }, { class: 'fine' }, {}] });
  reason(r, 2, 'class_missing');
  assert(J(r).keys.join() === '1.2,1.4' && !(r.out + r.err).includes(CANARY), r.out);
  assert(nothingRecorded(repo), 'something was recorded');
});
t('RD-CLASS-SHORT a slug shorter than 2 characters is class_invalid', () => {
  const repo = newRepo('rd-short');
  reason(round1(repo, { major: [{ class: 'a' }] }), 2, 'class_invalid');
  reason(round1(repo, { major: [{ class: '!!' }] }), 2, 'class_invalid');
  assert(nothingRecorded(repo), 'something was recorded');
});
for (const [name, cp] of [['cyrillic', U(0x430)], ['fullwidth', U(0xff41)], ['nbsp', U(0xa0)], ['zero-width', U(0x200b)]]) {
  t(`RD-CLASS-NONASCII-${name} a class with a ${name} character is class_invalid`, () => {
    const repo = newRepo(`rd-nonascii-${name}`);
    const r = round1(repo, { blocker: [{ class: `fail${cp}open` }] });
    reason(r, 2, 'class_invalid');
    assert(nothingRecorded(repo), 'something was recorded');
  });
}
t('RD-CLASS-NOWRITE a rejected call leaves an existing rows file byte-identical', () => {
  const repo = newRepo('rd-nowrite');
  round1(repo, { major: [{ class: 'one-class' }] });
  const before = rowsText(repo);
  commit(repo);
  reason(round1(repo, { major: [{ class: 'ok-class' }, {}] }), 2, 'class_missing');
  assert(rowsText(repo) === before, 'rows file changed');
});

// --- FR-003: rows and output --------------------------------------------------------------------------------
t('RD-ROWS four rows 1.1..1.4 in the order blocker, major, minor with sev, reviewer and caused', () => {
  const repo = newRepo('rd-rows');
  const r = round1(repo, {
    blocker: [{ class: 'fail-open', source: 'reinhard+samuel', caused_by_fix: true }],
    major: [{ class: 'a-b', source: 'samuel' }, { class: 'c-d' }],
    minor: [{ class: 'm-n', caused_by_fix: false }],
  });
  assert(r.code === 0, r.out + r.err);
  const rows = rowsOf(repo);
  assert(rows.map((x) => x.key).join() === '1.1,1.2,1.3,1.4' && rows.map((x) => x.sev).join() === 'B,M,M,m', JSON.stringify(rows));
  assert(rows.map((x) => x.reviewer).join() === 'reinhard+samuel,samuel,reinhard,reinhard' && rows.map((x) => x.caused).join() === 'true,false,false,false', JSON.stringify(rows));
  assert(rows.every((x) => x.v === 1 && x.t === 'finding' && x.round === 1), 'row shape');
});
t('RD-KEYS stdout findings[] holds key, sev and class only', () => {
  const repo = newRepo('rd-keys');
  const r = round1(repo, THREE);
  const list = J(r).findings;
  assert(list.every((f) => Object.keys(f).join() === 'key,sev,class') && list[0].key === '1.1' && list[0].class === 'fail-open', r.out);
});
t('RD-STDOUT-ONLY-ENUMS a second round numbers its keys from 2.1 and the log line pins the file', () => {
  const repo = newRepo('rd-round2');
  round1(repo, { major: [{ class: 'a-b' }] });
  sweepRound(repo, 1);
  commit(repo);
  const r = round1(repo, { major: [{ class: 'c-d' }] });
  assert(r.code === 1 && J(r).findings[0].key === '2.1', r.out);
  const pinned = readLog(repo, SCOPE).pop().rows_sha;
  const crypto = require('crypto');
  assert(pinned === crypto.createHash('sha256').update(rowsText(repo)).digest('hex'), 'rows_sha is not the sha256 of the file');
});
t('RD-CANARY a canary in titles, details and file paths appears in no output, row or log line', () => {
  const repo = newRepo('rd-canary');
  const r = round1(repo, { blocker: [{ class: 'fail-open', title: CANARY, detail: CANARY, file: `${CANARY}.cjs` }], major: [{ class: 'a-b', title: CANARY }] });
  const log = fs.readFileSync(path.join(repo, '.a1', 'phases', SCOPE, 'gate-log.jsonl'), 'utf8');
  assert(![r.out, r.err, rowsText(repo), log].some((s) => s.includes(CANARY)), 'the canary leaked');
});
t('RD-CLEAN a clean round has the empty-string rows_sha on its line and creates no rows file', () => {
  const repo = newRepo('rd-clean');
  const r = round1(repo, {});
  assert(r.code === 0 && J(r).state === 'proceed' && J(r).findings.length === 0, r.out);
  assert(readLog(repo, SCOPE).pop().rows_sha === EMPTY_SHA && rowsText(repo) === null, 'clean round state');
});
t('RD-PENDING a refused round (decision pending) exits 1 owner_decision_pending, writes no rows', () => {
  const repo = newRepo('rd-pending');
  round1(repo, { major: [{ class: 'a-b' }] });
  sweepRound(repo, 1);
  commit(repo);
  round1(repo, { major: [{ class: 'a-b' }] });
  const before = rowsText(repo);
  commit(repo);
  const r = round1(repo, { major: [{ class: 'c-d' }] });
  assert(r.code === 1 && J(r).state === 'owner_decision_pending', r.out);
  assert(rowsText(repo) === before && readLog(repo, SCOPE).pop().round_state === 'refused', 'rows written or line not refused');
});
t('RD-MERGED one merged entry cited by both reviewers is one row, reinhard+samuel, and a BLOCKER is never lowered', () => {
  const repo = newRepo('rd-merged');
  const h = head(repo);
  const rb = writeBlock(repo, 'r.json', { major: [{ title: 'same', file: 'x.cjs', line: 4, class: 'fail-open' }] });
  const sb = writeBlock(repo, 's.json', { blocker: [{ title: 'same', file: 'x.cjs', line: 4, class: 'fail-open' }] });
  const w = cli(repo, ['pr', 'findings', '--write', '--worktree', repo, '--head', h, '--base', h, '--reinhard', rb, '--samuel', sb]);
  assert(w.code === 0, w.out + w.err);
  const r = FR(repo, h);
  const rows = rowsOf(repo);
  assert(r.code === 0 && rows.length === 1 && rows[0].reviewer === 'reinhard+samuel' && rows[0].sev === 'B', JSON.stringify(rows));
});

// --- FR-007: duplicate head ---------------------------------------------------------------------------------
t('RD-DUP-HEAD a second --findings call for the same head exits 2 round_already_recorded and changes nothing', () => {
  const repo = newRepo('rd-dup');
  round1(repo, { major: [{ class: 'a-b' }] });
  const before = rowsText(repo);
  const r = FR(repo, head(repo));
  reason(r, 2, 'round_already_recorded');
  assert(rowsText(repo) === before && countedRounds(repo) === 1, 'rows or round count changed');
});
t('RD-DUP-COUNTSONLY-REFUSED a counts-only call in a scope with rows is refused findings_required (it recorded no rows, so it would hide a round from the sweep duty)', () => {
  const repo = newRepo('rd-dup-co');
  round1(repo, { major: [{ class: 'a-b' }] });
  sweepRound(repo, 1);
  const before = countedRounds(repo);
  const r = CO(repo, 0, 0);
  reason(r, 2, 'findings_required');
  assert(countedRounds(repo) === before, 'a round was counted');
});

// --- tampering and the crash window -------------------------------------------------------------------------
function tampered(label, mutate, want) {
  t(label, () => {
    const repo = newRepo('rd-tamper');
    round1(repo, { major: [{ class: 'a-b' }] });
    mutate(repo);
    commit(repo);
    const before = rowsText(repo);
    const logBefore = fs.readFileSync(path.join(repo, '.a1', 'phases', SCOPE, 'gate-log.jsonl'), 'utf8').split('\n').length;
    writeFindings(repo, { major: [{ class: 'c-d' }] });
    const r = FR(repo, head(repo));
    reason(r, 2, want);
    assert(rowsText(repo) === before, 'rows file changed by the refused call');
    assert(!readLog(repo, SCOPE).slice(logBefore - 1).some((x) => Number.isInteger(x.round_blockers)), 'a round line was written');
  });
}
tampered('RD-TAMPER-BYTE one changed byte in the rows file is rows_untrusted', (repo) => fs.writeFileSync(rowsFile(repo), rowsText(repo).replace('"M"', '"B"')), 'rows_untrusted');
tampered('RD-TAMPER-TRUNC a truncated rows file is rows_untrusted', (repo) => fs.writeFileSync(rowsFile(repo), rowsText(repo).slice(0, 30)), 'rows_untrusted');
tampered('RD-TAMPER-SYMLINK a symlink at the rows path is rows_untrusted', (repo) => {
  const copy = path.join(path.dirname(repo), 'copy.jsonl');
  fs.writeFileSync(copy, rowsText(repo));
  fs.unlinkSync(rowsFile(repo));
  fs.symlinkSync(copy, rowsFile(repo));
}, 'rows_untrusted');
tampered('RD-TAMPER-LOGLINE a broken gate-log chain (a duplicated line) is untrusted_log', (repo) => {
  const f = path.join(repo, '.a1', 'phases', SCOPE, 'gate-log.jsonl');
  const lines = fs.readFileSync(f, 'utf8').split('\n').filter((l) => l !== '');
  fs.writeFileSync(f, `${JSON.stringify(JSON.parse(lines[0]))}\n${lines.slice(0, 1).join('\n')}\n`);
}, 'untrusted_log');
t('RD-CRASH-WINDOW rows written but no log line: stray_tail_lines names the tail, the round count is unaffected, cutting it repairs', () => {
  const repo = newRepo('rd-crash');
  round1(repo, { major: [{ class: 'a-b' }] });
  sweepRound(repo, 1);
  const good = rowsText(repo);
  fs.appendFileSync(rowsFile(repo), `${JSON.stringify({ v: 1, t: 'finding', round: 2, key: '2.1', reviewer: 'reinhard', sev: 'M', class: 'c-d', caused: false })}\n`);
  commit(repo);
  writeFindings(repo, { major: [{ class: 'c-d' }] });
  const r = FR(repo, head(repo));
  reason(r, 2, 'rows_untrusted');
  assert(J(r).stray_tail_lines === 1 && countedRounds(repo) === 1, r.out);
  fs.writeFileSync(rowsFile(repo), good);
  assert(FR(repo, head(repo)).code === 1, 'the repaired call was refused');
  assert(rowsOf(repo).length === 3 && countedRounds(repo) === 2, 'round 2 not recorded after the repair'); // finding, sweep, finding
});

t('RD-CRASH-WRITEFAIL a failed rows write leaves no pin on the log line, so the retry succeeds (skipped as root)', () => {
  if (typeof process.getuid === 'function' && process.getuid() === 0) return;
  const repo = newRepo('rd-wfail');
  round1(repo, { major: [{ class: 'a-b' }] });
  sweepRound(repo, 1);
  commit(repo);
  writeFindings(repo, { major: [{ class: 'c-d' }] });
  const dir = path.join(repo, '.a1', 'phases', SCOPE);
  fs.chmodSync(dir, 0o555);
  let failed;
  try { failed = FR(repo, head(repo)); } finally { fs.chmodSync(dir, 0o755); }
  assert(failed.code !== 0 && countedRounds(repo) === 1, `the failed write must not count a round (exit ${failed.code})`);
  const retry = FR(repo, head(repo));
  assert(retry.code === 1 && J(retry).state === 'owner_decision' && J(retry).findings[0].key === '2.1', `retry: ${retry.out}${retry.err}`.slice(0, 300));
});

// --- FR-020: caused_by_fix ----------------------------------------------------------------------------------
function mergedCaused(rv, sv) {
  const repo = newRepo('rd-caused');
  const h = head(repo);
  const one = (v) => ({ major: [{ title: 'same', file: 'x.cjs', line: 4, class: 'fail-open', ...(v === undefined ? {} : { caused_by_fix: v }) }] });
  const rb = writeBlock(repo, 'r.json', one(rv));
  const sb = writeBlock(repo, 's.json', one(sv));
  const w = cli(repo, ['pr', 'findings', '--write', '--worktree', repo, '--head', h, '--base', h, '--reinhard', rb, '--samuel', sb]);
  assert(w.code === 0, w.out + w.err);
  FR(repo, h);
  return { rows: rowsOf(repo), doc: JSON.parse(fs.readFileSync(path.join(repo, '.a1-review', 'findings.json'), 'utf8')) };
}
t('RD-CAUSED-KEPT pr findings --write keeps caused_by_fix: true and the row has caused: true', () => {
  const repo = newRepo('rd-caused-kept');
  const h = head(repo);
  const rb = writeBlock(repo, 'r.json', { major: [{ class: 'fail-open', caused_by_fix: true }, { class: 'a-b' }] });
  const w = cli(repo, ['pr', 'findings', '--write', '--worktree', repo, '--head', h, '--base', h, '--reinhard', rb]);
  assert(w.code === 0, w.out + w.err);
  const doc = JSON.parse(fs.readFileSync(path.join(repo, '.a1-review', 'findings.json'), 'utf8'));
  assert(doc.major[0].caused_by_fix === true, 'the field was dropped from findings.json');
  FR(repo, h);
  assert(rowsOf(repo).map((x) => x.caused).join() === 'true,false', 'caused flags');
});
t('RD-CAUSED-INVALID a non-boolean caused_by_fix is invalid like the other fields', () => {
  const repo = newRepo('rd-caused-invalid');
  const h = head(repo);
  const rb = writeBlock(repo, 'r.json', { major: [{ class: 'a-b', caused_by_fix: 'yes' }] });
  const w = cli(repo, ['pr', 'findings', '--write', '--worktree', repo, '--head', h, '--base', h, '--reinhard', rb]);
  assert(w.code === 1 && /caused_by_fix_not_boolean/.test(w.out), w.out + w.err);
  writeFindings(repo, { major: [{ class: 'a-b', caused_by_fix: 'yes' }] });
  reason(FR(repo, h), 2, 'findings_untrusted');
});
t('RD-CAUSED-MERGE two merged sources: true on either side gives true, absent reads as false', () => {
  assert(mergedCaused(true, false).rows[0].caused === true, 'reinhard true');
  assert(mergedCaused(false, true).rows[0].caused === true, 'samuel true (winner has false)');
  assert(mergedCaused(undefined, true).rows[0].caused === true, 'absent + true');
  assert(mergedCaused(undefined, undefined).rows[0].caused === false, 'both absent');
});

summary();
