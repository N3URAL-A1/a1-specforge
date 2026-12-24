'use strict';
// Wave 7 checks MC-*: `pr merge-check` and the Review-Verlauf block (spec 057 FR-018, FR-019, FR-025, T11 fail-closed).
// Every case runs the real `pr merge-check` in a throwaway repo (main with a tiny green suite, branch feat, a real chain built
// through `review round`), with a stub `gh` (A1_GH_BIN) that answers `pr view --json body,createdAt` from a JSON file the case
// writes. createdAt values derive from the exported constant (plus or minus one second); no case reads the clock (the CLI runs
// with the clock-pin preload, the exemption window is tested through the library seam `now`).
//
//   node merge-checks.cjs          (run by run-tests.sh)

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { newRepo, git, head, commit, cli, writeFindings, ROOT, t, assert, summary } = require('./gate-lib.cjs');

const LIB = path.join(ROOT, '_shared', 'lib');
const lib = () => require(path.join(LIB, 'pr-merge-verlauf.cjs'));
const PR = 7;
const SCOPED_BRANCH = '062-review-rounds-class-sweep';
const SCOPE = `pr-${PR}`;
const CANARY = 'CNRY77qz';
const LITERAL_EPOCH = '2026-12-19T00:00:00Z';
const LITERAL_UNTIL = '2027-01-18T00:00:00Z';
const WINDOW_MS = 30 * 24 * 3600 * 1000;
const SECOND_MS = 1000;
const STUB = [
  '#!/usr/bin/env bash',
  'case "$1 $2" in',
  '  "pr view")',
  '    case "$*" in',
  '      *headRefOid*) printf \'{"headRefOid":"%s"}\\n\' "$(git rev-parse HEAD)" ;;',
  '      *createdAt*) if [ -n "${STUB_VIEW_FAIL:-}" ]; then echo "boom ${STUB_VIEW_FAIL}" >&2; exit 1; fi; cat "$STUB_VIEW_FILE" ;;',
  '      *) printf \'{"baseRefName":"main"}\\n\' ;;',
  '    esac ;;',
  '  "pr checks") printf \'[{"name":"test","bucket":"pass","state":"SUCCESS"}]\\n\' ;;',
  '  *) echo "unexpected gh args: $*" >&2; exit 9 ;;',
  'esac',
  '',
].join('\n');

const isoAt = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');
const after = () => isoAt(Date.parse(lib().VERLAUF_REQUIRED_FROM) + SECOND_MS);
const before = () => isoAt(Date.parse(lib().VERLAUF_REQUIRED_FROM) - SECOND_MS);
const J = (r) => JSON.parse(r.out.split('\n')[0]);

/** main with a green suite, branch feat with one more commit; with `chain`, one counted --findings round of a MINOR for scope pr-7. */
function prRepo(label, chain) {
  const repo = newRepo(label);
  fs.mkdirSync(path.join(repo, '.a1'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'suite.sh'), '#!/usr/bin/env bash\nexit 0\n');
  fs.writeFileSync(path.join(repo, '.a1', 'verify.json'), '{"commands":[{"id":"unit","argv":["bash","suite.sh"]}]}\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'suite']);
  git(repo, ['branch', '-M', 'main']);
  git(repo, ['checkout', '-q', '-b', 'feat']);
  fs.writeFileSync(path.join(repo, 'app.js'), 'module.exports = 1;\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'head']);
  if (chain) {
    commit(repo);
    writeFindings(repo, { minor: [{}] });
    const r = cli(repo, ['review', 'round', '--kind', 'pr', '--findings', head(repo), '--phase', SCOPE]);
    assert(r.code === 0, `round ${r.code} ${r.out}${r.err}`.slice(0, 300));
  }
  const bin = path.join(path.dirname(repo), 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'gh'), STUB, { mode: 0o755 });
  return repo;
}

// The CLI never passes the library clock (T11). Every CLI case loads the test-side preload that gives verlaufReasons a `now` inside the
// exemption window, so no case depends on the host clock (SEC-R5-1: without it every pre-epoch case turns red from VERLAUF_EXEMPT_UNTIL on).
const CLOCK_PIN = path.join(ROOT, '_test-fixtures', 'a1-pr-merge-check', 'clock-pin.cjs');
const stubEnv = (repo, view, extra) => {
  const file = path.join(path.dirname(repo), 'view.json');
  fs.writeFileSync(file, typeof view === 'string' ? view : JSON.stringify(view));
  return { A1_GH_BIN: path.join(path.dirname(repo), 'bin', 'gh'), STUB_VIEW_FILE: file, NODE_OPTIONS: `--require=${CLOCK_PIN}`, ...(extra || {}) };
};

/** One merge-check; `view` = {body, createdAt} (or raw JSON text); `phase` false = no --phase flag. */
function mc(repo, view, opts) {
  const o = opts || {};
  const args = ['pr', 'merge-check', '--pr', String(o.pr || PR), '--base', 'main', '--no-ci-evidence', ...(o.phase === false ? [] : ['--phase', o.phase || SCOPE])];
  const r = cli(repo, args, stubEnv(repo, view, o.env));
  let report = null;
  try { report = JSON.parse(r.out.split('\n')[0]); } catch (_e) { report = null; }
  const names = report && Array.isArray(report.reasons) ? report.reasons.map((x) => x.reason) : [];
  return { ...r, report, names, verlauf: report && report.reasons ? report.reasons.filter((x) => /^verlauf_/.test(x.reason)) : [] };
}
const render = (repo) => { const r = cli(repo, ['review', 'verlauf', 'render', '--kind', 'pr', '--phase', SCOPE]); assert(r.code === 0, `render ${r.code} ${r.err}`.slice(0, 200)); return r.out; };
const bodyWith = (block) => `intro\n\n${block}\noutro\n`;
const blockOf = (rounds) => require(path.join(LIB, 'review-verlauf.cjs')).renderBlock({ rounds, legacy: 0, decisions: [], rows: [] });
const ZERO_BLOCK = blockOf(0);

let shared = null; // one repo with a chain, reused by the cases that do not change it (merge-check only appends its own log line)
const chainRepo = () => { if (shared === null) shared = prRepo('mc-chain', true); return shared; };

t('MC-GREEN a PR created after the constant with the rendered block: no verlauf reason, exit 0, report verlauf required with the constant', () => {
  const repo = chainRepo();
  const r = mc(repo, { body: bodyWith(render(repo)), createdAt: after() });
  assert(r.code === 0 && r.names.length === 0, `${r.code} ${r.names} ${r.err}`.slice(0, 300));
  assert(r.report.verlauf.required === true && r.report.verlauf.required_from === lib().VERLAUF_REQUIRED_FROM, JSON.stringify(r.report.verlauf));
});
t('MC-MISSING no block: verlauf_missing with the fixed hint, exit 1', () => {
  const r = mc(chainRepo(), { body: 'no block here', createdAt: after() });
  assert(r.code === 1 && r.names.join() === 'verlauf_missing', `${r.code} ${r.names}`);
  assert(r.verlauf[0].hint === lib().VERLAUF_HINT && /review verlauf splice/.test(r.verlauf[0].hint), JSON.stringify(r.verlauf));
});
t('MC-MISSING-NULL a null body (an empty PR through gh) reads as empty: verlauf_missing', () => {
  const r = mc(chainRepo(), { body: null, createdAt: after() });
  assert(r.code === 1 && r.names.join() === 'verlauf_missing', `${r.code} ${r.names}`);
});
t('MC-MALFORMED a broken block: verlauf_invalid with detail malformed and the hint, exit 1', () => {
  const repo = chainRepo();
  const r = mc(repo, { body: bodyWith(render(repo).replace('v1 rounds', 'v9 rounds')), createdAt: after() });
  assert(r.code === 1 && r.names.join() === 'verlauf_invalid', `${r.code} ${r.names}`);
  assert(r.verlauf[0].detail !== undefined && /^[a-z_]+$/.test(r.verlauf[0].detail) && r.verlauf[0].hint === lib().VERLAUF_HINT, JSON.stringify(r.verlauf));
});
t('MC-DOUBLE two blocks: verlauf_invalid with detail ambiguous_markup, exit 1', () => {
  const repo = chainRepo();
  const b = render(repo);
  const r = mc(repo, { body: `${b}\n${b}`, createdAt: after() });
  assert(r.code === 1 && r.names.join() === 'verlauf_invalid' && r.verlauf[0].detail === 'ambiguous_markup', `${r.code} ${JSON.stringify(r.verlauf)}`);
});
t('MC-STALE a block from before the last round (zero block, chain 1): verlauf_mismatch field rounds, exit 1', () => {
  const r = mc(chainRepo(), { body: bodyWith(ZERO_BLOCK), createdAt: after() });
  assert(r.code === 1 && r.names.join() === 'verlauf_mismatch' && r.verlauf[0].field === 'rounds' && r.verlauf[0].hint === lib().VERLAUF_HINT, `${r.code} ${JSON.stringify(r.verlauf)}`);
});
t('MC-STALE-ROWS the header agrees with the chain but a row differs: verlauf_mismatch field rows (not only the header is compared)', () => {
  const repo = chainRepo();
  const r = mc(repo, { body: bodyWith(render(repo).replace('unclassified', 'other-class')), createdAt: after() });
  assert(r.code === 1 && r.names.join() === 'verlauf_mismatch' && r.verlauf[0].field === 'rows', `${r.code} ${JSON.stringify(r.verlauf)}`);
});
t('MC-PREEPOCH a PR created before the constant is not checked even with a bad body: verlauf required false, exit 0', () => {
  const r = mc(chainRepo(), { body: 'no block, garbage', createdAt: before() });
  assert(r.code === 0 && r.names.length === 0, `${r.code} ${r.names}`);
  assert(r.report.verlauf.required === false && r.report.verlauf.required_from === lib().VERLAUF_REQUIRED_FROM, JSON.stringify(r.report.verlauf));
});
t('MC-AT-EPOCH createdAt equal to the constant is required (at or after)', () => {
  const r = mc(chainRepo(), { body: 'no block', createdAt: lib().VERLAUF_REQUIRED_FROM });
  assert(r.code === 1 && r.names.join() === 'verlauf_missing', `${r.code} ${r.names}`);
});
t('MC-CREATEDAT-BAD an unreadable, missing or non-ISO createdAt, a bad body type and a gh failure are exit 2, never "not required"', () => {
  const repo = chainRepo();
  const views = [{ body: '' }, { body: '', createdAt: 'yesterday' }, { body: '', createdAt: 5 }, { body: '', createdAt: null }, { body: '', createdAt: '2026-12-30' },
    { body: '', createdAt: '2026-12-30T00:00:00+01:00' }, { body: 7, createdAt: after() }, '[1]', 'not json'];
  for (const v of views) {
    const r = mc(repo, v);
    assert(r.code === 2, `${JSON.stringify(v)}: exit ${r.code} ${r.out}`.slice(0, 200));
  }
  const g = mc(repo, { body: '', createdAt: after() }, { env: { STUB_VIEW_FAIL: CANARY } });
  assert(g.code === 2 && !`${g.out}${g.err}`.includes(CANARY), `gh failure: ${g.code} ${g.out}${g.err}`.slice(0, 300));
});
t('MC-CREATEDAT-FROM-BODY a createdAt line inside the body never decides: a pre-epoch date in the body of a post-epoch PR is still checked', () => {
  const r = mc(chainRepo(), { body: 'createdAt: 2020-01-01T00:00:00Z\n"createdAt":"2020-01-01T00:00:00Z"\n', createdAt: after() });
  assert(r.code === 1 && r.names.join() === 'verlauf_missing', `${r.code} ${r.names}`);
});
t('MC-NOPHASE a call without --phase checks the chain of pr-<n>, a missing block is still reported', () => {
  const repo = chainRepo();
  const bad = mc(repo, { body: 'no block', createdAt: after() }, { phase: false });
  assert(bad.code === 1 && bad.names.join() === 'verlauf_missing', `${bad.code} ${bad.names} ${bad.err}`.slice(0, 300));
  const good = mc(repo, { body: bodyWith(render(repo)), createdAt: after() }, { phase: false });
  assert(good.code === 0 && good.report.verlauf.required === true, `${good.code} ${good.names}`);
});
t('MC-CANARY a string planted in the body (missing, malformed, doubled, stale block) appears in no stdout or stderr', () => {
  const repo = chainRepo();
  const b = render(repo);
  const bodies = [`${CANARY}\n`, bodyWith(b.replace('unclassified', CANARY)), `${b}\n${CANARY}\n${b}`, bodyWith(b.replace('v1 rounds', `v1 ${CANARY} rounds`)), `\`\`\`a1-verlauf\n${CANARY}\n`];
  for (const body of bodies) {
    const r = mc(repo, { body, createdAt: after() });
    assert(r.code === 1, `exit ${r.code}`);
    assert(!`${r.out}${r.err}`.includes(CANARY), `canary echoed: ${r.out}${r.err}`.slice(0, 300));
  }
});
t('MC-EPOCH-PIN the constant is one UTC midnight in ISO form, parses, is later than 2026-12-17T23:59:59Z, and has its literal value', () => {
  const c = lib().VERLAUF_REQUIRED_FROM;
  assert(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T00:00:00Z$/.test(c), c);
  const ms = Date.parse(c);
  assert(Number.isFinite(ms) && isoAt(ms) === c, 'does not round-trip');
  assert(ms > Date.parse('2026-12-17T23:59:59Z'), 'not later than 2026-12-17T23:59:59Z');
  assert(c === LITERAL_EPOCH, `literal ${c}`);
  assert(lib().VERLAUF_EXEMPT_UNTIL === isoAt(ms + WINDOW_MS), 'exempt_until is the epoch plus 30 days exactly');
});
t('MC-EPOCH-WINDOW (SEC-3) the exemption ends: VERLAUF_EXEMPT_UNTIL is one UTC midnight, exactly 30 days after VERLAUF_REQUIRED_FROM, with its literal value', () => {
  const from = lib().VERLAUF_REQUIRED_FROM;
  const until = lib().VERLAUF_EXEMPT_UNTIL;
  assert(typeof until === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}T00:00:00Z$/.test(until), String(until));
  assert(isoAt(Date.parse(until)) === until, 'does not round-trip');
  assert(Date.parse(until) - Date.parse(from) === WINDOW_MS, `window ${Date.parse(until) - Date.parse(from)}`);
  assert(until === LITERAL_UNTIL, `literal ${until}`);
});
/** The library call with a fake gh and an injected clock (the seam only tests use). */
const viaLib = (createdAt, nowIso, extra) => lib().verlaufReasons({
  pr: String(PR), project: ROOT, now: Date.parse(nowIso), ...(extra || {}),
  runGh: () => ({ status: 0, stdout: JSON.stringify({ body: 'no block', createdAt }), stderr: '' }),
});
t('MC-EXEMPT-WINDOW (SEC-3) a PR from before the epoch is exempt only while now < exempt_until; at the boundary and after, it is required', () => {
  const from = lib().VERLAUF_REQUIRED_FROM;
  const until = lib().VERLAUF_EXEMPT_UNTIL;
  const old = '2026-01-01T00:00:00Z';
  const inside = viaLib(old, isoAt(Date.parse(until) - SECOND_MS));
  assert(inside.required === false && inside.reasons.length === 0, `inside ${JSON.stringify(inside)}`);
  assert(viaLib(old, from).required === false, 'at the epoch itself the window is open');
  const atUntil = viaLib(old, until);
  assert(atUntil.required === true && atUntil.reasons[0].reason === 'verlauf_missing', `at until ${JSON.stringify(atUntil)}`);
  const later = viaLib(old, isoAt(Date.parse(until) + 86400 * SECOND_MS));
  assert(later.required === true && later.reasons[0].reason === 'verlauf_missing', `after ${JSON.stringify(later)}`);
  assert(inside.required_from === from && inside.exempt_until === until && later.exempt_until === until, 'report fields');
});
t('MC-EXEMPT-CLI the CLI has no switch by environment: pr-merge-verlauf.cjs reads no environment, and a pre-epoch PR is exempt with the pinned clock (seam)', () => {
  const r = mc(chainRepo(), { body: 'no block', createdAt: before() });
  assert(r.code === 0 && r.report.verlauf.required === false, `${r.code} ${r.names}`);
  assert(r.report.verlauf.exempt_until === lib().VERLAUF_EXEMPT_UNTIL && r.report.verlauf.required_from === lib().VERLAUF_REQUIRED_FROM, JSON.stringify(r.report.verlauf));
  const src = fs.readFileSync(path.join(LIB, 'pr-merge-verlauf.cjs'), 'utf8');
  assert(!/process\.env/.test(src), 'pr-merge-verlauf.cjs reads the environment');
  const noPin = mc(chainRepo(), { body: 'no block', createdAt: before() }, { env: { NODE_OPTIONS: '' } });
  const open = Date.now() < Date.parse(lib().VERLAUF_EXEMPT_UNTIL);
  assert(open ? noPin.code === 0 : noPin.code === 1, `unpinned CLI follows the real clock (${open}): ${noPin.code}`); // never fails either way: the assertion is branch-complete
});
t('MC-NOW-FINITE only a finite number is a clock: NaN, Infinity, strings, null and objects fall back to the real clock (a NaN must not fail open)', () => {
  const until = Date.parse(lib().VERLAUF_EXEMPT_UNTIL);
  // A child process whose Date.now() is one day after the window: a non-finite `now` must then be a required PR (the fallback), not exempt.
  const code = `const L = require(${JSON.stringify(path.join(LIB, 'pr-merge-verlauf.cjs'))}); Date.now = () => ${until + 86400 * SECOND_MS};
    const out = [NaN, Infinity, -Infinity, '1', null, {}, undefined].map((now) => L.verlaufReasons({ pr: '7', project: process.cwd(), now,
      runGh: () => ({ status: 0, stdout: JSON.stringify({ body: 'no block', createdAt: '2026-01-01T00:00:00Z' }), stderr: '' }) }).required);
    process.stdout.write(JSON.stringify(out));`;
  const r = spawnSync(process.execPath, ['-e', code], { cwd: ROOT, encoding: 'utf8' });
  assert(r.status === 0 && r.stdout === JSON.stringify([true, true, true, true, true, true, true]), `${r.status} ${r.stdout} ${r.stderr}`.slice(0, 300));
  assert(viaLib('2026-01-01T00:00:00Z', isoAt(until)).required === true, 'a finite clock at the boundary still counts');
  assert(viaLib('2026-01-01T00:00:00Z', isoAt(until - SECOND_MS)).required === false, 'a finite clock inside the window still counts');
});
t('MC-PHASE-OTHER (SEC-1) --phase is tied to --pr: pr-<n> of the PR is green, the scope of another PR or any other scope is exit 2 phase_pr_mismatch, the value is not echoed', () => {
  const repo = chainRepo();
  const good = mc(repo, { body: bodyWith(render(repo)), createdAt: after() }, { phase: SCOPE });
  assert(good.code === 0 && good.names.length === 0, `matching: ${good.code} ${good.names} ${good.err}`.slice(0, 300));
  for (const [pr, phase] of [[8, SCOPE], [PR, 'pr-8'], [PR, 'fx-other'], [PR, 'pr-07'], [PR, 'pr-70']]) {
    const r = mc(repo, { body: bodyWith(render(repo)), createdAt: after() }, { pr, phase });
    assert(r.code === 2, `--pr ${pr} --phase ${phase}: exit ${r.code} ${r.out}`.slice(0, 300));
    assert(JSON.parse(r.out.split('\n')[0]).error === 'phase_pr_mismatch', r.out.slice(0, 200));
    assert(!`${r.out}${r.err}`.includes(phase) || phase === SCOPE, `value echoed for ${phase}`);
  }
  const old = mc(repo, { body: 'no block', createdAt: before() }, { phase: 'fx-other' });
  assert(old.code === 0 && old.report.verlauf.required === false, `a PR that is not required is never compared with the scope: ${old.code}`);
});
t('MC-PHASE-ARGV scopeOfCall reads the scope from the argv when the hook gave none (--phase X, --phase=X; null without a flag)', () => {
  const mod = require(path.join(LIB, 'pr-merge-check.cjs'));
  assert(typeof mod.scopeOfCall === 'function', 'scopeOfCall export');
  assert(mod.scopeOfCall(['--pr', '7', '--phase', 'pr-8']) === 'pr-8' && mod.scopeOfCall(['--pr', '7', '--phase=pr-9']) === 'pr-9' && mod.scopeOfCall(['--pr', '7']) === null, 'argv read');
});
t('MC-EARLY-LINE (m1) a Review-Verlauf reason writes ONE fixed stderr line with the enum names only, stdout stays the JSON report; a green run writes none', () => {
  const repo = chainRepo();
  const bad = mc(repo, { body: `${CANARY} no block`, createdAt: after() });
  const lines = bad.err.split('\n').filter((l) => /review verlauf/.test(l));
  assert(lines.length === 1 && lines[0] === 'pr merge-check: review verlauf not green: verlauf_missing', JSON.stringify(lines));
  assert(!bad.err.includes(CANARY) && bad.report !== null && bad.names.join() === 'verlauf_missing', 'stdout or canary');
  const ok = mc(repo, { body: bodyWith(render(repo)), createdAt: after() });
  assert(!/review verlauf/.test(ok.err), ok.err.slice(0, 200));
});
t('MC-HINT the hint is a constant line without body text', () => {
  const h = lib().VERLAUF_HINT;
  assert(typeof h === 'string' && /^[\x20-\x7e]{20,300}$/.test(h) && h.includes('review verlauf splice') && !/\$\{/.test(h), h);
});
t('MC-NOLOG-NONZERO no gate log in this checkout and a non-zero block: verlauf_mismatch unverifiable_mismatch, exit 1', () => {
  const repo = prRepo('mc-nolog1', false);
  const block = blockOf(1);
  const r = mc(repo, { body: bodyWith(block), createdAt: after() });
  assert(r.code === 1 && r.names.join() === 'verlauf_mismatch' && r.verlauf[0].detail === 'unverifiable_mismatch', `${r.code} ${JSON.stringify(r.verlauf)}`);
});
t('MC-NOLOG-ZERO no gate log and the all-zero block (verifiable false) is not a pass for a required PR: also unverifiable_mismatch, also on a second run', () => {
  const repo = prRepo('mc-nolog2', false);
  for (let i = 0; i < 2; i += 1) { // the first run writes its own merge-check line to the scope: a log that holds no review round must not turn into a pass
    const r = mc(repo, { body: bodyWith(ZERO_BLOCK), createdAt: after() });
    assert(r.code === 1 && r.names.join() === 'verlauf_mismatch' && r.verlauf[0].detail === 'unverifiable_mismatch', `run ${i}: ${r.code} ${JSON.stringify(r.verlauf)}`);
  }
});
t('MC-NOLOG-PREEPOCH no gate log, PR before the constant: not checked, exit 0', () => {
  const r = mc(prRepo('mc-nolog3', false), { body: 'x', createdAt: before() });
  assert(r.code === 0 && r.report.verlauf.required === false, `${r.code} ${r.names}`);
});
t('MC-STUBS both existing gh stubs answer createdAt before their default branch', () => {
  for (const f of [['_test-fixtures', 'a1-pr-merge-check', 'run-tests.sh'], ['_test-fixtures', 'a1-probe', 'parts', '03-merge-guard.sh']]) {
    const text = fs.readFileSync(path.join(ROOT, ...f), 'utf8');
    const a = text.indexOf('*createdAt*)');
    const b = text.indexOf('*) printf \'{"baseRefName":"main"}');
    assert(a > 0 && b > a, `${f.join('/')}: createdAt branch ${a}, default ${b}`);
  }
});
t('MC-HELP help and the registry row name the three reasons and the date rule', () => {
  const help = fs.readFileSync(path.join(LIB, 'help-merge-check.cjs'), 'utf8');
  const reg = fs.readFileSync(path.join(ROOT, '_shared', 'gates-registry.md'), 'utf8').split('\n').find((l) => l.startsWith('| `pr-merge-check` |')) || '';
  for (const [what, text] of [['help', help], ['registry', reg]]) {
    for (const w of ['verlauf_missing', 'verlauf_invalid', 'verlauf_mismatch', 'VERLAUF_REQUIRED_FROM', 'VERLAUF_EXEMPT_UNTIL', 'phase_pr_mismatch']) assert(text.split(w).length - 1 === 1, `${what}: ${w} count ${text.split(w).length - 1}`);
  }
});
t('MC-RUNNER the runner of the suite pins the exact check-file list', () => {
  const text = fs.readFileSync(path.join(__dirname, 'run-tests.sh'), 'utf8');
  const m = /^EXPECTED_FILES="([^"]+)"$/m.exec(text);
  assert(m !== null, 'EXPECTED_FILES line');
  const listed = m[1].split(' ');
  const onDisk = fs.readdirSync(__dirname).filter((f) => /-checks\.cjs$/.test(f)).sort();
  assert(JSON.stringify(listed) === JSON.stringify(onDisk), `${listed} vs ${onDisk}`);
  assert(listed.includes('merge-checks.cjs') && listed.length >= 8, 'list');
});
t('MC-PATHS (FR-025) the diff against the base holds none of the forbidden surfaces, no plugin version file, no Codex call in the feature files', () => {
  const mb = spawnSync('git', ['-C', ROOT, 'merge-base', 'HEAD', 'origin/main'], { encoding: 'utf8' });
  const base = (mb.stdout || '').trim();
  if (mb.status !== 0 || !/^[0-9a-f]{40}$/.test(base)) { console.log('SKIP  MC-PATHS no git history in this tree'); return; }
  // The forbidden-path list is the scope rule of the 062 feature branch, not a repo invariant: a later branch may record a
  // class-sweep disposition or bump the plugin version. A detached HEAD reads as "HEAD" and skips too.
  const branch = (spawnSync('git', ['-C', ROOT, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).stdout || '').trim();
  if (branch.includes(SCOPED_BRANCH)) {
    const tracked = spawnSync('git', ['-C', ROOT, 'diff', '--name-only', base], { encoding: 'utf8' }).stdout || '';
    const fresh = spawnSync('git', ['-C', ROOT, 'ls-files', '--others', '--exclude-standard'], { encoding: 'utf8' }).stdout || '';
    const files = `${tracked}${fresh}`.split('\n').filter((l) => l !== '');
    const forbidden = [/(^|\/)outer-sandbox[^/]*$/, /^\.github\//, /^\.a1\/(dispositions|fidelity|xprov|verify)\.json$/, /(^|\/)rm-guard\.cjs$/, /^_test-fixtures\/lib\//, /^hooks\/hooks\.json$/, /^\.claude-plugin\//];
    const hits = files.filter((f) => forbidden.some((re) => re.test(f)));
    assert(hits.length === 0, `forbidden paths in the diff: ${hits.join(' ')}`);
  } else {
    console.log(`SKIP  MC-PATHS forbidden paths: branch ${branch || 'unknown'} is not ${SCOPED_BRANCH}`);
  }
  const own = ['pr-merge-verlauf.cjs', 'review-verlauf.cjs', 'review-verlauf-cli.cjs', 'review-verlauf-scan.cjs', 'review-rows.cjs', 'review-sweep.cjs'];
  for (const f of own) assert(!/codex/i.test(fs.readFileSync(path.join(LIB, f), 'utf8')), `${f} names Codex`);
});

summary();
