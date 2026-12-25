'use strict';
// Unit and fixture-repo cases of the destructive-test-sandbox-gate scanner and gate (spec 058-destructive-test-sandbox-gate, Wave 1).
// Run by cases-destructive-gate.sh inside the merge-check suite (and alone: `node check-destructive-scan.cjs`, inside the outer-sandbox hull).
// Prints `PASS  <label>` / `FAIL  <label> (<detail>)` per case and `a1-destructive-scan: <n> passed, <m> failed`.
//
// Modules under test (loaded through the A1_FX_TOOLS root, like the merge-check suite): <_shared>/lib/destructive-scan.cjs and
// <_shared>/lib/verify-destructive.cjs. A missing module is one FAIL per case, never an abort (RED proof on origin/main).
// Env: A1_FX_TOOLS (the a1-tools.cjs of the tree under test), A1_DG_CASES (comma list of label prefixes: run only these; the mutant arms use it).
//
// Inert payload (PD-9): every deletion, mktemp, find and rmtree text below is assembled at run time from fragments by payload(), so no
// source line here is a finding for the 039 lint or for the scanner. The payload is only ever written into files of fixture repos below the
// own scratch root; nothing here executes it, deletes a real path or opens a network connection. Scratch comes from safe-tmp.cjs only.
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { mkWork } = require('../lib/safe-tmp.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const SHARED = process.env.A1_FX_TOOLS ? path.dirname(path.resolve(process.env.A1_FX_TOOLS)) : path.join(ROOT, '_shared');
const CORPUS = path.join(ROOT, '_test-fixtures', 'a1-tmp-hygiene', 'lint-selftest-cases.txt');
const ONLY = (process.env.A1_DG_CASES || '').split(',').filter((s) => s !== '');
const HINT = 'start through the hull (ai-harness testlib/hull-merge-check.sh); setting A1_OUTER_SANDBOX by hand is no sandbox';
const MIB = 1024 * 1024;

let pass = 0;
let fail = 0;
const loaded = {};
function need(name) {
  if (!loaded[name]) loaded[name] = require(path.join(SHARED, 'lib', name));
  return loaded[name];
}
const S = () => need('destructive-scan.cjs');
const G = () => need('verify-destructive.cjs');

function check(label, fn) {
  if (ONLY.length > 0 && !ONLY.some((p) => label.startsWith(p))) return;
  try {
    const bad = fn();
    if (bad === undefined || bad === true) { pass += 1; console.log(`PASS  ${label}`); } else { fail += 1; console.log(`FAIL  ${label} (${String(bad).replace(/\s+/g, ' ').slice(0, 400)})`); }
  } catch (e) {
    fail += 1;
    console.log(`FAIL  ${label} (${String(e && e.message ? e.message : e).replace(/\s+/g, ' ').slice(0, 400)})`);
  }
}
const eq = (got, want) => (JSON.stringify(got) === JSON.stringify(want) ? undefined : `expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);

// ---------- inert payload (PD-9) ----------
const RM = 'r' + 'm';
const MK = 'mk' + 'temp';
const FD = 'fi' + 'nd';
const RT = 'rm' + 'tree';
const RS = 'rm' + 'Sync';
const FIVE = ['rm-rf-var', 'find-delete', RT, RS.toLowerCase(), 'mktemp-d'];
function payload(rule) {
  switch (rule) {
    case 'rm-rf-var': return RM + ' -rf "$T"';
    case 'find-delete': return FD + ' "$T" -de' + 'lete';
    case 'mktemp-d': return 'd=$(' + MK + ' -d)';
    case RT: return 'shutil.' + RT + '(p)';
    case 'rmsync': return 'fs.' + RS + '(p);';
    default: throw new Error('no payload for ' + rule);
  }
}
const rules = (res) => Array.from(new Set(res.map((f) => f.rule))).sort();

// ---------- fixture repos (inside the own scratch root, pinned git env, no hooks) ----------
const WORK = {};
function work() {
  if (!WORK.dir) {
    WORK.dir = mkWork('dg-check');
    fs.mkdirSync(path.join(WORK.dir, 'home'));
  }
  return WORK.dir;
}
function gitEnv() {
  return { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', HOME: path.join(work(), 'home'), GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
}
function git(dir, args, input) {
  const r = cp.spawnSync('git', ['-C', dir, '-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8', input, env: gitEnv() });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}
function put(dir, files) {
  for (const [rel, text] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  }
}
let repoN = 0;
function repo(files) {
  repoN += 1;
  const dir = mkWork(`repo${repoN}`);
  git(dir, ['init', '-q', '-b', 'main']);
  put(dir, files);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'c1']);
  return { dir, sha: git(dir, ['rev-parse', 'HEAD']).trim() };
}
function commit(dir, files, msg) {
  put(dir, files);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', msg || 'c']);
  return git(dir, ['rev-parse', 'HEAD']).trim();
}
const BAD_SH = `#!/usr/bin/env bash\n${payload('rm-rf-var')}\n`;
const GOOD_SH = '#!/usr/bin/env bash\na1_fx_rm_tree "$T"\n';

// ---------- DS-C: the 039 corpus as the labelled oracle ----------
function corpusSections() {
  const sections = [];
  let cur = null;
  for (const line of fs.readFileSync(CORPUS, 'utf8').split('\n')) {
    if (line === '' || line.startsWith('##')) continue;
    if (line.startsWith('@')) { cur = { name: line.slice(1), cases: [] }; sections.push(cur); continue; }
    const [kind, rule, ...rest] = line.split('\t');
    cur.cases.push({ kind, rule, text: rest.join('\t') });
  }
  return sections;
}
function corpusVerdicts() {
  const out = [];
  for (const sec of corpusSections()) {
    const res = S().scanText(sec.name === 'cjs' ? 't/x.cjs' : 't/x.sh', sec.cases.map((c) => c.text).join('\n') + '\n');
    sec.cases.forEach((c, i) => {
      const got = rules(res.filter((f) => f.line === i + 1));
      // the gate calls a recursive rm with the variable `dir` in a js call rm-rf-var, where the 039 lint says rm-rf-literal
      const variableCall = sec.name === 'cjs' && c.kind === 'B' && c.rule === 'rm-rf-literal' && /\bdir\b/.test(c.text);
      const want = variableCall ? ['rm-rf-var'] : (c.kind === 'B' && FIVE.includes(c.rule) ? [c.rule] : []);
      out.push({ sec: sec.name, n: i + 1, text: c.text, want, got, rule: want[0] || 'clean' });
    });
  }
  return out;
}
let verdictsMemo = null;
const verdicts = () => { if (!verdictsMemo) verdictsMemo = corpusVerdicts(); return verdictsMemo; };
for (const rule of FIVE.concat(['clean'])) {
  check(`DS-C ${rule}`, () => {
    const rows = verdicts().filter((v) => v.rule === rule);
    const bad = rows.filter((v) => JSON.stringify(v.want) !== JSON.stringify(v.got));
    console.log(`INFO  DS-C ${rule}: ${rows.length - bad.length} agree, ${bad.length} disagree of ${rows.length}`);
    return bad.length === 0 && rows.length > 0 ? undefined : bad.slice(0, 3).map((v) => `${v.sec}:${v.n} want ${JSON.stringify(v.want)} got ${JSON.stringify(v.got)} [${v.text}]`).join(' | ') || 'no corpus rows';
  });
}

// ---------- DS-U: classes outside the corpus ----------
check('DS-U1 python tree-removal calls are findings, a bare reference is not', () => {
  const t = 'tests/x.py';
  return eq([rules(S().scanText(t, payload(RT) + '\n')), rules(S().scanText(t, 'safeio.' + RT + '(p)\n')), S().scanText(t, 'self.addCleanup(shutil.' + RT + ', p)\n').length, S().scanText(t, '# ' + payload(RT) + '\n').length],
    [[RT], [RT], 0, 0]);
});
check('DS-U2 the sync-removal name in a JS string or an array of names is not a finding, the call is', () => {
  const t = 'tests/x.cjs';
  const strings = ['const names = ["' + RS + '", "x"];\n', 'const label = "' + payload('rmsync') + '";\n', "const s = '" + payload('rmsync') + "';\n", '// ' + payload('rmsync') + '\n'];
  return eq([strings.map((s) => S().scanText(t, s).length), rules(S().scanText(t, payload('rmsync') + '\n'))], [[0, 0, 0, 0], ['rmsync']]);
});
check('DS-U3 comment lines, git rm and a here-doc body follow the 039 verdict', () => {
  const t = 't/x.sh';
  const comment = S().scanText(t, '# ' + payload('rm-rf-var') + '\n  # indented: ' + payload('mktemp-d') + '\n').length;
  const gitrm = S().scanText(t, 'git ' + RM + ' -rq "$x"\ngit -C "$d" ' + RM + ' -r x\n').length;
  const heredoc = S().scanText(t, "cat > f <<'EOF'\n  " + payload('rm-rf-var') + '\nEOF\n');
  return eq([comment, gitrm, heredoc.map((f) => [f.line, f.rule])], [0, 0, [[2, 'rm-rf-var']]]);
});
check('DS-U3b a marker never clears one of the five classes on a code line (no PR-authored opt-out)', () => {
  const t = 't/x.sh';
  const lines = [payload('rm-rf-var') + ' # a1-fx-lint: allow reason', payload('mktemp-d') + ' # a1-fx-lint: allow-data reason', payload('find-delete') + ' # a1-fx-lint: allow reason'];
  return eq(lines.map((l) => rules(S().scanText(t, l + '\n'))), [['rm-rf-var'], ['mktemp-d'], ['find-delete']]);
});
check('DS-U3c allow-data is honoured only as the 039 lint does: a standalone comment before a single-quoted data string', () => {
  const t = 't/x.sh';
  const data = S().scanText(t, '# a1-fx-lint: allow-data payload text\necho ' + "'" + MK + " -d'\n").length;
  const code = S().scanText(t, '# a1-fx-lint: allow-data payload text\n' + payload('mktemp-d') + '\n').length;
  return eq([data, code], [0, 1]);
});
check('DS-U4 guard helpers as the command word are not findings', () => {
  const t = 't/x.sh';
  const text = ['a1_fx_rm_tree "$x"', 'a1_fx_rm_tree "$W/sub" || true', 't_mkdtemp d', 'd=$(t_mkdtemp)', 't_rm_tree "$d"', 'mk_workdir W label', 'mk_tmpfile F label'].join('\n') + '\n';
  return eq(S().scanText(t, text), []);
});
check('DS-U5 guard files exempt at their anchored paths only', () => {
  const text = payload('rm-rf-var') + '\n' + payload('mktemp-d') + '\n';
  const js = payload('rmsync') + '\n';
  const exempt = [S().scanText('_test-fixtures/lib/tmp.sh', text).length, S().scanText('testlib/safe-tmp.sh', text).length, S().scanText('_test-fixtures/lib/safe-tmp.cjs', js).length];
  const hit = [S().scanText('tests/tmp.sh', text).length, S().scanText('x/_test-fixtures/lib/tmp.sh', text).length, S().scanText('_test-fixtures/other/tmp.sh', text).length, S().scanText('tests/safe-tmp.cjs', js).length];
  return eq([exempt, hit.map((n) => n > 0)], [[0, 0, 0], [true, true, true, true]]);
});
check('DS-U6 file selection: folder at depth, extension filter, *.test.*, bin/ only when named by the base set', () => {
  const sel = (p, bins) => S().isTestPath(p, new Set(bins || []));
  return eq([sel('skills/a/tests/x.sh'), sel('tests/stub'), sel('src/x.test.js'), sel('src/x.sh'), sel('_test-fixtures/a/run.sh'), sel('testlib/x.py'), sel('a/__tests__/b.mjs'), sel('a/test/b.bash'), sel('tests/x.txt'), sel('node_modules/p/tests/x.sh'), sel('tests/.git/x.sh'), sel('bin/run.sh'), sel('bin/run.sh', ['bin/run.sh']), sel('x/bin/run.sh', ['bin/run.sh']), sel('bin/other.sh', ['bin/run.sh'])],
    [true, false, true, false, true, true, true, true, false, false, false, false, true, false, false]);
});
check('DS-U7 binPathsOf takes bin/ argv elements of the given command set only', () => {
  const set = S().binPathsOf([{ argv: ['bash', 'bin/run.sh'] }, { argv: ['./bin/two.sh', 'x'] }, { argv: ['node', 'src/a.cjs', '../bin/no.sh'] }]);
  return eq(Array.from(set).sort(), ['bin/run.sh', 'bin/two.sh']);
});

// ---------- DS-F: fail closed ----------
function scanRepo(files, tweak, env) {
  const r = repo(files);
  const sha = tweak ? tweak(r) || r.sha : r.sha;
  return S().scanGitTree(r.dir, sha, [], { env: env || {} });
}
const one = (res) => res.unscannable.map((u) => `${u.path}|${u.cause.split(/[ :(]/)[0]}`);
check('DS-F1 a symlink entry in the filtered set is unscannable (no real symlink on disk)', () => {
  const res = scanRepo({ 'tests/a.sh': GOOD_SH }, (r) => {
    const blob = git(r.dir, ['hash-object', '-w', '--stdin'], 'a.sh').trim();
    git(r.dir, ['update-index', '--add', '--cacheinfo', `120000,${blob},tests/link.sh`]);
    git(r.dir, ['commit', '-q', '-m', 'link']);
    return git(r.dir, ['rev-parse', 'HEAD']).trim();
  });
  return eq([res.unscannable.map((u) => u.path), res.scanned + res.unscannable.length === res.filtered, res.filtered], [['tests/link.sh'], true, 2]);
});
check('DS-F1b a symlink in the live tree is unscannable', () => {
  const r = repo({ 'tests/a.sh': GOOD_SH });
  fs.symlinkSync('a.sh', path.join(r.dir, 'tests', 'live.sh'));
  const res = S().scanLiveTree(r.dir, [], { env: {} });
  return eq([res.unscannable.map((u) => u.path), res.findings.length], [['tests/live.sh'], 0]);
});
check('DS-F2 a blob over 1 MiB is unscannable, one of exactly 1 MiB is read', () => {
  // many short comment lines: one long line would be refused by the line bound, so the size check could not be told apart
  const line = '#' + 'x'.repeat(62) + '\n';
  const edge = line.repeat(MIB / line.length);
  const res = scanRepo({ 'tests/big.sh': edge + '\n', 'tests/edge.sh': edge });
  return eq([res.unscannable.map((u) => u.path), res.scanned, res.filtered], [['tests/big.sh'], 1, 2]);
});
check('DS-F3 invalid UTF-8 is unscannable', () => {
  const res = scanRepo({ 'tests/ok.sh': GOOD_SH, 'tests/bin.sh': Buffer.from([0x23, 0xff, 0xfe, 0x0a]) });
  return eq([res.unscannable.map((u) => u.path), res.scanned], [['tests/bin.sh'], 1]);
});
check('DS-F4 the fault seam fails exactly the named path and only refuses', () => {
  const files = { 'tests/x.sh': GOOD_SH, 'tests/y.sh': GOOD_SH };
  const res = scanRepo(files, null, { A1_DESTRUCTIVE_SCAN_FAULT: 'tests/x.sh' });
  return eq([res.unscannable.map((u) => u.path), res.scanned, res.filtered], [['tests/x.sh'], 1, 2]);
});
check('DS-F5 a git read failure is unscannable, never a silent empty result', () => {
  const r = repo({ 'tests/a.sh': GOOD_SH });
  const res = S().scanGitTree(r.dir, '0'.repeat(40), [], { env: {} });
  return eq([res.unscannable.length > 0, res.findings.length], [true, 0]);
});
check('DS-F6 an exception inside the scanner is unscannable (scanText throws)', () => {
  const res = S().scanGitTree(repo({ 'tests/a.sh': GOOD_SH }).dir, 'HEAD', [], { env: {}, scanText: () => { throw new Error('boom'); } });
  return eq([res.unscannable.map((u) => u.path), /boom/.test((res.unscannable[0] || {}).cause || '')], [['tests/a.sh'], true]);
});

// ---------- DS-X: nothing is executed, written or deleted ----------
function listing(dir) {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else out.push(path.relative(dir, p));
    }
  })(dir);
  return out.sort();
}
check('DS-X scanning executes nothing, writes nothing, spawns only git, and the modules hold no network module', () => {
  const marker = path.join(mkWork('marker'), 'MARK');
  const text = `#!/usr/bin/env bash\ntouch "${marker}"\n${payload('rm-rf-var')}\n${payload('mktemp-d')}\n`;
  const r = repo({ 'tests/a.sh': text, 'tests/b.cjs': `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x');\n${payload('rmsync')}\n`, 'tests/c.py': `open(${JSON.stringify(marker)}, 'w')\n${payload(RT)}\n` });
  const shim = mkWork('shim');
  const log = path.join(shim, 'calls.log');
  for (const name of ['bash', 'sh', 'node', 'python3']) {
    fs.writeFileSync(path.join(shim, name), `#!/bin/sh\necho ${name} >> "${log}"\nexit 0\n`, { mode: 0o755 });
  }
  const before = [git(r.dir, ['status', '--porcelain']), listing(r.dir)];
  const oldPath = process.env.PATH;
  let res;
  let live;
  try {
    process.env.PATH = `${shim}:${oldPath}`;
    res = S().scanGitTree(r.dir, r.sha, [], { env: {} });
    live = S().scanLiveTree(r.dir, [], { env: {} });
  } finally { process.env.PATH = oldPath; }
  const after = [git(r.dir, ['status', '--porcelain']), listing(r.dir)];
  const src = ['destructive-scan.cjs', 'destructive-text.cjs', 'destructive-calls.cjs', 'verify-destructive.cjs'].map((f) => fs.readFileSync(path.join(SHARED, 'lib', f), 'utf8')).join('\n');
  const net = /require\(\s*['"](node:)?(https?|net|dgram|tls|dns)['"]\s*\)|\bfetch\s*\(|XMLHttpRequest/.test(src);
  return eq([fs.existsSync(marker), fs.existsSync(log), eq(before, after), res.findings.length, live.findings.length, net], [false, false, undefined, 4, 4, false]);
});

// ---------- DG-U: the gate ----------
const bareCmd = (id) => ({ id: id || 'u', argv: ['bash', 'tests/run.sh'] });
const wrappedCmd = () => ({ ...bareCmd('w'), wrapper: { argv: ['sandbox', '--'] } });
const hulledCmd = () => ({ ...bareCmd('h'), hull: { bin: 'hull' } });
const EMPTY = { scanned: 0, filtered: 0, findings: [], unscannable: [] };
function spies(gitRes, liveRes) {
  const calls = { git: [], live: [] };
  return {
    calls,
    deps: {
      scanGitTree: (project, sha, bins) => { calls.git.push({ project, sha, bins }); return gitRes || EMPTY; },
      scanLiveTree: (project, bins) => { calls.live.push({ project, bins }); return liveRes || EMPTY; },
    },
  };
}
const planOf = (base, head, extra) => ({ project: '/p', baseSha: 'b'.repeat(40), head: 'h'.repeat(40), live: false, baseCommands: base, headCommands: head, ...(extra || {}) });
const SEL = { compareBase: true, bootstrap: false };
const gate = (plan, sel, env, deps) => G().destructiveGate(plan, sel || SEL, env || {}, deps);

check('DG-U1 every command wrapped: inactive, the reader is never called', () => {
  const s = spies();
  const r = gate(planOf([wrappedCmd()], [wrappedCmd()]), SEL, {}, s.deps);
  return eq([r.active, r.refuse, s.calls.git.length + s.calls.live.length], [false, false, 0]);
});
check('DG-U2 every command hulled: inactive, the reader is never called', () => {
  const s = spies();
  const r = gate(planOf([hulledCmd()], [hulledCmd()]), SEL, {}, s.deps);
  return eq([r.active, r.refuse, s.calls.git.length + s.calls.live.length], [false, false, 0]);
});
check('DG-U3 A1_OUTER_SANDBOX=1 in the env: inactive, the reader is never called', () => {
  const s = spies();
  const r = gate(planOf([bareCmd()], [bareCmd()]), SEL, { A1_OUTER_SANDBOX: '1' }, s.deps);
  return eq([r.active, r.refuse, s.calls.git.length + s.calls.live.length], [false, false, 0]);
});
check('DG-U4 one bare command among wrapped ones: active and both sides are scanned', () => {
  const s = spies();
  const r = gate(planOf([wrappedCmd(), bareCmd()], [wrappedCmd()]), SEL, {}, s.deps);
  return eq([r.active, s.calls.git.map((c) => c.sha.slice(0, 1))], [true, ['b', 'h']]);
});
check('DG-U5 only a base command is bare: active', () => {
  const s = spies();
  const r = gate(planOf([bareCmd()], [wrappedCmd()]), SEL, {}, s.deps);
  return eq([r.active, s.calls.git.length], [true, 2]);
});
check('DG-U6 only a head command is bare: active', () => {
  const s = spies();
  const r = gate(planOf([wrappedCmd()], [bareCmd()]), SEL, {}, s.deps);
  return eq([r.active, s.calls.git.length], [true, 2]);
});
check('DG-U6b findings in a bare run refuse with the reason, side and entry', () => {
  const s = spies({ scanned: 1, filtered: 1, findings: [{ path: 'tests/a.sh', line: 3, rule: 'rm-rf-var' }], unscannable: [] });
  const r = gate(planOf([bareCmd()], [bareCmd()]), SEL, {}, s.deps);
  return eq([r.refuse, r.reason, r.message.includes('side base: tests/a.sh:3:rm-rf-var'), r.message.includes('side head: tests/a.sh:3:rm-rf-var')], [true, 'destructive_tests_bare', true, true]);
});
check('DG-U6c an unscannable entry alone refuses and names the path and the cause', () => {
  const s = spies({ scanned: 0, filtered: 1, findings: [], unscannable: [{ path: 'tests/l.sh', cause: 'symlink' }] });
  const r = gate(planOf([bareCmd()], [bareCmd()]), SEL, {}, s.deps);
  return eq([r.refuse, r.message.includes('tests/l.sh'), r.message.includes('symlink'), / 0 finding\(s\), 2 unscannable;/.test(r.message)], [true, true, true, true]);
});
check('DG-U6d a reader that throws refuses (fail closed)', () => {
  const r = gate(planOf([bareCmd()], [bareCmd()]), SEL, {}, { scanGitTree: () => { throw new Error('reader down'); }, scanLiveTree: () => EMPTY });
  return eq([r.refuse, /reader down/.test(r.message)], [true, true]);
});
check('DG-U7 bootstrap: the base side is not scanned even when its tree is unguarded; the head side is judged by its own scan', () => {
  const r = repo({ 'tests/a.sh': BAD_SH });
  const head = commit(r.dir, { 'tests/a.sh': GOOD_SH }, 'guarded');
  const res = gate({ project: r.dir, baseSha: r.sha, head, live: false, baseCommands: [bareCmd()], headCommands: [bareCmd()] }, { compareBase: true, bootstrap: true }, {});
  return eq([res.active, res.refuse, res.base.scanned, res.base.why, res.head.scanned, res.head.findings.length], [true, false, false, 'bootstrap', true, 0]);
});
check('DG-U7b without bootstrap the same unguarded base refuses with side base', () => {
  const r = repo({ 'tests/a.sh': BAD_SH });
  const head = commit(r.dir, { 'tests/a.sh': GOOD_SH }, 'guarded');
  const res = gate({ project: r.dir, baseSha: r.sha, head, live: false, baseCommands: [bareCmd()], headCommands: [bareCmd()] }, SEL, {});
  return eq([res.refuse, res.message.includes('side base: tests/a.sh:2:rm-rf-var'), res.message.includes('side head')], [true, true, false]);
});
check('DG-U8 a repo without test files: active, no refusal, zero findings', () => {
  const r = repo({ 'src/a.js': 'module.exports = 1;\n' });
  const res = gate({ project: r.dir, baseSha: r.sha, head: r.sha, live: false, baseCommands: [bareCmd()], headCommands: [bareCmd()] }, SEL, {});
  return eq([res.active, res.refuse, res.base.findings.length + res.head.findings.length, res.base.unscannable.length + res.head.unscannable.length], [true, false, 0, 0]);
});
check('DG-U9 live tree without --base: an untracked unguarded file under tests/ is found, HEAD is not what counts', () => {
  const r = repo({ 'tests/a.sh': GOOD_SH });
  put(r.dir, { 'tests/b.sh': BAD_SH });
  const res = gate({ project: r.dir, baseSha: null, head: r.sha, live: true, baseCommands: [], headCommands: [bareCmd()] }, { compareBase: false, bootstrap: false }, {});
  return eq([res.refuse, res.base.scanned, res.head.findings.map((f) => `${f.path}:${f.line}:${f.rule}`)], [true, false, ['tests/b.sh:2:rm-rf-var']]);
});
check('DG-U9b live tree: HEAD unguarded but the live file fixed finds nothing; an ignored file is not scanned', () => {
  const r = repo({ 'tests/a.sh': BAD_SH, '.gitignore': 'tests/ign.sh\n' });
  put(r.dir, { 'tests/a.sh': GOOD_SH, 'tests/ign.sh': BAD_SH });
  const res = gate({ project: r.dir, baseSha: null, head: r.sha, live: true, baseCommands: [], headCommands: [bareCmd()] }, { compareBase: false, bootstrap: false }, {});
  return eq([res.refuse, res.head.findings.length], [false, 0]);
});
check('DG-U10 monorepo subproject: paths are relative to the project dir, a sibling project is not reported', () => {
  const r = repo({ 'pkg/a/tests/x.sh': BAD_SH, 'pkg/b/tests/y.sh': BAD_SH });
  const res = gate({ project: path.join(r.dir, 'pkg', 'a'), baseSha: r.sha, head: r.sha, live: false, baseCommands: [bareCmd()], headCommands: [bareCmd()] }, SEL, {});
  return eq([res.head.findings.map((f) => `${f.path}:${f.line}:${f.rule}`), res.base.findings.length], [['tests/x.sh:2:rm-rf-var'], 1]);
});
check('DG-U11 a bin/ script counts only when the BASE command set names it', () => {
  const r = repo({ 'bin/run.sh': BAD_SH, 'bin/other.sh': BAD_SH });
  const base = [{ id: 'u', argv: ['bash', 'bin/run.sh'] }];
  const head = [{ id: 'u', argv: ['bash', 'bin/other.sh'] }];
  const res = gate({ project: r.dir, baseSha: r.sha, head: r.sha, live: false, baseCommands: base, headCommands: head }, SEL, {});
  return eq(res.head.findings.map((f) => f.path), ['bin/run.sh']);
});
check('DG-U12 the fault seam through the gate refuses with the path and cause', () => {
  const r = repo({ 'tests/x.sh': GOOD_SH });
  const res = gate({ project: r.dir, baseSha: r.sha, head: r.sha, live: false, baseCommands: [bareCmd()], headCommands: [bareCmd()] }, SEL, { A1_DESTRUCTIVE_SCAN_FAULT: 'tests/x.sh' });
  return eq([res.refuse, res.message.includes('tests/x.sh')], [true, true]);
});

// ---------- DG-M: refusal message shape (PD-7) ----------
function manyFindings(n, prefix) {
  return Array.from({ length: n }, (_, i) => ({ path: `${prefix}/f${i}.sh`, line: i + 1, rule: 'rm-rf-var' }));
}
check('DG-M1 base first, at most 20 entries over both sides, (+N more), total, the exact hull hint', () => {
  const calls = [];
  const deps = { scanGitTree: (p, sha) => { calls.push(sha); return { scanned: 1, filtered: 1, findings: manyFindings(sha[0] === 'b' ? 15 : 10, sha[0] === 'b' ? 'tests/b' : 'tests/h'), unscannable: [] }; }, scanLiveTree: () => EMPTY };
  const r = gate(planOf([bareCmd()], [bareCmd()]), SEL, {}, deps);
  const m = r.message;
  const entries = (m.match(/tests\/[bh]\/f\d+\.sh:\d+:rm-rf-var/g) || []).length;
  return eq([m.startsWith('destructive_tests_bare: '), m.indexOf('side base:') < m.indexOf('side head:'), entries, m.includes('(+5 more)'), m.includes('25 finding(s), 0 unscannable'), m.endsWith(HINT), m.includes('side head: tests/h/f0.sh:1:rm-rf-var, tests/h/f1.sh:2:rm-rf-var')],
    [true, true, 20, true, true, true, true]);
});
check('DG-M2 control characters are sanitized and an entry is cut to 200 characters', () => {
  const longPath = 'tests/' + 'a'.repeat(300) + '.sh';
  const s = spies({ scanned: 1, filtered: 1, findings: [{ path: 'tests/a\u0001b\nc.sh', line: 1, rule: 'rm-rf-var' }, { path: longPath, line: 2, rule: 'rm-rf-var' }], unscannable: [] });
  const m = gate(planOf([bareCmd()], [wrappedCmd()]), SEL, {}, s.deps).message;
  const ctl = /[\u0000-\u0008\u000b-\u001f\u007f]/.test(m.replace(/\n/g, ''));
  const longEntry = m.split(/, |; /).find((e) => e.includes('aaaa')) || '';
  return eq([m.includes('tests/a?b?c.sh:1:rm-rf-var'), ctl, m.includes('\n'), longEntry.length > 100 && longEntry.length <= 200], [true, false, false, true]);
});

// ---------- DS-U8..DS-U10: shapes of the fix round ----------
const ruleList = (file, line) => rules(S().scanText(file, line + '\n'));
const RMQ = "'" + RM + "'";
const RMC = RM + ' -rf ';
check('DS-U8 a recursive rm with a variable target in a js argument list or command string', () => {
  const lines = [
    'spawnSync(' + RMQ + ", ['-rf', dir]);",
    'execFileSync(' + RMQ + ", ['-rf', path.join(dir, 'x')]);",
    "execSync('" + RMC + "' + dir);",
    'execSync(\'' + RMC + '"\' + dir + \'"\');',
    'spawnSync(' + RMQ + ", ['-rf', ...dirs]);",
    "execSync('" + RMC + "'.concat(d));",
  ];
  return eq(lines.map((l) => ruleList('tests/x.cjs', l)), lines.map(() => ['rm-rf-var']));
});
check('DS-U8b python argument lists and built command strings', () => {
  const q = '"' + RM + '"';
  const lines = ['subprocess.run([' + q + ', "-rf", d])', 'subprocess.check_call((' + q + ', "-rf", d))', 'os.system("' + RMC + '" + d)', "os.system(f'" + RMC + "{p}')", 'os.system("' + RMC + '%s" % d)', 'os.system("' + RMC + '{}".format(d))'];
  return eq(lines.map((l) => ruleList('tests/x.py', l)), lines.map(() => ['rm-rf-var']));
});
check('DS-U8c a constant target, git rm and a removal without recursion stay clean', () => {
  const js = ['spawnSync(' + RMQ + ", ['-rf', '/tmp/x'], { stdio: 'inherit' });", "execSync('" + RMC + "' + '/tmp/x');", "execSync('git " + RM + " -r ' + f);", "spawnSync('git', [" + RMQ + ", '-r', f]);", 'spawnSync(' + RMQ + ", ['-f', file]);"];
  const py = ['subprocess.run(["' + RM + '", "-rf", "/tmp/x"])', 'os.system("' + RMC + '/tmp/x")'];
  return eq([js.map((l) => ruleList('tests/x.cjs', l).length), py.map((l) => ruleList('tests/x.py', l).length)], [js.map(() => 0), py.map(() => 0)]);
});
check('DS-U9 the one exempt python line: one tree-removal call whose whole first argument is tmpguard.inside(...)', () => {
  const call = 'shutil.' + RT + '(';
  const ok = [call + 'tmpguard.inside(p))', '    ' + call + 'tmpguard.inside(os.path.join(a, b)), ignore_errors=True)'];
  const bad = [call + 'tmpguard.inside(a)); ' + call + 'b)', call + 'p) if tmpguard.inside(p) else 0', call + 'str(tmpguard.inside(p)))', call + 'tmpguard.inside(p).parent)', call + 'p)  # ' + call + 'tmpguard.inside(p))'];
  return eq([ok.map((l) => ruleList('tests/x.py', l)), bad.map((l) => ruleList('tests/x.py', l))], [ok.map(() => []), bad.map(() => [RT])]);
});
check('DS-U10 js: code behind a block comment, a computed fs member and a multi-line fs import are seen', () => {
  const t = 'tests/x.cjs';
  const imported = ['import {', '  ' + RM + ',', "} from 'fs/promises';", 'await ' + RM + '(d);'].join('\n');
  const member = "fs['" + RS + "'](d);";
  return eq([ruleList(t, '/* cleanup */ ' + payload('rmsync')), ruleList(t, member), ruleList(t, 'const s = "' + member + '";'), S().scanText(t, imported + '\n').map((f) => f.line), ruleList(t, '/* a */ /* b */'), ruleList(t, ' * ' + payload('rmsync'))],
    [['rmsync'], ['rmsync'], [], [3, 4], [], []]);
});

// ---------- DS-U11, DS-U12: argument lists over several lines ----------
const spread = (file, lines) => S().scanText(file, lines.join('\n') + '\n').map((f) => [f.line, f.rule]);
check('DS-U11 js argument list over several lines: a variable target is found at the line of the command name', () => {
  const cases = [
    ['execFileSync(' + RMQ + ', [', "  '-rf',", '  dir,', ']);'],
    ['spawnSync(', '  ' + RMQ + ',', "  ['-rf', // force", '    path.join(dir, name)],', ');'],
    ['const argv = [', '  ' + RMQ + ',', "  '-r', /* recursive */", '  ...dirs,', '];'],
  ];
  return eq(cases.map((c) => spread('tests/x.cjs', c)), [[[1, 'rm-rf-var']], [[2, 'rm-rf-var']], [[2, 'rm-rf-var']]]);
});
check('DS-U11b js over several lines with a constant target, git rm and a bound of 16 lines stay clean', () => {
  const cases = [
    ['execFileSync(' + RMQ + ', [', "  '-rf',", "  '/tmp/x', // constant", '], { cwd: dir });'],
    ["spawnSync('git', [", '  ' + RMQ + ", '-r', file,", ']);'],
    ['execFileSync(' + RMQ + ', [', "  '-rf',", "  '/tmp/x',", ']);', 'use(dir);'],
    ['execFileSync(' + RMQ + ', [', "  '-rf',", ...Array.from({ length: 30 }, () => "  '/tmp/x',"), '  dir,', ']);'],
  ];
  return eq(cases.map((c) => spread('tests/x.cjs', c)), cases.map(() => []));
});
check('DS-U12 python argument list over several lines, variable and constant target', () => {
  const q = '"' + RM + '"';
  const list = (target) => ['subprocess.run([', '    ' + q + ',', '    "-rf",  # force', '    ' + target + ',', '], check=True)'];
  return eq([spread('tests/x.py', list('d')), spread('tests/x.py', list('"/tmp/x"'))], [[[2, 'rm-rf-var']], []]);
});

// ---------- DS-F7..DS-F11: symlinks, encodings, run time ----------
/** A repo with symlink entries in the index only (no real link on disk). */
function linkRepo(links, files) {
  const r = repo({ 'src/a.js': 'module.exports = 1;\n', ...(files || {}) });
  for (const [rel, target] of Object.entries(links)) {
    const blob = git(r.dir, ['hash-object', '-w', '--stdin'], target).trim();
    git(r.dir, ['update-index', '--add', '--cacheinfo', `120000,${blob},${rel}`]);
  }
  git(r.dir, ['commit', '-q', '-m', 'links']);
  return { dir: r.dir, sha: git(r.dir, ['rev-parse', 'HEAD']).trim() };
}
const unscannedPaths = (res) => res.unscannable.map((u) => u.path).sort();
check('DS-F7 git tree: a link as test folder, below one or before an executed path is unscannable, a link elsewhere is nothing', () => {
  const r = linkRepo({ tests: 't', 'pkg/test/lib': '../../t', tools: 'x', 'docs/link': 'y' });
  const res = S().scanGitTree(r.dir, r.sha, [], { env: {}, execPaths: new Set(['tools/run.sh']) });
  return eq(unscannedPaths(res), ['pkg/test/lib', 'tests', 'tools']);
});
check('DS-F7b live tree: the same for a directory link that stands for a test folder', () => {
  const r = repo({ 't/run.sh': BAD_SH });
  fs.symlinkSync('t', path.join(r.dir, 'tests'));
  fs.symlinkSync('t', path.join(r.dir, 'docs'));
  return eq(unscannedPaths(S().scanLiveTree(r.dir, [], { env: {} })), ['tests']);
});
check('DS-F8 a NUL byte and a CR without LF are unscannable, CRLF is read', () => {
  const res = scanRepo({ 'tests/nul.sh': 'a\0b\n', 'tests/cr.js': '// x\rfoo();\n', 'tests/crlf.sh': 'true\r\n' });
  return eq([unscannedPaths(res), res.scanned], [['tests/cr.js', 'tests/nul.sh'], 1]);
});
check('DS-F9 a logical line over the bound is unscannable, also when it is built from continuation lines', () => {
  const res = scanRepo({ 'tests/long.js': 'x'.repeat(300 * 1024) + '\n', 'tests/cont.sh': ('a'.repeat(1023) + '\\\n').repeat(300) });
  return eq([unscannedPaths(res), res.unscannable.every((u) => /line longer than/.test(u.cause))], [['tests/cont.sh', 'tests/long.js'], true]);
});
check('DS-F10 200 KB in the shapes with quadratic or worse run time are scanned within 20 s', () => {
  // in a child with a time limit, so a slow matcher is a FAIL here and never a hanging suite
  const child = "const s = require(process.argv[1]); const r = 'r' + 'm'; const q = \"'\";"
    + "s.scanText('tests/a.js', '{ '.repeat(50000) + (' ' + r + ' ').repeat(25000) + '\\n');"
    + "s.scanText('tests/a.sh', (r + ' ').repeat(65000) + '\\n');"
    + "s.scanText('tests/a.sh', ' '.repeat(200000) + 'x\\n');"
    + "s.scanText('tests/a.js', (q + r + q + ',').repeat(40000) + '\\n');"
    + "s.scanText('tests/a.js', q + 'git' + q + ',' + ' '.repeat(240000) + 'x\\n');";
  const res = cp.spawnSync(process.execPath, ['-e', child, path.join(SHARED, 'lib', 'destructive-scan.cjs')], { timeout: 20000, encoding: 'utf8' });
  return eq([res.status, res.signal], [0, null]);
});
check('DS-F11 a passed deadline is unscannable, never a pass', () => {
  const r = repo({ 'tests/a.sh': GOOD_SH, 'tests/b.sh': GOOD_SH });
  let t = 0;
  const res = S().scanGitTree(r.dir, r.sha, [], { env: {}, now: () => { t += 40000; return t; } });
  return eq([res.unscannable.length > 0, res.unscannable.every((u) => /deadline/.test(u.cause)), res.scanned < 2], [true, true, true]);
});

// ---------- DS-U13..DS-U15, DS-F12: git's own rm, split and joined command strings, names that are not UTF-8 ----------
const GQ = "'git'";
const list = "['-rf', d]";
const hits = (file, cases) => cases.map((c) => spread(file, c).map((f) => f[0]));
check('DS-U13 the git exemption ends with a comment, a blank line or a nested call', () => {
  const next = 'spawnSync(' + RMQ + ', ' + list + ');';
  const cases = [
    ['// run with ' + GQ + ',', next],
    ['use(); // ' + GQ + ',', next],
    ['const a = [' + GQ + ',', '', next],
    ['const a = [' + GQ + ',', next],
    ['run(' + GQ + ", 'x', () => spawnSync(" + RMQ + ', ' + list + '));'],
    ['const a = [' + GQ + ',', '', '  ' + RMQ + ", '-r', f];"], // only the blank line ends it: DS-U13b holds the same list without one
  ];
  return eq(hits('tests/x.cjs', cases), [[2], [2], [3], [2], [1], [3]]);
});
check('DS-U13b the argument list of git stays clean, also over lines and behind a nested call', () => {
  const cases = [
    ['spawnSync(' + GQ + ', [', '  // why', '  ' + RMQ + ", '-r', file,", ']);'],
    ['spawnSync(' + GQ + ", ['-C', join(a, b), " + RMQ + ", '-r', f]);"],
    ['const a = [' + GQ + ',', '  ' + RMQ + ", '-r', f];"],
    ['spawnSync(' + GQ + ',', '  [' + RMQ + ", '-r', f]);"],
  ];
  return eq(hits('tests/x.cjs', cases), cases.map(() => []));
});
check('DS-U16 below a git hand-over only the first argument of git is skipped, over lines too', () => {
  const rest = ['  ' + "['-r', d]));"];
  const bad = [
    ['run(' + GQ + ',', 'spawnSync(' + RMQ + ',', ...rest],
    // a constant target on the line of the literal keeps the shell-token rule quiet: only the nesting rule finds these two
    ['run(' + GQ + ', [', '  [' + RMQ + ", '-r', 'x',", '  d]]);'],
    ['const a = [' + GQ + ',', "  '-C', base, " + RMQ + ", '-r', 'x',", '  d];'],
  ];
  const py = [['run(' + GQ + ',', '    subprocess.call([' + RMQ + ", '-r',", '    d]))']];
  const clean = [
    ['const a = [' + GQ + ',', '  ' + RMQ + ", '-r', f,", '  g];'],
    ['spawnSync(' + GQ + ',', '  [' + RMQ + ", '-r', f,", '  g]);'],
    ['spawnSync(' + GQ + ', [', '  ' + RMQ + ", '-r', f,", '  g]);'],
  ];
  return eq([hits('tests/x.cjs', bad), hits('tests/x.py', py), hits('tests/x.cjs', clean)], [[[2], [2], [2]], [[2]], [[], [], []]]);
});
check('DS-U14 a command string that goes on over the next lines is judged whole', () => {
  const js = [
    ["execSync('" + RMC + "' +", '  dir);'],
    ["execSync('" + RMC + "'", '  + dir);'],
    ['execSync(', "  '" + RMC + "' + // all of it", '', '  dir);'],
    ["execSync('" + RMC + "'", '  .concat(d));'],
  ];
  const py = [["os.system('" + RMC + "%s'", '          % d)'], ["os.system('" + RMC + "%s' %", '          d)']];
  const clean = [["execSync('" + RMC + "' +", "  '/tmp/x');", 'use(a + b);'], ["execSync('" + RMC + "/tmp/x');", 'const n = a +', '  b;']];
  return eq([hits('tests/x.cjs', js), hits('tests/x.py', py), hits('tests/x.cjs', clean)], [[[1], [1], [2], [1]], [[1], [1]], [[], []]]);
});
const RMS = RM + ' -rf';
check('DS-U15 a later command name on the line, a joined list and a triple-quoted f-string are seen', () => {
  const js = [['x(' + RMQ + ", 'a'); spawnSync(" + RMQ + ', [', "  '-rf',", '  dir,', ']);'], ["execSync(['" + RMS + "', dir].join(' '));"]];
  const py = [["os.system(' '.join(['" + RMS + "', d]))"], ['os.system(f"""' + RMC + '{d}""")'], ["os.system(f'''" + RMC + "{d}''')"]];
  const cleanJs = [["execSync(['" + RMS + "', '/tmp/x'].join(' '));"], ["const l = ['" + RMS + "', dir];"]];
  const cleanPy = [['os.system("""' + RMC + '/tmp/x""")']];
  return eq([hits('tests/x.cjs', js), hits('tests/x.py', py), hits('tests/x.cjs', cleanJs), hits('tests/x.py', cleanPy)], [[[1], [1]], [[1], [1], [1]], [[], []], [[]]]);
});
check('DS-F12 live tree: a test file or folder with a name that is not UTF-8 is unscannable, never skipped', () => {
  const r = repo({ 'tests/ok.sh': GOOD_SH });
  const plain = mkWork('plain');
  put(plain, { 'tests/ok.sh': GOOD_SH });
  const under = (dir, rel) => Buffer.concat([Buffer.from(dir + path.sep), Buffer.from(rel, 'latin1')]);
  try {
    for (const dir of [r.dir, plain]) {
      fs.writeFileSync(under(dir, 'tests/b\xff.sh'), BAD_SH);
      fs.mkdirSync(under(dir, 'd\xff'));
    }
  } catch (e) {
    if (e.code !== 'EILSEQ') throw e;
    console.log('INFO  DS-F12: this file system takes no such name, nothing to check');
    return undefined;
  }
  const live = unscannedPaths(S().scanLiveTree(r.dir, [], { env: {} }));
  const walked = unscannedPaths(S().scanLiveTree(plain, [], { env: {}, noRepo: true }));
  // git lists no empty directory, the walk does
  return eq([live, walked], [['tests/b\xff.sh'], ['d\xff', 'tests/b\xff.sh']]);
});

// ---------- DG-U13..DG-U15: the gate in the fix round ----------
check('DG-U13 bootstrap: a wrapper from the head is no sandbox; the flag or a per-command hull still is', () => {
  const r = repo({ 'tests/a.sh': BAD_SH });
  const plan = (cmd) => ({ project: r.dir, baseSha: r.sha, head: r.sha, live: false, baseCommands: [cmd], headCommands: [cmd] });
  const boot = { compareBase: false, bootstrap: true };
  const wrapped = gate(plan(wrappedCmd()), boot, {});
  return eq([wrapped.active, wrapped.refuse, wrapped.head.findings.length, gate(plan(wrappedCmd()), boot, { A1_OUTER_SANDBOX: '1' }).active, gate(plan(hulledCmd()), boot, {}).active],
    [true, true, 1, false, false]);
});
const noHeadPlan = (dir) => ({ project: dir, baseSha: null, head: null, live: true, baseCommands: [], headCommands: [bareCmd()] });
const LIVE_SEL = { compareBase: false, bootstrap: false };
const gitRefusal = (res) => [res.refuse, res.head.unscannable.map((u) => u.path)];
check('DG-U14 no HEAD because git cannot start: refused as unscannable', () => {
  const r = repo({ 'tests/a.sh': GOOD_SH });
  const oldPath = process.env.PATH;
  try {
    process.env.PATH = mkWork('empty-path');
    return eq(gitRefusal(gate(noHeadPlan(r.dir), LIVE_SEL, {})), [true, ['(git)']]);
  } finally { process.env.PATH = oldPath; }
});
check('DG-U15 no HEAD because the branch ref is broken: refused; an unborn branch is scanned', () => {
  const r = repo({ 'tests/a.sh': GOOD_SH });
  fs.writeFileSync(path.join(r.dir, '.git', 'refs', 'heads', 'main'), 'garbage\n');
  const broken = gitRefusal(gate(noHeadPlan(r.dir), LIVE_SEL, {}));
  const unborn = mkWork('unborn');
  git(unborn, ['init', '-q', '-b', 'main']);
  put(unborn, { 'tests/b.sh': BAD_SH });
  const res = gate(noHeadPlan(unborn), LIVE_SEL, {});
  return eq([broken, res.refuse, res.head.findings.map((f) => f.path)], [[true, ['(git)']], true, ['tests/b.sh']]);
});
check('DG-M3 C1, bidi and line separator characters are replaced', () => {
  const odd = [0x9b, 0x202e, 0x2028, 0x2066].map((n) => String.fromCharCode(n)).join('');
  const s = spies({ scanned: 1, filtered: 1, findings: [{ path: 'tests/a' + odd + '.sh', line: 1, rule: 'rm-rf-var' }], unscannable: [] });
  return eq(gate(planOf([bareCmd()], [wrappedCmd()]), SEL, {}, s.deps).message.includes('tests/a????.sh:1:'), true);
});

console.log(`a1-destructive-scan: ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
