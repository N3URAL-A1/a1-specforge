'use strict';
// Review round 1 fixes of Waves 1+2 (lane gate), checks FX-*: the pin accepts only real round records (class A), the gate
// state spans of `review round` hold the gate-log lock from read to log line (class B), and the minors of that round
// (inactive log hook, `unclassified` for B/M, merge cap, partial tail, usage flag). Real facade, real library objects.
//
//   node fix1-checks.cjs          (run by run-tests.sh)

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { newRepo, cli, head, commit, readLog, writeFindings, ROOT, TOOLS, t, assert, summary } = require('./gate-lib.cjs');

const gateLog = () => require('../../_shared/lib/gate-log.cjs');
const rowsLib = () => require('../../_shared/lib/review-rows.cjs');
const roundLib = () => require('../../_shared/lib/review-round.cjs');
const SCOPE = 'pr-1';
const PARALLEL = 3;
const MAX_MERGED = 400;
const sha = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const rowsFile = (repo) => path.join(repo, '.a1', 'phases', SCOPE, 'review-rows.jsonl');
const FR = (repo, h) => cli(repo, ['review', 'round', '--kind', 'pr', '--findings', h, '--phase', SCOPE]);
const J = (r) => JSON.parse(r.out);
const GOOD = (cls) => ({ blocker: [{ class: cls || 'fail-open' }], major: [{ class: 'path-traversal' }] });

const PLAN_SCOPE = 'phase-lock'; // kind plan is refused in a pr-<n> scope

/** Runs `n` copies of the CLI at the same time in one repo; returns {code, out}[] (stdout kept per call). */
function parallel(repo, args, n) {
  const dir = path.join(path.dirname(repo), 'par');
  fs.mkdirSync(dir, { recursive: true });
  const script = 'for i in $(seq 1 "$1"); do (node "$2" "${@:3}" > "$PAR/o$i" 2>&1; echo $? > "$PAR/c$i") & done; wait';
  spawnSync('bash', ['-c', script, 'par', String(n), TOOLS, ...args], { cwd: repo, encoding: 'utf8', timeout: 120000, env: { ...process.env, HOME: path.join(path.dirname(repo), 'home'), PAR: dir } });
  const out = [];
  for (let i = 1; i <= n; i++) out.push({ code: Number(fs.readFileSync(path.join(dir, `c${i}`), 'utf8')), out: fs.readFileSync(path.join(dir, `o${i}`), 'utf8') });
  return out;
}

/** Appends a hand-built line to the scope log (what a hand edit of the chain plus a re-link would write). */
function forge(repo, f) {
  const ctx = gateLog().gitContext(repo);
  gateLog().appendGateLine({ root: ctx.root, commonDir: ctx.commonDir, scope: SCOPE, gateId: f.gate, verdict: f.verdict, exitCode: f.exit, headSha: head(repo), ts: '2026-12-01T00:00:00.000Z', extra: f.extra });
}

// --- class A: the pin comes from a real round record only -----------------------------------------------------
const COUNTS = { round_kind: 'pr', round_blockers: 0, round_majors: 2, round_minors: 0 };
const SWEEP = { round_kind: 'pr', sweep_round: 1, sweep_findings: 2, sweep_instances: 2, sweep_tests: 2 }; // what `review sweep` writes
const without = (o, k) => Object.fromEntries(Object.entries(o).filter(([n]) => n !== k));
/** Forged pin lines of gate review-sweep that miss one property of the real shape. */
function sweepForms() {
  const line = (extra, over) => ({ gate: 'review-sweep', verdict: 'pass', exit: 0, extra, ...(over || {}) });
  return [
    ['sweep-no-kind', line(without(SWEEP, 'round_kind'))],
    ['sweep-kind-plan', line({ ...SWEEP, round_kind: 'plan' })],
    ['sweep-round-zero', line({ ...SWEEP, sweep_round: 0 })],
    ['sweep-no-findings', line(without(SWEEP, 'sweep_findings'))],
    ['sweep-no-instances', line(without(SWEEP, 'sweep_instances'))],
    ['sweep-no-tests', line(without(SWEEP, 'sweep_tests'))],
    ['sweep-verdict-fail', line(SWEEP, { verdict: 'fail', exit: 1 })],
    ['sweep-verdict-exit-mismatch', line(SWEEP, { verdict: 'pass', exit: 1 })],
    ['sweep-with-counts', line({ ...SWEEP, round_blockers: 0, round_majors: 2 })],
    ['sweep-with-decision', line({ ...SWEEP, round_decision: 'accept' })],
    ['sweep-refused', line({ ...SWEEP, round_state: 'refused' })],
  ];
}
const FORMS = [
  ['other-gate', { gate: 'any-gate', verdict: 'pass', exit: 0, extra: {} }],
  ['verdict-error', { gate: 'review-round-limit', verdict: 'error', exit: 2, extra: COUNTS }],
  ['decision', { gate: 'review-round-limit', verdict: 'pass', exit: 0, extra: { round_kind: 'pr', round_decision: 'accept' } }],
  ['refused', { gate: 'review-round-limit', verdict: 'fail', exit: 1, extra: { ...COUNTS, round_state: 'refused' } }],
  ['kind-plan', { gate: 'review-round-limit', verdict: 'fail', exit: 1, extra: { ...COUNTS, round_kind: 'plan' } }],
  ['no-counts', { gate: 'review-round-limit', verdict: 'pass', exit: 0, extra: { round_kind: 'pr' } }],
  ['no-minors', { gate: 'review-round-limit', verdict: 'fail', exit: 1, extra: { round_kind: 'pr', round_blockers: 0, round_majors: 2 } }],
  ['verdict-exit-mismatch', { gate: 'review-round-limit', verdict: 'pass', exit: 1, extra: COUNTS }],
  // spec 057 Wave 3: the sweep writer exists, so a pin line of gate review-sweep must have the full shape it writes
  ...sweepForms(),
];
for (const [name, form] of FORMS) {
  t(`FX-PIN-FORGE-${name} a re-pin line of this form does not move the pin: rows_untrusted, rounds and history unchanged`, () => {
    const repo = newRepo(`fx-pin-${name}`);
    writeFindings(repo, { major: [{ class: 'a-b' }, { class: 'c-d' }] });
    assert(FR(repo, head(repo)).code === 0, 'round 1');
    const text = fs.readFileSync(rowsFile(repo), 'utf8');
    const forged = `${text.split('\n')[1]}\n`; // row 1.1 erased
    fs.writeFileSync(rowsFile(repo), forged);
    forge(repo, { ...form, extra: { ...form.extra, rows_sha: sha(forged) } });
    commit(repo);
    writeFindings(repo, { major: [{ class: 'e-f' }] });
    const r = FR(repo, head(repo));
    assert(r.code === 2 && J(r).reason === 'rows_untrusted', `exit ${r.code}: ${r.out}`.slice(0, 300));
    assert(fs.readFileSync(rowsFile(repo), 'utf8') === forged, 'the file changed');
  });
}

t('FX-PIN-SOURCES verifyPin accepts a real round line and a sweep line only; the accept-set is a constant', () => {
  const lib = rowsLib();
  const round = { gate: 'review-round-limit', verdict: 'fail', exit: 1, ...COUNTS, rows_sha: sha('a\n') };
  const sweep = { gate: 'review-sweep', verdict: 'pass', exit: 0, ...SWEEP, rows_sha: sha('b\n') };
  assert(lib.verifyPin([round], sha('a\n')).ok && lib.verifyPin([round, sweep], sha('b\n')).ok, 'real lines are accepted');
  assert(lib.verifyPin([round, { ...sweep, verdict: 'error', exit: 2 }], sha('a\n')).ok, 'an error line is skipped, the older pin stays');
  assert(lib.verifyPin([round, { ...sweep, sweep_round: undefined }], sha('a\n')).ok, 'a sweep line without sweep_round is skipped');
  assert(Array.isArray(lib.PIN_GATES) && lib.PIN_GATES.join() === 'review-round-limit,review-sweep', 'PIN_GATES');
});

t('FX-PIN-RESIDUAL a well-formed forged round line re-pins (T12 residual) but is counted as a round, so the history shows it', () => {
  const repo = newRepo('fx-pin-residual');
  writeFindings(repo, GOOD());
  assert(FR(repo, head(repo)).code === 0, 'round 1');
  const before = roundLib().roundRecords(readLog(repo, SCOPE), 'pr').length;
  const forged = '';
  fs.writeFileSync(rowsFile(repo), forged);
  forge(repo, { gate: 'review-round-limit', verdict: 'fail', exit: 1, extra: { ...COUNTS, rows_sha: sha(forged) } });
  const records = readLog(repo, SCOPE);
  assert(rowsLib().verifyPin(records, sha(forged)).ok, 'accepted: the chain is unkeyed');
  assert(roundLib().roundRecords(records, 'pr').length === before + 1, 'but the round counter moved');
});

// --- class B: read-check-write spans hold the lock -------------------------------------------------------------
t('FX-LOCK-FINDINGS three parallel --findings calls on one head: one round, two round_already_recorded, rows equal the last pin', () => {
  const repo = newRepo('fx-lock-find');
  writeFindings(repo, GOOD());
  const h = head(repo);
  const res = parallel(repo, ['review', 'round', '--kind', 'pr', '--findings', h, '--phase', SCOPE], PARALLEL);
  const codes = res.map((r) => r.code).sort().join();
  assert(codes === '0,2,2', `exit codes ${codes}: ${res.map((r) => r.out).join('|')}`.slice(0, 400));
  const bad = res.filter((r) => r.code === 2).map((r) => JSON.parse(r.out.split('\n')[0]).reason);
  assert(bad.every((x) => x === 'round_already_recorded'), `reasons ${bad}`);
  const log = readLog(repo, SCOPE);
  assert(log.filter((r) => r.head_sha === h && Number.isInteger(r.round_blockers) && r.round_state !== 'refused').length === 1, 'round lines');
  const pins = log.filter((r) => typeof r.rows_sha === 'string');
  assert(pins.length === 1 && sha(fs.readFileSync(rowsFile(repo), 'utf8')) === pins[pins.length - 1].rows_sha, 'rows file differs from the last pin');
  commit(repo);
  writeFindings(repo, { major: [{ class: 'x-y' }] });
  assert(J(FR(repo, head(repo))).reason !== 'rows_untrusted', 'the next round hits rows_untrusted');
});

t('FX-LOCK-COUNTS three parallel counts-only fail rounds are serialised: revise, owner_decision, owner_decision_pending', () => {
  const repo = newRepo('fx-lock-counts');
  const res = parallel(repo, ['review', 'round', '--kind', 'plan', '--blockers', '1', '--majors', '0', '--phase', PLAN_SCOPE], PARALLEL);
  const states = res.map((r) => JSON.parse(r.out.split('\n')[0]).state).sort().join();
  assert(states === 'owner_decision,owner_decision_pending,revise', states);
  assert(res.map((r) => r.code).sort().join() === '0,1,1', 'exit codes');
});

t('FX-LOCK-DECISION two parallel --decision calls: one is decided, the other finds no decision pending', () => {
  const repo = newRepo('fx-lock-dec');
  for (let i = 0; i < 2; i++) cli(repo, ['review', 'round', '--kind', 'plan', '--blockers', '1', '--majors', '0', '--phase', PLAN_SCOPE]);
  const res = parallel(repo, ['review', 'round', '--kind', 'plan', '--decision', 'split', '--dialog-unverified', '--phase', PLAN_SCOPE], 2);
  assert(res.map((r) => r.code).sort().join() === '0,2', `exit codes ${res.map((r) => r.code)}`);
  assert(readLog(repo, PLAN_SCOPE).filter((r) => r.round_decision === 'split').length === 1, 'decision lines');
});

const lockDirOf = (repo) => gateLog().lockDirFor(gateLog().gitContext(repo).commonDir); // the directory the library really uses (env override honoured)
const FAST_NEXT_CALL_MS = 5000; // a lock left behind costs one retry period (10 s)

t('FX-LOCK-RELEASED the lock is free after a call (the real lock dir, env override honoured): the next call needs no stale-lock wait', () => {
  const repo = newRepo('fx-lock-free');
  writeFindings(repo, GOOD());
  assert(FR(repo, head(repo)).code === 0, 'round 1');
  assert(!fs.existsSync(lockDirOf(repo)), `the lock directory ${lockDirOf(repo)} is still there`);
});

t('FX-LOCK-RELEASED-LINK a call whose line cannot be appended (scope is a symlink out of the repo) still frees the lock: the next call is fast', () => {
  const repo = newRepo('fx-lock-link');
  const outside = path.join(path.dirname(repo), 'outside');
  fs.mkdirSync(outside);
  fs.mkdirSync(path.join(repo, '.a1', 'phases'), { recursive: true });
  fs.symlinkSync(outside, path.join(repo, '.a1', 'phases', SCOPE));
  writeFindings(repo, GOOD());
  const bad = FR(repo, head(repo));
  assert(bad.code === 2 && J(bad).reason === 'untrusted_log', `setup: exit ${bad.code} ${bad.out}${bad.err}`.slice(0, 300));
  assert(!fs.existsSync(lockDirOf(repo)), 'the lock directory is still there after the failed append');
  const t0 = Date.now();
  const next = cli(repo, ['review', 'round', '--kind', 'plan', '--blockers', '0', '--majors', '0', '--phase', PLAN_SCOPE]);
  const ms = Date.now() - t0;
  assert(next.code === 0 && ms < FAST_NEXT_CALL_MS, `the next call took ${ms} ms (exit ${next.code}): it waited for a lock that was never released`);
});

// --- minors ------------------------------------------------------------------------------------------------------
t('FX-LOG-INACTIVE --findings refuses before any row is written when the log line cannot be written (skip-root checkout)', () => {
  const repo = newRepo('fx-inactive');
  fs.cpSync(path.join(ROOT, '_shared'), path.join(repo, '_shared'), { recursive: true });
  fs.mkdirSync(path.join(repo, '_test-fixtures', 'lib'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, '_test-fixtures', 'lib', 'tmp.sh'), path.join(repo, '_test-fixtures', 'lib', 'tmp.sh'));
  writeFindings(repo, GOOD());
  const run = (env) => spawnSync(process.execPath, [path.join(repo, '_shared', 'a1-tools.cjs'), 'review', 'round', '--kind', 'pr', '--findings', head(repo), '--phase', SCOPE], { cwd: repo, encoding: 'utf8', env: { ...process.env, HOME: path.join(path.dirname(repo), 'home'), ...env } });
  const r = run({ A1_GATE_LOG_SKIP_ROOT: repo });
  assert(r.status === 2 && JSON.parse(r.stdout).reason === 'log_inactive', `exit ${r.status}: ${r.stdout}${r.stderr}`.slice(0, 300));
  assert(!fs.existsSync(rowsFile(repo)), 'a row file was written without a pin');
  assert(run({}).status === 0, 'the same call with the log active works (control)');
});

t('FX-UNCLASSIFIED a BLOCKER or MAJOR class that slugs to unclassified is class_invalid; a MINOR may carry it', () => {
  for (const cls of ['unclassified', 'UNCLASSIFIED', ' Unclassified! ']) {
    for (const sev of ['blocker', 'major']) {
      const repo = newRepo('fx-uncl');
      writeFindings(repo, { [sev]: [{ class: cls }] });
      const r = FR(repo, head(repo));
      assert(r.code === 2 && J(r).reason === 'class_invalid' && !fs.existsSync(rowsFile(repo)), `${sev} ${cls}: exit ${r.code} ${r.out}`.slice(0, 200));
    }
  }
  const repo = newRepo('fx-uncl-m');
  writeFindings(repo, { minor: [{ class: 'unclassified' }, {}] });
  assert(FR(repo, head(repo)).code === 0, 'minor unclassified');
  const v = rowsLib().validateRow;
  const row = { v: 1, t: 'finding', round: 1, key: '1.1', reviewer: 'reinhard', sev: 'M', class: 'unclassified', caused: false };
  assert(!v(row).ok && !v({ ...row, sev: 'B' }).ok && v({ ...row, sev: 'm' }).ok, 'validateRow');
  assert(rowsLib().classSlug('unclassified', 'M').reason === 'class_invalid' && rowsLib().classSlug('unclassified', 'm').ok, 'classSlug');
});

t('FX-CAP-MERGE findings.json may hold 400 entries per severity (two sources of 200), 401 is findings_untrusted', () => {
  const repo = newRepo('fx-cap');
  writeFindings(repo, { minor: Array.from({ length: MAX_MERGED }, () => ({ source: 'reinhard+samuel' })) });
  const r = FR(repo, head(repo));
  assert(r.code === 0 && readLog(repo, SCOPE).pop().round_minors === MAX_MERGED, `400 minors: exit ${r.code} ${r.out}`.slice(0, 200));
  const over = newRepo('fx-cap-over');
  writeFindings(over, { major: Array.from({ length: MAX_MERGED + 1 }, () => ({ class: 'a-b' })) });
  const o = FR(over, head(over));
  assert(o.code === 2 && J(o).reason === 'findings_untrusted', `401 majors: exit ${o.code}`);
});

t('FX-PARTIAL-TAIL a rows file whose last line has no LF is reported as partial_tail, not as a stray line count', () => {
  const repo = newRepo('fx-partial');
  writeFindings(repo, GOOD());
  assert(FR(repo, head(repo)).code === 0, 'round 1');
  fs.appendFileSync(rowsFile(repo), '{"v":1,"t":"fin');
  commit(repo);
  writeFindings(repo, { major: [{ class: 'x-y' }] });
  const r = FR(repo, head(repo));
  assert(r.code === 2 && J(r).reason === 'rows_untrusted' && !('stray_tail_lines' in J(r)) && /partial_tail/.test(r.err), `${r.out}${r.err}`.slice(0, 300));
});

t('FX-USAGE-ROW appendRows with an invalid row throws a usage error (exit 2 convention)', () => {
  const repo = newRepo('fx-usage-row');
  try { rowsLib().appendRows(repo, SCOPE, [], [{ v: 1 }]); } catch (e) { assert(e.usage === true && e.reason === 'row_invalid', `usage ${e.usage} reason ${e.reason}`); return; }
  throw new Error('no throw');
});

summary();
