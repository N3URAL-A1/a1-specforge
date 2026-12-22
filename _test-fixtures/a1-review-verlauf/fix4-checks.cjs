'use strict';
// Review round 3 checks (spec 057 T12, FR-008): FX4-*.
//   a. SW-DUTY-COUNTS-*  a scope with rows never accepts a counts-only pr round (findings_required), whatever came before
//   b. FX4-DUP-*          duplicate JSON keys in findings.json and sweep-<n>.json (json_duplicate_key), linear detector
//   c. FX4-LOCK-ERROR     a lock error that is not the timeout is not reported as a busy lock
//   d. FX4-NOT-LAST       a sweep for a round that is no longer the last stays sweep_not_owed
// Every case drives the real facade or the real exported function; nothing is copied into this file.
//
//   node fix4-checks.cjs          (run by run-tests.sh)

const fs = require('fs');
const path = require('path');
const { newRepo, cli, head, commit, readLog, writeFindings, legacyRound, ROOT, t, assert, summary } = require('./gate-lib.cjs');

const SCOPE = 'pr-1';
const J = (r) => JSON.parse(r.out.split('\n')[0]);
const FR = (repo) => cli(repo, ['review', 'round', '--kind', 'pr', '--findings', head(repo), '--phase', SCOPE]);
const CO = (repo, b, m) => cli(repo, ['review', 'round', '--kind', 'pr', '--blockers', String(b), '--majors', String(m), '--phase', SCOPE]);
const DEC = (repo, d) => cli(repo, ['review', 'round', '--kind', 'pr', '--decision', d, '--dialog-unverified', '--phase', SCOPE]);
const SW = (repo, n) => cli(repo, ['review', 'sweep', '--kind', 'pr', '--round', String(n), '--file', `sweep-${n}.json`, '--phase', SCOPE]);
const CHECK = (repo) => cli(repo, ['review', 'sweep', '--check', '--kind', 'pr', '--phase', SCOPE]);
const rowsFile = (repo) => path.join(repo, '.a1', 'phases', SCOPE, 'review-rows.jsonl');
const rowsText = (repo) => (fs.existsSync(rowsFile(repo)) ? fs.readFileSync(rowsFile(repo), 'utf8') : null);
const counted = (repo) => readLog(repo, SCOPE).filter((r) => r.gate === 'review-round-limit' && Number.isInteger(r.round_blockers) && r.round_state !== 'refused').length;
const REMEDY = 'review round --kind pr --findings <head_sha>';

/** A valid sweep file for every BLOCKER/MAJOR row of round n, recorded. */
function sweepRound(repo, n) {
  const owed = (rowsText(repo) || '').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l)).filter((r) => r.t === 'finding' && r.round === n && (r.sev === 'B' || r.sev === 'M'));
  const doc = { entries: owed.map((r) => ({ key: r.key, class: r.class, fixed: true, instances: 1, forms: ['f'], counter_tests: 1, probe: 'p' })), fix_diff_rechecked: true };
  fs.mkdirSync(path.join(repo, '.a1-review'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.a1-review', `sweep-${n}.json`), JSON.stringify(doc));
  const r = SW(repo, n);
  assert(r.code === 0, `sweep of round ${n}: ${r.out}${r.err}`.slice(0, 300));
}
function round1(label, spec) {
  const repo = newRepo(label);
  writeFindings(repo, spec);
  const r = FR(repo);
  assert(r.code === 0 || r.code === 1, `round 1: exit ${r.code} ${r.out}${r.err}`.slice(0, 300));
  return repo;
}
/** The counts-only call is refused: exit 2 findings_required, fixed remedy text, nothing recorded. */
function refusedCounts(repo, r) {
  const rows = rowsText(repo);
  const n = counted(repo);
  assert(r.code === 2 && J(r).reason === 'findings_required', `want exit 2 findings_required, got ${r.code}: ${r.out}${r.err}`.slice(0, 300));
  assert(r.err.includes(REMEDY), `the remedy text is missing: ${r.err}`.slice(0, 300));
  assert(Object.keys(J(r)).sort().join() === 'ok,reason', `extra fields: ${r.out}`.slice(0, 200));
  assert(rowsText(repo) === rows && counted(repo) === n, 'the refused call recorded something');
}

// --- a. the sweep duty for every call shape ------------------------------------------------------------------------
t('SW-DUTY-COUNTS-AFTER-ROWS a minors-only --findings round, then counts-only with 3 MAJORs and with 0: both exit 2 findings_required (the measured P1 input)', () => {
  const repo = round1('fx4-p1', { minor: [{}] });
  commit(repo);
  const a = CO(repo, 0, 3);
  refusedCounts(repo, a);
  refusedCounts(repo, CO(repo, 0, 0));
  assert(CHECK(repo).code === 0, 'check is unchanged');
});
t('SW-DUTY-COUNTS-SWEPT counts-only after a swept findings round with 5 MAJORs is refused (the sibling input)', () => {
  const repo = round1('fx4-swept', { major: [1, 2, 3, 4, 5].map((i) => ({ class: `cls-${i}` })) });
  sweepRound(repo, 1);
  commit(repo);
  refusedCounts(repo, CO(repo, 0, 0));
});
t('SW-DUTY-COUNTS-MINORS counts-only after a minors-only findings round is refused', () => {
  const repo = round1('fx4-minors', { minor: [{}, {}] });
  refusedCounts(repo, CO(repo, 0, 0));
});
t('SW-DUTY-COUNTS-EMPTY counts-only after a --findings round with no finding at all (no row, the line still pins) is refused', () => {
  const repo = round1('fx4-empty', {});
  assert(rowsText(repo) === null || rowsText(repo) === '', 'the round wrote rows');
  refusedCounts(repo, CO(repo, 0, 2));
});
t('SW-DUTY-COUNTS-OWED counts-only while the sweep is owed is refused findings_required (the pin decides, not the duty)', () => {
  const repo = round1('fx4-owed', { major: [{ class: 'a-b' }] });
  refusedCounts(repo, CO(repo, 0, 0));
});
t('SW-DUTY-COUNTS-PENDING counts-only while an owner decision is pending in a scope with rows is refused findings_required', () => {
  const repo = round1('fx4-pending', { major: [{ class: 'a-b' }] });
  sweepRound(repo, 1);
  commit(repo);
  writeFindings(repo, { major: [{ class: 'c-d' }] });
  assert(J(FR(repo)).state === 'owner_decision', 'round 2');
  refusedCounts(repo, CO(repo, 0, 1));
});
t('SW-DUTY-COUNTS-DECISION counts-only after an owner decision in a scope with rows is refused; --decision itself stays allowed', () => {
  const repo = round1('fx4-decision', { major: [{ class: 'a-b' }] });
  sweepRound(repo, 1);
  commit(repo);
  writeFindings(repo, { major: [{ class: 'c-d' }] });
  assert(J(FR(repo)).state === 'owner_decision', 'round 2');
  const d = DEC(repo, 'accept');
  assert(d.code === 0 && J(d).state === 'decided', `--decision after rows: ${d.out}${d.err}`.slice(0, 300));
  refusedCounts(repo, CO(repo, 0, 0));
  commit(repo);
  writeFindings(repo, { minor: [{}] });
  const f = FR(repo);
  assert(f.code === 0, `--findings after the decision: ${f.out}${f.err}`.slice(0, 300));
});
t('SW-DUTY-COUNTS-MIXED counts-only rounds before the first --findings round are legacy; the counts-only call after the first pin is refused', () => {
  const repo = newRepo('fx4-mixed');
  legacyRound(repo, SCOPE, 'pr', 0, 1);
  commit(repo);
  writeFindings(repo, { minor: [{}] });
  const f = FR(repo);
  assert(f.code === 0 && counted(repo) === 2, `findings round: ${f.out}${f.err}`.slice(0, 200));
  refusedCounts(repo, CO(repo, 0, 0));
});
t('SW-DUTY-COUNTS-LEGACY a scope with only counts-only rounds keeps the counts-only call (no findings_required, same states as before)', () => {
  const repo = newRepo('fx4-legacy');
  legacyRound(repo, SCOPE, 'pr', 0, 0);
  const states = [CO(repo, 0, 1), CO(repo, 0, 1), CO(repo, 0, 0)].map((r) => `${r.code}:${J(r).state}`);
  assert(states.join() === '0:revise,1:owner_decision,1:owner_decision_pending', states.join());
  assert(CHECK(repo).code === 0, 'check');
});
t('SW-DUTY-COUNTS-PLAN the plan kind has no rows and stays counts-only after rows in the same scope', () => {
  const repo = newRepo('fx4-plan'); // one shared non-pr scope: both kinds are legal there
  commit(repo);
  writeFindings(repo, { major: [{ class: 'a-b' }] });
  const pr = cli(repo, ['review', 'round', '--kind', 'pr', '--findings', head(repo), '--phase', 'phase-plan']);
  assert(pr.code === 0 && fs.existsSync(path.join(repo, '.a1', 'phases', 'phase-plan', 'review-rows.jsonl')), `setup, rows: ${pr.out}${pr.err}`.slice(0, 200));
  const r = cli(repo, ['review', 'round', '--kind', 'plan', '--blockers', '0', '--majors', '1', '--phase', 'phase-plan']);
  assert(r.code === 0 && J(r).state === 'proceed', `${r.out}${r.err}`.slice(0, 200));
});

// --- b. duplicate JSON keys ----------------------------------------------------------------------------------------
const intake = () => require(path.join(ROOT, '_shared', 'lib', 'review-intake.cjs'));
const DUP_MARK = ['ok', 'reason'].join();
function dupRefused(repo, r) {
  assert(r.code === 2 && J(r).reason === 'json_duplicate_key', `want exit 2 json_duplicate_key, got ${r.code}: ${r.out}${r.err}`.slice(0, 300));
  assert(Object.keys(J(r)).sort().join() === DUP_MARK, `extra fields (a key name?): ${r.out}`.slice(0, 200));
}
const FINDINGS_FORMS = [
  ['top', (s) => s.replace('{', '{"schema_version":2,')],
  ['entry', (s) => s.replace('"source":"reinhard"', '"source":"reinhard","source":"samuel"')],
  ['nested-in-extra', (s) => s.replace('"summary":"s"', '"summary":"s","x":{"a":1,"a":2}')],
  ['escaped', (s) => s.replace('{', '{"\\u0073chema_version":2,')],
  ['proto', (s) => s.replace('{', '{"__proto__":1,"__proto__":2,')],
];
for (const [name, mutate] of FINDINGS_FORMS) {
  t(`FX4-DUP-FINDINGS-${name} findings.json with a repeated key: exit 2 json_duplicate_key, no key name, nothing recorded; the file without it is read`, () => {
    const repo = newRepo(`fx4-dupf-${name}`);
    const file = writeFindings(repo, { major: [{ class: 'a-b' }] });
    const good = fs.readFileSync(file, 'utf8');
    const bad = mutate(good);
    assert(bad !== good, 'the form did not change the file');
    writeFindings(repo, { raw: bad });
    dupRefused(repo, FR(repo));
    assert(rowsText(repo) === null && counted(repo) === 0, 'something was recorded');
    writeFindings(repo, { raw: good });
    assert(FR(repo).code === 0, 'neighbour');
  });
}
t('FX4-DUP-FINDINGS-SAME-KEY-OTHER-OBJECT neighbour: the same key in two different objects is not a duplicate', () => {
  const repo = newRepo('fx4-dupf-ok');
  const file = writeFindings(repo, { major: [{ class: 'a-b' }, { class: 'c-d' }] });
  const good = fs.readFileSync(file, 'utf8');
  assert((good.match(/"source":/g) || []).length === 2, 'two entries with a source key');
  assert(FR(repo).code === 0, 'two entries share key names and that is fine');
});

const goodSweep = () => JSON.stringify({ entries: [{ key: '1.1', class: 'a-b', fixed: true, instances: 1, forms: ['f'], counter_tests: 1, probe: 'p' }], fix_diff_rechecked: true });
const SWEEP_FORMS = [
  ['top', (s) => s.replace('{', '{"entries":[],')],
  ['entry', (s) => s.replace('"fixed":true', '"fixed":true,"fixed":true')],
  ['nested-in-extra', (s) => s.replace('"fix_diff_rechecked":true', '"fix_diff_rechecked":true,"x":{"a":1,"a":2}')],
  ['escaped', (s) => s.replace('{', '{"\\u0065ntries":[],')],
  ['proto', (s) => s.replace('{', '{"__proto__":{},"__proto__":{},')],
];
for (const [name, mutate] of SWEEP_FORMS) {
  t(`FX4-DUP-SWEEP-${name} sweep file with a repeated key: exit 2 json_duplicate_key, no key name, no sweep line; the file without it is recorded`, () => {
    const repo = round1(`fx4-dups-${name}`, { major: [{ class: 'a-b' }] });
    const rows = rowsText(repo);
    const bad = mutate(goodSweep());
    assert(bad !== goodSweep(), 'the form did not change the file');
    fs.mkdirSync(path.join(repo, '.a1-review'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.a1-review', 'sweep-1.json'), bad);
    dupRefused(repo, SW(repo, 1));
    assert(rowsText(repo) === rows && readLog(repo, SCOPE).every((r) => r.gate !== 'review-sweep' || r.verdict !== 'pass'), 'something was recorded');
    fs.writeFileSync(path.join(repo, '.a1-review', 'sweep-1.json'), goodSweep());
    assert(SW(repo, 1).code === 0, 'neighbour');
  });
}
t('FX4-DUP-SWEEP-NEIGHBOUR the same key in two sibling objects is no duplicate (it reaches the unknown_field rule instead)', () => {
  const repo = round1('fx4-dups-sib', { major: [{ class: 'a-b' }] });
  fs.writeFileSync(path.join(repo, '.a1-review', 'sweep-1.json'), goodSweep().replace('"fix_diff_rechecked":true', '"fix_diff_rechecked":true,"x":{"a":1},"y":{"a":2}'));
  const r = SW(repo, 1);
  assert(r.code === 2 && J(r).reason === 'unknown_field', `${r.out}${r.err}`.slice(0, 300));
});

t('FX4-DUP-UNIT duplicateKey on the real export: escapes decode, siblings and arrays are fine, __proto__ is a plain key', () => {
  const dk = intake().duplicateKey;
  assert(typeof dk === 'function', 'export missing');
  const yes = ['{"a":1,"a":2}', '{"a":1,"\\u0061":2}', '{"x":{"a":1,"a":1}}', '[{"a":1},{"b":1,"b":1}]', '{"__proto__":1,"__proto__":1}', '{"a":{"b":1},"a":2}', '{"a\\"":1,"a\\"":2}'];
  const no = ['{}', '[]', '{"a":1,"b":2}', '{"a":{"a":1}}', '[{"a":1},{"a":1}]', '{"a":"a","b":"a"}', '{"a":[{"a":1}],"b":[{"a":1}]}', '{"__proto__":1,"constructor":2}', '{"a\\"":1,"a":2}', '"a"', '1'];
  for (const s of yes) assert(dk(s) === true, `${s} must be a duplicate`);
  for (const s of no) assert(dk(s) === false, `${s} must not be a duplicate`);
});

const MIB = 1024 * 1024;
const { LINEAR_BUDGET_MS: BUDGET_MS, minMs } = require('./timing.cjs');
function timed(label, text) {
  let res = null;
  const ms = minMs(() => { res = intake().duplicateKey(text); });
  assert(ms < BUDGET_MS, `${label}: ${ms.toFixed(1)} ms (min of 3)`);
  return res;
}
t('FX4-DUP-LINEAR 1 MiB bodies (many unique keys, deep nesting, escaped keys in many objects, one long key, one dup at the very end) each under 500 ms (min of 3 after a warm-up)', () => {
  const body = (n, f) => Array.from({ length: n }, (_v, i) => f(i)).join(',');
  const unique = `{${body(Math.floor(MIB / 11), (i) => `"k${i}":1`)}}`;
  assert(unique.length < MIB * 1.3 && timed('unique keys', unique) === false, 'unique keys');
  assert(timed('nested objects', '{"a":'.repeat(Math.floor(MIB / 5))) === false, 'nested objects');
  assert(timed('nested arrays', '['.repeat(MIB)) === false, 'nested arrays');
  assert(timed('escaped keys', `[${body(Math.floor(MIB / 17), () => '{"\\u0061\\u0062":1}')}]`) === false, 'escaped keys');
  assert(timed('one long key', `{"${'a'.repeat(MIB - 8)}":1}`) === false, 'one long key');
  assert(timed('dup at the end', `{${body(Math.floor(MIB / 11), (i) => `"k${i}":1`)},"k0":2}`) === true, 'dup at the end');
});

// --- c. lock errors ------------------------------------------------------------------------------------------------
t('FX4-LOCK-ERROR a lock directory that cannot be created is log_lock_error (exit 2, no path, no "busy" wording), not log_locked', () => {
  if (typeof process.getuid === 'function' && process.getuid() === 0) { console.log('SKIP  FX4-LOCK-ERROR runs as root: a read-only directory is writable'); return; }
  const repo = newRepo('fx4-lockerr');
  const gitDir = path.join(repo, '.git');
  fs.chmodSync(gitDir, 0o555);
  try {
    const t0 = Date.now();
    // the hull points the lock at its own directory (A1_OUTER_SANDBOX=1): switch that off so the lock lives in the read-only .git
    const r = cli(repo, ['review', 'round', '--kind', 'pr', '--blockers', '0', '--majors', '0', '--phase', SCOPE], { A1_OUTER_SANDBOX: '0' });
    assert(r.code === 2 && J(r).reason === 'log_lock_error', `${r.code}: ${r.out}${r.err}`.slice(0, 300));
    assert(!r.out.includes(repo) && !/held by another call/.test(r.out + r.err), `the message blames another call or echoes a path: ${r.out}${r.err}`.slice(0, 300));
    assert(Date.now() - t0 < 5000, 'a non-timeout error must not wait the retry time');
  } finally { fs.chmodSync(gitDir, 0o755); }
});

// --- d. FR-010: a sweep for a round that is no longer the last --------------------------------------------------------
t('FX4-NOT-LAST a sweep for round 1 after round 2 was recorded stays exit 2 sweep_not_owed', () => {
  const repo = round1('fx4-notlast', { major: [{ class: 'a-b' }] });
  sweepRound(repo, 1);
  commit(repo);
  writeFindings(repo, { major: [{ class: 'c-d' }] });
  assert(J(FR(repo)).state === 'owner_decision', 'round 2');
  const r = SW(repo, 1);
  assert(r.code === 2 && J(r).reason === 'sweep_not_owed', `${r.out}${r.err}`.slice(0, 300));
});

summary();
