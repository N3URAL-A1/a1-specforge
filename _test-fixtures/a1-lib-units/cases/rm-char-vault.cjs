'use strict';

// rm-char-vault.cjs — characterization of the deletion behaviour of the VAULT / PACK / DASHBOARD / TOOLING group
// (spec 046 Wave 4, FR-016): dashboard, fs-safe, pack, vault-mirror, vault-sync, vault-writer, bin/check-unicode-safety.cjs,
// and the two a1-ux-studio scripts (ux-gate, run). Each section drives the REAL module with in-root scene targets (present,
// missing, refused, failure paths) and records thrown messages, exit codes and the files left on disk; the transcript is
// compared with rm-char-golden/vault-tooling.txt, recorded on the unmigrated code. A1_RM_CHAR_WRITE=1 (set by hand once,
// before the migration) writes the golden file instead. No real path is a target. Commands that end the process
// (emitExit) run in a child node process.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { check, done } = require('../lib.cjs');

const LIB = process.argv[2];
const ROOT = path.resolve(LIB, '..', '..');
const { mkWork, rmTree } = require(path.join(__dirname, '../../lib', 'safe-tmp.cjs'));
const WORK = fs.realpathSync(mkWork('rm-char-vault'));
const GROUP = 'vault-tooling';
const GOLDEN = path.join(__dirname, '..', 'rm-char-golden', `${GROUP}.txt`);
const mod = (n) => require(path.join(LIB, n));

// ---- characterization kit (same text in every rm-char case; no shared file, the write set is closed) ----
const sections = [];
let sceneSeq = 0;
function norm(s) {
  return String(s)
    .split(WORK).join('<W>')
    .replace(/(a1-[A-Za-z0-9-]*-)[A-Za-z0-9]{6}(?![A-Za-z0-9])/g, '$1<r>')
    .replace(/\b[0-9a-f]{12,64}\b/g, '<hex>')
    .replace(new RegExp(`\\b${process.pid}\\b`, 'g'), '<pid>');
}
function tree(dir) {
  const out = [];
  const walk = (d, rel) => {
    let names;
    try { names = fs.readdirSync(d).sort(); } catch (e) { out.push(`${rel || '.'}  UNREADABLE ${e.code}`); return; }
    for (const n of names) {
      const full = path.join(d, n);
      const st = fs.lstatSync(full);
      const r = rel ? `${rel}/${n}` : n;
      if (st.isSymbolicLink()) out.push(`l ${r} -> ${fs.readlinkSync(full)}`);
      else if (st.isDirectory()) { out.push(`d ${r}/`); walk(full, r); } else out.push(`f ${r}`);
    }
  };
  walk(dir, '');
  return out;
}
function scene(name) {
  sceneSeq += 1;
  const dir = path.join(WORK, `s${sceneSeq}-${name}`);
  fs.mkdirSync(path.join(dir, 'tmp'), { recursive: true });
  return { dir, tmp: path.join(dir, 'tmp'), join: (...p) => path.join(dir, ...p) };
}
// runs fn with process.exit / stderr captured; returns { exit, stderr, value }
function capture(fn) {
  const realExit = process.exit;
  const realWrite = process.stderr.write;
  const res = { exit: null, stderr: '', value: undefined };
  process.exit = (c) => { res.exit = c === undefined ? 0 : c; throw new Error('__exit__'); };
  process.stderr.write = (s) => { res.stderr += String(s); return true; };
  try { res.value = fn(); } catch (e) { if (e.message !== '__exit__') { res.threw = `${e.code || ''} ${e.message}`.trim(); } } finally {
    process.exit = realExit;
    process.stderr.write = realWrite;
  }
  return res;
}
function sec(name, fn) {
  const L = [];
  const keys = ['TMPDIR', 'HOME', 'CODEX_HOME', 'PATH'];
  const saved = keys.map((k) => process.env[k]);
  try { fn(L); } catch (e) { L.push(`HARNESS-THREW ${e && e.message ? e.message : e}`); }
  keys.forEach((k, i) => { if (saved[i] === undefined) delete process.env[k]; else process.env[k] = saved[i]; });
  sections.push({ name, L });
}
function finish() {
  const text = sections.map((s) => `== ${s.name}\n${s.L.map(norm).join('\n')}${s.L.length ? '\n' : ''}`).join('\n');
  const broken = sections.filter((s) => s.L.some((l) => l.startsWith('HARNESS-THREW')));
  if (process.env.A1_RM_CHAR_WRITE === '1') {
    if (broken.length > 0) { broken.forEach((s) => check(`${GROUP} ${s.name}: the section ran to its end`, false, s.L.find((l) => l.startsWith('HARNESS-THREW')))); return done(); }
    fs.mkdirSync(path.dirname(GOLDEN), { recursive: true });
    fs.writeFileSync(GOLDEN, text);
    check(`${GROUP}: golden written (${sections.length} sections)`, true);
    return done();
  }
  let golden = null;
  try { golden = fs.readFileSync(GOLDEN, 'utf8'); } catch (_e) { /* reported below */ }
  if (golden === null) { check(`${GROUP}: golden file exists`, false, GOLDEN); return done(); }
  const gold = new Map();
  for (const blk of golden.split(/^== /m).slice(1)) { const nl = blk.indexOf('\n'); gold.set(blk.slice(0, nl), blk.slice(nl + 1)); }
  for (const s of sections) {
    const hit = s.L.find((l) => l.startsWith('HARNESS-THREW'));
    if (hit) { check(`${GROUP} ${s.name}`, false, `the section stopped early: ${hit}`); continue; }
    const body = `${s.L.map(norm).join('\n')}${s.L.length ? '\n' : ''}`.replace(/\n$/, '');
    const want = (gold.get(s.name) || '').replace(/\n+$/, '');
    let detail;
    if (!gold.has(s.name)) detail = 'section missing in golden';
    else if (body !== want) {
      const a = body.split('\n'); const b = want.split('\n');
      const i = a.findIndex((l, k) => l !== b[k]);
      detail = `first difference at line ${(i < 0 ? Math.min(a.length, b.length) : i) + 1}: got ${JSON.stringify(a[i < 0 ? b.length : i])}, golden ${JSON.stringify(b[i < 0 ? a.length : i])}`;
    }
    check(`${GROUP} ${s.name}`, detail === undefined, detail);
  }
  check(`${GROUP}: golden has no section the case did not run`, [...gold.keys()].every((k) => sections.some((s) => s.name === k)));
  return done();
}
// ---- end of kit ----

const run = (cwd, cmd, args, env) => spawnSync(cmd, args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z', ...env } });
function gitRepo(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  run(dir, 'git', ['init', '-q', '-b', 'main']);
  for (const [rel, text, mode] of files) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text, { mode: mode || 0o644 });
  }
  run(dir, 'git', ['add', '-A']);
  run(dir, 'git', ['commit', '-q', '-m', 'base']);
  return run(dir, 'git', ['rev-parse', 'HEAD']).stdout.trim();
}
function loadPriv(file, names) {
  const Module = require('module');
  const full = path.join(LIB, file);
  const m = new Module(full, module);
  m.filename = full;
  m.paths = Module._nodeModulePaths(path.dirname(full));
  m._compile(`${fs.readFileSync(full, 'utf8')}\nmodule.exports.__priv = { ${names.join(', ')} };\n`, full);
  return m.exports.__priv;
}
const aged = (p, ms) => { const t = new Date(Date.now() - ms); fs.utimesSync(p, t, t); };

const cli = (s, code, env) => spawnSync(process.execPath, ['-e', code], { cwd: s.dir, encoding: 'utf8', env: { ...process.env, HOME: s.join('home'), TMPDIR: s.tmp, A1_VAULT_ROOT: '', ...env } });
const cliLines = (r) => `exit ${r.status} stdout ${JSON.stringify(String(r.stdout).replace(/\S*rm-char-vault\S*/g, '<path>').trim())} stderr ${JSON.stringify(String(r.stderr).replace(/\S*rm-char-vault\S*/g, '<path>').trim())}`;
function withPatched(obj, key, fake, fn) {
  const real = obj[key];
  obj[key] = fake;
  try { return fn(); } finally { obj[key] = real; }
}
function mirrorScene(name, files) {
  const s = scene(name);
  const repo = s.join('repo');
  const vault = s.join('vault');
  fs.mkdirSync(vault, { recursive: true });
  for (const [rel, text] of files) { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); }
  return { ...s, repo, vault, slug: 'proj' };
}

sec('dashboard.cjs writeAtomic (152): success; a failing write or rename removes the tmp file', (L) => {
  const { writeAtomic } = loadPriv('dashboard.cjs', ['writeAtomic']);
  const s = scene('dash');
  const target = s.join('out', 'DASH.md');
  const ops = { mkdirSync: fs.mkdirSync, writeFileSync: fs.writeFileSync, renameSync: fs.renameSync, unlinkSync: fs.unlinkSync };
  writeAtomic(target, 'one', ops);
  L.push(`success: ${JSON.stringify(tree(s.join('out')))} content ${fs.readFileSync(target, 'utf8')}`);
  const r = capture(() => writeAtomic(target, 'two', { ...ops, renameSync: () => { throw Object.assign(new Error('x'), { code: 'EXDEV' }); } }));
  L.push(`rename fails: threw ${r.threw} tree ${JSON.stringify(tree(s.join('out')))} content ${fs.readFileSync(target, 'utf8')}`);
  const r2 = capture(() => writeAtomic(target, 'three', { ...ops, writeFileSync: (p, t, o) => { fs.writeFileSync(p, 'half', o); throw Object.assign(new Error('x'), { code: 'ENOSPC' }); } }));
  L.push(`write fails after creating the file: threw ${r2.threw} tree ${JSON.stringify(tree(s.join('out')))}`);
});

sec('fs-safe.cjs writeViaTmp (75): a failed rename removes the tmp file, the old file stays', (L) => {
  const F = mod('fs-safe.cjs');
  const s = scene('fssafe');
  fs.mkdirSync(s.join('d', 'target'), { recursive: true });
  const r = capture(() => F.writeViaTmp(s.join('d', 'target'), 'x'));
  L.push(`target is a directory: threw ${r.threw && r.threw.replace(/\S*rm-char-vault\S*/g, '<path>')} tree ${JSON.stringify(tree(s.join('d')))}`);
  F.writeViaTmp(s.join('d', 'ok.md'), 'one');
  L.push(`success: ${JSON.stringify(tree(s.join('d')))}`);
  const r2 = withPatched(fs, 'writeFileSync', (p, t, o) => { fs.closeSync(fs.openSync(p, 'wx')); throw Object.assign(new Error('x'), { code: 'ENOSPC' }); }, () => capture(() => F.writeViaTmp(s.join('d', 'ok.md'), 'two')));
  L.push(`write fails after creating the tmp: threw ${r2.threw} tree ${JSON.stringify(tree(s.join('d')))}`);
});

sec('pack.cjs cmdPackImport (249): a staged older version is replaced, the same version is left alone', (L) => {
  const s = scene('pack');
  const src = path.join(ROOT, '_test-fixtures', 'a1-pack', 'valid-pack');
  const v1 = s.join('v1');
  const v2 = s.join('v2');
  for (const [dst, ver] of [[v1, '1.0.0'], [v2, '2.0.0']]) {
    fs.mkdirSync(dst);
    spawnSync('cp', ['-R', `${src}/.`, dst]);
    fs.writeFileSync(path.join(dst, 'pack.yaml'), fs.readFileSync(path.join(dst, 'pack.yaml'), 'utf8').replace(/^version: .*$/m, `version: ${ver}`));
  }
  const dest = s.join('dest');
  fs.mkdirSync(dest);
  const imp = (dir) => cli(s, `require(${JSON.stringify(path.join(LIB, 'pack.cjs'))}).cmdPackImport([${JSON.stringify(dir)}, '--dest', ${JSON.stringify(dest)}])`);
  const files = () => tree(path.join(dest, '.a1', 'packs')).filter((x) => !x.includes('patterns/') && !x.includes('checks/')).join(',');
  L.push(`first import: ${cliLines(imp(v1))} tree ${files()}`);
  L.push(`same version again: ${cliLines(imp(v1))} tree ${files()}`);
  fs.writeFileSync(path.join(dest, '.a1', 'packs', fs.readdirSync(path.join(dest, '.a1', 'packs'))[0], 'stale.txt'), 'old');
  L.push(`newer version: ${cliLines(imp(v2))} tree ${files()}`);
  const staged = path.join(dest, '.a1', 'packs', fs.readdirSync(path.join(dest, '.a1', 'packs'))[0]);
  L.push(`stale file gone: ${!fs.existsSync(path.join(staged, 'stale.txt'))} version ${(fs.readFileSync(path.join(staged, 'pack.yaml'), 'utf8').match(/^version: .*$/m) || [''])[0]}`);
});

sec('vault-mirror.cjs applyMirror: write, prune (338), failed write removes the tmp (305), conflict copies kept', (L) => {
  const M = mod('vault-mirror.cjs');
  const s = mirrorScene('mirror', [['docs/product/ROADMAP.md', 'road\n'], ['.a1/phases/p1/PLAN.md', 'plan\n']]);
  const mk = () => M.planMirror({ repoRoot: s.repo, vaultRoot: s.vault, slug: s.slug, warn: () => {} });
  L.push(`first apply: ${JSON.stringify(M.applyMirror(mk(), {}))} tree ${JSON.stringify(tree(s.vault))}`);
  fs.writeFileSync(path.join(s.vault, 'project', s.slug, 'product', 'extra.md'), 'only in the vault');
  fs.writeFileSync(path.join(s.vault, 'project', s.slug, 'product', 'ROADMAP.md.sync-conflict-1.md'), 'conflict copy');
  L.push(`apply without prune: ${JSON.stringify(M.applyMirror(mk(), {}))} tree ${JSON.stringify(tree(path.join(s.vault, 'project', s.slug, 'product')))}`);
  L.push(`apply with prune: ${JSON.stringify(M.applyMirror(mk(), { prune: true }))} tree ${JSON.stringify(tree(path.join(s.vault, 'project', s.slug, 'product')))}`);
  fs.writeFileSync(path.join(s.repo, 'docs', 'product', 'ROADMAP.md'), 'road changed\n');
  const r = capture(() => M.applyMirror(mk(), { fsOps: { renameSync: () => { throw Object.assign(new Error('rename boom'), { code: 'EIO' }); } } }));
  L.push(`failing rename: threw ${r.threw} tree ${JSON.stringify(tree(path.join(s.vault, 'project', s.slug, 'product')))} content ${fs.readFileSync(path.join(s.vault, 'project', s.slug, 'product', 'ROADMAP.md'), 'utf8').trim()}`);
  fs.writeFileSync(path.join(s.vault, 'project', s.slug, 'product', 'gone-soon.md'), 'x');
  const r2 = capture(() => M.applyMirror(mk(), { prune: true, fsOps: { removeFile: () => { throw new Error('unlink boom'); } } }));
  L.push(`failing unlink with prune: threw ${r2.threw}`);
});

sec('vault-sync.cjs guardedUnlink (232) and the injected unlinkSync (312): prune inside the mirror folders only', (L) => {
  const M = mod('vault-mirror.cjs');
  const { guardedUnlink } = loadPriv('vault-sync.cjs', ['guardedUnlink']);
  const s = mirrorScene('sync', [['docs/product/ROADMAP.md', 'road\n']]);
  M.applyMirror(M.planMirror({ repoRoot: s.repo, vaultRoot: s.vault, slug: s.slug, warn: () => {} }), {});
  const prod = path.join(s.vault, 'project', s.slug, 'product');
  const unlink = guardedUnlink(s.vault, s.slug);
  fs.writeFileSync(path.join(prod, 'extra.md'), 'x');
  fs.writeFileSync(path.join(prod, 'x.sync-conflict-2.md'), 'x');
  fs.mkdirSync(path.join(prod, 'adir'));
  fs.writeFileSync(path.join(s.vault, 'project', s.slug, 'outside.md'), 'x');
  const tryIt = (p) => { const r = capture(() => unlink(p)); return `${r.threw ? r.threw.replace(/\S*rm-char-vault\S*/g, '<path>') : 'removed'} exists ${fs.existsSync(p)}`; };
  L.push(`regular file in the set: ${tryIt(path.join(prod, 'extra.md'))}`);
  L.push(`conflict copy: ${tryIt(path.join(prod, 'x.sync-conflict-2.md'))}`);
  L.push(`directory: ${tryIt(path.join(prod, 'adir'))}`);
  L.push(`file outside the set folders: ${tryIt(path.join(s.vault, 'project', s.slug, 'outside.md'))}`);
  L.push(`missing file: ${tryIt(path.join(prod, 'nope.md'))}`);
  fs.writeFileSync(path.join(prod, 'pruned.md'), 'x');
  const plan = M.planMirror({ repoRoot: s.repo, vaultRoot: s.vault, slug: s.slug, warn: () => {} });
  L.push(`applyMirror prune with the guard: ${JSON.stringify(M.applyMirror(plan, { prune: true, fsOps: { removeFile: guardedUnlink(s.vault, s.slug) } }))} tree ${JSON.stringify(tree(prod))}`);
});

sec('vault-writer.cjs renameIfUnchanged (286): tmp removed when the hub changed, kept when renamed', (L) => {
  const { renameIfUnchanged } = loadPriv('vault-writer.cjs', ['renameIfUnchanged']);
  const s = scene('writer');
  const hub = s.join('vault', 'project', 'proj.md');
  fs.mkdirSync(path.dirname(hub), { recursive: true });
  fs.writeFileSync(hub, 'old', { mode: 0o640 });
  process.env.A1_VAULT_ROOT = s.join('vault');
  const ops = { statSync: fs.statSync, writeFileSync: fs.writeFileSync, chmodSync: fs.chmodSync, lstatSync: fs.lstatSync, readFileSync: fs.readFileSync, renameSync: fs.renameSync, unlinkSync: fs.unlinkSync };
  L.push(`unchanged hub: ${renameIfUnchanged(hub, 'new', Buffer.from('old'), ops)} content ${fs.readFileSync(hub, 'utf8')} tree ${JSON.stringify(tree(path.dirname(hub)))}`);
  L.push(`hub changed meanwhile: ${renameIfUnchanged(hub, 'newer', Buffer.from('old'), ops)} content ${fs.readFileSync(hub, 'utf8')} tree ${JSON.stringify(tree(path.dirname(hub)))}`);
  rmTree(hub);
  fs.symlinkSync(s.join('t'), hub);
  fs.writeFileSync(s.join('t'), 'target');
  const r = capture(() => renameIfUnchanged(hub, 'x', Buffer.from('target'), ops));
  L.push(`hub is a link: ${JSON.stringify(r.value)} threw ${r.threw || '-'} tree ${JSON.stringify(tree(path.dirname(hub)))}`);
  rmTree(hub);
  fs.writeFileSync(hub, 'target');
  const r2 = capture(() => renameIfUnchanged(hub, 'x', Buffer.from('target'), { ...ops, renameSync: () => { throw new Error('rename boom'); } }));
  L.push(`rename fails: threw ${r2.threw} tree ${JSON.stringify(tree(path.dirname(hub)))}`);
});

sec('bin/check-unicode-safety.cjs --self-test (110): the scratch dir is removed', (L) => {
  const s = scene('unicode');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'check-unicode-safety.cjs'), '--self-test'], { cwd: s.dir, encoding: 'utf8', env: { ...process.env, TMPDIR: s.tmp } });
  L.push(cliLines(r));
  L.push(`tmp after: ${JSON.stringify(tree(s.tmp))}`);
});

sec('ux-gate.cjs run (227): the detector scratch dir is removed whatever the detector says', (L) => {
  const s = scene('ux');
  const vault = s.join('vault');
  const runDir = path.join(vault, 'project', 'proj', 'ux', 'spec1', '2026-01-01-home');
  fs.mkdirSync(runDir, { recursive: true });
  fs.writeFileSync(path.join(runDir, 'run.md'), '# run\n<!-- gate-record:start -->\n<!-- gate-record:end -->\n');
  fs.mkdirSync(s.join('bin'));
  fs.writeFileSync(path.join(s.join('bin'), 'npx'), '#!/bin/sh\necho "$PWD" > "$PWD/seen-cwd"\necho \'[]\'\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(s.join('target.html'), '<html><body><p>x</p></body></html>\n');
  const gate = path.join(ROOT, 'skills', 'a1-ux-studio', 'scripts', 'gate', 'ux-gate.cjs');
  // the gate store lives in the passwd home (os.userInfo): a preload points it at the scene, so the real home is never touched
  fs.mkdirSync(s.join('acct-home'));
  fs.writeFileSync(s.join('preload.cjs'), "const os = require('os'); const real = os.userInfo; os.userInfo = (o) => ({ ...real.call(os, o), homedir: process.env.FAKE_PW_HOME });\n");
  const r = spawnSync(process.execPath, ['--require', s.join('preload.cjs'), gate, 'run', '--run-dir', runDir, '--target', s.join('target.html')], { cwd: s.dir, encoding: 'utf8', env: { ...process.env, HOME: s.join('acct-home'), FAKE_PW_HOME: s.join('acct-home'), TMPDIR: s.tmp, A1_VAULT_ROOT: vault, PATH: `${s.join('bin')}:${process.env.PATH}` } });
  L.push(`ux-gate run: exit ${r.status} stdout ${JSON.stringify(String(r.stdout).replace(/\S*rm-char-vault\S*/g, '<path>').trim().slice(0, 160))} stderr ${JSON.stringify(String(r.stderr).replace(/\S*rm-char-vault\S*/g, '<path>').trim().slice(0, 300))}`);
  L.push(`run dir after: ${JSON.stringify(tree(runDir).map((x) => x.replace(/gate-scratch-\w+/, 'gate-scratch-<r>')))} store written below the scene account home: ${tree(s.join('acct-home')).length > 0}`);
});

// ---- hostile site tests (spec 046 Wave 8): the migrated sites refuse an out-of-root target loudly and delete nothing ----
// A canary file sits outside every allowed root of the site; the scene is below WORK, never a real vault or home.
function hostileScene(name) {
  const s = mirrorScene(name, [['docs/product/ROADMAP.md', 'road\n']]);
  const outside = s.join('outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'canary.md'), 'canary');
  return { ...s, outside, canary: path.join(outside, 'canary.md') };
}
const refused = (r) => /FAIL rm-guard: /.test(r.stderr) && /E_RM_GUARD/.test(r.threw || '');

{
  // vault-mirror: the prune op is named removeFile (M5) and gets the real set root
  const M = mod('vault-mirror.cjs');
  const s = hostileScene('mirror-op');
  M.applyMirror(M.planMirror({ repoRoot: s.repo, vaultRoot: s.vault, slug: s.slug, warn: () => {} }), {});
  const extra = path.join(s.vault, 'project', s.slug, 'product', 'extra.md');
  fs.writeFileSync(extra, 'x');
  const calls = [];
  const plan = M.planMirror({ repoRoot: s.repo, vaultRoot: s.vault, slug: s.slug, warn: () => {} });
  const counts = M.applyMirror(plan, { prune: true, fsOps: { removeFile: (p, roots) => { calls.push({ p, roots }); } } });
  check('vault-mirror prune goes through the removeFile op with the real set root', calls.length === 1 && calls[0].p === extra && JSON.stringify(calls[0].roots) === JSON.stringify([path.join(fs.realpathSync(path.join(s.vault, 'project', s.slug)), 'product')]) && counts.pruned === 1, JSON.stringify(calls));
  check('vault-mirror: the injected removeFile replaced the delete (file still there)', fs.existsSync(extra));
}
{
  // vault-mirror: a set sub folder linked out of the vault after the plan; the default delete must not follow it
  const M = mod('vault-mirror.cjs');
  const s = hostileScene('mirror-link');
  M.applyMirror(M.planMirror({ repoRoot: s.repo, vaultRoot: s.vault, slug: s.slug, warn: () => {} }), {});
  const prod = path.join(s.vault, 'project', s.slug, 'product');
  fs.symlinkSync(s.outside, path.join(prod, 'sub'));
  const plan = { vaultRoot: s.vault, slug: s.slug, sets: ['product'], skipped: [], entries: [{ action: 'extra', set: 'product', dst: path.join(prod, 'sub', 'canary.md') }] };
  const r = capture(() => M.applyMirror(plan, { prune: true }));
  check('vault-mirror prune through a linked sub folder is refused (FAIL rm-guard line, E_RM_GUARD)', refused(r), `${r.threw} | ${r.stderr}`);
  check('vault-mirror prune through a linked sub folder: the outside canary survives', fs.existsSync(s.canary));
}
{
  // vault-sync: the mirror op keeps its own checks and the delete itself runs through the guard
  const { guardedUnlink } = loadPriv('vault-sync.cjs', ['guardedUnlink']);
  const s = hostileScene('sync-link');
  const M = mod('vault-mirror.cjs');
  M.applyMirror(M.planMirror({ repoRoot: s.repo, vaultRoot: s.vault, slug: s.slug, warn: () => {} }), {});
  const prod = path.join(s.vault, 'project', s.slug, 'product');
  fs.symlinkSync(s.outside, path.join(prod, 'sub'));
  const r = capture(() => guardedUnlink(s.vault, s.slug)(path.join(prod, 'sub', 'canary.md'), [prod]));
  check('vault-sync prune through a linked sub folder is refused', /refusing to delete/.test(r.threw || ''), r.threw);
  check('vault-sync prune through a linked sub folder: the outside canary survives', fs.existsSync(s.canary));
  fs.writeFileSync(path.join(prod, 'in.md'), 'x');
  const r2 = capture(() => guardedUnlink(s.vault, s.slug)(path.join(prod, 'in.md')));
  check('vault-sync prune of a regular file in the set folder still works', !r2.threw && !fs.existsSync(path.join(prod, 'in.md')), r2.threw);
  // M5: the op key applyWithGuard injects is removeFile; a guardedUnlink wired to the old key would never run
  fs.writeFileSync(path.join(prod, 'pruned.md'), 'x');
  const plan = M.planMirror({ repoRoot: s.repo, vaultRoot: s.vault, slug: s.slug, warn: () => {} });
  const counts = M.applyMirror(plan, { prune: true, fsOps: { removeFile: guardedUnlink(s.vault, s.slug) } });
  check('vault-sync guarded op under the removeFile key prunes the stray file', counts.pruned === 1 && !fs.existsSync(path.join(prod, 'pruned.md')), JSON.stringify(counts));
}
{
  // review round 1 (F2): a repo without docs/product has only the phases folder in the vault; the guard must not demand the missing set folder
  const { guardedUnlink } = loadPriv('vault-sync.cjs', ['guardedUnlink']);
  const s = hostileScene('sync-oneset');
  const phases = path.join(s.vault, 'project', s.slug, 'phases');
  fs.mkdirSync(phases, { recursive: true });
  fs.writeFileSync(path.join(phases, 'extra.md'), 'x');
  const r = capture(() => guardedUnlink(s.vault, s.slug)(path.join(phases, 'extra.md'), [phases]));
  check('vault-sync prune with only the phases folder present removes the stray file', !r.threw && !fs.existsSync(path.join(phases, 'extra.md')), r.threw);
  check('vault-sync prune with only the phases folder present: the outside canary survives', fs.existsSync(s.canary));
  check('vault-sync prune with only the phases folder present: the missing set folder was not created', !fs.existsSync(path.join(s.vault, 'project', s.slug, 'product')));
}
{
  // pack: a manifest name that climbs out of .a1/packs must not delete the folder it points at
  const s = hostileScene('pack-name');
  const src = path.join(ROOT, '_test-fixtures', 'a1-pack', 'valid-pack');
  const pk = s.join('pk');
  fs.mkdirSync(pk);
  spawnSync('cp', ['-R', `${src}/.`, pk]);
  fs.writeFileSync(path.join(pk, 'pack.yaml'), fs.readFileSync(path.join(pk, 'pack.yaml'), 'utf8').replace(/^name: .*$/m, 'name: ../../../outside'));
  const dest = s.join('dest');
  fs.mkdirSync(dest);
  const r = cli(s, `require(${JSON.stringify(path.join(LIB, 'pack.cjs'))}).cmdPackImport([${JSON.stringify(pk)}, '--dest', ${JSON.stringify(dest)}])`);
  check('pack import with a name that climbs out of .a1/packs is refused (FAIL rm-guard line)', r.status !== 0 && /FAIL rm-guard: /.test(String(r.stderr)), cliLines(r));
  check('pack import with a climbing name: the outside folder and its canary survive', fs.existsSync(s.canary));
}
{
  // dashboard: the tmp cleanup no longer runs through the injected ops
  const { writeAtomic } = loadPriv('dashboard.cjs', ['writeAtomic']);
  const s = scene('dash-op');
  const target = s.join('out', 'DASH.md');
  let viaOps = 0;
  const ops = { mkdirSync: fs.mkdirSync, writeFileSync: (p, t, o) => fs.writeFileSync(p, t, o), renameSync: () => { throw new Error('rename boom'); }, unlinkSync: (p) => { viaOps += 1; return fs.unlinkSync(p); } };
  capture(() => writeAtomic(target, 'x', ops));
  check('dashboard tmp cleanup is done by the guard, not by the injected unlink op', viaOps === 0 && tree(s.join('out')).length === 0, `viaOps=${viaOps} tree=${JSON.stringify(tree(s.join('out')))}`);
}

finish();
