'use strict';
// Wave 1 checks RW-*: the gate-log extras, both exclude patterns, `roundRecords` and the pinned rows library
// (_shared/lib/review-rows.cjs). FR-004, FR-005, FR-006, FR-026. Library-level cases run in a throwaway git repo;
// the gate-log cases build chains with appendGateLine; nothing touches the primary checkout.
//
//   node rows-checks.cjs          (run by run-tests.sh)

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { newRepo, cli, git, ROOT, t, assert, summary } = require('./gate-lib.cjs');

const gateLog = () => require('../../_shared/lib/gate-log.cjs');
const rowsLib = () => require('../../_shared/lib/review-rows.cjs');
const roundLib = () => require('../../_shared/lib/review-round.cjs');
const sha = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const SCOPE = 'pr-1';
const OLD_PATTERN = '.a1/phases/*/gate-log.jsonl';
const ROWS_PATTERN = '.a1/phases/*/review-rows.jsonl';
const { HANG_BUDGET_MS: FIFO_BUDGET_MS } = require('./timing.cjs');
const MIB = 1024 * 1024;

const frow = (round, ord, sev, cls, caused) => ({ v: 1, t: 'finding', round, key: `${round}.${ord}`, reviewer: 'reinhard', sev, class: cls, caused: caused === true });
const srow = (round, ord, fixed) => ({ v: 1, t: 'sweep', round, key: `${round}.${ord}`, fixed, instances: 2, forms: 1, tests: 1 });

function rowsFile(repo) { return rowsLib().rowsPath(repo, SCOPE); }
// A real --findings round line (the pin accept-set of review-rows.cjs: gate, verdict/exit, kind pr, three integer counts).
const roundLine = (sha1) => ({ gate: 'review-round-limit', verdict: 'fail', exit: 1, round_kind: 'pr', round_blockers: 0, round_majors: 1, round_minors: 0, rows_sha: sha1 });
function pinned(sha1) { return [roundLine(sha1)]; }
function throwsReason(fn, reason) {
  try { fn(); } catch (e) { assert(e && e.reason === reason, `want reason ${reason}, got ${e && e.reason} (${e && e.message})`); return e; }
  throw new Error(`no throw (wanted ${reason})`);
}
function noTmp(dir) { return fs.readdirSync(dir).filter((n) => n.includes('.tmp.')); }
function gateRec(repo, extra) {
  const ctx = gateLog().gitContext(repo);
  return gateLog().appendGateLine({ root: ctx.root, commonDir: ctx.commonDir, scope: 'rx', gateId: 'review-round-limit', verdict: 'pass', exitCode: 0, headSha: 'a'.repeat(40), extra });
}

// --- FR-004: the pinned rows file ---------------------------------------------------------------------------
t('RW-PIN-OK a first append creates the file, returns the sha256 of its content, a second pinned append works', () => {
  const repo = newRepo('rw-pin');
  const s1 = rowsLib().appendRows(repo, SCOPE, [], [frow(1, 1, 'M', 'fail-open')]);
  assert(s1 === sha(fs.readFileSync(rowsFile(repo), 'utf8')), 'returned sha differs from the file');
  const s2 = rowsLib().appendRows(repo, SCOPE, pinned(s1), [srow(1, 1, true)]);
  assert(s2 !== s1 && s2 === sha(fs.readFileSync(rowsFile(repo), 'utf8')), 'second sha');
  const read = rowsLib().readRows(repo, SCOPE);
  assert(read.rows.length === 2 && read.sha === s2, 'readRows');
});

t('RW-PIN-TAMPER one changed byte makes the next append throw rows_untrusted, file byte-identical, no tmp file', () => {
  const repo = newRepo('rw-tamper');
  const s1 = rowsLib().appendRows(repo, SCOPE, [], [frow(1, 1, 'M', 'fail-open')]);
  const file = rowsFile(repo);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"M"', '"B"'));
  const before = fs.readFileSync(file);
  throwsReason(() => rowsLib().appendRows(repo, SCOPE, pinned(s1), [frow(2, 1, 'm', 'x-y')]), 'rows_untrusted');
  assert(Buffer.compare(before, fs.readFileSync(file)) === 0, 'file changed');
  assert(noTmp(path.dirname(file)).length === 0, 'tmp file left');
});

t('RW-PIN-UNPINNED a non-empty file with no pinning chain record is refused', () => {
  const repo = newRepo('rw-unpinned');
  rowsLib().appendRows(repo, SCOPE, [], [frow(1, 1, 'M', 'fail-open')]);
  // no pin record in the chain at all: the shared reason of assertPinned (spec 057 follow-up f4), not a stray tail
  throwsReason(() => rowsLib().appendRows(repo, SCOPE, [], [frow(2, 1, 'M', 'fail-open')]), 'rows_without_pin');
});

t('RW-PIN-LAST the pin is the rows_sha of the LAST record that carries one', () => {
  const repo = newRepo('rw-last');
  const s1 = rowsLib().appendRows(repo, SCOPE, [], [frow(1, 1, 'M', 'fail-open')]);
  const s2 = rowsLib().appendRows(repo, SCOPE, pinned(s1), [srow(1, 1, true)]);
  const chain = [roundLine(s1), { gate: 'b' }, roundLine(s2), { gate: 'd' }];
  assert(rowsLib().verifyPin(chain, s2).ok === true, 'last pin should verify');
  assert(rowsLib().verifyPin(chain, s1).ok === false, 'an older pin must not verify');
});

t('RW-EMPTY-EQ-ABSENT an absent file and an empty file are the same state for the pin check', () => {
  const repo = newRepo('rw-empty');
  const lib = rowsLib();
  assert(lib.EMPTY_SHA === sha(''), 'EMPTY_SHA is the sha256 of the empty string');
  assert(lib.readRows(repo, SCOPE).sha === lib.EMPTY_SHA, 'absent');
  fs.mkdirSync(path.dirname(rowsFile(repo)), { recursive: true });
  fs.writeFileSync(rowsFile(repo), '');
  assert(lib.readRows(repo, SCOPE).sha === lib.EMPTY_SHA, 'empty');
  assert(lib.verifyPin([], lib.EMPTY_SHA).ok && lib.verifyPin(pinned(lib.EMPTY_SHA), lib.EMPTY_SHA).ok, 'both pins accept the empty state');
  lib.appendRows(repo, SCOPE, pinned(lib.EMPTY_SHA), [frow(1, 1, 'M', 'fail-open')]);
});

t('RW-ATOMIC an append replaces the file by rename (new inode), no tmp file is left', () => {
  const repo = newRepo('rw-atomic');
  const s1 = rowsLib().appendRows(repo, SCOPE, [], [frow(1, 1, 'M', 'fail-open')]);
  const ino1 = fs.statSync(rowsFile(repo)).ino;
  rowsLib().appendRows(repo, SCOPE, pinned(s1), [frow(1, 2, 'm', 'naming-style')]);
  assert(fs.statSync(rowsFile(repo)).ino !== ino1, 'same inode: the file was appended in place');
  assert(noTmp(path.dirname(rowsFile(repo))).length === 0, 'tmp file left');
});

t('RW-SYMLINK a symlink at the rows path is refused and its target is untouched', () => {
  const repo = newRepo('rw-symlink');
  const dir = path.dirname(rowsFile(repo));
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(path.dirname(repo), 'target.jsonl');
  fs.writeFileSync(target, 'keep\n');
  fs.symlinkSync(target, rowsFile(repo));
  // the chain pins the target's content, so only the link check can refuse (a pin mismatch would hide a missing link check)
  throwsReason(() => rowsLib().appendRows(repo, SCOPE, pinned(sha('keep\n')), [frow(1, 1, 'M', 'fail-open')]), 'rows_untrusted');
  assert(fs.readFileSync(target, 'utf8') === 'keep\n' && noTmp(dir).length === 0 && fs.lstatSync(rowsFile(repo)).isSymbolicLink(), 'target, link or dir changed');
});

t('RW-FIFO a FIFO at the rows path is refused within 5 s, a directory is refused too', () => {
  const repo = newRepo('rw-fifo');
  const file = rowsFile(repo);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const mk = spawnSync('mkfifo', [file]);
  assert(mk.status === 0, 'mkfifo failed');
  try {
    const t0 = Date.now();
    throwsReason(() => rowsLib().appendRows(repo, SCOPE, [], [frow(1, 1, 'M', 'fail-open')]), 'rows_untrusted');
    assert(Date.now() - t0 < FIFO_BUDGET_MS, 'the refusal took too long');
  } finally {
    fs.unlinkSync(file);
  }
  fs.mkdirSync(file);
  throwsReason(() => rowsLib().readRows(repo, SCOPE), 'rows_untrusted'); // the scratch tree (and this directory) goes at process exit
});

t('RW-UNREADABLE an unreadable rows file is refused (skipped when running as root)', () => {
  if (typeof process.getuid === 'function' && process.getuid() === 0) return;
  const repo = newRepo('rw-unreadable');
  const s1 = rowsLib().appendRows(repo, SCOPE, [], [frow(1, 1, 'M', 'fail-open')]);
  fs.chmodSync(rowsFile(repo), 0);
  try { throwsReason(() => rowsLib().appendRows(repo, SCOPE, pinned(s1), [frow(2, 1, 'M', 'x-y')]), 'rows_untrusted'); } finally { fs.chmodSync(rowsFile(repo), 0o644); }
});

t('RW-SIZE-CAP a rows file above 2 MiB is refused without being read whole', () => {
  const repo = newRepo('rw-size');
  fs.mkdirSync(path.dirname(rowsFile(repo)), { recursive: true });
  fs.writeFileSync(rowsFile(repo), 'x'.repeat(2 * MIB + 1));
  throwsReason(() => rowsLib().readRows(repo, SCOPE), 'rows_untrusted');
});

t('RW-STRAY-TAIL an extra trailing line (crash window) names stray_tail_lines: 1; cutting it repairs the next append', () => {
  const repo = newRepo('rw-stray');
  const s1 = rowsLib().appendRows(repo, SCOPE, [], [frow(1, 1, 'M', 'fail-open')]);
  const file = rowsFile(repo);
  const good = fs.readFileSync(file, 'utf8');
  fs.appendFileSync(file, `${JSON.stringify(frow(2, 1, 'M', 'x-y'))}\n`);
  const e = throwsReason(() => rowsLib().appendRows(repo, SCOPE, pinned(s1), [frow(2, 1, 'M', 'x-y')]), 'rows_untrusted');
  assert(e.stray_tail_lines === 1 && /stray_tail_lines: 1/.test(e.message), `detail ${e.stray_tail_lines} / ${e.message}`);
  fs.writeFileSync(file, good);
  rowsLib().appendRows(repo, SCOPE, pinned(s1), [frow(2, 1, 'M', 'x-y')]);
});

t('RW-STRAY-UNRECOVERABLE a file that does not start with the pinned content is unrecoverable', () => {
  const repo = newRepo('rw-unrec');
  const s1 = rowsLib().appendRows(repo, SCOPE, [], [frow(1, 1, 'M', 'fail-open')]);
  const file = rowsFile(repo);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"M"', '"B"') + '{"v":1}\n');
  const e = throwsReason(() => rowsLib().appendRows(repo, SCOPE, pinned(s1), [frow(2, 1, 'M', 'x-y')]), 'rows_untrusted');
  assert(e.stray_tail_lines === undefined && /unrecoverable/.test(e.message), e.message);
});

t('RW-ROW-VALID validateRow accepts the two contract shapes and refuses a wrong key order, type or slug', () => {
  const v = rowsLib().validateRow;
  assert(v(frow(1, 1, 'B', 'fail-open', true)).ok && v(srow(2, 3, false)).ok, 'valid rows');
  assert(!v({ t: 'finding', v: 1, round: 1, key: '1.1', reviewer: 'reinhard', sev: 'M', class: 'ab', caused: false }).ok, 'key order');
  assert(!v(frow(1, 1, 'X', 'fail-open')).ok && !v(frow(1, 1, 'M', 'Bad Class')).ok && !v({ ...frow(1, 1, 'M', 'ab'), key: '2.1' }).ok, 'bad values');
  assert(!v({ ...srow(1, 1, true), fixed: 'yes' }).ok, 'fixed not boolean');
});

t('RW-CLASS-SLUG classSlug maps the spec examples and refuses short, empty and non-ASCII input', () => {
  const c = rowsLib().classSlug;
  assert(c('Path Traversal').slug === 'path-traversal' && c('fail--open!!').slug === 'fail-open', 'examples');
  assert(c('x'.repeat(60)).slug === 'x'.repeat(40) && c('a'.repeat(39) + ' b').slug === 'a'.repeat(39), 'cut to 40, strip trailing dash');
  assert(c('a').ok === false && c('--').ok === false && c(undefined).ok === false, 'short or missing');
  assert(c(`p${String.fromCharCode(0x430)}th`).ok === false && c(`ab${String.fromCharCode(0x200b)}`).ok === false, 'non-ASCII');
  assert(c('x'.repeat(81)).ok === false, 'raw limit 80');
});

// --- FR-005: extras and exclude patterns --------------------------------------------------------------------
const EXTRA_CASES = [
  ['round_minors', 3, '"round_minors":3', '"round_minors":-1'],
  ['rows_sha', sha('x'), `"rows_sha":"${sha('x')}"`, '"rows_sha":"xyz"'],
  ['sweep_round', 2, '"sweep_round":2', '"sweep_round":1.5'],
  ['sweep_findings', 4, '"sweep_findings":4', '"sweep_findings":-2'],
  ['sweep_instances', 5, '"sweep_instances":5', '"sweep_instances":"5"'],
  ['sweep_tests', 6, '"sweep_tests":6', '"sweep_tests":null'],
];
for (const [key, value, good, bad] of EXTRA_CASES) {
  t(`RW-EXTRA-${key} a valid value is written and verifies; a bad value is dropped by the writer`, () => {
    const repo = newRepo(`rw-extra-${key}`);
    const out = gateRec(repo, { [key]: value });
    assert(out.line.includes(good), `line lacks ${good}`);
    assert(gateLog().verifyChain(out.file).ok, 'verifyChain rejects a valid extra');
    const repo2 = newRepo(`rw-extra-bad-${key}`);
    const dropped = gateRec(repo2, { [key]: JSON.parse(bad.split(':').slice(1).join(':')) });
    assert(!dropped.line.includes(`"${key}"`), 'a bad value was written');
  });
  t(`RW-CHAIN-EXTRA-${key} the chain reader flags a hand-edited ${key}`, () => {
    const repo = newRepo(`rw-chain-${key}`);
    const out = gateRec(repo, { [key]: value });
    fs.writeFileSync(out.file, fs.readFileSync(out.file, 'utf8').replace(good, bad));
    const v = gateLog().verifyChain(out.file);
    assert(!v.ok && v.problems.some((p) => p.reason === `${key} is malformed`), JSON.stringify(v.problems));
  });
}

t('RW-EXTRA-SHA the rows_sha rule is exactly 64 lower-case hex characters', () => {
  const rule = (v) => gateLog().setRecordExtra({ rows_sha: v });
  const saved = process.stderr.write;
  const notes = [];
  process.stderr.write = (s) => { notes.push(String(s)); return true; };
  try {
    for (const v of ['xyz', 'A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), 5, null]) rule(v);
  } finally { process.stderr.write = saved; }
  assert(notes.length === 6 && notes.every((n) => /rows_sha \(bad_value\)/.test(n)), `stderr notes: ${notes.length}`);
});

t('RW-EXCLUDE-SECOND an info/exclude that holds only the old pattern gets the rows pattern on the first gate call', () => {
  const repo = newRepo('rw-exclude');
  const ctx = gateLog().gitContext(repo);
  const file = path.join(ctx.commonDir, 'info', 'exclude');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `# seed\n${OLD_PATTERN}\n`);
  const r = cli(repo, ['review', 'round', '--kind', 'plan', '--blockers', '0', '--majors', '1', '--phase', 'phase-excl']);
  assert(r.code === 0, `exit ${r.code} ${r.err}`);
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  assert(lines.filter((l) => l === OLD_PATTERN).length === 1 && lines.filter((l) => l === ROWS_PATTERN).length === 1, lines.join('|'));
  cli(repo, ['review', 'round', '--kind', 'plan', '--blockers', '0', '--majors', '0', '--phase', 'phase-excl']);
  assert(fs.readFileSync(file, 'utf8').split('\n').filter((l) => l === ROWS_PATTERN).length === 1, 'pattern added twice');
  assert(gateLog().EXCLUDE_PATTERNS.join() === [OLD_PATTERN, ROWS_PATTERN].join() && gateLog().EXCLUDE_PATTERN === OLD_PATTERN, 'exports');
});

t('RW-GIT-CLEAN git status stays clean while a gate log and a rows file exist', () => {
  const repo = newRepo('rw-gitclean');
  cli(repo, ['review', 'round', '--kind', 'pr', '--blockers', '0', '--majors', '1', '--phase', SCOPE]);
  rowsLib().appendRows(repo, SCOPE, [], [frow(1, 1, 'M', 'fail-open')]);
  assert(fs.existsSync(rowsFile(repo)), 'no rows file');
  const st = git(repo, ['status', '--porcelain=v1', '--untracked-files=all']);
  assert(st.code === 0 && st.out === '', `git status: ${st.out}`);
});

// --- FR-006: roundRecords -----------------------------------------------------------------------------------
const G = 'review-round-limit';
const CHAIN = [
  { gate: G, round_kind: 'pr', verdict: 'fail', round_blockers: 0, round_majors: 2 },
  { gate: G, round_kind: 'plan', verdict: 'fail', round_blockers: 1, round_majors: 0 },
  { gate: G, round_kind: 'pr', verdict: 'fail', round_blockers: 1, round_majors: 0, round_state: 'refused' },
  { gate: G, round_kind: 'pr', verdict: 'pass', round_decision: 'split' },
  { gate: 'pr-merge-check', round_kind: 'pr', verdict: 'pass', round_blockers: 9, round_majors: 9 },
  { gate: G, round_kind: 'pr', verdict: 'error', round_blockers: 0, round_majors: 0 },
  { gate: G, round_kind: 'pr', verdict: 'pass', round_blockers: 0, round_majors: 0, round_minors: 2 },
];
t('RW-RR-ORDER roundRecords returns exactly the non-refused pr round records in order', () => {
  const got = roundLib().roundRecords(CHAIN, 'pr');
  assert(got.length === 2 && got[0] === CHAIN[0] && got[1] === CHAIN[6], `got ${got.length}`);
});
t('RW-RR-REFUSED a refused round is absent', () => assert(!roundLib().roundRecords(CHAIN, 'pr').includes(CHAIN[2]), 'refused present'));
t('RW-RR-DECISION a decision is absent', () => assert(!roundLib().roundRecords(CHAIN, 'pr').includes(CHAIN[3]), 'decision present'));
t('RW-RR-KIND plan records come back for kind plan only', () => {
  const got = roundLib().roundRecords(CHAIN, 'plan');
  assert(got.length === 1 && got[0] === CHAIN[1], 'plan');
});
t('RW-RR-HISTORY historyFrom is rebuilt on the same predicate and keeps its result', () => {
  const h = roundLib().historyFrom(CHAIN, 'pr');
  assert(h.length === 4 && h[2].decision === 'split' && h[1].refused === true && h[3].blockers === 0, JSON.stringify(h));
});

// --- FR-026: suite registration -----------------------------------------------------------------------------
t('RW-SUITE-REG the suite is registered in ci_jobs.fixtures-rest, check-groups is ok, README count equals the runner count', () => {
  const groups = JSON.parse(fs.readFileSync(path.join(ROOT, '_test-fixtures', 'suite-groups.json'), 'utf8'));
  assert(groups.ci_jobs['fixtures-rest'].includes('a1-review-verlauf/run-tests.sh'), 'not in fixtures-rest');
  const r = spawnSync('bash', [path.join(ROOT, 'bin', 'run-suites.sh'), '--check-groups'], { cwd: ROOT, encoding: 'utf8' });
  assert(r.status === 0 && /ok, \d+ suites/.test(r.stdout), `check-groups: ${r.stdout}${r.stderr}`);
  const dirs = fs.readdirSync(path.join(ROOT, '_test-fixtures'), { withFileTypes: true }).filter((d) => d.isDirectory());
  let runners = 0;
  for (const d of dirs) runners += fs.readdirSync(path.join(ROOT, '_test-fixtures', d.name)).filter((n) => /^run.*\.sh$/.test(n)).length;
  const m = /^(\d+) fixture runners live under/m.exec(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'));
  assert(m && Number(m[1]) === runners, `README says ${m && m[1]}, real count ${runners}`);
});
t('RW-NO-BIG-FILE nothing at or above 1 MB is committed in the suite directory', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const big = walk(__dirname).filter((f) => fs.statSync(f).size >= MIB);
  assert(big.length === 0, big.join(','));
});

summary();
