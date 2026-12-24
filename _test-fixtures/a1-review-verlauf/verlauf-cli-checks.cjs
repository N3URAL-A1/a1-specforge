'use strict';
// Wave 5 checks VC-*: `review verlauf render|check|parse|splice` (spec 057 FR-013, FR-015, FR-016, FR-017): the block is
// rendered from the trusted chain and the pinned rows only, `check` compares byte for byte, no command prints PR text.
// Every case runs the real facade in a throwaway repo (gate-lib.cjs); chains are built through the real `review round` and
// `review sweep` calls. Body files live in the scratch dir next to the repo (never inside the tree under test).
//
//   node verlauf-cli-checks.cjs          (run by run-tests.sh)

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { newRepo, cli, head, commit, readLog, writeFindings, legacyRound, unprovenDecision, ROOT, t, assert, summary } = require('./gate-lib.cjs');

const LIB = path.join(ROOT, '_shared', 'lib');
const roundLib = require(path.join(LIB, 'review-round.cjs'));
const rowsLib = require(path.join(LIB, 'review-rows.cjs'));
const verlauf = require(path.join(LIB, 'review-verlauf.cjs'));

const SCOPE = 'pr-1';
// A blocked read of a FIFO would last until the 60 s CLI timeout; the budget leaves room for a node start under suite load.
const { HANG_BUDGET_MS: FIFO_BUDGET_MS } = require('./timing.cjs');
const CANARY = 'CNRY91x';
const ZERO = 'v1 rounds=0 rows=0 legacy=0 decisions=none';
const J = (r) => JSON.parse(r.out.split('\n')[0]);
const V = (repo, sub, args, phase) => cli(repo, ['review', 'verlauf', sub, ...args, ...(phase === undefined ? ['--phase', SCOPE] : phase)]);
const rowsFile = (repo) => path.join(repo, '.a1', 'phases', SCOPE, 'review-rows.jsonl');
const logFile = (repo) => path.join(repo, '.a1', 'phases', SCOPE, 'gate-log.jsonl');
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);
const body = (repo, name, text) => { const f = path.join(path.dirname(repo), name); fs.writeFileSync(f, text); return f; };
const outIn = (repo, name) => path.join(repo, '.a1-review', name);
const rowsOf = (repo) => (read(rowsFile(repo)) || '').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l));

// ---- chain builders (real CLI) ----------------------------------------------------------------------------------
function findingsRound(repo, spec) {
  commit(repo);
  writeFindings(repo, spec);
  const r = cli(repo, ['review', 'round', '--kind', 'pr', '--findings', head(repo), '--phase', SCOPE]);
  assert(r.code === 0 || r.code === 1, `round: exit ${r.code} ${r.out}${r.err}`.slice(0, 300));
  return r;
}
function sweepRound(repo, n, unfixed) {
  const owed = rowsOf(repo).filter((r) => r.t === 'finding' && r.round === n && r.sev !== 'm');
  const no = unfixed || [];
  const entries = owed.map((r) => (no.includes(r.key) ? { key: r.key, class: r.class, fixed: false }
    : { key: r.key, class: r.class, fixed: true, instances: 3, forms: ['form a', 'form b'], counter_tests: 2, probe: 'grep -rn x' }));
  const dir = path.join(repo, '.a1-review');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `sweep-${n}.json`), JSON.stringify({ entries, fix_diff_rechecked: true }));
  const r = cli(repo, ['review', 'sweep', '--kind', 'pr', '--round', String(n), '--file', `sweep-${n}.json`, '--phase', SCOPE]);
  assert(r.code === 0, `sweep ${n}: exit ${r.code} ${r.out}${r.err}`.slice(0, 300));
}
const counts = (repo, b, m) => cli(repo, ['review', 'round', '--kind', 'pr', '--blockers', String(b), '--majors', String(m), '--phase', SCOPE]);
const MAJOR = { major: [{ class: 'fail-open' }] };
const STEP = {
  C: (repo) => findingsRound(repo, {}),
  m: (repo) => findingsRound(repo, { minor: [{}] }),
  M: (repo) => findingsRound(repo, MAJOR),
  X: (repo) => { const r = findingsRound(repo, MAJOR); assert(r.code === 1 && J(r).state === 'owner_decision_pending', `X not refused: ${r.out}`.slice(0, 200)); },
  L: (repo) => legacyRound(repo, SCOPE, 'pr', 0, 0),
  D: (repo) => { const r = cli(repo, ['review', 'round', '--kind', 'pr', '--decision', 'simplify', '--dialog-unverified', '--phase', SCOPE]); assert(r.code === 0, `decision: ${r.out}${r.err}`.slice(0, 200)); },
};
function chain(label, steps) {
  const repo = newRepo(label);
  let round = 0;
  for (const s of steps) {
    if (s === 'S') { sweepRound(repo, round); continue; }
    STEP[s](repo);
    if ('CmML'.includes(s)) round += 1; // X (refused) and D (decision) record no counted round
  }
  return repo;
}
const renderOut = (repo) => { const r = V(repo, 'render', ['--kind', 'pr']); assert(r.code === 0, `render exit ${r.code}: ${r.out}${r.err}`.slice(0, 300)); return r.out; };

// ---- FR-013 render ----------------------------------------------------------------------------------------------
t('VC-RENDER-1 round 1 (one MAJOR, fixed by a sweep) and a clean round 2: header, row, identical on a second run', () => {
  const repo = chain('vc-r1', 'MSC');
  const a = renderOut(repo);
  assert(a.includes(`v1 rounds=2 rows=1 legacy=0 decisions=none\n`), a);
  assert(a.includes('\n1|reinhard|M|fail-open|yes|no\n'), a);
  assert(a.startsWith('## Review-Verlauf\n\n```a1-verlauf\n') && a.endsWith('\n```\n'), a);
  assert(renderOut(repo) === a, 'second run differs');
});
t('VC-CLEAN a single clean round: header rounds=1 rows=0, no data row', () => {
  const a = renderOut(chain('vc-clean', 'C'));
  assert(a.includes('v1 rounds=1 rows=0 legacy=0 decisions=none\n') && a.split('\n').length === 7, a);
});
t('VC-FIXED the column `fixed` comes from the sweep row of the same key', () => {
  const repo = newRepo('vc-fixed');
  findingsRound(repo, { major: [{ class: 'aa-one' }, { class: 'bb-two' }] });
  sweepRound(repo, 1, ['1.2']);
  const a = renderOut(repo);
  assert(a.includes('\n1|reinhard|M|aa-one|yes|no\n') && a.includes('\n1|reinhard|M|bb-two|no|no\n'), a);
});
t('VC-ORDER rows come in canonical order whatever the order of the findings file', () => {
  const entries = [
    { sev: 'major', e: { class: 'zeta' } }, { sev: 'major', e: { class: 'alpha', source: 'samuel' } },
    { sev: 'major', e: { class: 'alpha' } }, { sev: 'blocker', e: { class: 'mid' } }, { sev: 'minor', e: { class: 'x-y' } },
  ];
  const build = (list) => {
    const repo = newRepo('vc-order');
    const spec = { blocker: [], major: [], minor: [] };
    for (const x of list) spec[x.sev].push(x.e);
    findingsRound(repo, spec);
    return renderOut(repo);
  };
  const a = build(entries);
  const lines = a.split('\n').filter((l) => /^1\|/.test(l));
  assert(JSON.stringify(lines) === JSON.stringify(['1|reinhard|B|mid|no|no', '1|reinhard|M|alpha|no|no', '1|samuel|M|alpha|no|no', '1|reinhard|M|zeta|no|no', '1|reinhard|m|x-y|no|no']), JSON.stringify(lines));
  const orders = [[...entries].reverse(), ...[1, 2, 3, 4].map((k) => [...entries.slice(k), ...entries.slice(0, k)])];
  for (const [i, list] of orders.entries()) assert(build(list) === a, `finding order ${i} changes the output`);
});
t('VC-LEGACY counts-only rounds before the first --findings round are counted as legacy', () => {
  const a = renderOut(chain('vc-legacy', 'LLC'));
  assert(a.includes('v1 rounds=3 rows=0 legacy=2 decisions=none\n'), a);
});
t('VC-DECISIONS owner decisions appear in order', () => {
  const a = renderOut(chain('vc-dec', 'MSMDMSMXD'));
  assert(a.includes('rounds=4 rows=4 legacy=0 decisions=simplify:dialog-unverified,simplify:dialog-unverified\n'), a);
});
const CHAINS = ['C', 'm', 'MSC', 'MSm', 'MSMD', 'MSMXD', 'MSMDC', 'MSMDMSC', 'LC', 'LLC', 'LLm', 'LMSC', 'LLMSMD', 'CC', 'CCC', 'MSCmC', 'MSMXXD', 'MSMDMSMXD', 'LCCMSC', 'mmMSC'];
// A decision line without round_proof comes from a copy that predates the proof (stale plugin cache, git archive of the base).
const AT_CUTOFF = '2026-12-23T00:00:00.000Z';
const BEFORE_CUTOFF = '2026-12-22T23:59:59.999Z';
const checkOld = (repo, text) => V(repo, 'check', ['--kind', 'pr', '--pr-body-file', body(repo, 'b.md', text)]);
t('VC-DECISION-NO-PROOF an unproven decision before the cutoff counts, renders legacy-unproven, and the bare label is a mismatch', () => {
  const repo = chain('vc-old', 'MSM');
  unprovenDecision(repo, SCOPE, 'pr', 'split', BEFORE_CUTOFF);
  const out = renderOut(repo);
  assert(out.includes('decisions=split:legacy-unproven\n'), out);
  const good = checkOld(repo, out);
  assert(good.code === 0 && J(good).verifiable === true, `${good.code} ${good.out}`.slice(0, 200));
  const bare = checkOld(repo, out.replace(':legacy-unproven', ''));
  assert(bare.code === 1 && J(bare).reason === 'mismatch' && J(bare).field === 'decisions', `${bare.code} ${bare.out}`.slice(0, 200));
  assert(J(findingsRound(repo, {})).state === 'proceed', 'the old decision still counts');
});
t('VC-DOWNGRADE-DECISION an unproven decision at the cutoff does not count: the stop stays pending and a proven one can follow', () => {
  const repo = chain('vc-late', 'MSM');
  unprovenDecision(repo, SCOPE, 'pr', 'accept', AT_CUTOFF);
  STEP.X(repo);
  assert(renderOut(repo).includes('decisions=accept:legacy-unproven\n'), 'the line stays visible in the block');
  STEP.D(repo);
  assert(renderOut(repo).includes('decisions=accept:legacy-unproven,simplify:dialog-unverified\n'), 'both, in order');
});
t('VC-DOWNGRADE-PASS a passing line that an old copy writes behind its own unproven decision does not clear the stop', () => {
  const repo = chain('vc-late-pass', 'MSM');
  unprovenDecision(repo, SCOPE, 'pr', 'accept', AT_CUTOFF);
  legacyRound(repo, SCOPE, 'pr', 0, 0, AT_CUTOFF);
  STEP.X(repo);
  STEP.D(repo); // a proven decision still ends it
  const old = chain('vc-early-pass', 'MSM');
  legacyRound(old, SCOPE, 'pr', 0, 0, BEFORE_CUTOFF);
  assert(J(findingsRound(old, {})).state === 'proceed', 'before the cutoff the history is read as before');
});
const acceptCall = (repo) => cli(repo, ['review', 'round', '--kind', 'pr', '--decision', 'accept', '--dialog-unverified', '--phase', SCOPE]);
const refusesAccept = (repo) => { const r = acceptCall(repo); assert(r.code === 2 && J(r).reason === 'blocker_not_acceptable', `accept: ${r.code} ${r.out}`.slice(0, 200)); };
t('VC-DOWNGRADE-BLOCKER a skipped late round with a BLOCKER still blocks accept; simplify ends the stop', () => {
  const repo = chain('vc-late-blocker', 'MSM');
  unprovenDecision(repo, SCOPE, 'pr', 'accept', AT_CUTOFF);
  legacyRound(repo, SCOPE, 'pr', 1, 0, AT_CUTOFF);
  refusesAccept(repo);
  STEP.D(repo);
});
t('VC-DOWNGRADE-KEEP a late passing round behind a stop does not clear the BLOCKER of the newest counted round', () => {
  const repo = chain('vc-late-keep', 'MS');
  legacyRound(repo, SCOPE, 'pr', 1, 0, BEFORE_CUTOFF);
  legacyRound(repo, SCOPE, 'pr', 0, 0, AT_CUTOFF);
  refusesAccept(repo);
});
t('VC-DOWNGRADE-SWEEP an unproven decision at the cutoff does not end the sweep duty', () => {
  const repo = chain('vc-late-sweep', 'M');
  unprovenDecision(repo, SCOPE, 'pr', 'accept', AT_CUTOFF);
  const r = cli(repo, ['review', 'sweep', '--check', '--kind', 'pr', '--phase', SCOPE]);
  assert(r.code === 1 && J(r).state === 'sweep_required', `${r.code} ${r.out}`.slice(0, 200));
});
t('VC-DOWNGRADE-COUNTS a counts-only pr line at the cutoff does not make a legacy chain; one a millisecond before does', () => {
  const late = newRepo('vc-late-counts');
  legacyRound(late, SCOPE, 'pr', 0, 1, AT_CUTOFF);
  const r = counts(late, 0, 0);
  assert(r.code === 2 && J(r).reason === 'findings_required', `${r.code} ${r.out}`.slice(0, 200));
  const old = newRepo('vc-early-counts');
  legacyRound(old, SCOPE, 'pr', 0, 1, BEFORE_CUTOFF);
  const ok = counts(old, 0, 0);
  assert(ok.code === 0 && J(ok).state === 'proceed', `${ok.code} ${ok.out}`.slice(0, 200));
});
t('VC-CHAINS-20 for 20 chains `rounds` equals roundRecords(...).length, `legacy` the rounds without rows_sha, and the block checks green', () => {
  assert(CHAINS.length === 20, 'chain table');
  for (const spec of CHAINS) {
    const repo = chain('vc-ch', spec.split(''));
    const recs = roundLib.roundRecords(readLog(repo, SCOPE), 'pr');
    const legacy = recs.filter((r) => typeof r.rows_sha !== 'string').length;
    const nd = spec.split('').filter((c) => c === 'D').length;
    const want = `v1 rounds=${recs.length} rows=${rowsOf(repo).filter((r) => r.t === 'finding').length} legacy=${legacy} decisions=${nd === 0 ? 'none' : Array(nd).fill('simplify:dialog-unverified').join(',')}`;
    const out = renderOut(repo);
    assert(out.split('\n')[3] === want, `${spec}: ${out.split('\n')[3]} want ${want}`);
    const f = body(repo, 'b.md', `intro\n\n${out}`);
    const c = V(repo, 'check', ['--kind', 'pr', '--pr-body-file', f]);
    assert(c.code === 0 && J(c).verifiable === true, `${spec}: check ${c.code} ${c.out}`.slice(0, 200));
  }
});
t('VC-TOO-MANY-ROWS more than 500 rows: exit 1 too_many_rows', () => {
  const repo = newRepo('vc-many');
  findingsRound(repo, { major: Array.from({ length: 101 }, (_e, i) => ({ class: `c-${i}` })), minor: Array.from({ length: 400 }, () => ({})) });
  for (const sub of ['render', 'check']) {
    const f = body(repo, 'b.md', 'x');
    const r = V(repo, sub, sub === 'check' ? ['--kind', 'pr', '--pr-body-file', f] : ['--kind', 'pr']);
    assert(r.code === 1 && J(r).reason === 'too_many_rows', `${sub}: ${r.code} ${r.out}`.slice(0, 200));
  }
});
t('VC-MODEL-INVALID a chain the grammar cannot carry (100 rounds): exit 2 model_invalid JSON, no stack trace', () => {
  const repo = newRepo('vc-model');
  for (let i = 0; i < 100; i += 1) legacyRound(repo, SCOPE, 'pr', 0, 0);
  const r = V(repo, 'render', ['--kind', 'pr']);
  assert(r.code === 2 && J(r).reason === 'model_invalid' && J(r).detail === 'header', `${r.code} ${r.out}`.slice(0, 200));
  assert(!/\n\s+at /.test(r.err) && !/Error:/.test(r.out + r.err), r.err.slice(0, 200));
});

// ---- trust: tamper, no log ---------------------------------------------------------------------------------------
t('VC-TAMPER a rows file with one byte changed: exit 2 rows_untrusted for render, check and splice', () => {
  const repo = chain('vc-tamper', 'MSC');
  fs.writeFileSync(rowsFile(repo), read(rowsFile(repo)).replace('fail-open', 'fail-opem')); // still a valid row: only the pin can tell
  const f = body(repo, 'b.md', 'x');
  const calls = [['render', ['--kind', 'pr']], ['check', ['--kind', 'pr', '--pr-body-file', f]], ['splice', ['--kind', 'pr', '--body-file', f, '--out', outIn(repo, 'o.md')]]];
  for (const [sub, args] of calls) {
    const r = V(repo, sub, args);
    assert(r.code === 2 && J(r).reason === 'rows_untrusted', `${sub}: ${r.code} ${r.out}`.slice(0, 200));
  }
});
t('VC-TAMPER-LOG a removed log line exits 2 (untrusted_log or rows_untrusted)', () => {
  const repo = chain('vc-tlog', 'MSC');
  const lines = read(logFile(repo)).split('\n').filter((l) => l !== '');
  fs.writeFileSync(logFile(repo), `${lines.slice(1).join('\n')}\n`);
  const r = V(repo, 'render', ['--kind', 'pr']);
  assert(r.code === 2 && ['untrusted_log', 'rows_untrusted'].includes(J(r).reason), `${r.code} ${r.out}`.slice(0, 200));
  const repo2 = chain('vc-tlog2', 'M');
  fs.writeFileSync(logFile(repo2), '');
  const r2 = V(repo2, 'render', ['--kind', 'pr']);
  // an emptied log holds no pin record: the rows are the "no pin" class, one shared reason (assertPinned)
  assert(r2.code === 2 && J(r2).reason === 'rows_without_pin', `${r2.code} ${r2.out}`.slice(0, 200));
});
t('VC-NOLOG-RENDER a scope with no gate log renders the all-zero block', () => {
  const a = renderOut(newRepo('vc-nolog'));
  assert(a.includes(`${ZERO}\n`), a);
});
t('VC-NOLOG-CHECK no gate log: the all-zero block is green with verifiable false', () => {
  const repo = newRepo('vc-nolog2');
  const f = body(repo, 'b.md', `text\n\n${renderOut(repo)}`);
  const r = V(repo, 'check', ['--kind', 'pr', '--pr-body-file', f]);
  assert(r.code === 0 && J(r).verifiable === false && J(r).ok === true, `${r.code} ${r.out}`.slice(0, 200));
});
t('VC-NOLOG-NONZERO no gate log: any other block exits 1 unverifiable_mismatch; no block exits 1 missing', () => {
  const other = renderOut(chain('vc-nz-src', 'C'));
  const repo = newRepo('vc-nolog3');
  const f = body(repo, 'b.md', other);
  const r = V(repo, 'check', ['--kind', 'pr', '--pr-body-file', f]);
  assert(r.code === 1 && J(r).reason === 'unverifiable_mismatch' && J(r).verifiable === false, `${r.code} ${r.out}`.slice(0, 200));
  const r2 = V(repo, 'check', ['--kind', 'pr', '--pr-body-file', body(repo, 'c.md', 'no block here')]);
  assert(r2.code === 1 && J(r2).reason === 'missing', `${r2.code} ${r2.out}`.slice(0, 200));
});
t('VC-NOLOG-SPLICE no gate log: splice refuses (no_gate_log) and writes nothing, so a real block is never overwritten by zeros', () => {
  const repo = newRepo('vc-nolog4');
  const out = outIn(repo, 'o.md');
  const r = V(repo, 'splice', ['--kind', 'pr', '--body-file', body(repo, 'b.md', 'x'), '--out', out]);
  assert(r.code === 1 && J(r).reason === 'no_gate_log' && !fs.existsSync(out), `${r.code} ${r.out}`.slice(0, 200));
});
t('VC-NOLOG-WITH-ROWS rows without a gate log: render, check and splice exit 2 rows_without_pin (the shared assertPinned reason; not rows_untrusted), nothing is cut or written', () => {
  const repo = chain('vc-nlr', 'MSC');
  const before = read(rowsFile(repo));
  assert(before !== null && before !== '', 'setup: rows');
  fs.unlinkSync(logFile(repo));
  const f = body(repo, 'b.md', 'x');
  const calls = [['render', ['--kind', 'pr']], ['check', ['--kind', 'pr', '--pr-body-file', f]], ['splice', ['--kind', 'pr', '--body-file', f, '--out', outIn(repo, 'o.md')]]];
  for (const [sub, args] of calls) {
    const r = V(repo, sub, args);
    assert(r.code === 2 && J(r).reason === 'rows_without_pin' && J(r).stray_tail_lines === undefined, `${sub}: ${r.code} ${r.out}`.slice(0, 200));
    assert(/log deleted: delete the rows to restart/.test(r.err) && !/rows_untrusted/.test(r.err), `${sub} stderr: ${r.err}`.slice(0, 300));
  }
  assert(read(rowsFile(repo)) === before, 'the rows file was changed');
  assert(!fs.existsSync(outIn(repo, 'o.md')), 'splice wrote a file');
});
t('VC-NOLOG-ROWS-EMPTY an empty rows file without a gate log still renders the all-zero block', () => {
  const repo = newRepo('vc-nlr2');
  fs.mkdirSync(path.dirname(rowsFile(repo)), { recursive: true });
  fs.writeFileSync(rowsFile(repo), '');
  assert(renderOut(repo).includes(`${ZERO}\n`), 'zero block');
});
t('VC-MSG-NO-DOUBLE-PREFIX a tampered rows file reports "rows_untrusted:" once on stderr', () => {
  const repo = chain('vc-dbl', 'MSC');
  fs.writeFileSync(rowsFile(repo), read(rowsFile(repo)).replace('fail-open', 'fail-opem'));
  const r = V(repo, 'render', ['--kind', 'pr']);
  assert(r.code === 2 && /review verlauf: rows_untrusted: [a-z_]/.test(r.err) && !/rows_untrusted: rows_untrusted/.test(r.err), r.err.slice(0, 300));
});
t('VC-REFUSED-WRITES-NOTHING a refused splice (no_gate_log, body_file_untrusted) does not create .a1-review/', () => {
  const nolog = newRepo('vc-w0');
  const r1 = V(nolog, 'splice', ['--kind', 'pr', '--body-file', body(nolog, 'b.md', 'x'), '--out', outIn(nolog, 'o.md')]);
  assert(r1.code === 1 && J(r1).reason === 'no_gate_log' && !fs.existsSync(path.join(nolog, '.a1-review')), `${r1.code} ${r1.out}`.slice(0, 200));
  const repo = chain('vc-w1', 'C');
  const rdir = path.join(repo, '.a1-review');
  fs.renameSync(rdir, path.join(path.dirname(repo), 'moved-a1-review')); // the chain left the directory behind: put it out of the way
  const r2 = V(repo, 'splice', ['--kind', 'pr', '--body-file', path.join(path.dirname(repo), 'missing.md'), '--out', outIn(repo, 'o.md')]);
  assert(r2.code === 2 && J(r2).reason === 'body_file_untrusted' && !fs.existsSync(path.join(repo, '.a1-review')), `${r2.code} ${r2.out}`.slice(0, 200));
});
t('VC-BODY-FILE-INODE the inode and device re-check after open refuses a file that changed between lstat and open', () => {
  const repo = chain('vc-ino', 'C');
  const f = body(repo, 'ino.md', 'x');
  const { readBodyFile } = require(path.join(LIB, 'review-verlauf-cli.cjs'));
  assert(readBodyFile(f).text === 'x', 'control: the unpatched read works');
  for (const field of ['ino', 'dev']) {
    const real = fs.fstatSync;
    fs.fstatSync = (fd) => { const st = real(fd); return { isFile: () => st.isFile(), size: st.size, ino: st.ino, dev: st.dev, [field]: st[field] + 1 }; };
    try {
      let reason = null;
      try { readBodyFile(f); } catch (e) { reason = e.reason; }
      assert(reason === 'body_file_untrusted', `${field}: ${reason}`);
    } finally { fs.fstatSync = real; }
  }
});

// ---- FR-015 check ------------------------------------------------------------------------------------------------
const checkBody = (repo, text, name) => V(repo, 'check', ['--kind', 'pr', '--pr-body-file', body(repo, name || 'b.md', text)]);
t('VC-CHECK-OK a body with the rendered block exits 0 verifiable true; CRLF and a null body behave (VC-CRLF, VC-NULL)', () => {
  const repo = chain('vc-chk', 'MSC');
  const block = renderOut(repo);
  const ok = checkBody(repo, `# t\n\n${block}\ntail\n`);
  assert(ok.code === 0 && J(ok).state === 'verified' && J(ok).verifiable === true, `${ok.code} ${ok.out}`.slice(0, 200));
  const crlf = checkBody(repo, `# t\r\n\r\n${block.split('\n').join('\r\n')}`);
  assert(crlf.code === 0, `crlf ${crlf.code} ${crlf.out}`.slice(0, 200));
  const nul = checkBody(repo, 'null\n');
  assert(nul.code === 1 && J(nul).reason === 'missing', `null ${nul.code} ${nul.out}`.slice(0, 200));
});
t('VC-CHECK-MISMATCH header fields: rounds, legacy, decisions, rows each exit 1 mismatch with the field', () => {
  const repo = chain('vc-mm', 'MSC');
  const block = renderOut(repo);
  const edits = [['rounds', 'rounds=2', 'rounds=1'], ['legacy', 'legacy=0', 'legacy=1'], ['decisions', 'decisions=none', 'decisions=accept'], ['rows', '|fail-open|yes|', '|fail-open|no|']];
  for (const [field, from, to] of edits) {
    assert(block.includes(from), `fixture ${field}`);
    const r = checkBody(repo, block.replace(from, to));
    assert(r.code === 1 && J(r).reason === 'mismatch' && J(r).field === field, `${field}: ${r.code} ${r.out}`.slice(0, 200));
  }
});
t('VC-CHECK-HAND-EDIT a hand edit of one class cell (header untouched) is a mismatch, not a pass', () => {
  const repo = chain('vc-he', 'MSC');
  const r = checkBody(repo, renderOut(repo).replace('fail-open', 'fail-opex'));
  assert(r.code === 1 && J(r).reason === 'mismatch' && J(r).field === 'rows', `${r.code} ${r.out}`.slice(0, 200));
});
t('VC-REASONS the three parser reasons are mapped by every consumer (parse, check, splice) and `missing` stays distinct', () => {
  const repo = chain('vc-rs', 'MSC');
  const block = renderOut(repo);
  const bodies = { missing: 'nothing here', ambiguous_markup: `${block}\n${block}`, malformed: block.replace('\n\n```a1-verlauf', '\n```a1-verlauf') };
  for (const [reason, text] of Object.entries(bodies)) {
    const f = body(repo, 'b.md', text);
    const p = V(repo, 'parse', ['--pr-body-file', f]);
    const c = V(repo, 'check', ['--kind', 'pr', '--pr-body-file', f]);
    const s = V(repo, 'splice', ['--kind', 'pr', '--body-file', f, '--out', outIn(repo, 'o.md')]);
    for (const [name, r] of [['parse', p], ['check', c]]) assert(r.code === 1 && J(r).reason === reason, `${name} ${reason}: ${r.code} ${r.out}`.slice(0, 200));
    if (reason === 'missing') assert(s.code === 0, `splice appends on missing: ${s.code} ${s.out}`.slice(0, 200));
    else assert(s.code === 1 && J(s).reason === reason, `splice ${reason}: ${s.code} ${s.out}`.slice(0, 200));
    if (reason === 'ambiguous_markup') assert(J(p).hint === verlauf.HINT && J(c).hint === verlauf.HINT && J(s).hint === verlauf.HINT, 'hint');
    if (reason === 'malformed') assert(J(p).detail === 'block_lines' && J(c).detail === 'block_lines' && J(s).detail === 'block_lines', 'detail');
  }
  // A located block with a bad column line is replaced in place by splice (the repair), while parse and check refuse it.
  const f = body(repo, 'b.md', block.replace('round|reviewer', 'round|reviewers'));
  const p = V(repo, 'parse', ['--pr-body-file', f]);
  const s = V(repo, 'splice', ['--kind', 'pr', '--body-file', f, '--out', outIn(repo, 'o.md')]);
  assert(p.code === 1 && J(p).detail === 'columns' && s.code === 0 && read(outIn(repo, 'o.md')) === block, `${p.out} ${s.out}`.slice(0, 200));
});
t('VC-PARSE-OK parse prints the grammar fields (counts, enums, slugs) and exits 0', () => {
  const repo = chain('vc-po', 'MSC');
  const r = V(repo, 'parse', ['--pr-body-file', body(repo, 'b.md', renderOut(repo))], []);
  const j = J(r);
  assert(r.code === 0 && j.ok === true && j.rounds === 2 && j.legacy === 0 && JSON.stringify(j.decisions) === '[]' && j.rows.length === 1 && j.rows[0].class === 'fail-open' && j.rows[0].fixed === true, `${r.code} ${r.out}`.slice(0, 300));
});

// ---- FR-016 splice -----------------------------------------------------------------------------------------------
t('VC-SPLICE-STALE a stale block is replaced in place and check on the output exits 0; idempotent', () => {
  const repo = chain('vc-sp', 'MSC');
  const stale = renderOut(repo).replace('rounds=2', 'rounds=1');
  const out = outIn(repo, 'o.md');
  const s = V(repo, 'splice', ['--kind', 'pr', '--body-file', body(repo, 'b.md', `head\n\n${stale}\nfoot\n`), '--out', out]);
  assert(s.code === 0, `${s.code} ${s.out}${s.err}`.slice(0, 200));
  const text = read(out);
  assert(text.startsWith('head\n\n') && text.includes('rounds=2') && text.endsWith('foot\n'), text);
  const again = V(repo, 'splice', ['--kind', 'pr', '--body-file', out, '--out', outIn(repo, 'o2.md')]);
  assert(again.code === 0 && read(outIn(repo, 'o2.md')) === text, 'not idempotent');
  assert(V(repo, 'check', ['--kind', 'pr', '--pr-body-file', out]).code === 0, 'check on output');
});
t('VC-SPLICE-APPEND a body without a block gets the rendered block appended after a blank line', () => {
  const repo = chain('vc-spa', 'C');
  const out = outIn(repo, 'o.md');
  const s = V(repo, 'splice', ['--kind', 'pr', '--body-file', body(repo, 'b.md', 'text\n'), '--out', out]);
  assert(s.code === 0 && read(out) === `text\n\n${renderOut(repo)}`, `${s.code} ${read(out)}`.slice(0, 300));
});
t('VC-SPLICE-DUP two blocks (or an orphan fence name): exit 1 ambiguous_markup, nothing written', () => {
  const repo = chain('vc-spd', 'MSC');
  const block = renderOut(repo);
  for (const text of [`${block}\n${block}`, '```a1-verlauf\nonly the fence\n```\n']) {
    const out = outIn(repo, 'o.md');
    const s = V(repo, 'splice', ['--kind', 'pr', '--body-file', body(repo, 'b.md', text), '--out', out]);
    assert(s.code === 1 && J(s).reason === 'ambiguous_markup' && !fs.existsSync(out), `${s.code} ${s.out}`.slice(0, 200));
  }
});
t('VC-OUT-PATH --out outside .a1-review (or a link, a dot name, a directory, a nested path) exits 2 out_invalid and creates nothing', () => {
  const repo = chain('vc-out', 'C');
  const dir = path.join(repo, '.a1-review');
  fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
  fs.symlinkSync(path.join(repo, 'victim.txt'), path.join(dir, 'link.md'));
  const bad = [path.join(repo, 'x.md'), path.join(path.dirname(repo), 'x.md'), path.join(dir, 'sub', 'x.md'), path.join(dir, '.hidden'), path.join(dir, 'link.md'), path.join(dir, 'sub'), `${dir}/../x.md`, '/etc/a1-x.md'];
  for (const out of bad) {
    const r = V(repo, 'render', ['--kind', 'pr', '--out', out]);
    assert(r.code === 2 && J(r).reason === 'out_invalid', `${out}: ${r.code} ${r.out}`.slice(0, 200));
  }
  assert(!fs.existsSync(path.join(repo, 'x.md')) && !fs.existsSync(path.join(repo, 'victim.txt')) && !fs.existsSync(path.join(dir, 'sub', 'x.md')), 'a file was created');
  const ok = V(repo, 'render', ['--kind', 'pr', '--out', path.join(dir, 'verlauf-block.md')]);
  assert(ok.code === 0 && read(path.join(dir, 'verlauf-block.md')) === renderOut(repo), `${ok.code} ${ok.out}`.slice(0, 200));
});

// ---- FR-017 canary, phase, usage, read-only ----------------------------------------------------------------------
t('VC-CANARY-BODY planted text in or around the block is never printed by parse, check or splice', () => {
  const repo = chain('vc-cb', 'MSC');
  const block = renderOut(repo);
  const forms = {
    prose: `intro ${CANARY}\n\n${block}`, comment: `<!-- ${CANARY} -->\n${block}`, fence: `\`\`\`\n${CANARY}\n\`\`\`\n${block}`,
    cell: block.replace('fail-open', CANARY), header: block.replace('decisions=none', `decisions=${CANARY}`),
    heading: `## Review-Verlauf ${CANARY}\n${block}`, twice: `${CANARY} Review-Verlauf\n${block}`, rowcount: block.replace('rows=1', `rows=${CANARY}`),
  };
  let ran = 0;
  for (const [name, text] of Object.entries(forms)) {
    const f = body(repo, 'b.md', text);
    const calls = [['parse', ['--pr-body-file', f]], ['check', ['--kind', 'pr', '--pr-body-file', f]], ['splice', ['--kind', 'pr', '--body-file', f, '--out', outIn(repo, 'o.md')]]];
    for (const [sub, args] of calls) {
      const r = V(repo, sub, args);
      ran += 1;
      assert(!(r.out + r.err).includes(CANARY), `${name}/${sub} echoed the canary: ${(r.out + r.err).slice(0, 200)}`);
    }
  }
  assert(ran === 24, `ran ${ran}`);
});
t('VC-CANARY-FINDINGS findings titles and the sweep file text never reach an output or the block', () => {
  const repo = newRepo('vc-cf');
  findingsRound(repo, { major: [{ class: 'fail-open', title: CANARY, detail: CANARY, file: `${CANARY}.cjs` }], minor: [{ title: CANARY }] });
  const dir = path.join(repo, '.a1-review');
  fs.writeFileSync(path.join(dir, 'sweep-1.json'), JSON.stringify({ entries: [{ key: '1.1', class: 'fail-open', fixed: true, instances: 2, forms: [`form ${CANARY}`, 'form b'], counter_tests: 2, probe: `grep ${CANARY}` }], fix_diff_rechecked: true }));
  const s = cli(repo, ['review', 'sweep', '--kind', 'pr', '--round', '1', '--file', 'sweep-1.json', '--phase', SCOPE]);
  assert(s.code === 0, `sweep ${s.out}${s.err}`.slice(0, 200));
  const outFile = outIn(repo, 'blk.md');
  for (const args of [['render', ['--kind', 'pr']], ['render', ['--kind', 'pr', '--out', outFile]], ['check', ['--kind', 'pr', '--pr-body-file', body(repo, 'b.md', 'x')]]]) {
    const r = V(repo, args[0], args[1]);
    assert(!(r.out + r.err).includes(CANARY), `${args[0]} echoed: ${(r.out + r.err).slice(0, 200)}`);
  }
  assert(!read(outFile).includes(CANARY), 'canary in the block file');
});
t('VC-PHASE the scope comes from --phase (both spellings); a missing or unsafe scope exits 2', () => {
  const repo = chain('vc-ph', 'C');
  const a = V(repo, 'render', ['--kind', 'pr'], ['--phase=pr-1']);
  assert(a.code === 0 && a.out.includes('rounds=1'), `${a.code} ${a.out}`.slice(0, 200));
  const b = V(repo, 'render', ['--kind', 'pr'], []);
  assert(b.code === 2 && J(b).reason === 'phase_required', `${b.code} ${b.out}`.slice(0, 200));
  const c = V(repo, 'render', ['--kind', 'pr'], ['--phase', '../x']);
  assert(c.code === 2 && J(c).ok === false, `${c.code} ${c.out}`.slice(0, 200));
  const d = V(repo, 'render', ['--kind', 'pr'], ['--phase', 'pr-7']);
  assert(d.code === 0 && d.out.includes(ZERO), `other scope ${d.code} ${d.out}`.slice(0, 200));
});
t('VC-USAGE usage errors are exit 2 JSON with a reason', () => {
  const repo = chain('vc-use', 'C');
  const f = body(repo, 'b.md', 'x');
  const cases = [
    [['bogus'], [], 'unknown_subcommand'], [[], [], 'unknown_subcommand'], [['render', '--kind', 'plan'], undefined, 'kind_invalid'], [['render'], undefined, 'kind_invalid'],
    [['render', '--kind', 'pr', '--kind', 'pr'], undefined, 'duplicate_flag'], [['render', '--kind'], undefined, 'missing_value'], [['render', '--kind', 'pr', '--bogus', 'x'], undefined, 'unknown_flag'],
    [['render', '--kind', 'pr', '--pr-body-file', f], undefined, 'unknown_flag'], [['check', '--kind', 'pr'], undefined, 'body_file_required'], [['splice', '--kind', 'pr', '--body-file', f], undefined, 'out_required'],
    [['check', '--kind', 'pr', '--pr-body-file', path.join(path.dirname(repo), 'absent.md')], undefined, 'body_file_untrusted'], [['parse'], [], 'body_file_required'],
  ];
  for (const [args, phase, reason] of cases) {
    const r = cli(repo, ['review', 'verlauf', ...args, ...(phase === undefined ? ['--phase', SCOPE] : phase)]);
    assert(r.code === 2 && J(r).ok === false && J(r).reason === reason, `${args.join(' ')}: ${r.code} ${r.out}`.slice(0, 200));
  }
});
t('VC-BODY-FILE a link, a directory, a FIFO and an oversize file are handled without reading arbitrary targets', () => {
  const repo = chain('vc-bf', 'C');
  const dir = path.dirname(repo);
  const real = body(repo, 'real.md', 'x');
  fs.symlinkSync(real, path.join(dir, 'link.md'));
  fs.mkdirSync(path.join(dir, 'adir'));
  const fifo = path.join(dir, 'fifo.md');
  assert(spawnSync('mkfifo', [fifo]).status === 0, 'mkfifo');
  try {
    for (const name of ['link.md', 'adir', 'fifo.md']) {
      const started = Date.now();
      const r = V(repo, 'parse', ['--pr-body-file', path.join(dir, name)], []);
      assert(r.code === 2 && J(r).reason === 'body_file_untrusted' && Date.now() - started < FIFO_BUDGET_MS, `${name}: ${r.code} ${r.out}`.slice(0, 200));
    }
  } finally { fs.unlinkSync(fifo); }
  const big = body(repo, 'big.md', 'a'.repeat(1024 * 1024 + 1));
  for (const [sub, args] of [['parse', ['--pr-body-file', big]], ['check', ['--kind', 'pr', '--pr-body-file', big]]]) {
    const r = V(repo, sub, args);
    assert(r.code === 1 && J(r).reason === 'malformed' && J(r).detail === 'too_large', `${sub}: ${r.code} ${r.out}`.slice(0, 200));
  }
});
t('VC-READONLY render without --out, check and parse change no file and append no gate-log line', () => {
  const repo = chain('vc-ro', 'MSC');
  const snap = () => JSON.stringify([read(logFile(repo)), read(rowsFile(repo)), fs.readdirSync(repo).sort(), fs.readdirSync(path.join(repo, '.a1-review')).sort()]);
  const before = snap();
  const f = body(repo, 'b.md', renderOut(repo));
  V(repo, 'check', ['--kind', 'pr', '--pr-body-file', f]);
  V(repo, 'parse', ['--pr-body-file', f]);
  assert(snap() === before, 'state changed');
});
t('VC-SLUG-EQ 500 random class strings satisfy the rows slug rule and the grammar slug rule the same way', () => {
  let seed = 62;
  const next = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const alpha = ['a', 'b', '1', '-', '-', '_', ' ', 'A', 'x', 'review', 'verlauf', 'a1', 'Verlauf', '--'];
  const finding = (c) => ({ v: 1, t: 'finding', round: 1, key: '1.1', reviewer: 'reinhard', sev: 'M', class: c, caused: false });
  for (let i = 0; i < 500; i += 1) {
    const s = Array.from({ length: 1 + next(8) }, () => alpha[next(alpha.length)]).join('');
    const rows = rowsLib.validateRow(finding(s)).ok;
    assert(rows === verlauf.isSlug(s), `slug rules differ for ${JSON.stringify(s)}: rows ${rows} grammar ${verlauf.isSlug(s)}`);
    const slug = rowsLib.classSlug(s, 'M');
    if (slug.ok) assert(verlauf.isSlug(slug.slug), `classSlug output refused by the grammar: ${slug.slug}`);
  }
});

process.exitCode = summary().fail === 0 ? 0 : 1;
