'use strict';
// Wave 3 checks SW-*: the class sweep (spec 057 FR-008..FR-011, FR-021): the sweep duty of `review round` (both call shapes),
// `review sweep` (validate and record), `review sweep --check`, the registry wiring and the two workflow texts.
// Every case runs the real facade in a throwaway repo; the skill texts are read as text and counted (never a bare grep).
//
//   node sweep-checks.cjs          (run by run-tests.sh)

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { newRepo, cli, head, commit, readLog, writeFindings, legacyRound, ROOT, TOOLS, t, assert, summary } = require('./gate-lib.cjs');
const { spawnSync } = require('child_process');
const { rmTree } = require('../lib/safe-tmp.cjs');

const SCOPE = 'pr-1';
const sha = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const U = (...cp) => String.fromCharCode(...cp);
const J = (r) => JSON.parse(r.out.split('\n')[0]);
const FR = (repo, h) => cli(repo, ['review', 'round', '--kind', 'pr', '--findings', h, '--phase', SCOPE]);
const CO = (repo, b, m, n) => cli(repo, ['review', 'round', '--kind', 'pr', '--blockers', String(b), '--majors', String(m), ...(n === undefined ? [] : ['--minors', String(n)]), '--phase', SCOPE]);
const SW = (repo, n, file, kind) => cli(repo, ['review', 'sweep', '--kind', kind || 'pr', '--round', String(n), '--file', file === undefined ? `sweep-${n}.json` : file, '--phase', SCOPE]);
const CHECK = (repo, extra) => cli(repo, ['review', 'sweep', '--check', '--kind', 'pr', ...(extra || ['--phase', SCOPE])]);
const rowsFile = (repo) => path.join(repo, '.a1', 'phases', SCOPE, 'review-rows.jsonl');
const rowsText = (repo) => (fs.existsSync(rowsFile(repo)) ? fs.readFileSync(rowsFile(repo), 'utf8') : null);
const rowsOf = (repo) => (rowsText(repo) || '').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l));
const logText = (repo) => { const f = path.join(repo, '.a1', 'phases', SCOPE, 'gate-log.jsonl'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; };
const sweepLines = (repo) => readLog(repo, SCOPE).filter((r) => r.gate === 'review-sweep' && r.verdict === 'pass');
const countedRounds = (repo) => readLog(repo, SCOPE).filter((r) => r.gate === 'review-round-limit' && Number.isInteger(r.round_blockers) && r.round_state !== 'refused').length;

// Round 1 of the sweep fixtures: 1 BLOCKER and 2 MAJOR -> keys 1.1 (B), 1.2, 1.3 (M).
const THREE = { blocker: [{ class: 'fail-open' }], major: [{ class: 'path-traversal' }, { class: 'x-y' }], minor: [{}] };
const CLASSES = { '1.1': 'fail-open', '1.2': 'path-traversal', '1.3': 'x-y' };
const entry = (key, extra) => ({ key, class: CLASSES[key], fixed: true, instances: 4, forms: ['form a', 'form b', 'form c'], counter_tests: 3, probe: 'grep -rn fail-open', ...(extra || {}) });
const goodDoc = () => ({ entries: ['1.1', '1.2', '1.3'].map((k) => entry(k)), fix_diff_rechecked: true });

function round1(label, spec) {
  const repo = newRepo(label);
  writeFindings(repo, spec || THREE);
  const r = FR(repo, head(repo));
  assert(r.code === 0 || r.code === 1, `round 1: exit ${r.code} ${r.out}${r.err}`.slice(0, 300));
  return repo;
}
function putSweep(repo, n, doc, raw) {
  const file = path.join(repo, '.a1-review', `sweep-${n}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) fs.unlinkSync(file);
  fs.writeFileSync(file, raw !== undefined ? raw : JSON.stringify(doc));
  return file;
}
/** All files of the repo outside .git, name -> sha256 (what `--check` must leave byte-identical). */
function tree(repo) {
  const out = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.name === '.git') continue;
      if (e.isDirectory()) walk(p);
      else out[path.relative(repo, p)] = e.isSymbolicLink() ? 'link' : sha(fs.readFileSync(p, 'utf8'));
    }
  };
  walk(repo);
  return JSON.stringify(out);
}
function refusedClean(repo, r, reason, keys) {
  assert(r.code === 2 && J(r).reason === reason, `want exit 2 ${reason}, got ${r.code}: ${r.out}${r.err}`.slice(0, 300));
  if (keys) assert(JSON.stringify(J(r).keys) === JSON.stringify(keys), `keys ${JSON.stringify(J(r).keys)} want ${JSON.stringify(keys)}`);
  assert(sweepLines(repo).length === 0, 'a sweep line was written');
  assert(rowsOf(repo).every((x) => x.t === 'finding'), 'a sweep row was written');
}

// --- FR-008: the sweep duty ---------------------------------------------------------------------------------------
t('SW-DUTY-1 after a --findings round with open B/M the findings shape exits 1 sweep_required (no row, no round counted); the counts shape is refused findings_required', () => {
  const repo = round1('sw-duty1');
  const rows = rowsText(repo);
  commit(repo);
  writeFindings(repo, { minor: [{}] });
  const a = FR(repo, head(repo));
  assert(a.code === 1 && J(a).state === 'sweep_required' && J(a).round === 1 && JSON.stringify(J(a).keys) === '["1.1","1.2","1.3"]', `findings shape: ${a.out}${a.err}`.slice(0, 300));
  const b = CO(repo, 0, 0);
  assert(b.code === 2 && J(b).reason === 'findings_required', `counts shape: ${b.out}${b.err}`.slice(0, 300));
  assert(rowsText(repo) === rows && countedRounds(repo) === 1, 'a row or a round was written');
});

t('SW-DUTY-ORDER owner_decision_pending is evaluated before sweep_required', () => {
  const repo = round1('sw-order');
  putSweep(repo, 1, goodDoc());
  assert(SW(repo, 1).code === 0, 'sweep 1');
  commit(repo);
  writeFindings(repo, { major: [{ class: 'q-r' }] });
  const r2 = FR(repo, head(repo));
  assert(r2.code === 1 && J(r2).state === 'owner_decision', `round 2: ${r2.out}`.slice(0, 200));
  const rows = rowsText(repo);
  commit(repo);
  writeFindings(repo, { major: [{ class: 's-t' }] });
  const r3 = FR(repo, head(repo));
  assert(r3.code === 1 && J(r3).state === 'owner_decision_pending', `want pending first, got ${r3.out}`.slice(0, 200));
  assert(rowsText(repo) === rows, 'a refused round wrote rows');
  const c3 = CO(repo, 0, 1);
  assert(c3.code === 2 && J(c3).reason === 'findings_required', `counts shape: ${c3.out}`.slice(0, 200));
});

t('SW-DUTY-DECISION a recorded owner decision ends the duty; no sweep is demanded for the next round', () => {
  const repo = round1('sw-decision');
  putSweep(repo, 1, goodDoc());
  assert(SW(repo, 1).code === 0, 'sweep 1');
  commit(repo);
  writeFindings(repo, { major: [{ class: 'q-r' }] });
  assert(FR(repo, head(repo)).code === 1, 'round 2 (owner_decision)');
  const d = cli(repo, ['review', 'round', '--kind', 'pr', '--decision', 'accept', '--dialog-unverified', '--phase', SCOPE]);
  assert(d.code === 0, `decision: ${d.out}${d.err}`.slice(0, 200));
  const chk = CHECK(repo);
  assert(chk.code === 0 && J(chk).state === 'no_sweep_owed', `check after decision: ${chk.out}`.slice(0, 200));
  commit(repo);
  writeFindings(repo, { minor: [{}] });
  const r3 = FR(repo, head(repo));
  assert(r3.code === 0 && J(r3).state === 'proceed', `round 3: ${r3.out}${r3.err}`.slice(0, 200));
});

t('SW-DUTY-LEGACY a scope whose rounds are all counts-only is never subject to the duty', () => {
  const repo = newRepo('sw-legacy');
  legacyRound(repo, SCOPE, 'pr', 0, 0);
  assert(CO(repo, 1, 2, 3).code === 0, 'round 1');
  const r2 = CO(repo, 0, 1, 0);
  assert(J(r2).state === 'owner_decision', `round 2 must be evaluated as before: ${r2.out}`.slice(0, 200));
  const chk = CHECK(repo);
  assert(chk.code === 0 && J(chk).state === 'no_sweep_owed', `check: ${chk.out}`.slice(0, 200));
});

t('SW-DUTY-NOBM a round with MINORs only owes no sweep', () => {
  const repo = round1('sw-nobm', { minor: [{}, {}] });
  commit(repo);
  writeFindings(repo, { minor: [{}] });
  const n = FR(repo, head(repo));
  assert(n.code === 0 && J(n).state === 'proceed', `${n.out}${n.err}`.slice(0, 200));
});

t('SW-DUTY-KIND the duty applies to kind pr only: a plan round after a pr round with B/M is not refused', () => {
  const repo = newRepo('sw-kind'); // one shared non-pr scope: both kinds are legal there
  commit(repo);
  writeFindings(repo, { major: [{ class: 'a-b' }] });
  const pr = cli(repo, ['review', 'round', '--kind', 'pr', '--findings', head(repo), '--phase', 'phase-kind']);
  assert(pr.code === 0, `pr round: ${pr.out}${pr.err}`.slice(0, 200));
  const owed = cli(repo, ['review', 'sweep', '--check', '--kind', 'pr', '--phase', 'phase-kind']);
  assert(owed.code === 1 && J(owed).state === 'sweep_required', `setup, sweep owed: ${owed.out}`.slice(0, 200));
  const r = cli(repo, ['review', 'round', '--kind', 'plan', '--blockers', '0', '--majors', '1', '--phase', 'phase-kind']);
  assert(r.code === 0 && J(r).state === 'proceed', `${r.out}${r.err}`.slice(0, 200));
});

// --- FR-009: validation (13+ rule cases, each with a red input and a green neighbour) ------------------------------
const longLabel = (n) => 'a'.repeat(n);
const withE = (doc, i, extra) => ({ ...doc, entries: doc.entries.map((e, j) => (j === i ? { ...e, ...extra } : e)) });
const without = (e, k) => Object.fromEntries(Object.entries(e).filter(([n]) => n !== k));
const RULES = [
  ['MISSING', 'missing_key', ['1.3'], (d) => ({ ...d, entries: d.entries.slice(0, 2) })],
  ['UNKNOWN', 'unknown_key', ['1.9'], (d) => ({ ...d, entries: [...d.entries, { ...entry('1.1'), key: '1.9' }] })],
  ['DUP', 'duplicate_key', ['1.2'], (d) => ({ ...d, entries: [...d.entries, d.entries[1]] })],
  ['CLASS', 'class_mismatch', ['1.1'], (d) => withE(d, 0, { class: 'other-class' })],
  ['FIXED', 'fixed_invalid', ['1.1'], (d) => withE(d, 0, { fixed: 'yes' })],
  ['INST', 'instances_below_forms', ['1.1'], (d) => withE(d, 0, { instances: 2 })],
  ['INST-ZERO', 'instances_invalid', ['1.1'], (d) => withE(d, 0, { instances: 0 })],
  ['INST-MAX', 'instances_invalid', ['1.1'], (d) => withE(d, 0, { instances: 1001 })],
  ['TESTS', 'counter_tests_below_forms', ['1.1'], (d) => withE(d, 0, { counter_tests: 2 })],
  ['FORMS-CHAR', 'forms_invalid', ['1.1'], (d) => withE(d, 0, { forms: ['ok', 'bad$label', 'c'] })],
  ['FORMS-LONG', 'forms_invalid', ['1.1'], (d) => withE(d, 0, { forms: [longLabel(61), 'b', 'c'] })],
  ['FORMS-MANY', 'forms_invalid', ['1.1'], (d) => withE(d, 0, { forms: Array.from({ length: 21 }, (_v, i) => `f${i}`), instances: 21, counter_tests: 21 })],
  ['FORMS-EMPTY', 'forms_invalid', ['1.1'], (d) => withE(d, 0, { forms: [], instances: 1, counter_tests: 0 })],
  ['PROBE-LONG', 'probe_invalid', ['1.1'], (d) => withE(d, 0, { probe: 'p'.repeat(201) })],
  ['PROBE-ASCII', 'probe_invalid', ['1.1'], (d) => withE(d, 0, { probe: `caf${U(233)}` })],
  ['RECHECK', 'fix_diff_not_rechecked', [], (d) => without2(d, 'fix_diff_rechecked')],
  ['TESTS-STRING', 'counter_tests_invalid', ['1.1'], (d) => withE(d, 0, { counter_tests: '3' })],
  ['TESTS-NEGATIVE', 'counter_tests_invalid', ['1.1'], (d) => withE(d, 0, { counter_tests: -1 })],
  ['RECHECK-TYPE-UNFIXED', 'fix_diff_not_rechecked', [], (d) => ({ entries: d.entries.map((e) => ({ key: e.key, class: e.class, fixed: false })), fix_diff_rechecked: 'yes' })],
  ['RECHECK-FALSE', 'fix_diff_not_rechecked', [], (d) => ({ ...d, fix_diff_rechecked: false })],
  ['TOP-EXTRA', 'unknown_field', ['extra'], (d) => ({ ...d, extra: 1 })],
  ['ENTRY-EXTRA', 'unknown_field', ['note'], (d) => withE(d, 0, { note: 'x' })],
  ['UNFIXED-EXTRA', 'unknown_field', ['instances'], (d) => withE(d, 0, { fixed: false, forms: undefined, counter_tests: undefined, probe: undefined })],
];
function without2(d, k) { return Object.fromEntries(Object.entries(d).filter(([n]) => n !== k)); }
for (const [name, reason, keys, mutate] of RULES) {
  t(`SW-VAL-${name} the red input exits 2 ${reason} with the offending keys only and records nothing; the valid neighbour exits 0`, () => {
    const repo = round1(`sw-val-${name.toLowerCase()}`);
    const rows = rowsText(repo);
    putSweep(repo, 1, mutate(goodDoc()));
    const r = SW(repo, 1);
    refusedClean(repo, r, reason, keys);
    assert(rowsText(repo) === rows, 'rows changed');
    putSweep(repo, 1, goodDoc());
    const ok = SW(repo, 1);
    assert(ok.code === 0, `neighbour: exit ${ok.code} ${ok.out}${ok.err}`.slice(0, 300));
  });
}

t('SW-VAL-BOUNDARY the limits themselves are valid: 60-char label, 200-char probe, 20 forms, instances 1000, fixed:false entries', () => {
  const repo = round1('sw-val-bound');
  const e1 = entry('1.1', { forms: Array.from({ length: 20 }, (_v, i) => (i === 0 ? longLabel(60) : `f${i}`)), instances: 1000, counter_tests: 20, probe: 'p'.repeat(200) });
  const e2 = entry('1.2', { forms: ['a b._:/=+-'] , instances: 1, counter_tests: 1 });
  const e3 = { key: '1.3', class: 'x-y', fixed: false };
  putSweep(repo, 1, { entries: [e1, e2, e3], fix_diff_rechecked: true });
  const r = SW(repo, 1);
  assert(r.code === 0, `exit ${r.code} ${r.out}${r.err}`.slice(0, 300));
  const sw = rowsOf(repo).filter((x) => x.t === 'sweep');
  assert(JSON.stringify(sw.map((x) => [x.key, x.fixed, x.instances, x.forms, x.tests])) === JSON.stringify([['1.1', true, 1000, 20, 20], ['1.2', true, 1, 1, 1], ['1.3', false, 0, 0, 0]]), JSON.stringify(sw));
});

t('SW-VAL-NOFIX no entry fixed: fix_diff_rechecked is not required', () => {
  const repo = round1('sw-val-nofix');
  putSweep(repo, 1, { entries: ['1.1', '1.2', '1.3'].map((k) => ({ key: k, class: CLASSES[k], fixed: false })) });
  const r = SW(repo, 1);
  assert(r.code === 0, `${r.out}${r.err}`.slice(0, 300));
});

t('SW-VAL-FILE a missing file, a link, a directory, non-JSON, a non-object top level and a non-array entries list exit 2 sweep_untrusted', () => {
  const repo = round1('sw-val-file');
  const rows = rowsText(repo);
  refusedClean(repo, SW(repo, 1), 'sweep_untrusted'); // no file yet
  const dir = path.join(repo, '.a1-review');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(repo, 'real.json'), JSON.stringify(goodDoc()));
  fs.symlinkSync(path.join(repo, 'real.json'), path.join(dir, 'sweep-1.json'));
  refusedClean(repo, SW(repo, 1), 'sweep_untrusted');
  fs.unlinkSync(path.join(dir, 'sweep-1.json'));
  fs.mkdirSync(path.join(dir, 'sweep-1.json'));
  refusedClean(repo, SW(repo, 1), 'sweep_untrusted');
  rmTree(path.join(dir, 'sweep-1.json'));
  for (const raw of ['{not json', '[]', 'null', JSON.stringify({ entries: {}, fix_diff_rechecked: true }), JSON.stringify({ fix_diff_rechecked: true })]) {
    putSweep(repo, 1, null, raw);
    refusedClean(repo, SW(repo, 1), 'sweep_untrusted');
  }
  assert(rowsText(repo) === rows, 'rows changed');
});

t('SW-SIZE a sweep file above 64 KiB exits 2 sweep_untrusted without being parsed; one at the cap is read', () => {
  const repo = round1('sw-size');
  const big = JSON.stringify({ ...goodDoc(), pad: 'x'.repeat(64 * 1024) });
  putSweep(repo, 1, null, big);
  refusedClean(repo, SW(repo, 1), 'sweep_untrusted');
  putSweep(repo, 1, goodDoc());
  assert(SW(repo, 1).code === 0, 'a normal file is read');
});

t('SW-NAME the file name must be sweep-<round>.json: another name, another round, a path or a hidden name exit 2 file_name_invalid', () => {
  const repo = round1('sw-name');
  putSweep(repo, 1, goodDoc());
  for (const name of ['other.json', 'sweep-2.json', '../sweep-1.json', '.a1-review/sweep-1.json', 'sweep-1.json.bak', 'sweep-01.json', '/etc/passwd']) {
    const r = SW(repo, 1, name);
    assert(r.code === 2 && J(r).reason === 'file_name_invalid', `${name}: exit ${r.code} ${r.out}`.slice(0, 200));
  }
  assert(sweepLines(repo).length === 0, 'a sweep line was written');
});

t('SW-PROTO __proto__ and constructor as finding keys or fields are inert: unknown_key / unknown_field, no pollution', () => {
  const repo = round1('sw-proto');
  const rows = rowsText(repo);
  for (const k of ['__proto__', 'constructor', 'toString']) {
    putSweep(repo, 1, { ...goodDoc(), entries: [...goodDoc().entries, { ...entry('1.1'), key: k }] });
    refusedClean(repo, SW(repo, 1), 'unknown_key', [k]);
  }
  putSweep(repo, 1, null, `{"entries":[${goodDoc().entries.map((e) => JSON.stringify(e)).join(',')}],"fix_diff_rechecked":true,"__proto__":{"fix_diff_rechecked":true}}`);
  refusedClean(repo, SW(repo, 1), 'unknown_field', ['__proto__']);
  putSweep(repo, 1, null, JSON.stringify(goodDoc()).replace('"fixed":true', '"constructor":{"fixed":true},"fixed":true'));
  refusedClean(repo, SW(repo, 1), 'unknown_field', ['constructor']);
  assert(rowsText(repo) === rows, 'rows changed');
  const lib = require('../../_shared/lib/review-sweep.cjs');
  const owed = [{ key: '1.1', class: 'fail-open' }];
  const doc = JSON.parse('{"entries":[{"key":"__proto__","class":"fail-open","fixed":false}]}');
  const v = lib.validateSweep(doc, owed);
  assert(v.ok === false && v.reason === 'unknown_key' && ({}).fixed === undefined && ({}).key === undefined, JSON.stringify(v));
});

t('SW-NOECHO a canary planted in a class, a form label, a probe and an unknown field never reaches stdout or stderr', () => {
  const repo = round1('sw-echo');
  const c = 'A1-CANARY-sw-9d2f';
  putSweep(repo, 1, withE(goodDoc(), 0, { class: c, forms: [`${c}$`], instances: 1, counter_tests: 1, [c]: c }));
  const r = SW(repo, 1);
  assert(r.code === 2 && !r.out.includes(c) && !r.err.includes(c), `${r.out}${r.err}`.slice(0, 300));
  putSweep(repo, 1, withE(goodDoc(), 0, { probe: `${c}${U(233)}` }));
  const r2 = SW(repo, 1);
  assert(r2.code === 2 && !r2.out.includes(c) && !r2.err.includes(c), `${r2.out}${r2.err}`.slice(0, 300));
});

// --- FR-010: recording ---------------------------------------------------------------------------------------------
t('SW-REC a valid sweep: one sweep row per entry, the five extras on its line, the next round is accepted', () => {
  const repo = round1('sw-rec');
  const before = rowsOf(repo);
  putSweep(repo, 1, { ...goodDoc(), entries: [entry('1.1', { instances: 4 }), entry('1.2', { instances: 5, forms: ['a', 'b'], counter_tests: 2 }), { key: '1.3', class: 'x-y', fixed: false }] });
  const r = SW(repo, 1);
  assert(r.code === 0, `exit ${r.code} ${r.out}${r.err}`.slice(0, 300));
  const added = rowsOf(repo).slice(before.length);
  assert(JSON.stringify(added) === JSON.stringify([
    { v: 1, t: 'sweep', round: 1, key: '1.1', fixed: true, instances: 4, forms: 3, tests: 3 },
    { v: 1, t: 'sweep', round: 1, key: '1.2', fixed: true, instances: 5, forms: 2, tests: 2 },
    { v: 1, t: 'sweep', round: 1, key: '1.3', fixed: false, instances: 0, forms: 0, tests: 0 },
  ]), JSON.stringify(added));
  const line = sweepLines(repo)[0];
  assert(line && line.round_kind === 'pr' && line.sweep_round === 1 && line.sweep_findings === 3 && line.sweep_instances === 9 && line.sweep_tests === 5, JSON.stringify(line));
  assert(line.rows_sha === sha(rowsText(repo)), 'rows_sha is the sha256 of the rows file');
  assert(!('round_blockers' in line) && !('round_majors' in line), 'the sweep line must not look like a round');
  const out = J(r);
  assert(out.ok === true && out.state === 'swept' && out.round === 1 && out.findings === 3, r.out);
  commit(repo);
  writeFindings(repo, { major: [{ class: 'q-r' }] });
  const next = FR(repo, head(repo));
  assert(next.code === 1 && J(next).state === 'owner_decision', `next round: ${next.out}${next.err}`.slice(0, 300));
  assert(countedRounds(repo) === 2, 'the next round is counted');
});

t('SW-TWICE a second sweep for the same round exits 2 sweep_already_recorded and appends nothing', () => {
  const repo = round1('sw-twice');
  putSweep(repo, 1, goodDoc());
  assert(SW(repo, 1).code === 0, 'first');
  const rows = rowsText(repo);
  const r = SW(repo, 1);
  assert(r.code === 2 && J(r).reason === 'sweep_already_recorded', `${r.out}${r.err}`.slice(0, 200));
  assert(rowsText(repo) === rows && sweepLines(repo).length === 1, 'a second sweep was recorded');
});

t('SW-NOT-OWED a sweep for another round, a round without B/M, the plan kind or a scope without rounds exits 2 sweep_not_owed', () => {
  const repo = round1('sw-notowed');
  putSweep(repo, 1, goodDoc());
  putSweep(repo, 2, goodDoc());
  const r2 = SW(repo, 2);
  assert(r2.code === 2 && J(r2).reason === 'sweep_not_owed', `round 2 not yet recorded: ${r2.out}`.slice(0, 200));
  const plan = SW(repo, 1, undefined, 'plan');
  assert(plan.code === 2 && J(plan).reason === 'sweep_not_owed', `plan: ${plan.out}`.slice(0, 200));
  assert(SW(repo, 1).code === 0, 'the real sweep');
  commit(repo);
  writeFindings(repo, { minor: [{}] });
  assert(FR(repo, head(repo)).code === 0, 'round 2 (minors only)');
  const old = SW(repo, 1);
  assert(old.code === 2 && J(old).reason === 'sweep_not_owed', `round 1 is not the last round: ${old.out}`.slice(0, 200));
  putSweep(repo, 2, goodDoc());
  const noBM = SW(repo, 2);
  assert(noBM.code === 2 && J(noBM).reason === 'sweep_not_owed', `round 2 has no B/M: ${noBM.out}`.slice(0, 200));
  const empty = newRepo('sw-notowed-empty');
  const e = SW(empty, 1);
  assert(e.code === 2 && J(e).reason === 'sweep_not_owed', `no rounds: ${e.out}`.slice(0, 200));
});

t('SW-FLAGS usage errors exit 2: missing --kind/--round/--file/--phase, bad round, unknown flag, --check with --file', () => {
  const repo = round1('sw-flags');
  const run = (args) => cli(repo, ['review', 'sweep', ...args]);
  const cases = [
    [['--round', '1', '--file', 'sweep-1.json', '--phase', SCOPE], 'kind_invalid'],
    [['--kind', 'pr', '--file', 'sweep-1.json', '--phase', SCOPE], 'round_invalid'],
    [['--kind', 'pr', '--round', 'x', '--file', 'sweep-1.json', '--phase', SCOPE], 'round_invalid'],
    [['--kind', 'pr', '--round', '1', '--phase', SCOPE], 'file_required'],
    [['--kind', 'pr', '--round', '1', '--file', 'sweep-1.json'], 'phase_required'],
    [['--kind', 'pr', '--round', '1', '--file', 'sweep-1.json', '--bogus', 'x', '--phase', SCOPE], 'unknown_flag'],
    [['--check', '--kind', 'pr', '--file', 'sweep-1.json', '--phase', SCOPE], 'mixed_call'],
    [['--check', '--kind', 'pr'], 'phase_required'],
    [['--check', '--kind', 'plan', '--phase', SCOPE], 'kind_invalid'],
  ];
  for (const [args, why] of cases) {
    const r = run(args);
    assert(r.code === 2 && J(r).reason === why, `${args.join(' ')}: exit ${r.code} ${r.out}`.slice(0, 250));
  }
  assert(sweepLines(repo).length === 0, 'a sweep line was written');
});

t('SW-EXTRAS-ON-LINE the sweep line passes the chain reader and is the rows pin: a tampered rows file is rows_untrusted', () => {
  const repo = round1('sw-pin');
  putSweep(repo, 1, goodDoc());
  assert(SW(repo, 1).code === 0, 'sweep');
  fs.appendFileSync(rowsFile(repo), '\n');
  const r = CHECK(repo);
  assert(r.code === 2 && J(r).reason === 'rows_untrusted', `${r.out}${r.err}`.slice(0, 200));
});

t('SW-CRASH the sweep pin is set after the rows write: a failed rows write leaves no pin and the retry succeeds (skipped as root)', () => {
  if (typeof process.getuid === 'function' && process.getuid() === 0) return;
  const repo = round1('sw-crash');
  putSweep(repo, 1, goodDoc());
  const dir = path.join(repo, '.a1', 'phases', SCOPE);
  fs.chmodSync(dir, 0o555);
  let failed;
  try { failed = SW(repo, 1); } finally { fs.chmodSync(dir, 0o755); }
  assert(failed.code !== 0, `the failed write must not exit 0: ${failed.out}`.slice(0, 200));
  assert(sweepLines(repo).length === 0 && readLog(repo, SCOPE).every((r) => r.sweep_round === undefined), 'a pin line was written');
  const retry = SW(repo, 1);
  assert(retry.code === 0, `retry: ${retry.out}${retry.err}`.slice(0, 300));
});

// --- FR-011: --check -----------------------------------------------------------------------------------------------
t('SW-CHECK-STATES exit 1 sweep_required with the round and owed keys; 0 sweep_complete after a sweep; 0 no_sweep_owed without B/M rows', () => {
  const repo = round1('sw-check');
  const a = CHECK(repo);
  assert(a.code === 1 && J(a).ok === false && J(a).state === 'sweep_required' && J(a).round === 1 && JSON.stringify(J(a).keys) === '["1.1","1.2","1.3"]', `${a.out}${a.err}`.slice(0, 300));
  putSweep(repo, 1, goodDoc());
  assert(SW(repo, 1).code === 0, 'sweep');
  const b = CHECK(repo);
  assert(b.code === 0 && J(b).state === 'sweep_complete' && J(b).round === 1, `${b.out}${b.err}`.slice(0, 300));
  const m = round1('sw-check-minor', { minor: [{}] });
  const c = CHECK(m);
  assert(c.code === 0 && J(c).state === 'no_sweep_owed', `${c.out}${c.err}`.slice(0, 300));
  const none = newRepo('sw-check-none');
  const d = CHECK(none);
  assert(d.code === 0 && J(d).state === 'no_sweep_owed', `no log: ${d.out}${d.err}`.slice(0, 300));
});

t('SW-CHECK-UNTRUSTED an edited gate log and a tampered rows file exit 2 (untrusted_log, rows_untrusted)', () => {
  const repo = round1('sw-check-bad');
  const rows = rowsText(repo);
  legacyRound(repo, SCOPE, 'plan', 0, 0); // a second line, so that the edit of the first breaks the chain
  const log = path.join(repo, '.a1', 'phases', SCOPE, 'gate-log.jsonl');
  const good = fs.readFileSync(log, 'utf8');
  fs.writeFileSync(log, good.replace('"round_majors":2', '"round_majors":0'));
  const a = CHECK(repo);
  assert(a.code === 2 && J(a).reason === 'untrusted_log', `${a.out}${a.err}`.slice(0, 200));
  fs.writeFileSync(log, good);
  fs.writeFileSync(rowsFile(repo), rows.replace('fail-open', 'fail-opeX'));
  const b = CHECK(repo);
  assert(b.code === 2 && J(b).reason === 'rows_untrusted', `${b.out}${b.err}`.slice(0, 200));
});

t('SW-CHECK-NOWRITE --check writes nothing: the tree, the log and the rows file are byte-identical in every state', () => {
  const repo = round1('sw-nowrite');
  const snap = () => `${tree(repo)}|${sha(logText(repo))}|${sha(rowsText(repo) || '')}`;
  const s1 = snap();
  assert(CHECK(repo).code === 1, 'owed');
  assert(snap() === s1, 'the tree changed after --check (owed)');
  putSweep(repo, 1, goodDoc());
  assert(SW(repo, 1).code === 0, 'sweep');
  const s2 = snap();
  assert(CHECK(repo).code === 0, 'complete');
  assert(snap() === s2, 'the tree changed after --check (complete)');
  const rowsBefore = rowsOf(repo).length;
  assert(CHECK(repo).code === 0 && rowsOf(repo).length === rowsBefore, 'a row was written');
});

// --- FR-021 / SW-WIRED: the registry, the lint and the two workflow texts ------------------------------------------
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const fenced = (text) => [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]).join('\n');
const countOf = (text, needle) => text.split(needle).length - 1;
const R02C = 'skills/a1-pr-review/workflows/02c-round-limit.md';
const R02 = 'skills/a1-pr-review/workflows/02-review.md';
const QUESTION = 'Did the fix itself create a new fail-open path?';

t('SW-WIRED gates lint exits 0 with no finding and the registry row review-sweep is wired', () => {
  const r = spawnSync(process.execPath, [TOOLS, 'gates', 'lint'], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  assert(r.status === 0, `exit ${r.status}: ${r.stdout}${r.stderr}`.slice(0, 400));
  assert(JSON.parse(r.stdout).findings.length === 0, 'findings');
  assert(countOf(read('_shared/gates-registry.md'), '| `review-sweep` |') === 1, 'the registry row');
});

t('SW-DOC-02C the fix-round steps are ordered (fix, sweep file, review sweep, review sweep --check, spawn) and both briefs carry the new text', () => {
  const text = read(R02C);
  assert(text.split('\n')[0] === '<!-- load: conditional trigger=review round -->', 'line 1');
  assert(countOf(text, 'delta review') >= 1 && countOf(fenced(text), 'review round --kind pr --decision') === 1, 'kept words');
  const calls = fenced(text);
  const iSweep = calls.indexOf('a1-tools.cjs review sweep --file');
  const iCheck = calls.indexOf('a1-tools.cjs review sweep --check');
  assert(iSweep >= 0 && iCheck > iSweep, 'the fenced calls: review sweep --file, then review sweep --check');
  assert(countOf(calls, '--phase pr-<n>') >= 3, 'every call names --phase pr-<n>');
  const section = text.split('\n## ').find((s) => s.startsWith('Fix round')) || '';
  const steps = section.split('\n').filter((l) => /^[1-9]\. /.test(l));
  assert(steps.length === 5, `the Fix round section holds 5 numbered steps, found ${steps.length}`);
  const at = (re) => steps.findIndex((l) => re.test(l));
  assert(at(/fix/i) === 0 && at(/sweep file/i) === 1 && at(/review sweep --file/) === 2 && at(/review sweep --check/) === 3 && at(/re-review/i) === 4, `step order: ${steps.map((s) => s.slice(0, 30)).join(' | ')}`);
  assert(text.split('\n').filter((l) => l.includes(QUESTION)).length === 2, 'the question must stand in exactly two brief lines (Reinhard, Samuel)');
  assert(text.split('\n').filter((l) => l.includes(QUESTION) && l.includes('class probe') && l.includes('fix diff') && l.includes('caused_by_fix') && l.includes('sweep file')).length === 2, 'each brief line carries probe, fix diff, caused_by_fix and the sweep file path');
  assert(text.split('\n').filter((l) => l.includes(QUESTION) && /Samuel/.test(l) && /2\.2b/.test(l)).length === 1, 'the Samuel line names 2.2b');
});

t('SW-DOC-02REVIEW 2.6b: the fenced call is the --findings form with the legacy counts-only form as a trailing comment; the prose sentence is a pointer; the file is line-neutral', () => {
  const text = read(R02);
  const lines = fenced(text).split('\n');
  const call = lines.filter((l) => l.includes('review round --kind pr --findings <head_sha> --phase pr-<n>'));
  assert(call.length === 1, `one --findings call, found ${call.length}`);
  assert(/#.*review round --kind pr --blockers <blockers> --majors <majors>/.test(call[0]), 'the legacy form is a trailing comment on the same line');
  assert(countOf(text, 'enumerate the same field/path class') === 0, 'the old sentence is gone');
  assert(text.split('\n').filter((l) => l.includes('02c-round-limit.md') && /sweep/i.test(l) && /Before fixing/.test(l)).length === 1, 'one pointer line to the sweep step');
  assert(!/merge-check/.test(text), 'the word merge-check');
  assert(text.split('\n').length === 316 && text.endsWith('\n'), `line count ${text.split('\n').length - 1} (was 315)`);
});

summary();
